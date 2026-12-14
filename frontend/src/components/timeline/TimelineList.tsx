import React from "react";
import { Link } from "@tanstack/react-router";
import { TIMELINE_KIND_LABELS, type TimelineEvent, type TimelineKind } from "../../../../common/models/timeline.ts";
import { MindustryText } from "../MindustryText.tsx";
import { LoadingSpinner } from "../LoadingSpinner.tsx";

const KIND_CLASS: Record<TimelineKind, string> = {
  added: "pill-good",
  readded: "pill-good",
  removed: "pill-bad",
  address_changed: "tag",
};

const formatDay = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

interface TimelineListProps {
  events: TimelineEvent[];
  loading?: boolean;
  error?: string | null;
  /** Show which server each event is about (the home page feed); a server page already says. */
  showServer?: boolean;
  empty?: string;
}

/** Key dates, newest first: list additions, removals and address changes. */
export const TimelineList: React.FC<TimelineListProps> = ({ events, loading, error, showServer = false, empty = "No events yet." }) => {
  if (loading && events.length === 0) return <LoadingSpinner showText={false} />;
  if (error && events.length === 0) return <p className="text-bad text-sm">{error}</p>;
  if (events.length === 0) return <p className="text-dim text-sm">{empty}</p>;

  return (
    <ol className="flex flex-col">
      {events.map((e, i) => (
        <li
          key={`${e.kind}-${e.at}-${e.address}-${i}`}
          className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1.5 border-b border-bd last:border-b-0 text-sm"
        >
          <time className="text-dim text-xs tabular-nums w-24 shrink-0" dateTime={new Date(e.at).toISOString()}>
            {formatDay(e.at)}
          </time>
          <span className={`${KIND_CLASS[e.kind]} shrink-0 min-w-28 text-center`}>{TIMELINE_KIND_LABELS[e.kind]}</span>
          {showServer && (
            <span className="min-w-0 wrap-break-word">
              {e.serverId != null ? (
                <Link to="/server/$serverId" params={{ serverId: String(e.serverId) }} className="text-tx hover:underline">
                  <MindustryText text={e.name ?? e.address} />
                </Link>
              ) : (
                <span className="text-tx" title="Never seen by the tracker">
                  <MindustryText text={e.name ?? e.address} />
                </span>
              )}
            </span>
          )}
          <span className="text-dim text-xs font-mono break-all">
            {e.fromAddress ? `${e.fromAddress} → ${e.address}` : e.address}
          </span>
          {e.list && <span className="tag ml-auto">{e.list}</span>}
        </li>
      ))}
    </ol>
  );
};

export default TimelineList;
