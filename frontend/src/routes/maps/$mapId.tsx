import { createFileRoute, redirect } from "@tanstack/react-router";
import { getVanillaModeName } from "../../../../common/Gamemode.ts";
import type { MapDetails, MapWindow } from "../../../../common/models/maps.ts";
import { EmptyState } from "../../components/detail/EmptyState.tsx";
import { LoadingSpinner } from "../../components/LoadingSpinner.tsx";
import MapDetail from "../../components/maps/MapDetail.tsx";
import { DetailShell } from "../../components/server-list/DetailShell.tsx";
import { getBaseUrl } from "../../util/getApi.ts";
import { removeColors } from "../../util/mindustry.ts";
import { docTitle, noindexUnless } from "../../util/pageTitle.ts";
import { browserTimeZone } from "../../util/timeZone.ts";

type MapLoad = { details: MapDetails; error?: undefined } | { details?: undefined; error: string };

async function loadMap(mapId: string, window: MapWindow): Promise<MapLoad> {
  try {
    // The server can't know the visitor's timezone: it renders UTC, and MapDetail swaps the heatmap.
    const r = await fetch(`${getBaseUrl()}/api/maps/${encodeURIComponent(mapId)}?window=${window}&tz=${encodeURIComponent(browserTimeZone())}`);
    if (r.ok) return { details: (await r.json()) as MapDetails };
    return { error: r.status === 404 || r.status === 422 ? "This map isn't tracked, or hasn't been played enough yet." : `Unable to fetch the map (${r.status})` };
  } catch (err) {
    console.error("Error fetching map details in loader:", err);
    return { error: (err as Error)?.message ?? "Unknown error" };
  }
}

const detailsOf = (loaderData: unknown): MapDetails | undefined => (loaderData as MapLoad | undefined)?.details;
const titleFor = (loaderData: unknown): string => removeColors(detailsOf(loaderData)?.name ?? null) || "Map";

export const Route = createFileRoute("/maps/$mapId")({
  loaderDeps: ({ search }) => ({ window: search.window }),
  loader: async ({ params, deps }) => {
    const load = await loadMap(params.mapId, deps.window);
    // The API answered for the map this id was folded into: move the URL there too.
    if (load.details && String(load.details.id) !== params.mapId) {
      throw redirect({ to: "/maps/$mapId", params: { mapId: String(load.details.id) }, search: (prev) => prev, replace: true });
    }
    return load;
  },
  // After `loader`: declared before it, TS can't infer the loader data type.
  staticData: { title: titleFor, back: true },
  head: ({ loaderData }) => {
    const details = detailsOf(loaderData);
    return {
      meta: [
        { title: docTitle(details ? `${titleFor(loaderData)} (${getVanillaModeName(details.gameMode)} map)` : "Map") },
        ...noindexUnless(details?.indexable),
      ],
    };
  },
  pendingComponent: () => (
    <DetailShell>
      <LoadingSpinner showText={false} />
    </DetailShell>
  ),
  component: MapPage,
});

function MapPage() {
  const { details, error } = Route.useLoaderData();
  return (
    <DetailShell>
      {details ? <MapDetail details={details} /> : <EmptyState title="Map not available" message={error ?? ""} />}
    </DetailShell>
  );
}
