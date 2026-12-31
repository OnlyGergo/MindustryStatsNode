package mapstats

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/config"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/logging"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/repository"
)

func at(s string) time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return t
}

func ptr(s string) *time.Time { t := at(s); return &t }

func TestUsageWindows(t *testing.T) {
	now := at("2026-03-02T13:30:00Z")
	source := ptr("2025-12-19T18:00:00Z")

	for name, tc := range map[string]struct {
		bounds  repository.MapUsageBounds
		rebuild bool
		want    string
	}{
		"no source data": {repository.MapUsageBounds{}, true, ""},
		"first run takes the partial first day, month by month": {
			repository.MapUsageBounds{SourceFrom: source}, true,
			"2025-12-19..2026-01-01 2026-01-01..2026-02-01 2026-02-01..2026-03-01 2026-03-01..2026-03-03",
		},
		"a rebuild leaves a stored partial first day alone": {
			repository.MapUsageBounds{SourceFrom: ptr("2026-02-19T18:00:00Z"), StoredFrom: ptr("2025-12-19T00:00:00Z"), StoredTo: ptr("2026-03-02T00:00:00Z")}, true,
			"2026-02-20..2026-03-01 2026-03-01..2026-03-03",
		},
		"an hourly run redoes two days and today": {
			repository.MapUsageBounds{SourceFrom: source, StoredFrom: source, StoredTo: ptr("2026-03-02T00:00:00Z")}, false,
			"2026-02-28..2026-03-01 2026-03-01..2026-03-03",
		},
		"after downtime it starts at the last stored day": {
			repository.MapUsageBounds{SourceFrom: source, StoredFrom: source, StoredTo: ptr("2026-02-20T00:00:00Z")}, false,
			"2026-02-20..2026-03-01 2026-03-01..2026-03-03",
		},
	} {
		t.Run(name, func(t *testing.T) {
			var got []string
			for _, w := range usageWindows(now, tc.bounds, tc.rebuild) {
				got = append(got, w.from.Format(time.DateOnly)+".."+w.to.Format(time.DateOnly))
			}
			if s := strings.Join(got, " "); s != tc.want {
				t.Errorf("got  %s\nwant %s", s, tc.want)
			}
		})
	}
}

type fakeStore struct {
	identity, built string
	servers         []int
	badServer       int
	refreshErr      error
	panics          bool

	sessions, windows, reports, drops int
}

func (f *fakeStore) GroupMaps(context.Context) (int64, error) {
	if f.panics {
		panic("boom")
	}
	return 0, nil
}
func (f *fakeStore) MapIdentityHash(context.Context) (string, error)  { return f.identity, nil }
func (f *fakeStore) BuiltMapIdentity(context.Context) (string, error) { return f.built, nil }
func (f *fakeStore) SetBuiltMapIdentity(_ context.Context, h string) error {
	f.built = h
	return nil
}
func (f *fakeStore) DropRegroupedSessions(context.Context) (int64, error) { f.drops++; return 0, nil }
func (f *fakeStore) ServersWithMapHistory(context.Context) ([]int, error) { return f.servers, nil }
func (f *fakeStore) BuildMapSessions(_ context.Context, id int) (int64, error) {
	if id == f.badServer {
		return 0, errors.New("bad server")
	}
	f.sessions++
	return 1, nil
}
func (f *fakeStore) MapUsageBounds(context.Context) (repository.MapUsageBounds, error) {
	from := time.Now().Add(-time.Hour)
	return repository.MapUsageBounds{SourceFrom: &from}, nil
}
func (f *fakeStore) RefreshMapUsage(context.Context, time.Time, time.Time) error {
	f.windows++
	return f.refreshErr
}
func (f *fakeStore) PruneMapHourly(context.Context) (int64, error)      { return 0, nil }
func (f *fakeStore) BuildMapReport(context.Context, int) (int64, error) { f.reports++; return 1, nil }

func newService(f *fakeStore) *Service {
	return &Service{cfg: config.MapStatsConfig{ReportInterval: time.Hour, MinPlays: 5}, repo: f, log: logging.New("test")}
}

func TestCycleRebuildsOnlyWhenIdentityChanges(t *testing.T) {
	f := &fakeStore{identity: "a", servers: []int{1, 2, 3}, badServer: 2}
	s := newService(f)

	for i, wantReports := range []int{1, 1} {
		if err := s.Cycle(context.Background(), false); err != nil {
			t.Fatal(err)
		}
		if f.drops != 1 || f.reports != wantReports {
			t.Errorf("cycle %d: drops=%d reports=%d, want 1 and %d", i, f.drops, f.reports, wantReports)
		}
	}
	if f.sessions != 4 {
		t.Errorf("sessions=%d, want one failing server skipped in both cycles", f.sessions)
	}

	f.identity = "b" // servers were merged
	if err := s.Cycle(context.Background(), false); err != nil {
		t.Fatal(err)
	}
	if f.drops != 2 || f.reports != 2 || f.built != "b" {
		t.Errorf("after a merge: %+v, want a rebuild and a new report", f)
	}
}

func TestFailedRebuildIsRetried(t *testing.T) {
	f := &fakeStore{identity: "a", refreshErr: errors.New("down")}
	if err := newService(f).Cycle(context.Background(), false); err == nil {
		t.Fatal("want the refresh error")
	}
	if f.built != "" || f.reports != 0 {
		t.Errorf("a failed rebuild was recorded as done: %+v", f)
	}
}

func TestPanicStaysInside(t *testing.T) {
	if err := newService(&fakeStore{panics: true}).guarded(context.Background()); err == nil || !strings.Contains(err.Error(), "boom") {
		t.Errorf("err = %v, want the recovered panic", err)
	}
}
