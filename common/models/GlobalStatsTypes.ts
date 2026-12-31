// Gamemode history, columnar: players[m][t] is modes[m] at timestamps[t].
// One row per (bucket, mode) repeated the mode name thousands of times; this is
// a fraction of the size, small enough to ride along in the SSR page.
export interface GamemodeHistory {
    timestamps: number[];
    modes: string[];
    players: (number | null)[][];
}

// Server share entry - player count per server with group info
export interface ServerShareEntry {
    timestamp: number;
    serverId: number;
    serverGroupId: number;
    serverName: string;
    groupName: string;
    players: number | null;
}

// Gamemode list item
export interface GamemodeInfo {
  registryId: number;
  gamemodeId: number;
  cleanModeName: string;
  serverCount: number;
}

// Network (server group) history, columnar like GamemodeHistory:
// players[n][t] is networks[n] at timestamps[t]. A network's id is null for
// the bucket of servers that belong to no network.
export interface NetworkHistory {
    timestamps: number[];
    networks: NetworkSeries[];
    players: (number | null)[][];
}

export interface NetworkSeries {
    id: number | null;
    /** Colour-stripped display name, unique within one response. */
    name: string;
}
