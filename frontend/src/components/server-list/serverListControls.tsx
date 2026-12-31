import ToggleButton from "../ToggleButton.tsx";
import SortDropdown, { type SortChoice } from "../SortDropdown.tsx";
import { LIST_CONTROL_SIZE, type ListControl } from "../list-panel/ListControls.tsx";
import type { SortCriteria, useServerList } from "../../hooks/useServerList.ts";
import { BROWSE_SEARCH_DEFAULTS } from "../../routes/-browseSearch.ts";

type ServerListState = ReturnType<typeof useServerList>;

const SECONDARY = {
  activeColor: "text-acc2 border-bd hover:border-acc2",
  inactiveColor: "text-dim border-bd hover:border-acc",
};

/** The server list's filter buttons and sort dropdown, for ListPanel. */
export function serverListControls(list: ServerListState): { controls: ListControl[]; changedCount: number } {
  const { isGrouped, hideInactiveEnabled, showHubs, sortCriteria, sortDirection } = list;

  const d = BROWSE_SEARCH_DEFAULTS;
  const changedCount =
    (isGrouped !== d.grouped ? 1 : 0) +
    (hideInactiveEnabled !== !d.inactive ? 1 : 0) +
    (showHubs !== d.hubs ? 1 : 0) +
    (sortCriteria !== d.sort || sortDirection !== d.dir ? 1 : 0);

  const sortChoices: SortChoice<SortCriteria>[] = list.sortOptions.map((o) => ({
    key: o.key,
    label: o.label,
    hint: isGrouped ? o.groupHint : o.serverHint,
    directionLabels: o.directionLabels,
  }));

  return {
    changedCount,
    controls: [
      {
        key: "group",
        tip: isGrouped ? "Switch to flat list view showing all servers" : "Group servers by their cluster names",
        node: (
          <ToggleButton
            isActive={isGrouped}
            onClick={list.toggleGrouping}
            activeText="Ungroup"
            inactiveText="Group"
            sizeClassName={LIST_CONTROL_SIZE}
            className="w-full"
          />
        ),
      },
      {
        key: "inactive",
        tip: hideInactiveEnabled ? "Show all servers including inactive ones" : "Hide servers offline for more than 7 days",
        node: (
          <ToggleButton
            isActive={hideInactiveEnabled}
            onClick={list.toggleHideInactive}
            activeText="Show All"
            inactiveText="Hide Inactive"
            {...SECONDARY}
            sizeClassName={LIST_CONTROL_SIZE}
            className="w-full"
          />
        ),
      },
      {
        key: "hubs",
        tip: showHubs ? "Hide hub servers from the list" : "Show hub servers in the list",
        node: (
          <ToggleButton
            isActive={showHubs}
            onClick={list.toggleHubs}
            activeText="Hide Hubs"
            inactiveText="Show Hubs"
            {...SECONDARY}
            sizeClassName={LIST_CONTROL_SIZE}
            className="w-full"
          />
        ),
      },
      {
        key: "sort",
        node: (
          <SortDropdown
            options={sortChoices}
            current={sortCriteria}
            direction={sortDirection}
            onSortChange={list.handleSortChange}
            heading={isGrouped ? "Sort networks by" : "Sort servers by"}
            footnote={`Online servers are always listed first.${isGrouped ? " Servers inside a network follow the same order." : ""}`}
          />
        ),
      },
    ],
  };
}
