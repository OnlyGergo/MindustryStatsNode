import type { ServerRef } from './leaderboard.js';

/** Reporting windows, as stored in `map_stats.window_key`. */
export const MAP_WINDOWS = ['24h', '7d', '30d', '12m', 'all'] as const;
export type MapWindow = (typeof MAP_WINDOWS)[number];

export const MAP_SORTS = ['player_hours', 'rising'] as const;
export type MapSort = (typeof MAP_SORTS)[number];

/** Windows with a previous period to compare with, so rising, fading and "new" exist. */
export const hasPreviousWindow = (w: MapWindow): boolean => w === '24h' || w === '7d' || w === '30d';

/** Maps under this many player-hours in both windows are too small to call rising or fading. */
export const MIN_TREND_HOURS = 10;

/** Map changes needed before the median change in players is shown. */
export const MIN_KEPT_CHANGES = 10;

/**
 * How a server's player count changes when this map makes way for the next:
 * the next map's first 15 minutes against this one's last 15. A change in
 * count, not in who is on; whether they are the same people isn't known.
 */
export interface KeptPlayers {
    /** Median change, -0.25 = a quarter fewer; null under MIN_KEPT_CHANGES. */
    change: number | null;
    /** Map changes counted. */
    changes: number;
}

/** Finished runs needed before a median wave is shown. */
export const MIN_WAVE_RUNS = 5;

export interface MapWaves {
    /** Median over the finished runs; null under MIN_WAVE_RUNS. */
    median: number | null;
    runs: number;
    /** Highest wave seen, including runs still going. */
    best: number | null;
}

/** One line of the "Highest waves" list. */
export interface MapWaveRow {
    id: number;
    name: string;
    waves: MapWaves;
}

/** A map counts for "maps that stuck" with this many player-hours in its first week... */
export const MIN_FIRST_WEEK_HOURS = 10;
/** ...and stuck when its fourth week (days 24-30) has at least this share of them. */
export const STUCK_SHARE = 0.25;

export interface StuckMap {
    id: number;
    name: string;
    gameMode: number;
    weekOneHours: number;
    weekFourHours: number;
}

export interface MapsThatStuck {
    /** Maps old and busy enough to judge. */
    judged: number;
    stuck: number;
    /** Stuck maps with the most player-hours in week four. */
    top: StuckMap[];
}

/** Upper bounds in minutes of the match length buckets; the last one is open. */
export const MATCH_LENGTH_BOUNDS = [10, 20, 30, 45, 60, 90, 120] as const;

/** The game's ordinals, as in `getVanillaModeName` (common/Gamemode.ts). */
export const SURVIVAL = 0;
export const SANDBOX = 1;

/** Sandbox has no match to finish, so nothing about match length covers it or is shown for it. */
export const hasMatchLength = (gameMode: number | null): boolean => gameMode !== SANDBOX;

/** One map (an exact name + base game mode) in one window. */
export interface MapListItem {
    /** Canonical map id: the lowest registry id of the map. */
    id: number;
    /** Raw name, colour codes intact (stripped client-side). */
    name: string;
    gameMode: number;
    playerHours: number;
    /** null in windows without a previous period (12m, all). */
    prevPlayerHours: number | null;
    /** Most players at once on one server. */
    peak: number | null;
    /** Distinct servers that had a player on it. */
    servers: number;
    /** First seen inside the window, with nothing played in the one before. */
    isNew: boolean;
}

export interface RankedMap extends MapListItem {
    rank: number;
    /** Rank by the previous window's player-hours; null = not played then. */
    prevRank: number | null;
}

/** Rank movement to show: a map that is back after an idle period has no previous rank, but isn't new. */
export const mapMovement = (m: RankedMap): { rank: number; prevRank: number | null } =>
    ({ rank: m.rank, prevRank: m.isNew ? null : m.prevRank ?? m.rank });

export interface MapOverview {
    window: MapWindow;
    /** null = every mode. */
    gameMode: number | null;
    /** When the collector built the report (ms). */
    computedAt: number;
    /** Base game modes that have reported maps, for the filter. */
    gameModes: number[];
    /** All-time count of reported maps. */
    reportedMaps: number;
    mapsPlayed: number;
    playerHours: number;
    prevPlayerHours: number | null;
    newMaps: number;
    /** Sandbox is not in this, nor in lengthHist. */
    medianMinutes: number | null;
    /** Share (0-1) of player-hours on maps first seen in the last 30 days. */
    shareFresh: number | null;
    /** Matches per length bucket, see MATCH_LENGTH_BOUNDS. */
    lengthHist: number[];
    top: RankedMap[];
    rising: MapListItem[];
    fading: MapListItem[];
    /** Survival maps by the highest wave reached; empty when the mode filter is on another mode. */
    waves: MapWaveRow[];
    /** All time, whatever the window; follows the mode filter. */
    stuck: MapsThatStuck;
}

export interface MapList {
    computedAt: number;
    items: MapListItem[];
    /** Pass back as `cursor` for the next page; null on the last one. */
    nextCursor: string | null;
}

/** Columnar and gap-free: slot i starts at `start + i * step` (ms). */
export interface MapHistory {
    start: number;
    step: number;
    playerHours: number[];
    peak: number[];
    servers: number[];
}

/** `dow` is ISO (1 = Monday), `hour` 0-23, both in `tz`; hours nobody played are absent. */
export interface MapHeatCell {
    dow: number;
    hour: number;
    /** Mean players on the map during that hour of the week. */
    avg: number;
}

export const MAP_HEATMAP_DAYS = [7, 28, 90] as const;
export type MapHeatmapDays = (typeof MAP_HEATMAP_DAYS)[number];

export interface MapHost extends ServerRef {
    countryCode: string | null;
    playerHours: number;
    /** Share (0-1) of the map's player-hours in the window. */
    share: number;
}

export interface MapDetails {
    id: number;
    name: string;
    gameMode: number;
    window: MapWindow;
    computedAt: number;
    firstSeen: number;
    /** Day (YYYY-MM-DD, UTC) it last had a player. */
    lastPlayed: string | null;
    /** Start (ms) of the longest run still going on an online server; null when none is. */
    liveSince: number | null;
    /** Servers that have hosted it, all time. */
    serversAllTime: number;
    /** Worth a place in search engines; thin maps are noindex. */
    indexable: boolean;
    /** The chosen window; zeros when nobody played it then. */
    stats: {
        playerHours: number;
        prevPlayerHours: number | null;
        peak: number | null;
        /** Start of the hour the peak was in (ms). */
        peakAt: number | null;
        /** Mean players over the hours at least two were on. */
        avgPlayers: number | null;
        /** Runs of the map with at least two players on, including any still going. */
        sessions: number;
        medianMinutes: number | null;
        kept: KeptPlayers;
        /** Survival maps only. */
        waves: MapWaves | null;
        /** By player-hours; null when unplayed. */
        rank: number | null;
        rankedMaps: number;
    };
    history: MapHistory;
    /** Timezone of the heatmap cells. */
    tz: string;
    heatmap: Record<MapHeatmapDays, MapHeatCell[]>;
    /** The top hosts of the window; `hostCount` counts all of them. */
    hosts: MapHost[];
    hostCount: number;
}

/** Times a map has to come back before the median wait for it is shown. */
export const MIN_ROTATION_RETURNS = 5;

/** How varied a server's maps are, over the last 30 days. */
export interface ServerRotation {
    /** Distinct maps it ran, whether or not anyone joined. */
    maps: number;
    /** Share (0-1) of its player-hours on its top map; null when nobody played. */
    topShare: number | null;
    /** Median time until a map returns after another one; null under MIN_ROTATION_RETURNS. */
    returnMinutes: number | null;
}

/** The server page's map statistics. */
export interface ServerMaps {
    /** null when there is nothing for this server: new, offline for 30 days, or a hub. */
    rotation: ServerRotation | null;
    /** Every map it ran, most player-hours first. */
    maps: ServerMapRow[];
}

/** One map on one server, over the last 30 days. */
export interface ServerMapRow {
    id: number;
    name: string;
    gameMode: number;
    /** Whether /maps/:id exists for it. */
    linked: boolean;
    playerHours: number;
    /** Mean players while it ran, empty time included. */
    avgPlayers: number;
    /** Player-hours against what the server's other maps get at those times: 0.4 is +40%. null = can't tell. */
    vsUsual: number | null;
    sessions: number;
    /** null for Sandbox, or before a match finished. */
    medianMinutes: number | null;
    kept: KeptPlayers;
}
