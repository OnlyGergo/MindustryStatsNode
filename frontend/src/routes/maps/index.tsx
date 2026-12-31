import { createFileRoute } from "@tanstack/react-router";
import type { MapOverview } from "../../../../common/models/maps.ts";
import { EmptyState } from "../../components/detail/EmptyState.tsx";
import { LoadingSpinner } from "../../components/LoadingSpinner.tsx";
import MapsOverview from "../../components/maps/MapsOverview.tsx";
import { DetailShell } from "../../components/server-list/DetailShell.tsx";
import { getBaseUrl } from "../../util/getApi.ts";
import { docTitle } from "../../util/pageTitle.ts";
import { mapOverviewPath } from "../-mapsSearch.ts";
import type { MapsSearch } from "../-mapsSearch.ts";

type OverviewLoad =
  | { status: "ok"; overview: MapOverview }
  | { status: "building" }
  | { status: "error"; error: string };

async function loadOverview(search: Pick<MapsSearch, "window" | "mode">): Promise<OverviewLoad> {
  try {
    const r = await fetch(`${getBaseUrl()}${mapOverviewPath(search)}`);
    if (r.status === 503) return { status: "building" };
    if (!r.ok) return { status: "error", error: `Unable to fetch map statistics (${r.status})` };
    return { status: "ok", overview: (await r.json()) as MapOverview };
  } catch (err) {
    console.error("Error fetching map overview in loader:", err);
    return { status: "error", error: (err as Error)?.message ?? "Unknown error" };
  }
}

export const Route = createFileRoute("/maps/")({
  staticData: { title: "Maps" },
  head: () => ({ meta: [{ title: docTitle("Maps") }] }),
  // Only what the page shows: typing in the sidebar must not refetch it.
  loaderDeps: ({ search }) => ({ window: search.window, mode: search.mode }),
  loader: ({ deps }) => loadOverview(deps),
  pendingComponent: () => (
    <DetailShell>
      <LoadingSpinner showText={false} />
    </DetailShell>
  ),
  component: MapsIndex,
});

function MapsIndex() {
  const data = Route.useLoaderData();
  return (
    <DetailShell>
      {data.status === "ok" ? (
        <MapsOverview overview={data.overview} />
      ) : data.status === "building" ? (
        <EmptyState title="Map statistics are warming up" message="The first report is being built, check back in a few minutes." />
      ) : (
        <EmptyState title="Unexpected Error" message="Something went wrong while fetching the data" error={data.error} />
      )}
    </DetailShell>
  );
}
