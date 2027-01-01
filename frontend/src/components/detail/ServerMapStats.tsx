import React from "react";
import type { ServerMaps, ServerRotation } from "../../../../common/models/maps.ts";
import { useChartData } from "../../hooks/useChartData.ts";
import { formatInt, formatMinutes } from "../leaderboard/format.ts";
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

/** What a server plays, last 30 days. Nothing for a server without map statistics (new, long offline, a hub). */
const ServerMapStats: React.FC<{ serverId: number }> = ({ serverId }) => {
  const { data } = useChartData(`/api/servers/${serverId}/maps`, parseServerMaps, "Failed to load map statistics");
  if (!data?.rotation) return null;
  return (
    <Panel title="Maps on this server" controls={<span className="text-xs text-dim">last 30 days</span>}>
      <Rotation rotation={data.rotation} />
    </Panel>
  );
};

export default ServerMapStats;
