package main

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/signal"
	"sync"
	"syscall"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/collector"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/config"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/db"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/discovery"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/fallback"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/geoip"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/logging"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/mapstats"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/peaks"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/poller"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/processor"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/repository"
)

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	logging.Init(cfg.LogLevel)
	log := logging.New("Main")
	if err := logging.InitFiles(cfg.LogDir, cfg.LogRetainDays, cfg.LogErrorRetainDays); err != nil {
		// Not fatal: stdout logging still works.
		log.Error("File logging unavailable", "dir", cfg.LogDir, "err", err)
	} else if cfg.LogDir != "" {
		log.Info("File logging enabled", "dir", cfg.LogDir, "retain_days", cfg.LogRetainDays, "error_retain_days", cfg.LogErrorRetainDays)
	}

	log.Info("=========== Starting Mindustry Stats Collector ===========")
	cwd, err := os.Getwd()
	if err != nil {
		return err
	}
	log.Info("Working Directory", "dir", cwd)
	if cfg.DryRun {
		log.Warn("DRY_RUN is set: every loop runs, but no write reaches the database")
	}

	// SIGTERM/SIGINT cancel the root context, which is what every loop shuts
	// down on.
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	pool, err := db.New(ctx, cfg.DB)
	if err != nil {
		return err
	}
	defer pool.Close()

	if err := db.Init(ctx, pool, cfg); err != nil {
		var manual *db.ErrManualMigration
		if errors.As(err, &manual) {
			// database.ts exited here too: the migration has to be applied by
			// hand before anything may write against the new schema.
			log.Error("Exiting to allow the migration to be run", "err", err)
		}
		return err
	}

	geo := geoip.New(cfg.GeoIP.Path)
	defer geo.Close()
	city := geoip.New(cfg.GeoIP.CityPath)
	defer city.Close()

	repo := repository.New(pool, cfg.DryRun)

	store := openFallback(ctx, cfg.FallbackPath, log)
	if store != nil {
		defer store.Close()
	}

	// The queue between the pollers and the writer.  Bounded, so a stalled
	// processor slows the pollers down instead of growing without limit.
	rawData := make(chan collector.RawServerData, cfg.Collector.RawQueueCapacity)

	collectorService := collector.New(cfg.Collector, repo, poller.New(cfg.Collector.MindustryTimeout, geo, city), rawData)
	processorService := processor.New(cfg.Processor, repo, rawData, store)

	var wg sync.WaitGroup
	run := func(name string, fn func(context.Context) error) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := fn(ctx); err != nil && !errors.Is(err, context.Canceled) {
				log.Error("Service stopped with an error", "service", name, "err", err)
			}
		}()
	}

	// The processor outlives the signal by design: it is cancelled only once the
	// collector's in-flight queries have all been pushed, so its final flush
	// sees the whole last cycle rather than racing the pollers for it.
	processorCtx, stopProcessor := context.WithCancel(context.WithoutCancel(ctx))
	defer stopProcessor()

	if cfg.Secondary {
		log.Info("Running as the secondary collector: polling only, for the servers the primary cannot reach")
	} else {
		run("discovery", discovery.New(cfg.Discovery, repo, geo, city).Run)
		run("network-peaks", peaks.New(cfg.Peaks, repo).Run)
		if cfg.MapStats.Enabled {
			run("map-stats", func(ctx context.Context) error { return runMapStats(ctx, cfg) })
		}
	}
	run("collector", func(ctx context.Context) error {
		defer stopProcessor()
		return collectorService.Run(ctx)
	})
	run("processor", func(context.Context) error {
		return processorService.Run(processorCtx)
	})

	log.Info("=== All services started successfully ===",
		"collection_concurrency", cfg.Collector.Concurrency,
		"collection_interval", cfg.Collector.DataCollectionInterval,
		"queue_poll_interval", cfg.Processor.QueuePollTimeout,
		"server_list_interval", cfg.Discovery.ServerListInterval,
	)

	<-ctx.Done()
	log.Info("Received shutdown signal, shutting down gracefully...")

	wg.Wait()
	log.Info("Graceful shutdown complete")
	return nil
}

// runMapStats gives the map stats job its own pool, so nothing it does can
// starve polling of connections.
func runMapStats(ctx context.Context, cfg config.Config) error {
	pool, err := db.NewBackground(ctx, cfg.DB, "collector-map-stats")
	if err != nil {
		return err
	}
	defer pool.Close()
	return mapstats.New(cfg.MapStats, repository.New(pool, cfg.DryRun)).Run(ctx)
}

// openFallback opens the SQLite fallback.  Failing is not fatal: polling still
// works, it only means a refused write is lost.
func openFallback(ctx context.Context, path string, log *slog.Logger) *fallback.Store {
	if path == "" {
		return nil
	}
	store, err := fallback.Open(ctx, path)
	if err != nil {
		log.Error("Fallback database unavailable; samples the database refuses will be lost", "path", path, "err", err)
		return nil
	}
	if waiting, err := store.Count(ctx); err != nil {
		log.Error("Could not count fallback samples", "path", path, "err", err)
	} else if waiting > 0 {
		log.Warn("Samples are waiting in the fallback database; run `collector resubmit-fallback` to insert them", "path", path, "samples", waiting)
	}
	return store
}
