package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/config"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/db"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/fallback"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/health"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/listhistory"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/logging"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/mapstats"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/processor"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/repository"
)

// withRepository runs a one-off command against a migrated database, with a
// context SIGTERM/SIGINT cancel.
func withRepository(fn func(ctx context.Context, cfg config.Config, repo *repository.Repository) error) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	logging.Init(cfg.LogLevel)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	pool, err := db.New(ctx, cfg.DB)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := db.Init(ctx, pool, cfg); err != nil {
		return err
	}
	return fn(ctx, cfg, repository.New(pool, cfg.DryRun))
}

// backfillListHistory is `collector backfill-list-history`: a one-off run that
// rebuilds serverlist_presence's git spans from the list files' commit
// history, then exits. Safe to rerun, and to run next to the live collector.
// GITHUB_TOKEN is optional (the unauthenticated limit is 60 API calls an hour,
// and a full run makes about 15).
func backfillListHistory() error {
	return withRepository(func(ctx context.Context, _ config.Config, repo *repository.Repository) error {
		client := &listhistory.Client{
			HTTP:  &http.Client{Timeout: 30 * time.Second},
			Token: os.Getenv("GITHUB_TOKEN"),
		}
		return listhistory.Backfill(ctx, repo, client, logging.New("ListHistory"))
	})
}

// aggregateLookback is the start_offset of the continuous aggregate policies
// (21_continuous_aggregates.sql): older samples are never picked up by them.
const aggregateLookback = 3 * 24 * time.Hour

// resubmitFallback is `collector resubmit-fallback`: it inserts the samples
// kept while Postgres was failing, removing them from the SQLite file as they
// are committed. Safe to rerun, and to run next to the live collector.
func resubmitFallback() error {
	return withRepository(func(ctx context.Context, cfg config.Config, repo *repository.Repository) error {
		log := logging.New("Fallback")
		if cfg.FallbackPath == "" {
			return errors.New("the fallback database is disabled (FALLBACK_DB_PATH)")
		}
		store, err := fallback.OpenExisting(ctx, cfg.FallbackPath)
		if err != nil {
			return err
		}
		if store == nil {
			log.Info("No fallback database, nothing to resubmit", "path", cfg.FallbackPath)
			return nil
		}
		defer store.Close()

		result, err := processor.Resubmit(ctx, store, repo)
		log.Info("Resubmitted fallback samples", "samples", result.Samples, "oldest", result.Oldest, "newest", result.Newest, "dry_run", cfg.DryRun)

		if result.Samples > 0 && !cfg.DryRun && time.Since(result.Oldest) > aggregateLookback {
			from := result.Oldest.UTC().Truncate(time.Hour).Format(time.RFC3339)
			to := result.Newest.UTC().Truncate(time.Hour).Add(time.Hour).Format(time.RFC3339)
			log.Warn("Some samples are older than the aggregate policies look back; charts miss them until these are run")
			for _, view := range []string{"server_stats_5m", "server_stats_1h", "server_stats_1h_by_map"} {
				log.Warn(fmt.Sprintf("CALL refresh_continuous_aggregate('%s', '%s', '%s');", view, from, to))
			}
		}
		return err
	})
}

// rebuildMapStats is `collector rebuild-map-stats`: one map stats cycle that
// redoes usage from all history. The service does this by itself after a merge
// or an exclusion; this is for old samples that arrived late. Safe to rerun, and
// to run next to the live collector.
func rebuildMapStats() error {
	return withRepository(func(ctx context.Context, cfg config.Config, repo *repository.Repository) error {
		return mapstats.New(cfg.MapStats, repo).Cycle(ctx, true)
	})
}

// healthcheckTimeout stays under the Dockerfile's --timeout, so a hung database
// is reported rather than killed.
const healthcheckTimeout = 8 * time.Second

// healthcheck is `collector healthcheck`, the image's HEALTHCHECK.
func healthcheck() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), healthcheckTimeout)
	defer cancel()

	status, err := health.Check(ctx, cfg)
	if err != nil {
		return err
	}
	fmt.Println(status)
	return nil
}
