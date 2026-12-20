import sequelize from '../../config/database.js';
import { QueryTypes } from 'sequelize';
import { type NetworkHistory } from '../../../../common/models/GlobalStatsTypes.js';
import { COARSE_OF } from '../aggregateTiers.js';
import { canonicalJoin } from '../canonicalIdentity.js';
import { chartWindow, whereSql, type ChartRange } from './chartWindow.js';
import { pivotNetworkHistory, type RawNetworkHistoryRow } from './networkPivot.js';

/**
 * Global player history split by network (server group), for the network share
 * and pie charts.
 *
 * The same peak-instant shape as the gamemode history (see gamemodeHistory.ts
 * for the full reasoning): peak per (instant, raw server), MAX across a
 * family's aliases, SUM per network per instant, then the busiest instant of
 * each coarse bucket on the global total. Picking the instant on the global
 * total (not per network) keeps every network's slice a breakdown of one real
 * moment, so a bucket's shares add up and the total reconciles with the
 * gamemode chart.
 *
 * It needs no map dimension, so it reads the plain aggregate (source.table),
 * not the by-map one.
 *
 * Membership is a family property, so it comes from the ROOT row's
 * server_group_id, the same rule the network pages use. Families with no
 * network come back with group_id NULL and are drawn as one "No network"
 * series rather than dropped, so the shares are of every tracked player.
 */
function buildNetworkHistoryQuery(range: ChartRange): { query: string; replacements: Record<string, unknown> } {
    const { players, fine, rangeStart, rangeEnd, source, conditions, replacements } = chartWindow(range);

    const query = `
        WITH per_server AS (
            SELECT ${fine} AS fine_bucket,
                   src.server_id,
                   MAX(src.${players}) AS players
            FROM ${source.table} src
            WHERE ${whereSql(conditions)}
            GROUP BY 1, 2
        ),
        per_canonical AS (
            -- MAX, not SUM: both addresses of a server answer for a while
            -- either side of an identity change.
            SELECT ps.fine_bucket,
                   sc.canonical_id,
                   MAX(ps.players) AS players
            FROM per_server ps
                     ${canonicalJoin('sc', 'ps')}
            GROUP BY 1, 2
        ),
        per_instant AS (
            -- Network total per instant; the group comes from the family root.
            SELECT pc.fine_bucket, root.server_group_id, SUM(pc.players) AS players
            FROM per_canonical pc
                     JOIN servers root ON root.id = pc.canonical_id
            GROUP BY 1, 2
        ),
        peak_instant AS (
            SELECT DISTINCT ON (${COARSE_OF('t.fine_bucket')}) t.fine_bucket
            FROM (
                SELECT fine_bucket, SUM(players) AS total
                FROM per_instant
                GROUP BY 1
            ) t
            ORDER BY ${COARSE_OF('t.fine_bucket')}, t.total DESC, t.fine_bucket
        )
        SELECT extract(epoch FROM g.gf_bucket) * 1000 AS timestamp,
               g.server_group_id AS group_id,
               sg.name AS group_name,
               g.players
        FROM (
            SELECT time_bucket_gapfill(
                           :bucketSeconds * INTERVAL '1 second',
                           pin.fine_bucket,
                           ${rangeStart},
                           ${rangeEnd}
                   ) AS gf_bucket,
                   pin.server_group_id,
                   -- One instant survives per bucket; the SUM only satisfies
                   -- the gapfill grouping.
                   SUM(pin.players) AS players
            FROM per_instant pin
                     JOIN peak_instant pk ON pk.fine_bucket = pin.fine_bucket
            GROUP BY gf_bucket, pin.server_group_id
        ) g
                 LEFT JOIN server_groups sg ON sg.id = g.server_group_id
        ORDER BY g.gf_bucket, g.server_group_id NULLS LAST
    `;

    return { query, replacements };
}

export async function getGlobalNetworkHistory(range: ChartRange): Promise<NetworkHistory> {
    const { query, replacements } = buildNetworkHistoryQuery(range);
    const rows = await sequelize.query(query, {
        replacements,
        type: QueryTypes.SELECT,
    }) as RawNetworkHistoryRow[];
    return pivotNetworkHistory(rows);
}
