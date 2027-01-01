// The server page's map statistics, last 30 days. The collector precomputes them
// per server family with the map report (collector/internal/repository/mapstats.go).

import sequelize from '../config/database.js';
import { QueryTypes } from 'sequelize';
import { MIN_ROTATION_RETURNS, type ServerMapRow, type ServerMaps, type ServerRotation } from '../../../common/models/maps.js';
import { canonicalOfSql } from './canonicalIdentity.js';
import { toKept } from './mapStatsRepository.js';

const toRotation = (r: any): ServerRotation => ({
    maps: Number(r.maps),
    topShare: r.top_share == null ? null : Number(r.top_share),
    returnMinutes: Number(r.returns) >= MIN_ROTATION_RETURNS ? Number(r.return_minutes) : null,
});

const toRow = (r: any): ServerMapRow => ({
    id: Number(r.id),
    name: r.name,
    gameMode: Number(r.game_mode),
    linked: r.linked,
    playerHours: Number(r.player_hours),
    avgPlayers: Number(r.player_hours) / Number(r.online_hours),
    vsUsual: r.vs_usual == null ? null : Number(r.vs_usual) - 1,
    sessions: Number(r.sessions),
    medianMinutes: r.median_minutes == null ? null : Number(r.median_minutes),
    kept: toKept(r),
});

/** By any member id of the family. */
export async function getServerMaps(serverId: number): Promise<ServerMaps> {
    const options = { replacements: { serverId }, type: QueryTypes.SELECT } as const;
    const [[rotation], maps] = await Promise.all([
        sequelize.query<any>(`SELECT * FROM server_rotation WHERE family_id = ${canonicalOfSql()}`, options),
        sequelize.query<any>(`
            SELECT s.canonical_map_id AS id, r.map_name AS name, r.game_mode, s.player_hours, s.online_hours,
                   s.vs_usual, s.sessions, s.median_minutes, s.kept_ratio, s.kept_changes,
                   EXISTS (SELECT 1 FROM map_stats m
                           WHERE m.canonical_map_id = s.canonical_map_id AND m.window_key = 'all') AS linked
            FROM server_map_stats s
            JOIN server_maps_registry r ON r.id = s.canonical_map_id
            WHERE s.family_id = ${canonicalOfSql()}
            ORDER BY s.player_hours DESC, s.online_hours DESC, s.canonical_map_id`, options),
    ]);
    return { rotation: rotation ? toRotation(rotation) : null, maps: maps.map(toRow) };
}
