import React, { useState } from "react";
import { modeHue } from "../../util/themeColors.ts";
import { isOtherLabel, type ShareData } from "../../util/shareChart.ts";

interface NetworkPieProps {
  share: ShareData;
  /** Index into share's timestamps of the instant drawn. */
  idx: number;
  loading: boolean;
}

interface Slice {
  label: string;
  players: number;
  fraction: number;
  start: number;
  end: number;
}

const nf = new Intl.NumberFormat("en-US");
const pct = (f: number) => `${(f * 100).toFixed(1)}%`;

// Slices start at 12 o'clock and go clockwise. Unit circle, centred on 0,0.
const point = (angle: number, r: number) => {
  const a = angle * 2 * Math.PI - Math.PI / 2;
  return `${(Math.cos(a) * r).toFixed(4)} ${(Math.sin(a) * r).toFixed(4)}`;
};

/** Donut segment between two fractions of a turn. */
function segmentPath(start: number, end: number, outer: number, inner: number): string {
  const large = end - start > 0.5 ? 1 : 0;
  return [
    `M ${point(start, outer)}`,
    `A ${outer} ${outer} 0 ${large} 1 ${point(end, outer)}`,
    `L ${point(end, inner)}`,
    `A ${inner} ${inner} 0 ${large} 0 ${point(start, inner)}`,
    "Z",
  ].join(" ");
}

/** One instant of a ShareData as slices, biggest first, hidden series already in "Other". */
function slicesAt(share: ShareData, idx: number): { slices: Slice[]; total: number } {
  const total = share.totals[idx] ?? 0;
  if (total <= 0) return { slices: [], total: 0 };
  const rows = share.labels
    .map((label, i) => ({ label, players: share.players[i][idx] ?? 0 }))
    .filter((r) => r.players > 0)
    // "Other" last, whatever its size, so the named networks read in order.
    .sort((a, b) => Number(isOtherLabel(a.label)) - Number(isOtherLabel(b.label)) || b.players - a.players);
  let at = 0;
  const slices = rows.map((r) => {
    const fraction = r.players / total;
    const slice = { ...r, fraction, start: at, end: at + fraction };
    at += fraction;
    return slice;
  });
  return { slices, total };
}

/**
 * Donut of each network's share of every tracked player at one instant. Pure
 * SVG coloured by CSS classes (`series-fill`, see index.css), so it follows the
 * theme like the legend swatches and needs no canvas.
 */
const NetworkPie: React.FC<NetworkPieProps> = ({ share, idx, loading }) => {
  const [hover, setHover] = useState<string | null>(null);
  const { slices, total } = slicesAt(share, idx);
  const focused = slices.find((s) => s.label === hover) ?? null;

  if (slices.length === 0) {
    return (
      <div className="absolute inset-0 flex items-center justify-center text-xs text-dim">
        {loading ? "Loading…" : "No players at this point in time"}
      </div>
    );
  }

  return (
    <svg viewBox="-1.05 -1.05 2.1 2.1" className="w-full h-full" role="img" aria-label="Player share by network">
      {slices.map((s) => {
        const other = isOtherLabel(s.label);
        const dimmed = hover != null && hover !== s.label;
        const shape = s.fraction >= 0.9999
          // A full turn can't be drawn as one arc: two half rings instead.
          ? `${segmentPath(0, 0.5, 1, 0.6)} ${segmentPath(0.5, 1, 1, 0.6)}`
          : segmentPath(s.start, s.end, 1, 0.6);
        return (
          <path
            key={s.label}
            d={shape}
            className={`${other ? "fill-dim" : "series-fill"} stroke-surf transition-opacity ${dimmed ? "opacity-40" : ""}`}
            style={other ? undefined : ({ "--h": modeHue(s.label) } as React.CSSProperties)}
            strokeWidth={0.01}
            onMouseEnter={() => setHover(s.label)}
            onMouseLeave={() => setHover(null)}
          >
            <title>{`${s.label}: ${pct(s.fraction)} (${nf.format(s.players)})`}</title>
          </path>
        );
      })}

      <text textAnchor="middle" className="fill-tx font-head font-bold" fontSize={0.16} y={focused ? -0.04 : 0.02}>
        {focused ? pct(focused.fraction) : nf.format(total)}
      </text>
      <text textAnchor="middle" className="fill-dim" fontSize={0.075} y={focused ? 0.1 : 0.14}>
        {focused ? truncate(focused.label, 22) : "players"}
      </text>
      {focused && (
        <text textAnchor="middle" className="fill-dim" fontSize={0.075} y={0.2}>
          {nf.format(focused.players)} players
        </text>
      )}
    </svg>
  );
};

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export default NetworkPie;
