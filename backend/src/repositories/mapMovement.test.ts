import { describe, expect, it } from 'bun:test';
import { mapMovement, type RankedMap } from '../../../common/models/maps.js';

const map = (m: Partial<RankedMap>): RankedMap => ({
    id: 1, name: 'DDNS Sandbox', gameMode: 1, playerHours: 60, prevPlayerHours: 0, peak: 9, servers: 1,
    isNew: false, rank: 7, prevRank: null, ...m,
});

describe('mapMovement', () => {
    it('is NEW (null) only for a map first seen in the window', () => {
        expect(mapMovement(map({ isNew: true }))).toEqual({ rank: 7, prevRank: null });
    });
    it('shows no movement for a known map that was idle in the window before', () => {
        expect(mapMovement(map({}))).toEqual({ rank: 7, prevRank: 7 });
    });
    it('keeps any real previous rank, however low', () => {
        expect(mapMovement(map({ prevRank: 164, prevPlayerHours: 6.6 }))).toEqual({ rank: 7, prevRank: 164 });
    });
});
