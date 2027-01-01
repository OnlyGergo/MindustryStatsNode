// Package health is the check behind `collector healthcheck`, which the
// container image runs as its HEALTHCHECK.
package health

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/config"
)

// Check passes when samples are reaching the database: it reads the newest
// row in server_current, which is written in the same transaction as
// server_stats.  That covers the whole path (polling, queue, insert) without
// the running collector having to report anything.  Only servers assigned to
// this collector's role count, so neither of two collectors hides the other's
// failure.
//
// A dry run writes no rows, so there only the connection is checked.
func Check(ctx context.Context, cfg config.Config) (string, error) {
	conn, err := pgx.Connect(ctx, cfg.DB.DSN())
	if err != nil {
		return "", fmt.Errorf("connect to database: %w", err)
	}
	defer conn.Close(context.WithoutCancel(ctx))

	// The age is computed by Postgres' clock against timestamps from ours, so
	// a small skew only shifts it by as much.
	var age *float64
	if err := conn.QueryRow(ctx,
		`SELECT EXTRACT(EPOCH FROM now() - max(c.timestamp))::float8
		 FROM server_current c
		 JOIN servers s ON s.id = c.server_id
		 WHERE s.retired_at IS NULL AND s.datacenter_blocked = $1`,
		cfg.Secondary,
	).Scan(&age); err != nil {
		return "", fmt.Errorf("read newest sample: %w", err)
	}

	if cfg.DryRun {
		return "database reachable (dry run, inserts not checked)", nil
	}
	if age == nil && cfg.Secondary {
		// Normal while the primary reaches every server.
		return "database reachable, no servers are assigned to the secondary", nil
	}
	return evaluate(age, cfg.HealthMaxAge)
}

func evaluate(ageSeconds *float64, maxAge time.Duration) (string, error) {
	if ageSeconds == nil {
		return "", fmt.Errorf("no samples have been inserted yet")
	}
	age := time.Duration(*ageSeconds * float64(time.Second)).Round(time.Second)
	if age > maxAge {
		return "", fmt.Errorf("newest sample is %s old, limit is %s", age, maxAge)
	}
	return fmt.Sprintf("newest sample is %s old", age), nil
}
