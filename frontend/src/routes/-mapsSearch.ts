import { MAP_SORTS, MAP_WINDOWS } from '../../../common/models/maps';
import type { MapSort, MapWindow } from '../../../common/models/maps';

/**
 * View state of the /maps section, shared by its sidebar and pages. The names
 * stay clear of `_browse`'s (`q`, `sort`), which would otherwise be picked up
 * from a server page's URL on the way here.
 */
export interface MapsSearch {
  window: MapWindow;
  /** Base game mode; -1 = all. */
  mode: number;
  find: string;
  by: MapSort;
  /** Phones only, on /maps: show the map list instead of the overview. */
  list: boolean;
}

export const MAPS_SEARCH_DEFAULTS: MapsSearch = { window: '7d', mode: -1, find: '', by: 'player_hours', list: false };

/** Carried along by every link inside /maps; `list` stays with the page it was set on. */
export const MAPS_SEARCH_KEYS: (keyof MapsSearch)[] = ['window', 'mode', 'find', 'by'];

const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback: T): T =>
  list.includes(value as T) ? (value as T) : fallback;

/** Tolerant: anything unrecognised falls back to the default, never throws. */
export const parseMapsSearch = (input: Partial<Record<keyof MapsSearch, unknown>>): MapsSearch => {
  const d = MAPS_SEARCH_DEFAULTS;
  const mode = Number(input.mode ?? d.mode);
  return {
    window: oneOf(MAP_WINDOWS, input.window, d.window),
    mode: Number.isInteger(mode) && mode >= 0 && mode <= 32 ? mode : d.mode,
    find: typeof input.find === 'string' || typeof input.find === 'number' ? String(input.find).trim().slice(0, 200) : d.find,
    by: oneOf(MAP_SORTS, input.by, d.by),
    list: input.list === true || input.list === 'true',
  };
};

export const mapOverviewPath = ({ window, mode }: Pick<MapsSearch, 'window' | 'mode'>): string =>
  `/api/maps/overview?window=${window}${mode >= 0 ? `&mode=${mode}` : ''}`;

/** First page of the sidebar list; further pages add `&cursor=`. */
export const mapListPath = ({ window, mode, find, by }: Omit<MapsSearch, 'list'>): string =>
  `/api/maps?window=${window}&sort=${by}${mode >= 0 ? `&mode=${mode}` : ''}${find ? `&q=${encodeURIComponent(find)}` : ''}`;
