import sequelize from '../../config/database.js';
import { QueryTypes } from 'sequelize';
import { type GamemodeHistory } from '../../../../common/models/GlobalStatsTypes.js';
import { COARSE_OF } from '../aggregateTiers.js';
import { canonicalJoin } from '../canonicalIdentity.js';
import { chartWindow, whereSql, type ChartRange } from './chartWindow.js';
import { pivotGamemodeHistory, type RawGamemodeHistoryRow } from './gamemodePivot.js';

/**
 * Builds the SQL for bucketed gamemode history query.
 * Returns player counts grouped by gamemode per time bucket.
 *
 * Reads from the map-keyed continuous aggregates (see aggregateTiers.ts); the
 * gamemode is resolved from server_maps_registry at read time, so correcting a
 * map's classification takes effect immediately instead of needing years of
 * materialised data rebuilt.
 *
 * ── Why the shape is peak-instant rather than max-then-sum ──────────────────
 * The previous shape took MAX(players) per server across the whole coarse
 * bucket and then summed across servers.  Servers do not peak simultaneously,
 * so that summed a set of maxima that never coexisted: the wider the bucket,
 * the more the reported "peak" exceeded any concurrency that actually occurred,
 * until it plateaued once every server had hit its daily max inside one bucket.
 * A 24h bucket could report roughly double the real figure.
 *
 * It also keyed the per-server peak on gamemode_id, so a server that changed
 * mode inside the bucket contributed its peak once per mode.
 *
 * The order is now inverted.  Servers are deduplicated at the source's own
 * resolution (before gamemode is chosen, which kills the double count), summed
 * across servers per instant, and only then is the single busiest instant in
 * each coarse bucket selected.  What the chart plots is therefore a real
 * moment: the stacked total at each point is a concurrency figure that genuinely
 * happened, and every mode's slice is that same moment's breakdown, so the
 * series stay mutually consistent.
 *
 * ── Canonical collapse ──────────────────────────────────────────────────────
 * `per_server` dedupes on the RAW server_id first -- that step has to happen
 * before aliases are folded together, otherwise a server that changed map
 * inside one source bucket would still be double-counted, just now blamed on
 * the merged identity instead of the raw one.  Only once that is settled does
 * `per_canonical` fold aliases of the same real server together with MAX, not
 * SUM: while a server-identity merge is in flight, both the old and new
 * address can answer for the same server inside one fine instant, and a SUM
 * would count one real server as two.  The gamemode attribution rides along
 * unchanged -- `per_server` already picked, per alias, the mode that alias's
 * own peak was running, so re-applying the same "highest players wins" array_agg
 * across aliases in `per_canonical` picks the mode the winning ALIAS was
 * running, which is what the reported player count is actually describing.
 */
function buildGamemodeHistoryQuery(range: ChartRange): { query: string; replacements: Record<string, unknown> } {
    const { players, fine, rangeStart, rangeEnd, source, conditions, replacements } = chartWindow(range);

    const query = `
        WITH per_server AS (
            -- One row per (instant, server).  Grouping stops here -- gamemode is
            -- NOT part of the key -- so a server that ran two maps, or two
            -- modes, inside one source bucket still contributes exactly one
            -- player count.  The mode it was running at its own peak is carried
            -- along so the row can still be attributed.
            --
            -- Most groups hold a single row (a server rarely changes map within
            -- one source bucket), so the ordered array_agg is close to free and
            -- avoids the full sort a DISTINCT ON would force.
            SELECT ${fine} AS fine_bucket,
                   src.server_id,
                   (array_agg(smr.gamemode_id ORDER BY src.${players} DESC))[1] AS gamemode_id,
                   MAX(src.${players}) AS players
            FROM ${source.mapTable} src
                     JOIN server_maps_registry smr ON src.map_registry_id = smr.id
            WHERE ${whereSql(conditions)}
            GROUP BY 1, 2
        ),
        per_canonical AS (
            -- Collapse aliases of the same real server onto its canonical id.
            -- MAX, not SUM: a server-identity merge leaves both the old and new
            -- address answering for a while, and summing them would double-count
            -- one server as two for as long as the migration is in flight.
            SELECT ps.fine_bucket,
                   sc.canonical_id,
                   (array_agg(ps.gamemode_id ORDER BY ps.players DESC))[1] AS gamemode_id,
                   MAX(ps.players) AS players
            FROM per_server ps
                     ${canonicalJoin('sc', 'ps')}
            GROUP BY 1, 2
        ),
        per_instant AS (
            -- Cross-server total per mode, per instant.  Every row summed here
            -- describes the same moment, which is what makes the sum meaningful.
            SELECT fine_bucket, gamemode_id, SUM(players) AS players
            FROM per_canonical
            GROUP BY 1, 2
        ),
        peak_instant AS (
            -- The busiest instant inside each coarse bucket, decided on the
            -- global total across all modes.  One instant wins per bucket, so
            -- the per-mode slices reported below are a coherent snapshot rather
            -- than each mode's independent high-water mark.
            SELECT DISTINCT ON (${COARSE_OF('t.fine_bucket')}) t.fine_bucket
            FROM (
                SELECT fine_bucket, SUM(players) AS total
                FROM per_instant
                GROUP BY 1
            ) t
            ORDER BY ${COARSE_OF('t.fine_bucket')}, t.total DESC, t.fine_bucket
        )
        SELECT extract(epoch FROM g.gf_bucket) * 1000 AS timestamp,
               gr.clean_name,
               -- Gaps are NULL and SUM skips them, so a bucket only comes back
               -- NULL when every variant of the mode was idle -- which is the
               -- gap the chart wants to draw.
               SUM(g.players) AS players
        FROM (
            SELECT time_bucket_gapfill(
                           :bucketSeconds * INTERVAL '1 second',
                           pin.fine_bucket,
                           ${rangeStart},
                           ${rangeEnd}
                   ) AS gf_bucket,
                   pin.gamemode_id,
                   -- Exactly one instant survives per coarse bucket, so this
                   -- SUM passes the value through; it is here to satisfy the
                   -- gapfill grouping, not to combine anything.
                   SUM(pin.players) AS players
            FROM per_instant pin
                     JOIN peak_instant pk ON pk.fine_bucket = pin.fine_bucket
            GROUP BY gf_bucket, pin.gamemode_id
        ) g
        -- Name resolution last: one hash join against a table small enough to
        -- stay permanently resident, over the already-reduced result.  Merging
        -- on the display name here is what folds the colour-code variants of a
        -- mode back into a single series.
        JOIN gamemode_registry gr ON g.gamemode_id = gr.id
        GROUP BY g.gf_bucket, gr.clean_name
        ORDER BY g.gf_bucket, gr.clean_name
    `;

    return { query, replacements };
}

/**
 * Global player history grouped by gamemode display name, pivoted into columns.
 */
export async function getGlobalGamemodeHistory(range: ChartRange): Promise<GamemodeHistory> {
    const { query, replacements } = buildGamemodeHistoryQuery(range);
    const rows = await sequelize.query(query, {
        replacements,
        type: QueryTypes.SELECT,
    }) as RawGamemodeHistoryRow[];
    return pivotGamemodeHistory(rows);
}
