import { create, createSvg } from "../dom";
import { type Bundle, drawArrowHeads, drawEdge, drawLabel, placeLabels } from "./edges";
import type { Point, Rect } from "./geometry";
import { type LevelStyle, STYLES } from "./levels";
import type { Folder } from "./model";
import { type Obstacle, SOLID } from "./placement";
import type { Scene } from "./scene";
import type { Unit } from "./units";

const TILE_RADIUS = 6;
const FOLDER_RADIUS = 28;

/** Draws what surrounds and connects the files: folders below them, labels above them. */
export function paint(scene: Scene, bundles: Bundle[], folders: Folder[]): void {
  const { level, root, layout, units } = scene;
  const style = STYLES[level];
  const lines = bundles.map((bundle) => {
    const { points = [], labels = [] } = layout.edges.get(bundle.id) ?? {};
    return { bundle, labels, points: attach(points, bundle, units) };
  });
  const obstacles = level === "system" ? listObstacles(scene, style) : [];
  const labels = lines.flatMap(({ bundle, points, labels: [reserved] }) =>
    level === "system"
      ? placeLabels(bundle, points, style, obstacles)
      : reserved
        ? [{ links: bundle.links, rect: reserved }]
        : [],
  );
  const edges = createSvg(
    ...(["svg", { class: "edges", width: layout.width, height: layout.height }] as const),
    drawArrowHeads(level),
    ...lines.map(({ bundle, points }) => drawEdge(bundle, points, level, style)),
  );
  root.prepend(...folders.flatMap((folder) => drawFolder(folder, scene, 0)), edges);
  root.append(...labels.map(({ links, rect }) => drawLabel(links, rect, style)));
}

/** Extends a line across the callouts to the code. The layout only knows the unit as a whole. */
function attach(points: Point[], { links }: Bundle, units: Map<string, Unit>): Point[] {
  const [start, end] = [points[0], points.at(-1)];
  const [link] = links;
  if (!start || !end || !link) return points;
  return [
    ...reachCard(start, units.get(link.source.node)),
    ...points,
    ...reachCard(end, units.get(link.target.node)),
  ];
}

function reachCard({ x, y }: Point, unit: Unit | undefined): Point[] {
  const edge = unit ? unit.x + unit.card.width : x;
  return x > edge ? [{ x: edge, y }] : [];
}

/** Folder labels may be covered if there is no better place, tiles must not. */
function listObstacles({ units, layout }: Scene, { folder }: LevelStyle): Obstacle[] {
  const margin = 4;
  const tiles = [...units.values()].map(({ x, y, width, height }) => ({
    ...{ x: x - margin, y: y - margin, weight: SOLID },
    ...{ width: width + 2 * margin, height: height + 2 * margin },
  }));
  const labels = [...layout.folders.values()].map(({ x, y, width }) => ({
    ...{ x, y, width: width / 2, height: folder.header, weight: 0.3 },
  }));
  return [...tiles, ...labels];
}

function drawFolder(folder: Folder, scene: Scene, depth: number): HTMLElement[] {
  const rect = scene.layout.folders.get(folder.id);
  if (!rect) return [];
  const style = STYLES[scene.level].folder;
  const label = create("div", "folder-label", folder.label);
  Object.assign(label.style, {
    ...{ left: `${style.labelX}px`, right: `${style.labelX}px`, fontSize: `${style.labelSize}px` },
    lineHeight: `${style.header + style.padding}px`,
  });
  const box = create("div", `folder depth-${Math.min(depth, 2)}`, label);
  box.classList.toggle("external", folder.external);
  box.dataset.folder = folder.id;
  box.title = folder.label;
  // At System level the corners of nested boxes are concentric.
  const isTight = scene.level === "system";
  const radius = isTight ? TILE_RADIUS + style.padding * nesting(folder) : FOLDER_RADIUS;
  box.style.borderRadius = `${radius}px`;
  setRect(box, rect);
  return [box, ...folder.folders.flatMap((child) => drawFolder(child, scene, depth + 1))];
}

function nesting({ folders }: Folder): number {
  return 1 + Math.max(0, ...folders.map(nesting));
}

function setRect({ style }: HTMLElement, { x, y, width, height }: Rect): void {
  Object.assign(style, {
    ...{ left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` },
  });
}
