import sequelize from '../../config/database.js';
import { QueryTypes } from 'sequelize';
import { type ServerShareEntry } from '../../../../common/models/GlobalStatsTypes.js';
import { COARSE_OF } from '../aggregateTiers.js';
import { canonicalJoin } from '../canonicalIdentity.js';
import { chartWindow, whereSql, type ChartRange } from './chartWindow.js';

interface RawServerShareRow {
    timestamp: number;
    // Canonical id, not the raw server_id the stats were collected under --
    // see the canonical collapse in buildServerShareQuery.
    server_id: number;
    server_group_id: number;
    server_name: string;
    group_name: string;
    players: number | null;
}

/**
 * Builds the SQL for bucketed server share query for a specific gamemode.
 * Returns player counts per server with group info.
 *
 * Same peak-instant shape as the history query, and deliberately so: this chart
 * is a breakdown of one of that chart's series, so both have to pick the same
 * moment inside a bucket or the share chart's total will not reconcile with the
 * mode's line.  Each server's value is what it had at the busiest instant for
 * this mode inside the bucket, not its independent high-water mark.
 *
 * modeId identifies a display name (a clean_name), not a single registry row --
 * see the gamemode filter below.
 */
function buildServerShareQuery(
    modeId: number,
    range: ChartRange,
): { query: string; replacements: Record<string, unknown> } {
    const window = chartWindow(range);
    const { players, fine, rangeStart, rangeEnd, source } = window;

    const conditions = [
        // Not `= :modeInt`: the history chart merges every registry row sharing
        // a clean_name into one series, and the dropdown hands back a single
        // representative ID for that merged series, so the share query has to
        // widen it back out to the whole family.  A vanilla mode is the extreme
        // case -- (0, ''), (0, 'Survival') and (0, '[accent]Survival') are three
        // registry rows that all display as Survival -- and filtering on one of
        // them returned one variant's servers instead of the mode's.
        `smr.gamemode_id IN (
             SELECT variant.id
             FROM gamemode_registry variant
             JOIN gamemode_registry picked ON picked.id = :modeInt
             WHERE variant.clean_name = picked.clean_name
         )`,
        // The window, plus the history chart's scope: without the exclusion an
        // excluded server would appear in the breakdown of a mode whose line
        // does not count it.
        ...window.conditions,
    ];

    const query = `
        WITH per_server AS (
            -- Peak per (instant, server): a server that flipped between two
            -- variants of this mode inside one source bucket counts once.
            SELECT ${fine} AS fine_bucket,
                   src.server_id,
                   MAX(src.${players}) AS players
            FROM ${source.mapTable} src
                     JOIN server_maps_registry smr ON src.map_registry_id = smr.id
            WHERE ${whereSql(conditions)}
            GROUP BY 1, 2
        ),
        per_canonical AS (
            -- Collapse aliases of the same real server onto its canonical id.
            -- MAX, not SUM: while a server-identity merge is in flight, both the
            -- old and new address can answer for the same server inside one
            -- fine instant, and summing them would double-count one server as
            -- two.
            SELECT ps.fine_bucket,
                   sc.canonical_id,
                   MAX(ps.players) AS players
            FROM per_server ps
                     ${canonicalJoin('sc', 'ps')}
            GROUP BY 1, 2
        ),
        peak_instant AS (
            -- Busiest instant for this mode inside each coarse bucket.
            SELECT DISTINCT ON (${COARSE_OF('t.fine_bucket')}) t.fine_bucket
            FROM (
                SELECT fine_bucket, SUM(players) AS total
                FROM per_canonical
                GROUP BY 1
            ) t
            ORDER BY ${COARSE_OF('t.fine_bucket')}, t.total DESC, t.fine_bucket
        ),
        bucketed_stats AS (
            SELECT time_bucket_gapfill(
                           :bucketSeconds * INTERVAL '1 second',
                           pc.fine_bucket,
                           ${rangeStart},
                           ${rangeEnd}
                   ) AS gf_bucket,
                   pc.canonical_id,
                   -- One surviving instant per bucket; gaps stay NULL, and a
                   -- server absent at the winning instant is a gap for that
                   -- bucket, which is the honest answer.
                   MAX(pc.players) AS players
            FROM per_canonical pc
                     JOIN peak_instant pk ON pk.fine_bucket = pc.fine_bucket
            GROUP BY gf_bucket, pc.canonical_id
        )
        SELECT
            extract(epoch FROM bs.gf_bucket) * 1000 AS timestamp,
            -- The canonical id IS a servers.id (it is the family's root row),
            -- so this still joins straight onto servers/server_groups; the API
            -- deliberately returns canonical ids from here on, so this column
            -- carries the canonical id, not the raw server_id the stats were
            -- collected under.
            bs.canonical_id AS server_id,
            s.server_group_id,
            '' AS server_name,
            sg.name AS group_name,
            bs.players
        FROM bucketed_stats bs
                 -- Join the metadata AFTER the heavy lifting is done
                 JOIN servers s ON bs.canonical_id = s.id
                 JOIN server_groups sg ON s.server_group_id = sg.id
        ORDER BY bs.gf_bucket, bs.canonical_id;
    `;

    return { query, replacements: { ...window.replacements, modeInt: modeId } };
}

/**
 * Server share for one gamemode (any registry id of the mode's display name).
 */
export async function getServerShareByGamemode(modeId: number, range: ChartRange): Promise<ServerShareEntry[]> {
    const { query, replacements } = buildServerShareQuery(modeId, range);
    const rows = await sequelize.query(query, {
        replacements,
        type: QueryTypes.SELECT,
    }) as RawServerShareRow[];

    return rows.map(r => ({
        timestamp: Number(r.timestamp),
        serverId: Number(r.server_id),
        serverGroupId: Number(r.server_group_id),
        serverName: r.server_name,
        groupName: r.group_name,
        players: r.players == null ? null : Number(r.players),
    }));
}
