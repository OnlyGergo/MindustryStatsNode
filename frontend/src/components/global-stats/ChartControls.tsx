import React from "react";
import { PRESET_RANGE_OPTIONS, type PresetRange } from "../../util/chartHelpers.ts";
import Segmented, { type SegmentedOption } from "../ui/Segmented.tsx";

interface ChartControlsProps<V extends string> {
  selectedRange: PresetRange;
  onRangeChange: (range: PresetRange) => void;
  views: readonly SegmentedOption<V>[];
  view: V;
  onViewChange: (view: V) => void;
  /** Tab-specific controls after the view toggle (the gamemode drill-down picker). */
  children?: React.ReactNode;
}

/** Timeframe + view toggles shared by every global stats tab. */
export function ChartControls<V extends string>({
  selectedRange,
  onRangeChange,
  views,
  view,
  onViewChange,
  children,
}: ChartControlsProps<V>) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 w-full min-w-0">
      <div className="flex items-center gap-2 min-w-0">
        <span className="label-caps">Timeframe</span>
        <Segmented
          aria-label="Timeframe"
          options={PRESET_RANGE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          value={selectedRange}
          onChange={onRangeChange}
        />
      </div>

      <div className="flex items-center gap-2 min-w-0">
        <span className="label-caps">View</span>
        <Segmented aria-label="View" options={views} value={view} onChange={onViewChange} />
      </div>

      {children}
    </div>
  );
}

export default ChartControls;
