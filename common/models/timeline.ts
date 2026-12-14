/**
 * Key dates in a server's life, derived from when its addresses were in the
 * server list JSONs (serverlist_presence). `kind` is open-ended: milestones
 * (first 10 concurrent players, ...) are meant to join it later.
 */
export const TIMELINE_KINDS = ['added', 'removed', 'readded', 'address_changed'] as const;
export type TimelineKind = typeof TIMELINE_KINDS[number];

export const TIMELINE_KIND_LABELS: Record<TimelineKind, string> = {
    added: 'Added',
    removed: 'Removed',
    readded: 'Re-added',
    address_changed: 'Address updated',
};

export interface TimelineEvent {
    kind: TimelineKind;
    /** Epoch ms. A commit date for git history, the refresh that saw it otherwise. */
    at: number;
    /** Canonical (public) server id; null for an address the tracker never saw. */
    serverId: number | null;
    /** Raw display name, colour codes intact (stripped client-side). */
    name: string | null;
    /** host:port the event is about (the new address for address_changed). */
    address: string;
    /** address_changed only: the address listed before it. */
    fromAddress: string | null;
    /** Server list the address was in. */
    list: string | null;
}
