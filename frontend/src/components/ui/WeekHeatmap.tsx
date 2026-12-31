import { useMemo } from "react";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** Mean players for one hour of the week; `dow` is ISO (1 = Monday), `hour` 0-23. */
export interface HeatCell { dow: number; hour: number; avg: number }

const pad = (n: number) => String(n).padStart(2, "0");
// Small averages would all round to 0 or 1.
const format = (v: number): string => v >= 10 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1);

/**
 * Accent at increasing strength, with the busiest cells in the lighter --top.
 * The title on each cell carries the exact value.
 */
const shade = (fraction: number): string =>
  fraction > 0.92
    ? "var(--top)"
    : `color-mix(in srgb, var(--acc) ${Math.round(Math.max(0.1, fraction) * 85)}%, transparent)`;

/** Weekday by hour grid of average players, with its legend. Renders nothing without a cell above zero. */
export const WeekHeatmap = ({ cells, dimmed = false, emptyLabel }: {
  cells: HeatCell[];
  /** While new data loads over the old. */
  dimmed?: boolean;
  /** What a missing cell means: "no data", "nobody on". */
  emptyLabel: string;
}) => {
  const { grid, max } = useMemo(() => {
    const g = new Map<string, number>();
    let m = 0;
    for (const c of cells) {
      g.set(`${c.dow}-${c.hour}`, c.avg);
      if (c.avg > m) m = c.avg;
    }
    return { grid: g, max: m };
  }, [cells]);

  if (max === 0) return null;
  return (
    <div className={dimmed ? "opacity-30" : ""}>
      <div className="grid gap-0.5 items-center" style={{ gridTemplateColumns: "30px repeat(24, minmax(0, 1fr))" }}>
        <div />
        {HOURS.map((h) => (
          <div key={h} className="text-[10px] text-dim whitespace-nowrap">
            {h % 3 === 0 ? pad(h) : ""}
          </div>
        ))}
        {WEEKDAYS.map((name, i) => (
          <Row key={name} name={name} dow={i + 1} grid={grid} max={max} emptyLabel={emptyLabel} />
        ))}
      </div>
      <div className="flex items-center gap-1 mt-2 text-[11px] text-dim">
        <span>Quieter</span>
        {[0.18, 0.41, 0.65, 0.9, 1].map((f) => (
          <i key={f} className="block w-3.5 h-2 rounded-xs" style={{ background: shade(f) }} />
        ))}
        <span>Busier (max {format(max)})</span>
      </div>
    </div>
  );
};

const Row = ({ name, dow, grid, max, emptyLabel }: {
  name: string; dow: number; grid: Map<string, number>; max: number; emptyLabel: string;
}) => (
  <>
    <div className="text-[11px] text-dim">{name}</div>
    {HOURS.map((h) => {
      const v = grid.get(`${dow}-${h}`);
      return (
        <div
          key={h}
          title={`${name} ${pad(h)}:00 – ${v == null ? emptyLabel : `avg ${format(v)}`}`}
          className="h-[17px] rounded-xs bg-surf2"
          style={v == null ? undefined : { background: shade(v / max) }}
        />
      );
    })}
  </>
);

export default WeekHeatmap;
