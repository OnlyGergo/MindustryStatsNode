package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// Map statistics (52_map_stats.sql).  internal/mapstats decides when each step
// runs; every statement lives here.

// MapHourlyRetention is how long map_hourly is kept; map_daily is kept forever.
const MapHourlyRetention = 90 * 24 * time.Hour

// mapStatsLock serialises the steps that replace rows, so the hourly job and a
// `collector rebuild-map-stats` run beside it cannot collide.
const mapStatsLock = `SELECT pg_advisory_xact_lock(hashtext('map_stats'))`

// A registry row's map is the lowest id sharing its name and game mode.  When
// that lowest row was merged into another map by hand, the rest of its group
// follows, including rows registered after the merge.
const groupMapsSQL = `
	INSERT INTO map_canonical (map_id, canonical_map_id, is_junk)
	SELECT g.id, COALESCE(m.canonical_map_id, g.root), COALESCE(m.is_junk, g.is_junk)
	FROM (
		SELECT id,
		       min(id) OVER (PARTITION BY map_name, game_mode) AS root,
		       lower(btrim(map_name)) IN ('', 'unknown', '未知', 'editor playtesting') AS is_junk
		FROM server_maps_registry
	) g
	LEFT JOIN map_canonical m ON m.map_id = g.root AND m.source = 'manual'
	ON CONFLICT (map_id) DO UPDATE
	  SET canonical_map_id = EXCLUDED.canonical_map_id,
	      is_junk = EXCLUDED.is_junk, updated_at = now()
	  WHERE map_canonical.source = 'rule'
	    AND (map_canonical.canonical_map_id, map_canonical.is_junk)
	        IS DISTINCT FROM (EXCLUDED.canonical_map_id, EXCLUDED.is_junk)
`

// GroupMaps is step 1: it maps every registry row to its logical map.
func (r *Repository) GroupMaps(ctx context.Context) (int64, error) {
	tag, err := r.exec(ctx, r.pool, "GroupMaps", groupMapsSQL)
	return tag.RowsAffected(), err
}

// MapIdentityHash fingerprints everything that decides how stored usage was
// folded: merged addresses, excluded families and manual map rows.  Servers and
// maps that are simply new do not change it.
func (r *Repository) MapIdentityHash(ctx context.Context) (string, error) {
	var hash string
	err := r.pool.QueryRow(ctx, `
		SELECT md5(
			COALESCE((SELECT string_agg(server_id || '>' || canonical_id, ',' ORDER BY server_id)
			          FROM server_canonical WHERE server_id <> canonical_id), '')
			|| '|' ||
			COALESCE((SELECT string_agg(canonical_id::text, ',' ORDER BY canonical_id)
			          FROM aggregate_excluded_families), '')
			|| '|' ||
			COALESCE((SELECT string_agg(map_id || '>' || canonical_map_id || is_junk, ',' ORDER BY map_id)
			          FROM map_canonical WHERE source = 'manual'), ''))
	`).Scan(&hash)
	return hash, wrapRead("MapIdentityHash", err)
}

// BuiltMapIdentity is the hash the stored usage was built against, "" before
// the first full build.
func (r *Repository) BuiltMapIdentity(ctx context.Context) (string, error) {
	var hash string
	err := r.pool.QueryRow(ctx, `SELECT identity_hash FROM map_stats_state`).Scan(&hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return hash, wrapRead("BuiltMapIdentity", err)
}

// SetBuiltMapIdentity records a finished full build.
func (r *Repository) SetBuiltMapIdentity(ctx context.Context, hash string) error {
	_, err := r.exec(ctx, r.pool, "SetBuiltMapIdentity", `
		INSERT INTO map_stats_state (identity_hash) VALUES ($1)
		ON CONFLICT (id) DO UPDATE SET identity_hash = EXCLUDED.identity_hash, rebuilt_at = now()
	`, hash)
	return err
}

// DropRegroupedSessions deletes every session of the servers that have one
// filed under a map its rows no longer belong to (a manual map merge or its
// undoing).  BuildMapSessions then rebuilds those servers from scratch.
func (r *Repository) DropRegroupedSessions(ctx context.Context) (int64, error) {
	tag, err := r.exec(ctx, r.pool, "DropRegroupedSessions", `
		DELETE FROM map_sessions
		WHERE server_id IN (
			SELECT s.server_id
			FROM map_sessions s
			JOIN server_maps_history h ON h.id = s.first_history_id
			JOIN map_canonical mc      ON mc.map_id = h.map_id
			WHERE mc.canonical_map_id <> s.canonical_map_id)
	`)
	return tag.RowsAffected(), err
}

// ServersWithMapHistory lists the servers BuildMapSessions has to visit: those
// with a map row newer than their last stored session.  The server with the
// most rows comes first, so a backfill's worst case shows in the log early.
func (r *Repository) ServersWithMapHistory(ctx context.Context) ([]int, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT h.server_id
		FROM (SELECT server_id, count(*) AS n, max(valid_from) AS newest
		      FROM server_maps_history WHERE valid_to IS NOT NULL GROUP BY server_id) h
		LEFT JOIN (SELECT server_id, max(started) AS started
		           FROM map_sessions GROUP BY server_id) s USING (server_id)
		WHERE s.started IS NULL OR h.newest > s.started
		ORDER BY h.n DESC
	`)
	if err != nil {
		return nil, wrapRead("ServersWithMapHistory", err)
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int])
	return ids, wrapRead("ServersWithMapHistory", err)
}

// Joins the history rows in a CTE "h" into runs of one map on one server: a row
// continues the run before it when the map is the same and the gap is at most
// 10 minutes.  A run that is still open ends at infinity.
const runsCTE = `
	marked AS (
	  SELECT *, (LAG(canonical_map_id) OVER w IS DISTINCT FROM canonical_map_id
	             OR valid_from > LAG(valid_to) OVER w + interval '10 minutes')::int AS is_new
	  FROM h WINDOW w AS (PARTITION BY server_id ORDER BY valid_from, id)
	), grouped AS (
	  SELECT *, sum(is_new) OVER (PARTITION BY server_id ORDER BY valid_from, id) AS grp FROM marked
	), runs AS (
	  SELECT (array_agg(id ORDER BY valid_from, id))[1] AS first_history_id, server_id, canonical_map_id,
	         min(valid_from) AS started, max(valid_to) AS ended, count(*) AS history_rows
	  FROM grouped GROUP BY server_id, grp, canonical_map_id
	)`

// waveSanityMax: waves at or above this are a server reporting an "infinite"
// counter (int32 max), not a wave anyone reached. Same value as
// WAVE_SANITY_MAX in backend/src/repositories/leaderboardRepository.ts.
const waveSanityMax = `10000`

// start_players and end_players are means over three 5-minute buckets. Samples
// taken while the server was down are left out rather than counted as empty.
const buildSessionsSQL = `
	WITH h AS (
	  SELECT h.id, h.server_id, mc.canonical_map_id, h.valid_from,
	         COALESCE(h.valid_to, 'infinity') AS valid_to
	  FROM server_maps_history h
	  JOIN map_canonical mc ON mc.map_id = h.map_id
	  WHERE h.server_id = $1::int
	    AND h.valid_from >= COALESCE(
	      (SELECT max(started) FROM map_sessions WHERE server_id = $1::int), '-infinity')
	), ` + runsCTE + `, s AS (
	  SELECT * FROM runs WHERE ended < now() - interval '1 hour'
	)
	INSERT INTO map_sessions (first_history_id, server_id, canonical_map_id, started, ended,
	                          history_rows, online_minutes, peak, start_players, end_players, max_wave)
	SELECT s.first_history_id, $1::int, s.canonical_map_id, s.started, s.ended,
	       s.history_rows, u.online_minutes, u.peak, u.start_players, u.end_players, u.max_wave
	FROM s
	CROSS JOIN LATERAL (
	  SELECT (count(DISTINCT m.bucket) FILTER (WHERE m.online_samples > 0) * 5)::int
	           * CASE WHEN count(*) = 0 THEN NULL ELSE 1 END AS online_minutes,
	         max(m.max_players)::int AS peak,
	         max(m.max_wave) FILTER (WHERE m.max_wave > 0 AND m.max_wave < ` + waveSanityMax + `)::int AS max_wave,
	         sum(m.sum_players) FILTER (WHERE m.bucket < time_bucket('5 minutes', s.started) + interval '15 minutes')
	           / NULLIF(sum(m.online_samples) FILTER (WHERE m.bucket < time_bucket('5 minutes', s.started) + interval '15 minutes'), 0)::real
	           AS start_players,
	         sum(m.sum_players) FILTER (WHERE m.bucket >= time_bucket('5 minutes', s.ended - interval '15 minutes'))
	           / NULLIF(sum(m.online_samples) FILTER (WHERE m.bucket >= time_bucket('5 minutes', s.ended - interval '15 minutes')), 0)::real
	           AS end_players
	  FROM server_stats_5m m
	  JOIN map_canonical mc ON mc.map_id = m.map_registry_id
	  WHERE m.server_id = $1::int
	    AND m.bucket >= time_bucket('5 minutes', s.started) AND m.bucket <= s.ended
	    AND mc.canonical_map_id = s.canonical_map_id
	) u
	ON CONFLICT (first_history_id) DO NOTHING
`

// BuildMapSessions is step 2 for one server: it stores the runs of a map that
// ended over an hour ago, starting from the server's last stored one.
func (r *Repository) BuildMapSessions(ctx context.Context, serverID int) (int64, error) {
	tag, err := r.exec(ctx, r.pool, "BuildMapSessions", buildSessionsSQL, serverID)
	return tag.RowsAffected(), err
}

// MapUsageBounds reports the oldest bucket the hourly aggregate still has and
// the oldest and newest day stored; nil where there is none.
type MapUsageBounds struct {
	SourceFrom *time.Time
	StoredFrom *time.Time
	StoredTo   *time.Time
}

func (r *Repository) MapUsageBounds(ctx context.Context) (MapUsageBounds, error) {
	var b MapUsageBounds
	err := r.pool.QueryRow(ctx, `
		SELECT (SELECT min(bucket) FROM server_stats_1h_by_map),
		       (SELECT min(day)::timestamp AT TIME ZONE 'UTC' FROM map_daily),
		       (SELECT max(day)::timestamp AT TIME ZONE 'UTC' FROM map_daily)
	`).Scan(&b.SourceFrom, &b.StoredFrom, &b.StoredTo)
	return b, wrapRead("MapUsageBounds", err)
}

// RefreshMapUsage is step 3: it replaces the days in [from, to), which must
// both be midnight UTC.  Hours past MapHourlyRetention only go into map_daily.
func (r *Repository) RefreshMapUsage(ctx context.Context, from, to time.Time) error {
	const op = "RefreshMapUsage"
	hourlyFrom := from
	if cutoff := time.Now().Add(-MapHourlyRetention).UTC().Truncate(24 * time.Hour); cutoff.After(from) {
		hourlyFrom = cutoff
	}

	return r.inTx(ctx, op, func(q querier) error {
		if _, err := r.exec(ctx, q, op, mapStatsLock); err != nil {
			return err
		}
		if hourlyFrom.Before(to) {
			if _, err := r.exec(ctx, q, op, `DELETE FROM map_hourly WHERE bucket >= $1 AND bucket < $2`, hourlyFrom, to); err != nil {
				return err
			}
			if _, err := r.exec(ctx, q, op, `
				INSERT INTO map_hourly (canonical_map_id, bucket, family_id, player_hours, peak,
				                        populated_hours, populated_player_hours)
				SELECT canonical_map_id, bucket, family_id, player_hours, peak,
				       populated_hours, populated_player_hours
				FROM map_usage_1h WHERE bucket >= $1 AND bucket < $2
			`, hourlyFrom, to); err != nil {
				return err
			}
		}
		if _, err := r.exec(ctx, q, op, `
			DELETE FROM map_daily
			WHERE day >= ($1::timestamptz AT TIME ZONE 'UTC')::date
			  AND day <  ($2::timestamptz AT TIME ZONE 'UTC')::date
		`, from, to); err != nil {
			return err
		}
		_, err := r.exec(ctx, q, op, `
			INSERT INTO map_daily (canonical_map_id, day, family_id, player_hours, peak, peak_at,
			                       populated_hours, populated_player_hours)
			SELECT canonical_map_id, (bucket AT TIME ZONE 'UTC')::date, family_id,
			       sum(player_hours), max(peak),
			       (array_agg(bucket ORDER BY peak DESC, bucket))[1],
			       sum(populated_hours), sum(populated_player_hours)
			FROM map_usage_1h WHERE bucket >= $1 AND bucket < $2
			GROUP BY 1, 2, 3
		`, from, to)
		return err
	})
}

// PruneMapHourly deletes hours past MapHourlyRetention.
func (r *Repository) PruneMapHourly(ctx context.Context) (int64, error) {
	tag, err := r.exec(ctx, r.pool, "PruneMapHourly",
		`DELETE FROM map_hourly WHERE bucket < $1`, time.Now().Add(-MapHourlyRetention).UTC().Truncate(24*time.Hour))
	return tag.RowsAffected(), err
}

// Takes minPlays through Sprintf: CREATE TABLE AS cannot take a parameter.
const reportedMapsSQL = `
	CREATE TEMP TABLE reported ON COMMIT DROP AS
	SELECT mc.canonical_map_id, COALESCE(r.game_mode, 0)::smallint AS game_mode, min(h.valid_from) AS first_seen
	FROM server_maps_history h
	JOIN map_canonical mc       ON mc.map_id = h.map_id
	JOIN server_maps_registry r ON r.id = mc.canonical_map_id
	GROUP BY mc.canonical_map_id, r.game_mode
	HAVING count(*) >= %d AND NOT bool_or(mc.is_junk)
`

const reportWindowsSQL = `
	CREATE TEMP TABLE windows ON COMMIT DROP AS
	SELECT key, date_trunc('hour', now()) - len AS since, date_trunc('hour', now()) - 2 * len AS prev_since
	FROM (VALUES ('24h', interval '24 hours'), ('7d', interval '7 days'), ('30d', interval '30 days'),
	             ('12m', interval '12 months'), ('all', NULL)) v(key, len)
`

// The runs map_sessions does not hold yet: still open, or ended too recently.
// History rows stay open when a server goes down, so an open run only counts as
// live while its server is online and still on that map.
//
// The peak and wave read hourly rows for the hours the run fills completely (no other
// map was on then) and 5-minute rows for its edges, as a run can last months.
// "counted" folds families as map_sessions_folded does, with stored sessions
// taking precedence; live_since looks at every live run.
const unstoredRunsSQL = `
	CREATE TEMP TABLE unstored_runs ON COMMIT DROP AS
	WITH h AS (
	  SELECT h.id, h.server_id, mc.canonical_map_id, h.valid_from,
	         COALESCE(h.valid_to, 'infinity') AS valid_to
	  FROM server_maps_history h
	  JOIN map_canonical mc ON mc.map_id = h.map_id
	  LEFT JOIN (SELECT server_id, max(started) AS started
	             FROM map_sessions GROUP BY server_id) s ON s.server_id = h.server_id
	  WHERE s.started IS NULL OR h.valid_from >= s.started
	), ` + runsCTE + `, kept AS (
	  SELECT r.*, sc.canonical_id AS family_id, r.ended = 'infinity' AS live,
	         time_bucket('1 hour', r.started) + interval '1 hour' AS full_from,
	         CASE WHEN r.ended = 'infinity' THEN 'infinity' ELSE time_bucket('1 hour', r.ended) END AS full_to
	  FROM runs r
	  JOIN server_canonical sc ON sc.server_id = r.server_id
	  WHERE NOT EXISTS (SELECT 1 FROM map_sessions s WHERE s.first_history_id = r.first_history_id)
	    AND NOT EXISTS (SELECT 1 FROM aggregate_excluded_families x WHERE x.canonical_id = sc.canonical_id)
	    AND (r.ended < 'infinity' OR EXISTS (
	      SELECT 1 FROM server_current c
	      JOIN map_canonical cm ON cm.map_id = c.map_registry_id
	      WHERE c.server_id = r.server_id AND cm.canonical_map_id = r.canonical_map_id
	        AND c.online AND c.timestamp > now() - interval '1 hour'))
	)
	SELECT k.canonical_map_id, k.family_id, k.started, k.live, p.peak, p.max_wave,
	       NOT EXISTS (
	         SELECT 1 FROM kept o
	         WHERE o.family_id = k.family_id AND o.canonical_map_id = k.canonical_map_id
	           AND o.server_id < k.server_id AND o.started <= k.ended AND o.ended >= k.started)
	       AND NOT EXISTS (
	         SELECT 1 FROM server_canonical sc
	         JOIN map_sessions o ON o.server_id = sc.server_id
	         WHERE sc.canonical_id = k.family_id AND o.canonical_map_id = k.canonical_map_id
	           AND o.server_id <> k.server_id AND o.started <= k.ended AND o.ended >= k.started) AS counted
	FROM kept k
	CROSS JOIN LATERAL (
	  SELECT max(e.max_players)::int AS peak,
	         max(e.max_wave) FILTER (WHERE e.max_wave > 0 AND e.max_wave < ` + waveSanityMax + `)::int AS max_wave
	  FROM (
	    SELECT m.max_players, m.max_wave
	    FROM server_stats_1h m
	    WHERE m.server_id = k.server_id AND m.bucket >= k.full_from AND m.bucket < k.full_to
	    UNION ALL
	    SELECT m.max_players, m.max_wave
	    FROM server_stats_5m m JOIN map_canonical mc ON mc.map_id = m.map_registry_id
	    WHERE m.server_id = k.server_id AND mc.canonical_map_id = k.canonical_map_id
	      AND m.bucket >= time_bucket('5 minutes', k.started) AND m.bucket < k.full_from AND m.bucket <= k.ended
	    UNION ALL
	    SELECT m.max_players, m.max_wave
	    FROM server_stats_5m m JOIN map_canonical mc ON mc.map_id = m.map_registry_id
	    WHERE NOT k.live AND m.server_id = k.server_id AND mc.canonical_map_id = k.canonical_map_id
	      AND m.bucket >= GREATEST(k.full_from, k.full_to) AND m.bucket <= k.ended
	  ) e
	) p
`

// The sessions the report counts, each with the share of its players that are
// there for the next map. Only a real change of map has one: to a different
// map, within 10 minutes, with at least 2 players on at the end. Placeholder
// maps are left out before looking for the next one, since a restarting server
// often reports "Unknown" for a moment between two maps.
const sessionsSQL = `
	CREATE TEMP TABLE sessions ON COMMIT DROP AS
	SELECT f.*, CASE WHEN n.map_id <> f.canonical_map_id AND f.end_players >= 2
	                  AND n.started BETWEEN f.ended AND f.ended + interval '10 minutes'
	                 THEN n.start_players / f.end_players END AS kept_ratio
	FROM map_sessions_folded f
	LEFT JOIN (
	  SELECT s.first_history_id, LEAD(s.canonical_map_id) OVER w AS map_id,
	         LEAD(s.started) OVER w AS started, LEAD(s.start_players) OVER w AS start_players
	  FROM map_sessions s
	  JOIN map_canonical mc ON mc.map_id = s.canonical_map_id
	  WHERE NOT mc.is_junk
	  WINDOW w AS (PARTITION BY s.server_id ORDER BY s.started, s.first_history_id)
	) n ON n.first_history_id = f.first_history_id
`

// Sandbox has no match to finish, so it is left out of every match length.
// 1 is the game's own ordinal (common/Gamemode.ts).
const hasMatchLength = `r.game_mode <> 1`

// Only Survival (0) is about waves.
const hasWaves = `r.game_mode = 0 AND s.sessions > 0`

const buildMapStatsSQL = `
	WITH usage AS (
	  SELECT w.key, w.since, h.canonical_map_id, h.family_id, h.bucket AS at, h.bucket AS peak_at,
	         h.player_hours, h.peak, h.populated_hours, h.populated_player_hours
	  FROM windows w JOIN map_hourly h ON h.bucket >= w.prev_since
	  WHERE w.key IN ('24h', '7d', '30d')
	  UNION ALL
	  SELECT w.key, w.since, d.canonical_map_id, d.family_id, d.day::timestamp AT TIME ZONE 'UTC', d.peak_at,
	         d.player_hours, d.peak, d.populated_hours, d.populated_player_hours
	  FROM windows w JOIN map_daily d
	    ON w.since IS NULL OR d.day >= (w.since AT TIME ZONE 'UTC')::date
	  WHERE w.key IN ('12m', 'all')
	), u AS (
	  SELECT key, canonical_map_id,
	         COALESCE(sum(player_hours) FILTER (WHERE cur), 0) AS player_hours,
	         COALESCE(sum(player_hours) FILTER (WHERE NOT cur), 0) AS prev_player_hours,
	         max(peak) FILTER (WHERE cur) AS peak,
	         (array_agg(peak_at ORDER BY peak DESC, peak_at) FILTER (WHERE cur))[1] AS peak_at,
	         COALESCE(sum(populated_hours) FILTER (WHERE cur), 0) AS populated_hours,
	         COALESCE(sum(populated_player_hours) FILTER (WHERE cur), 0) AS populated_player_hours,
	         count(DISTINCT family_id) FILTER (WHERE cur) AS servers
	  FROM (SELECT *, (key IN ('12m', 'all') OR at >= since) AS cur FROM usage) x
	  GROUP BY key, canonical_map_id
	), s AS (
	  SELECT key, canonical_map_id, count(*) AS sessions,
	         percentile_cont(0.5) WITHIN GROUP (ORDER BY online_minutes) AS median_minutes,
	         percentile_cont(0.5) WITHIN GROUP (ORDER BY kept_ratio) AS kept_ratio,
	         count(kept_ratio) AS kept_changes,
	         percentile_cont(0.5) WITHIN GROUP (ORDER BY max_wave) FILTER (WHERE finished) AS median_wave,
	         count(max_wave) FILTER (WHERE finished) AS wave_runs,
	         max(max_wave) AS best_wave
	  FROM (
	    SELECT w.key, f.canonical_map_id, f.online_minutes, f.kept_ratio, f.max_wave, true AS finished
	    FROM windows w JOIN sessions f ON w.since IS NULL OR f.ended >= w.since
	    WHERE f.peak >= 2
	    UNION ALL
	    SELECT w.key, r.canonical_map_id, NULL, NULL, r.max_wave, false  -- no length or next map yet; medians skip it
	    FROM windows w CROSS JOIN unstored_runs r
	    WHERE r.counted AND r.peak >= 2
	  ) x
	  GROUP BY key, canonical_map_id
	), live AS (
	  SELECT canonical_map_id, min(started) AS live_since FROM unstored_runs WHERE live GROUP BY 1
	), last AS (
	  SELECT canonical_map_id, max(day) AS last_played FROM map_daily GROUP BY 1
	)
	INSERT INTO map_stats (canonical_map_id, window_key, game_mode, player_hours, prev_player_hours,
	                       peak, peak_at, populated_hours, avg_when_populated, servers, sessions,
	                       median_minutes, kept_ratio, kept_changes, median_wave, wave_runs, best_wave,
	                       first_seen, last_played, live_since, computed_at)
	SELECT r.canonical_map_id, w.key, r.game_mode,
	       COALESCE(u.player_hours, 0),
	       CASE WHEN w.key IN ('24h', '7d', '30d') THEN COALESCE(u.prev_player_hours, 0) END,
	       u.peak, u.peak_at, COALESCE(u.populated_hours, 0),
	       u.populated_player_hours / NULLIF(u.populated_hours, 0),
	       COALESCE(u.servers, 0), COALESCE(s.sessions, 0),
	       CASE WHEN ` + hasMatchLength + ` THEN s.median_minutes END, s.kept_ratio, COALESCE(s.kept_changes, 0),
	       CASE WHEN ` + hasWaves + ` THEN s.median_wave END,
	       CASE WHEN ` + hasWaves + ` THEN s.wave_runs ELSE 0 END,
	       CASE WHEN ` + hasWaves + ` THEN s.best_wave END,
	       r.first_seen, l.last_played, live.live_since, now()
	FROM reported r
	CROSS JOIN windows w
	LEFT JOIN u ON u.canonical_map_id = r.canonical_map_id AND u.key = w.key
	LEFT JOIN s ON s.canonical_map_id = r.canonical_map_id AND s.key = w.key
	LEFT JOIN live ON live.canonical_map_id = r.canonical_map_id
	LEFT JOIN last l ON l.canonical_map_id = r.canonical_map_id
	WHERE w.key = 'all' OR u.player_hours > 0 OR u.prev_player_hours > 0
`

const buildMapOverviewSQL = `
	WITH totals AS (
	  SELECT m.window_key, COALESCE(m.game_mode, -1) AS game_mode,
	         count(*) FILTER (WHERE m.player_hours > 0) AS maps_played,
	         sum(m.player_hours) AS player_hours,
	         count(*) FILTER (WHERE m.first_seen >= w.since) AS new_maps,
	         sum(m.player_hours) FILTER (WHERE m.first_seen >= now() - interval '30 days')
	           / NULLIF(sum(m.player_hours), 0) AS share_fresh
	  FROM map_stats m JOIN windows w ON w.key = m.window_key
	  GROUP BY GROUPING SETS ((m.window_key, m.game_mode), (m.window_key))
	), lengths AS (
	  SELECT w.key AS window_key, COALESCE(r.game_mode, -1) AS game_mode,
	         percentile_cont(0.5) WITHIN GROUP (ORDER BY f.online_minutes) AS median_minutes,
	         ARRAY[count(*) FILTER (WHERE online_minutes < 10),
	               count(*) FILTER (WHERE online_minutes >= 10  AND online_minutes < 20),
	               count(*) FILTER (WHERE online_minutes >= 20  AND online_minutes < 30),
	               count(*) FILTER (WHERE online_minutes >= 30  AND online_minutes < 45),
	               count(*) FILTER (WHERE online_minutes >= 45  AND online_minutes < 60),
	               count(*) FILTER (WHERE online_minutes >= 60  AND online_minutes < 90),
	               count(*) FILTER (WHERE online_minutes >= 90  AND online_minutes < 120),
	               count(*) FILTER (WHERE online_minutes >= 120)]::int[] AS length_hist
	  FROM windows w
	  JOIN sessions f ON w.since IS NULL OR f.ended >= w.since
	  JOIN reported r ON r.canonical_map_id = f.canonical_map_id
	  WHERE f.peak >= 2 AND ` + hasMatchLength + `
	  GROUP BY GROUPING SETS ((w.key, r.game_mode), (w.key))
	), maps AS (
	  SELECT COALESCE(game_mode, -1) AS game_mode, count(*) AS reported_maps
	  FROM reported GROUP BY GROUPING SETS ((game_mode), ())
	)
	INSERT INTO map_overview
	SELECT t.window_key, t.game_mode, m.reported_maps, t.maps_played, t.player_hours, t.new_maps,
	       t.share_fresh, l.median_minutes, COALESCE(l.length_hist, '{0,0,0,0,0,0,0,0}'), now()
	FROM totals t
	JOIN maps m USING (game_mode)
	LEFT JOIN lengths l USING (window_key, game_mode)
`

// Maps first seen in the first 7 days of data may be older than that, so their
// "first week" means nothing. Data starts where both the map history and the
// daily usage do.
const buildMapRetentionSQL = `
	INSERT INTO map_retention (canonical_map_id, game_mode, first_day, week_one_hours, week_four_hours)
	SELECT r.canonical_map_id, r.game_mode, r.first_day,
	       COALESCE(sum(d.player_hours) FILTER (WHERE d.day < r.first_day + 7), 0),
	       COALESCE(sum(d.player_hours) FILTER (WHERE d.day >= r.first_day + 23), 0)
	FROM (SELECT canonical_map_id, game_mode, (first_seen AT TIME ZONE 'UTC')::date AS first_day FROM reported) r
	JOIN map_daily d ON d.canonical_map_id = r.canonical_map_id
	                AND d.day >= r.first_day AND d.day < r.first_day + 30
	WHERE r.first_day >= 7 + GREATEST(
	        (SELECT (min(valid_from) AT TIME ZONE 'UTC')::date FROM server_maps_history),
	        (SELECT min(day) FROM map_daily))
	  AND r.first_day + 30 <= (now() AT TIME ZONE 'UTC')::date
	GROUP BY r.canonical_map_id, r.game_mode, r.first_day
`

// serverWindow is what the server pages' map statistics cover.
const serverWindow = `date_trunc('hour', now()) - interval '30 days'`

// What each server family ran per hour, folded as in map_usage_1h: registry
// rows add up per address, then the highest address wins. Unlike that view it
// keeps the hours nobody was on, and it leaves out placeholder maps.
const serverMapHoursSQL = `
	CREATE TEMP TABLE server_map_hours ON COMMIT DROP AS
	WITH per_server AS (
	  SELECT m.bucket, m.server_id, mc.canonical_map_id,
	         sum(m.sum_players) AS sum_players, sum(m.online_samples) AS online_samples
	  FROM server_stats_1h_by_map m
	  JOIN map_canonical mc ON mc.map_id = m.map_registry_id
	  WHERE m.bucket >= ` + serverWindow + ` AND NOT mc.is_junk
	  GROUP BY m.bucket, m.server_id, mc.canonical_map_id
	)
	SELECT sc.canonical_id AS family_id, p.canonical_map_id, p.bucket,
	       max(p.sum_players) * 300 / 3600.0 AS player_hours,
	       max(p.online_samples) * 300 / 3600.0 AS online_hours
	FROM per_server p
	JOIN server_canonical sc ON sc.server_id = p.server_id
	WHERE NOT EXISTS (SELECT 1 FROM aggregate_excluded_families x WHERE x.canonical_id = sc.canonical_id)
	GROUP BY sc.canonical_id, p.canonical_map_id, p.bucket
	HAVING max(p.online_samples) > 0
`

// A map comes back when a different one ran in between, so a restart on the
// same map is not a return.
const buildServerRotationSQL = `
	WITH per_map AS (
	  SELECT family_id, canonical_map_id, sum(player_hours) AS player_hours
	  FROM server_map_hours GROUP BY family_id, canonical_map_id
	), maps AS (
	  SELECT family_id, count(*) AS maps, max(player_hours) / NULLIF(sum(player_hours), 0) AS top_share
	  FROM per_map GROUP BY family_id
	), runs AS (
	  SELECT s.family_id, s.canonical_map_id, s.started,
	         LAG(s.canonical_map_id) OVER (PARTITION BY s.family_id ORDER BY s.started, s.first_history_id) AS map_before,
	         LAG(s.ended) OVER (PARTITION BY s.family_id, s.canonical_map_id ORDER BY s.started, s.first_history_id) AS left_at
	  FROM sessions s
	  JOIN map_canonical mc ON mc.map_id = s.canonical_map_id
	  WHERE s.ended >= ` + serverWindow + ` AND NOT mc.is_junk
	), returns AS (
	  SELECT family_id, count(*) AS returns,
	         percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM started - left_at) / 60) AS return_minutes
	  FROM runs
	  WHERE left_at <= started AND map_before <> canonical_map_id
	  GROUP BY family_id
	)
	INSERT INTO server_rotation (family_id, maps, top_share, return_minutes, returns, computed_at)
	SELECT m.family_id, m.maps, m.top_share, r.return_minutes, COALESCE(r.returns, 0), now()
	FROM maps m LEFT JOIN returns r USING (family_id)
`

// "Against usual" settings. The ratio is (actual + smoothing) / (expected +
// smoothing) player-hours, which keeps small samples close to 1.
const (
	usualSmoothingHours = `5`
	usualMinOnlineHours = `5`
	usualMinDays        = `3`
)

// What a server usually gets is its mean players per UTC hour of day, weekdays
// and weekends apart, over its OTHER maps only. A map is compared only over the
// hours some other map also ran in, on both sides of the ratio, and needs
// enough of those to say anything.
const buildServerMapStatsSQL = `
	WITH slots AS (
	  SELECT family_id, canonical_map_id,
	         EXTRACT(HOUR FROM bucket AT TIME ZONE 'UTC') AS hour,
	         EXTRACT(ISODOW FROM bucket AT TIME ZONE 'UTC') >= 6 AS weekend,
	         sum(player_hours) AS ph, sum(online_hours) AS oh
	  FROM server_map_hours GROUP BY 1, 2, 3, 4
	), others AS (
	  SELECT s.family_id, s.canonical_map_id, s.ph, s.oh,
	         sum(s.ph) OVER w - s.ph AS other_ph, sum(s.oh) OVER w - s.oh AS other_oh
	  FROM slots s
	  WINDOW w AS (PARTITION BY s.family_id, s.hour, s.weekend)
	), usual AS (
	  SELECT family_id, canonical_map_id, sum(oh) AS compared_hours,
	         (sum(ph) + ` + usualSmoothingHours + `) / (sum(oh * other_ph / other_oh) + ` + usualSmoothingHours + `) AS ratio
	  FROM others WHERE other_oh > 0
	  GROUP BY family_id, canonical_map_id
	), ran AS (
	  SELECT family_id, canonical_map_id, sum(player_hours) AS player_hours, sum(online_hours) AS online_hours,
	         count(DISTINCT (bucket AT TIME ZONE 'UTC')::date) AS days
	  FROM server_map_hours GROUP BY family_id, canonical_map_id
	), plays AS (
	  SELECT family_id, canonical_map_id, count(*) AS sessions,
	         percentile_cont(0.5) WITHIN GROUP (ORDER BY online_minutes) AS median_minutes,
	         percentile_cont(0.5) WITHIN GROUP (ORDER BY kept_ratio) AS kept_ratio,
	         count(kept_ratio) AS kept_changes
	  FROM (
	    SELECT family_id, canonical_map_id, online_minutes, kept_ratio
	    FROM sessions WHERE peak >= 2 AND ended >= ` + serverWindow + `
	    UNION ALL
	    SELECT family_id, canonical_map_id, NULL, NULL FROM unstored_runs WHERE counted AND peak >= 2
	  ) x
	  GROUP BY family_id, canonical_map_id
	)
	INSERT INTO server_map_stats (family_id, canonical_map_id, player_hours, online_hours, vs_usual,
	                              sessions, median_minutes, kept_ratio, kept_changes, computed_at)
	SELECT r.family_id, r.canonical_map_id, r.player_hours, r.online_hours,
	       CASE WHEN r.days >= ` + usualMinDays + ` AND u.compared_hours >= ` + usualMinOnlineHours + ` THEN u.ratio END,
	       COALESCE(p.sessions, 0), CASE WHEN m.game_mode <> 1 THEN p.median_minutes END,
	       p.kept_ratio, COALESCE(p.kept_changes, 0), now()
	FROM ran r
	JOIN server_maps_registry m ON m.id = r.canonical_map_id
	LEFT JOIN usual u USING (family_id, canonical_map_id)
	LEFT JOIN plays p USING (family_id, canonical_map_id)
`

// BuildMapReport is step 4: it replaces every table the pages read in one
// transaction, so readers keep the old report until the new one is complete.
// Maps with fewer than minPlays history rows are left out.
func (r *Repository) BuildMapReport(ctx context.Context, minPlays int) (int64, error) {
	const op = "BuildMapReport"
	var written int64
	err := r.inTx(ctx, op, func(q querier) error {
		for _, sql := range []string{
			mapStatsLock,
			fmt.Sprintf(reportedMapsSQL, minPlays),
			reportWindowsSQL,
			sessionsSQL,
			unstoredRunsSQL,
			`DELETE FROM map_stats`,
			buildMapStatsSQL,
			`DELETE FROM map_overview`,
			buildMapOverviewSQL,
			`DELETE FROM map_retention`,
			buildMapRetentionSQL,
			serverMapHoursSQL,
			`DELETE FROM server_rotation`,
			buildServerRotationSQL,
			`DELETE FROM server_map_stats`,
			buildServerMapStatsSQL,
		} {
			tag, err := r.exec(ctx, q, op, sql)
			if err != nil {
				return err
			}
			if sql == buildMapStatsSQL {
				written = tag.RowsAffected()
			}
		}
		return nil
	})
	return written, err
}

// wrapRead tags a failed read with its operation, and leaves nil alone.
func wrapRead(op string, err error) error {
	if err == nil {
		return nil
	}
	return &OperationError{Operation: op, Err: err}
}
