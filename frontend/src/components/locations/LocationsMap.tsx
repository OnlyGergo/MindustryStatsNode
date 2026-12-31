import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import type { ServerListItem } from "../../../../common/models/serverData.ts";
import { THEME_CHANGE_EVENT } from "../../util/themeColors.ts";
import { MindustryText } from "../MindustryText.tsx";
import { tintedTileLayer } from "./tintedTiles.ts";

/** One dot: every server at one coordinate (a datacentre's servers all share it). */
export interface MapPlace {
  key: string;
  lat: number;
  lon: number;
  /** Online first, busiest first. */
  servers: ServerListItem[];
}

/** The opening view. */
const EUROPE: Leaflet.LatLngBoundsLiteral = [[36, -10], [60, 30]];
/** City-level positions: zooming in on streets would only suggest false precision. */
const MAX_ZOOM = 12;

interface MapHandle {
  L: typeof Leaflet;
  map: Leaflet.Map;
  dots: Leaflet.LayerGroup;
  popup: Leaflet.Popup;
  popupEl: HTMLElement;
}

const PlaceServers: React.FC<{ servers: ServerListItem[] }> = ({ servers }) => (
  <>
    <div className="label-caps mb-1">{servers.length === 1 ? "1 server" : `${servers.length} servers`} here</div>
    <ul className="max-h-52 overflow-y-auto divide-y divide-bd">
      {servers.map((s) => (
        <li key={s.id}>
          <Link to="/server/$serverId" params={{ serverId: String(s.id) }} className="flex items-baseline justify-between gap-2 py-1 group">
            <span className="min-w-0 truncate text-tx group-hover:underline">
              <MindustryText text={s.currentData?.serverName || `${s.host}:${s.port}`} />
            </span>
            {s.online
              ? <b className="shrink-0 font-head text-acc" title="Players online">{s.currentData?.players ?? 0}</b>
              : <span className="shrink-0 text-bad text-[11px]">Offline</span>}
          </Link>
        </li>
      ))}
    </ul>
  </>
);

/** OpenStreetMap in the theme's colours with a dot per place. Leaflet needs `window`, so it loads after mount. */
export const LocationsMap: React.FC<{ places: MapPlace[] }> = ({ places }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [handle, setHandle] = useState<MapHandle | null>(null);
  const [failed, setFailed] = useState(false);
  // A new object per click, so clicking a dot again reopens a popup that was closed.
  const [selected, setSelected] = useState<{ key: string } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cleanup: (() => void) | null = null;
    let cancelled = false;

    import("leaflet").then(({ default: L }) => {
      if (cancelled) return;
      const map = L.map(container, { minZoom: 2, maxZoom: MAX_ZOOM, worldCopyJump: true });
      map.attributionControl.setPrefix(false);
      map.fitBounds(EUROPE);
      const tiles = tintedTileLayer(L, container).addTo(map);
      const popupEl = document.createElement("div");
      const popup = L.popup({ minWidth: 220, maxWidth: 220 }).setContent(popupEl);
      setHandle({ L, map, dots: L.layerGroup().addTo(map), popup, popupEl });

      const retint = () => { tiles.redraw(); };
      window.addEventListener(THEME_CHANGE_EVENT, retint);
      const resize = new ResizeObserver(() => map.invalidateSize());
      resize.observe(container);
      cleanup = () => {
        window.removeEventListener(THEME_CHANGE_EVENT, retint);
        resize.disconnect();
        map.remove();
        setHandle(null);
      };
    }).catch((err) => {
      console.error("Error loading the map:", err);
      if (!cancelled) setFailed(true);
    });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  useEffect(() => {
    if (!handle) return;
    const { L, dots } = handle;
    dots.clearLayers();
    for (const place of places) {
      const online = place.servers.some((s) => s.online);
      L.circleMarker([place.lat, place.lon], {
        radius: Math.min(14, 5 + 1.5 * Math.sqrt(place.servers.length - 1)),
        className: online ? "map-dot" : "map-dot map-dot-offline",
      })
        .on("click", () => setSelected({ key: place.key }))
        .addTo(dots);
    }
  }, [handle, places]);

  const place = selected && places.find((p) => p.key === selected.key);

  // Runs after the portal below has filled popupEl, so Leaflet measures the real content.
  useEffect(() => {
    if (!handle || !selected) return;
    const [lat, lon] = selected.key.split(",").map(Number);
    handle.popup.setLatLng([lat, lon]).openOn(handle.map);
  }, [handle, selected]);

  return (
    <div className="relative flex-1 min-h-0 border border-bd rounded-ui overflow-hidden">
      {/* isolate: Leaflet's panes use z-indexes up to 1000, above the site's menus. */}
      <div ref={containerRef} className="osm-map isolate h-full" role="region" aria-label="Map of server locations" />
      {failed && <p className="absolute inset-0 grid place-items-center text-bad text-sm">Failed to load the map</p>}
      {handle && place && createPortal(<PlaceServers servers={place.servers} />, handle.popupEl)}
    </div>
  );
};

export default LocationsMap;
