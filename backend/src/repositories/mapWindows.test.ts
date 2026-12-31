import { describe, expect, it } from 'bun:test';
import { fillHistory, historySlots, isNewIn, windowStart } from './mapWindows.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.parse('2026-12-31T20:14:05Z');
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());

describe('windowStart', () => {
    it('counts back from the hour the report was built in', () => {
        expect(iso(windowStart('24h', now))).toBe('2026-12-30T20:00:00.000Z');
        expect(iso(windowStart('7d', now))).toBe('2026-12-24T20:00:00.000Z');
        expect(iso(windowStart('12m', now))).toBe('2025-12-31T00:00:00.000Z');
        expect(windowStart('all', now)).toBeNull();
    });
});

describe('isNewIn', () => {
    it('needs a first sighting in the window and an empty previous one', () => {
        expect(isNewIn('7d', now, now - 2 * DAY, 0)).toBe(true);
        expect(isNewIn('7d', now, now - 9 * DAY, 0)).toBe(false);
        expect(isNewIn('7d', now, now - 2 * DAY, 4)).toBe(false);
        expect(isNewIn('12m', now, now - 2 * DAY, null)).toBe(false);
    });
});

describe('historySlots', () => {
    it('covers the window up to now', () => {
        expect(historySlots('24h', now, 0)).toEqual({ start: Date.parse('2026-12-30T20:00:00Z'), step: HOUR, count: 25 });
        expect(historySlots('30d', now, 0).step).toBe(6 * HOUR);
        expect(historySlots('12m', now, 0)).toEqual({ start: Date.parse('2025-12-31T00:00:00Z'), step: DAY, count: 366 });
    });

    it('starts at the first sighting, and uses weeks for a long history', () => {
        expect(iso(historySlots('12m', now, Date.parse('2026-12-29T15:00:00Z')).start)).toBe('2026-12-29T00:00:00.000Z');
        const all = historySlots('all', now, Date.parse('2025-03-22T18:00:00Z'));
        expect(all.step).toBe(7 * DAY);
        expect(new Date(all.start).getUTCDay()).toBe(1);
        expect(all.start + (all.count - 1) * all.step).toBeLessThanOrEqual(now);
    });
});

describe('fillHistory', () => {
    it('puts rows in their slot, zeros elsewhere, and drops strays', () => {
        const h = fillHistory({ start: 0, step: HOUR, count: 3 }, [
            { t: HOUR, playerHours: 2.5, peak: 4, servers: 1 },
            { t: 9 * HOUR, playerHours: 9, peak: 9, servers: 9 },
        ]);
        expect(h.playerHours).toEqual([0, 2.5, 0]);
        expect(h.peak).toEqual([0, 4, 0]);
        expect(h.servers).toEqual([0, 1, 0]);
    });
});
