import { describe, expect, test } from 'bun:test';
import { buildTimeline, GRACE_MS, type PresenceSpan } from './serverTimeline.js';

const DAY = 24 * 60 * 60 * 1000;
const d = (n: number) => Date.UTC(2025, 0, 1) + n * DAY;

function span(over: Partial<PresenceSpan>): PresenceSpan {
    return {
        host: '1.1.1.1', port: 6567, serverId: 1, canonicalId: 1, list: 'v8', groupName: 'Group',
        addedAt: d(0), removedAt: null, ...over,
    };
}

const kinds = (events: { kind: string; at: number }[]) => events.map((e) => [e.kind, e.at]);

describe('buildTimeline', () => {
    test('a single listed server is just added', () => {
        const events = buildTimeline([span({})], new Map([[1, 'Name']]));
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ kind: 'added', at: d(0), serverId: 1, name: 'Name', address: '1.1.1.1:6567' });
    });

    test('the newer member of a merged family is an address change from the older one', () => {
        const events = buildTimeline([
            span({ removedAt: d(10) }),
            span({ host: '2.2.2.2', serverId: 2, addedAt: d(10) }),
        ], new Map());
        expect(kinds(events)).toEqual([['address_changed', d(10)], ['added', d(0)]]);
        expect(events[0]).toMatchObject({ address: '2.2.2.2:6567', fromAddress: '1.1.1.1:6567', name: 'Group' });
    });

    test('an alias listed within a day of the first address is not a change', () => {
        const events = buildTimeline([
            span({}),
            span({ host: 'play.example.com', serverId: 2, addedAt: d(0) + GRACE_MS / 2 }),
        ], new Map());
        expect(kinds(events)).toEqual([['added', d(0)]]);
    });

    test('gaps become removed and re-added; short gaps are bridged', () => {
        const events = buildTimeline([
            span({ removedAt: d(5) }),
            span({ addedAt: d(5) + GRACE_MS / 2, removedAt: d(8) }), // bridged
            span({ addedAt: d(20), removedAt: d(30) }),
        ], new Map());
        expect(kinds(events)).toEqual([['removed', d(30)], ['readded', d(20)], ['removed', d(8)], ['added', d(0)]]);
    });

    test('a comeback on a new address is only the address change', () => {
        const events = buildTimeline([
            span({ removedAt: d(5) }),
            span({ host: '2.2.2.2', serverId: 2, addedAt: d(20) }),
        ], new Map());
        expect(kinds(events)).toEqual([['address_changed', d(20)], ['removed', d(5)], ['added', d(0)]]);
    });

    test('overlapping spans across lists do not read as a removal', () => {
        const events = buildTimeline([
            span({ list: 'v7', removedAt: d(50) }),
            span({ list: 'v8', addedAt: d(40) }),
        ], new Map());
        expect(kinds(events)).toEqual([['added', d(0)]]);
    });

    test('an address the tracker never saw is its own server with the list name', () => {
        const events = buildTimeline([
            span({ host: '9.9.9.9', serverId: null, canonicalId: null, groupName: 'Old', removedAt: d(3) }),
            span({}),
        ], new Map([[1, 'Known']]));
        const unknown = events.filter((e) => e.serverId == null);
        expect(kinds(unknown)).toEqual([['removed', d(3)], ['added', d(0)]]);
        expect(unknown[0]).toMatchObject({ name: 'Old', address: '9.9.9.9:6567' });
    });
});
