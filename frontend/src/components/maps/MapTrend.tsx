import type { MapListItem } from "../../../../common/models/maps.ts";
import { formatInt, pctChange } from "../leaderboard/format.ts";

/** "▲ 12%" / "▼ 12%" against the window before; null when there is nothing to compare with. */
export const changeOf = (now: number, before: number | null): { text: string; tone: "good" | "bad" | "dim" } | null => {
  const pct = before === null ? null : pctChange(now, before);
  if (pct === null) return null;
  if (pct === 0) return { text: "no change", tone: "dim" };
  return { text: `${pct > 0 ? "▲" : "▼"} ${formatInt(Math.abs(pct))}%`, tone: pct > 0 ? "good" : "bad" };
};

const TONE = { good: "text-good", bad: "text-bad", dim: "text-dim" };

/** How a map's playtime moved, or NEW. Nothing in windows without a previous period. */
export const MapTrend = ({ map, className = "" }: { map: MapListItem; className?: string }) => {
  if (map.isNew) return <span className={`font-semibold text-acc ${className}`}>NEW</span>;
  const change = changeOf(map.playerHours, map.prevPlayerHours);
  return change && <span className={`whitespace-nowrap ${TONE[change.tone]} ${className}`}>{change.text}</span>;
};
