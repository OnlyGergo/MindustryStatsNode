package mapstats

// The four steps against a real Postgres, checking the tables against the raw
// data they come from. Set COLLECTOR_TEST_DSN as for the repository tests; the
// server_stats_* aggregates may be plain views, and time_bucket a wrapper
// around date_bin, when TimescaleDB is not installed.

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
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

// ── Scenarios ───────────────────────────────────────────────────────────────
// Small hand-made histories for statistics the rotation above is too regular to
// pin down.

// Registry ids: the map names a scenario can use. 1-5 survival, 6 sandbox, 7 a placeholder.
const (
	mapA = iota + 1
	mapB
	mapC
	mapD
	mapE
	mapSandbox
	mapUnknown
)

type scenario struct {
	t       *testing.T
	pool    *pgxpool.Pool
	now     time.Time
	history [][]any
	stats   [][]any
}

// newScenario empties the database and registers the servers (1..n) and maps.
func newScenario(t *testing.T, servers int) *scenario {
	t.Helper()
	dsn := os.Getenv("COLLECTOR_TEST_DSN")
	if dsn == "" {
		t.Skip("COLLECTOR_TEST_DSN is not set; skipping database integration tests")
	}
	pool, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	sc := &scenario{t: t, pool: pool, now: time.Now().UTC().Truncate(5 * time.Minute)}
	sc.exec(`TRUNCATE server_stats, server_current, server_maps_history, server_maps_registry, gamemode_registry,
	                  servers, server_groups, map_hourly, map_daily, map_overview, map_stats_state RESTART IDENTITY CASCADE`)
	sc.exec(`INSERT INTO server_groups (id, name) VALUES (1, 'Net')`)
	sc.exec(`INSERT INTO servers (id, host, port, server_group_id, created_at)
	         SELECT i, 'h' || i, 6567, 1, now() - interval '90 days' + i * interval '1 minute' FROM generate_series(1, $1::int) i`, servers)
	sc.exec(`INSERT INTO gamemode_registry (id, game_mode, mode_name, clean_name) VALUES (1, 0, '', 'Survival'), (2, 1, '', 'Sandbox')`)
	sc.exec(`INSERT INTO server_maps_registry (id, map_name, game_mode, mode_name, gamemode_id) VALUES
	         (1, 'A', 0, '', 1), (2, 'B', 0, '', 1), (3, 'C', 0, '', 1), (4, 'D', 0, '', 1), (5, 'E', 0, '', 1),
	         (6, 'Box', 1, '', 2), (7, 'Unknown', 0, '', 1)`)
	return sc
}

func (sc *scenario) exec(sql string, args ...any) {
	sc.t.Helper()
	if _, err := sc.pool.Exec(context.Background(), sql, args...); err != nil {
		sc.t.Fatalf("%s: %v", sql, err)
	}
}

// sample is one poll; players < 0 is an offline one.
type sample struct{ players, wave int }

// run puts a server on a map from..to with one poll every 5 minutes. A zero
// "to" leaves the history row open, with polls up to now.
func (sc *scenario) run(server, mapID int, from, to time.Time, at func(t time.Time) sample) {
	var validTo any
	last := sc.now
	if !to.IsZero() {
		validTo, last = to, to
	}
	sc.history = append(sc.history, []any{server, mapID, from, validTo})
	for t := from; t.Before(last); t = t.Add(5 * time.Minute) {
		if s := at(t); s.players < 0 {
			sc.stats = append(sc.stats, []any{server, t, 0, nil, false, nil})
		} else {
			sc.stats = append(sc.stats, []any{server, t, s.players, s.wave, true, mapID})
		}
	}
}

// players is a run with a constant player count.
func players(n int) func(time.Time) sample {
	return func(time.Time) sample { return sample{players: n, wave: 1} }
}

// build writes the runs and cycles once. server_current is each server's last poll.
func (sc *scenario) build() {
	sc.t.Helper()
	ctx := context.Background()
	if _, err := sc.pool.CopyFrom(ctx, pgx.Identifier{"server_maps_history"},
		[]string{"server_id", "map_id", "valid_from", "valid_to"}, pgx.CopyFromRows(sc.history)); err != nil {
		sc.t.Fatal(err)
	}
	if _, err := sc.pool.CopyFrom(ctx, pgx.Identifier{"server_stats"},
		[]string{"server_id", "timestamp", "players", "wave", "online", "map_registry_id"}, pgx.CopyFromRows(sc.stats)); err != nil {
		sc.t.Fatal(err)
	}
	sc.exec(`INSERT INTO server_current (server_id, timestamp, players, online, map_registry_id)
	         SELECT DISTINCT ON (server_id) server_id, timestamp, players, online, map_registry_id
	         FROM server_stats ORDER BY server_id, timestamp DESC`)
	sc.history, sc.stats = nil, nil
	sc.cycle(1)
}

func (sc *scenario) cycle(minPlays int) {
	sc.t.Helper()
	s := &Service{cfg: config.MapStatsConfig{MinPlays: minPlays}, repo: repository.New(sc.pool, false), log: logging.New("test")}
	if err := s.Cycle(context.Background(), false); err != nil {
		sc.t.Fatal(err)
	}
}

// check runs a query returning one boolean.
func (sc *scenario) check(what, sql string) {
	sc.t.Helper()
	if !scalar[bool](sc.t, sc.pool, `SELECT COALESCE((`+sql+`), false)`) {
		sc.t.Errorf("%s: not true: %s", what, sql)
	}
}

func TestRunningMapsCount(t *testing.T) {
	sc := newScenario(t, 6)
	ago := func(d time.Duration) time.Time { return sc.now.Add(-d) }

	sc.run(1, mapA, ago(40*time.Hour), ago(39*time.Hour), players(3))
	sc.run(1, mapB, ago(39*time.Hour), time.Time{}, players(4)) // still on, past the 24h window's start
	sc.run(2, mapC, ago(3*time.Hour), ago(20*time.Minute), players(4))
	sc.run(2, mapA, ago(20*time.Minute), time.Time{}, players(1)) // live, but never two players
	// Down for two hours: the row is open, the server is not online.
	sc.run(3, mapD, ago(30*time.Hour), time.Time{}, func(t time.Time) sample {
		if t.After(ago(2 * time.Hour)) {
			return sample{players: -1}
		}
		return sample{players: 5}
	})
	// A second address of server 1 sees the same run: one match, not two.
	sc.run(4, mapB, ago(38*time.Hour), time.Time{}, players(4))
	// An excluded hub.
	sc.run(5, mapE, ago(30*time.Hour), time.Time{}, players(9))
	sc.exec(`SELECT merge_server_families(4, 1)`)
	sc.exec(`INSERT INTO aggregate_excluded_families (canonical_id) VALUES (5)`)
	sc.build()

	const b24 = ` FROM map_stats WHERE canonical_map_id = 2 AND window_key = '24h'`
	sc.check("an open run is played once in the 24h window", `SELECT sessions = 1`+b24)
	sc.check("an open run has no length", `SELECT median_minutes IS NULL`+b24)
	sc.check("live since the family's first address saw it",
		`SELECT live_since = (SELECT valid_from FROM server_maps_history WHERE server_id = 1 AND map_id = 2)`+b24)
	sc.check("a run too recent to store counts, but is not live",
		`SELECT sessions = 1 AND live_since IS NULL FROM map_stats WHERE canonical_map_id = 3 AND window_key = 'all'`)
	sc.check("the run that is too recent is not stored", `SELECT count(*) = 0 FROM map_sessions WHERE canonical_map_id = 3`)
	sc.check("a run without two players is live but not played",
		`SELECT sessions = 1 AND live_since IS NOT NULL FROM map_stats WHERE canonical_map_id = 1 AND window_key = 'all'`)
	sc.check("an open row on a server that is down is neither",
		`SELECT sessions = 0 AND live_since IS NULL FROM map_stats WHERE canonical_map_id = 4 AND window_key = 'all'`)
	sc.check("an excluded hub's map is neither",
		`SELECT sessions = 0 AND live_since IS NULL FROM map_stats WHERE canonical_map_id = 5 AND window_key = 'all'`)
}

func TestSandboxHasNoMatchLength(t *testing.T) {
	sc := newScenario(t, 1)
	at := sc.now.Add(-20 * time.Hour)
	for _, r := range []struct{ id, minutes int }{{mapA, 30}, {mapSandbox, 300}, {mapB, 50}, {mapSandbox, 300}} {
		end := at.Add(time.Duration(r.minutes) * time.Minute)
		sc.run(1, r.id, at, end, players(3))
		at = end
	}
	sc.build()

	sc.check("all modes: only the two survival matches", `
		SELECT median_minutes BETWEEN 38 AND 48 AND (SELECT sum(n) FROM unnest(length_hist) n) = 2
		FROM map_overview WHERE window_key = '24h' AND game_mode = -1`)
	sc.check("Sandbox has neither", `
		SELECT median_minutes IS NULL AND (SELECT sum(n) FROM unnest(length_hist) n) = 0
		FROM map_overview WHERE window_key = '24h' AND game_mode = 1`)
	sc.check("a Sandbox map has plays but no median", `
		SELECT sessions = 2 AND median_minutes IS NULL FROM map_stats WHERE canonical_map_id = 6 AND window_key = '24h'`)
	sc.check("a survival map keeps its median", `
		SELECT median_minutes = 30 FROM map_stats WHERE canonical_map_id = 1 AND window_key = '24h'`)
}

func TestPlayersKeptAtMapChange(t *testing.T) {
	sc := newScenario(t, 2)
	day := sc.now.Add(-100 * time.Hour)
	// 8 players until the last 15 minutes of an hour, then 4.
	fading := func(from time.Time) func(time.Time) sample {
		return func(t time.Time) sample {
			if t.Sub(from) >= 45*time.Minute {
				return sample{players: 4}
			}
			return sample{players: 8}
		}
	}
	hour := func(mapID int, from time.Time, at func(time.Time) sample) time.Time {
		sc.run(1, mapID, from, from.Add(time.Hour), at)
		return from.Add(time.Hour)
	}

	t0 := hour(mapA, day, fading(day)) // 4 at the end
	t0 = hour(mapB, t0, players(3))    // A -> B: 3/4, straight on
	t0 = hour(mapA, t0, fading(t0))    // B -> A: 8/3
	sc.run(1, mapUnknown, t0, t0.Add(5*time.Minute), players(0))
	t0 = hour(mapC, t0.Add(5*time.Minute), players(2))  // A -> C: 2/4, past a placeholder
	t0 = hour(mapA, t0.Add(30*time.Minute), players(5)) // C -> A: too long a gap
	sc.run(1, mapUnknown, t0, t0.Add(5*time.Minute), players(0))
	t0 = hour(mapA, t0.Add(5*time.Minute), players(5)) // A -> A: a restart, not a change
	t0 = hour(mapD, t0, players(1))                    // A -> D: 1/5
	hour(mapB, t0, players(6))                         // D -> B: only 1 was on
	sc.build()

	sc.check("first and last 15 minutes", `
		SELECT start_players = 8 AND end_players = 4 FROM map_sessions WHERE canonical_map_id = 1 ORDER BY started LIMIT 1`)
	sc.check("A: median of 3/4, 2/4 and 1/5", `
		SELECT kept_changes = 3 AND kept_ratio BETWEEN 0.499 AND 0.501 FROM map_stats WHERE canonical_map_id = 1 AND window_key = '30d'`)
	sc.check("B: one change, 8/3; its last session has no next map", `
		SELECT kept_changes = 1 AND kept_ratio BETWEEN 2.66 AND 2.67 FROM map_stats WHERE canonical_map_id = 2 AND window_key = '30d'`)
	sc.check("C: the next map came half an hour later", `
		SELECT kept_changes = 0 AND kept_ratio IS NULL FROM map_stats WHERE canonical_map_id = 3 AND window_key = '30d'`)
	sc.check("D: fewer than 2 players at the end", `
		SELECT kept_changes = 0 FROM map_stats WHERE canonical_map_id = 4 AND window_key = '30d'`)
}

func TestWavesReached(t *testing.T) {
	sc := newScenario(t, 2)
	t0 := sc.now.Add(-60 * time.Hour)
	run := func(server, mapID int, from, to time.Time, n, top int) {
		sc.run(server, mapID, from, to, func(t time.Time) sample {
			if top >= 10_000 && t.Sub(from) < 30*time.Minute {
				return sample{players: n, wave: 12} // the real counter, before it breaks
			}
			return sample{players: n, wave: top}
		})
	}
	// B between the runs of A, so each is its own.
	for i, top := range []int{10, 20, 30, 40, 2_147_483_647} {
		from := t0.Add(time.Duration(i) * 2 * time.Hour)
		run(1, mapA, from, from.Add(time.Hour), 3, top)
		run(1, mapB, from.Add(time.Hour), from.Add(2*time.Hour), 1, 500) // nobody to play with
	}
	run(1, mapSandbox, t0.Add(10*time.Hour), t0.Add(11*time.Hour), 3, 77)
	run(2, mapA, sc.now.Add(-5*time.Hour), time.Time{}, 3, 90)
	sc.build()

	const stats = ` FROM map_stats WHERE window_key = '7d' AND canonical_map_id = `
	sc.check("the broken counter is ignored, the waves before it are not",
		`SELECT max(max_wave) = 40 AND min(max_wave) = 10 AND count(*) FILTER (WHERE max_wave = 12) = 1 FROM map_sessions WHERE canonical_map_id = 1`)
	sc.check("median of the five finished runs", `SELECT median_wave = 20 AND wave_runs = 5`+stats+`1`)
	sc.check("best includes the run still going", `SELECT best_wave = 90`+stats+`1`)
	sc.check("no waves from runs without two players", `SELECT best_wave IS NULL AND wave_runs = 0`+stats+`2`)
	sc.check("no waves outside Survival", `SELECT best_wave IS NULL AND sessions = 1`+stats+`6`)
}

func TestMapsThatStuck(t *testing.T) {
	sc := newScenario(t, 1)
	const d = 24 * time.Hour
	today := sc.now.Truncate(d)
	firstSeen := map[int]int{mapA: 60, mapB: 53, mapC: 52, mapD: 30, mapE: 29} // days ago
	// One hour a day on each map. B keeps half its players from day 8 on, C loses them all.
	for ago := 60; ago >= 1; ago-- {
		for id := mapA; id <= mapE; id++ {
			age := firstSeen[id] - ago
			if age < 0 {
				continue
			}
			n := 4
			if id == mapB && age >= 7 {
				n = 2
			}
			if id == mapC && age >= 7 {
				n = 0
			}
			from := today.Add(-time.Duration(ago)*d + time.Duration(id)*time.Hour)
			sc.run(1, id, from, from.Add(time.Hour), players(n))
		}
	}
	sc.build()

	sc.check("day 1-7 and 24-30 of the map that kept half", `
		SELECT round(week_one_hours) = 28 AND round(week_four_hours) = 14 FROM map_retention WHERE canonical_map_id = 2`)
	sc.check("the map everyone left", `
		SELECT round(week_one_hours) = 28 AND week_four_hours = 0 FROM map_retention WHERE canonical_map_id = 3`)
	sc.check("not the map from the first 7 days of data, nor the one seen for 29 days", `
		SELECT array_agg(canonical_map_id ORDER BY canonical_map_id) = '{2,3,4}' FROM map_retention`)
}

func TestServerRotation(t *testing.T) {
	sc := newScenario(t, 4)
	t0 := sc.now.Add(-50 * time.Hour).Truncate(time.Hour)
	next := func(mapID int, length time.Duration, n int) {
		sc.run(1, mapID, t0, t0.Add(length), players(n))
		t0 = t0.Add(length)
	}
	next(mapA, time.Hour, 6)
	next(mapB, 2*time.Hour, 1)
	next(mapA, time.Hour, 6) // back after 2 h
	next(mapUnknown, 5*time.Minute, 0)
	next(mapA, time.Hour, 6) // a restart, not a return
	next(mapC, 3*time.Hour, 0)
	next(mapB, time.Hour, 1) // back after 5 h 05
	next(mapA, time.Hour, 6) // back after 4 h
	sc.run(2, mapD, sc.now.Add(-9*time.Hour), time.Time{}, players(0))
	// Server 3 is another address of server 1, seeing the same first match.
	from := sc.now.Add(-50 * time.Hour).Truncate(time.Hour)
	sc.run(3, mapA, from, from.Add(time.Hour), players(6))
	sc.run(4, mapA, from, from.Add(time.Hour), players(6))
	sc.exec(`SELECT merge_server_families(3, 1)`)
	sc.exec(`INSERT INTO aggregate_excluded_families (canonical_id) VALUES (4)`)
	sc.build()

	sc.check("three maps, one of them empty, no placeholder", `SELECT maps = 3 FROM server_rotation WHERE family_id = 1`)
	sc.check("24 of 27 player-hours on A, the second address not added", `
		SELECT top_share BETWEEN 0.888 AND 0.89 FROM server_rotation WHERE family_id = 1`)
	sc.check("median of 2 h, 4 h and 5 h 05", `
		SELECT returns = 3 AND return_minutes BETWEEN 239 AND 241 FROM server_rotation WHERE family_id = 1`)
	sc.check("one map, never played", `SELECT maps = 1 AND top_share IS NULL AND returns = 0 FROM server_rotation WHERE family_id = 2`)
	sc.check("no row for the merged-away address or the hub", `SELECT count(*) = 2 FROM server_rotation`)
}

func TestServerMapStats(t *testing.T) {
	sc := newScenario(t, 6)
	const days = 16
	day0 := sc.now.Truncate(24*time.Hour).AddDate(0, 0, -days-1)

	// Server 1 rotates three maps hourly, shifted each day, so each of them gets
	// every hour of the day. Evenings are five times as busy as mornings. Server
	// 6 is another address of it that saw every match too.
	for d := range days {
		for h := range 24 {
			base := 2
			if h >= 12 {
				base = 10
			}
			from := day0.AddDate(0, 0, d).Add(time.Duration(h) * time.Hour)
			mapID, at := mapA, players(base)
			switch (d + h) % 3 {
			case 1: // everyone leaves after ten minutes
				mapID, at = mapB, func(t time.Time) sample {
					if t.Sub(from) >= 10*time.Minute {
						return sample{}
					}
					return sample{players: base}
				}
			case 2: // and comes back for this one
				mapID, at = mapC, players(2*base)
			}
			if h == 3 && d%2 == 0 { // only ever on at a quiet hour, and as busy as that hour's map A
				mapID, at = mapD, players(base)
			}
			for _, server := range []int{1, 6} {
				sc.run(server, mapID, from, from.Add(time.Hour), at)
			}
		}
	}

	// Server 2: too little to compare. Each row's twin runs at the same hours.
	for d := range days {
		at := func(h int) time.Time { return day0.AddDate(0, 0, d).Add(time.Duration(h) * time.Hour) }
		sc.run(2, mapA, at(0), at(12), players(3))
		switch {
		case d < 2: // 20 hours on two days
			sc.run(2, mapB, at(12), at(22), players(3))
		case d < 6: // four hours on four days
			sc.run(2, mapC, at(12), at(13), players(3))
			sc.run(2, mapUnknown, at(13), at(14), players(3))
		default:
			sc.run(2, mapSandbox, at(12), at(22), players(3))
		}
		// Server 3: two maps that never share an hour of the day.
		sc.run(3, mapA, at(0), at(12), players(3))
		sc.run(3, mapB, at(12), at(24), players(3))
		// Server 4: one map, and server 5 is left out of totals.
		sc.run(4, mapE, at(0), at(24), players(3))
		sc.run(5, mapE, at(0), at(24), players(3))
	}
	sc.run(4, mapE, sc.now.Add(-2*time.Hour), time.Time{}, players(3))
	sc.exec(`SELECT merge_server_families(6, 1)`)
	sc.exec(`INSERT INTO aggregate_excluded_families (canonical_id) VALUES (5)`)
	sc.build()

	row := func(family, mapID int, cond string) string {
		return fmt.Sprintf(`SELECT %s FROM server_map_stats WHERE family_id = %d AND canonical_map_id = %d`, cond, family, mapID)
	}
	sc.check("the map that empties the server is below usual", row(1, mapB, `vs_usual < 0.3`))
	sc.check("the map that fills it is above usual", row(1, mapC, `vs_usual > 2`))
	sc.check("a map at quiet hours is not blamed for the hour", row(1, mapD, `vs_usual BETWEEN 0.75 AND 1.25`))
	sc.check("empty hours count as online", row(1, mapB, `online_hours BETWEEN 120 AND 128`))
	sc.check("the second address is not added", `
		SELECT sum(online_hours) BETWEEN 383 AND 385 AND count(*) = 4 FROM server_map_stats WHERE family_id = 1`)
	sc.check("no row for the merged-away address or the hub", `
		SELECT count(*) = 0 FROM server_map_stats WHERE family_id IN (5, 6)`)
	sc.check("times played, match length and players kept", row(1, mapA, `
		sessions BETWEEN 120 AND 128 AND median_minutes = 60 AND kept_changes >= 100 AND kept_ratio IS NOT NULL`))

	sc.check("two days are too few", row(2, mapB, `online_hours = 20 AND vs_usual IS NULL`))
	sc.check("four hours are too few", row(2, mapC, `online_hours = 4 AND vs_usual IS NULL`))
	sc.check("sandbox is compared but has no match length", row(2, mapSandbox, `
		sessions = 10 AND median_minutes IS NULL`))
	sc.check("no row for a placeholder map", `
		SELECT count(*) = 0 FROM server_map_stats WHERE canonical_map_id = 7`)
	sc.check("no other map at those times", `
		SELECT count(*) = 2 AND count(vs_usual) = 0 FROM server_map_stats WHERE family_id = 3`)
	sc.check("one map, its running match counted", `
		SELECT count(*) = 1 AND count(vs_usual) = 0 AND min(sessions) = 2 FROM server_map_stats WHERE family_id = 4`)

	sc.cycle(100000) // now no map has enough history rows for a page
	sc.check("rare maps stay in the table", `
		SELECT (SELECT count(*) FROM map_stats) = 0 AND count(*) > 0 FROM server_map_stats`)
}
