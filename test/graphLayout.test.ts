import { describe, expect, it } from "vitest";
import { GraphLayout } from "../src/core/graphLayout";

const layout = (...commits: [string, string[]][]) => {
  const graph = new GraphLayout();
  return commits.map(([sha, parents]) => graph.next(sha, parents));
};

describe("GraphLayout", () => {
  it("keeps linear history in one column", () => {
    const rows = layout(["c", ["b"]], ["b", ["a"]], ["a", []]);
    expect(rows.map((r) => [r.column, r.width])).toEqual([
      [0, 1],
      [0, 1],
      [0, 1],
    ]);
    expect(rows[0]?.above).toEqual([]);
    expect(rows[2]?.below).toEqual([]);
  });

  it("opens a lane for a merged branch and closes it at the fork point", () => {
    const [merge, side, main, fork] = layout(
      ["merge", ["main", "side"]],
      ["side", ["fork"]],
      ["main", ["fork"]],
      ["fork", []],
    );
    expect(merge?.below).toEqual([
      { from: 0, to: 0, color: 0 },
      { from: 0, to: 1, color: 1 },
    ]);
    expect(side?.column).toBe(1);
    expect(main).toMatchObject({ column: 0, width: 2 });
    expect(fork).toMatchObject({ column: 0, below: [] });
    expect(fork?.above).toEqual([
      { from: 0, to: 0, color: 0 },
      { from: 1, to: 0, color: 1 },
    ]);
  });

  it("reuses freed columns for unrelated tips", () => {
    const rows = layout(["a", ["root"]], ["b", ["root"]], ["root", []], ["c", []]);
    expect(rows.map((r) => r.column)).toEqual([0, 1, 0, 0]);
  });
});
