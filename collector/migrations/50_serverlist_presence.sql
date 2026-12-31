-- ─────────────────────────────────────────────────────────────────────────────
-- 50_serverlist_presence.sql
--
-- When each address was in each server list: one row per continuous span.
-- server_source_list only holds what is listed right now (a row is deleted
-- when the address leaves the list), and servers.created_at is the tracker's
-- discovery date, not the date the address was added to the list JSON, so
-- neither can say when a server was added or removed.
--
-- Keyed on the ADDRESS, not servers.id: the git backfill
-- (`collector backfill-list-history`) records addresses that left the list
-- before the tracker ever saw them, so they have no servers row. Readers match
-- (host, port) to a servers row and resolve it through server_canonical.
--
--   source = 'git'  : span read from the list file's commit history
--                     (added_at/removed_at are commit dates, *_commit the sha)
--   source = 'live' : span the collector observed on its own refreshes
--
-- removed_at NULL means the address is listed now. The collector opens and
-- closes spans in RefreshServerSourceList; the backfill rewrites a list's
-- 'git' rows wholesale, so it can be rerun.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists serverlist_presence (
    id             serial primary key,
    serverlist_id  integer not null references serverlists on delete cascade,
    host           text not null,
    port           integer not null,
    group_name     text,
    added_at       timestamptz not null,
    removed_at     timestamptz,
    added_commit   text,
    removed_commit text,
    source         text not null check (source in ('git', 'live'))
);

create unique index if not exists uq_serverlist_presence_open
    on serverlist_presence (serverlist_id, host, port) where removed_at is null;

create index if not exists idx_serverlist_presence_address
    on serverlist_presence (host, port);

-- Seed open spans from what is listed now, so the collector has something to
-- close before the backfill has run. first_seen is the closest date there is
-- to "added to the list"; the backfill replaces these with commit dates.
insert into serverlist_presence (serverlist_id, host, port, group_name, added_at, source)
select distinct on (ssl.serverlist_id, s.host, s.port)
       ssl.serverlist_id, s.host, s.port, ssl.display_name, ssl.first_seen, 'live'
from server_source_list ssl
join servers s on s.id = ssl.server_id
order by ssl.serverlist_id, s.host, s.port, ssl.first_seen
on conflict do nothing;
