import React, { useCallback, useRef, useState } from "react";
import SearchBar from "../SearchBar.tsx";
import Tooltip from "../Tooltip.tsx";
import { useDismiss } from "../../hooks/useDismiss.ts";

export const CollapseToggle: React.FC<{ collapsed: boolean; label: string; onClick: () => void; className?: string }> = ({ collapsed, label, onClick, className }) => (
  <button
    onClick={onClick}
    className={`ib w-7 h-7 ${className ?? ""}`}
    title={collapsed ? `Expand ${label}` : `Collapse ${label}`}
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

/** Padding and type size for a control in the panel: comfortable in the mobile popover, compact in the sidebar. */
export const LIST_CONTROL_SIZE = "px-3 py-2 text-sm split:px-1 split:py-[3px] split:text-[11px]";

export interface ListControl {
  key: string;
  /** Rendered twice (mobile popover, desktop row), so it must not carry an id. */
  node: React.ReactNode;
  /** Explains the control on hover, in the desktop row. */
  tip?: string;
}

export interface ListControlsProps {
  /** What the list holds, for the collapse button. */
  label: string;
  /** Search box placeholder and label. */
  searchLabel: string;
  searchTerm: string;
  onSearchChange: (value: string) => void;
  /** Filter buttons and the sort dropdown. */
  controls: ListControl[];
  /** How many of them are off their default, shown on the mobile Filters button. */
  changedCount: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const ListControls: React.FC<ListControlsProps> = ({
  label,
  searchLabel,
  searchTerm,
  onSearchChange,
  controls,
  changedCount,
  collapsed,
  onToggleCollapse,
}) => {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef<HTMLDivElement>(null);
  const closeFilters = useCallback(() => setFiltersOpen(false), []);
  useDismiss(filtersRef, filtersOpen, closeFilters);

  return (
    <div className="px-3 pt-1.5 pb-3 split:py-2 split:border-b split:border-bd">
      {/* Row 1: search + (mobile) filters + (desktop) collapse */}
      <div className="flex items-center gap-2 split:mb-1.5">
        <div className="flex-1 min-w-0 flex [&_input]:py-2 split:[&_input]:py-1 [&_input]:text-sm split:[&_input]:text-xs">
          <SearchBar label={searchLabel} onSearchValueChange={onSearchChange} value={searchTerm} />
        </div>

        <div className="relative split:hidden shrink-0" ref={filtersRef}>
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={filtersOpen}
            aria-label={changedCount > 0 ? `Filters (${changedCount} changed)` : "Filters"}
            onClick={() => setFiltersOpen((o) => !o)}
            className="btn relative h-9 px-3 text-sm"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 6h18M6 12h12M10 18h4" />
            </svg>
            <span>Filters</span>
            {changedCount > 0 && (
              <span className="min-w-4 h-4 px-1 rounded-full bg-acc text-[10px] leading-4 text-center text-onacc font-semibold">
                {changedCount}
              </span>
            )}
          </button>

          {filtersOpen && (
            <div className="absolute top-full right-0 mt-1 z-50 w-64 max-w-[calc(100vw-1.5rem)] p-2 space-y-2 bg-surf border border-bd rounded-ui shadow-xl">
              {controls.map((c) => <React.Fragment key={c.key}>{c.node}</React.Fragment>)}
            </div>
          )}
        </div>

        <CollapseToggle collapsed={collapsed} label={label} onClick={onToggleCollapse} className="hidden split:flex" />
      </div>

      {/* Row 2 (desktop): the controls wrap rather than truncate (two per row in the
          320px panel). */}
      <div className="hidden split:flex flex-wrap items-center gap-1.5">
        {controls.map((c) => c.tip ? (
          <Tooltip key={c.key} content={c.tip} position="top" delay={300} className="flex-1 basis-27 min-w-0">
            {c.node}
          </Tooltip>
        ) : (
          <div key={c.key} className="flex-1 basis-27 min-w-0">{c.node}</div>
        ))}
      </div>
    </div>
  );
};

export default ListControls;
