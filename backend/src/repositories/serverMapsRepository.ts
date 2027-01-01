// The server page's map statistics, last 30 days. The collector precomputes them
// per server family with the map report (collector/internal/repository/mapstats.go).

import sequelize from '../config/database.js';
import { QueryTypes } from 'sequelize';
import { MIN_ROTATION_RETURNS, type ServerMaps, type ServerRotation } from '../../../common/models/maps.js';
import { canonicalOfSql } from './canonicalIdentity.js';

const toRotation = (r: any): ServerRotation => ({
    maps: Number(r.maps),
    topShare: r.top_share == null ? null : Number(r.top_share),
    returnMinutes: Number(r.returns) >= MIN_ROTATION_RETURNS ? Number(r.return_minutes) : null,
});

/** By any member id of the family. */
export async function getServerMaps(serverId: number): Promise<ServerMaps> {
    const [rotation] = await sequelize.query<any>(
        `SELECT * FROM server_rotation WHERE family_id = ${canonicalOfSql()}`,
        { replacements: { serverId }, type: QueryTypes.SELECT },
    );
    return { rotation: rotation ? toRotation(rotation) : null };
}
