import React from "react";
import { useBrowseLayout } from "../../context/BrowseLayoutContext.tsx";
import ListControls, { CollapseToggle, type ListControlsProps } from "./ListControls.tsx";

interface ListPanelProps {
  /** What the list holds, for labels: "server list", "map list". */
  label: string;
  /** Below `split` the list is only shown when this is set; at `split`+ it is always shown. */
  mobileVisible: boolean;
  /** Line above the search box (counts). */
  summary?: React.ReactNode;
  controls: Omit<ListControlsProps, "label" | "collapsed" | "onToggleCollapse">;
  error?: string | null;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * The left-hand list beside a detail page: counts, search and filters, a
 * scrolling body and a footer, collapsible to a rail at `split`+. Shared by the
 * server list and the map list, which supply the contents. Needs a
 * BrowseLayoutProvider (it holds the collapse state).
 */
const ListPanel: React.FC<ListPanelProps> = ({ label, mobileVisible, summary, controls, error, footer, children }) => {
  const { isMasterPanelCollapsed: collapsed, handleToggleCollapse } = useBrowseLayout();

  // Collapse only exists at split+: below it the panel always renders as normal.
  let visibility: string;
  if (collapsed) visibility = mobileVisible ? "flex split:hidden" : "hidden";
  else visibility = mobileVisible ? "flex" : "hidden split:flex";

  return (
    <>
      {collapsed && (
        <div className="hidden split:block m-2 align-top">
          <CollapseToggle collapsed label={label} onClick={handleToggleCollapse} />
        </div>
      )}
      <div
        className={`relative ${visibility} w-full split:w-80 min-h-0 split:shrink-0 bg-bg split:bg-sidebg split:border-r split:border-bd flex-col h-full`}
      >
        <div className="shrink-0">
          {summary && <div className="px-3 pt-3 pb-1 split:py-2.5 split:border-b split:border-bd">{summary}</div>}
          <ListControls {...controls} label={label} collapsed={collapsed} onToggleCollapse={handleToggleCollapse} />
        </div>

        <div className="flex-1 overflow-y-auto min-h-0 pb-3 split:pb-0">
          {error && (
            <div className="mx-3 my-2 border border-bad text-bad px-3 py-2 text-sm rounded-ui">{error}</div>
          )}
          {children}
        </div>

        {footer}
      </div>
    </>
  );
};

export default ListPanel;
