package fallback

import (
	"context"
	"net/netip"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/collector"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/geoip"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/poller"
)

func TestStoreRoundTrip(t *testing.T) {
	ctx := context.Background()
	// A path with characters that mean something in a URI.
	path := filepath.Join(t.TempDir(), "a dir?#%", "fallback.db")

	if store, err := OpenExisting(ctx, path); store != nil || err != nil {
		t.Fatalf("OpenExisting without a file = %v, %v, want nil, nil", store, err)
	}
	store, err := Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}

	at := time.UnixMilli(1_700_000_000_123).UTC()
	online := collector.RawServerData{
		Host: "play.example", Port: 6567, NetworkName: "Net", ServerID: 1, Timestamp: at, Online: true,
		Data: &poller.ServerData{
			ServerName: "[red]Név|<b>", MapName: "Map", Players: 4, Mode: poller.GameModePvP, ModeName: "x",
			CountryCode: "HU", Location: &geoip.Coordinates{Latitude: 47.5, Longitude: 19},
			ResolvedIP: netip.MustParseAddr("192.0.2.1"), ResolvedPort: 6568, Online: true,
		},
	}
	offline := collector.RawServerData{Host: "h", Port: 1, ServerID: 2, Timestamp: at, Err: "refused"}

	// The second save repeats a sample, which must be stored once.
	for _, batch := range [][]collector.RawServerData{{online, offline}, {online}} {
		if err := store.Save(ctx, batch); err != nil {
			t.Fatal(err)
		}
	}
	store.Close()

	// Survives a reopen, and lands at the path given.
	store, err = OpenExisting(ctx, path)
	if err != nil || store == nil {
		t.Fatalf("OpenExisting = %v, %v", store, err)
	}
	defer store.Close()

	got, err := store.After(ctx, 0, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || !reflect.DeepEqual(got[0].Raw, online) || !reflect.DeepEqual(got[1].Raw, offline) {
		t.Fatalf("read back %+v", got)
	}
	if err := store.Delete(ctx, got[:1]); err != nil {
		t.Fatal(err)
	}
	if n, err := store.Count(ctx); err != nil || n != 1 {
		t.Errorf("Count = %d, %v, want 1", n, err)
	}
	if rest, err := store.After(ctx, got[0].ID, 10); err != nil || len(rest) != 1 || rest[0].ID != got[1].ID {
		t.Errorf("After = %+v, %v", rest, err)
	}
}
