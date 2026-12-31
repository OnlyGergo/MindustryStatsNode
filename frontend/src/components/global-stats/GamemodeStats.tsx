import React, { useState, useMemo, lazy } from "react";
import type { PresetRange, ViewMode } from "../../util/chartHelpers.ts";
import { useGamemodeHistory } from "../../hooks/api/useGamemodeHistory.ts";
import { ChartSuspense } from "../ChartSuspense.tsx";
import { GamemodeInfo } from "../../../../common/models/GlobalStatsTypes.ts";
import type { InitialChartData } from "../../hooks/useChartData.ts";
import StatStrip from "../ui/StatStrip.tsx";
import { ChartControls } from "./ChartControls.tsx";
import { ChartPair } from "./ChartPair.tsx";
import { GamemodeSelect } from "./GamemodeSelect.tsx";
import { GamemodeServerShare } from "./GamemodeServerShare.tsx";
import { SeriesPicker } from "./SeriesPicker.tsx";
import { sortByValue, useVisibleSet } from "./useVisibleSet.ts";

// uPlot touches the DOM at render time and isn't SSR-safe without extra
// native deps, so the chart lives in its own module, loaded lazily and only
// on the client (see ChartSuspense.tsx for the pattern).
const SeriesHistoryChart = lazy(() => import("./SeriesHistoryChart.tsx"));

export const DEFAULT_RANGE: PresetRange = "1d";

const VIEWS: { value: ViewMode; label: string }[] = [
  { value: "share", label: "Share" },
  { value: "lines", label: "Lines" },
  { value: "aggregated", label: "Aggregated" },
];

const TITLES: Record<ViewMode, string> = {
  share: "Player share by gamemode",
  lines: "Playercounts by gamemode",
  aggregated: "Aggregated global playercounts",
};

// Fixed locale: the tiles are server-rendered, and the browser's must not differ.
const nf = new Intl.NumberFormat("en-US");

interface GamemodeStatsProps {
  gamemodeList: GamemodeInfo[];
  /** The default range's history, fetched by the route loader during SSR. */
  initialHistory?: InitialChartData | null;
}

/** The "Gamemodes" tab: players by gamemode, with a per-mode server group drill-down. */
const GamemodeStats: React.FC<GamemodeStatsProps> = ({ gamemodeList, initialHistory }) => {
  const [range, setRange] = useState<PresetRange>(DEFAULT_RANGE);
  const [viewMode, setViewMode] = useState<ViewMode>("lines");
  const [selectedGamemode, setSelectedGamemode] = useState<GamemodeInfo | null>(null);

  const { pivot, loading, error } = useGamemodeHistory(range, initialHistory);
  const sortedGamemodes = useMemo(() => sortByValue(pivot.keys, pivot.peaks), [pivot]);
  const [visibleModes, setVisibleModes] = useVisibleSet(sortedGamemodes);

  return (
    <>
      <ChartControls selectedRange={range} onRangeChange={setRange} views={VIEWS} view={viewMode} onViewChange={setViewMode}>
        <GamemodeSelect value={selectedGamemode} onChange={setSelectedGamemode} gamemodes={gamemodeList} />
      </ChartControls>

      <StatStrip
        items={[
          { label: "Period peak high", value: loading ? "…" : nf.format(pivot.peakPlayers) },
          { label: "Tracked gamemodes", value: gamemodeList?.length ?? 0, sub: "modes" },
        ]}
      />

      <ChartPair
        title={TITLES[viewMode]}
        chart={
          <ChartSuspense>
            <SeriesHistoryChart
              pivot={pivot}
              loading={loading}
              error={error}
              viewMode={viewMode}
              visibleModes={visibleModes}
              syncKey="gamemode-chart"
            />
          </ChartSuspense>
        }
        picker={viewMode === "aggregated" ? null : {
          title: "Gamemodes",
          controls: <span className="text-xs text-dim">peak</span>,
          body: (
            <SeriesPicker
              items={sortedGamemodes}
              values={pivot.peaks}
              visible={visibleModes}
              onChange={setVisibleModes}
              noun="gamemodes"
            />
          ),
        }}
      />

      {selectedGamemode && <GamemodeServerShare gamemode={selectedGamemode} range={range} />}
    </>
  );
};

export default GamemodeStats;
