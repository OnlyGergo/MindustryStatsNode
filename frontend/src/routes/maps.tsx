import { createFileRoute, Outlet, retainSearchParams, stripSearchParams, useMatches, useNavigate } from "@tanstack/react-router";
import type { SearchSchemaInput } from "@tanstack/react-router";
import type { MapList } from "../../../common/models/maps.ts";
import MapListPanel from "../components/maps/MapListPanel.tsx";
import Segmented from "../components/ui/Segmented.tsx";
import { BrowseLayoutProvider } from "../context/BrowseLayoutContext.tsx";
import type { InitialMapList } from "../hooks/useMapList.ts";
import { fetchJsonWithRetry } from "../util/fetchRetry.ts";
import { getBaseUrl, getSiteOrigin } from "../util/getApi.ts";
import { MAPS_SEARCH_DEFAULTS, MAPS_SEARCH_KEYS, mapListPath, parseMapsSearch } from "./-mapsSearch.ts";
import type { MapsSearch } from "./-mapsSearch.ts";

/** The first page of the sidebar list, for the search the visitor arrives with. */
async function loadFirstPage(search: MapsSearch): Promise<InitialMapList | null> {
  const path = mapListPath(search);
  try {
    // One attempt: the panel retries by itself if this fails.
    return { path, page: await fetchJsonWithRetry<MapList>(`${getBaseUrl()}${path}`, { attempts: 1 }) };
  } catch (err) {
    console.error("Error fetching the map list in loader:", err);
    return null;
  }
}

/** Layout of the /maps section: a sidebar like the server list's, over maps, beside the page. */
export const Route = createFileRoute("/maps")({
  validateSearch: (input: Partial<Record<keyof MapsSearch, unknown>> & SearchSchemaInput): MapsSearch => parseMapsSearch(input),
  search: {
    // Same order as _browse, for the same reason.
    middlewares: [stripSearchParams(MAPS_SEARCH_DEFAULTS), retainSearchParams(MAPS_SEARCH_KEYS)],
  },
  head: ({ matches }) => ({
    links: [{ rel: "canonical", href: getSiteOrigin() + (matches[matches.length - 1]?.pathname ?? "/maps") }],
  }),
  // The panel fetches for itself once it is up; the loader only saves it the first request.
  staleTime: Infinity,
  shouldReload: false,
  // Annotated: inferred, the location parameter makes the loader data type circular.
  loader: ({ location }: { location: { search: unknown } }): Promise<InitialMapList | null> =>
    loadFirstPage(parseMapsSearch(location.search as Record<string, unknown>)),
  component: MapsLayout,
});

const VIEWS = [{ value: "overview", label: "Overview" }, { value: "list", label: "All maps" }] as const;

function MapsLayout() {
  const initial = Route.useLoaderData();
  const { list } = Route.useSearch();
  const navigate = useNavigate();
  const isIndex = useMatches({ select: (m) => m[m.length - 1]?.routeId === "/maps/" });
  // Which half a phone shows. At `split`+ both always are, so this changes nothing there.
  const showList = isIndex && list;

  return (
    <BrowseLayoutProvider>
      <div className="flex-1 flex flex-col split:flex-row min-h-0">
        {isIndex && (
          <div className="split:hidden shrink-0 px-3 pt-3">
            <Segmented
              aria-label="View"
              options={VIEWS}
              value={showList ? "list" : "overview"}
              onChange={(v) => void navigate({ to: ".", search: (prev) => ({ ...prev, list: v === "list" }), replace: true })}
              className="flex! [&>button]:flex-1 [&>button]:py-1.5"
            />
          </div>
        )}
        <MapListPanel mobileVisible={showList} initial={initial} />
        <div className={`flex-1 min-w-0 min-h-0 flex-col ${showList ? "hidden split:flex" : "flex"}`}>
          <Outlet />
        </div>
      </div>
    </BrowseLayoutProvider>
  );
}
