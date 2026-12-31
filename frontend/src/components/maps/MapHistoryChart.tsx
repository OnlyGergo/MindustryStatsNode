import { useMemo } from "react";
import type uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { MapHistory } from "../../../../common/models/maps.ts";
import { useUPlot } from "../../hooks/useUPlot.ts";
import { buildTimeAxes, countTicks } from "../../util/chartHelpers.ts";
import { cssToken, tokenAlpha, tokenStroke } from "../../util/themeColors.ts";
import { HISTORY_METRICS, type HistoryMetric } from "./historyMetrics.ts";
import { UPlotFrame } from "../UPlotFrame.tsx";

const DAY = 86_400_000;
const oneDecimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

/** One metric of a map's history. Lazy-loaded, since uPlot can't run during SSR. */
const MapHistoryChart = ({ history, metric }: { history: MapHistory; metric: HistoryMetric }) => {
  const data = useMemo<uPlot.AlignedData>(
    () => [history[metric].map((_, i) => (history.start + i * history.step) / 1000), history[metric]],
    [history, metric],
  );
  const label = HISTORY_METRICS.find((m) => m.value === metric)!.label;
  const markers = history[metric].length <= 40;

  const { outerRef, mountRef } = useUPlot({
    shape: `map-history|${markers}`,
    data,
    options: ({ narrow }) => ({
      series: [
        { label: "Time" },
        {
          label: "Value",
          stroke: tokenStroke("acc"),
          fill: tokenAlpha("acc", 0.12),
          width: 2,
          points: { show: markers, size: 5 },
        },
      ],
      axes: buildTimeAxes(narrow, countTicks(narrow)),
      scales: {
        x: { time: true },
        y: { range: (_u, _min, max) => [0, Math.max(max * 1.05, 1)] },
      },
      legend: { show: false },
      cursor: { drag: { x: false, y: false } },
    }),
    tooltip: (u, idx) => {
      const at = new Date((u.data[0] as number[])[idx] * 1000);
      const value = (u.data[1] as number[])[idx] ?? 0;
      return {
        // Day and week slots are UTC days, which a local time would misname.
        title: history.step >= DAY
          ? `${history.step > DAY ? "Week of " : ""}${at.toLocaleDateString(undefined, { timeZone: "UTC" })}`
          : at.toLocaleString(),
        rows: [{ label, value, color: cssToken(u.root, "acc"), display: oneDecimal.format(value) }],
      };
    },
  });

  return (
    <div className="w-full h-full relative">
      <UPlotFrame outerRef={outerRef} mountRef={mountRef} loading={false} />
    </div>
  );
};

export default MapHistoryChart;
