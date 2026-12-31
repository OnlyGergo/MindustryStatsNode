// Apart from MapHistoryChart, so the page doesn't pull uPlot into the SSR bundle for a label.
export type HistoryMetric = "playerHours" | "peak" | "servers";
export const HISTORY_METRICS: { value: HistoryMetric; label: string }[] = [
  { value: "playerHours", label: "Player-hours" },
  { value: "peak", label: "Peak players" },
  { value: "servers", label: "Servers" },
];
