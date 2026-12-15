import sequelize from '../config/database.js';
import { QueryTypes } from 'sequelize';
import type { TimelineEvent } from '../../../common/models/timeline.js';
import { canonicalOfSql } from './canonicalIdentity.js';
import { buildTimeline, type PresenceSpan } from './serverTimeline.js';

/**
 * serverlist_presence spans with each address resolved to the server row
 * discovery made for it (a live row over a retired one), and so to its family.
 * `where` sees that resolution as `m`.
 */
function spansSql(where?: string): string {
    return `
        SELECT p.host, p.port, p.group_name, p.added_at, p.removed_at,
               COALESCE(NULLIF(sl.display_name, ''), sl.name) AS list,
               m.server_id, m.canonical_id
        FROM serverlist_presence p
        JOIN serverlists sl ON sl.id = p.serverlist_id
        LEFT JOIN LATERAL (
            SELECT s.id AS server_id, sc.canonical_id
            FROM servers s
            JOIN server_canonical sc ON sc.server_id = s.id
            WHERE s.host = p.host AND s.port = p.port
            ORDER BY (s.retired_at IS NULL) DESC, s.id DESC
            LIMIT 1
        ) m ON TRUE
        ${where ? `WHERE ${where}` : ''}
    `;
}

/**
 * Display name per family: the current MOTD name of any member, the root's
 * server group otherwise (what the server list shows).
 */
async function familyNames(canonicalIds: number[]): Promise<Map<number, string | null>> {
    if (canonicalIds.length === 0) return new Map();
    const rows: any[] = await sequelize.query(`
        SELECT root.id AS canonical_id, COALESCE(NULLIF(mo.server_name, ''), sg.name) AS name
        FROM servers root
        LEFT JOIN server_groups sg ON sg.id = root.server_group_id
        LEFT JOIN LATERAL (
            SELECT r.server_name
            FROM server_canonical scm
            JOIN server_motds_history h ON h.server_id = scm.server_id AND h.valid_to IS NULL
            JOIN server_motds_registry r ON r.id = h.motd_id
            WHERE scm.canonical_id = root.id
            ORDER BY h.valid_from DESC
            LIMIT 1
        ) mo ON TRUE
        WHERE root.id IN (:ids)
    `, { replacements: { ids: canonicalIds }, type: QueryTypes.SELECT });
    return new Map(rows.map((r) => [Number(r.canonical_id), r.name ?? null]));
}

function toSpan(r: any): PresenceSpan {
    return {
        host: r.host,
        port: Number(r.port),
        serverId: r.server_id == null ? null : Number(r.server_id),
        canonicalId: r.canonical_id == null ? null : Number(r.canonical_id),
        list: r.list ?? null,
        groupName: r.group_name ?? null,
        addedAt: new Date(r.added_at).getTime(),
        removedAt: r.removed_at == null ? null : new Date(r.removed_at).getTime(),
    };
}

async function timelineOf(where: string | undefined, replacements: Record<string, unknown>): Promise<TimelineEvent[]> {
    const rows: any[] = await sequelize.query(spansSql(where), { replacements, type: QueryTypes.SELECT });
    const spans = rows.map(toSpan);
    const ids = [...new Set(spans.map((s) => s.canonicalId).filter((id): id is number => id != null))];
    return buildTimeline(spans, await familyNames(ids));
}

/**
 * The newest `perGroup` events of each /history page filter (added + re-added,
 * removed, address changed) across every server, newest first. Per group, not
 * overall: address changes are rare enough that the newest N of everything
 * would often hold none.
 */
export async function getRecentTimeline(perGroup: number): Promise<TimelineEvent[]> {
    const counts = new Map<string, number>();
    const group = (e: TimelineEvent) => (e.kind === 'readded' ? 'added' : e.kind);
    return (await timelineOf(undefined, {})).filter((e) => {
        const n = counts.get(group(e)) ?? 0;
        counts.set(group(e), n + 1);
        return n < perGroup;
    });
}

/** Every event of one server family, newest first. Any member id works. */
export async function getServerTimeline(serverId: number): Promise<TimelineEvent[]> {
    return timelineOf(`m.canonical_id = ${canonicalOfSql(':serverId')}`, { serverId });
}
