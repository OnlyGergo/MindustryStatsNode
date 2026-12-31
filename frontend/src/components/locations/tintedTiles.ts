import type * as Leaflet from "leaflet";
import { cssToken } from "../../util/themeColors.ts";

const TILE_SIZE = 256;

/** Fills the whole tile with `colour` through a canvas blend mode. */
function blend(ctx: CanvasRenderingContext2D, mode: GlobalCompositeOperation, colour: string) {
  ctx.globalCompositeOperation = mode;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, TILE_SIZE, TILE_SIZE);
}

/**
 * The standard OpenStreetMap tiles as a duotone of the theme: greyscale,
 * inverted, then black mapped to --bg and white to --tx. Each tile is tinted
 * once on a canvas, which pans and zooms far cheaper than a CSS filter over
 * the whole map. `redraw()` picks up a changed theme.
 */
export function tintedTileLayer(L: typeof Leaflet, container: HTMLElement): Leaflet.GridLayer {
  const images = new WeakMap<HTMLElement, HTMLImageElement>();

  const TintedTiles = L.GridLayer.extend({
    createTile(coords: Leaflet.Coords, done: Leaflet.DoneCallback) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = TILE_SIZE;

      const img = new Image(TILE_SIZE, TILE_SIZE);
      images.set(canvas, img);
      // OSM's tile policy wants a Referer; don't depend on the page's own policy.
      img.referrerPolicy = "strict-origin-when-cross-origin";
      img.onload = () => {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, TILE_SIZE, TILE_SIZE);
          blend(ctx, "saturation", "white");
          blend(ctx, "difference", "white");
          blend(ctx, "multiply", cssToken(container, "tx"));
          blend(ctx, "screen", cssToken(container, "bg"));
        }
        done(undefined, canvas);
      };
      img.onerror = () => done(new Error("Tile failed to load"), canvas);
      img.src = `https://tile.openstreetmap.org/${coords.z}/${coords.x}/${coords.y}.png`;
      return canvas;
    },
  }) as unknown as new (options: Leaflet.GridLayerOptions) => Leaflet.GridLayer;

  const layer = new TintedTiles({
    tileSize: TILE_SIZE,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
  });
  // Cancel downloads for tiles that were panned or zoomed away.
  layer.on("tileunload", ({ tile }: Leaflet.TileEvent) => {
    const img = images.get(tile);
    if (!img || img.complete) return;
    img.onload = img.onerror = null;
    img.src = "";
  });
  return layer;
}
