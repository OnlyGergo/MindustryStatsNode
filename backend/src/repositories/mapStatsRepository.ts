// ─────────────────────────────────────────────────────────────────────────────
// mapStatsRepository.ts
// Reads for /maps and /maps/<id>. Everything comes from the tables the
// collector precomputes (collector/migrations/52_map_stats.sql); nothing here
// touches the stats aggregates. The overview and list read only map_stats,
// map_overview and the registry's names; one map's history, heatmap and hosts
// are grouped on request from map_hourly / map_daily by primary key.
// ─────────────────────────────────────────────────────────────────────────────

import sequelize from '../config/database.js';
import { QueryTypes } from 'sequelize';
import {
    hasPreviousWindow, MAP_HEATMAP_DAYS, MATCH_LENGTH_BOUNDS, MIN_KEPT_CHANGES, MIN_TREND_HOURS,
    MIN_FIRST_WEEK_HOURS, MIN_WAVE_RUNS, STUCK_SHARE, SURVIVAL,
    type KeptPlayers, type MapDetails, type MapHeatCell, type MapHeatmapDays, type MapHost, type MapList, type MapsThatStuck,
    type MapListItem, type MapOverview, type MapSort, type MapWaves, type MapWindow, type RankedMap,
} from '../../../common/models/maps.js';
import { liveMemberSql } from './canonicalIdentity.js';
import { attachServerRefs } from './leaderboardRepository.js';
import { escapeLike } from './likePattern.js';
import { fillHistory, historySlots, isNewIn, SLOT_ORIGIN, windowStart } from './mapWindows.js';

const TOP_MAPS = 10;
const TREND_MAPS = 5;
const WAVE_MAPS = 10;
const STUCK_MAPS = 10;
const TOP_HOSTS = 5;
/** Below this many all-time player-hours a map page is too thin to index. */
const MIN_INDEXABLE_HOURS = 10;

const select = (sql: string, replacements: Record<string, unknown>): Promise<any[]> =>
    sequelize.query(sql, { replacements, type: QueryTypes.SELECT });

const numOrNull = (v: unknown): number | null => (v == null ? null : Number(v));
const ms = (v: unknown): number => new Date(v as string).getTime();
const iso = (t: number): string => new Date(t).toISOString();

const LIST_COLUMNS = `s.canonical_map_id AS id, r.map_name AS name, s.game_mode, s.player_hours, s.prev_player_hours,
               s.peak, s.servers, s.first_seen, s.computed_at`;

export function toKept(r: any): KeptPlayers {
    const changes = Number(r?.kept_changes ?? 0);
    return { changes, change: changes >= MIN_KEPT_CHANGES ? Number(r.kept_ratio) - 1 : null };
}

function toWaves(r: any): MapWaves {
    const runs = Number(r?.wave_runs ?? 0);
    return { runs, median: runs >= MIN_WAVE_RUNS ? numOrNull(r.median_wave) : null, best: numOrNull(r?.best_wave) };
}

function toListItem(r: any, window: MapWindow): MapListItem {
    const prevPlayerHours = numOrNull(r.prev_player_hours);
    return {
        id: Number(r.id),
        name: r.name,
        gameMode: Number(r.game_mode),
        playerHours: Number(r.player_hours),
        prevPlayerHours,
        peak: numOrNull(r.peak),
        servers: Number(r.servers),
        isNew: isNewIn(window, ms(r.computed_at), ms(r.first_seen), prevPlayerHours),
    };
}

const toRankedMap = (r: any, window: MapWindow): RankedMap =>
    ({ ...toListItem(r, window), rank: Number(r.rank), prevRank: numOrNull(r.prev_rank) });

/** Maps of a window with their rank in it and in the one before; `where` and `order` see the ranked rows as `s`. */
const rankedMapsSql = (where: string, order: string, modeFilter = '') => `
    SELECT ${LIST_COLUMNS}, s.rank, s.prev_rank
    FROM (
        SELECT s.*,
               RANK() OVER (ORDER BY s.player_hours DESC) AS rank,
               CASE WHEN s.prev_player_hours > 0
                    THEN RANK() OVER (ORDER BY s.prev_player_hours DESC NULLS LAST) END AS prev_rank
        FROM map_stats s
        WHERE s.window_key = :window ${modeFilter}
    ) s
    JOIN server_maps_registry r ON r.id = s.canonical_map_id
    WHERE ${where}
    ORDER BY ${order}, s.canonical_map_id
    LIMIT :limit
`;
const TOP_WHERE = 's.player_hours > 0';
const TOP_ORDER = 's.rank';

/**
 * The leaderboard's map tables, from the same report and ranking as /maps.
 * `floor` leaves out maps under that many player-hours in both windows.
 */
export async function getLeaderboardMaps(
    window: MapWindow, floor: number, topLimit: number, risingLimit: number,
): Promise<{ topMaps: RankedMap[]; risingMaps: RankedMap[] }> {
    const [top, rising] = await Promise.all([
        select(rankedMapsSql(TOP_WHERE, TOP_ORDER), { window, limit: topLimit }),
        select(rankedMapsSql(
            's.player_hours > s.prev_player_hours AND GREATEST(s.player_hours, s.prev_player_hours) >= :floor',
            's.player_hours - s.prev_player_hours DESC',
        ), { window, floor, limit: risingLimit }),
    ]);
    return { topMaps: top.map((r) => toRankedMap(r, window)), risingMaps: rising.map((r) => toRankedMap(r, window)) };
}

async function getMapsThatStuck(gameMode: number | null): Promise<MapsThatStuck> {
    const replacements = { mode: gameMode, share: STUCK_SHARE, minHours: MIN_FIRST_WEEK_HOURS, limit: STUCK_MAPS };
    const judged = `m.week_one_hours >= :minHours ${gameMode === null ? '' : 'AND m.game_mode = :mode'}`;
    const stayed = 'm.week_four_hours >= m.week_one_hours * :share';
    const [[counts], top] = await Promise.all([
        select(`
            SELECT COUNT(*) AS judged, COUNT(*) FILTER (WHERE ${stayed}) AS stuck
            FROM map_retention m WHERE ${judged}
        `, replacements),
        select(`
            SELECT m.canonical_map_id AS id, r.map_name AS name, m.game_mode, m.week_one_hours, m.week_four_hours
            FROM map_retention m
            JOIN server_maps_registry r ON r.id = m.canonical_map_id
            WHERE ${judged} AND ${stayed}
            ORDER BY m.week_four_hours DESC, m.canonical_map_id
            LIMIT :limit
        `, replacements),
    ]);
    return {
        judged: Number(counts.judged),
        stuck: Number(counts.stuck),
        top: top.map((r) => ({
            id: Number(r.id), name: r.name, gameMode: Number(r.game_mode),
            weekOneHours: Number(r.week_one_hours), weekFourHours: Number(r.week_four_hours),
        })),
    };
}

/** The index page. null until the collector has built its first report. */
export async function getMapOverview(window: MapWindow, gameMode: number | null): Promise<MapOverview | null> {
    const trends = hasPreviousWindow(window);
    const replacements = {
        window, mode: gameMode ?? -1, limit: TOP_MAPS, trendMaps: TREND_MAPS, waveMaps: WAVE_MAPS, minTrendHours: MIN_TREND_HOURS,
    };
    const modeFilter = gameMode === null ? '' : 'AND s.game_mode = :mode';
    const trend = (direction: 'ASC' | 'DESC') => trends ? select(`
        SELECT ${LIST_COLUMNS}
        FROM map_stats s
        JOIN server_maps_registry r ON r.id = s.canonical_map_id
        WHERE s.window_key = :window ${modeFilter}
          AND GREATEST(s.player_hours, s.prev_player_hours) >= :minTrendHours
          AND s.player_hours ${direction === 'DESC' ? '>' : '<'} s.prev_player_hours
        ORDER BY s.player_hours - s.prev_player_hours ${direction}, s.canonical_map_id
        LIMIT :trendMaps
    `, replacements) : Promise.resolve([]);

    const [overview, totals, top, rising, fading, waves, stuck] = await Promise.all([
        select(`SELECT * FROM map_overview WHERE window_key IN (:window, 'all')`, replacements),
        select(`
            SELECT SUM(s.prev_player_hours)::float8 AS prev
            FROM map_stats s WHERE s.window_key = :window ${modeFilter}
        `, replacements),
        select(rankedMapsSql(TOP_WHERE, TOP_ORDER, modeFilter), replacements),
        trend('DESC'),
        trend('ASC'),
        gameMode === null || gameMode === SURVIVAL ? select(`
            SELECT s.canonical_map_id AS id, r.map_name AS name, s.median_wave, s.wave_runs, s.best_wave
            FROM map_stats s
            JOIN server_maps_registry r ON r.id = s.canonical_map_id
            WHERE s.window_key = :window AND s.best_wave IS NOT NULL
            ORDER BY s.best_wave DESC, s.player_hours DESC, s.canonical_map_id
            LIMIT :waveMaps
        `, replacements) : Promise.resolve([]),
        getMapsThatStuck(gameMode),
    ]);

    if (overview.length === 0) return null;
    const allTime = overview.filter((r) => r.window_key === 'all');
    const row = overview.find((r) => r.window_key === window && Number(r.game_mode) === (gameMode ?? -1));

    return {
        window,
        gameMode,
        computedAt: ms(overview[0].computed_at),
        gameModes: allTime.map((r) => Number(r.game_mode)).filter((m) => m >= 0).sort((a, b) => a - b),
        // Not per window, so it is still known when this window has no row.
        reportedMaps: Number(allTime.find((r) => Number(r.game_mode) === (gameMode ?? -1))?.reported_maps ?? 0),
        mapsPlayed: Number(row?.maps_played ?? 0),
        playerHours: Number(row?.player_hours ?? 0),
        prevPlayerHours: trends ? Number(totals[0]?.prev ?? 0) : null,
        newMaps: Number(row?.new_maps ?? 0),
        medianMinutes: numOrNull(row?.median_minutes),
        shareFresh: numOrNull(row?.share_fresh),
        lengthHist: row ? row.length_hist.map(Number) : new Array(MATCH_LENGTH_BOUNDS.length + 1).fill(0),
        top: top.map((r) => toRankedMap(r, window)),
        rising: rising.map((r) => toListItem(r, window)),
        fading: fading.map((r) => toListItem(r, window)),
        waves: waves.map((r) => ({ id: Number(r.id), name: r.name, waves: toWaves(r) })),
        stuck,
    };
}

/**
 * The searchable list. Without a search it holds the maps played in the
 * window; a search covers every reported map, with zeros for one that wasn't.
 * `offset` paging is enough: the rows only change when the report is rebuilt.
 */
export async function getMapList(opts: {
    window: MapWindow; gameMode: number | null; q: string; sort: MapSort; limit: number; offset: number;
}): Promise<MapList | null> {
    const rising = opts.sort === 'rising' && hasPreviousWindow(opts.window);
    const where = [
        `a.window_key = 'all'`,
        opts.gameMode === null ? null : 'a.game_mode = :mode',
        // Colour codes can sit inside a name, so the search runs on the visible text.
        opts.q ? `regexp_replace(r.map_name, '[[][a-zA-Z0-9#]*[]]', '', 'g') ILIKE :pattern` : 's.player_hours > 0',
        rising && !opts.q ? 'GREATEST(s.player_hours, s.prev_player_hours) >= :minTrendHours' : null,
    ].filter(Boolean).join(' AND ');

    const rows = await select(`
        SELECT a.canonical_map_id AS id, r.map_name AS name, a.game_mode, a.first_seen, a.computed_at,
               COALESCE(s.player_hours, 0) AS player_hours,
               ${hasPreviousWindow(opts.window) ? 'COALESCE(s.prev_player_hours, 0)' : 'NULL'} AS prev_player_hours,
               s.peak, COALESCE(s.servers, 0) AS servers
        FROM map_stats a
        JOIN server_maps_registry r ON r.id = a.canonical_map_id
        LEFT JOIN map_stats s ON s.canonical_map_id = a.canonical_map_id AND s.window_key = :window
        WHERE ${where}
        ORDER BY ${rising ? 'COALESCE(s.player_hours - s.prev_player_hours, 0)' : 'COALESCE(s.player_hours, 0)'} DESC,
                 a.player_hours DESC, a.canonical_map_id
        LIMIT :limit OFFSET :offset
    `, {
        window: opts.window, mode: opts.gameMode, pattern: `%${escapeLike(opts.q)}%`,
        minTrendHours: MIN_TREND_HOURS, limit: opts.limit + 1, offset: opts.offset,
    });

    let computedAt = rows[0]?.computed_at;
    if (!computedAt) {
        const [built] = await select('SELECT max(computed_at) AS at FROM map_overview', {});
        if (!built?.at) return null;
        computedAt = built.at;
    }
    const page = rows.slice(0, opts.limit);
    return {
        computedAt: ms(computedAt),
        items: page.map((r) => toListItem(r, opts.window)),
        nextCursor: rows.length > opts.limit ? String(opts.offset + opts.limit) : null,
    };
}

/** The canonical map any registry id belongs to, or null when the id is unknown. */
export async function resolveMapId(id: number): Promise<number | null> {
    const [row] = await select('SELECT canonical_map_id AS id FROM map_canonical WHERE map_id = :id', { id });
    return row ? Number(row.id) : null;
}

/** One map, by canonical id. null when it is not reported (no 'all' row). */
export async function getMapDetails(id: number, window: MapWindow, tz: string): Promise<MapDetails | null> {
    const rows = await select(`
        SELECT s.*, r.map_name AS name, s.last_played::text AS last_played_day
        FROM map_stats s
        JOIN server_maps_registry r ON r.id = s.canonical_map_id
        WHERE s.canonical_map_id = :id AND s.window_key IN (:window, 'all')
    `, { id, window });
    const all = rows.find((r) => r.window_key === 'all');
    if (!all) return null;
    const row = rows.find((r) => r.window_key === window);

    const computedAt = ms(all.computed_at);
    const firstSeen = ms(all.first_seen);
    const slots = historySlots(window, computedAt, firstSeen);
    const since = windowStart(window, computedAt);
    // map_hourly holds 90 days, so the long windows read the daily rows.
    const usage = hasPreviousWindow(window)
        ? { table: 'map_hourly', at: 'u.bucket', where: 'u.bucket >= CAST(:since AS timestamptz)' }
        : { table: 'map_daily', at: `(u.day::timestamp AT TIME ZONE 'UTC')`, where: `u.day >= CAST(:sinceDay AS date)` };
    const replacements = {
        id, window, tz,
        since: iso(since ?? 0), sinceDay: iso(since ?? 0).slice(0, 10),
        origin: iso(SLOT_ORIGIN), step: `${slots.step / 1000} seconds`,
        heatEnd: iso(computedAt),
        playerHours: Number(row?.player_hours ?? 0), topHosts: TOP_HOSTS,
    };

    const [history, heat, hosts, [rank]] = await Promise.all([
        select(`
            SELECT date_bin(CAST(:step AS interval), ${usage.at}, CAST(:origin AS timestamptz)) AS t,
                   SUM(u.player_hours)::float8 AS player_hours, MAX(u.peak) AS peak,
                   COUNT(DISTINCT u.family_id) AS servers
            FROM ${usage.table} u
            WHERE u.canonical_map_id = :id AND ${usage.where}
            GROUP BY 1
        `, replacements),
        // Player-hours of one hour = the mean players in it.
        select(`
            SELECT CAST(EXTRACT(ISODOW FROM u.bucket AT TIME ZONE :tz) AS int) AS dow,
                   CAST(EXTRACT(HOUR FROM u.bucket AT TIME ZONE :tz) AS int)   AS hour,
                   ${MAP_HEATMAP_DAYS.map((d) => `SUM(u.player_hours) FILTER (WHERE u.bucket >= CAST(:heatEnd AS timestamptz) - INTERVAL '${d} days')::float8 AS d${d}`).join(',\n                   ')}
            FROM map_hourly u
            WHERE u.canonical_map_id = :id
            GROUP BY 1, 2
            ORDER BY 1, 2
        `, replacements),
        // Families as they are now: one merged since the last rebuild is shown under its root.
        select(`
            WITH fam AS (
                SELECT sc.canonical_id, SUM(u.player_hours)::float8 AS player_hours
                FROM ${usage.table} u
                JOIN server_canonical sc ON sc.server_id = u.family_id
                WHERE u.canonical_map_id = :id AND ${usage.where}
                GROUP BY 1
            )
            SELECT canonical_id, player_hours, COUNT(*) OVER () AS host_count, SUM(player_hours) OVER () AS total
            FROM fam
            ORDER BY player_hours DESC, canonical_id
            LIMIT :topHosts
        `, replacements),
        select(`
            SELECT COUNT(*) FILTER (WHERE player_hours > CAST(:playerHours AS real)) + 1 AS rank, COUNT(*) AS ranked
            FROM map_stats WHERE window_key = :window AND player_hours > 0
        `, replacements),
    ]);

    return {
        id,
        name: all.name,
        gameMode: Number(all.game_mode),
        window,
        computedAt,
        firstSeen,
        lastPlayed: all.last_played_day ?? null,
        liveSince: all.live_since ? ms(all.live_since) : null,
        serversAllTime: Number(all.servers),
        indexable: Number(all.player_hours) >= MIN_INDEXABLE_HOURS,
        stats: {
            playerHours: Number(row?.player_hours ?? 0),
            prevPlayerHours: hasPreviousWindow(window) ? Number(row?.prev_player_hours ?? 0) : null,
            peak: numOrNull(row?.peak),
            peakAt: row?.peak_at ? ms(row.peak_at) : null,
            avgPlayers: numOrNull(row?.avg_when_populated),
            sessions: Number(row?.sessions ?? 0),
            medianMinutes: numOrNull(row?.median_minutes),
            kept: toKept(row),
            waves: Number(all.game_mode) === SURVIVAL ? toWaves(row) : null,
            rank: Number(row?.player_hours ?? 0) > 0 ? Number(rank.rank) : null,
            rankedMaps: Number(rank.ranked),
        },
        history: fillHistory(slots, history.map((r) => ({
            t: ms(r.t), playerHours: Number(r.player_hours), peak: Number(r.peak), servers: Number(r.servers),
        }))),
        tz,
        heatmap: Object.fromEntries(MAP_HEATMAP_DAYS.map((days) => [days, heatCells(heat, days)])) as Record<MapHeatmapDays, MapHeatCell[]>,
        hosts: await withHostNames(hosts),
        hostCount: Number(hosts[0]?.host_count ?? 0),
    };
}

/** Totals per weekday and hour into means; each cell came round once a week. */
const heatCells = (rows: any[], days: MapHeatmapDays): MapHeatCell[] =>
    rows.filter((r) => r[`d${days}`] != null).map((r) => ({
        dow: Number(r.dow), hour: Number(r.hour), avg: Number(r[`d${days}`]) / (days / 7),
    }));

async function withHostNames(hosts: any[]): Promise<MapHost[]> {
    if (hosts.length === 0) return [];
    const ids = hosts.map((h) => Number(h.canonical_id));
    const [refs, countries] = await Promise.all([
        attachServerRefs(ids),
        select(liveMemberSql('sc.canonical_id IN (:ids)'), { ids }),
    ]);
    const countryOf = new Map(countries.map((c) => [Number(c.canonical_id), c.country_code as string | null]));
    return hosts.map((h) => {
        const id = Number(h.canonical_id);
        return {
            ...refs.get(id)!,
            countryCode: countryOf.get(id) ?? null,
            playerHours: Number(h.player_hours),
            share: Number(h.total) > 0 ? Number(h.player_hours) / Number(h.total) : 0,
        };
    });
}
