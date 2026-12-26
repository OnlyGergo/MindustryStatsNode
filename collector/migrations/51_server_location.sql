-- ─────────────────────────────────────────────────────────────────────────────
-- 51_server_location.sql
--
-- Approximate coordinates of the address the poller last reached a row on, from
-- the city mmdb (GEOIP_CITY_MMDB_PATH). Written only when the server answered
-- and the database knows the address; feeds the /locations map. Plain columns:
-- nothing queries them spatially, so PostGIS would be overkill.
-- ─────────────────────────────────────────────────────────────────────────────

alter table servers
    add column if not exists latitude  double precision,
    add column if not exists longitude double precision;
