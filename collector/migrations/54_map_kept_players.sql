-- Mean players at both ends of a session, and from them how the player count
-- changes when a server moves on to its next map.
ALTER TABLE map_sessions
  ADD COLUMN start_players real,   -- mean over its first 15 minutes, NULL without online samples
  ADD COLUMN end_players   real;   -- same, last 15 minutes

-- Sessions are inserted once and never updated, so old rows would stay NULL.
-- The next map stats cycle rebuilds them all; the report stays up meanwhile.
TRUNCATE map_sessions;

-- The same view as in 52; s.* was expanded when it was created.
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
  ADD COLUMN kept_ratio   real,                     -- median of next map's start / this map's end
  ADD COLUMN kept_changes int NOT NULL DEFAULT 0;   -- map changes it is the median of
