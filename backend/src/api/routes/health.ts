import { Elysia } from 'elysia';
import sequelize from '../../config/database.js';
import userSequelize from '../../config/userDatabase.js';
import { createLogger } from '../../logger.js';
import { StrictNoQuery } from '../lib/schemas.js';

const logger = createLogger('Health');

/**
 * Liveness for the container's HEALTHCHECK: the server answers and both database
 * connections work. Whether rows are still being inserted is the collector's own
 * check (`collector healthcheck`), so a stopped collector never marks the site
 * itself unhealthy. The body stays bare because the route is public.
 */
export const healthRoutes = new Elysia()
  .get('/api/health', async ({ set, status }) => {
    set.headers['Cache-Control'] = 'no-store';
    try {
      await Promise.all([sequelize.query('SELECT 1'), userSequelize.query('SELECT 1')]);
      return { status: 'ok' };
    } catch (error) {
      logger.error('Health check failed:', error);
      return status(503, { status: 'unavailable' });
    }
  }, { query: StrictNoQuery });
