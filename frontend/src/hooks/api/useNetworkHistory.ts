import { NetworkHistory } from "../../../../common/models/GlobalStatsTypes.js";
import { PresetRange } from "../../util/chartHelpers.ts";
import { useChartData } from "../useChartData.ts";
import { buildSeriesPivot, EMPTY_PIVOT, type SeriesPivot } from "./seriesPivot.ts";

export interface NetworkPivot extends SeriesPivot {
    /** Network id per series name; null for the "No network" bucket. */
    ids: Map<string, number | null>;
}

const EMPTY: NetworkPivot = { ...EMPTY_PIVOT, ids: new Map() };

const parse = (json: unknown): NetworkPivot => {
    const { timestamps, networks, players } = json as NetworkHistory;
    return {
        ...buildSeriesPivot(timestamps, networks.map((n) => n.name), players),
        ids: new Map(networks.map((n) => [n.name, n.id])),
    };
};

export function useNetworkHistory(range: PresetRange) {
    const { data, loading, error } = useChartData(
        `/api/global/network-history?range=${range}`,
        parse,
        "Unable to load network history data.",
    );
    return { pivot: data ?? EMPTY, loading, error };
}
