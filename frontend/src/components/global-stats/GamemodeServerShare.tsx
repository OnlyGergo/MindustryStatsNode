import React, { lazy, useMemo } from "react";
import { GamemodeInfo } from "../../../../common/models/GlobalStatsTypes.ts";
import { useServerShare } from "../../hooks/api/useServerShare.ts";
import type { PresetRange } from "../../util/chartHelpers.ts";
import { ChartSuspense } from "../ChartSuspense.tsx";
import { ChartPair } from "./ChartPair.tsx";
import { SeriesPicker } from "./SeriesPicker.tsx";
import { sortByValue, useVisibleSet } from "./useVisibleSet.ts";

// Client-only uPlot module, see ChartSuspense.tsx.
const ServerShareChart = lazy(() => import("./ServerShareChart.tsx"));

interface GamemodeServerShareProps {
  gamemode: GamemodeInfo;
  range: PresetRange;
}

/** Drill-down under the gamemode chart: which server groups one mode's players are on. */
export const GamemodeServerShare: React.FC<GamemodeServerShareProps> = ({ gamemode, range }) => {
  const { data, loading, error } = useServerShare(gamemode.registryId, range);

  const peaks = useMemo(() => {
    const out: Record<string, number> = {};
    for (const d of data) {
      if (d.groupName === null || d.players === null) continue;
      if (!out[d.groupName] || d.players > out[d.groupName]) out[d.groupName] = d.players;
    }
    return out;
  }, [data]);

  const groups = useMemo(() => sortByValue([...new Set(data.map((d) => d.groupName))], peaks), [data, peaks]);
  const [visible, setVisible] = useVisibleSet(groups);

  return (
    <ChartPair
      title={
        <span className="flex flex-wrap items-center gap-2 min-w-0">
          Group share for <span className="tag text-acc border-acc">{gamemode.cleanModeName}</span>
        </span>
      }
      chart={
        <ChartSuspense>
          <ServerShareChart data={data} loading={loading} error={error} visibleGroups={visible} />
        </ChartSuspense>
      }
      picker={{
        title: "Server groups",
        body: <SeriesPicker items={groups} values={peaks} visible={visible} onChange={setVisible} noun="server groups" />,
      }}
    />
  );
};

export default GamemodeServerShare;
