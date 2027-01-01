-- How varied a server's maps are, over the last 30 days: one row per server
-- family. Rebuilt with the report.
CREATE TABLE server_rotation (
  family_id      int PRIMARY KEY,
  maps           int NOT NULL,            -- distinct maps it ran, played or not
  top_share      real,                    -- share of player-hours on its top map, NULL without any
  return_minutes real,                    -- median time from a map's end to its next start
  returns        int NOT NULL DEFAULT 0,  -- times a map came back, which that is the median of
  computed_at    timestamptz NOT NULL
);
