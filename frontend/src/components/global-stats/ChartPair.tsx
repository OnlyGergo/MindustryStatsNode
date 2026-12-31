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
 * side at lg with the picker scrolling at the chart's height.
 */
export const ChartPair: React.FC<ChartPairProps> = ({ title, chart, picker }) => (
  <div className="flex flex-col lg:flex-row gap-3 lg:h-[60vh] lg:min-h-115">
    <Panel title={title} className="flex-1 min-h-0 flex flex-col">
      <div className="relative w-full h-72 sm:h-96 lg:h-auto lg:flex-1 lg:min-h-0">{chart}</div>
    </Panel>

    {picker && (
      <Panel
        title={picker.title}
        controls={picker.controls}
        className="w-full lg:w-76 shrink-0 flex flex-col overflow-hidden"
      >
        <div className="flex-1 min-h-0">{picker.body}</div>
      </Panel>
    )}
  </div>
);

export default ChartPair;
