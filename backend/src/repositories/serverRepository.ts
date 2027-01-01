// ─────────────────────────────────────────────────────────────────────────────
// serverRepository.ts
// Server and network read/write operations.
// Raw SQL is intentional — Sequelize is used only as a connection/transaction
// layer so TimescaleDB extensions remain accessible.
// ─────────────────────────────────────────────────────────────────────────────

import sequelize from '../config/database.js';
import {
    GameMode,
    type NetworkDetails,
    type ServerDetails,
    type ServerElement,
    type ServerMapData,
    type ServerMotdData,
} from '../../../common/models/serverData.js';
import { QueryTypes } from 'sequelize';
import {CURRENT_DATA_FRESH_THRESHOLD, MAX_REALISTIC_PLAYERCOUNT} from "../const.js";
import { liveMemberSql, canonicalJoin, serverFamilySql, notExcludedRootSql, EXCLUDED_FAMILIES_SQL } from './canonicalIdentity.js';
import { bayesianScore } from './reviewScoring.js';
import { isOnlineNow, recentSampleSql } from './onlineNow.js';

// ─── Servers ─────────────────────────────────────────────────────────────────

/**
 * Which pages are worth indexing. A page outside these rules is "thin": the
 * sitemap leaves it out and the page carries `noindex` (see services/seoIndex.ts).
 * - A server family must have been seen in the last SEO_MAX_OFFLINE_DAYS days
 *   and have an all-time peak (MAX over its aliases) of at least SEO_MIN_PEAK
 *   players: an empty server's page is just blank charts.
 * - A network must have at least SEO_MIN_NETWORK_FAMILIES member families (one
 *   server's network page duplicates its server page) and at least one of
 *   them indexable. Membership is the same rule as getNetworkDetails.
 */
export const SEO_MAX_OFFLINE_DAYS = 14;
export const SEO_MIN_PEAK = 2;
export const SEO_MIN_NETWORK_FAMILIES = 2;

/** Canonical server IDs and network IDs whose pages are indexable, for the sitemap and robots meta. */
export async function getIndexableIds(): Promise<{ serverIds: number[]; networkIds: number[] }> {
    // One row per real server, not per observation: grouped on canonical_id so
    // a server is listed once however many address changes it has been through.
    const familySql = `
        SELECT sc.canonical_id,
               MAX(s.last_seen) >= NOW() - make_interval(days => CAST(:days AS integer))
                   AND COALESCE(MAX(p.all_time_peak), 0) >= :minPeak AS indexable
        FROM server_canonical sc
        JOIN servers s ON s.id = sc.server_id
        LEFT JOIN server_peaks p ON p.server_id = sc.server_id
        GROUP BY sc.canonical_id`;
    const replacements = { days: SEO_MAX_OFFLINE_DAYS, minPeak: SEO_MIN_PEAK, minFamilies: SEO_MIN_NETWORK_FAMILIES };

    const [servers, networks] = await Promise.all([
        sequelize.query(
            `SELECT canonical_id FROM (${familySql}) fam WHERE indexable`,
            { type: QueryTypes.SELECT, replacements }
        ),
        sequelize.query(
            `SELECT root.server_group_id AS id
             FROM (${familySql}) fam
             JOIN servers root ON root.id = fam.canonical_id
             WHERE root.server_group_id IS NOT NULL AND ${notExcludedRootSql()}
             GROUP BY root.server_group_id
             HAVING COUNT(*) >= :minFamilies AND bool_or(fam.indexable)`,
            { type: QueryTypes.SELECT, replacements }
        ),
    ]);

    return {
        serverIds: (servers as any[]).map((s) => s.canonical_id),
        networkIds: (networks as any[]).map((n) => n.id),
    };
}

/**
 * Returns all servers with their latest stats, map, and MOTD in one query.
 *
 * `groupId` restricts the result to one network: the families whose ROOT has
 * `server_group_id = :groupId` and not aggregate-excluded (the membership rule
 * getNetworkDetails uses). The scope is applied inside the per-family CTEs so
 * the DISTINCT ON sorts only touch that network's rows, not the whole site.
 * Ratings are deliberately NOT scoped: `newest_reviews` also feeds the
 * sitewide `global_rating` prior, which must stay sitewide.
 */
export async function getAllServerElements(hoursBack: number = 36, groupId?: number): Promise<ServerElement[]> {
    const scoped = groupId !== undefined;
    const familyScope = scoped
        ? `sc.canonical_id IN (SELECT root.id FROM servers root WHERE root.server_group_id = :groupId AND ${notExcludedRootSql()})`
        : null;
    const rows: any[] = await sequelize.query(`
        WITH live_members AS (
            -- One row per FAMILY: this is the already-reduced row set every
            -- other CTE below joins onto, per canonical id.
            ${liveMemberSql(familyScope)}
        ),
        family_meta AS (
            -- last_seen collapses across the whole family with MAX, same
            -- reasoning as the player-count rule: a retired alias's stale
            -- timestamp must never shadow the live member's.
            --
            -- updated_at deliberately does NOT collapse this way -- it comes
            -- from the live member below.  It is Sequelize-managed and bumps
            -- on any column change, so retiring an old alias by hand would
            -- otherwise show the server as freshly updated when the address
            -- a visitor sees has not reported in for days.  This is also what
            -- get_server_details returns, so the list and detail views agree.
            SELECT sc.canonical_id, MAX(s.last_seen) AS last_seen
            FROM server_canonical sc
            JOIN servers s ON s.id = sc.server_id
            ${scoped ? `WHERE ${familyScope}` : ''}
            GROUP BY sc.canonical_id
        ),
        latest_motds AS (
            -- One row per FAMILY, not per server_id: across a family several
            -- members can each have an open (valid_to IS NULL) row at once,
            -- because an alias's row is never closed when the server moves
            -- to a new address. The newest valid_from across the family wins.
            SELECT DISTINCT ON (sc.canonical_id)
                sc.canonical_id,
                r.server_name  AS "serverName",
                r.description,
                h.valid_from
            FROM server_motds_history h
            ${canonicalJoin('sc', 'h')}
            JOIN server_motds_registry r ON h.motd_id = r.id
            WHERE h.valid_to IS NULL${scoped ? ` AND ${familyScope}` : ''}
            ORDER BY sc.canonical_id, h.valid_from DESC
        ),
        latest_maps AS (
            SELECT DISTINCT ON (sc.canonical_id)
                sc.canonical_id,
                r.map_name   AS "mapName",
                r.game_mode  AS mode,
                r.mode_name  AS "modeName",
                h.valid_from
            FROM server_maps_history h
            ${canonicalJoin('sc', 'h')}
            JOIN server_maps_registry r ON h.map_id = r.id
            WHERE h.valid_to IS NULL${scoped ? ` AND ${familyScope}` : ''}
            ORDER BY sc.canonical_id, h.valid_from DESC
        ),
        latest_stats AS (
            -- The family member with the freshest server_current row wins --
            -- during a migration the old address can still answer polls a
            -- beat after the new one takes over, so "newest timestamp"
            -- (not "root" or "live member") is the honest tie-break.
            SELECT DISTINCT ON (sc.canonical_id)
                sc.canonical_id, cur.timestamp, cur.players, cur.max_players, cur.wave,
                cur.version, cur.version_type, cur.ping, cur.online
            FROM server_current cur
            ${canonicalJoin('sc', 'cur')}
            WHERE cur.timestamp > NOW() - interval '1 hour' * :hoursBack
              AND cur.players >= 0 AND cur.players < :maxRealisticPlayerCount${scoped ? ` AND ${familyScope}` : ''}
            ORDER BY sc.canonical_id, cur.timestamp DESC
        ),
        newest_reviews AS (
            -- Same dedupe rule as the read path's family_reviews CTE, but
            -- across every family at once: one row per (family, reviewer),
            -- their newest, so a merge can't double-count a reviewer who now
            -- has a row on each alias.
            SELECT DISTINCT ON (sc.canonical_id, r.user_id) sc.canonical_id, r.rating, r.removed_at
            FROM server_reviews r
            ${canonicalJoin('sc', 'r')}
            ORDER BY sc.canonical_id, r.user_id, r.updated_at DESC, r.id DESC
        ),
        family_ratings AS (
            SELECT canonical_id, count(*)::int AS rating_count, sum(rating)::int AS rating_sum, avg(rating)::float8 AS rating_avg
            FROM newest_reviews WHERE removed_at IS NULL GROUP BY canonical_id
        ),
        ${scoped ? `family_uptime AS (
            -- 24h uptime per family, percent, scoped calls only. Same shape as
            -- the network version: collapse map rows per raw server+bucket,
            -- MAX across aliases per bucket, then online/total samples.
            SELECT f.canonical_id,
                   SUM(f.online_samples) * 100.0 / NULLIF(SUM(f.samples), 0) AS uptime_24h
            FROM (
                SELECT sc.canonical_id, r.bucket,
                       MAX(r.samples) AS samples, MAX(r.online_samples) AS online_samples
                FROM (
                    SELECT st.server_id, st.bucket,
                           SUM(st.samples) AS samples, SUM(st.online_samples) AS online_samples
                    FROM server_stats_5m st
                    WHERE st.bucket > NOW() - INTERVAL '24 hours'
                      AND st.server_id IN (SELECT sc.server_id FROM server_canonical sc WHERE ${familyScope})
                    GROUP BY st.server_id, st.bucket
                ) r
                ${canonicalJoin('sc', 'r')}
                GROUP BY sc.canonical_id, r.bucket
            ) f
            GROUP BY f.canonical_id
        ),
        ` : ''}global_rating AS (
            -- The Bayesian prior's mean: every live review site-wide, not
            -- just this family's, so a brand-new server with one 5-star
            -- review is pulled toward the sitewide average rather than
            -- ranking above an established server on a single data point.
            SELECT avg(rating)::float8 AS mean FROM newest_reviews WHERE removed_at IS NULL
        )
        SELECT
            lm.canonical_id AS id, sg.name, root.server_group_id AS "groupId",
            lm.host, lm.port, lm.country_code,
            lm.updated_at AS "lastUpdated", fam.last_seen,
            stats.online, stats.timestamp, stats.players,
            stats.max_players AS "playerLimit",
            stats.wave, stats.version, stats.version_type AS "versionType", stats.ping,
            motds."serverName", motds.description,
            maps."modeName", maps."mapName", maps.mode, (root.id IN (${EXCLUDED_FAMILIES_SQL})) AS "aggregateExclude",
            fr.rating_count AS "ratingCount", fr.rating_sum AS "ratingSum", fr.rating_avg AS "ratingAvg",
            gr.mean AS "globalRatingMean"${scoped ? ', fu.uptime_24h AS "uptime24h"' : ''}
        FROM live_members lm
        -- Family-level properties: the group comes from the ROOT row and
        -- exclusion from aggregate_excluded_families (keyed on the root), so a
        -- merge can never leave half a family in a different state.
        JOIN servers root             ON root.id = lm.canonical_id
        LEFT JOIN server_groups sg    ON root.server_group_id = sg.id
        LEFT JOIN family_meta fam     ON fam.canonical_id = lm.canonical_id
        LEFT JOIN latest_stats stats  ON stats.canonical_id = lm.canonical_id
        LEFT JOIN latest_motds motds  ON motds.canonical_id = lm.canonical_id
        LEFT JOIN latest_maps  maps   ON maps.canonical_id  = lm.canonical_id
        LEFT JOIN family_ratings fr   ON fr.canonical_id    = lm.canonical_id
        ${scoped ? 'LEFT JOIN family_uptime fu ON fu.canonical_id = lm.canonical_id' : ''}
        CROSS JOIN global_rating gr
        ${scoped ? `WHERE root.server_group_id = :groupId AND ${notExcludedRootSql()}` : ''}
        ORDER BY sg.name, lm.host, lm.port
    `, { replacements: { hoursBack, maxRealisticPlayerCount: MAX_REALISTIC_PLAYERCOUNT, ...(scoped ? { groupId } : {}) }, type: QueryTypes.SELECT });

    return rows.map((row): ServerElement => {
        const element: ServerElement = {
            id:          row.id,
            name:        row.name,
            groupId:     row.groupId,
            host:        row.host,
            port:        row.port,
            online:      isOnlineNow(row.online, row.timestamp),
            lastSeen:    row.last_seen,
            lastUpdated: row.lastUpdated ? new Date(row.lastUpdated).getTime() : Date.now(),
            countryCode: row.country_code ?? null,
            // Was reading row.aggregate_exclude, which the SELECT never
            // produces (it's aliased "aggregateExclude") -- so this was
            // always undefined and fell through to the `?? false` default.
            aggregateExclude: row.aggregateExclude ?? false,
            rating: row.ratingAvg ?? null,
            ratingCount: row.ratingCount ?? 0,
            ratingScore: bayesianScore(row.ratingSum ?? 0, row.ratingCount ?? 0, row.globalRatingMean ?? null),
        };
        if (scoped) element.uptime24h = row.uptime24h == null ? null : Number(row.uptime24h);

        // currentData is current - only populate if "fresh" aka 5 minutes
        if (row.timestamp && row.timestamp > new Date(Date.now() - CURRENT_DATA_FRESH_THRESHOLD).getTime()) {
            element.currentData = {
                ping:        row.ping        ?? 0,
                host:        row.host,
                port:        row.port,
                serverName:  row.serverName  ?? 'Unknown',
                mapName:     row.mapName     ?? 'Unknown',
                players:     row.players     ?? 0,
                wave:        row.wave        ?? 0,
                version:     row.version     ?? 0,
                versionType: row.versionType ?? 'Unknown',
                mode:        row.mode        ?? 0,
                playerLimit: row.playerLimit ?? 0,
                description: row.description ?? '',
                modeName:    row.modeName    ?? '',
                online:      row.online      ?? false,
            };
        }

        return element;
    });
}

/** Full detail for a single server — delegates to the get_server_details() DB function. */
export async function getServer(serverId: number): Promise<(ServerElement & ServerDetails) | undefined> {
    const [result]: any = await sequelize.query(
        `SELECT * FROM get_server_details($1)`,
        { bind: [serverId], type: 'SELECT' as any }
    );

    if (!result) return undefined;

    // The newest open MOTD/map of the family; the full history is paginated
    // separately (/motd-history, /map-history) so the page doesn't wait on it.
    const currentMotd: ServerMotdData | null = result.detail_motd_id == null ? null : {
        id:          result.detail_motd_id,
        serverId:    result.detail_motd_server_id,
        validFrom:   result.detail_motd_valid_from,
        validTo:     result.detail_motd_valid_to,
        serverName:  result.detail_motd_server_name,
        description: result.detail_motd_description,
        modeName:    result.detail_mode_name,
    };

    const currentMap: ServerMapData | null = result.detail_map_id == null ? null : {
        id:        result.detail_map_id,
        serverId:  result.detail_map_server_id,
        validFrom: result.detail_map_valid_from,
        validTo:   result.detail_map_valid_to,
        mapName:   result.detail_map_map_name,
        gameMode:  result.detail_map_game_mode as GameMode,
        modeName:  result.detail_motd_mode_name,
    };

    const detail: ServerElement & ServerDetails = {
        id:          result.detail_id,
        name:        result.detail_name,
        host:        result.detail_host,
        port:        result.detail_port,
        online:      isOnlineNow(result.detail_online, result.detail_timestamp),
        lastUpdated: result.detail_last_updated?.getTime() ?? Date.now(),
        groupId:     result.server_group_id,
        playerPeaks: {
            allTime:     result.detail_all_time_peak ?? 0,
            allTimeDate: result.detail_peak_date     ?? new Date(),
            daily:       result.detail_daily_peak    ?? 0,
            weekly:      result.detail_weekly_peak   ?? 0,
        },
        uptime: {
            last24h: parseFloat(result.detail_24h_uptime) || 0,
            last7d:  parseFloat(result.detail_7d_uptime)  || 0,
        },
        currentMotd,
        currentMap,
        aggregateExclude: result.detail_aggregate_exclude,
    };

    if (result.detail_timestamp != null &&
        result.detail_timestamp > new Date(Date.now() - CURRENT_DATA_FRESH_THRESHOLD).getTime()) {
        detail.currentData = {
            ping:        result.detail_ping         ?? 0,
            host:        result.detail_host,
            port:        result.detail_port,
            serverName:  result.detail_display_name ?? currentMotd?.serverName  ?? 'Unknown',
            mapName:     result.detail_map_name     ?? currentMap?.mapName      ?? 'Unknown',
            players:     result.detail_players      ?? 0,
            wave:        result.detail_wave         ?? 0,
            version:     result.detail_version      ?? 0,
            versionType: result.detail_version_type ?? 'Unknown',
            mode:        (result.detail_mode ?? currentMap?.gameMode ?? 0) as GameMode,
            playerLimit: result.detail_player_limit ?? 0,
            description: result.detail_description  ?? currentMotd?.description ?? '',
            modeName:    result.detail_mode_name    ?? currentMotd?.modeName    ?? '',
            online:      result.detail_online       ?? false,
        };
    }

    return detail;
}

// ─── Map / MOTD history reads ─────────────────────────────────────────────────

/**
 * The newest `offset + perPage` rows of each family member (one index probe on
 * (server_id, valid_from DESC) apiece), then merged and paged. serverId is a
 * canonical id; history has to be read across the whole family or an address
 * change would silently truncate a server's past.
 */
function familyHistorySql(table: string, columns: string): string {
    return `SELECT h.*
            FROM (${serverFamilySql(':serverId')}) f
            CROSS JOIN LATERAL (
                SELECT ${columns}
                FROM ${table}
                WHERE server_id = f.server_id
                ORDER BY valid_from DESC
                LIMIT :fetch
            ) h`;
}

export async function getMapHistory(
    serverId: number,
    page: number    = 1,
    perPage: number = 20
): Promise<ServerMapData[]> {
    const offset = (page - 1) * perPage;
    const rows: any[] = await sequelize.query(
        `SELECT h.id, h.server_id, h.valid_from, h.valid_to,
                r.map_name, r.game_mode, r.mode_name
         FROM (${familyHistorySql('server_maps_history', 'id, server_id, map_id, valid_from, valid_to')}) h
         JOIN server_maps_registry r ON h.map_id = r.id
         ORDER BY h.valid_from DESC
         LIMIT :perPage OFFSET :offset`,
        { replacements: { serverId, perPage, offset, fetch: offset + perPage }, type: QueryTypes.SELECT }
    );

    return rows.map(row => ({
        id:        row.id,
        serverId:  row.server_id,
        validFrom: row.valid_from,
        validTo:   row.valid_to,
        mapName:   row.map_name,
        gameMode:  row.game_mode as GameMode,
        modeName:  row.mode_name,
    }));
}

/** No mode name: nothing displays it, and it cost a map lookup per row. */
export async function getMotdHistory(
    serverId: number,
    page: number    = 1,
    perPage: number = 20
): Promise<ServerMotdData[]> {
    const offset = (page - 1) * perPage;
    const rows: any[] = await sequelize.query(
        `SELECT h.id, h.server_id, h.valid_from, h.valid_to,
                r.server_name, r.description
         FROM (${familyHistorySql('server_motds_history', 'id, server_id, motd_id, valid_from, valid_to')}) h
         JOIN server_motds_registry r ON h.motd_id = r.id
         ORDER BY h.valid_from DESC
         LIMIT :perPage OFFSET :offset`,
        { replacements: { serverId, perPage, offset, fetch: offset + perPage }, type: QueryTypes.SELECT }
    );

    return rows.map(row => ({
        id:          row.id,
        serverId:    row.server_id,
        validFrom:   row.valid_from,
        validTo:     row.valid_to,
        serverName:  row.server_name,
        description: row.description,
        modeName:    null,
    }));
}

// ─── Network (server group) ───────────────────────────────────────────────────

/**
 * Returns aggregate stats for a network in a single query.
 * Previously this was 4 separate round-trips; the bug where activeServers
 * equalled totalServers is also fixed here.
 */
export async function getNetworkDetails(groupId: number): Promise<NetworkDetails | undefined> {
    const [row]: any = await sequelize.query(`
        WITH group_servers AS (
            -- Every raw server_id whose FAMILY belongs to this group and isn't
            -- excluded, canonical_id alongside. Mirrors familyMembersSql's
            -- join/predicate shape (root.*, not the raw row's own columns) --
            -- family membership is a root-level property, so an alias always
            -- inherits its root's group/exclusion rather than carrying its own.
            SELECT sc.server_id, sc.canonical_id
            FROM server_canonical sc
            JOIN servers root ON root.id = sc.canonical_id
            WHERE root.server_group_id = :groupId AND ${notExcludedRootSql()}
        ),
        group_families AS (
            -- Distinct family list once, so canonical_id-level joins below
            -- don't fan out across every raw alias in the family.
            SELECT DISTINCT canonical_id FROM group_servers
        ),
        latest_stats AS (
            -- Collapse to one row per FAMILY with MAX, never SUM: during an
            -- address migration both the old and new address can answer for
            -- a while, and summing would double-count one real server. Old
            -- samples are left out, so a server nobody polls is not active.
            --
            -- online (any alias answering) drives "servers online"; the
            -- realistic-count bound is the same one the server list applies,
            -- so a garbage reading can't blow up the network total.
            SELECT gs.canonical_id,
                   -- Only answering aliases carry a count: an offline alias can hold a
                   -- stale one, and site_stats / playersNow count online rows only.
                   -- An all-offline family therefore gets NULL players, which
                   -- top_server sorts last (NULLS LAST) and active_servers ignores.
                   MAX(cur.players) FILTER (WHERE cur.online) AS players,
                   BOOL_OR(cur.online) AS online
            FROM group_servers gs
            JOIN server_current cur ON cur.server_id = gs.server_id
            WHERE ${recentSampleSql('cur')}
              AND cur.players >= 0 AND cur.players < :maxRealisticPlayerCount
            GROUP BY gs.canonical_id
        ),
        site_stats AS (
            -- Site-wide "players now", same rule as latest_stats applied to
            -- every non-excluded family: per-family MAX, then SUM across
            -- families. server_current holds one row per raw server, so this
            -- is a small scan. Only online families contribute, matching
            -- network_now below.
            SELECT COALESCE(SUM(fam.players), 0) AS players
            FROM (
                SELECT sc.canonical_id, MAX(cur.players) AS players
                FROM server_current cur
                ${canonicalJoin('sc', 'cur')}
                JOIN servers root ON root.id = sc.canonical_id
                WHERE ${notExcludedRootSql()}
                  AND cur.online
                  AND ${recentSampleSql('cur')}
                  AND cur.players >= 0 AND cur.players < :maxRealisticPlayerCount
                GROUP BY sc.canonical_id
            ) fam
        ),
        network_now AS (
            SELECT COALESCE(SUM(players) FILTER (WHERE online), 0) AS players_now,
                   COUNT(*)  FILTER (WHERE online)                 AS online_servers
            FROM latest_stats
        ),
        raw_5m AS (
            -- Last 24h at the finest resolution the aggregates offer, one row
            -- per RAW server and 5m bucket. server_stats_5m is also keyed by
            -- map_registry_id, so a server that changed map inside a bucket
            -- has several rows here: collapse them first (MAX for the peak,
            -- SUM for the sample counters) or it would count twice.
            SELECT st.server_id, st.bucket,
                   MAX(st.max_players)        AS peak_players,
                   SUM(st.sum_players)::float8 AS sum_players,
                   SUM(st.samples)            AS samples,
                   SUM(st.online_samples)     AS online_samples
            FROM server_stats_5m st
            WHERE st.bucket > NOW() - INTERVAL '24 hours'
              AND st.server_id IN (SELECT server_id FROM group_servers)
            GROUP BY st.server_id, st.bucket
        ),
        fam_5m AS (
            -- Per FAMILY and bucket: MAX across aliases, never SUM (both
            -- addresses answer for a while around an IP change).
            SELECT gs.canonical_id, r.bucket,
                   MAX(r.peak_players)                         AS peak_players,
                   MAX(r.sum_players / NULLIF(r.samples, 0))   AS mean_players,
                   MAX(r.samples)                              AS samples,
                   MAX(r.online_samples)                       AS online_samples
            FROM raw_5m r
            JOIN group_servers gs ON gs.server_id = r.server_id
            GROUP BY gs.canonical_id, r.bucket
        ),
        inst_5m AS (
            -- Per instant: SUM across families = network concurrency then.
            -- Buckets where nothing reported are absent, not zero.
            SELECT bucket,
                   SUM(peak_players) AS peak_total,
                   SUM(mean_players) AS mean_total
            FROM fam_5m
            GROUP BY bucket
        ),
        stats_24h AS (
            -- Daily peak: busiest 5m instant (the chart's 1d preset reads this
            -- tier, so the peak agrees with its highest point). avg_24h is the
            -- mean of the per-instant means, not of peaks. Uptime is the
            -- online/total sample ratio of the family-collapsed buckets, in
            -- percent like get_server_details; NULL when there are no samples.
            SELECT (SELECT MAX(peak_total) FROM inst_5m) AS daily_peak,
                   (SELECT AVG(mean_total) FROM inst_5m) AS avg_players,
                   (SELECT SUM(online_samples) * 100.0 / NULLIF(SUM(samples), 0) FROM fam_5m) AS uptime_24h
        ),
        fam_1h AS (
            -- Hourly tier, per family: same MAX-across-aliases collapse as
            -- get_server_details' family_stats_1h. This view has no map key,
            -- so one row per raw server and bucket already. Bounded to the
            -- 14 days the trend needs: the all-time peak comes from
            -- network_peaks, so nothing here walks the whole history.
            SELECT gs.canonical_id, st.bucket,
                   MAX(st.max_players)    AS players,
                   MAX(st.samples)        AS samples,
                   MAX(st.online_samples) AS online_samples,
                   -- Per raw server the hour's mean is sum/samples; MAX across aliases.
                   MAX(st.sum_players::float8 / NULLIF(st.samples, 0)) AS mean_players
            FROM server_stats_1h st
            JOIN group_servers gs ON gs.server_id = st.server_id
            WHERE st.bucket > NOW() - INTERVAL '14 days'
            GROUP BY gs.canonical_id, st.bucket
        ),
        inst_1h AS (
            SELECT bucket, SUM(players) AS total
            FROM fam_1h
            GROUP BY bucket
        ),
        stats_long AS (
            -- Weekly and all-time peaks are the busiest hourly instant, where
            -- an instant is the SUM across families of each family's hourly
            -- max. That is what the long-range charts (7d and up read
            -- server_stats_1h) plot, so the peak equals the chart's highest
            -- point. It is an upper bound on true concurrency (families need
            -- not peak in the same minute of the hour); a 5m scan over all
            -- history would be too heavy. Since an hour bucket's sum is at
            -- least any 5m instant inside it, weekly >= daily always holds.
            SELECT (SELECT MAX(total) FILTER (WHERE bucket > NOW() - INTERVAL '7 days') FROM inst_1h) AS weekly_peak,
                   (SELECT SUM(online_samples) FILTER (WHERE bucket > NOW() - INTERVAL '7 days') * 100.0
                           / NULLIF(SUM(samples) FILTER (WHERE bucket > NOW() - INTERVAL '7 days'), 0)
                    FROM fam_1h) AS uptime_7d
        ),
        peak_bucket AS (
            -- The hour of the all-time peak and its value. The collector keeps
            -- it in network_peaks (44_network_peaks.sql, same busiest-hourly-
            -- instant rule as inst_1h); the best hour of the last 14 days is
            -- folded in so the refresh lag can never put it below the weekly
            -- peak. Ties: earliest hour, like server_peaks.
            SELECT bucket AS peak_date, total AS all_time_peak
            FROM (
                SELECT np.peak_at AS bucket, np.all_time_peak AS total
                FROM network_peaks np
                WHERE np.server_group_id = :groupId
                UNION ALL
                SELECT bucket, total FROM inst_1h WHERE total IS NOT NULL
            ) candidates
            ORDER BY total DESC, bucket ASC
            LIMIT 1
        ),
        trend_1h AS (
            -- Mean network concurrency per hour: SUM across families of each
            -- family's MAX-across-aliases hourly mean, then AVG over the hours
            -- present in each window. Hours with no data are absent, not zero.
            SELECT AVG(total) FILTER (WHERE bucket > NOW() - INTERVAL '7 days')                                   AS avg_7d,
                   AVG(total) FILTER (WHERE bucket > NOW() - INTERVAL '14 days' AND bucket <= NOW() - INTERVAL '7 days') AS avg_prev_7d
            FROM (
                SELECT bucket, SUM(mean_players) AS total
                FROM fam_1h
                WHERE bucket > NOW() - INTERVAL '14 days'
                GROUP BY bucket
            ) hourly
        ),
        network_reviews AS (
            -- Same dedupe as getAllServerElements' newest_reviews, restricted
            -- to this network's families: one row per (family, reviewer), their
            -- newest. Removed rows are dropped only AFTER the dedupe, so an
            -- older alias review can't resurface a moderator-removed one.
            SELECT DISTINCT ON (sc.canonical_id, r.user_id) sc.canonical_id, r.rating, r.removed_at
            FROM server_reviews r
            JOIN server_canonical sc ON sc.server_id = r.server_id
            WHERE sc.canonical_id IN (SELECT canonical_id FROM group_families)
            ORDER BY sc.canonical_id, r.user_id, r.updated_at DESC, r.id DESC
        ),
        rating_agg AS (
            SELECT AVG(rating)::float8 AS average, COUNT(*)::int AS review_count
            FROM network_reviews
            WHERE removed_at IS NULL
        ),
        group_live AS (
            -- The live address of each family in this group.  Spelled out
            -- rather than reusing LIVE_MEMBER_SQL: that helper is
            -- deliberately unscoped, and DISTINCT ON blocks subquery
            -- flattening, so joining it would sort every family in the
            -- database on each network page view instead of the handful in
            -- this group.  Same ordering, driven from group_families.
            SELECT DISTINCT ON (gf.canonical_id)
                   gf.canonical_id AS canonical_id, s.host, s.port
            FROM group_families gf
            JOIN server_canonical sc ON sc.canonical_id = gf.canonical_id
            JOIN servers s           ON s.id = sc.server_id
            ORDER BY gf.canonical_id,
                     (s.retired_at IS NULL) DESC,
                     s.last_seen DESC NULLS LAST,
                     s.id DESC
        ),
        top_server AS (
            -- Canonical id + the family's LIVE address (what a visitor would
            -- actually connect to), player count MAX'd across the family.
            -- Ordering by players has to happen here, after the per-family
            -- pick above: a DISTINCT ON in this select would force
            -- canonical_id to sort first and hand back the lowest id rather
            -- than the busiest server.
            SELECT gl.canonical_id AS id, ls.players, COALESCE(NULLIF(mo.server_name, ''), sg2.name) AS server_name
            FROM group_live gl
            JOIN server_groups sg2    ON sg2.id = :groupId
            LEFT JOIN latest_stats ls ON ls.canonical_id = gl.canonical_id
            LEFT JOIN LATERAL (
                -- Display name of the family's current MOTD (any alias).
                SELECT r.server_name
                FROM server_canonical scm
                JOIN server_motds_history h ON h.server_id = scm.server_id AND h.valid_to IS NULL
                JOIN server_motds_registry r ON r.id = h.motd_id
                WHERE scm.canonical_id = gl.canonical_id
                ORDER BY h.valid_from DESC
                LIMIT 1
            ) mo ON TRUE
            ORDER BY ls.players DESC NULLS LAST
            LIMIT 1
        )
        SELECT
            sg.id,
            sg.name,
            (SELECT COUNT(*)                                   FROM group_families) AS total_servers,
            (SELECT COUNT(*) FROM latest_stats WHERE online AND players > 0)                 AS active_servers,
            (SELECT daily_peak    FROM stats_24h)                                  AS daily_peak,
            (SELECT weekly_peak   FROM stats_long)                                 AS weekly_peak,
            (SELECT all_time_peak FROM peak_bucket)                                AS all_time_peak,
            (SELECT uptime_24h    FROM stats_24h)                                  AS uptime_24h,
            (SELECT uptime_7d     FROM stats_long)                                 AS uptime_7d,
            (SELECT peak_date   FROM peak_bucket)                                  AS all_time_peak_date,
            (SELECT players_now     FROM network_now)                              AS players_now,
            (SELECT online_servers  FROM network_now)                              AS online_servers,
            (SELECT players         FROM site_stats)                               AS site_players,
            (SELECT avg_players     FROM stats_24h)                                  AS avg_24h,
            (SELECT id          FROM top_server)                                   AS top_server_id,
            (SELECT players     FROM top_server)                                   AS top_server_players,
            (SELECT server_name FROM top_server)                                   AS top_server_name,
            (SELECT average      FROM rating_agg)                                  AS rating_average,
            (SELECT review_count FROM rating_agg)                                  AS rating_count,
            (SELECT avg_7d      FROM trend_1h)                                     AS trend_avg_7d,
            (SELECT avg_prev_7d FROM trend_1h)                                     AS trend_avg_prev_7d,
            (
                SELECT COALESCE(json_agg(src ORDER BY src.servers DESC, src.name), CAST('[]' AS json))
                FROM (
                    -- Distinct families per list: a list that carries two aliases
                    -- of one server still counts that server once.
                    SELECT COALESCE(NULLIF(sl.display_name, ''), sl.name) AS name,
                           sl.url,
                           COUNT(DISTINCT gs.canonical_id)::int           AS servers
                    FROM server_source_list ssl
                    JOIN serverlists sl ON sl.id = ssl.serverlist_id AND sl.active
                    JOIN group_servers gs ON gs.server_id = ssl.server_id
                    GROUP BY sl.id, sl.name, sl.display_name, sl.url
                ) src
            )                                                                      AS sources
        FROM server_groups sg
        WHERE sg.id = :groupId
    `, { replacements: { groupId, maxRealisticPlayerCount: MAX_REALISTIC_PLAYERCOUNT }, type: QueryTypes.SELECT });

    if (!row) return undefined;

    const playersNow = Number(row.players_now) || 0;
    const sitePlayers = Number(row.site_players) || 0;

    return {
        id:   row.id,
        name: row.name,
        playersNow,
        onlineServers: Number(row.online_servers) || 0,
        // 0-1; the network is part of the site total, so this can't exceed 1.
        siteShare: sitePlayers > 0 ? Math.min(1, playersNow / sitePlayers) : 0,
        avg24h: Number(row.avg_24h) || 0,
        playerPeaks: {
            allTime: Number(row.all_time_peak) || 0,
            allTimeDate: row.all_time_peak_date ?? null,
            daily:   Number(row.daily_peak)   || 0,
            weekly:  Number(row.weekly_peak)  || 0,
        },
        // Percent 0-100; null (not 0) when there are no samples in the window.
        uptime: {
            last24h: row.uptime_24h == null ? null : Number(row.uptime_24h),
            last7d:  row.uptime_7d  == null ? null : Number(row.uptime_7d),
        },
        topServer: row.top_server_id
            ? {
                id:      row.top_server_id,
                players: row.top_server_players ?? 0,
                name:    row.top_server_name,
            }
            : null,
        activeServers: parseInt(row.active_servers, 10) || 0,
        totalServers:  parseInt(row.total_servers,  10) || 0,
        rating: {
            // null, not 0, when nobody has reviewed the network.
            average: row.rating_count > 0 && row.rating_average != null ? Number(row.rating_average) : null,
            count:   Number(row.rating_count) || 0,
        },
        trend: {
            avgPlayers7d:     row.trend_avg_7d == null ? null : Number(row.trend_avg_7d),
            avgPlayersPrev7d: row.trend_avg_prev_7d == null ? null : Number(row.trend_avg_prev_7d),
        },
        sources: Array.isArray(row.sources)
            ? row.sources.map((s: { name: string; url: string; servers: number }) => ({
                name: s.name,
                url: s.url,
                servers: Number(s.servers) || 0,
            }))
            : [],
    };
}
