import sequelize from '../../config/database.js';
import { QueryTypes } from 'sequelize';
import { type GamemodeInfo } from '../../../../common/models/GlobalStatsTypes.js';
import { canonicalJoin } from '../canonicalIdentity.js';

interface RawGamemodeListRow {
  id: number;
  game_mode: number;
  clean_name: string;
  server_count: number;
}

/**
 * Get list of all gamemodes with server counts
 */
export async function getGamemodeList(): Promise<GamemodeInfo[]> {
    // One entry per display name, matching how the history chart groups its
    // series.  The old shape grouped on (clean_name, id) and then picked the
    // busiest row per name with DISTINCT ON, which both under-counted servers
    // (only the winning variant's) and handed the client an ID that stood for a
    // single registry row rather than the mode as a whole.  MIN(id) is a stable
    // representative of the family; getServerShareByGamemode expands it again.
    //
    // Counting distinct on canonical_id, not the raw server_id, is what keeps a
    // merged server (two raw ids, one real server) as one entry in the count.
    //
    // `pairs` collapses the history to distinct (server, map) first.  Joining
    // every history row and leaving COUNT(DISTINCT) to sort them all spilled
    // the whole table to disk (~4.5 s on 5M rows vs ~0.3 s this way); the
    // global page's SSR waits on this list.
    const query = `
      WITH pairs AS (
        SELECT DISTINCT server_id, map_id FROM server_maps_history
      )
      SELECT MIN(gr.id) AS id,
        gr.clean_name,
        -- Mode of the representative row, so the icon matches the id handed out.
        (ARRAY_AGG(gr.game_mode ORDER BY gr.id))[1] AS game_mode,
        COUNT(DISTINCT sc.canonical_id) AS server_count
      FROM pairs p
        JOIN server_maps_registry smr ON smr.id = p.map_id
        JOIN gamemode_registry gr ON gr.id = smr.gamemode_id
        ${canonicalJoin('sc', 'p')}
      GROUP BY gr.clean_name
      ORDER BY server_count DESC;
    `;

    const rows = await sequelize.query(query, {
        type: QueryTypes.SELECT
    }) as RawGamemodeListRow[];

    return rows.map(r => {
      return {
        registryId: Number(r.id),
        gamemodeId: Number(r.game_mode),
        cleanModeName: r.clean_name,
        serverCount: Number(r.server_count),
      };
    });
}
