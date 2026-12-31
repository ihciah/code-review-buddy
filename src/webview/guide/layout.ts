import ELK, { type ElkExtendedEdge, type ElkNode, type ElkPort } from "elkjs/lib/elk.bundled.js";
import type { Point, Rect, Size } from "./geometry";
import type { LevelStyle } from "./levels";
import type { Folder } from "./model";

export type Direction = "RIGHT" | "DOWN";

/** Where an edge touches a box. Without `y` it can be anywhere on that side. */
export interface Port {
  id: string;
  side: "EAST" | "WEST";
  y?: number;
}

export interface Box extends Size {
  ports: Port[];
}

export interface Edge {
  id: string;
  /** Ids of boxes or of their ports. */
  source: string;
  target: string;
  /** Lays the edge out from target to source, so that it does not run around the whole graph. */
  reversed: boolean;
  labels: Size[];
}

export interface Graph {
  folders: Folder[];
  boxes: Map<string, Box>;
  edges: Edge[];
  direction: Direction;
  style: LevelStyle;
  /** Position of boxes and folders among their siblings. Without it the layout decides. */
  rank?: Map<string, number>;
}

export interface Layout extends Size {
  direction: Direction;
  boxes: Map<string, Rect>;
  folders: Map<string, Rect>;
  edges: Map<string, { points: Point[]; labels: Rect[] }>;
}

const elk = new ELK();

export async function layout(graph: Graph): Promise<Layout> {
  const root: ElkNode = {
    id: "root",
    layoutOptions: rootOptions(graph),
    children: arrange(
      graph.folders.map((folder) => toFolderNode(folder, graph)),
      graph,
    ),
    edges: graph.edges.map(toElkEdge),
  };
  const result = await elk.layout(root);
  const rects = new Map(collectRects(result));
  const pick = (ids: Iterable<string>) =>
    new Map([...ids].flatMap((id) => (rects.has(id) ? [[id, rects.get(id) as Rect]] : [])));
  return {
    ...{ direction: graph.direction, width: result.width ?? 0, height: result.height ?? 0 },
    boxes: pick(graph.boxes.keys()),
    folders: pick([...rects.keys()].filter((id) => !graph.boxes.has(id))),
    edges: new Map(
      graph.edges.map((edge, i) => [edge.id, readEdge(edge, result.edges?.[i] ?? toElkEdge(edge))]),
    ),
  };
}

function rootOptions({ direction, rank, style }: Graph): Record<string, string> {
  const { nodeGap, layerGap, edgeWidth } = style;
  return {
    "elk.algorithm": "layered",
    "elk.direction": direction,
    "elk.hierarchyHandling": "INCLUDE_CHILDREN",
    "elk.json.shapeCoords": "ROOT",
    "elk.json.edgeCoords": "ROOT",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    "elk.layered.crossingMinimization.forceNodeModelOrder": `${rank !== undefined}`,
    "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
    "elk.spacing.nodeNode": `${nodeGap}`,
    "elk.spacing.edgeNode": `${nodeGap * 0.4}`,
    "elk.spacing.edgeEdge": `${edgeWidth * 6 + 6}`,
    "elk.spacing.edgeLabel": `${edgeWidth * 2 + 4}`,
    "elk.layered.spacing.nodeNodeBetweenLayers": `${layerGap}`,
    "elk.layered.spacing.edgeNodeBetweenLayers": `${nodeGap * 0.4}`,
    "elk.layered.spacing.edgeEdgeBetweenLayers": `${edgeWidth * 5 + 4}`,
    "elk.edgeLabels.placement": "CENTER",
    "elk.padding": "[top=0,left=0,bottom=0,right=0]",
  };
}

function toFolderNode(folder: Folder, graph: Graph): ElkNode {
  const { padding, header } = graph.style.folder;
  const children = [
    ...folder.folders.map((child) => toFolderNode(child, graph)),
    ...folder.nodes.map((id) => toBoxNode(id, graph.boxes.get(id))),
  ];
  return {
    id: folder.id,
    children: arrange(children, graph),
    layoutOptions: {
      "elk.padding": `[top=${padding + header},left=${padding},bottom=${padding},right=${padding}]`,
    },
  };
}

function toBoxNode(id: string, { width, height, ports }: Box = emptyBox()): ElkNode {
  const isFixed = ports.some(({ y }) => y !== undefined);
  const constraint = isFixed ? "FIXED_POS" : ports.length > 0 ? "FIXED_SIDE" : "FREE";
  return {
    ...{ id, width, height },
    ports: ports.map(
      ({ id, side, y }): ElkPort => ({
        ...{ id, width: 1, height: 1 },
        // The layout fails on properties without a value.
        ...(y !== undefined && { x: side === "EAST" ? width - 1 : 0, y }),
        layoutOptions: { "elk.port.side": side },
      }),
    ),
    layoutOptions: { "elk.portConstraints": constraint },
  };
}

function emptyBox(): Box {
  return { width: 0, height: 0, ports: [] };
}

function toElkEdge({ id, source, target, reversed, labels }: Edge): ElkExtendedEdge {
  return {
    id,
    sources: [reversed ? target : source],
    targets: [reversed ? source : target],
    labels: labels.map((size) => ({ text: " ", ...size })),
  };
}

function arrange(nodes: ElkNode[], { rank }: Graph): ElkNode[] {
  if (!rank) return nodes;
  return nodes.toSorted((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
}

function collectRects(node: ElkNode): [string, Rect][] {
  return (node.children ?? []).flatMap((child) => {
    const { id, x = 0, y = 0, width = 0, height = 0 } = child;
    return [[id, { x, y, width, height }] as [string, Rect], ...collectRects(child)];
  });
}

function readEdge({ reversed }: Edge, { sections, labels = [] }: ElkExtendedEdge) {
  const points = (sections ?? []).flatMap(({ startPoint, bendPoints = [], endPoint }) => [
    ...[startPoint, ...bendPoints, endPoint],
  ]);
  return {
    points: (reversed ? points.toReversed() : points).map(({ x, y }) => ({ x, y })),
    labels: labels.map(({ x = 0, y = 0, width = 0, height = 0 }) => ({ x, y, width, height })),
  };
}

/** Ids of the edges whose target is behind their source. */
export function findBackEdges({ boxes, direction }: Layout, edges: Edge[]): Set<string> {
  const middle = (id: string) => {
    const box = boxes.get(id);
    if (!box) return 0;
    return direction === "DOWN" ? box.y + box.height / 2 : box.x + box.width / 2;
  };
  const isBehind = ({ source, target }: Edge) => middle(target) < middle(source) - 1;
  return new Set(edges.filter(isBehind).map(({ id }) => id));
}

/** Runs from left to right, unless running from top to bottom makes better use of the room. */
export async function layoutInBestDirection(
  graph: Omit<Graph, "direction">,
  scaleOf: (size: Size) => number,
): Promise<Layout> {
  const right = await layoutForward({ ...graph, direction: "RIGHT" });
  if (scaleOf(right) >= 1) return right;
  const down = await layoutForward({ ...graph, direction: "DOWN" });
  return scaleOf(down) > scaleOf(right) ? down : right;
}

async function layoutForward(graph: Graph): Promise<Layout> {
  const first = await layout(graph);
  const back = findBackEdges(first, graph.edges);
  if (back.size === 0) return first;
  const edges = graph.edges.map((edge) => ({ ...edge, reversed: back.has(edge.id) }));
  return layout({ ...graph, edges });
}
