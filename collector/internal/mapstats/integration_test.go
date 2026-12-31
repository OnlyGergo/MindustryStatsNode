package mapstats

// The four steps against a real Postgres, checking the tables against the raw
// data they come from. Set COLLECTOR_TEST_DSN as for the repository tests; the
// server_stats_* aggregates may be plain views, and time_bucket a wrapper
// around date_bin, when TimescaleDB is not installed.

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/config"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/logging"
	"github.com/OnlyGergo/MindustryStatsNode/collector/internal/repository"
)

// Servers 1 and 2 are two addresses of one server (merged halfway through the
// test), 3 is on its own, 4 is an excluded hub. Each plays a 45 minute rotation
// over ten days: Foo (registry rows 1 and 2, one map), Bar, a map named
// "unknown" and Foo in PvP. Server 3 closes and reopens a row mid-match.
const seed = `
	TRUNCATE server_stats, server_maps_history, server_maps_registry, gamemode_registry, servers,
	         server_groups, map_hourly, map_daily, map_overview, map_stats_state RESTART IDENTITY CASCADE;
	INSERT INTO server_groups (id, name) VALUES (1, 'Net');
	INSERT INTO servers (id, host, port, server_group_id, created_at)
	SELECT i, 'h' || i, 6567, 1, now() - interval '30 days' + i * interval '1 minute' FROM generate_series(1, 4) i;
	INSERT INTO server_canonical (server_id, canonical_id) SELECT id, id FROM servers ON CONFLICT DO NOTHING;
	INSERT INTO aggregate_excluded_families (canonical_id) VALUES (4);
	INSERT INTO gamemode_registry (id, game_mode, mode_name, clean_name) VALUES (1, 0, '', 'Survival'), (2, 3, '', 'PvP'), (3, 0, 'x', 'x');
	INSERT INTO server_maps_registry (id, map_name, game_mode, mode_name, gamemode_id) VALUES
		(1, 'Foo', 0, '', 1), (2, 'Foo', 0, 'x', 3), (3, 'Bar', 0, '', 1), (4, 'Unknown ', 0, '', 1), (5, 'Foo', 3, '', 2), (6, 'Rare', 0, '', 1);

	CREATE TEMP TABLE runs AS
	SELECT s AS server_id, n,
	       CASE n % 4 WHEN 0 THEN CASE WHEN s = 2 THEN 2 ELSE 1 END WHEN 1 THEN 3 WHEN 2 THEN 4 ELSE 5 END AS map_id,
	       base + n * interval '45 minutes' AS a, base + (n + 1) * interval '45 minutes' AS b
	FROM generate_series(1, 4) s, generate_series(0, 319) n,
	     (SELECT date_trunc('day', now(), 'UTC') - interval '9 days' AS base) x
	WHERE base + n * interval '45 minutes' < now();

	INSERT INTO server_maps_history (server_id, map_id, valid_from, valid_to)
	SELECT server_id, map_id, a, CASE WHEN b < now() THEN CASE WHEN server_id = 3 THEN a + interval '20 minutes' ELSE b END END
	FROM runs ORDER BY server_id, a;
	INSERT INTO server_maps_history (server_id, map_id, valid_from, valid_to)
	SELECT server_id, map_id, a + interval '20 minutes', b FROM runs WHERE server_id = 3 AND b < now() ORDER BY a;
	INSERT INTO server_maps_history (server_id, map_id, valid_from, valid_to)
	VALUES (3, 6, now() - interval '20 days', now() - interval '19 days');

	INSERT INTO server_stats (server_id, timestamp, players, online, map_registry_id)
	SELECT server_id, t, CASE server_id WHEN 3 THEN n % 3 ELSE 4 + n % 5 END, true, map_id
	FROM runs, generate_series(a, least(b, now()) - interval '1 second', interval '5 minutes') t;
`

func scalar[T any](t *testing.T, pool *pgxpool.Pool, sql string) T {
	t.Helper()
	var v T
	if err := pool.QueryRow(context.Background(), sql).Scan(&v); err != nil {
		t.Fatalf("query %q: %v", sql, err)
	}
	return v
}

func TestAgainstPostgres(t *testing.T) {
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
	if _, err := pool.Exec(ctx, seed); err != nil {
		t.Fatalf("seed: %v", err)
	}

	repo := repository.New(pool, false)
	s := &Service{cfg: config.MapStatsConfig{MinPlays: 5}, repo: repo, log: logging.New("test")}
	cycle := func() {
		t.Helper()
		if err := s.Cycle(ctx, false); err != nil {
			t.Fatal(err)
		}
	}
	zero := func(what, sql string) {
		t.Helper()
		if n := scalar[int64](t, pool, sql); n != 0 {
			t.Errorf("%s: %d", what, n)
		}
	}
	// Player-hours over the full days stored, against totals that never go
	// through the map tables.
	matchesRaw := func() {
		t.Helper()
		raw := scalar[float64](t, pool, `
			SELECT sum(x)::float8 FROM (
				SELECT max(s.sum_players) * 300 / 3600.0 AS x
				FROM server_stats_1h s JOIN server_canonical sc ON sc.server_id = s.server_id
				WHERE sc.canonical_id NOT IN (SELECT canonical_id FROM aggregate_excluded_families)
				GROUP BY sc.canonical_id, s.bucket) q`)
		for _, table := range []string{"map_hourly", "map_daily"} {
			got := scalar[float64](t, pool, `SELECT sum(player_hours::float8) FROM `+table)
			if got < raw*0.99 || got > raw*1.01 {
				t.Errorf("%s has %.1f player-hours, raw data has %.1f", table, got, raw)
			}
		}
	}

	cycle()

	zero("registry rows without a map_canonical row",
		`SELECT count(*) FROM server_maps_registry r LEFT JOIN map_canonical m ON m.map_id = r.id WHERE m.map_id IS NULL`)
	if got := scalar[int](t, pool, `SELECT canonical_map_id FROM map_canonical WHERE map_id = 2`); got != 1 {
		t.Errorf("Foo/x grouped under %d, want 1", got)
	}
	// Up to each server's last session, since a row that finished over an hour
	// ago may belong to a match that has not.  That last one can't be far back:
	// runs are at most 90 minutes.
	const missingRows = `
		WITH last AS (SELECT server_id, max(ended) AS ended FROM map_sessions GROUP BY server_id)
		SELECT abs((SELECT count(*) FROM server_maps_history h JOIN last USING (server_id) WHERE h.valid_from < last.ended)
		         - (SELECT sum(history_rows) FROM map_sessions))
		     + (SELECT count(*) FROM servers s LEFT JOIN last ON last.server_id = s.id
		        WHERE last.ended IS NULL OR last.ended < now() - interval '3 hours')`
	zero("finished history rows not in a session", missingRows)
	zero("sessions with the wrong length or no peak",
		`SELECT count(*) FROM map_sessions WHERE canonical_map_id <> 6 AND (online_minutes NOT BETWEEN 40 AND 50 OR peak IS NULL)`)
	zero("a session from before the stats has a length", `SELECT count(*) FROM map_sessions WHERE canonical_map_id = 6 AND online_minutes IS NOT NULL`)
	zero("placeholder, rare or non-canonical maps in the report", `SELECT count(*) FROM map_stats WHERE canonical_map_id NOT IN (1, 3, 5)`)
	if got := scalar[int64](t, pool, `SELECT count(*) FROM map_stats WHERE window_key = 'all'`); got != 3 {
		t.Errorf("%d reported maps, want 3", got)
	}
	if got := scalar[int](t, pool, `SELECT reported_maps FROM map_overview WHERE window_key = '7d' AND game_mode = -1`); got != 3 {
		t.Errorf("overview counts %d maps, want 3", got)
	}
	matchesRaw()

	// Nothing new: nothing added, nothing lost.
	sessions := scalar[int64](t, pool, `SELECT count(*) FROM map_sessions`)
	cycle()
	if got := scalar[int64](t, pool, `SELECT count(*) FROM map_sessions`); got != sessions {
		t.Errorf("a second run changed the sessions from %d to %d", sessions, got)
	}
	matchesRaw()

	// Merging the two addresses halves what they counted for, without being asked.
	const fooHours = `SELECT player_hours::float8 FROM map_stats WHERE canonical_map_id = 1 AND window_key = 'all'`
	const fooSessions = `SELECT sessions FROM map_stats WHERE canonical_map_id = 1 AND window_key = 'all'`
	hours, plays := scalar[float64](t, pool, fooHours), scalar[int](t, pool, fooSessions)
	if _, err := pool.Exec(ctx, `SELECT merge_server_families(2, 1)`); err != nil {
		t.Fatal(err)
	}
	cycle()
	if got := scalar[float64](t, pool, fooHours); got > hours*0.6 {
		t.Errorf("Foo has %.1f player-hours after merging two identical addresses, had %.1f", got, hours)
	}
	if got := scalar[int](t, pool, fooSessions); got >= plays {
		t.Errorf("Foo has %d sessions after the merge, had %d", got, plays)
	}
	zero("usage left under the merged-away family", `SELECT count(*) FROM map_daily WHERE family_id = 2`)
	matchesRaw()

	// A manual map merge takes the whole group along and rebuilds its sessions.
	if _, err := pool.Exec(ctx, `UPDATE map_canonical SET canonical_map_id = 3, source = 'manual' WHERE map_id = 1`); err != nil {
		t.Fatal(err)
	}
	cycle()
	zero("rows still filed under the merged map", `
		SELECT (SELECT count(*) FROM map_canonical WHERE canonical_map_id = 1)
		     + (SELECT count(*) FROM map_sessions WHERE canonical_map_id = 1)
		     + (SELECT count(*) FROM map_daily WHERE canonical_map_id = 1)
		     + (SELECT count(*) FROM map_stats WHERE canonical_map_id = 1)`)
	zero("finished history rows not in a session after the map merge", missingRows)
	matchesRaw()

	if at := scalar[time.Time](t, pool, `SELECT max(computed_at) FROM map_stats`); time.Since(at) > time.Minute {
		t.Errorf("report is from %s", at)
	}
}
