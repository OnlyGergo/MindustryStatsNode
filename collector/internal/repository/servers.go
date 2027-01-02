package repository

import (
	"context"
	"fmt"
	"time"
)

// ServerRecord is common/models/RepositoryTypes.ts's ServerRecord, trimmed to
// the columns the collector actually polls with.
type ServerRecord struct {
	ID   int
	Host string
	Port int
	Name string
	// RecordOffline is whether a poll that gets no answer is stored.  It is
	// false when the silence may only mean this collector cannot reach the
	// server.
	RecordOffline bool
}

// ServerQuery selects what GetServers returns.
type ServerQuery struct {
	// Secondary is set by the secondary collector (COLLECTOR_ROLE).
	Secondary bool
	// All returns every live member of merged families; primary only.
	All bool
	// Interval is how often servers are polled, which the staleness limits below
	// are multiples of.
	Interval time.Duration
	// FullInterval is the time between full sweeps.  The secondary tries a
	// server of the primary's that has been silent for longer only on a sweep.
	FullInterval time.Duration
}

// The primary polls a datacenter_blocked server again once the secondary has
// stored nothing for it in staleIntervals: the secondary is down.
const staleIntervals = 2

// The secondary tries a server of the primary's only after it has been
// unreachable for unreachableIntervals, so one lost packet does not move it.
const unreachableIntervals = 3

// ServerInput is one discovered server: a group name plus an address.
type ServerInput struct {
	Name string `json:"name"`
	Host string `json:"host"`
	Port int    `json:"port"`
}

// StatRow is one server_stats sample.  Nullable columns are pointers so an
// absent value is written as NULL rather than as a zero, matching the DEFAULT
// Sequelize's bulkCreate emitted for an undefined field.
type StatRow struct {
	ServerID       int       `json:"server_id"`
	Timestamp      time.Time `json:"timestamp"`
	Players        *int32    `json:"players"`
	MaxPlayers     *int32    `json:"max_players"`
	Wave           *int32    `json:"wave"`
	Version        *int32    `json:"version"`
	VersionType    *string   `json:"version_type"`
	Ping           *int32    `json:"ping"`
	Online         bool      `json:"online"`
	MotdRegistryID *int      `json:"motd_registry_id"`
	MapRegistryID  *int      `json:"map_registry_id"`
}

// GetServers returns the servers to poll this cycle, with their group names.
//
// A merged family can hold several live members: an IP row and a domain row
// for one server, or an old address merged into its new one.  Polling all of
// them stores the same server twice, so unless all is set only each family's
// PRIMARY member is returned.  all (the daily sweep) polls every live member,
// which is what lets a skipped member take over: its fresh online sample moves
// it up the primary ordering.
//
// The ordering is the same one liveMemberSql (backend canonicalIdentity.ts)
// uses for the address a visitor sees, so the shown address is the polled one:
// online now first, then a hostname over an IPv4 literal, then the most
// recently seen.  It is derived from server_canonical every cycle, so an
// unmerge puts both members back into polling with nothing to undo.
//
// servers.datacenter_blocked splits the list between two collectors.  The
// primary polls the unblocked servers, plus the blocked ones on a full sweep (to
// notice it can reach them again) or when the secondary has gone quiet.  The
// secondary polls the blocked ones, and tries those the primary has not reached
// for a while: every cycle at first, then only on its full sweeps once they have
// been silent for FullInterval.  Its sweeps cover every live member, like the
// primary's.  An answer hands the server over, see BulkUpdateLastSeen.  Only
// the collector a server is assigned to records its silence: the other one not
// reaching it says nothing, so while the secondary is down its servers get a gap
// rather than false offline samples.
func (r *Repository) GetServers(ctx context.Context, q ServerQuery) ([]ServerRecord, error) {
	// A retired row is closed history for an address that may since have been
	// reassigned to a new row -- polling it would hit whatever now answers on
	// that host/port and misattribute the response to the old row's stats.
	rows, err := r.pool.Query(ctx, `
		WITH live AS (
			SELECT s.id, s.host, s.port, s.server_group_id, s.datacenter_blocked,
			       COALESCE(cur.online, FALSE) AS online,
			       s.last_seen IS NULL
			           OR s.last_seen < now() - $4::float8 * interval '1 second' AS unreachable,
			       COALESCE(s.last_seen, s.created_at)
			           < now() - $5::float8 * interval '1 second' AS long_gone,
			       cur.timestamp IS NULL
			           OR cur.timestamp < now() - $3::float8 * interval '1 second' AS stale,
			       row_number() OVER (
			           PARTITION BY COALESCE(sc.canonical_id, s.id)
			           ORDER BY COALESCE(cur.online, FALSE) DESC,
			                    (s.host ~ '^[0-9.]+$') ASC,
			                    s.last_seen DESC NULLS LAST,
			                    s.id DESC
			       ) AS rank
			FROM servers s
			LEFT JOIN server_canonical sc ON sc.server_id = s.id
			LEFT JOIN server_current cur  ON cur.server_id = s.id
			WHERE s.retired_at IS NULL
		)
		SELECT l.id, l.host, l.port, COALESCE(g.name, 'Unknown') AS name,
		       l.datacenter_blocked = $2 AS record_offline
		FROM live l
		LEFT JOIN server_groups g ON g.id = l.server_group_id
		WHERE CASE WHEN $2 THEN
		               (l.datacenter_blocked OR (NOT l.online AND l.unreachable))
		               AND ($1 OR (l.rank = 1 AND (l.datacenter_blocked OR NOT l.long_gone)))
		           ELSE
		               $1 OR (l.rank = 1 AND (NOT l.datacenter_blocked OR l.stale))
		      END
		ORDER BY l.id
	`, q.All, q.Secondary, (staleIntervals * q.Interval).Seconds(), (unreachableIntervals * q.Interval).Seconds(),
		q.FullInterval.Seconds())
	if err != nil {
		return nil, &OperationError{Operation: "getServers", Err: err}
	}
	defer rows.Close()

	var servers []ServerRecord
	for rows.Next() {
		var s ServerRecord
		if err := rows.Scan(&s.ID, &s.Host, &s.Port, &s.Name, &s.RecordOffline); err != nil {
			return nil, &OperationError{Operation: "getServers", Err: err}
		}
		servers = append(servers, s)
	}
	if err := rows.Err(); err != nil {
		return nil, &OperationError{Operation: "getServers", Err: err}
	}
	return servers, nil
}

// BatchUpsertServers upserts servers and their groups reliably.
// Port of batchUpsertServers.
func (r *Repository) BatchUpsertServers(ctx context.Context, servers []ServerInput) error {
	if len(servers) == 0 {
		return nil
	}

	// 1. Deduplicate servers by host + port (first entry wins, as the TS reduce did).
	seen := make(map[string]struct{}, len(servers))
	deduplicated := make([]ServerInput, 0, len(servers))
	for _, s := range servers {
		key := fmt.Sprintf("%s|%d", s.Host, s.Port)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		deduplicated = append(deduplicated, s)
	}

	// 2. Extract strictly unique group names, keeping discovery order so the
	//    payload is reproducible between runs.
	type groupRow struct {
		Name string `json:"name"`
	}
	seenGroups := make(map[string]struct{}, len(deduplicated))
	groupObjects := make([]groupRow, 0, len(deduplicated))
	for _, s := range deduplicated {
		if _, ok := seenGroups[s.Name]; ok {
			continue
		}
		seenGroups[s.Name] = struct{}{}
		groupObjects = append(groupObjects, groupRow{Name: s.Name})
	}

	groupsJSON, err := toJSON(groupObjects)
	if err != nil {
		return &OperationError{Operation: "batchUpsertServers", Err: err}
	}
	serversJSON, err := toJSON(deduplicated)
	if err != nil {
		return &OperationError{Operation: "batchUpsertServers", Err: err}
	}

	return r.inTx(ctx, "batchUpsertServers", func(q querier) error {
		// Step 1: Ensure all server groups exist.
		if len(groupObjects) > 0 {
			_, err := r.exec(ctx, q, "batchUpsertServers: insert server_groups", `
				INSERT INTO server_groups (name)
				SELECT name
				FROM jsonb_to_recordset($1::jsonb) AS x(name text)
				ON CONFLICT (name) DO NOTHING
			`, groupsJSON)
			if err != nil {
				return err
			}
		}

		// Step 2: Insert servers joining against the updated server_groups table.
		_, err := r.exec(ctx, q, "batchUpsertServers: insert servers", `
			WITH server_data AS (
				SELECT * FROM jsonb_to_recordset($1::jsonb)
					AS x(name text, host text, port int)
			)
			INSERT INTO servers (host, port, server_group_id)
			SELECT sd.host, sd.port, g.id
			FROM server_data sd
			LEFT JOIN server_groups g ON g.name = sd.name
			-- (host, port) is only unique among live rows now (uq_server_address_active);
			-- the predicate has to match that partial index exactly for Postgres to
			-- infer it as the conflict target, and a retired row must never be updated
			-- by rediscovering its old address.
			ON CONFLICT (host, port) WHERE retired_at IS NULL DO UPDATE
				SET server_group_id = EXCLUDED.server_group_id,
					updated_at      = NOW()
		`, serversJSON)
		return err
	})
}

// BulkUpdateLastSeen stamps last_seen on the servers that answered this cycle,
// and assigns them to the collector that reached them: datacenterBlocked is true
// when that is the secondary.
//
// The Server model carries Sequelize timestamps, so its update also moved
// updated_at; the explicit assignment below keeps that behaviour.
func (r *Repository) BulkUpdateLastSeen(ctx context.Context, serverIDs []int, datacenterBlocked bool) error {
	if len(serverIDs) == 0 {
		return nil
	}
	_, err := r.exec(ctx, r.pool, "bulkUpdateLastSeen", `
		UPDATE servers
		SET last_seen = $1, updated_at = $1, datacenter_blocked = $3
		WHERE id = ANY($2::int[])
	`, time.Now(), serverIDs, datacenterBlocked)
	return err
}

// CountryUpdate pairs a server with the country its address resolved to.
type CountryUpdate struct {
	ServerID    int    `json:"server_id"`
	CountryCode string `json:"country_code"`
}

// BulkUpdateCountryCodes writes servers.country_code for the servers that
// answered, skipping rows whose code has not changed.
//
// The geoip lookup existed on the TS side but its result was never persisted,
// which is why the column is empty; migration step 11 lists country_code
// populating as something to verify after the cutover, so the Go writer stores
// it.
func (r *Repository) BulkUpdateCountryCodes(ctx context.Context, updates []CountryUpdate) error {
	if len(updates) == 0 {
		return nil
	}

	payload, err := toJSON(updates)
	if err != nil {
		return &OperationError{Operation: "bulkUpdateCountryCodes", Err: err}
	}

	_, err = r.exec(ctx, r.pool, "bulkUpdateCountryCodes", `
		UPDATE servers s
		SET country_code = x.country_code,
			updated_at   = NOW()
		FROM jsonb_to_recordset($1::jsonb) AS x(server_id int, country_code varchar(2))
		WHERE s.id = x.server_id
		  AND s.country_code IS DISTINCT FROM x.country_code
	`, payload)
	return err
}

// LocationUpdate pairs a server with the coordinates its address resolved to.
type LocationUpdate struct {
	ServerID  int     `json:"server_id"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

// BulkUpdateLocations writes servers.latitude/longitude for the servers that
// answered, skipping rows that have not moved so a steady server costs no write.
func (r *Repository) BulkUpdateLocations(ctx context.Context, updates []LocationUpdate) error {
	if len(updates) == 0 {
		return nil
	}

	payload, err := toJSON(updates)
	if err != nil {
		return &OperationError{Operation: "bulkUpdateLocations", Err: err}
	}

	_, err = r.exec(ctx, r.pool, "bulkUpdateLocations", `
		UPDATE servers s
		SET latitude  = x.latitude,
		    longitude = x.longitude
		FROM jsonb_to_recordset($1::jsonb) AS x(server_id int, latitude float8, longitude float8)
		WHERE s.id = x.server_id
		  AND (s.latitude IS DISTINCT FROM x.latitude
		       OR s.longitude IS DISTINCT FROM x.longitude)
	`, payload)
	return err
}

// ResolvedIPUpdate pairs a server with the IPv4 address and port its query
// reached; the port differs from servers.port only through an SRV record.
type ResolvedIPUpdate struct {
	ServerID     int    `json:"server_id"`
	ResolvedIP   string `json:"resolved_ip"`
	ResolvedPort int    `json:"resolved_port"`
}

// BulkUpdateResolvedIPs writes servers.resolved_ip for the servers that
// answered, skipping rows whose address has not changed so a steady server
// costs no write.  The admin merge page matches live families on it.
func (r *Repository) BulkUpdateResolvedIPs(ctx context.Context, updates []ResolvedIPUpdate) error {
	if len(updates) == 0 {
		return nil
	}

	payload, err := toJSON(updates)
	if err != nil {
		return &OperationError{Operation: "bulkUpdateResolvedIPs", Err: err}
	}

	_, err = r.exec(ctx, r.pool, "bulkUpdateResolvedIPs", `
		UPDATE servers s
		SET resolved_ip = x.resolved_ip,
		    resolved_port = x.resolved_port
		FROM jsonb_to_recordset($1::jsonb) AS x(server_id int, resolved_ip inet, resolved_port int)
		WHERE s.id = x.server_id
		  AND (s.resolved_ip IS DISTINCT FROM x.resolved_ip
		       OR s.resolved_port IS DISTINCT FROM x.resolved_port)
	`, payload)
	return err
}

// dedupeStatsByPrimaryKey drops rows that collide on server_stats' primary key,
// (server_id, timestamp).
//
// The collector re-queues every server on a fixed interval without waiting for
// the previous sweep to drain, so a slow cycle can put two samples for one
// server into the same batch.  When they land in the same millisecond they are
// the same observation, and an unguarded INSERT would abort over it -- losing
// every other server's sample in the batch too.
func dedupeStatsByPrimaryKey(batch []StatRow) []StatRow {
	type key struct {
		serverID int
		millis   int64
	}

	seen := make(map[key]struct{}, len(batch))
	rows := make([]StatRow, 0, len(batch))
	for _, stat := range batch {
		k := key{serverID: stat.ServerID, millis: stat.Timestamp.UnixMilli()}
		if _, ok := seen[k]; ok {
			continue
		}
		seen[k] = struct{}{}
		rows = append(rows, stat)
	}
	return rows
}

// maxVersionTypeLen is the width of version_type (varchar(50)) on server_stats
// and server_current.  The wire format allows up to 255 bytes, and Postgres
// rejects an over-long value instead of truncating it, which would abort the
// whole batch -- one misbehaving server would drop every server's samples.
const maxVersionTypeLen = 50

// truncateRunes cuts s to at most n characters (varchar counts characters,
// not bytes), never splitting a multi-byte rune.
func truncateRunes(s string, n int) string {
	if len(s) <= n {
		return s
	}
	count := 0
	for i := range s {
		if count == n {
			return s[:i]
		}
		count++
	}
	return s
}

// clampStatStrings bounds every length-limited column in place.  The pointers
// are replaced rather than written through, since they may be shared with the
// caller's batch.
func clampStatStrings(rows []StatRow) {
	for i := range rows {
		if vt := rows[i].VersionType; vt != nil {
			if cut := truncateRunes(*vt, maxVersionTypeLen); cut != *vt {
				rows[i].VersionType = &cut
			}
		}
	}
}

// BulkSaveServerStats writes the samples and keeps server_current in step.
func (r *Repository) BulkSaveServerStats(ctx context.Context, batch []StatRow) error {
	if len(batch) == 0 {
		return nil
	}

	rows := dedupeStatsByPrimaryKey(batch)
	clampStatStrings(rows)
	if len(rows) != len(batch) {
		r.log.Warn(
			"bulkSaveServerStats: dropped sample(s) colliding on (server_id, timestamp) -- the collector queued a server twice",
			"dropped", len(batch)-len(rows),
		)
	}

	servers := make(map[int]struct{}, len(rows))
	for _, row := range rows {
		servers[row.ServerID] = struct{}{}
	}

	payload, err := toJSON(rows)
	if err != nil {
		return &OperationError{Operation: "bulkSaveServerStats", Err: err}
	}

	if r.dryRun {
		r.log.Info("[dry-run] would write server_stats", "rows", len(rows), "servers", len(servers))
	}

	// server_stats and server_current have to agree: without the transaction a
	// failure between them leaves the read paths serving a "latest" sample the
	// hypertable has no row for.
	//
	// ON CONFLICT DO NOTHING guards the cross-batch case the in-memory dedupe
	// cannot see (a restart replaying a sample, or a second instance): the
	// colliding row is the same observation, so skipping it is right, and it
	// keeps one duplicate from discarding the whole batch.
	return r.inTx(ctx, "bulkSaveServerStats", func(q querier) error {
		_, err := r.exec(ctx, q, "bulkSaveServerStats", `
			INSERT INTO server_stats (
				server_id, timestamp, players, max_players, wave,
				version, version_type, ping, online, motd_registry_id, map_registry_id
			)
			SELECT
				server_id, timestamp, players, max_players, wave,
				version, version_type, ping, online, motd_registry_id, map_registry_id
			FROM jsonb_to_recordset($1::jsonb) AS x(
				server_id int, timestamp timestamptz, players int, max_players int, wave int,
				version int, version_type varchar(50), ping int, online boolean,
				motd_registry_id int, map_registry_id int
			)
			ON CONFLICT DO NOTHING
		`, payload)
		if err != nil {
			return err
		}
		if err := r.upsertServerCurrent(ctx, q, rows); err != nil {
			return err
		}
		return r.upsertServerPeaks(ctx, q, rows)
	})
}

// currentRow is upsertServerCurrent's payload: the same columns, with the
// nullable ones coalesced exactly as the TS mapping did.
type currentRow struct {
	ServerID       int       `json:"server_id"`
	Timestamp      time.Time `json:"timestamp"`
	Players        int32     `json:"players"`
	MaxPlayers     *int32    `json:"max_players"`
	Wave           *int32    `json:"wave"`
	Version        *int32    `json:"version"`
	VersionType    *string   `json:"version_type"`
	Ping           *int32    `json:"ping"`
	Online         bool      `json:"online"`
	MotdRegistryID *int      `json:"motd_registry_id"`
	MapRegistryID  *int      `json:"map_registry_id"`
}

// upsertServerCurrent keeps server_current in step with the hypertable.
//
// server_current holds the newest sample per server so the read paths never
// have to answer "latest value per server" with a DISTINCT ON over
// server_stats.  Rows are deduplicated inside the batch first (ON CONFLICT
// cannot resolve two conflicting rows from the same statement) and the update
// is guarded on the timestamp, so an out-of-order batch cannot move a server
// backwards in time.
func (r *Repository) upsertServerCurrent(ctx context.Context, q querier, batch []StatRow) error {
	rows := make([]currentRow, 0, len(batch))
	for _, stat := range batch {
		if stat.ServerID == 0 || stat.Timestamp.IsZero() {
			continue
		}
		players := int32(0)
		if stat.Players != nil {
			players = *stat.Players
		}
		rows = append(rows, currentRow{
			ServerID:       stat.ServerID,
			Timestamp:      stat.Timestamp,
			Players:        players,
			MaxPlayers:     stat.MaxPlayers,
			Wave:           stat.Wave,
			Version:        stat.Version,
			VersionType:    stat.VersionType,
			Ping:           stat.Ping,
			Online:         stat.Online,
			MotdRegistryID: stat.MotdRegistryID,
			MapRegistryID:  stat.MapRegistryID,
		})
	}

	if len(rows) == 0 {
		return nil
	}

	payload, err := toJSON(rows)
	if err != nil {
		return &OperationError{Operation: "upsertServerCurrent", Err: err}
	}

	_, err = r.exec(ctx, q, "upsertServerCurrent", `
		INSERT INTO server_current (
			server_id, timestamp, players, max_players, wave,
			version, version_type, ping, online, motd_registry_id, map_registry_id
		)
		SELECT DISTINCT ON (x.server_id)
			x.server_id, x.timestamp, x.players, x.max_players, x.wave,
			x.version, x.version_type, x.ping, x.online, x.motd_registry_id, x.map_registry_id
		FROM jsonb_to_recordset($1::jsonb) AS x(
			server_id int, timestamp timestamptz, players int, max_players int, wave int,
			version int, version_type varchar(50), ping int, online boolean,
			motd_registry_id int, map_registry_id int
		)
		ORDER BY x.server_id, x.timestamp DESC
		ON CONFLICT (server_id) DO UPDATE
			SET timestamp        = EXCLUDED.timestamp,
				players          = EXCLUDED.players,
				max_players      = EXCLUDED.max_players,
				wave             = EXCLUDED.wave,
				version          = EXCLUDED.version,
				version_type     = EXCLUDED.version_type,
				ping             = EXCLUDED.ping,
				online           = EXCLUDED.online,
				motd_registry_id = EXCLUDED.motd_registry_id,
				map_registry_id  = EXCLUDED.map_registry_id
			WHERE server_current.timestamp <= EXCLUDED.timestamp
	`, payload)
	return err
}

// maxRealisticPlayerCount mirrors MAX_REALISTIC_PLAYERCOUNT: server_stats_5m
// drops samples outside [0, 1000), so the all-time peak has to as well or it
// would disagree with every chart.
const maxRealisticPlayerCount = 1000

// peakRow is upsertServerPeaks' payload: the batch's best sample per server.
type peakRow struct {
	ServerID int       `json:"server_id"`
	Peak     int32     `json:"peak"`
	PeakAt   time.Time `json:"peak_at"`
}

// batchPeaks reduces a batch to each server's highest realistic player count,
// ties going to the earliest sample.
func batchPeaks(batch []StatRow) []peakRow {
	best := make(map[int]peakRow, len(batch))
	for _, stat := range batch {
		if stat.ServerID == 0 || stat.Timestamp.IsZero() || stat.Players == nil {
			continue
		}
		p := *stat.Players
		if p < 0 || p >= maxRealisticPlayerCount {
			continue
		}
		cur, ok := best[stat.ServerID]
		if !ok || p > cur.Peak || (p == cur.Peak && stat.Timestamp.Before(cur.PeakAt)) {
			best[stat.ServerID] = peakRow{ServerID: stat.ServerID, Peak: p, PeakAt: stat.Timestamp}
		}
	}
	rows := make([]peakRow, 0, len(best))
	for _, row := range best {
		rows = append(rows, row)
	}
	return rows
}

// upsertServerPeaks keeps server_peaks' all-time maximum per server, so the
// detail page reads it instead of scanning the server's whole history.
//
// A maximum only moves up, so unlike server_current there is no timestamp
// guard: an out-of-order or replayed sample that beats the record still
// counts.  Ties keep the earlier time, which also means a server sat at its
// peak never rewrites the row.
func (r *Repository) upsertServerPeaks(ctx context.Context, q querier, batch []StatRow) error {
	rows := batchPeaks(batch)
	if len(rows) == 0 {
		return nil
	}

	payload, err := toJSON(rows)
	if err != nil {
		return &OperationError{Operation: "upsertServerPeaks", Err: err}
	}

	_, err = r.exec(ctx, q, "upsertServerPeaks", `
		INSERT INTO server_peaks (server_id, all_time_peak, peak_at)
		SELECT x.server_id, x.peak, x.peak_at
		FROM jsonb_to_recordset($1::jsonb) AS x(server_id int, peak int, peak_at timestamptz)
		ON CONFLICT (server_id) DO UPDATE
			SET all_time_peak = EXCLUDED.all_time_peak,
				peak_at       = EXCLUDED.peak_at
			WHERE EXCLUDED.all_time_peak > server_peaks.all_time_peak
			   OR (EXCLUDED.all_time_peak = server_peaks.all_time_peak
			       AND EXCLUDED.peak_at < server_peaks.peak_at)
	`, payload)
	return err
}

// RefreshNetworkPeaks recomputes network_peaks from server_stats_1h through
// refresh_network_peaks (44_network_peaks.sql).  A nil since is the full
// rebuild, which also lowers peaks that membership changes invalidated;
// otherwise only buckets from since on are read and a row only moves up.
// It reports how many rows changed.
func (r *Repository) RefreshNetworkPeaks(ctx context.Context, since *time.Time) (int64, error) {
	if r.dryRun {
		r.log.Info("[dry-run] skipping write", "operation", "RefreshNetworkPeaks", "since", since)
		return 0, nil
	}
	var changed int64
	if err := r.pool.QueryRow(ctx, `SELECT refresh_network_peaks($1)`, since).Scan(&changed); err != nil {
		return 0, &OperationError{Operation: "RefreshNetworkPeaks", Err: err}
	}
	return changed, nil
}
