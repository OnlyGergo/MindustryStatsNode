/**
 * How old a server's last sample may be for it to still count as online: three
 * missed polls. Nothing marks a server offline while its collector is down, so
 * without this its last state would stay on the site. Longer than
 * CURRENT_DATA_FRESH_THRESHOLD, which is a single poll interval and would make
 * healthy servers flicker.
 */
export const ONLINE_MAX_AGE_MINUTES = 15;

/** SQL condition on a server_current alias: its sample is recent enough to describe now. */
export const recentSampleSql = (alias: string): string =>
    `${alias}.timestamp > NOW() - INTERVAL '${ONLINE_MAX_AGE_MINUTES} minutes'`;

/** The same rule for a row already read. */
export function isOnlineNow(online: boolean | null | undefined, timestamp: Date | string | null | undefined, now = Date.now()): boolean {
    return online === true && timestamp != null
        && new Date(timestamp).getTime() > now - ONLINE_MAX_AGE_MINUTES * 60_000;
}
