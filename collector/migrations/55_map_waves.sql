-- Waves reached. Stored for every session, reported for Survival only.
ALTER TABLE map_sessions
  ADD COLUMN max_wave int;   -- NULL when no believable wave was seen

-- Sessions are inserted once and never updated, so old rows would stay NULL.
-- The next map stats cycle rebuilds them all; the report stays up meanwhile.
TRUNCATE map_sessions;

-- The same view again, for the new column.
DROP VIEW map_sessions_folded;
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

ALTER TABLE map_stats
  ADD COLUMN median_wave real,                    -- of the finished runs
  ADD COLUMN wave_runs   int NOT NULL DEFAULT 0,  -- finished runs it is the median of
  ADD COLUMN best_wave   int;                     -- includes runs still going
