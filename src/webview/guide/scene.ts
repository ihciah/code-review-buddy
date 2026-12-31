import type { Spot } from "../../core/guide";
import { create } from "../dom";
import { type Bundle, bundleLinks, labelSize, splitIds } from "./edges";
import { boundsOf, clamp, intersects, type Point, type Rect, type Size } from "./geometry";
import { type Edge, type Graph, type Layout, layout, layoutInBestDirection } from "./layout";
import { type Level, STYLES } from "./levels";
import type { Focus } from "./model";
import { paint } from "./paint";
import { Unit, type UnitOptions } from "./units";

/** A position that can be found again at another level. */
export interface Place {
  node: string;
  /** Position within the unit, from 0 to 1. */
  share: Point;
  line: { line: number; offset: number } | undefined;
}

/** Everything the canvas shows at one level. */
export class Scene {
  constructor(
    readonly level: Level,
    readonly root: HTMLElement,
    readonly units: Map<string, Unit>,
    readonly layout: Layout,
  ) {}

  setVisible(visible: boolean): void {
    this.root.classList.toggle("hidden", !visible);
  }

  /** The place that is closest to a point. */
  locate({ x, y }: Point): Place | undefined {
    const distance = ({ x: left, y: top, width, height }: Unit) =>
      Math.hypot(Math.max(left - x, 0, x - left - width), Math.max(top - y, 0, y - top - height));
    const [unit] = [...this.units.values()].sort((a, b) => distance(a) - distance(b));
    if (!unit) return undefined;
    const share = {
      x: clamp((x - unit.x) / unit.width, 0, 1),
      y: clamp((y - unit.y) / unit.height, 0, 1),
    };
    return { node: unit.node.id, share, line: unit.code?.lineAt(y - unit.y) };
  }

  resolve({ node, share, line }: Place): Point {
    const unit = this.units.get(node);
    if (!unit) return { x: 0, y: 0 };
    const y = line && unit.code ? unit.lineY(line.line) + line.offset : share.y * unit.height;
    return { x: unit.x + share.x * unit.width, y: unit.y + y };
  }

  /** The area around some places, with two lines of context if they are lines. */
  areaOf(spots: Spot[]): Rect {
    const context = STYLES[this.level].rowHeight * 2;
    const areas = spots.flatMap(({ node, line }): Rect[] => {
      const unit = this.units.get(node);
      if (!unit) return [];
      if (!unit.code || line === undefined) return [unit];
      const y = unit.y + unit.lineY(line) - context;
      return [{ x: unit.x, y, width: unit.width, height: context * 2 }];
    });
    return boundsOf(areas);
  }

  /** Creates the code that is about to become visible. */
  show(area: Rect): void {
    for (const unit of this.units.values()) {
      if (!unit.code || !intersects(unit, area)) continue;
      unit.code.show(area.y - unit.y, area.y + area.height - unit.y);
    }
  }

  applyFocus(focus: Focus | undefined): void {
    this.root.classList.toggle("focused", focus !== undefined);
    for (const { node, element, code } of this.units.values()) {
      element.classList.toggle("glow", focus?.nodes.has(node.id) ?? false);
      code?.setFocus(focus);
    }
    for (const element of this.root.querySelectorAll<HTMLElement>("[data-callout]")) {
      element.classList.toggle("glow", focus?.callouts.has(element.dataset.callout ?? "") ?? false);
    }
    for (const element of this.root.querySelectorAll<SVGElement>("[data-links]")) {
      element.classList.toggle(
        "glow",
        splitIds(element).some((id) => focus?.links.has(id)),
      );
    }
  }
}

/** Builds the overview, in the direction that makes better use of the room. */
export function buildSystem(
  world: HTMLElement,
  options: UnitOptions,
  scaleOf: (size: Size) => number,
): Promise<Scene> {
  return build("system", world, options, new Set(), (graph) =>
    layoutInBestDirection(graph, scaleOf),
  );
}

/** Builds a level that shows code. Files keep the order they have in the overview. */
export function buildDetails(
  level: "snippets" | "code",
  world: HTMLElement,
  options: UnitOptions,
  overview: Scene,
): Promise<Scene> {
  const { direction, boxes, folders } = overview.layout;
  const isVertical = direction === "DOWN";
  // Siblings are ordered across the direction in which links run.
  const rankOf = ({ x, y }: Rect) => (isVertical ? x + y / 1000 : y + x / 1000);
  const rank = new Map([...boxes, ...folders].map(([id, rect]) => [id, rankOf(rect)]));
  const middle = ({ x, y, width, height }: Unit) => (isVertical ? y + height / 2 : x + width / 2);
  const isBackward = ({ source, target }: { source: Spot; target: Spot }) => {
    const [from, to] = [overview.units.get(source.node), overview.units.get(target.node)];
    return from !== undefined && to !== undefined && middle(to) < middle(from) - 1;
  };
  const backward = options.model.guide.links.filter(isBackward).map(({ id }) => id);
  return build(level, world, options, new Set(backward), (graph) =>
    layout({ ...graph, rank, direction: "RIGHT" }),
  );
}

async function build(
  level: Level,
  world: HTMLElement,
  options: UnitOptions,
  reversed: Set<string>,
  arrange: (graph: Omit<Graph, "direction">) => Promise<Layout>,
): Promise<Scene> {
  const { nodes, folders } = options.model;
  const root = create("div", `scene level-${level} hidden`);
  root.style.setProperty("--row-height", `${STYLES[level].rowHeight}px`);
  const units = new Map([...nodes].map(([id, node]) => [id, new Unit(node, level, options)]));
  root.append(...[...units.values()].map(({ element }) => element));
  world.append(root); // Sizes can only be measured inside of the document.
  for (const unit of units.values()) unit.measure(reversed);

  const bundles = bundleLinks(options.model, level);
  const edges = bundles.map((bundle) => toEdge(bundle, level, reversed));
  const result = await arrange({ folders, boxes: units, edges, style: STYLES[level] });
  for (const [id, unit] of units) unit.moveTo(result.boxes.get(id) ?? { x: 0, y: 0 });
  const scene = new Scene(level, root, units, result);
  paint(scene, bundles, folders);
  return scene;
}

function toEdge({ id, links }: Bundle, level: Level, reversed: Set<string>): Edge {
  const [link] = links;
  const isAttachedToLines = level !== "system";
  const text = link?.label ?? "";
  return {
    ...{ id, reversed: reversed.has(id) },
    source: isAttachedToLines ? `${id}:source` : (link?.source.node ?? ""),
    target: isAttachedToLines ? `${id}:target` : (link?.target.node ?? ""),
    // At System level labels are placed afterwards, because room for them would be too expensive.
    labels: isAttachedToLines && text ? [labelSize(text, STYLES[level])] : [],
  };
}
