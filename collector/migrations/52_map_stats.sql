-- ─────────────────────────────────────────────────────────────────────────────
-- 52_map_stats.sql
--
-- Precomputed map statistics behind /maps and /maps/<id>. The collector fills
-- everything here (collector/internal/mapstats, hourly) from the continuous
-- aggregates and server_maps_history; the backend only reads. Nothing here is
-- the only copy of anything except the 'manual' rows of map_canonical.
--
--   server_maps_registry -> map_canonical   which registry rows are one map
--   server_maps_history  -> map_sessions    finished runs of a map on a server
--   server_stats_1h_by_map -> map_hourly (90 days), map_daily (forever)
--   all of the above     -> map_stats, map_overview (the report the pages read)
--
-- A logical map is one exact map_name + game_mode; its id is the group's lowest
-- registry id. To merge two maps by hand, point the LOWEST row of one group at
-- the other group's id and the rest of its group follows:
--
--   UPDATE map_canonical SET canonical_map_id = <target id>, source = 'manual'
--   WHERE map_id = <id of the map to fold in>;
--
-- The next hourly run notices (see map_stats_state) and rebuilds what changed.
-- No grants: the backend's stats connection owns these tables. A separate
-- read-only role would need SELECT on all of them.
--
-- The tables start empty; the collector's first run is the backfill.
-- ─────────────────────────────────────────────────────────────────────────────

-- Registry row -> logical map. Rows with source = 'manual' are never overwritten.
CREATE TABLE map_canonical (
  map_id           int PRIMARY KEY REFERENCES server_maps_registry(id) ON DELETE CASCADE,
  canonical_map_id int NOT NULL REFERENCES server_maps_registry(id),
  is_junk          boolean NOT NULL DEFAULT false,   -- placeholder names
  source           text NOT NULL DEFAULT 'rule' CHECK (source IN ('rule','manual')),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON map_canonical (canonical_map_id);

-- One finished run of the same map on one server address.
CREATE TABLE map_sessions (
  first_history_id int PRIMARY KEY,
  server_id        int NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  canonical_map_id int NOT NULL REFERENCES server_maps_registry(id),
  started          timestamptz NOT NULL,
  ended            timestamptz NOT NULL,
  history_rows     int NOT NULL,
  online_minutes   int,    -- NULL when server_stats_5m has no data for the session
  peak             int
);
CREATE INDEX ON map_sessions (server_id, started);
CREATE INDEX ON map_sessions (canonical_map_id, ended DESC);

-- Per map, hour and server family. Hours with no players are not stored. Keep 90 days.
CREATE TABLE map_hourly (
  canonical_map_id       int NOT NULL,
  bucket                 timestamptz NOT NULL,
  family_id              int NOT NULL,
  player_hours           real NOT NULL,
  peak                   int NOT NULL,
  populated_hours        real NOT NULL,
  populated_player_hours real NOT NULL,
  PRIMARY KEY (canonical_map_id, bucket, family_id)
);
CREATE INDEX ON map_hourly (bucket);

-- Same, per UTC day. Kept forever.
CREATE TABLE map_daily (
  canonical_map_id       int NOT NULL,
  day                    date NOT NULL,
  family_id              int NOT NULL,
  player_hours           real NOT NULL,
  peak                   int NOT NULL,
  peak_at                timestamptz NOT NULL,
  populated_hours        real NOT NULL,
  populated_player_hours real NOT NULL,
  PRIMARY KEY (canonical_map_id, day, family_id)
);
CREATE INDEX ON map_daily (day);

-- The report: one row per reported map per window. Every reported map has an 'all' row.
CREATE TABLE map_stats (
  canonical_map_id   int NOT NULL REFERENCES server_maps_registry(id),
  window_key         text NOT NULL CHECK (window_key IN ('24h','7d','30d','12m','all')),
  game_mode          smallint NOT NULL,
  player_hours       real NOT NULL,
  prev_player_hours  real,          -- 24h, 7d and 30d only
  peak               int,
  peak_at            timestamptz,   -- hour bucket
  populated_hours    real NOT NULL,
  avg_when_populated real,
  servers            int NOT NULL,
  sessions           int NOT NULL,
  median_minutes     real,
  first_seen         timestamptz NOT NULL,
  last_played        date,          -- last day with a player on it
  computed_at        timestamptz NOT NULL,
  PRIMARY KEY (canonical_map_id, window_key)
);
CREATE INDEX ON map_stats (window_key, player_hours DESC);

-- Index-page strip and match-length histogram. game_mode -1 = all modes.
CREATE TABLE map_overview (
  window_key     text NOT NULL,
  game_mode      smallint NOT NULL,
  reported_maps  int NOT NULL,
  maps_played    int NOT NULL,
  player_hours   real NOT NULL,
  new_maps       int NOT NULL,
  share_fresh    real,             -- share of player-hours on maps first seen in the last 30 days
  median_minutes real,
  length_hist    int[] NOT NULL,   -- 0-10, 10-20, 20-30, 30-45, 45-60, 60-90, 90-120, 120+ min
  computed_at    timestamptz NOT NULL,
  PRIMARY KEY (window_key, game_mode)
);

-- Usage per map, hour and family: sum registry rows per address, then max across addresses.
CREATE VIEW map_usage_1h AS
WITH per_server AS (
  SELECT m.bucket, m.server_id, mc.canonical_map_id,
         sum(m.sum_players) AS sum_players,
         sum(m.samples)     AS samples,
         max(m.max_players) AS peak
  FROM server_stats_1h_by_map m
  JOIN map_canonical mc ON mc.map_id = m.map_registry_id
  GROUP BY m.bucket, m.server_id, mc.canonical_map_id
), per_family AS (
  SELECT p.bucket, sc.canonical_id AS family_id, p.canonical_map_id,
         max(p.sum_players) AS sum_players,
         max(p.samples)     AS samples,
         max(p.peak)        AS peak
  FROM per_server p
  JOIN server_canonical sc ON sc.server_id = p.server_id
  WHERE NOT EXISTS (SELECT 1 FROM aggregate_excluded_families x
                    WHERE x.canonical_id = sc.canonical_id)
  GROUP BY p.bucket, sc.canonical_id, p.canonical_map_id
)
SELECT canonical_map_id, bucket, family_id,
       (sum_players * 300 / 3600.0)::real AS player_hours,
       peak::int AS peak,
       (CASE WHEN peak >= 2 THEN samples     ELSE 0 END * 300 / 3600.0)::real AS populated_hours,
       (CASE WHEN peak >= 2 THEN sum_players ELSE 0 END * 300 / 3600.0)::real AS populated_player_hours
FROM per_family
WHERE peak > 0;

-- Sessions without excluded families, and without the same match seen through a second address.
CREATE VIEW map_sessions_folded AS
SELECT s.*, sc.canonical_id AS family_id
FROM map_sessions s
JOIN server_canonical sc ON sc.server_id = s.server_id
WHERE NOT EXISTS (SELECT 1 FROM aggregate_excluded_families x
                  WHERE x.canonical_id = sc.canonical_id)
  AND NOT EXISTS (
    SELECT 1
    FROM server_canonical sc2
    JOIN map_sessions o ON o.server_id = sc2.server_id
    WHERE sc2.canonical_id = sc.canonical_id
      AND sc2.server_id < s.server_id
      AND o.canonical_map_id = s.canonical_map_id
      AND o.started <= s.ended AND o.ended >= s.started);

-- What the stored usage and sessions were built against: server families,
-- excluded families and manual map rows. When the live value differs, history
-- was folded under old rules and the collector rebuilds it. One row.
CREATE TABLE map_stats_state (
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  identity_hash text NOT NULL,
  rebuilt_at    timestamptz NOT NULL DEFAULT now()
);
