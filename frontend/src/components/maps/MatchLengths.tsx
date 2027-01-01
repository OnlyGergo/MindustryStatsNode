import { MATCH_LENGTH_BOUNDS } from "../../../../common/models/maps.ts";
import { formatInt, formatMinutes } from "../leaderboard/format.ts";

const LABELS = ["<10", "10–20", "20–30", "30–45", "45–60", "60–90", "90–120", "2h+"];

/** Histogram of match lengths; the bar holding the median is in the full accent. */
export const MatchLengths = ({ hist, medianMinutes, allModes }: { hist: number[]; medianMinutes: number | null; allModes: boolean }) => {
  const total = hist.reduce((a, b) => a + b, 0);
  if (total === 0) return <p className="text-sm text-dim">No finished matches in this window.</p>;
  const max = Math.max(...hist);
  const above = medianMinutes === null ? -1 : MATCH_LENGTH_BOUNDS.findIndex((bound) => medianMinutes < bound);
  const medianBar = medianMinutes === null ? -1 : above === -1 ? hist.length - 1 : above;

  return (
    <>
      <div className="flex items-end gap-1.5 h-32">
        {hist.map((n, i) => (
          <div
            key={LABELS[i]}
            className="flex-1 min-w-0 h-full flex flex-col justify-end items-center gap-1"
            title={`${LABELS[i]} min: ${formatInt(n)} matches`}
          >
            <span className="text-[10px] text-dim">{Math.round((n / total) * 100)}%</span>
            <i className={`block w-full min-h-px rounded-t-sm ${i === medianBar ? "bg-acc" : "bg-acc/45"}`} style={{ height: `${(n / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 mt-1">
        {LABELS.map((label) => (
          <span key={label} className="flex-1 min-w-0 text-center text-[10px] text-dim whitespace-nowrap">{label}</span>
        ))}
      </div>
      <p className="text-xs text-dim mt-2">
        Minutes a map stays on, over {formatInt(total)} matches with at least 2 players
        {medianMinutes !== null && <> · half are over within <b className="text-tx">{formatMinutes(medianMinutes)}</b></>}
        {allModes && " · Sandbox not counted"}
      </p>
    </>
  );
};
