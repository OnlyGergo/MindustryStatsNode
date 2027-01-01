import React from "react";
import { useNavigate } from "@tanstack/react-router";
import { hasMatchLength, hasPreviousWindow, mapMovement, MIN_FIRST_WEEK_HOURS, MIN_TREND_HOURS, MIN_WAVE_RUNS, STUCK_SHARE } from "../../../../common/models/maps.ts";
import type { MapListItem, MapOverview, MapsThatStuck, MapWaveRow, RankedMap, StuckMap } from "../../../../common/models/maps.ts";
import { getVanillaModeName } from "../../../../common/Gamemode.ts";
import type { MapsSearch } from "../../routes/-mapsSearch.ts";
import { formatRelativeTime } from "../../util/general.ts";
import { formatHours, formatInt, formatMinutes, formatSigned } from "../leaderboard/format.ts";
import { RankTable, type Column } from "../leaderboard/RankTable.tsx";
import PageHead from "../ui/PageHead.tsx";
import Panel from "../ui/Panel.tsx";
import Segmented from "../ui/Segmented.tsx";
import StatStrip, { type StatItem } from "../ui/StatStrip.tsx";
import { MapLink } from "./MapLink.tsx";
import { changeOf, MapTrend } from "./MapTrend.tsx";
import { MatchLengths } from "./MatchLengths.tsx";
import { ModeSelect } from "./ModeSelect.tsx";
import { WINDOW_LABEL, WINDOW_OPTIONS } from "./windows.ts";

const MapName: React.FC<{ map: Pick<MapListItem, "id" | "name" | "gameMode"> }> = ({ map }) => (
  <div className="min-w-[8rem]">
    <MapLink id={map.id} name={map.name} className="block truncate max-w-[18rem]" />
    <span className="block text-[11px] text-dim">{getVanillaModeName(map.gameMode)}</span>
  </div>
);

const topColumns = (max: number): Column<RankedMap>[] => [
  { header: "Map", cell: (m) => <MapName map={m} /> },
  {
    header: "Player-hours",
    align: "right",
    cell: (m) => (
      <div className="min-w-[5.5rem]">
        {formatHours(m.playerHours)}
        <div className="track mt-1">
          <i className="track-fill" style={{ width: `${(m.playerHours / max) * 100}%` }} />
        </div>
      </div>
    ),
  },
  { header: "Peak", align: "right", minor: true, cell: (m) => (m.peak === null ? "–" : formatInt(m.peak)) },
  { header: "Servers", align: "right", minor: true, cell: (m) => formatInt(m.servers) },
];

const waveColumns: Column<MapWaveRow>[] = [
  { header: "Map", cell: (m) => <MapLink id={m.id} name={m.name} className="block truncate min-w-[8rem] max-w-[18rem]" /> },
  { header: "Best wave", align: "right", cell: (m) => formatInt(m.waves.best ?? 0) },
  { header: "Median", align: "right", cell: (m) => (m.waves.median === null ? "–" : formatInt(m.waves.median)) },
  { header: "Runs", align: "right", minor: true, cell: (m) => formatInt(m.waves.runs) },
];

const Movers: React.FC<{ maps: MapListItem[] }> = ({ maps }) =>
  maps.length === 0 ? (
    <p className="text-sm text-dim">Nothing this time</p>
  ) : (
    <ul className="divide-y divide-bd">
      {maps.map((m) => {
        const delta = m.playerHours - (m.prevPlayerHours ?? 0);
        return (
          <li key={m.id} className="flex items-center justify-between gap-3 py-1.5">
            <div className="min-w-0">
              <MapLink id={m.id} name={m.name} className="block truncate" />
              <span className="block text-[11px] text-dim">
                {getVanillaModeName(m.gameMode)} · {formatHours(m.playerHours)}
              </span>
            </div>
            <div className="shrink-0 text-right">
              <div className={`font-semibold ${delta > 0 ? "text-good" : "text-bad"}`}>{formatSigned(delta)} h</div>
              <MapTrend map={m} className="text-[11px]" />
            </div>
          </li>
        );
      })}
    </ul>
  );

const stuckColumns: Column<StuckMap>[] = [
  { header: "Map", cell: (m) => <MapName map={m} /> },
  { header: "Week 1", align: "right", minor: true, cell: (m) => formatHours(m.weekOneHours) },
  { header: "Week 4", align: "right", cell: (m) => formatHours(m.weekFourHours) },
  { header: "Kept", align: "right", cell: (m) => `${formatInt((m.weekFourHours / m.weekOneHours) * 100)}%` },
];

const StuckMaps: React.FC<{ stuck: MapsThatStuck }> = ({ stuck: { judged, stuck, top } }) => (
  <Panel title="Maps that stuck" size="md" controls={<span className="text-xs text-dim">all time</span>}>
    {judged === 0 ? (
      <p className="text-sm text-dim">Not enough data yet</p>
    ) : (
      <>
        <p className="text-sm mb-2">
          <b className="font-head text-lg text-acc">{formatInt((stuck / judged) * 100)}%</b>{" "}
          <span className="text-dim">of new maps stuck ({formatInt(stuck)} of {formatInt(judged)})</span>
        </p>
        {top.length > 0 && <RankTable rows={top} rowKey={(m) => m.id} columns={stuckColumns} />}
      </>
    )}
    <p className="text-xs text-dim mt-2">
      Stuck: days 24–30 after first seen had at least {STUCK_SHARE * 100}% of the player-hours of days 1–7. Maps need{" "}
      {MIN_FIRST_WEEK_HOURS} player-hours in their first week and 30 days since. Names match exactly, so an update from
      v1.3 to v1.4 counts as a new map.
    </p>
  </Panel>
);

/** The /maps index: totals, most played, rising and fading, match length. */
const MapsOverview: React.FC<{ overview: MapOverview }> = ({ overview: o }) => {
  const navigate = useNavigate();
  const patch = (p: Partial<MapsSearch>) => {
    void navigate({ to: "/maps", search: (prev) => ({ ...prev, ...p }), replace: true });
  };
  const trends = hasPreviousWindow(o.window);
  const change = changeOf(o.playerHours, o.prevPlayerHours);

  const stats: StatItem[] = [
    { label: "Distinct maps", value: formatInt(o.reportedMaps), sub: "all time" },
    { label: "Maps played", value: formatInt(o.mapsPlayed) },
    {
      label: "Player-hours",
      value: formatInt(o.playerHours),
      sub: change?.text,
      tone: change?.tone,
      title: change ? "Compared with the period before" : undefined,
    },
    ...(o.window === "all" ? [] : [{ label: "New maps", value: formatInt(o.newMaps), title: "First seen in this window" }]),
    ...(hasMatchLength(o.gameMode)
      ? [{ label: "Median match", value: o.medianMinutes === null ? "–" : formatMinutes(o.medianMinutes) }]
      : []),
    {
      label: "On fresh maps",
      value: o.shareFresh === null ? "–" : `${Math.round(o.shareFresh * 100)}%`,
      title: "Share of player-hours on maps first seen in the last 30 days",
    },
  ];

  return (
    <div className="page-scroll">
      <div className="page">
        <PageHead
          title="Maps"
          sub={
            <>
              What gets played, {WINDOW_LABEL[o.window]} · updated{" "}
              <span suppressHydrationWarning>{formatRelativeTime(o.computedAt)}</span>
            </>
          }
          right={
            <>
              <Segmented aria-label="Time window" options={WINDOW_OPTIONS} value={o.window} onChange={(window) => patch({ window })} />
              <ModeSelect value={o.gameMode ?? -1} modes={o.gameModes} onChange={(mode) => patch({ mode })} />
            </>
          }
        />

        <StatStrip items={stats} />

        <div className="panel-row">
          <Panel title="Most played maps" size="full" controls={trends && <span className="text-xs text-dim">movement against the period before</span>}>
            {o.top.length === 0 ? (
              <p className="text-sm text-dim">Nothing was played in this window.</p>
            ) : (
              <RankTable
                rows={o.top}
                rowKey={(m) => m.id}
                columns={topColumns(o.top[0]!.playerHours)}
                rank={(m) => m.rank}
                movement={trends ? mapMovement : undefined}
              />
            )}
          </Panel>
        </div>

        <div className="panel-row">
          {trends && (
            <>
              <Panel title="Rising" size="sm"><Movers maps={o.rising} /></Panel>
              <Panel title="Fading" size="sm"><Movers maps={o.fading} /></Panel>
            </>
          )}
          {hasMatchLength(o.gameMode) && (
            <Panel title="How long a match lasts" size="md">
              <MatchLengths hist={o.lengthHist} medianMinutes={o.medianMinutes} allModes={o.gameMode === null} />
            </Panel>
          )}
        </div>

        <div className="panel-row">
          {o.waves.length > 0 && (
            <Panel title="Highest waves" size="md" controls={<span className="text-xs text-dim">Survival, {WINDOW_LABEL[o.window]}</span>}>
              <RankTable rows={o.waves} rowKey={(m) => m.id} columns={waveColumns} rank={(_, i) => i + 1} />
              <p className="text-xs text-dim mt-2">
                Best wave includes runs still going; the median needs {MIN_WAVE_RUNS} finished ones
              </p>
            </Panel>
          )}
          <StuckMaps stuck={o.stuck} />
        </div>

        <p className="text-[11px] text-dim">
          A map is one exact name and game mode. {trends && `Rising and fading leave out maps under ${MIN_TREND_HOURS} player-hours in both periods. `}
          Hubs are not counted.
        </p>
      </div>
    </div>
  );
};

export default MapsOverview;
