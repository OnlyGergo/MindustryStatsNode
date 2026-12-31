/** Approximate (city-level) position of a server family's current address. */
export interface ServerLocation {
    /** Canonical (public) server id. */
    id: number;
    lat: number;
    lon: number;
}
