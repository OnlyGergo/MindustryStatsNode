import type { TimelineEvent } from '../../../common/models/timeline.js';

/** One serverlist_presence span, its address resolved to a server family if the tracker knows it. */
export interface PresenceSpan {
    host: string;
    port: number;
    /** Raw servers.id the address resolves to; null if the tracker never saw it. */
    serverId: number | null;
    canonicalId: number | null;
    list: string | null;
    groupName: string | null;
    addedAt: number;
    removedAt: number | null;
}

/**
 * Gaps shorter than this are not a removal: a list edit can drop an entry and
 * put it back a commit later, and live spans are only as precise as a refresh.
 * Also how close a newer member's first listing may be to the family's own
 * for it to count as an alias (IP + domain listed together), not a move.
 */
export const GRACE_MS = 24 * 60 * 60 * 1000;

const addressOf = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

/**
 * Builds the timeline events of every family (or unknown address) in `spans`,
 * newest first. `names` maps a canonical id to its display name.
 *
 * - added: the family's first listing.
 * - address_changed: a later member's first listing, from the member listed before it.
 * - removed / readded: gaps (over GRACE_MS) in the union of every member's spans.
 */
export function buildTimeline(spans: PresenceSpan[], names: Map<number, string | null>): TimelineEvent[] {
    const families = new Map<string, PresenceSpan[]>();
    for (const s of spans) {
        const key = s.canonicalId != null ? `c${s.canonicalId}` : `a${addressOf(s)}`;
        let list = families.get(key);
        if (!list) families.set(key, list = []);
        list.push(s);
    }

    const events: TimelineEvent[] = [];
    for (const family of families.values()) events.push(...familyEvents(family, names));
    return events.sort((a, b) => b.at - a.at || a.kind.localeCompare(b.kind));
}

function familyEvents(spans: PresenceSpan[], names: Map<number, string | null>): TimelineEvent[] {
    const canonicalId = spans[0]?.canonicalId ?? null;
    const fallbackName = [...spans].sort((a, b) => b.addedAt - a.addedAt).find((s) => s.groupName)?.groupName ?? null;
    const name = (canonicalId != null ? names.get(canonicalId) : null) || fallbackName;
    const base = { serverId: canonicalId, name };

    // Members: one per address (an address maps to one server row), ordered by first listing.
    const members = new Map<string, { address: string; first: PresenceSpan }>();
    for (const s of spans) {
        const address = addressOf(s);
        const m = members.get(address);
        if (!m || s.addedAt < m.first.addedAt) members.set(address, { address, first: s });
    }
    const ordered = [...members.values()].sort((a, b) => a.first.addedAt - b.first.addedAt || a.address.localeCompare(b.address));

    const events: TimelineEvent[] = [];
    const [head, ...later] = ordered;
    if (!head) return events;
    events.push({ ...base, kind: 'added', at: head.first.addedAt, address: head.address, fromAddress: null, list: head.first.list });

    const changes: number[] = [];
    let previous = head;
    for (const m of later) {
        const from = previous;
        previous = m;
        if (m.first.addedAt - head.first.addedAt <= GRACE_MS) continue;
        changes.push(m.first.addedAt);
        events.push({
            ...base, kind: 'address_changed', at: m.first.addedAt,
            address: m.address, fromAddress: from.address, list: m.first.list,
        });
    }

    // Union of every span, gaps under GRACE_MS bridged.
    const sorted = [...spans].sort((a, b) => a.addedAt - b.addedAt);
    const intervals: { start: PresenceSpan; end: number | null; endSpan: PresenceSpan }[] = [];
    for (const s of sorted) {
        const last = intervals[intervals.length - 1];
        if (last && (last.end == null || s.addedAt - last.end <= GRACE_MS)) {
            if (last.end != null && (s.removedAt == null || s.removedAt > last.end)) {
                last.end = s.removedAt;
                last.endSpan = s;
            }
            continue;
        }
        intervals.push({ start: s, end: s.removedAt, endSpan: s });
    }

    intervals.forEach((iv, i) => {
        // A comeback on a new address is already its address_changed event.
        if (i > 0 && !changes.some((at) => Math.abs(at - iv.start.addedAt) <= GRACE_MS)) {
            events.push({ ...base, kind: 'readded', at: iv.start.addedAt, address: addressOf(iv.start), fromAddress: null, list: iv.start.list });
        }
        if (iv.end != null) {
            events.push({ ...base, kind: 'removed', at: iv.end, address: addressOf(iv.endSpan), fromAddress: null, list: iv.endSpan.list });
        }
    });

    return events;
}
