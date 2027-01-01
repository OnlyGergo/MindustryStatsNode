-- ─────────────────────────────────────────────────────────────────────────────
-- 59_datacenter_blocked.sql
--
-- servers.datacenter_blocked decides which collector polls an address, so that
-- each one is polled, and written, by a single collector:
--
--   false  the primary collector (COLLECTOR_ROLE=primary, the default)
--   true   the secondary one (COLLECTOR_ROLE=secondary), which could reach it
--          when the primary could not
--
-- The collectors maintain it themselves: whoever gets an answer sets it (see
-- GetServers and BulkUpdateLastSeen in internal/repository/servers.go).
-- Without a secondary every row stays false. To retire one:
--
--     UPDATE servers SET datacenter_blocked = false WHERE datacenter_blocked;
--
-- collector_secondary_rw is the secondary's role: what one polling cycle and
-- resubmit-fallback need and nothing else, so no DDL, no migrations and no user
-- tables. Like app_user_rw (32_users_sessions.sql) it is NOLOGIN; the login
-- user is created once by hand so its password stays out of git:
--
--     CREATE USER collector_secondary PASSWORD '...' IN ROLE collector_secondary_rw;
--
-- A later migration that makes the polling path touch something new must GRANT
-- it here too.
-- ─────────────────────────────────────────────────────────────────────────────

alter table servers
    add column if not exists datacenter_blocked boolean not null default false;

do $$
begin
    if not exists (select 1 from pg_roles where rolname = 'collector_secondary_rw') then
        create role collector_secondary_rw nologin;
    end if;
end $$;

grant usage on schema public to collector_secondary_rw;

grant select on servers, server_canonical, server_groups to collector_secondary_rw;
grant update (last_seen, updated_at, datacenter_blocked, country_code,
              latitude, longitude, resolved_ip, resolved_port)
    on servers to collector_secondary_rw;

grant insert on server_stats to collector_secondary_rw;
grant select, insert, update on server_current, server_peaks to collector_secondary_rw;

grant select, insert on server_motds_registry, server_maps_registry, gamemode_registry
    to collector_secondary_rw;
grant select, insert on server_motds_history, server_maps_history to collector_secondary_rw;
grant update (valid_to) on server_motds_history, server_maps_history to collector_secondary_rw;

-- The id sequences behind those inserts, by lookup since their names differ
-- between databases. Identity columns need no grant, but one does no harm.
do $$
declare
    t   text;
    seq text;
begin
    foreach t in array array['server_motds_registry', 'server_maps_registry', 'gamemode_registry',
                             'server_motds_history', 'server_maps_history']
    loop
        if exists (select 1 from information_schema.columns
                   where table_schema = 'public' and table_name = t and column_name = 'id') then
            seq := pg_get_serial_sequence('public.' || t, 'id');
            if seq is not null then
                execute format('grant usage on sequence %s to collector_secondary_rw', seq);
            end if;
        end if;
    end loop;
end $$;
