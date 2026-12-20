import React, { useMemo } from "react";
import type uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { SeriesPivot } from "../../hooks/api/seriesPivot.ts";
import { buildTimeAxes, buildUPlotData, countTicks, type ViewMode } from "../../util/chartHelpers.ts";
import { buildShareData, buildShareSeries, SHARE_Y_AXIS_VALUES, shareTooltipRows } from "../../util/shareChart.ts";
import { cssToken, labelColor, tokenStroke } from "../../util/themeColors.ts";
import { useUPlot } from "../../hooks/useUPlot.ts";
import { UPlotFrame } from "../UPlotFrame.tsx";

interface SeriesHistoryChartProps {
    pivot: SeriesPivot;
    loading: boolean;
    error: string | null;
    viewMode: ViewMode;
    visibleModes: Set<string>;
    /** uPlot cursor sync key, one per tab. */
    syncKey: string;
}


// uPlot rendering half of the global stats tabs' main chart (gamemodes, and the
// networks tab's share view) - kept in its own module so it's only fetched
// lazily on the client (see ChartSuspense.tsx).
const SeriesHistoryChart: React.FC<SeriesHistoryChartProps> = ({ pivot, loading, error, viewMode, visibleModes, syncKey }) => {
    const isShare = viewMode === "share";
    const isAgg = viewMode === "aggregated";
    const labels = isAgg ? ["Total players"] : pivot.keys;
    const markers = pivot.timestamps.length <= 80;

    // Lines/aggregated data ignores visibility (toggles are setSeries calls);
    // share folds hidden modes into "Other", so it rebuilds on toggle.
    const plain = useMemo(
        () => isShare ? null : buildUPlotData(pivot.timestamps, pivot.keys, pivot.index, viewMode),
        [pivot, viewMode, isShare],
    );
    const share = useMemo(
        () => isShare ? buildShareData(pivot.timestamps, pivot.keys, pivot.index, visibleModes) : null,
        [pivot, visibleModes, isShare],
    );

    const { outerRef, mountRef } = useUPlot({
        shape: share
            ? `share|${share.labels.join("\u0000")}`
            : `${viewMode}|${markers}|${labels.join("\u0000")}`,
        data: (share ? share.data : plain) as uPlot.AlignedData | null,
        show: isShare || isAgg ? undefined : labels.map((label) => visibleModes.has(label)),
        options: ({ narrow }) => ({
            series: share ? buildShareSeries(share) : [
                { label: "Time" },
                ...labels.map((label): uPlot.Series => ({
                    label,
                    stroke: isAgg ? tokenStroke("acc") : (u) => labelColor(u.root, label),
                    width: 2,
                    show: isAgg || visibleModes.has(label),
                    spanGaps: false,
                    points: { show: markers, size: 5 },
                })),
            ],
            axes: buildTimeAxes(narrow, share ? SHARE_Y_AXIS_VALUES : countTicks(narrow)),
            scales: {
                x: { time: true },
                y: { range: share ? [0, 100] : (_u, _min, max) => [0, max * 1.05] },
            },
            legend: { show: false },
            cursor: {
                drag: { x: false, y: false },
                sync: { key: syncKey },
            },
        }),
        tooltip: (u, idx) => {
            const title = new Date((u.data[0] as number[])[idx] * 1000).toLocaleString();
            if (share) return { title, rows: shareTooltipRows(share, idx, u.root) };
            const rows = labels
                .map((label, si) => ({
                    label,
                    show: isAgg || u.series[si + 1].show,
                    value: (u.data[si + 1] as (number | null)[])[idx],
                    color: isAgg ? cssToken(u.root, "acc") : labelColor(u.root, label),
                }))
                .filter((r): r is typeof r & { value: number } => r.show === true && r.value != null && r.value > 0)
                .map(({ label, value, color }) => ({ label, value, color }))
                .sort((a, b) => b.value - a.value);
            return { title, rows, isAgg };
        },
    });

    return (
        <div className="w-full h-full relative">
            <UPlotFrame outerRef={outerRef} mountRef={mountRef} loading={loading} />

            {error && (
              <div className="absolute inset-0 flex items-center justify-center text-bad text-xs font-semibold z-20">
                {error}
              </div>
            )}
        </div>
    );
};

export default SeriesHistoryChart;
