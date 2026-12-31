/**
 * Columnar chart history (`players[k][t]` is keys[k] at timestamps[t]) turned
 * into the lookup shape the global charts draw from. Runs once per response in
 * useChartData's parse, not once per render.
 */
export interface SeriesPivot {
    /** Milliseconds, ascending. */
    timestamps: number[];
    /** Series order: alphabetical, so a series keeps its slot across ranges. */
    keys: string[];
    /** timestamp -> key -> players (a gap counts as 0). */
    index: Map<number, Map<string, number>>;
    /** Each series' highest point in the window. */
    peaks: Record<string, number>;
    /** Busiest instant's total across every series. */
    peakPlayers: number;
}

export const EMPTY_PIVOT: SeriesPivot = { timestamps: [], keys: [], index: new Map(), peaks: {}, peakPlayers: 0 };

export function buildSeriesPivot(timestamps: number[], keys: string[], players: (number | null)[][]): SeriesPivot {
    const index = new Map<number, Map<string, number>>(timestamps.map((ts) => [ts, new Map()]));
    const peaks: Record<string, number> = {};
    const totals = new Array<number>(timestamps.length).fill(0);

    keys.forEach((key, k) => {
        const row = players[k]!;
        let peak = 0;
        timestamps.forEach((ts, t) => {
            const v = row[t] ?? 0;
            index.get(ts)!.set(key, v);
            totals[t] += v;
            if (v > peak) peak = v;
        });
        peaks[key] = peak;
    });

    return {
        timestamps,
        keys: [...keys].sort(),
        index,
        peaks,
        peakPlayers: totals.reduce((max, v) => (v > max ? v : max), 0),
    };
}
