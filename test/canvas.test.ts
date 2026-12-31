import { describe, expect, it } from "vitest";
import type { PlacedCallout, PlacedLink } from "../src/core/guide";
import type { Point, Rect, Size } from "../src/webview/guide/geometry";
import { highlightLines } from "../src/webview/guide/highlight";
import { type Box, layoutInBestDirection } from "../src/webview/guide/layout";
import {
  LEVELS,
  levelAt,
  nextLevel,
  STYLES,
  scaleRange,
  toScale,
  toZoom,
} from "../src/webview/guide/levels";
import { buildModel, describeSpot, type FileNode, focusOn } from "../src/webview/guide/model";
import { placeLabel, SOLID, stack } from "../src/webview/guide/placement";
import type { CanvasData } from "../src/webview/guide/protocol";
import { buildRows, type Row, rowOf } from "../src/webview/guide/rows";

const callout = (id: string, path: string, line: number, endLine = line): PlacedCallout => ({
  ...{ id, path, line, endLine, quote: "", role: "core", title: id, body: "" },
});
const link = (id: string, from: PlacedCallout, to: PlacedCallout | "db"): PlacedLink => ({
  ...{ id, from: from.id, to: to === "db" ? to : to.id, kind: "call", label: id },
  source: { node: from.path, line: from.line },
  target: to === "db" ? { node: "//db" } : { node: to.path, line: to.line },
});
const file = (path: string, length = 10) => ({
  ...{ path, role: "", lines: Array.from({ length }, (_, i) => `line ${i}`) },
});

const [a, b, c] = [
  callout("a", "app/src/api/a.ts", 2, 4),
  callout("b", "app/src/b.ts", 5),
  callout("c", "app/src/b.ts", 7),
];
const data: CanvasData = {
  ...{ title: "Change", repository: "repo" },
  guide: {
    summary: [],
    files: [file("app/src/api/a.ts"), file("app/src/b.ts"), file("README.md")],
    externals: [{ id: "db", name: "Database", role: "" }],
    callouts: [c, a, b],
    links: [link("ab", a, b), link("bc", b, c), link("adb", a, "db")],
    ...{ tour: [], dropped: 0 },
  },
  changes: {
    "app/src/b.ts": { added: [6], removed: [{ before: 6, oldLine: 6, text: "old" }] },
  },
};
const model = buildModel(data);
const fileB = model.nodes.get("app/src/b.ts") as FileNode;

describe("buildModel", () => {
  it("nests folders and merges those that only contain another folder", () => {
    const outline = model.folders.map(function describe({ label, nodes, folders }): unknown {
      return [label, nodes, folders.map(describe)];
    });
    expect(outline).toEqual([
      [
        "repo/",
        ["README.md"],
        [["app/src/", ["app/src/b.ts"], [["api/", ["app/src/api/a.ts"], []]]]],
      ],
      ["External", ["//db"], []],
    ]);
  });

  it("connects files with their callouts and links", () => {
    expect(fileB.callouts.map(({ id }) => id)).toEqual(["b", "c"]);
    expect(fileB.incoming.map(({ id }) => id)).toEqual(["ab", "bc"]);
    expect(fileB.outgoing.map(({ id }) => id)).toEqual(["bc"]);
    expect(describeSpot(model, { node: "app/src/b.ts", line: 5 })).toBe("b.ts:6");
    expect(describeSpot(model, { node: "//db" })).toBe("Database");
  });
});

describe("focusOn", () => {
  it("includes the links between the callouts, or all that touch them", () => {
    expect([...focusOn(model, ["a", "b"], "between").links]).toEqual(["ab", "adb"]);
    const touching = focusOn(model, ["c"], "touching");
    expect([...touching.links]).toEqual(["bc"]);
    expect([...touching.nodes]).toEqual(["app/src/b.ts"]);
  });
});

describe("buildRows", () => {
  const outline = (rows: Row[]) =>
    rows.map((row) => {
      if (row.kind === "fold") return `${row.line}-${row.endLine}`;
      return row.kind === "removed" ? `-${row.oldLine}` : row.line;
    });

  it("folds what is irrelevant and shows deleted lines above their replacement", () => {
    const rows = buildRows(fileB, { complete: false, diff: true });
    expect(outline(rows)).toEqual(["0-4", 5, "-6", 6, 7, "8-9"]);
    expect(rowOf(rows, 3)).toBe(0);
    expect(rowOf(rows, 6)).toBe(3);
    expect(rowOf(rows, 10)).toBe(-1);
  });

  it("does not fold a single line", () => {
    const changes = { added: [], removed: [] };
    const rows = buildRows({ ...fileB, changes }, { complete: false, diff: true });
    expect(outline(rows)).toEqual(["0-4", 5, 6, 7, "8-9"]);
  });

  it("shows complete files, with or without deleted lines", () => {
    expect(buildRows(fileB, { complete: true, diff: true })).toHaveLength(11);
    expect(buildRows(fileB, { complete: true, diff: false })).toHaveLength(10);
  });

  it("shows lines deleted at the end of a file", () => {
    const changes = { added: [], removed: [{ before: 10, oldLine: 10, text: "last" }] };
    const rows = buildRows({ ...fileB, changes }, { complete: true, diff: true });
    expect(rows.at(-1)).toMatchObject({ kind: "removed", text: "last" });
  });
});

describe("levels", () => {
  it("cover the whole zoom without gaps", () => {
    for (const level of LEVELS) {
      const [min, max] = scaleRange(level);
      expect(levelAt(toZoom(level, min))).toBe(level);
      expect(levelAt(toZoom(level, max))).toBe(level);
    }
    expect(toScale("code", toZoom("code", 0.7))).toBeCloseTo(0.7);
    expect([nextLevel("system"), nextLevel("code")]).toEqual(["snippets", undefined]);
  });
});

describe("layout", () => {
  const edges = [
    { source: "app/src/api/a.ts", target: "app/src/b.ts" },
    { source: "app/src/b.ts", target: "//db" },
    { source: "//db", target: "app/src/api/a.ts" },
  ].map((edge, i) => ({ ...edge, id: `e${i}`, reversed: false, labels: [] }));
  const box = (): Box => ({ width: 200, height: 60, ports: [] });
  const graph = {
    ...{ folders: model.folders, edges, style: STYLES.system },
    boxes: new Map([...model.nodes.keys()].map((id) => [id, box()])),
  };

  it("nests boxes in folders and connects them, also against the direction", async () => {
    const { boxes, folders, edges: lines, direction } = await layoutInBestDirection(graph, () => 1);
    expect(direction).toBe("RIGHT");
    expect(contains(folders.get("/app/src/api/"), boxes.get("app/src/api/a.ts"))).toBe(true);
    for (const { id, source, target } of edges) {
      const { points = [] } = lines.get(id) ?? {};
      expect(contains(boxes.get(source), points[0])).toBe(true);
      expect(contains(boxes.get(target), points.at(-1))).toBe(true);
    }
  });

  it("runs from top to bottom if that suits the room better", async () => {
    const { direction } = await layoutInBestDirection(graph, ({ width }) => 100 / width);
    expect(direction).toBe("DOWN");
  });
});

/** Whether a rectangle or a point is inside, or on the border. */
function contains(outer: Rect | undefined, inner: (Point & Partial<Size>) | undefined): boolean {
  if (!outer || !inner) return false;
  const { x, y, width = 0, height = 0 } = inner;
  const isAfterStart = x >= outer.x - 1 && y >= outer.y - 1;
  const [right, bottom] = [outer.x + outer.width, outer.y + outer.height];
  return isAfterStart && x + width <= right + 1 && y + height <= bottom + 1;
}

describe("placement", () => {
  it("puts a label on its line, beside obstacles, or nowhere", () => {
    const line = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    const size = { width: 20, height: 10 };
    expect(placeLabel(line, size, [])).toMatchObject({ x: 40, y: -5 });
    const small = { x: 30, y: -10, width: 40, height: 20, weight: SOLID };
    expect(placeLabel(line, size, [small])?.x).not.toBe(40);
    const all = { x: -500, y: -500, width: 1000, height: 1000, weight: SOLID };
    expect(placeLabel(line, size, [all])).toBeUndefined();
  });

  it("stacks items below each other and keeps lines clear", () => {
    const items = [
      { top: 0, height: 20 },
      { top: 5, height: 20 },
      { top: 100, height: 20 },
    ];
    expect(stack(items, [], 4)).toEqual([0, 24, 100]);
    const [, , last] = stack(items, [130, 110], 4);
    expect(last).toBeGreaterThan(130);
  });
});

describe("highlightLines", () => {
  it("keeps every line well-formed when a token spans several", () => {
    const lines = highlightLines("a.ts", ["/* one", "two */ const x = 1 < 2;"]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('<span class="hljs-comment">/* one</span>');
    expect(lines[1]).toMatch(/^<span class="hljs-comment">two \*\/<\/span> /);
    expect(lines[1]).toContain("&lt;");
  });

  it("escapes files in unknown languages", () => {
    expect(highlightLines("a.unknown", ["<b>"])).toEqual(["&lt;b&gt;"]);
  });
});
