import { createFileRoute } from "@tanstack/react-router";
import NetworkStats from "../../../components/global-stats/NetworkStats.tsx";
import { docTitle } from "../../../util/pageTitle.ts";

/** Networks tab: player share by network. Fetches client side, no loader. */
export const Route = createFileRoute("/_browse/global/networks")({
  staticData: { back: true },
  head: () => ({ meta: [{ title: docTitle("Network share · Global Stats") }] }),
  component: NetworkStats,
});
