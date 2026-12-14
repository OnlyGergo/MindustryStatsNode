import { Elysia } from 'elysia';
import { getRecentTimeline, getServerTimeline } from '../../repositories/timelineRepository.js';
import { IdParam, StrictNoQuery } from '../lib/schemas.js';
import { withCache } from '../middleware/cache.js';

/** Newest events per filter group the home page widget gets; it filters client side. */
const RECENT_PER_GROUP = 50;

// Both are keyed on families, so the clearCaches() every merge/unmerge makes
// is what keeps them right; the list itself only moves every refresh.
export const timelineRoutes = new Elysia({ prefix: '/api' })
  .get('/timeline/recent', () => getRecentTimeline(RECENT_PER_GROUP), {
    query: StrictNoQuery,
    ...withCache({ ttlMs: 600_000 }),
  })

  .get('/servers/:id/timeline', ({ params }) => getServerTimeline(params.id), {
    params: IdParam,
    query: StrictNoQuery,
    ...withCache({
      ttlMs: 600_000,
      getKey: ({ path, params }) => `${path}:${params.id}`,
    }),
  });
