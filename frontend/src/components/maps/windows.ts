import { MAP_WINDOWS, type MapWindow } from "../../../../common/models/maps.ts";

/** Reads after a comma: "player-hours, last 7 days". */
export const WINDOW_LABEL: Record<MapWindow, string> = {
  "24h": "last 24 hours",
  "7d": "last 7 days",
  "30d": "last 30 days",
  "12m": "last 12 months",
  all: "all time",
};

export const WINDOW_OPTIONS = MAP_WINDOWS.map((w) => ({ value: w, label: w === "all" ? "All" : w, title: WINDOW_LABEL[w] }));
