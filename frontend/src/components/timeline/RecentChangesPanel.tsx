import React, { useMemo, useState } from "react";
import type { TimelineEvent, TimelineKind } from "../../../../common/models/timeline.ts";
import { useChartData } from "../../hooks/useChartData.ts";
import Panel from "../ui/Panel.tsx";
import Segmented from "../ui/Segmented.tsx";
import TimelineList from "./TimelineList.tsx";

type Filter = "all" | "added" | "removed" | "address_changed";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "added", label: "Added" },
  { value: "removed", label: "Removed" },
  { value: "address_changed", label: "Address" },
];

/** Which kinds a filter shows: a re-added server counts as added. */
const MATCHES: Record<Exclude<Filter, "all">, TimelineKind[]> = {
  added: ["added", "readded"],
  removed: ["removed"],
  address_changed: ["address_changed"],
};

const SHOWN = 15;
const parse = (json: unknown) => json as TimelineEvent[];

/** Home page widget: servers added to, removed from and moved within the server lists, per canonical server. */
export const RecentChangesPanel: React.FC = () => {
  const { data, loading, error } = useChartData("/api/timeline/recent", parse, "Failed to load recent changes");
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState(false);

  const events = useMemo(() => {
    const all = data ?? [];
    return filter === "all" ? all : all.filter((e) => MATCHES[filter].includes(e.kind));
  }, [data, filter]);
  const shown = expanded ? events : events.slice(0, SHOWN);

  return (
    <Panel
      title="Server list changes"
      size="lg"
      controls={<Segmented options={FILTERS} value={filter} onChange={setFilter} aria-label="Change type" />}
    >
      <TimelineList events={shown} loading={loading} error={error} showServer empty="No changes in this category." />
      {events.length > SHOWN && (
        <button type="button" className="btn mt-2" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show fewer" : `Show all ${events.length}`}
        </button>
      )}
    </Panel>
  );
};

export default RecentChangesPanel;
