-- Player-hours of a map in its first week and in its fourth, for maps seen for
-- at least 30 full days. Rebuilt with the report.
CREATE TABLE map_retention (
  canonical_map_id int PRIMARY KEY REFERENCES server_maps_registry(id),
  game_mode        smallint NOT NULL,
  first_day        date NOT NULL,   -- day 1, UTC
  week_one_hours   real NOT NULL,   -- days 1-7
  week_four_hours  real NOT NULL    -- days 24-30
);
