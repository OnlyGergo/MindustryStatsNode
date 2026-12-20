import type uPlot from "uplot";
import { cssToken, labelColor, mix, modeHue, seriesFill } from "./themeColors.ts";

/**
 * Share (100% stacked) and stacked-count chart maths, plus the uPlot series and
 * tooltip rows for them. Used by the global gamemode/network charts and the
 * network page's server breakdown.
 */

export const SHARE_OTHER_LABEL = "Other";

export const isOtherLabel = (label: string) => label === SHARE_OTHER_LABEL;

export interface ShareData {
    /** Stack order, bottom first. Hidden keys are folded into SHARE_OTHER_LABEL. */
    labels: string[];
    /**
     * uPlot AlignedData. data[1..n] are CUMULATIVE percentages, stored top of
     * stack first so each opaque area filled down to 0 is painted before the
     * ones beneath it and never covers them.
     */
    data: (number | null)[][];
    /** Per label (same order as `labels`): raw players at each timestamp. */
    players: (number | null)[][];
    /** Per timestamp: total players across every key, hidden ones included. */
    totals: (number | null)[];
}

/**
 * Build a market-share (100% stacked area) view of an index.
 *
 * Shares are always of the whole total, so hiding a series in the legend moves
 * it into "Other" rather than inflating everyone else's share.  A timestamp with
 * no players at all is a gap (null), not an even split of nothing; within a
 * timestamp that has players, a key with no value is simply 0%.
 *
 * Bottom-to-top order is by total players over the period, so the biggest
 * slice sits on the flat baseline where its size is easiest to read.
 */
export function buildShareData(
    timestamps: number[],          // milliseconds
    keys: string[],
    index: Map<number, Map<string, number>>,
    visible: Set<string>,
): ShareData {
    const xs = timestamps.map((ts) => ts / 1000);

    const volume = new Map<string, number>();
    for (const tsMap of index.values()) {
        tsMap.forEach((v, k) => volume.set(k, (volume.get(k) ?? 0) + v));
    }

    const shown = keys
        .filter((k) => visible.has(k))
        .sort((a, b) => (volume.get(b) ?? 0) - (volume.get(a) ?? 0));
    const hidden = keys.filter((k) => !visible.has(k));

    const totals = timestamps.map((ts) => {
        const tsMap = index.get(ts);
        if (!tsMap) return null;
        let sum = 0;
        tsMap.forEach((v) => (sum += v));
        return sum > 0 ? sum : null;
    });

    const players: (number | null)[][] = shown.map((k) =>
        timestamps.map((ts, i) => (totals[i] == null ? null : (index.get(ts)?.get(k) ?? 0))),
    );
    const labels = [...shown];

    const other = timestamps.map((ts, i) => {
        if (totals[i] == null) return null;
        const tsMap = index.get(ts)!;
        let sum = 0;
        for (const k of hidden) sum += tsMap.get(k) ?? 0;
        return sum;
    });
    if (other.some((v) => v != null && v > 0)) {
        labels.push(SHARE_OTHER_LABEL);
        players.push(other);
    }

    const cumulative: (number | null)[][] = [];
    const running = timestamps.map(() => 0);
    for (const row of players) {
        cumulative.push(row.map((v, i) => {
            const total = totals[i];
            if (total == null || v == null) return null;
            running[i] += v;
            return (running[i] / total) * 100;
        }));
    }

    return { labels, data: [xs, ...cumulative.reverse()], players, totals };
}

/**
 * Absolute-value stacked view: same ShareData shape as buildShareData (so
 * buildShareSeries and the tooltip helpers work unchanged) but `data` holds
 * cumulative player counts instead of percentages.  `players` rows are given
 * bottom of stack first; the stack height at each timestamp is their sum, and a
 * timestamp where `totals` is null (every row null) stays a gap.
 */
export function buildStackedData(
    timestamps: number[],          // milliseconds
    labels: string[],
    players: (number | null)[][],
): ShareData {
    const xs = timestamps.map((ts) => ts / 1000);
    const totals = timestamps.map((_, i) => {
        if (players.every((row) => row[i] == null)) return null;
        let sum = 0;
        for (const row of players) sum += row[i] ?? 0;
        return sum;
    });

    const running = timestamps.map(() => 0);
    const cumulative = players.map((row) =>
        row.map((v, i) => {
            if (totals[i] == null) return null;
            running[i] += v ?? 0;
            return running[i];
        }),
    );

    return { labels, data: [xs, ...cumulative.reverse()], players, totals };
}

/** uPlot series for a ShareData, matching its top-of-stack-first data order. */
export function buildShareSeries(share: ShareData): uPlot.Series[] {
    return [
        { label: "Time" },
        ...[...share.labels].reverse().map((label): uPlot.Series => ({
            label,
            stroke: (u) => labelColor(u.root, label, isOtherLabel(label)),
            fill: (u) => isOtherLabel(label)
                ? mix(cssToken(u.root, "dim"), cssToken(u.root, "bg"), 0.45)
                : seriesFill(u.root, modeHue(label)),
            width: 1,
            spanGaps: false,
            points: { show: false },
        })),
    ];
}

/** Tooltip rows for one instant of a ShareData: "12.3% (45)", biggest first. */
export function shareTooltipRows(share: ShareData, idx: number, el: Element) {
    const total = share.totals[idx];
    if (total == null) return [];
    return share.labels
        .map((label, i) => ({ label, value: share.players[i][idx] ?? 0 }))
        .filter((r) => r.value > 0)
        .sort((a, b) => b.value - a.value)
        .map((r) => ({
            ...r,
            color: labelColor(el, r.label, isOtherLabel(r.label)),
            display: `${((r.value / total) * 100).toFixed(1)}% (${r.value.toLocaleString()})`,
        }));
}

export const SHARE_Y_AXIS_VALUES = (_u: uPlot, splits: number[]) => splits.map((v) => `${Math.round(v)}%`);
