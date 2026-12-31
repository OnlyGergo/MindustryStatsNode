// ─────────────────────────────────────────────────────────────────────────────
// chartWindow.ts
// The setup every global chart query repeats: pick the aggregate that can serve
// the bucket width, work out the window bounds, and the filters every global
// chart shares (window, aggregate exclusion, raw-path player sanity filter).
// Each query file only adds its own conditions and SQL on top.
// ─────────────────────────────────────────────────────────────────────────────

import {
    PLAYER_FILTER_REPLACEMENTS,
    fineBucketExpr,
    pickAggregateSource,
    playerFilterSql,
    rangeBounds,
    type AggregateSource,
} from '../aggregateTiers.js';
import { aggregateExcludeSql } from '../canonicalIdentity.js';

/** Time window of a chart request, as resolveRange() hands it over. */
export interface ChartRange {
    hoursBack: number;
    bucketMinutes: number;
    startDate?: number;
    endDate?: number;
}

export interface ChartWindow {
    source: AggregateSource;
    /** Time column of the chosen relation. */
    time: string;
    /** Player column of the chosen relation. */
    players: string;
    /** The "instant" expression for alias `src` (see fineBucketExpr). */
    fine: string;
    rangeStart: string;
    rangeEnd: string;
    /**
     * Window, aggregate exclusion and player filter on alias `src`. Exclusion is
     * part of every global chart, so a hub never shows up in one and not another.
     */
    conditions: string[];
    replacements: Record<string, unknown>;
}

export function chartWindow({ hoursBack, bucketMinutes, startDate, endDate }: ChartRange): ChartWindow {
    const source = pickAggregateSource(Math.max(1, bucketMinutes));
    const time = source.timeColumn;
    const { rangeStart, rangeEnd } = rangeBounds(startDate, endDate);

    const timeParams =
        startDate != null && endDate != null
            ? { startDate, endDate }
            : { hoursBack };

    const conditions = [
        `src.${time} >= ${rangeStart}`,
        `src.${time} < ${rangeEnd}`,
        aggregateExcludeSql('src'),
        playerFilterSql(source, 'src'),
    ].filter((c): c is string => c != null);

    return {
        source,
        time,
        players: source.playersColumn,
        fine: fineBucketExpr(source, 'src'),
        rangeStart,
        rangeEnd,
        conditions,
        replacements: {
            ...timeParams,
            ...PLAYER_FILTER_REPLACEMENTS,
            bucketSeconds: source.bucketMinutes * 60,
        },
    };
}

/** WHERE body for a condition list, indented to sit inside the CTEs. */
export const whereSql = (conditions: string[]) => conditions.join('\n              AND ');
