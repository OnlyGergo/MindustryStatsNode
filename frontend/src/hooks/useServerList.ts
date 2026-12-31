import {useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import {getRouteApi, useNavigate} from '@tanstack/react-router';
import {ServerListItem} from '../../../common/models/serverData';
import {removeColors} from '../util/mindustry';
import type {BrowseSearch} from '../routes/-browseSearch';

// NOTE: Sort/filter/group preferences live in the `_browse` route's search params
// (see routes/-browseSearch.ts), so they survive navigation and reloads and
// render correctly during SSR. This hook derives the displayed list from
// `rawServers` (already fetched by `useApi`/the route loader) and does no
// network fetching of its own.

const browseRoute = getRouteApi('/_browse');

export type SortCriteria = 'playerCount' | 'ping' | 'name' | 'rating';
export type SortDirection = 'asc' | 'desc';

/** One network's servers, in display order. An array keeps the order explicit --
 * a Record would silently reorder integer-like group names. */
export interface ServerGroupEntry {
  name: string;
  servers: ServerListItem[];
}

export interface SortOption {
  key: SortCriteria;
  /** Short label for the trigger button + menu row, e.g. 'Players' */
  label: string;
  /** Direction applied when the user switches TO this criteria */
  defaultDirection: SortDirection;
  /** Human wording for each direction, e.g. { asc: 'Fewest first', desc: 'Most first' } */
  directionLabels: Record<SortDirection, string>;
  /** One-line explanation of the value used when the list is ungrouped */
  serverHint: string;
  /** One-line explanation of how the value is aggregated when grouped */
  groupHint: string;
  /** Value for a single server row. `null` means "unknown", which always sorts last. */
  getValue: (server: ServerListItem) => number | string | null;
  /** Aggregated value for a whole group (network). `null` means "unknown", which always sorts last. */
  getGroupValue: (servers: ServerListItem[], groupName: string) => number | string | null;
}

const getServerDisplayName = (server: ServerListItem): string => {
  const cleaned = removeColors(server.currentData?.serverName ?? null)?.trim();
  return cleaned ? cleaned : server.name;
};

export const SORT_OPTIONS: SortOption[] = [
  {
    key: 'playerCount',
    label: 'Players',
    defaultDirection: 'desc',
    directionLabels: { desc: 'Most players first', asc: 'Fewest players first' },
    serverHint: 'Players on each server',
    groupHint: 'Total players per network (hubs excluded)',
    getValue: (server) => server.online ? (server.currentData?.players ?? 0) : 0,
    getGroupValue: (servers) => servers.reduce(
      (sum, server) => sum + (server.online && !server.aggregateExclude ? (server.currentData?.players ?? 0) : 0),
      0
    )
  },
  {
    key: 'ping',
    label: 'Ping',
    defaultDirection: 'asc',
    directionLabels: { asc: 'Lowest ping first', desc: 'Highest ping first' },
    serverHint: 'Ping of each server',
    groupHint: 'Average ping of a network’s online servers',
    getValue: (server) => server.online && typeof server.currentData?.ping === 'number'
      ? server.currentData.ping
      : null,
    getGroupValue: (servers) => {
      let total = 0;
      let counted = 0;
      servers.forEach(server => {
        const ping = server.currentData?.ping;
        if (server.online && typeof ping === 'number') {
          total += ping;
          counted += 1;
        }
      });
      return counted === 0 ? null : total / counted;
    }
  },
  {
    key: 'name',
    label: 'Name',
    defaultDirection: 'asc',
    directionLabels: { asc: 'A to Z', desc: 'Z to A' },
    serverHint: 'Server name',
    groupHint: 'Network name',
    getValue: (server) => getServerDisplayName(server),
    getGroupValue: (_servers, groupName) => groupName
  },
  {
    key: 'rating',
    label: 'Rating',
    defaultDirection: 'desc',
    directionLabels: { desc: 'Top rated first', asc: 'Lowest rated first' },
    serverHint: 'Review score (weighted by number of reviews)',
    groupHint: 'Best-rated server in each network',
    // Bayesian score, not the raw average: sorting on a raw 5.0 average from
    // one review would rank it above an established server with hundreds of
    // consistently-4-star reviews. Unrated servers are null, which the
    // shared compareSortValues logic below always sinks to the bottom.
    getValue: (server) => server.ratingScore ?? null,
    getGroupValue: (servers) => servers.reduce(
      (best: number | null, server) =>
        server.ratingScore != null && (best === null || server.ratingScore > best) ? server.ratingScore : best,
      null
    )
  }
];

const compareNumbers = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);
const compareStrings = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

const compareValues = (a: number | string, b: number | string): number => {
  if (typeof a === 'number' && typeof b === 'number') return compareNumbers(a, b);
  if (typeof a === 'string' && typeof b === 'string') return compareStrings(a, b);
  return compareStrings(String(a), String(b));
};

// Direction only ever flips entries we actually have a value for, so a server
// with an unknown ping sinks to the bottom of "lowest ping first" and of
// "highest ping first" alike, instead of counting as the largest ping.
const compareSortValues = (
  a: number | string | null,
  b: number | string | null,
  direction: SortDirection
): number => {
  if (a === null || b === null) {
    if (a === b) return 0;
    return a === null ? 1 : -1;
  }

  const comparison = compareValues(a, b);
  return direction === 'desc' ? -comparison : comparison;
};

const makeServerComparator = (sortOption: SortOption, direction: SortDirection) =>
  (a: ServerListItem, b: ServerListItem): number => {
    if (a.online !== b.online) return a.online ? -1 : 1;

    const comparison = compareSortValues(sortOption.getValue(a), sortOption.getValue(b), direction);
    if (comparison !== 0) return comparison;

    return compareNumbers(a.id, b.id);
  };

const makeGroupComparator = (sortOption: SortOption, direction: SortDirection) =>
  (a: [string, ServerListItem[]], b: [string, ServerListItem[]]): number => {
    const aHasOnline = a[1].some(server => server.online);
    const bHasOnline = b[1].some(server => server.online);
    if (aHasOnline !== bHasOnline) return aHasOnline ? -1 : 1;

    const comparison = compareSortValues(
      sortOption.getGroupValue(a[1], a[0]),
      sortOption.getGroupValue(b[1], b[0]),
      direction
    );
    if (comparison !== 0) return comparison;

    return compareStrings(a[0], b[0]);
  };

export const useServerList = (rawServers: ServerListItem[]) => {
  const { q, sort: sortCriteria, dir: sortDirection, grouped: isGrouped, inactive, hubs: showHubs } = browseRoute.useSearch();
  const hideInactiveEnabled = !inactive;
  const navigate = useNavigate();

  const patchSearch = (patch: Partial<BrowseSearch>) => {
    void navigate({ to: '.', search: (prev) => ({ ...prev, ...patch }), replace: true });
  };

  // Local input state keeps typing instant; the URL is written debounced.
  const [searchTerm, setSearchInput] = useState<string>(q);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWritten = useRef<string>(q);

  useEffect(() => {
    // `q` changed from outside (Back/Forward, a link): resync, unless it's our own write
    // or the user is mid-debounce.
    if (q === lastWritten.current || timer.current !== null) return;
    lastWritten.current = q;
    setSearchInput(q);
  }, [q]);

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  const setSearchTerm = (value: string) => {
    setSearchInput(value);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const next = value.trim().slice(0, 200);
      lastWritten.current = next;
      patchSearch({ q: next });
    }, 300);
  };

  // The input updates at once; the (re-)filtered list renders at low priority, so
  // typing stays responsive on a phone even while hundreds of rows re-render.
  const filterTerm = useDeferredValue(searchTerm);

  const processedData = useMemo(() => {
    if (!rawServers || !Array.isArray(rawServers)) {
      return { serverGroups: [] as ServerGroupEntry[], flatServers: [] as ServerListItem[] };
    }

    // Step 1: Apply search filter
    const searchLower = filterTerm.toLowerCase();
    let filteredServers = rawServers.filter(server => {
      if (!searchLower) return true;

      return (
        server.name.toLowerCase().includes(searchLower) ||
        server.currentData?.serverName?.toLowerCase().includes(searchLower) ||
        server.currentData?.description?.toLowerCase().includes(searchLower) ||
        server.currentData?.mapName?.toLowerCase().includes(searchLower) ||
        `${server.host}:${server.port}`.includes(searchLower)
      );
    });

    // Step 2: Apply hide inactive filter
    if (hideInactiveEnabled) {
      const oneWeekAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
      filteredServers = filteredServers.filter(server => {
        if (server.online) return true;
        // lastSeen arrives as an ISO string, whatever the type says; compared raw
        // against a number it was never greater, so every offline server was hidden.
        return server.lastSeen != null && new Date(server.lastSeen).getTime() > oneWeekAgo;
      });
    }

    // Hubs are only hidden here: network pages and the header counts keep them.
    if (!showHubs) {
      filteredServers = filteredServers.filter(server => !server.aggregateExclude);
    }

    // Step 3: Sort (and group) using the selected criteria/direction
    const sortOption = SORT_OPTIONS.find(option => option.key === sortCriteria) ?? SORT_OPTIONS[0];
    const serverComparator = makeServerComparator(sortOption, sortDirection);

    if (isGrouped) {
      const groups: Record<string, ServerListItem[]> = {};
      filteredServers.forEach(server => {
        if (!groups[server.name]) {
          groups[server.name] = [];
        }
        groups[server.name].push(server);
      });

      Object.values(groups).forEach(members => members.sort(serverComparator));

      const groupComparator = makeGroupComparator(sortOption, sortDirection);
      const sortedGroups: ServerGroupEntry[] = Object.entries(groups)
        .sort(groupComparator)
        .map(([name, servers]) => ({ name, servers }));

      return { serverGroups: sortedGroups, flatServers: [] as ServerListItem[] };
    } else {
      return { serverGroups: [] as ServerGroupEntry[], flatServers: [...filteredServers].sort(serverComparator) };
    }
  }, [rawServers, filterTerm, isGrouped, hideInactiveEnabled, showHubs, sortCriteria, sortDirection]);

  const toggleGrouping = () => patchSearch({ grouped: !isGrouped });
  const toggleHideInactive = () => patchSearch({ inactive: hideInactiveEnabled });
  const toggleHubs = () => patchSearch({ hubs: !showHubs });

  const handleSortChange = (criteria: SortCriteria, direction?: SortDirection) => {
    if (direction) {
      patchSearch({ sort: criteria, dir: direction });
    } else if (criteria === sortCriteria) {
      // Toggle direction if same criteria selected
      patchSearch({ sort: criteria, dir: sortDirection === 'asc' ? 'desc' : 'asc' });
    } else {
      // Default direction for new criteria
      const newOption = SORT_OPTIONS.find(option => option.key === criteria);
      patchSearch({ sort: criteria, dir: newOption ? newOption.defaultDirection : 'desc' });
    }
  };

  return {
    // Processed data
    serverGroups: processedData.serverGroups,
    flatServers: processedData.flatServers,

    // State
    searchTerm,
    isGrouped,
    hideInactiveEnabled,
    showHubs,
    sortCriteria,
    sortDirection,

    // Actions
    setSearchTerm,
    toggleGrouping,
    toggleHideInactive,
    toggleHubs,
    handleSortChange,

    // Constants
    sortOptions: SORT_OPTIONS
  };
};
