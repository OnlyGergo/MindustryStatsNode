import { hasPreviousWindow, type MapHistory, type MapWindow } from '../../../common/models/maps.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Most day-wide points a chart gets before it switches to weeks. */
const MAX_DAYS = 400;
/** A Monday, so week-wide slots start on Mondays. Also the origin of the SQL's date_bin. */
export const SLOT_ORIGIN = Date.UTC(2024, 0, 1);

const LENGTHS = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY } as const;

/** Start of a window the way the collector's report cuts it, so a page's panels agree with its totals. */
export function windowStart(window: MapWindow, computedAt: number): number | null {
    if (window === 'all') return null;
    const end = new Date(Math.floor(computedAt / HOUR) * HOUR);
    if (window !== '12m') return end.getTime() - LENGTHS[window];
    end.setUTCFullYear(end.getUTCFullYear() - 1);
    // Daily rows: the window takes in the whole first day.
    return Math.floor(end.getTime() / DAY) * DAY;
}

/** "New" = first seen inside the window and unplayed in the one before. */
export function isNewIn(window: MapWindow, computedAt: number, firstSeen: number, prevPlayerHours: number | null): boolean {
    return hasPreviousWindow(window) && !prevPlayerHours && firstSeen >= windowStart(window, computedAt)!;
}

const floorTo = (t: number, step: number): number => SLOT_ORIGIN + Math.floor((t - SLOT_ORIGIN) / step) * step;

/** Which slots a history chart has. It starts when the map was first seen, if that is inside the window. */
export function historySlots(window: MapWindow, computedAt: number, firstSeen: number): { start: number; step: number; count: number } {
    const from = Math.max(windowStart(window, computedAt) ?? 0, firstSeen);
    const step = window === '24h' || window === '7d' ? HOUR
        : window === '30d' ? 6 * HOUR
        : computedAt - from > MAX_DAYS * DAY ? 7 * DAY : DAY;
    const start = floorTo(from, step);
    return { start, step, count: Math.max(1, Math.floor((computedAt - start) / step) + 1) };
}

export interface HistoryRow { t: number; playerHours: number; peak: number; servers: number }

/** Spreads the stored rows over every slot; a slot without one had nobody on the map. */
export function fillHistory(slots: { start: number; step: number; count: number }, rows: HistoryRow[]): MapHistory {
    const zeros = () => new Array<number>(slots.count).fill(0);
    const out: MapHistory = { start: slots.start, step: slots.step, playerHours: zeros(), peak: zeros(), servers: zeros() };
    for (const r of rows) {
        const i = Math.round((r.t - slots.start) / slots.step);
        if (i < 0 || i >= slots.count) continue;
        out.playerHours[i] = r.playerHours;
        out.peak[i] = r.peak;
        out.servers[i] = r.servers;
    }
    return out;
}
