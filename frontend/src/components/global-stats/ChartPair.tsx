import React from "react";
import Panel from "../ui/Panel.tsx";

interface ChartPairProps {
  title: React.ReactNode;
  /** The chart itself; it fills a relative box. */
  chart: React.ReactNode;
  /** Right-hand series picker; omitted for views that have nothing to pick. */
  picker?: { title: React.ReactNode; controls?: React.ReactNode; body: React.ReactNode } | null;
}

/**
 * A chart panel with its series picker beside it: stacked on mobile, side by
 * side once the page column (not the viewport: the sidebar takes 320px) is wide
 * enough, with the picker scrolling at the chart's height.
 */
export const ChartPair: React.FC<ChartPairProps> = ({ title, chart, picker }) => (
  <div className="@container">
    <div className="flex flex-col @3xl:flex-row gap-3 @3xl:h-[60vh] @3xl:min-h-115">
      <Panel title={title} className="flex-1 min-h-0 flex flex-col">
        <div className="relative w-full h-72 sm:h-96 @3xl:h-auto @3xl:flex-1 @3xl:min-h-0">{chart}</div>
      </Panel>

      {picker && (
        <Panel
          title={picker.title}
          controls={picker.controls}
          className="w-full @3xl:w-76 shrink-0 flex flex-col overflow-hidden"
        >
          <div className="flex-1 min-h-0">{picker.body}</div>
        </Panel>
      )}
    </div>
  </div>
);

export default ChartPair;
