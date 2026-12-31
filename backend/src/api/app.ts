import { Elysia } from 'elysia';
import { createLogger } from '../logger.js';
import { authPlugin } from './auth/plugin.js';
import { authRoutes } from './routes/auth.js';
import { metaRoutes } from './routes/meta.js';
import { healthRoutes } from './routes/health.js';
import { serverRoutes } from './routes/servers.js';
import { reviewRoutes } from './routes/reviews.js';
import { networkRoutes } from './routes/networks.js';
import { globalRoutes } from './routes/global.js';
import { leaderboardRoutes } from './routes/leaderboard.js';
import { gamemodeRoutes } from './routes/gamemodes.js';
import { serverListRoutes } from './routes/serverLists.js';
import { adminRoutes } from './routes/admin.js';
import { ownerRoutes } from './routes/owner.js';
import { uploadRoutes } from './routes/uploads.js';
import { timelineRoutes } from './routes/timeline.js';
import { locationRoutes } from './routes/locations.js';
import { mapRoutes } from './routes/maps.js';

const logger = createLogger('Api');

// Elysia's own outcomes (422 validation, 404, malformed body) already carry a
// sensible response, so only genuinely unexpected throws are turned into a 500.
const PASS_THROUGH = new Set<string | number>(['VALIDATION', 'NOT_FOUND', 'PARSE']);

/**
 * The API surface on its own — routes and error handling, no transport concerns.
 * Kept free of CORS/static/SSR/listen (those live in WebServer.ts) so it stays a
 * plain value whose type Eden Treaty can consume from the frontend.
 */
export const api = new Elysia({ name: 'api' })
  .onError({ as: 'global' }, ({ code, error, set }) => {
    // A numeric code is a deliberately thrown `status(...)` (e.g. requireOrigin's 403).
    if (PASS_THROUGH.has(code) || typeof code === 'number') return;
    logger.error(`Unhandled API error [${code}]:`, error);
    set.status = 500;
    return { error: 'Internal server error' };
  })
  .use(authPlugin)
  .use(authRoutes)
  .use(metaRoutes)
  .use(healthRoutes)
  .use(serverRoutes)
  .use(reviewRoutes)
  .use(networkRoutes)
  .use(globalRoutes)
  .use(leaderboardRoutes)
  .use(gamemodeRoutes)
  .use(serverListRoutes)
  .use(adminRoutes)
  .use(ownerRoutes)
  .use(uploadRoutes)
  .use(timelineRoutes)
  .use(locationRoutes)
  .use(mapRoutes);

export type Api = typeof api;
