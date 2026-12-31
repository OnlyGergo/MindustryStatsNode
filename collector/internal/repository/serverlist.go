package repository

import (
	"context"
	"fmt"
	"time"
)

// ServerListRecord is one row of `serverlists`: a source of server addresses.
type ServerListRecord struct {
	ID          int
	Name        string
	URL         string
	DisplayName string
	Active      bool
}

// SourceListEntry is one (server, serverlist) membership discovered this cycle.
type SourceListEntry struct {
	Host         string
	Port         int
	ServerListID int
	DisplayName  string
	Active       bool
}

// sourceListRow is the resolved form written to server_source_list.
type sourceListRow struct {
	ServerID     int       `json:"server_id"`
	ServerListID int       `json:"serverlist_id"`
	DisplayName  string    `json:"display_name"`
	LastSeen     time.Time `json:"last_seen"`
}

// GetAllServerLists returns every configured serverlist source.
func (r *Repository) GetAllServerLists(ctx context.Context) ([]ServerListRecord, error) {
	const op = "getAllServerLists"

	rows, err := r.pool.Query(ctx, `
		SELECT id, name, url, display_name, active
		FROM serverlists
		WHERE active = true
		ORDER BY id
	`)
	if err != nil {
		return nil, &OperationError{Operation: op, Err: err}
	}
	defer rows.Close()

	var lists []ServerListRecord
	for rows.Next() {
		var l ServerListRecord
		if err := rows.Scan(&l.ID, &l.Name, &l.URL, &l.DisplayName, &l.Active); err != nil {
			return nil, &OperationError{Operation: op, Err: err}
		}
		lists = append(lists, l)
	}
	if err := rows.Err(); err != nil {
		return nil, &OperationError{Operation: op, Err: err}
	}
	return lists, nil
}

// RefreshServerSourceList replaces the server_source_list rows for the given
// serverlists with exactly the supplied set of servers.
//
// Port of refreshServerSourceList: one SELECT to build the host|port -> id map,
// one bulk INSERT ... ON CONFLICT DO UPDATE, one DELETE for the rows no longer
// present, all inside a single transaction.
func (r *Repository) RefreshServerSourceList(ctx context.Context, servers []SourceListEntry) error {
	if len(servers) == 0 {
		return nil
	}

	return r.inTx(ctx, "refreshServerSourceList", func(q querier) error {
		// 0. Membership history, keyed on the address so it needs no server row.
		if err := r.refreshPresence(ctx, q, servers, time.Now()); err != nil {
			return err
		}

		// 1. Build host|port -> server_id map.
		serverIDByKey, err := r.serverIDsByAddress(ctx, q)
		if err != nil {
			return err
		}

		// 2. Resolve server IDs, drop any with unknown host/port.
		now := time.Now()
		records := make([]sourceListRow, 0, len(servers))
		for _, s := range servers {
			serverID, ok := serverIDByKey[fmt.Sprintf("%s|%d", s.Host, s.Port)]
			if !ok {
				continue
			}
			records = append(records, sourceListRow{
				ServerID:     serverID,
				ServerListID: s.ServerListID,
				DisplayName:  s.DisplayName,
				LastSeen:     now,
			})
		}

		if len(records) == 0 {
			// Under DRY_RUN the servers upsert never ran, so a first-run
			// database legitimately resolves nothing.
			r.log.Warn("refreshServerSourceList: no discovered server resolved to a row", "candidates", len(servers))
			return nil
		}

		payload, err := toJSON(records)
		if err != nil {
			return &OperationError{Operation: "refreshServerSourceList", Err: err}
		}

		// 3. Bulk upsert in one INSERT ... ON CONFLICT DO UPDATE.
		_, err = r.exec(ctx, q, "refreshServerSourceList: upsert", `
			INSERT INTO server_source_list (server_id, serverlist_id, display_name, last_seen)
			SELECT server_id, serverlist_id, display_name, last_seen
			FROM jsonb_to_recordset($1::jsonb)
				AS x(server_id int, serverlist_id int, display_name text, last_seen timestamptz)
			ON CONFLICT (server_id, serverlist_id) DO UPDATE
				SET display_name = EXCLUDED.display_name,
					last_seen    = EXCLUDED.last_seen
		`, payload)
		if err != nil {
			return err
		}

		// 4. Delete rows no longer in the incoming data for the affected lists.
		return r.deleteStaleSourceRows(ctx, q, records)
	})
}

func (r *Repository) serverIDsByAddress(ctx context.Context, q querier) (map[string]int, error) {
	const op = "refreshServerSourceList: read servers"

	// retired_at IS NULL: once retired rows exist, a host|port can name two rows,
	// and an unfiltered map would non-deterministically resolve discovered
	// addresses onto whichever one the query happened to return last -- possibly
	// the dead one.
	rows, err := q.Query(ctx, `SELECT id, host, port FROM servers WHERE retired_at IS NULL`)
	if err != nil {
		return nil, &OperationError{Operation: op, Err: err}
	}
	defer rows.Close()

	serverIDByKey := make(map[string]int)
	for rows.Next() {
		var (
			id   int
			host string
			port int
		)
		if err := rows.Scan(&id, &host, &port); err != nil {
			return nil, &OperationError{Operation: op, Err: err}
		}
		serverIDByKey[fmt.Sprintf("%s|%d", host, port)] = id
	}
	if err := rows.Err(); err != nil {
		return nil, &OperationError{Operation: op, Err: err}
	}
	return serverIDByKey, nil
}

// deleteStaleSourceRows removes memberships the incoming data no longer claims,
// for the serverlists it covers.
func (r *Repository) deleteStaleSourceRows(ctx context.Context, q querier, records []sourceListRow) error {
	const op = "refreshServerSourceList: delete stale rows"

	expected := make(map[[2]int]struct{}, len(records))
	listIDSeen := make(map[int]struct{})
	affectedListIDs := make([]int, 0)
	for _, rec := range records {
		expected[[2]int{rec.ServerID, rec.ServerListID}] = struct{}{}
		if _, ok := listIDSeen[rec.ServerListID]; !ok {
			listIDSeen[rec.ServerListID] = struct{}{}
			affectedListIDs = append(affectedListIDs, rec.ServerListID)
		}
	}

	rows, err := q.Query(ctx, `
		SELECT id, server_id, serverlist_id
		FROM server_source_list
		WHERE serverlist_id = ANY($1::int[])
	`, affectedListIDs)
	if err != nil {
		return &OperationError{Operation: op, Err: err}
	}

	var deleteIDs []int
	for rows.Next() {
		var id, serverID, serverListID int
		if err := rows.Scan(&id, &serverID, &serverListID); err != nil {
			rows.Close()
			return &OperationError{Operation: op, Err: err}
		}
		if _, ok := expected[[2]int{serverID, serverListID}]; !ok {
			deleteIDs = append(deleteIDs, id)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return &OperationError{Operation: op, Err: err}
	}

	if len(deleteIDs) == 0 {
		return nil
	}

	if r.dryRun {
		r.log.Info("[dry-run] would delete stale server_source_list rows", "rows", len(deleteIDs))
	}

	_, err = r.exec(ctx, q, op, `
		DELETE FROM server_source_list WHERE id = ANY($1::int[])
	`, deleteIDs)
	return err
}

// presenceRow is one listed (serverlist, address) for serverlist_presence.
type presenceRow struct {
	ServerListID int    `json:"serverlist_id"`
	Host         string `json:"host"`
	Port         int    `json:"port"`
	GroupName    string `json:"group_name"`
}

// dedupePresence collapses the entries to one row per (serverlist, address),
// keeping the first group name an address was listed under, and returns the
// serverlists they cover.
func dedupePresence(servers []SourceListEntry) ([]presenceRow, []int) {
	seen := make(map[presenceRow]struct{}, len(servers))
	listSeen := make(map[int]struct{})
	rows := make([]presenceRow, 0, len(servers))
	var lists []int
	for _, s := range servers {
		key := presenceRow{ServerListID: s.ServerListID, Host: s.Host, Port: s.Port}
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		key.GroupName = s.DisplayName
		rows = append(rows, key)
		if _, ok := listSeen[s.ServerListID]; !ok {
			listSeen[s.ServerListID] = struct{}{}
			lists = append(lists, s.ServerListID)
		}
	}
	return rows, lists
}

// refreshPresence keeps serverlist_presence in step with what the lists hold
// now: an address listed with no open span gets one starting now, and an open
// span of a covered list whose address is no longer listed is closed now.
//
// Only the serverlists present in the input are touched, so a list whose fetch
// failed this cycle keeps its spans open instead of reading as "everything
// removed".
func (r *Repository) refreshPresence(ctx context.Context, q querier, servers []SourceListEntry, now time.Time) error {
	rows, lists := dedupePresence(servers)
	if len(rows) == 0 {
		return nil
	}
	payload, err := toJSON(rows)
	if err != nil {
		return &OperationError{Operation: "refreshPresence", Err: err}
	}

	if _, err := r.exec(ctx, q, "refreshPresence: close", `
		WITH listed AS (
			SELECT * FROM jsonb_to_recordset($1::jsonb)
				AS x(serverlist_id int, host text, port int, group_name text)
		)
		UPDATE serverlist_presence p
		SET removed_at = $2
		WHERE p.removed_at IS NULL
		  AND p.serverlist_id = ANY($3::int[])
		  AND NOT EXISTS (
			SELECT 1 FROM listed l
			WHERE l.serverlist_id = p.serverlist_id AND l.host = p.host AND l.port = p.port
		  )
	`, payload, now, lists); err != nil {
		return err
	}

	_, err = r.exec(ctx, q, "refreshPresence: open", `
		INSERT INTO serverlist_presence (serverlist_id, host, port, group_name, added_at, source)
		SELECT l.serverlist_id, l.host, l.port, NULLIF(l.group_name, ''), $2, 'live'
		FROM jsonb_to_recordset($1::jsonb)
			AS l(serverlist_id int, host text, port int, group_name text)
		ON CONFLICT (serverlist_id, host, port) WHERE removed_at IS NULL DO NOTHING
	`, payload, now)
	return err
}

// GitPresenceSpan is a listing span read from a list file's commit history.
type GitPresenceSpan struct {
	Host          string     `json:"host"`
	Port          int        `json:"port"`
	GroupName     string     `json:"group_name"`
	AddedAt       time.Time  `json:"added_at"`
	AddedCommit   string     `json:"added_commit"`
	RemovedAt     *time.Time `json:"removed_at"`
	RemovedCommit string     `json:"removed_commit"`
}

// ReplaceGitPresence rewrites one serverlist's git-sourced spans, so the
// backfill can be rerun. Live spans that overlap a git span for the same
// address are dropped (git has the real dates for them); live spans git knows
// nothing about, e.g. a change newer than the last commit read, stay.
func (r *Repository) ReplaceGitPresence(ctx context.Context, serverListID int, spans []GitPresenceSpan) error {
	payload, err := toJSON(spans)
	if err != nil {
		return &OperationError{Operation: "replaceGitPresence", Err: err}
	}

	return r.inTx(ctx, "replaceGitPresence", func(q querier) error {
		if _, err := r.exec(ctx, q, "replaceGitPresence: delete git", `
			DELETE FROM serverlist_presence WHERE serverlist_id = $1 AND source = 'git'
		`, serverListID); err != nil {
			return err
		}

		if _, err := r.exec(ctx, q, "replaceGitPresence: delete overlapping live", `
			WITH git AS (
				SELECT * FROM jsonb_to_recordset($2::jsonb)
					AS x(host text, port int, added_at timestamptz, removed_at timestamptz)
			)
			DELETE FROM serverlist_presence p
			USING git g
			WHERE p.serverlist_id = $1
			  AND p.source = 'live'
			  AND p.host = g.host AND p.port = g.port
			  AND p.added_at < COALESCE(g.removed_at, 'infinity')
			  AND COALESCE(p.removed_at, 'infinity') > g.added_at
		`, serverListID, payload); err != nil {
			return err
		}

		_, err := r.exec(ctx, q, "replaceGitPresence: insert", `
			INSERT INTO serverlist_presence
				(serverlist_id, host, port, group_name, added_at, removed_at, added_commit, removed_commit, source)
			SELECT $1, host, port, NULLIF(group_name, ''), added_at, removed_at,
				   NULLIF(added_commit, ''), NULLIF(removed_commit, ''), 'git'
			FROM jsonb_to_recordset($2::jsonb)
				AS x(host text, port int, group_name text, added_at timestamptz, removed_at timestamptz,
					 added_commit text, removed_commit text)
		`, serverListID, payload)
		return err
	})
}

// GetEveryServerList returns every serverlist, inactive ones included: their
// history still counts.
func (r *Repository) GetEveryServerList(ctx context.Context) ([]ServerListRecord, error) {
	const op = "getEveryServerList"

	rows, err := r.pool.Query(ctx, `SELECT id, name, url, display_name, active FROM serverlists ORDER BY id`)
	if err != nil {
		return nil, &OperationError{Operation: op, Err: err}
	}
	defer rows.Close()

	var lists []ServerListRecord
	for rows.Next() {
		var l ServerListRecord
		if err := rows.Scan(&l.ID, &l.Name, &l.URL, &l.DisplayName, &l.Active); err != nil {
			return nil, &OperationError{Operation: op, Err: err}
		}
		lists = append(lists, l)
	}
	return lists, rows.Err()
}
