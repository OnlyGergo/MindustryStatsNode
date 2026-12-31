import type uPlot from "uplot";
import { ServerShareEntry } from "../../../common/models/GlobalStatsTypes.js";
import { gridColor, tokenStroke } from "./themeColors.ts";

/** Ranges the API knows by name; "custom" sends explicit start/end dates instead. */
export type PresetRange = "1d" | "7d" | "14d" | "3m" | "12m";
export type DateRangeOption = PresetRange | "custom";
// "share" is the market-share view: a 100% stacked area of each series' slice
// of the total at every instant (see buildShareData in shareChart.ts).
export type ViewMode = "share" | "lines" | "aggregated";

export interface DateRange<T extends DateRangeOption = DateRangeOption> {
    label: string;
    value: T;
}

export const PRESET_RANGE_OPTIONS: DateRange<PresetRange>[] = [
    { label: "1 Day", value: "1d" },
    { label: "7 Days", value: "7d" },
    { label: "14 Days", value: "14d" },
    { label: "3 Months", value: "3m" },
    { label: "12 Months", value: "12m" },
];

export const DATE_RANGE_OPTIONS: DateRange[] = [
    ...PRESET_RANGE_OPTIONS,
    { label: "Custom", value: "custom" },
];

const DAY_SECONDS = 86_400;

/**
 * X-axis tick labels, chosen from the visible span rather than the selected
 * preset, so custom ranges get sensible labels too.
 */
export function formatTimeTicks(u: uPlot, splits: number[]): string[] {
    const span = (u.scales.x.max ?? 0) - (u.scales.x.min ?? 0);
    const opts: Intl.DateTimeFormatOptions =
        span <= 2 * DAY_SECONDS ? { hour: "2-digit", minute: "2-digit" }
        : span <= 8 * DAY_SECONDS ? { weekday: "short", hour: "2-digit" }
        : { month: "short", day: "numeric" };
    return splits.map((ts) => {
        const date = new Date(ts * 1000);
        return "minute" in opts ? date.toLocaleTimeString([], opts) : date.toLocaleDateString([], opts);
    });
}

const compactCount = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

/** Y-axis player counts; compact ("1.2K") on narrow charts where the gutter is tight. */
export const countTicks = (narrow: boolean) => (_u: uPlot, splits: number[]) =>
    splits.map((v) => narrow ? compactCount.format(Math.round(v)) : Math.round(v).toLocaleString());

/**
 * Shared axis styling for every time-series chart; narrow charts get bigger
 * labels and fewer ticks. Colours are functions of the theme (see themeColors.ts).
 */
export function buildTimeAxes(narrow: boolean, yValues: uPlot.Axis["values"]): uPlot.Axis[] {
    const font = `${narrow ? 11 : 10}px Barlow, system-ui, sans-serif`;
    const line = { stroke: (u: uPlot) => gridColor(u.root) };
    const stroke = tokenStroke("dim");
    return [
        { stroke, grid: line, ticks: line, values: formatTimeTicks, size: 30, font, space: narrow ? 70 : 50 },
        { stroke, grid: line, ticks: line, values: yValues, size: narrow ? 44 : 60, font, space: narrow ? 36 : 30 },
    ];
}

/**
 * Build an O(n) lookup map: { timestamp -> { groupName -> players } }
 */
export function buildServerShareIndex(
    data: ServerShareEntry[],
): Map<number, Map<string, number>> {
    const index = new Map<number, Map<string, number>>();
    for (const entry of data) {
        let tsMap = index.get(entry.timestamp);
        if (!tsMap) {
            tsMap = new Map();
            index.set(entry.timestamp, tsMap);
        }
        // A group can have several servers live at the same instant; they are
        // distinct canonical servers, so summing them is the group's total.
        tsMap.set(entry.groupName, (tsMap.get(entry.groupName) ?? 0) + (entry.players ?? 0));
    }
    return index;
}

/**
 * Build standard uPlot-compatible AlignedData arrays.
 *
 * uPlot expects:   data[0] = x values (timestamps in SECONDS)
 *                  data[1..n] = y values per series
 */
export function buildUPlotData(
    timestamps: number[],          // milliseconds
    gamemodes: string[],
    index: Map<number, Map<string, number>>,
    viewMode: ViewMode,
): (number | null)[][] {
    // uPlot x-axis is in seconds
    const xs = timestamps.map((ts) => ts / 1000);

    if (viewMode === "aggregated") {
        const raw = timestamps.map((ts) => {
            const tsMap = index.get(ts);
            if (!tsMap || tsMap.size === 0) return null;
            let sum = 0;
            tsMap.forEach((v) => (sum += v));
            return sum;
        });
        return [xs, raw];
    }

    // ── Standard Multi-Line mode ─────────────────────────────────────────────
    // Raw rows — one array per gamemode
    const rows: (number | null)[][] = gamemodes.map((mode) =>
        timestamps.map((ts) => {
            const v = index.get(ts)?.get(mode);
            // Treat missing as null (not zero) so lines break correctly
            return v != null ? v : null;
        }),
    );

    // This perfectly matches uPlot's required AlignedData format
    return [xs, ...rows];
}
