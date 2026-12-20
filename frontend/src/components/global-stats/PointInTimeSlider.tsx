import React from "react";

interface PointInTimeSliderProps {
  /** Every bucket of the chart (ms). */
  timestamps: number[];
  /** Indices into timestamps that can be picked (buckets with players). */
  points: number[];
  /** Picked index into timestamps, or -1 for none. */
  value: number;
  onChange: (idx: number) => void;
}

/** Picks which bucket the network pie shows; defaults to (and can jump back to) the latest. */
export const PointInTimeSlider: React.FC<PointInTimeSliderProps> = ({ timestamps, points, value, onChange }) => {
  if (points.length === 0) return null;
  const pos = Math.max(0, points.indexOf(value));
  const latest = points[points.length - 1]!;
  const isLatest = value === latest;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 shrink-0">
      <span className="label-caps">Point in time</span>
      <input
        type="range"
        min={0}
        max={points.length - 1}
        value={pos}
        onChange={(e) => onChange(points[Number(e.target.value)]!)}
        aria-label="Point in time"
        className="flex-1 min-w-40 accent-acc"
      />
      <span className="text-xs text-tx tabular-nums">
        {value >= 0 ? new Date(timestamps[value]!).toLocaleString() : "–"}
      </span>
      <button type="button" className="btn text-[11px]" disabled={isLatest} onClick={() => onChange(latest)}>
        {isLatest ? "Latest" : "Jump to latest"}
      </button>
    </div>
  );
};

export default PointInTimeSlider;
