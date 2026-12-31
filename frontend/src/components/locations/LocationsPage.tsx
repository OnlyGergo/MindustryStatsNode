import React, { useMemo } from "react";
import type { ServerLocation } from "../../../../common/models/locations.ts";
import type { ServerListItem } from "../../../../common/models/serverData.ts";
import { useServerListData } from "../../context/ServerListContext.tsx";
import { useChartData } from "../../hooks/useChartData.ts";
import PageHead from "../ui/PageHead.tsx";
import LocationsMap, { type MapPlace } from "./LocationsMap.tsx";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const parse = (json: unknown) => json as ServerLocation[];

/** Online, or seen in the last week: the sidebar's default "hide inactive" rule. */
const isActive = (s: ServerListItem) =>
  s.online || (s.lastSeen != null && Date.now() - new Date(s.lastSeen).getTime() < WEEK_MS);

const byActivity = (a: ServerListItem, b: ServerListItem) =>
  Number(b.online) - Number(a.online) || (b.currentData?.players ?? 0) - (a.currentData?.players ?? 0);

function groupByPlace(locations: ServerLocation[], servers: ServerListItem[]): MapPlace[] {
  const byId = new Map(servers.map((s) => [s.id, s]));
  const places = new Map<string, MapPlace>();
  for (const { id, lat, lon } of locations) {
    const server = byId.get(id);
    if (!server || !isActive(server)) continue;
    const key = `${lat},${lon}`;
    const place = places.get(key);
    if (place) place.servers.push(server);
    else places.set(key, { key, lat, lon, servers: [server] });
  }
  for (const place of places.values()) place.servers.sort(byActivity);
  return [...places.values()];
}

/** The /locations page: where the servers are hosted. */
export const LocationsPage: React.FC = () => {
  const { data, error } = useChartData("/api/locations", parse, "Failed to load server locations");
  const { serverGroups } = useServerListData();
  const places = useMemo(() => groupByPlace(data ?? [], Object.values(serverGroups).flat()), [data, serverGroups]);

  return (
    <div className="h-full flex flex-col gap-3 p-3 split:px-4 split:py-3.5">
      <PageHead
        title="Server locations"
        sub={error
          ? <span className="text-bad">{error}</span>
          : "Where active servers are hosted, estimated from their IP address. Bigger dots hold more servers."}
      />
      <LocationsMap places={places} />
    </div>
  );
};

export default LocationsPage;
