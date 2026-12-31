/** What the canvas shows: tiles for files, only the relevant lines, or complete files. */
export type Level = "system" | "snippets" | "code";

export const LEVELS: readonly Level[] = ["system", "snippets", "code"];

/** Sizes in the units of a level. */
export interface LevelStyle {
  cardWidth: number;
  externalWidth: number;
  folder: { padding: number; header: number; labelX: number; labelSize: number };
  nodeGap: number;
  layerGap: number;
  edgeWidth: number;
  edgeLabel: { size: number; padding: number; height: number };
  /** Callouts are in a gutter on the right of the code. */
  gutter: number;
  calloutX: number;
  calloutGap: number;
  rowHeight: number;
}

export const STYLES: Record<Level, LevelStyle> = {
  system: {
    ...{ cardWidth: 208, externalWidth: 208, nodeGap: 18, layerGap: 18, edgeWidth: 1.4 },
    folder: { padding: 7, header: 26, labelX: 10, labelSize: 12.5 },
    edgeLabel: { size: 12, padding: 6, height: 18 },
    ...{ gutter: 0, calloutX: 0, calloutGap: 0, rowHeight: 0 },
  },
  snippets: {
    ...{ cardWidth: 1300, externalWidth: 620, nodeGap: 110, layerGap: 240, edgeWidth: 4 },
    folder: { padding: 50, header: 64, labelX: 30, labelSize: 28 },
    edgeLabel: { size: 17, padding: 12, height: 28 },
    ...{ gutter: 470, calloutX: 46, calloutGap: 10, rowHeight: 28 },
  },
  code: {
    ...{ cardWidth: 880, externalWidth: 420, nodeGap: 80, layerGap: 170, edgeWidth: 2 },
    folder: { padding: 36, header: 40, labelX: 22, labelSize: 17 },
    edgeLabel: { size: 11, padding: 8, height: 18 },
    ...{ gutter: 340, calloutX: 30, calloutGap: 4, rowHeight: 20 },
  },
};

/**
 * Zooming is continuous. At zoom 1, System tiles have their natural size. Each level covers a band
 * of the zoom and is drawn in its own units, so that text stays readable in the whole band.
 */
const BANDS: Record<Level, [min: number, max: number]> = {
  system: [0.25, 1.3],
  snippets: [1.3, 1.8],
  code: [1.8, 5],
};
const ZOOM_AT_NATURAL_SIZE: Record<Level, number> = {
  system: 1,
  snippets: 1.3 / 0.6,
  code: 1.8 / 0.9,
};

export function toZoom(level: Level, scale: number): number {
  return scale * ZOOM_AT_NATURAL_SIZE[level];
}

export function toScale(level: Level, zoom: number): number {
  return zoom / ZOOM_AT_NATURAL_SIZE[level];
}

export function levelAt(zoom: number): Level {
  return LEVELS.find((level) => zoom < BANDS[level][1]) ?? "code";
}

/** The scales at which a level is shown. The upper end already belongs to the next level. */
export function scaleRange(level: Level): [min: number, max: number] {
  const [min, max] = BANDS[level];
  return [toScale(level, min), toScale(level, max) * 0.999];
}

export function clampZoom(zoom: number): number {
  return Math.min(Math.max(zoom, BANDS.system[0]), BANDS.code[1]);
}

export function nextLevel(level: Level): Level | undefined {
  return LEVELS[LEVELS.indexOf(level) + 1];
}
