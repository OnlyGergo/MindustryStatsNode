-- The maps each server family ran in the last 30 days. Rebuilt with the report.
-- Includes maps too rare for a row in map_stats; those have no page to link to.
CREATE TABLE server_map_stats (
  family_id        int  NOT NULL,
  canonical_map_id int  NOT NULL REFERENCES server_maps_registry(id) ON DELETE CASCADE,
  player_hours     real NOT NULL,
  online_hours     real NOT NULL,           -- time it ran, played or not
  vs_usual         real,                    -- 1 = as usual for those hours; NULL = can't tell
  sessions         int  NOT NULL DEFAULT 0, -- runs with two or more players, running ones included
  median_minutes   real,                    -- finished runs only; NULL for Sandbox
  kept_ratio       real,                    -- as in map_stats
  kept_changes     int  NOT NULL DEFAULT 0,
  computed_at      timestamptz NOT NULL,
  PRIMARY KEY (family_id, canonical_map_id)
);
