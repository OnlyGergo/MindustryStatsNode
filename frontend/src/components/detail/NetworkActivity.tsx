import { useEffect, useMemo, useState } from "react";
import { NetworkActivityCell } from "../../../../common/models/networkAnalytics.ts";
import { useNetworkActivity } from "../../hooks/api/useNetworkAnalytics.ts";
import { LoadingSpinner } from "../LoadingSpinner.tsx";
import { browserTimeZone } from "../../util/timeZone.ts";
import { useNearViewport } from "../../hooks/useNearViewport.ts";
import Panel from "../ui/Panel.tsx";
import Segmented from "../ui/Segmented.tsx";
import { WeekHeatmap, type HeatCell } from "../ui/WeekHeatmap.tsx";

const DAYS = [7, 28, 90] as const;

// 2024-01-01 is a Monday, so ISO dow n maps to day 1 + (n - 1) of that week.
const REFERENCE_MONDAY_UTC = Date.UTC(2024, 0, 1);

/**
 * Shifts UTC (weekday, hour) cells into the viewer's timezone using the current
 * offset (a window spanning a DST change is shown with today's offset). For
 * half-hour offsets the cell lands on the hour it overlaps most.
 */
function toLocal(cells: NetworkActivityCell[], offsetMinutes: number): HeatCell[] {
  return cells.map((c) => {
    const shifted = new Date(REFERENCE_MONDAY_UTC + ((c.dow - 1) * 24 + c.hour) * 3_600_000 - offsetMinutes * 60_000);
    return { dow: ((shifted.getUTCDay() + 6) % 7) + 1, hour: shifted.getUTCHours(), avg: c.avg };
  });
}

const NetworkActivity = ({ networkId }: { networkId: number }) => {
  const [days, setDays] = useState<7 | 28 | 90>(28);
  const [ref, near] = useNearViewport<HTMLElement>();
  const { data, loading, error } = useNetworkActivity(networkId, days, near);

  // After mount: the server doesn't know the visitor's timezone, and a different first render breaks hydration.
  const [tz, setTz] = useState("local time");
  useEffect(() => setTz(browserTimeZone()), []);

  const cells = useMemo(() => (data ? toLocal(data, new Date().getTimezoneOffset()) : []), [data]);
  const empty = !cells.some((c) => c.avg > 0);

  return (
    <Panel
      ref={ref}
      title="When it’s busy"
      size="md"
      controls={
        <Segmented
          aria-label="Activity window"
          options={DAYS.map((d) => ({ value: d, label: `${d}d` }))}
          value={days}
          onChange={setDays}
        />
      }
    >
      <p className="text-xs text-dim mb-1.5">Avg players by weekday and hour · {tz}</p>

      <div className="relative min-h-24">
        {loading && <LoadingSpinner showText={false} />}
        {error && <p className="text-sm text-bad">{error}</p>}
        {!loading && !error && empty && <p className="text-sm text-dim">No activity data for this window.</p>}

        {!error && <WeekHeatmap cells={cells} dimmed={loading} emptyLabel="no data" />}
      </div>
    </Panel>
  );
};

export default NetworkActivity;
