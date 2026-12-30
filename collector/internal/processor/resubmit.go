package processor

import (
	"context"
	"time"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/collector"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/fallback"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/repository"
)

// resubmitBatch is how many samples go into one Postgres transaction.
const resubmitBatch = 5000

// ResubmitResult is how much a resubmit wrote, and the time span it covered.
type ResubmitResult struct {
	Samples        int
	Oldest, Newest time.Time
}

// Resubmit writes the raw samples in the fallback file to Postgres, deleting
// each batch once it is committed.  It stops at the first failure and leaves
// the rest stored; a batch that was written but not deleted is harmless to send
// again, since server_stats ignores a sample it already has.
//
// Only the time series is written.  Everything ProcessBatch keeps as a "current"
// value (last seen, resolved IP, the open MOTD/map history row) is left alone:
// these polls are old, and the live collector has newer ones.
func Resubmit(ctx context.Context, store *fallback.Store, repo *repository.Repository) (ResubmitResult, error) {
	var (
		result ResubmitResult
		after  int64
	)
	for {
		stored, err := store.After(ctx, after, resubmitBatch)
		if err != nil || len(stored) == 0 {
			return result, err
		}
		after = stored[len(stored)-1].ID

		stats, err := resubmitRows(ctx, repo, stored)
		if err != nil {
			return result, err
		}
		if err := repo.BulkSaveServerStats(ctx, stats); err != nil {
			return result, err
		}
		if !repo.DryRun() {
			if err := store.Delete(ctx, stored); err != nil {
				return result, err
			}
		}

		result.Samples += len(stats)
		for _, stat := range stats {
			if result.Oldest.IsZero() || stat.Timestamp.Before(result.Oldest) {
				result.Oldest = stat.Timestamp
			}
			if stat.Timestamp.After(result.Newest) {
				result.Newest = stat.Timestamp
			}
		}
	}
}

// resubmitRows turns raw samples into stats rows with their registry IDs.
// buildBatch keeps one MOTD and map per server, but these samples can span
// hours, so each goes through it alone to keep the ones it was taken with.
func resubmitRows(ctx context.Context, repo *repository.Repository, stored []fallback.StoredSample) ([]repository.StatRow, error) {
	var (
		stats           = make([]repository.StatRow, 0, len(stored))
		motds           []repository.MotdEntry
		maps            []repository.MapEntry
		motdRow, mapRow []int // index into stats of each motds/maps entry
	)
	for i, sample := range stored {
		b := buildBatch([]collector.RawServerData{sample.Raw})
		stats = append(stats, b.stats...)
		for _, motd := range b.motds {
			motds, motdRow = append(motds, motd), append(motdRow, i)
		}
		for _, m := range b.maps {
			maps, mapRow = append(maps, m), append(mapRow, i)
		}
	}

	motdIDs, err := repo.RegisterMotds(ctx, motds)
	if err != nil {
		return nil, err
	}
	mapIDs, err := repo.RegisterMaps(ctx, maps)
	if err != nil {
		return nil, err
	}
	for i, id := range motdIDs {
		stats[motdRow[i]].MotdRegistryID = id
	}
	for i, id := range mapIDs {
		stats[mapRow[i]].MapRegistryID = id
	}
	return stats, nil
}
