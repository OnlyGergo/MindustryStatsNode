import React, { lazy, useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { hasMatchLength, hasPreviousWindow, MAP_HEATMAP_DAYS } from "../../../../common/models/maps.ts";
import type { MapDetails, MapHeatmapDays, MapHost } from "../../../../common/models/maps.ts";
import { getVanillaModeName } from "../../../../common/Gamemode.ts";
import { useChartData } from "../../hooks/useChartData.ts";
import { formatRelativeTime } from "../../util/general.ts";
import { browserTimeZone } from "../../util/timeZone.ts";
import { ChartSuspense } from "../ChartSuspense.tsx";
import { CountryChip } from "../CountryChip.tsx";
import { formatHours, formatInt, formatMinutes, formatSignedPct, formatUtcDate, formatUtcDateTime } from "../leaderboard/format.ts";
import { MindustryText } from "../MindustryText.tsx";
import ShareButton from "../ShareButton.tsx";
import PageHead from "../ui/PageHead.tsx";
import Panel from "../ui/Panel.tsx";
import Segmented from "../ui/Segmented.tsx";
import StatStrip, { type StatItem } from "../ui/StatStrip.tsx";
import WeekHeatmap from "../ui/WeekHeatmap.tsx";
import { HISTORY_METRICS, type HistoryMetric } from "./historyMetrics.ts";
import { KEPT_TITLE } from "./kept.ts";
import { changeOf } from "./MapTrend.tsx";
import { WINDOW_LABEL, WINDOW_OPTIONS } from "./windows.ts";

const MapHistoryChart = lazy(() => import("./MapHistoryChart.tsx"));

const parseDetails = (json: unknown) => json as MapDetails;

const plural = (n: number, noun: string): string => `${formatInt(n)} ${noun}${n === 1 ? "" : "s"}`;

const stepNote = (step: number): string => {
  const hours = step / 3_600_000;
  return hours === 1 ? "per hour" : hours < 24 ? `per ${hours} hours` : hours === 24 ? "per day" : "per week";
};

const History: React.FC<{ details: MapDetails }> = ({ details }) => {
  const [metric, setMetric] = useState<HistoryMetric>("playerHours");
  return (
    <Panel
      title="Playtime history"
      size="full"
      controls={<Segmented aria-label="Metric" options={HISTORY_METRICS} value={metric} onChange={setMetric} />}
    >
      <p className="text-xs text-dim mb-1.5">
        {stepNote(details.history.step)}, {WINDOW_LABEL[details.window]}
      </p>
      <div className="relative h-60 split:h-72">
        <ChartSuspense>
          <MapHistoryChart history={details.history} metric={metric} />
        </ChartSuspense>
      </div>
    </Panel>
  );
};

/** SSR renders UTC cells; once the visitor's timezone is known, theirs replace them. */
const WhenPlayed: React.FC<{ details: MapDetails }> = ({ details }) => {
  const [days, setDays] = useState<MapHeatmapDays>(28);
  const [tz, setTz] = useState(details.tz);
  useEffect(() => setTz(browserTimeZone()), []);

  const url = tz === details.tz ? null : `/api/maps/${details.id}?window=${details.window}&tz=${encodeURIComponent(tz)}`;
  const local = useChartData(url, parseDetails, "Failed to load local times");
  // The hook keeps its last answer while loading, which may be another map's.
  const source = url !== null && local.data?.id === details.id && local.data.tz === tz ? local.data : details;
  const cells = source.heatmap[days];

  return (
    <Panel
      title="When it’s played"
      size="md"
      controls={
        <Segmented
          aria-label="Heatmap window"
          options={MAP_HEATMAP_DAYS.map((d) => ({ value: d, label: `${d}d` }))}
          value={days}
          onChange={setDays}
        />
      }
    >
      <p className="text-xs text-dim mb-1.5">Avg players on this map by weekday and hour · {source.tz}</p>
      {cells.length === 0
        ? <p className="text-sm text-dim">Not played in the last {days} days.</p>
        : <WeekHeatmap cells={cells} emptyLabel="nobody on" />}
    </Panel>
  );
};

const Host: React.FC<{ host: MapHost; max: number }> = ({ host, max }) => (
  <li className="py-1.5">
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 min-w-0">
        {host.countryCode && <CountryChip code={host.countryCode} />}
        <Link to="/server/$serverId" params={{ serverId: String(host.id) }} className="font-semibold text-tx truncate hover:underline">
          {host.name ? <MindustryText text={host.name} /> : `Server #${host.id}`}
        </Link>
      </span>
      <span className="shrink-0 text-xs text-dim whitespace-nowrap">
        {formatHours(host.playerHours)} · <b className="text-tx">{host.share < 0.01 ? "<1" : Math.round(host.share * 100)}%</b>
      </span>
    </div>
    <div className="track mt-1">
      <i className="track-fill" style={{ width: `${(host.share / max) * 100}%` }} />
    </div>
  </li>
);

const Hosts: React.FC<{ details: MapDetails }> = ({ details: { hosts, hostCount, window } }) => (
  <Panel title="Servers hosting it" size="md" controls={<span className="text-xs text-dim">share of playtime, {WINDOW_LABEL[window]}</span>}>
    {hosts.length === 0 ? (
      <p className="text-sm text-dim">Nobody played it in this window.</p>
    ) : (
      <>
        <ul>{hosts.map((h) => <Host key={h.id} host={h} max={hosts[0]!.share || 1} />)}</ul>
        {hostCount > hosts.length && <p className="text-xs text-dim mt-1">+ {formatInt(hostCount - hosts.length)} more</p>}
      </>
    )}
  </Panel>
);

/** One map's page: /maps/<id>. */
const MapDetail: React.FC<{ details: MapDetails }> = ({ details }) => {
  const navigate = useNavigate();
  const { stats: s } = details;
  const change = changeOf(s.playerHours, s.prevPlayerHours);

  const stats: StatItem[] = [
    {
      label: "Player-hours",
      value: formatInt(s.playerHours),
      sub: change?.text,
      tone: change?.tone,
      title: hasPreviousWindow(details.window) ? `${formatHours(s.prevPlayerHours ?? 0)} in the period before` : undefined,
    },
    {
      label: "Peak players",
      value: s.peak === null ? "–" : formatInt(s.peak),
      sub: s.peakAt === null ? undefined : formatUtcDateTime(s.peakAt),
      title: "Most at once on one server, and the hour it happened",
    },
    {
      label: "Avg players",
      value: s.avgPlayers === null ? "–" : s.avgPlayers.toFixed(1),
      title: "While at least 2 players were on",
    },
    { label: "Times played", value: formatInt(s.sessions), title: "Matches with at least 2 players, including any still running" },
    ...(hasMatchLength(details.gameMode)
      ? [{ label: "Median match", value: s.medianMinutes === null ? "–" : formatMinutes(s.medianMinutes) }]
      : []),
    ...(s.waves
      ? [
          {
            label: "Median wave",
            value: s.waves.median === null ? "–" : formatInt(s.waves.median),
            sub: s.waves.median === null ? "not enough data yet" : `over ${plural(s.waves.runs, "run")}`,
            title: "Highest wave of each finished run with at least 2 players",
          },
          {
            label: "Best wave",
            value: s.waves.best === null ? "–" : formatInt(s.waves.best),
            title: "Including runs still going",
          },
        ]
      : []),
    {
      label: "Players at map change",
      value: s.kept.change === null ? "–" : formatSignedPct(s.kept.change),
      sub: s.kept.change === null ? "not enough data yet" : `over ${plural(s.kept.changes, "change")}`,
      title: KEPT_TITLE,
    },
    { label: "Rank", value: s.rank === null ? "–" : `#${formatInt(s.rank)}`, sub: `of ${formatInt(s.rankedMaps)}`, title: "By player-hours, all modes" },
  ];

  return (
    <div className="page-scroll">
      <div className="page">
        <div>
          <nav aria-label="Breadcrumb" className="text-xs text-dim mb-1">
            <Link to="/maps" className="hover:text-acc hover:underline">Maps</Link> ›{" "}
            <Link to="/maps" search={(prev) => ({ ...prev, mode: details.gameMode })} className="hover:text-acc hover:underline">
              {getVanillaModeName(details.gameMode)}
            </Link>
          </nav>
          <PageHead
            title={<MindustryText text={details.name} />}
            sub={
              <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <span>First seen {formatUtcDate(details.firstSeen)}</span>
                {details.lastPlayed && <span>· last played {details.lastPlayed}</span>}
                <span>· hosted on {plural(details.serversAllTime, "server")}</span>
                <span>· updated <span suppressHydrationWarning>{formatRelativeTime(details.computedAt)}</span></span>
                <span className="tag">{getVanillaModeName(details.gameMode)}</span>
                {details.liveSince !== null && <span className="pill-good">On since {formatUtcDate(details.liveSince)}</span>}
              </span>
            }
            right={
              <>
                <Segmented
                  aria-label="Time window"
                  options={WINDOW_OPTIONS}
                  value={details.window}
                  onChange={(window) => void navigate({ to: ".", search: (prev) => ({ ...prev, window }), replace: true })}
                />
                <ShareButton mapId={details.id} className="btn" />
              </>
            }
          />
        </div>

        <StatStrip items={stats} />

        <div className="panel-row">
          <History details={details} />
          <WhenPlayed details={details} />
          <Hosts details={details} />
        </div>
      </div>
    </div>
  );
};

export default MapDetail;
