import { GamemodeHistory } from "../../../../common/models/GlobalStatsTypes.js";
import { PresetRange } from "../../util/chartHelpers.ts";
import { useChartData, type InitialChartData } from "../useChartData.ts";
import { buildSeriesPivot, EMPTY_PIVOT, type SeriesPivot } from "./seriesPivot.ts";

export const gamemodeHistoryUrl = (range: PresetRange) => `/api/global/gamemode-history?range=${range}`;

const parse = (json: unknown): SeriesPivot => {
    const { timestamps, modes, players } = json as GamemodeHistory;
    return buildSeriesPivot(timestamps, modes, players);
};

export function useGamemodeHistory(range: PresetRange, initial?: InitialChartData | null) {
    const { data, loading, error } = useChartData(
        gamemodeHistoryUrl(range),
        parse,
        "Unable to load gamemode history data.",
        initial,
    );
    return { pivot: data ?? EMPTY_PIVOT, loading, error };
}
