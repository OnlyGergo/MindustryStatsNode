import sequelize from '../config/database.js';
import { QueryTypes } from 'sequelize';
import type { ServerLocation } from '../../../common/models/locations.js';
import { LIVE_MEMBER_SQL } from './canonicalIdentity.js';

/** Every family whose live member has coordinates (written by the collector's city lookup). */
export async function getServerLocations(): Promise<ServerLocation[]> {
    return sequelize.query<ServerLocation>(`
        SELECT lm.canonical_id AS id, s.latitude AS lat, s.longitude AS lon
        FROM (${LIVE_MEMBER_SQL}) lm
        JOIN servers s ON s.id = lm.live_server_id
        WHERE s.latitude IS NOT NULL AND s.longitude IS NOT NULL
        ORDER BY lm.canonical_id
    `, { type: QueryTypes.SELECT });
}
