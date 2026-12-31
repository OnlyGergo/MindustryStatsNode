import React from "react";
import { getRouteApi, Link, useNavigate, useParams } from "@tanstack/react-router";
import { hasPreviousWindow, type MapListItem, type MapSort } from "../../../../common/models/maps.ts";
import { getVanillaModeName } from "../../../../common/Gamemode.ts";
import { useMapList, type InitialMapList } from "../../hooks/useMapList.ts";
import { useUrlSearchTerm } from "../../hooks/useUrlSearchTerm.ts";
import { MAPS_SEARCH_DEFAULTS, mapListPath, type MapsSearch } from "../../routes/-mapsSearch.ts";
import { formatInt } from "../leaderboard/format.ts";
import ListFooter from "../list-panel/ListFooter.tsx";
import ListPanel from "../list-panel/ListPanel.tsx";
import ListSkeleton from "../list-panel/ListSkeleton.tsx";
import { LIST_CONTROL_SIZE } from "../list-panel/ListControls.tsx";
import { listBoxClass, listRowClass } from "../list-panel/rowClass.ts";
import { MindustryText } from "../MindustryText.tsx";
import SortDropdown, { type SortChoice } from "../SortDropdown.tsx";
import { GAME_MODES, ModeSelect } from "./ModeSelect.tsx";
import { MapTrend } from "./MapTrend.tsx";
import { WINDOW_LABEL } from "./windows.ts";

const mapsRoute = getRouteApi("/maps");

const MapItem: React.FC<{ map: MapListItem; selected: boolean }> = ({ map, selected }) => (
  <Link to="/maps/$mapId" params={{ mapId: String(map.id) }} className={listRowClass(selected)}>
    <div className="flex-1 min-w-0">
      <div className="text-sm font-semibold text-tx truncate group-hover:underline">
        <MindustryText text={map.name} />
      </div>
      <div className="text-xs text-dim mt-0.5 truncate">
        {getVanillaModeName(map.gameMode)} · {formatInt(map.servers)} server{map.servers === 1 ? "" : "s"}
      </div>
    </div>
    <div className="shrink-0 text-right">
      <div className="font-head font-bold text-lg leading-tight text-acc">
        {formatInt(map.playerHours)}
        <small className="text-dim font-normal text-[13px] font-sans"> h</small>
      </div>
      <MapTrend map={map} className="text-[11px]" />
    </div>
  </Link>
);

/** The /maps sidebar: ListPanel, as for servers, over the paged map list. */
const MapListPanel: React.FC<{ mobileVisible: boolean; initial: InitialMapList | null }> = ({ mobileVisible, initial }) => {
  const search = mapsRoute.useSearch();
  const navigate = useNavigate();
  const patch = (p: Partial<MapsSearch>) => {
    void navigate({ to: ".", search: (prev) => ({ ...prev, ...p }), replace: true });
  };
  const [searchTerm, setSearchTerm] = useUrlSearchTerm(search.find, (find) => patch({ find }));
  const { mapId } = useParams({ strict: false });
  const selectedId = Number(mapId);

  const trends = hasPreviousWindow(search.window);
  // Nothing to compare the long windows with, so the server ignores the sort there; so does the label.
  const by: MapSort = trends ? search.by : "player_hours";
  const list = useMapList(mapListPath({ ...search, by }), initial);

  const sortChoices: SortChoice<MapSort>[] = [
    { key: "player_hours", label: "Playtime", hint: `Player-hours, ${WINDOW_LABEL[search.window]}` },
    ...(trends ? [{ key: "rising" as const, label: "Rising", hint: "Player-hours gained on the period before" }] : []),
  ];

  const d = MAPS_SEARCH_DEFAULTS;
  return (
    <ListPanel
      label="map list"
      mobileVisible={mobileVisible}
      summary={
        <div className="flex items-center justify-between gap-2 text-xs text-dim">
          <b className="text-tx split:text-sm">{search.find ? "Search results" : "All maps"}</b>
          <span>player-hours, {WINDOW_LABEL[search.window]}</span>
        </div>
      }
      controls={{
        searchLabel: "Search maps",
        searchTerm,
        onSearchChange: setSearchTerm,
        changedCount: (search.mode !== d.mode ? 1 : 0) + (by !== d.by ? 1 : 0),
        controls: [
          {
            key: "mode",
            node: (
              <ModeSelect
                value={search.mode}
                modes={GAME_MODES}
                onChange={(mode) => patch({ mode })}
                className={`w-full ${LIST_CONTROL_SIZE}`}
              />
            ),
          },
          {
            key: "sort",
            node: (
              <SortDropdown options={sortChoices} current={by} onSortChange={(next) => patch({ by: next })} heading="Sort maps by" />
            ),
          },
        ],
      }}
      error={list.error ? "Failed to load the map list. Please try again later." : null}
      footer={list.computedAt !== null && <ListFooter lastUpdated={new Date(list.computedAt)} />}
    >
      {list.loading && list.items.length === 0 ? (
        <ListSkeleton label="maps" />
      ) : list.items.length > 0 ? (
        <div className={list.loading ? "opacity-50" : ""}>
          <div className={listBoxClass}>
            <div className="divide-y divide-bd">
              {list.items.map((m) => <MapItem key={m.id} map={m} selected={m.id === selectedId} />)}
            </div>
          </div>
          {list.nextCursor !== null && (
            <div className="p-3">
              <button type="button" className="btn w-full" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
                {list.loadingMore ? "Loading…" : "Show more"}
              </button>
            </div>
          )}
        </div>
      ) : !list.error && (
        <p className="px-3 py-3.5 text-dim">
          {search.find ? "No maps match your search." : "Nothing was played in this window."}
        </p>
      )}
    </ListPanel>
  );
};

export default MapListPanel;
