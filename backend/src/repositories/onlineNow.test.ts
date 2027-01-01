import { describe, expect, test } from 'bun:test';
import { isOnlineNow } from './onlineNow.js';

describe('isOnlineNow', () => {
    const now = Date.UTC(2027, 0, 1, 12);
    const ago = (minutes: number) => new Date(now - minutes * 60_000);

    test('a late poll does not take a server offline', () => {
        expect(isOnlineNow(true, ago(6), now)).toBe(true);
        expect(isOnlineNow(true, ago(14).toISOString(), now)).toBe(true);
    });
    test('an old online sample does not count', () => {
        expect(isOnlineNow(true, ago(15), now)).toBe(false);
        expect(isOnlineNow(true, ago(35 * 60), now)).toBe(false);
    });
    test('offline or never sampled', () => {
        expect(isOnlineNow(false, ago(1), now)).toBe(false);
        expect(isOnlineNow(null, null, now)).toBe(false);
        expect(isOnlineNow(true, null, now)).toBe(false);
    });
});
