package processor

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/collector"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/config"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/fallback"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/poller"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/repository"
)

func newStore(t *testing.T) *fallback.Store {
	t.Helper()
	store, err := fallback.Open(context.Background(), filepath.Join(t.TempDir(), "fallback.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	return store
}

// failInto runs a batch against a database that refuses connections.
func failInto(t *testing.T, ctx context.Context, store *fallback.Store, raws []collector.RawServerData) {
	t.Helper()
	pool, err := pgxpool.New(context.Background(), "postgres://x@127.0.0.1:1/x")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	New(config.ProcessorConfig{}, repository.New(pool, false), nil, store).ProcessBatch(ctx, raws)
}

func TestFailedStatsWriteGoesToFallback(t *testing.T) {
	store := newStore(t)
	at := time.UnixMilli(1_700_000_000_000)

	// Already cancelled, as a shutdown flush that timed out would be.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	failInto(t, ctx, store, []collector.RawServerData{online(1, at, nil), offline(2, at)})

	if n, err := store.Count(context.Background()); err != nil || n != 2 {
		t.Errorf("fallback holds %d sample(s), %v, want 2", n, err)
	}
}

func TestSecondaryKeepsOnlyAnswersInFallback(t *testing.T) {
	store := newStore(t)
	pool, err := pgxpool.New(context.Background(), "postgres://x@127.0.0.1:1/x")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	at := time.UnixMilli(1_700_000_000_000)
	New(config.ProcessorConfig{Secondary: true}, repository.New(pool, false), nil, store).
		ProcessBatch(context.Background(), []collector.RawServerData{online(1, at, nil), offline(2, at)})

	stored, err := store.After(context.Background(), 0, 10)
	if err != nil || len(stored) != 1 || stored[0].Raw.ServerID != 1 {
		t.Errorf("fallback holds %+v, %v, want only server 1", stored, err)
	}
}

func TestFailedStatsWriteWithoutFallback(t *testing.T) {
	failInto(t, context.Background(), nil, []collector.RawServerData{offline(1, time.UnixMilli(1))})
}

// Needs COLLECTOR_TEST_DSN, like the repository package's integration tests.
// Those truncate every table, so run the packages one at a time (-p 1).
func TestResubmit(t *testing.T) {
	dsn := os.Getenv("COLLECTOR_TEST_DSN")
	if dsn == "" {
		t.Skip("COLLECTOR_TEST_DSN is not set; skipping database integration tests")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	repo := repository.New(pool, false)

	host := "resubmit-" + time.Now().Format("150405.000000") + ".test"
	if err := repo.BatchUpsertServers(ctx, []repository.ServerInput{{Name: "G", Host: host, Port: 6567}}); err != nil {
		t.Fatal(err)
	}
	var id int
	if err := pool.QueryRow(ctx, `SELECT id FROM servers WHERE host = $1`, host).Scan(&id); err != nil {
		t.Fatal(err)
	}

	// The live collector already has a newer sample on another map.
	now := time.UnixMilli(time.Now().UnixMilli())
	New(config.ProcessorConfig{}, repo, nil, nil).ProcessBatch(ctx, []collector.RawServerData{
		online(id, now, func(d *poller.ServerData) { d.MapName = "Live"; d.Players = 1 }),
	})

	// Two polls from the outage on different maps, and an offline one.
	store := newStore(t)
	failInto(t, ctx, store, []collector.RawServerData{
		online(id, now.Add(-30*time.Minute), func(d *poller.ServerData) { d.MapName = "First"; d.Players = 7 }),
		online(id, now.Add(-20*time.Minute), func(d *poller.ServerData) { d.MapName = ""; d.Players = 8 }),
		offline(id, now.Add(-10*time.Minute)),
	})

	dry, err := Resubmit(ctx, store, repository.New(pool, true))
	if err != nil || dry.Samples != 3 {
		t.Fatalf("dry-run Resubmit = %+v, %v", dry, err)
	}
	result, err := Resubmit(ctx, store, repo)
	if err != nil {
		t.Fatal(err)
	}
	if result.Samples != 3 || !result.Oldest.Equal(now.Add(-30*time.Minute)) || !result.Newest.Equal(now.Add(-10*time.Minute)) {
		t.Errorf("result = %+v", result)
	}
	if n, _ := store.Count(ctx); n != 0 {
		t.Errorf("%d sample(s) left in the fallback after a resubmit", n)
	}

	text := func(sql string) string {
		t.Helper()
		var s string
		if err := pool.QueryRow(ctx, sql, id).Scan(&s); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
		return s
	}
	if got := text(`
		SELECT string_agg(concat_ws(':', s.players, s.online, m.map_name, s.motd_registry_id IS NOT NULL), ' ' ORDER BY s.timestamp)
		FROM server_stats s LEFT JOIN server_maps_registry m ON m.id = s.map_registry_id
		WHERE s.server_id = $1`); got != "7:t:First:t 8:t:Unknown:t 0:f:f 1:t:Live:t" {
		t.Errorf("server_stats = %q", got)
	}
	// Old samples count towards the peak, but not as the current state.
	if got := text(`SELECT all_time_peak::text FROM server_peaks WHERE server_id = $1`); got != "8" {
		t.Errorf("peak = %s, want 8", got)
	}
	if got := text(`SELECT players::text FROM server_current WHERE server_id = $1`); got != "1" {
		t.Errorf("current players = %s, want 1", got)
	}
	if got := text(`
		SELECT string_agg(m.map_name, ',') FROM server_maps_history h
		JOIN server_maps_registry m ON m.id = h.map_id WHERE h.server_id = $1`); got != "Live" {
		t.Errorf("map history = %q, want only the live map", got)
	}
}
