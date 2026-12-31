import { Elysia } from 'elysia';
import { getServerLocations } from '../../repositories/locationRepository.js';
import { StrictNoQuery } from '../lib/schemas.js';
import { withCache } from '../middleware/cache.js';

// Keyed on families, so the clearCaches() every merge/unmerge makes keeps it right.
export const locationRoutes = new Elysia({ prefix: '/api' })
  .get('/locations', () => getServerLocations(), {
    query: StrictNoQuery,
    ...withCache({ ttlMs: 600_000 }),
  });
