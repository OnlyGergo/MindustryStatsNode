-- When the map's longest current run began, NULL while no online server is on
-- it. The report fills it from the runs map_sessions does not hold yet.
ALTER TABLE map_stats ADD COLUMN live_since timestamptz;
