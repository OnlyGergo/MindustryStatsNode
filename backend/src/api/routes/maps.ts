import { Elysia, status, t } from 'elysia';
import { MAP_SORTS, MAP_WINDOWS } from '../../../../common/models/maps.js';
import { getMapDetails, getMapList, getMapOverview, resolveMapId } from '../../repositories/mapStatsRepository.js';
import { IdParam } from '../lib/schemas.js';
import { withCache } from '../middleware/cache.js';

// The collector rebuilds the report hourly, so minutes of cache cost nothing.
const TTL_MS = 600_000;

const Window = t.Optional(t.UnionEnum(MAP_WINDOWS));
const Mode = t.Optional(t.Numeric({ minimum: 0, maximum: 32, multipleOf: 1 }));

/** An IANA zone Postgres can be handed: a real one, and not a bare offset like "+05". */
export function isTimeZone(tz: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** No report yet: the tables exist but the first build hasn't finished. */
const building = () => status(503, { building: true as const });

export const mapRoutes = new Elysia({ prefix: '/api/maps' })
  .get('/overview', async ({ query }) =>
    (await getMapOverview(query.window ?? '7d', query.mode ?? null)) ?? building(), {
    query: t.Object({ window: Window, mode: Mode }, { additionalProperties: false }),
    ...withCache({
      ttlMs: TTL_MS,
      getKey: ({ path, query }) => `${path}:${query.window ?? '7d'}:${query.mode ?? ''}`,
    }),
  })

  .get('/', async ({ query }) =>
    (await getMapList({
      window: query.window ?? '7d',
      gameMode: query.mode ?? null,
      q: (query.q ?? '').trim(),
      sort: query.sort ?? 'player_hours',
      limit: query.limit ?? 50,
      offset: query.cursor ?? 0,
    })) ?? building(), {
    query: t.Object({
      window: Window,
      mode: Mode,
      q: t.Optional(t.String({ maxLength: 200 })),
      sort: t.Optional(t.UnionEnum(MAP_SORTS)),
      limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100, multipleOf: 1 })),
      cursor: t.Optional(t.Numeric({ minimum: 0, maximum: 1_000_000, multipleOf: 1 })),
    }, { additionalProperties: false }),
    ...withCache({ ttlMs: TTL_MS }),
  })

  // Any registry id works: one that isn't its map's canonical id redirects to it.
  .get('/:id', async ({ params, query, set }) => {
    const tz = query.tz ?? 'UTC';
    if (!isTimeZone(tz)) return status(422, { error: 'Unknown timezone' });

    const canonical = await resolveMapId(params.id);
    if (canonical !== null && canonical !== params.id) {
      const search = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined) as [string, string][]);
      set.headers['location'] = `/api/maps/${canonical}${search.size > 0 ? `?${search}` : ''}`;
      return status(302, { id: canonical });
    }
    const details = canonical === null ? null : await getMapDetails(canonical, query.window ?? '7d', tz);
    return details ?? status(404, { error: 'Map not found' });
  }, {
    params: IdParam,
    query: t.Object({ window: Window, tz: t.Optional(t.String({ maxLength: 64 })) }, { additionalProperties: false }),
    ...withCache({
      ttlMs: TTL_MS,
      getKey: ({ path, params, query }) => `${path}:${params.id}:${query.window ?? '7d'}:${query.tz ?? 'UTC'}`,
    }),
  });
