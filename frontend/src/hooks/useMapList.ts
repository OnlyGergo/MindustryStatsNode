import { useEffect, useRef, useState } from "react";
import type { MapList, MapListItem } from "../../../common/models/maps.ts";
import { getBaseUrl } from "../util/getApi.ts";
import { fetchJsonWithRetry } from "../util/fetchRetry.ts";

/** The first page, already fetched by the route loader for `path`. */
export interface InitialMapList { path: string; page: MapList }

interface State {
  path: string;
  items: MapListItem[];
  nextCursor: string | null;
  computedAt: number | null;
  error: boolean;
}

const fromPage = (path: string, page: MapList): State => ({
  path, items: page.items, nextCursor: page.nextCursor, computedAt: page.computedAt, error: false,
});

/**
 * The map list for `path`, a page at a time. While another `path` loads the
 * previous rows stay, with `loading` set; answers for an old path are dropped.
 */
export function useMapList(path: string, initial: InitialMapList | null) {
  const [state, setState] = useState<State>(() =>
    initial ? fromPage(initial.path, initial.page) : { path: "", items: [], nextCursor: null, computedAt: null, error: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const settled = state.path === path;
  const current = useRef(path);

  useEffect(() => { current.current = path; }, [path]);

  useEffect(() => {
    if (settled) return;
    const controller = new AbortController();
    fetchJsonWithRetry<MapList>(`${getBaseUrl()}${path}`, { signal: controller.signal })
      .then((page) => setState(fromPage(path, page)))
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error("Error fetching the map list:", err);
        setState({ path, items: [], nextCursor: null, computedAt: null, error: true });
      });
    return () => controller.abort();
  }, [path, settled]);

  const loadMore = async () => {
    const { nextCursor } = state;
    if (!settled || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchJsonWithRetry<MapList>(`${getBaseUrl()}${path}&cursor=${nextCursor}`);
      if (current.current !== path) return;
      setState((s) => {
        // The report may have been rebuilt between two pages, moving a row across the boundary.
        const seen = new Set(s.items.map((m) => m.id));
        return { ...s, items: [...s.items, ...page.items.filter((m) => !seen.has(m.id))], nextCursor: page.nextCursor };
      });
    } catch (err) {
      console.error("Error fetching more maps:", err);
    } finally {
      setLoadingMore(false);
    }
  };

  return { ...state, loading: !settled, loadingMore, loadMore };
}
