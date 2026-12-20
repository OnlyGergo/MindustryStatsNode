import React, { lazy, useMemo, useState } from "react";
import { useNetworkHistory } from "../../hooks/api/useNetworkHistory.ts";
import type { PresetRange } from "../../util/chartHelpers.ts";
import { buildShareData } from "../../util/shareChart.ts";
import { ChartSuspense } from "../ChartSuspense.tsx";
import StatStrip from "../ui/StatStrip.tsx";
import { ChartControls } from "./ChartControls.tsx";
import { ChartPair } from "./ChartPair.tsx";
import NetworkPie from "./NetworkPie.tsx";
import { PointInTimeSlider } from "./PointInTimeSlider.tsx";
import { SeriesPicker } from "./SeriesPicker.tsx";
import { sortByValue, useVisibleSet } from "./useVisibleSet.ts";
import { DEFAULT_RANGE } from "./GamemodeStats.tsx";

// Client-only uPlot module, see ChartSuspense.tsx. The pie is plain SVG.
const SeriesHistoryChart = lazy(() => import("./SeriesHistoryChart.tsx"));

type NetworkView = "share" | "pie";

const VIEWS: { value: NetworkView; label: string }[] = [
  { value: "share", label: "Share" },
  { value: "pie", label: "Pie" },
];

const nf = new Intl.NumberFormat("en-US");

/**
 * The "Networks" tab: which networks (server groups) hold the most players,
 * as a share-over-time chart or a pie of one instant. Hidden networks fold into
 * "Other" in both, so shares are always of every tracked player.
 */
const NetworkStats: React.FC = () => {
  const [range, setRange] = useState<PresetRange>(DEFAULT_RANGE);
  const [view, setView] = useState<NetworkView>("share");
  // Index into the timestamps for the pie; null follows the latest point.
  const [pick, setPick] = useState<{ timestamps: number[]; idx: number } | null>(null);

  const { pivot, loading, error } = useNetworkHistory(range);
  const sortedNetworks = useMemo(() => sortByValue(pivot.keys, pivot.peaks), [pivot]);
  const [visible, setVisible] = useVisibleSet(sortedNetworks);

  const share = useMemo(
    () => buildShareData(pivot.timestamps, pivot.keys, pivot.index, visible),
    [pivot, visible],
  );

  // Points the pie can show: instants with any players at all.
  const points = useMemo(
    () => share.totals.flatMap((t, i) => (t == null ? [] : [i])),
    [share],
  );
  const latest = points.length ? points[points.length - 1]! : -1;
  // A pick only holds for the data it was made on, like the legend selection.
  const idx = pick?.timestamps === pivot.timestamps ? pick.idx : latest;
  const pickedTs = idx >= 0 ? pivot.timestamps[idx] : undefined;

  const atPoint = useMemo(() => {
    const values: Record<string, number> = {};
    if (pickedTs == null) return values;
    pivot.index.get(pickedTs)?.forEach((v, k) => (values[k] = v));
    return values;
  }, [pivot, pickedTs]);
  const pointTotal = idx >= 0 ? share.totals[idx] ?? 0 : 0;

  const isPie = view === "pie";
  const realNetworks = pivot.keys.filter((k) => pivot.ids.get(k) != null).length;
  const top = sortedNetworks.find((k) => pivot.ids.get(k) != null);

  return (
    <>
      <ChartControls selectedRange={range} onRangeChange={setRange} views={VIEWS} view={view} onViewChange={setView} />

      <StatStrip
        items={[
          { label: "Period peak high", value: loading ? "…" : nf.format(pivot.peakPlayers) },
          { label: "Networks", value: loading ? "…" : realNetworks, sub: "with players" },
          { label: "Highest network peak", value: loading || !top ? "…" : nf.format(pivot.peaks[top] ?? 0), sub: top },
        ]}
      />

      <ChartPair
        title={isPie ? "Player share by network at a point in time" : "Player share by network"}
        chart={isPie ? (
          <div className="absolute inset-0 flex flex-col gap-3">
            <div className="relative flex-1 min-h-0">
              <NetworkPie share={share} idx={idx} loading={loading} />
            </div>
            <PointInTimeSlider
              timestamps={pivot.timestamps}
              points={points}
              value={idx}
              onChange={(next) => setPick({ timestamps: pivot.timestamps, idx: next })}
            />
            {error && <div className="text-bad text-xs font-semibold text-center">{error}</div>}
          </div>
        ) : (
          <ChartSuspense>
            <SeriesHistoryChart
              pivot={pivot}
              loading={loading}
              error={error}
              viewMode="share"
              visibleModes={visible}
              syncKey="network-chart"
            />
          </ChartSuspense>
        )}
        picker={{
          title: "Networks",
          controls: <span className="text-xs text-dim">{isPie ? "players then" : "peak"}</span>,
          body: (
            <SeriesPicker
              items={sortedNetworks}
              values={isPie ? atPoint : pivot.peaks}
              suffix={isPie && pointTotal > 0
                ? (k) => (atPoint[k] ? `${((atPoint[k] / pointTotal) * 100).toFixed(1)}%` : null)
                : undefined}
              visible={visible}
              onChange={setVisible}
              noun="networks"
            />
          ),
        }}
      />
    </>
  );
};

export default NetworkStats;
