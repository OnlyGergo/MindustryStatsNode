import React, { useState } from "react";
import type { ServerMapRow, ServerMaps, ServerRotation } from "../../../../common/models/maps.ts";
import { useChartData } from "../../hooks/useChartData.ts";
import { formatHours, formatInt, formatMinutes, formatSignedPct } from "../leaderboard/format.ts";
import { KEPT_TITLE } from "../maps/kept.ts";
import { MapLink } from "../maps/MapLink.tsx";
import { MindustryText } from "../MindustryText.tsx";
import { Segmented } from "../ui/Segmented.tsx";
import Panel from "../ui/Panel.tsx";

const parseServerMaps = (json: unknown) => json as ServerMaps;

const DAY = 24 * 60;

/** "3 h 20 min", or whole days once it takes two or more. */
const formatWait = (minutes: number): string =>
  minutes >= 2 * DAY ? `${formatInt(minutes / DAY)} days` : formatMinutes(minutes);

const Rotation: React.FC<{ rotation: ServerRotation }> = ({ rotation: r }) => {
  if (r.maps === 1) return <p className="text-sm text-dim">Runs one map</p>;
  const stats = [
    { label: "Distinct maps", value: formatInt(r.maps), title: "Maps the server ran, whether or not anyone joined" },
    {
      label: "On its top map",
      value: r.topShare === null ? "–" : `${Math.round(r.topShare * 100)}%`,
      title: "Share of the server's player-hours",
    },
    {
      label: "A map comes back after",
      value: r.returnMinutes === null ? "–" : formatWait(r.returnMinutes),
      title: r.returnMinutes === null
        ? "Not enough data yet"
        : "Median time from a map ending to its next start, with another map in between",
    },
  ];
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-2">
      {stats.map((s) => (
        <div key={s.label} title={s.title}>
          <dt className="strip-label">{s.label}</dt>
          <dd className="strip-value">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
};

const SHOWN = 10;

type Sort = "hours" | "usual";
const SORTS = [
  { value: "hours", label: "Player-hours" },
  { value: "usual", label: "Against usual" },
] as const;

const USUAL_TITLE =
  "Player-hours compared with what this server's other maps get at the same hours of the day, weekdays and weekends apart (UTC)";

const Usual: React.FC<{ value: number | null }> = ({ value }) => {
  if (value === null) return <span className="text-dim" title="Not enough data yet">–</span>;
  const pct = Math.round(value * 100);
  return <span className={pct > 0 ? "text-good" : pct < 0 ? "text-bad" : "text-dim"}>{formatSignedPct(value)}</span>;
};

/** The columns a narrow table moves under the map's name. */
const secondary: { header: string; title?: string; text: (m: ServerMapRow) => string | null; inline: (text: string) => string }[] = [
  { header: "Avg players", title: "Mean players while it was on, empty time included", text: (m) => m.avgPlayers.toFixed(1), inline: (t) => `avg ${t}` },
  { header: "Times played", title: "Matches with two or more players", text: (m) => formatInt(m.sessions), inline: (t) => `played ${t}×` },
  { header: "Median match", text: (m) => (m.medianMinutes === null ? null : formatMinutes(m.medianMinutes)), inline: (t) => `match ${t}` },
  { header: "At map change", title: KEPT_TITLE, text: (m) => (m.kept.change === null ? null : formatSignedPct(m.kept.change)), inline: (t) => `${t} at map change` },
];

const MapTable: React.FC<{ maps: ServerMapRow[] }> = ({ maps }) => {
  const [sort, setSort] = useState<Sort>("hours");
  const [all, setAll] = useState(false);
  const comparable = maps.length > 1; // one map has nothing to be compared with
  const sorted = sort === "hours" ? maps : [...maps].sort((a, b) => (b.vsUsual ?? -Infinity) - (a.vsUsual ?? -Infinity) || b.playerHours - a.playerHours);
  const rows = all ? sorted : sorted.slice(0, SHOWN);
  return (
    <div className="@container mt-4">
      {comparable && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-dim">
          Sort by <Segmented options={SORTS} value={sort} onChange={setSort} aria-label="Sort maps by" />
        </div>
      )}
      <table className="w-full text-[13px]">
        <thead>
          <tr className="label-caps text-right">
            <th className="py-1 pr-2 text-left font-normal">Map</th>
            <th className="px-2 py-1 font-normal">Player-hours</th>
            {comparable && <th className="py-1 pl-2 font-normal" title={USUAL_TITLE}>Against usual</th>}
            {secondary.map((c) => (
              <th key={c.header} title={c.title} className="hidden py-1 pl-4 font-normal @2xl:table-cell">{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <React.Fragment key={m.id}>
              <tr className="border-t border-bd text-right align-top tabular-nums">
                <td className="pt-1.5 pr-2 text-left wrap-anywhere @2xl:pb-1.5">
                  {m.linked ? <MapLink id={m.id} name={m.name} /> : <MindustryText text={m.name} />}
                </td>
                <td className="px-2 pt-1.5 whitespace-nowrap">{formatHours(m.playerHours)}</td>
                {comparable && <td className="pt-1.5 pl-2 whitespace-nowrap"><Usual value={m.vsUsual} /></td>}
                {secondary.map((c) => (
                  <td key={c.header} className="hidden pt-1.5 pl-4 whitespace-nowrap @2xl:table-cell">
                    {c.text(m) ?? <span className="text-dim">–</span>}
                  </td>
                ))}
              </tr>
              <tr className="text-xs text-dim @2xl:hidden">
                <td colSpan={3} className="pb-1.5">
                  {secondary.flatMap((c) => {
                    const text = c.text(m);
                    return text === null ? [] : [c.inline(text)];
                  }).join(" · ")}
                </td>
              </tr>
            </React.Fragment>
          ))}
        </tbody>
      </table>
      {maps.length > SHOWN && (
        <button type="button" className="btn mt-3" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${formatInt(maps.length)}`}
        </button>
      )}
    </div>
  );
};

/** What a server plays, last 30 days. Nothing for a server without map statistics (new, long offline, a hub). */
const ServerMapStats: React.FC<{ serverId: number }> = ({ serverId }) => {
  const { data } = useChartData(`/api/servers/${serverId}/maps`, parseServerMaps, "Failed to load map statistics");
  if (!data?.rotation) return null;
  return (
    <Panel title="Maps on this server" controls={<span className="text-xs text-dim">last 30 days</span>}>
      <Rotation rotation={data.rotation} />
      <MapTable maps={data.maps} />
    </Panel>
  );
};

export default ServerMapStats;
