import type { PlacedLink } from "../../core/guide";
import { create, createSvg } from "../dom";
import type { Point, Rect, Size } from "./geometry";
import type { Level, LevelStyle } from "./levels";
import type { GuideModel } from "./model";
import { type Obstacle, placeLabel } from "./placement";

/** Links drawn as one line. */
export interface Bundle {
  id: string;
  links: PlacedLink[];
}

/** At System level there is one line for all links between two files. */
export function bundleLinks({ guide }: GuideModel, level: Level): Bundle[] {
  if (level !== "system") return guide.links.map((link) => ({ id: link.id, links: [link] }));
  const visible = guide.links.filter(({ source, target }) => source.node !== target.node);
  const bundles = Map.groupBy(visible, ({ source, target }) => `${source.node}\n${target.node}`);
  return [...bundles].map(([id, links]) => ({ id, links }));
}

export function labelSize(text: string, { edgeLabel, edgeWidth }: LevelStyle): Size {
  const context = document.createElement("canvas").getContext("2d");
  if (!context || !text) return { width: 0, height: 0 };
  const { fontFamily } = getComputedStyle(document.body);
  context.font = `${edgeLabel.size}px ${fontFamily}`;
  const width = Math.ceil(context.measureText(text).width) + 2 * (edgeLabel.padding + edgeWidth);
  return { width, height: edgeLabel.height };
}

export function drawArrowHeads(level: Level): SVGElement {
  const head = createSvg("path", { d: "M0 0L10 5L0 10z", fill: "context-stroke" });
  const size = { viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 4, markerHeight: 4 };
  const attributes = { id: `arrow-${level}`, orient: "auto-start-reverse", ...size };
  return createSvg("defs", {}, createSvg("marker", attributes, head));
}

export function drawEdge(
  { links }: Bundle,
  points: Point[],
  level: Level,
  { edgeWidth }: LevelStyle,
): SVGElement {
  const d = roundedPath(points, edgeWidth * 8 + 6);
  const kind = links[0]?.kind ?? "call";
  const line = createSvg("path", {
    ...{ class: "line", d, "stroke-width": edgeWidth, "marker-end": `url(#arrow-${level})` },
    ...(kind === "http" && { "stroke-dasharray": `${edgeWidth * 3.5} ${edgeWidth * 2.5}` }),
  });
  const hitArea = createSvg("path", {
    class: "hit",
    d,
    "stroke-width": Math.max(edgeWidth * 6, 14),
  });
  const edge = createSvg("g", { class: `edge ${kind}` }, line, hitArea);
  edge.dataset.links = joinIds(links);
  return edge;
}

export function drawLabel(links: PlacedLink[], rect: Rect, { edgeLabel }: LevelStyle): HTMLElement {
  const [link] = links;
  const label = create("div", `edge-label ${link?.kind}`, link?.label ?? "");
  label.dataset.links = joinIds(links);
  Object.assign(label.style, {
    ...{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px` },
    ...{ height: `${rect.height}px`, lineHeight: `${rect.height - 2}px` },
    fontSize: `${edgeLabel.size}px`,
  });
  return label;
}

/** Places the labels of a bundle beside its line. Labels without room are left out. */
export function placeLabels(
  { links }: Bundle,
  points: Point[],
  style: LevelStyle,
  obstacles: Obstacle[],
): { links: PlacedLink[]; rect: Rect }[] {
  const byLabel = Map.groupBy(links, ({ label }) => label);
  return [...byLabel].flatMap(([label, labelled]) => {
    const rect = label && placeLabel(points, labelSize(label, style), obstacles);
    if (!rect) return [];
    obstacles.push({ ...rect, weight: 0.8 });
    return [{ links: labelled, rect }];
  });
}

/** Ids contain no spaces. */
export function splitIds(element: HTMLElement | SVGElement): string[] {
  return element.dataset.links?.split(" ") ?? [];
}

function joinIds(links: PlacedLink[]): string {
  return links.map(({ id }) => id).join(" ");
}

function roundedPath(points: Point[], radius: number): string {
  const [start, ...rest] = points;
  if (!start) return "";
  const corners = rest.map((corner, i) => {
    const next = rest[i + 1];
    if (!next) return `L${corner.x} ${corner.y}`;
    const from = towards(corner, points[i] ?? corner, radius);
    const to = towards(corner, next, radius);
    return `L${from.x} ${from.y}Q${corner.x} ${corner.y} ${to.x} ${to.y}`;
  });
  return `M${start.x} ${start.y}${corners.join("")}`;
}

/** A point on the way to another one, at most half of the way. */
function towards(from: Point, to: Point, distance: number): Point {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const share = Math.min(distance / length, 0.5);
  return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
}
