# collector

The Go write path for Mindustry Tracker. It owns discovery, polling, geoip and
every database write, plus the SQL migrations. The TypeScript backend keeps the
API and SSR reads; both processes talk to the same Postgres/TimescaleDB and the
schema is unchanged.

```
discovery loop (24h)  ─┐
collection loop (5min) ├─► Postgres  ◄── TS backend (reads only)
processor / batch writer ┘
```

## Build and run

```bash
go build -o collector ./cmd/collector
./collector
```

Run it from `collector/` (or set `MIGRATIONS_DIR`) so it finds `migrations`.

The container image (`docker build collector`) needs no env file. For local runs
`.env`, `backend/.env` and `../backend/.env` are still read if present, and
`ENV_FILE` overrides that search.

## Configuration

Same variable names the TypeScript services read, set as environment variables.

| Variable | Default | Meaning |
|---|---|---|
| `DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_USER` / `DB_PASSWORD` | `localhost` / `5432` / `mindustry_stats` / `postgres` / — | Database connection; `DATABASE_URL` overrides all five |
| `DB_POOL_MAX` / `DB_POOL_MIN` | `20` / `5` | Pool sizing, matching the Sequelize pool |
| `SERVER_LIST_INTERVAL_MS` | `86400000` | Discovery cycle |
| `DATA_COLLECTION_INTERVAL_MS` | `300000` | How often the whole server list is re-queued |
| `FULL_COLLECTION_INTERVAL_MS` | `86400000` | How often a sweep polls every live member of a merged family, not just its primary |
| `MAP_STATS_ENABLED` | `true` | Precompute the map statistics behind `/maps`, on its own goroutine and connections |
| `MAP_STATS_INTERVAL_MS` | `3600000` | How often the map statistics are brought up to date |
| `MAP_STATS_REPORT_INTERVAL_MS` | `0` | Least time between two rebuilds of the map report; `0` is every cycle |
| `MAP_MIN_PLAYS` | `5` | Matches a map needs before it is listed |
| `SERVER_COLLECTION_INTERVAL_MS` | `1000` | Rate-limit window (p-queue's `interval`) |
| `COLLECTION_CONCURRENCY` | `max(4, cores × 1.5)` | Workers; at most `2 ×` this many queries start per window |
| `MINDUSTRY_TIMEOUT_MS` | `1000` | UDP response deadline |
| `QUEUE_POLL_TIMEOUT_MS` | `10000` | How often the result queue is drained and written |
| `RAW_QUEUE_CAPACITY` | `100000` | Bound on the queue between pollers and writer |
| `MIGRATIONS_DIR` | first of `backend/migrations`, `../backend/migrations`, `migrations` | SQL migrations |
| `GEOIP_MMDB_PATH` | `./geoip/country.mmdb` | Country database, refreshed out of band; re-opened at the end of every discovery cycle |
| `GEOIP_CITY_MMDB_PATH` | `./geoip/city.mmdb` | City database for `servers.latitude`/`longitude` (the `/locations` map); re-opened like the country one. MaxMind/DB-IP (`location.latitude`) and flat (`latitude`) layouts both work |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `LOG_DIR` | `./logs` | Daily files `collector-<date>.log` (all levels) and `collector-error-<date>.log` (errors only); `off` disables |
| `LOG_RETAIN_DAYS` | `7` | Days of all-level logs kept |
| `LOG_ERROR_RETAIN_DAYS` | `14` | Days of error logs kept |
| `FALLBACK_DB_PATH` | `./data/fallback.db` | SQLite file for polls Postgres refused; `off` disables. See below |
| `HEALTH_MAX_AGE_MS` | 3 × `DATA_COLLECTION_INTERVAL_MS` | How old the newest inserted sample may be before `collector healthcheck` fails |
| `COLLECTOR_ROLE` | `primary` | `secondary` runs the helper collector, see below |
| `DRY_RUN` | `false` | See below |

A migration whose first line is `--no-tran` has to be run by hand: the
collector reports it and exits without starting, exactly as `database.ts` did.

A missing mmdb is not fatal — lookups return no country code (or no
coordinates, for the city file) until a readable file appears.

## Secondary collector

Optional: a second instance with `COLLECTOR_ROLE=secondary` covers the servers
the primary cannot reach. It writes the same batches to the same tables, but
runs no migrations, discovery, network peaks or map stats, so it only needs
updating when polling or the tables it writes change.

`servers.datacenter_blocked` says which of the two polls a server, and they
maintain it themselves:

- The secondary tries a server once the primary has not reached it for three
  intervals. If it answers, it is flagged, and only the secondary polls it.
  Once a server has been silent for `FULL_COLLECTION_INTERVAL_MS` (24h), the
  secondary only tries it on its full sweep, on startup and then once per that
  interval.
- The primary retries flagged servers on its daily full sweep, and takes back
  any that answer. Silence there is ignored.
- If a flagged server gets no sample for two intervals, the secondary is down,
  and the primary tries it again every cycle. An answer moves it back; silence
  is still ignored, so its history has a gap rather than false offline samples.
  When retiring the secondary for good, clear the flags (see migration 59).

Set `DATA_COLLECTION_INTERVAL_MS` to the same value on both. The secondary
defaults to no log files (`LOG_DIR=off`), 6 database connections and a smaller
queue. Its SQLite fallback keeps online samples only.

Migration 59 creates its database role; add a login user once by hand. In
`psql`, `\password` keeps the password out of the history:

```sql
CREATE USER collector_secondary IN ROLE collector_secondary_rw;
\password collector_secondary
```

Build a static binary, which runs on glibc and musl alike, on any machine:

```bash
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o collector-linux-amd64 ./cmd/collector
```

`deploy/openrc/` has an OpenRC service and its env file. Logs go to
`/run/mindustry-collector/`, which is a tmpfs.

## Database outages

When a stats insert fails, the raw poll results of that batch are saved to the
SQLite file at `FALLBACK_DB_PATH` instead, and polling carries on against the
last server list read. In a container, mount `/app/data` or the file is lost
with it. Starting up still needs the database.

Nothing puts them back automatically. Once Postgres is healthy again:

```bash
collector resubmit-fallback   # docker exec <container> collector resubmit-fallback
```

It derives the rows from the raw polls again, inserts them, and removes them from
the file. It is safe to rerun and to run next to the live collector. Only the
time series is written: "current" values and the MOTD/map history tables are left
alone, since the live collector already has newer ones. For samples older than 3
days it prints the `refresh_continuous_aggregate` calls the charts need.

## Map statistics

The tables behind `/maps` are kept up to date by a background job that shares
nothing with polling: it has its own goroutine and its own two connections, and
a failure is logged under `[MapStats]` and retried next cycle. Its first run,
a minute after the first start, fills the tables from the existing history, so
expect that one to take much longer than the rest. `/maps` says the statistics
are being built until it finishes.

It notices server merges and exclusions by itself. To force a full rebuild:

```bash
collector rebuild-map-stats   # docker exec <container> collector rebuild-map-stats
```

## Health check

`collector healthcheck` exits non-zero when the database is unreachable or the
newest row in `server_current` is older than `HEALTH_MAX_AGE_MS`. The image runs
it as its `HEALTHCHECK`. It only looks at servers assigned to its own role, and a
secondary with none assigned is healthy.

## Dry run

`DRY_RUN=true` runs every loop and every read but executes no statement that
changes data, logging what it would have written instead. This is the
validation pass to run before the cutover: let it complete a discovery cycle
and several collection cycles, and diff its intent against what the TS writer
is doing live. It touches no production data.

Two things read differently under a dry run, both expected: registry rows for
genuinely new MOTDs/maps cannot be read back (the insert never ran), so those
history updates are skipped, and `refreshServerSourceList` resolves nothing
against an empty `servers` table.

## Tests

```bash
go test ./...
```

The repository, processor, health and mapstats packages also carry integration tests that run the real SQL.
They skip unless `COLLECTOR_TEST_DSN` points at a database loaded with
`schema.sql` and the migrations (TimescaleDB not required). The tests empty its tables,
so never point it at real data, and run mapstats last:

```bash
COLLECTOR_TEST_DSN=postgres://postgres@127.0.0.1:5432/mindustry_test go test -p 1 ./internal/repository/ ./internal/processor/ ./internal/health/
COLLECTOR_TEST_DSN=postgres://postgres@127.0.0.1:5432/mindustry_test go test ./internal/mapstats/
```