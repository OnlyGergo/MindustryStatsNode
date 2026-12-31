import React, { useCallback, useRef, useState } from "react";
import SearchBar from "../SearchBar.tsx";
import ToggleButton from "../ToggleButton.tsx";
import SortDropdown from "../SortDropdown.tsx";
import Tooltip from "../Tooltip.tsx";
import { useDismiss } from "../../hooks/useDismiss.ts";
import type { SortCriteria, SortDirection, SortOption } from "../../hooks/useServerList.ts";
import { BROWSE_SEARCH_DEFAULTS } from "../../routes/-browseSearch.ts";

export const CollapseToggle: React.FC<{ collapsed: boolean; onClick: () => void; className?: string }> = ({ collapsed, onClick, className }) => (
  <button
    onClick={onClick}
    className={`ib w-7 h-7 ${className ?? ""}`}
    title={collapsed ? "Expand server list" : "Collapse server list"}
  >
    <svg
      className={`w-4 h-4 transform transition-transform ${collapsed ? "rotate-180" : ""}`}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" />
    </svg>
  </button>
);

interface ServerListControlsProps {
  searchTerm: string;
  onSearchChange: (value: string) => void;
  isGrouped: boolean;
  onToggleGrouping: () => void;
  hideInactiveEnabled: boolean;
  onToggleHideInactive: () => void;
  showHubs: boolean;
  onToggleHubs: () => void;
  sortOptions: SortOption[];
  sortCriteria: SortCriteria;
  sortDirection: SortDirection;
  onSortChange: (criteria: SortCriteria, direction?: SortDirection) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const ServerListControls: React.FC<ServerListControlsProps> = ({
  searchTerm,
  onSearchChange,
  isGrouped,
  onToggleGrouping,
  hideInactiveEnabled,
  onToggleHideInactive,
  showHubs,
  onToggleHubs,
  sortOptions,
  sortCriteria,
  sortDirection,
  onSortChange,
  collapsed,
  onToggleCollapse,
}) => {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef<HTMLDivElement>(null);
  const closeFilters = useCallback(() => setFiltersOpen(false), []);
  useDismiss(filtersRef, filtersOpen, closeFilters);

  const d = BROWSE_SEARCH_DEFAULTS;
  const activeCount =
    (isGrouped !== d.grouped ? 1 : 0) +
    (hideInactiveEnabled !== !d.inactive ? 1 : 0) +
    (showHubs !== d.hubs ? 1 : 0) +
    (sortCriteria !== d.sort || sortDirection !== d.dir ? 1 : 0);

  const groupTip = isGrouped ? "Switch to flat list view showing all servers" : "Group servers by their cluster names";
  const inactiveTip = hideInactiveEnabled ? "Show all servers including inactive ones" : "Hide servers offline for more than 7 days";
  const hubsTip = showHubs ? "Hide hub servers from the list" : "Show hub servers in the list";

  const groupButton = (
    <ToggleButton
      isActive={isGrouped}
      onClick={onToggleGrouping}
      activeText="Ungroup"
      inactiveText="Group"
      sizeClassName="px-3 py-2 text-sm split:px-1 split:py-[3px] split:text-[11px]"
      className="w-full"
    />
  );
  const inactiveButton = (
    <ToggleButton
      isActive={hideInactiveEnabled}
      onClick={onToggleHideInactive}
      activeText="Show All"
      inactiveText="Hide Inactive"
      activeColor="text-acc2 border-bd hover:border-acc2"
      inactiveColor="text-dim border-bd hover:border-acc"
      sizeClassName="px-3 py-2 text-sm split:px-1 split:py-[3px] split:text-[11px]"
      className="w-full"
    />
  );
  const hubsButton = (
    <ToggleButton
      isActive={showHubs}
      onClick={onToggleHubs}
      activeText="Hide Hubs"
      inactiveText="Show Hubs"
      activeColor="text-acc2 border-bd hover:border-acc2"
      inactiveColor="text-dim border-bd hover:border-acc"
      sizeClassName="px-3 py-2 text-sm split:px-1 split:py-[3px] split:text-[11px]"
      className="w-full"
    />
  );
  const sortDropdown = (
    <SortDropdown
      sortOptions={sortOptions}
      currentCriteria={sortCriteria}
      currentDirection={sortDirection}
      isGrouped={isGrouped}
      onSortChange={onSortChange}
    />
  );

  return (
    <div className="px-3 pt-1.5 pb-3 split:py-2 split:border-b split:border-bd">
      {/* Row 1: search + (mobile) filters + (desktop) collapse */}
      <div className="flex items-center gap-2 split:mb-1.5">
        <div className="flex-1 min-w-0 flex [&_input]:py-2 split:[&_input]:py-1 [&_input]:text-sm split:[&_input]:text-xs">
          <SearchBar onSearchValueChange={onSearchChange} value={searchTerm} />
        </div>

        <div className="relative split:hidden shrink-0" ref={filtersRef}>
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={filtersOpen}
            aria-label={activeCount > 0 ? `Filters (${activeCount} changed)` : "Filters"}
            onClick={() => setFiltersOpen((o) => !o)}
            className="btn relative h-9 px-3 text-sm"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 6h18M6 12h12M10 18h4" />
            </svg>
            <span>Filters</span>
            {activeCount > 0 && (
              <span className="min-w-4 h-4 px-1 rounded-full bg-acc text-[10px] leading-4 text-center text-onacc font-semibold">
                {activeCount}
              </span>
            )}
          </button>

          {filtersOpen && (
            <div className="absolute top-full right-0 mt-1 z-50 w-64 max-w-[calc(100vw-1.5rem)] p-2 space-y-2 bg-surf border border-bd rounded-ui shadow-xl">
              {groupButton}
              {inactiveButton}
              {hubsButton}
              {sortDropdown}
            </div>
          )}
        </div>

        <CollapseToggle collapsed={collapsed} onClick={onToggleCollapse} className="hidden split:flex" />
      </div>

      {/* Row 2 (desktop): the controls wrap rather than truncate (two per row in the
          320px panel). */}
      <div className="hidden split:flex flex-wrap items-center gap-1.5">
        <Tooltip content={groupTip} position="top" delay={300} className="flex-1 basis-27 min-w-0">
          {groupButton}
        </Tooltip>
        <Tooltip content={inactiveTip} position="top" delay={300} className="flex-1 basis-27 min-w-0">
          {inactiveButton}
        </Tooltip>
        <Tooltip content={hubsTip} position="top" delay={300} className="flex-1 basis-27 min-w-0">
          {hubsButton}
        </Tooltip>
        <div className="flex-1 basis-27 min-w-0">{sortDropdown}</div>
      </div>
    </div>
  );
};

export default ServerListControls;
