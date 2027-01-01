// Package mapstats keeps the map statistics tables current (52_map_stats.sql):
// it groups registry rows into maps, builds sessions, refreshes usage and
// builds the report the /maps pages read.
//
// It is deliberately cut off from the polling path. It shares no state with it,
// runs on its own small connection pool, only reads the tables polling writes,
// and swallows its own errors and panics: the worst it can do is leave the
// report stale until a later cycle.
package mapstats

import (
	"context"
	"fmt"
	"log/slog"
	"runtime/debug"
	"time"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/config"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/logging"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/repository"
)

// startDelay lets the first polling sweep go before the first cycle's reads.
const startDelay = time.Minute

const day = 24 * time.Hour

// store is what a cycle needs from the repository.
type store interface {
	GroupMaps(ctx context.Context) (int64, error)
	MapIdentityHash(ctx context.Context) (string, error)
	BuiltMapIdentity(ctx context.Context) (string, error)
	SetBuiltMapIdentity(ctx context.Context, hash string) error
	DropRegroupedSessions(ctx context.Context) (int64, error)
	ServersWithMapHistory(ctx context.Context) ([]int, error)
	BuildMapSessions(ctx context.Context, serverID int) (int64, error)
	MapUsageBounds(ctx context.Context) (repository.MapUsageBounds, error)
	RefreshMapUsage(ctx context.Context, from, to time.Time) error
	PruneMapHourly(ctx context.Context) (int64, error)
	BuildMapReport(ctx context.Context, minPlays int) (int64, error)
}

type Service struct {
	cfg  config.MapStatsConfig
	repo store
	log  *slog.Logger

	lastReport time.Time
}

func New(cfg config.MapStatsConfig, repo *repository.Repository) *Service {
	return &Service{cfg: cfg, repo: repo, log: logging.New("MapStats")}
}

// Run cycles every Interval until ctx ends. The first cycle on an empty
// database is the backfill and can take a while; nothing waits for it.
func (s *Service) Run(ctx context.Context) error {
	s.log.Info("Map stats service started",
		"interval", s.cfg.Interval, "report_interval", s.cfg.ReportInterval, "min_plays", s.cfg.MinPlays)

	timer := time.NewTimer(startDelay)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-timer.C:
		}
		if err := s.guarded(ctx); err != nil && ctx.Err() == nil {
			s.log.Error("Map stats cycle failed; retrying next interval", "err", err)
		}
		// Reset after the cycle, so a long backfill is not followed by a queued one.
		timer.Reset(s.cfg.Interval)
	}
}

// guarded turns a panic into an error: an unrecovered one in any goroutine
// would take the pollers down with it.
func (s *Service) guarded(ctx context.Context) (err error) {
	defer func() {
		if p := recover(); p != nil {
			err = fmt.Errorf("panic: %v\n%s", p, debug.Stack())
		}
	}()
	return s.Cycle(ctx, false)
}

// Cycle runs the four steps once. Usage is rebuilt from all history when force
// is set, on the first run, and whenever servers were merged or unmerged, a
// family's exclusion changed or maps were merged by hand since the last build.
func (s *Service) Cycle(ctx context.Context, force bool) error {
	start := time.Now()

	if _, err := s.repo.GroupMaps(ctx); err != nil {
		return err
	}

	// Read before the rebuild: a merge made while it runs is caught next cycle.
	identity, err := s.repo.MapIdentityHash(ctx)
	if err != nil {
		return err
	}
	built, err := s.repo.BuiltMapIdentity(ctx)
	if err != nil {
		return err
	}
	rebuild := force || identity != built
	if rebuild {
		s.log.Info("Rebuilding map usage from all history", "first_run", built == "", "forced", force)
		if _, err := s.repo.DropRegroupedSessions(ctx); err != nil {
			return err
		}
	}

	sessions, err := s.buildSessions(ctx)
	if err != nil {
		return err
	}

	bounds, err := s.repo.MapUsageBounds(ctx)
	if err != nil {
		return err
	}
	for _, w := range usageWindows(time.Now(), bounds, rebuild) {
		t := time.Now()
		if err := s.repo.RefreshMapUsage(ctx, w.from, w.to); err != nil {
			return err
		}
		if rebuild {
			s.log.Info("Rebuilt map usage", "from", w.from.Format(time.DateOnly), "to", w.to.Format(time.DateOnly), "took", time.Since(t))
		}
	}
	if _, err := s.repo.PruneMapHourly(ctx); err != nil {
		return err
	}
	if rebuild {
		if err := s.repo.SetBuiltMapIdentity(ctx, identity); err != nil {
			return err
		}
		s.lastReport = time.Time{} // due now, and until one succeeds
	}

	if time.Since(s.lastReport) >= s.cfg.ReportInterval {
		t := time.Now()
		rows, err := s.repo.BuildMapReport(ctx, s.cfg.MinPlays)
		if err != nil {
			return err
		}
		s.lastReport = t
		s.log.Info("Built map report", "rows", rows, "took", time.Since(t))
	}
	s.log.Info("Map stats cycle finished", "new_sessions", sessions, "took", time.Since(start))
	return nil
}

// buildSessions visits every server with new map rows. One server failing is
// logged and skipped: it is retried next cycle and must not hold up the rest.
func (s *Service) buildSessions(ctx context.Context) (int64, error) {
	servers, err := s.repo.ServersWithMapHistory(ctx)
	if err != nil {
		return 0, err
	}
	start := time.Now()
	var total int64
	for i, id := range servers {
		t := time.Now()
		n, err := s.repo.BuildMapSessions(ctx, id)
		if ctx.Err() != nil {
			return total, ctx.Err()
		}
		if err != nil {
			s.log.Error("Could not build map sessions", "server_id", id, "err", err)
			continue
		}
		total += n
		// The first server has the most rows, so it bounds what the rest take.
		if took := time.Since(t); (i == 0 && n > 1000) || took > 10*time.Second {
			s.log.Info("Built map sessions", "server_id", id, "sessions", n, "took", took, "server", i+1, "of", len(servers))
		}
	}
	if total > 0 {
		s.log.Info("Finished map sessions", "sessions", total, "servers", len(servers), "took", time.Since(start))
	}
	return total, nil
}

type window struct{ from, to time.Time }

// usageWindows lists the whole UTC days to refresh, split at month ends so no
// transaction covers more than a month.
//
// A normal cycle redoes the last two days and today, or from the last stored
// day if the collector was down for longer. A rebuild goes back to the oldest
// day the hourly aggregate still has in full; older stored days could not be
// recreated, so they are never touched. (An oldest day that is only partial is
// still used when nothing is stored for it yet.)
func usageWindows(now time.Time, b repository.MapUsageBounds, rebuild bool) []window {
	if b.SourceFrom == nil {
		return nil
	}
	today := now.UTC().Truncate(day)
	end := today.Add(day)

	floor := b.SourceFrom.UTC().Truncate(day)
	if floor.Before(b.SourceFrom.UTC()) && b.StoredFrom != nil && !b.StoredFrom.After(floor) {
		floor = floor.Add(day)
	}

	from := floor
	if !rebuild && b.StoredTo != nil {
		from = today.Add(-2 * day)
		if b.StoredTo.Before(from) {
			from = b.StoredTo.UTC().Truncate(day)
		}
		if from.Before(floor) {
			from = floor
		}
	}

	var windows []window
	for from.Before(end) {
		to := time.Date(from.Year(), from.Month()+1, 1, 0, 0, 0, 0, time.UTC)
		if to.After(end) {
			to = end
		}
		windows = append(windows, window{from, to})
		from = to
	}
	return windows
}
