// Pure row -> column pivot for the network share chart. No DB/env import, so
// it can be unit tested on its own.
import { removeColorsFromMindustry } from '../../../../common/Mindustry.js';
import { type NetworkHistory, type NetworkSeries } from '../../../../common/models/GlobalStatsTypes.js';

export interface RawNetworkHistoryRow {
    timestamp: number | string;
    group_id: number | string | null;
    group_name: string | null;
    players: number | string | null;
}

/** Series name for families that belong to no network. */
export const NO_NETWORK_LABEL = 'No network';

/**
 * Display names, unique within the response: the chart keys series by name, so
 * two networks that strip to the same text get their id appended.
 */
function seriesNames(groups: Map<number | null, string | null>): NetworkSeries[] {
    const base = [...groups].map(([id, raw]) => ({
        id,
        name: id == null
            ? NO_NETWORK_LABEL
            : (removeColorsFromMindustry(raw)?.trim() || `Network ${id}`),
    }));
    const counts = new Map<string, number>();
    for (const s of base) counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
    return base.map((s) => (counts.get(s.name)! > 1 && s.id != null ? { ...s, name: `${s.name} (#${s.id})` } : s));
}

/** Pivots (bucket, group) rows into columns. Rows must arrive ordered by bucket. */
export function pivotNetworkHistory(rows: RawNetworkHistoryRow[]): NetworkHistory {
    const timestamps: number[] = [];
    const tsIndex = new Map<number, number>();
    const groups = new Map<number | null, string | null>();
    const key = (r: RawNetworkHistoryRow) => (r.group_id == null ? null : Number(r.group_id));

    for (const r of rows) {
        const ts = Number(r.timestamp);
        if (!tsIndex.has(ts)) tsIndex.set(ts, timestamps.push(ts) - 1);
        const id = key(r);
        if (!groups.has(id)) groups.set(id, r.group_name);
    }

    const groupIndex = new Map([...groups.keys()].map((id, i) => [id, i]));
    const players = [...groups.keys()].map(() => new Array<number | null>(timestamps.length).fill(null));
    for (const r of rows) {
        if (r.players == null) continue;
        players[groupIndex.get(key(r))!]![tsIndex.get(Number(r.timestamp))!] = Number(r.players);
    }
    return { timestamps, networks: seriesNames(groups), players };
}
