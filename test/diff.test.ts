import { describe, expect, it } from "vitest";
import { lineChanges, parseDiff } from "../src/core/diff";

const raw = (...entries: string[][]) =>
  entries.map(([status, ...paths]) => `:1 1 a b ${status}\0${paths.join("\0")}\0`).join("");

const file = (...lines: string[]) => ["diff --git a/x b/x", "--- a/x", "+++ b/x", ...lines, ""];

describe("parseDiff", () => {
  it("reads ranges and line counts", () => {
    const [change] = parseDiff(
      raw(["M", "src/a.ts"]),
      file("@@ -10,4 +12,5 @@ fn", " ctx1", " ctx2", "-old", "+new", "+more", " ctx3").join("\n"),
    );
    expect(change).toMatchObject({ path: "src/a.ts", status: "M", additions: 2, deletions: 1 });
    expect(change?.hunks).toMatchObject([
      { oldRange: { start: 10, count: 4 }, newRange: { start: 12, count: 5 } },
    ]);
  });

  it("matches renames, binaries and type changes by position", () => {
    const files = parseDiff(
      raw(["R100", "old name", "new name"], ["M", "logo.png"], ["T", "link"], ["M", "last"]),
      [
        "diff --git a/old b/new",
        "similarity index 100%",
        "diff --git a/logo.png b/logo.png",
        "Binary files a/logo.png and b/logo.png differ",
        ...file("@@ -1 +0,0 @@", "-content"),
        ...file("@@ -0,0 +1 @@", "+target"),
        ...file("@@ -1 +1 @@", "-x", "+y"),
      ].join("\n"),
    );
    expect(files).toMatchObject([
      { path: "new name", oldPath: "old name", status: "R", hunks: [] },
      { path: "logo.png", binary: true, hunks: [] },
      { path: "link", status: "T", additions: 1, deletions: 1 },
      { path: "last", additions: 1, deletions: 1 },
    ]);
  });

  it("is not confused by content that looks like diff syntax", () => {
    const [change] = parseDiff(
      raw(["M", "a.diff"]),
      file("@@ -1,2 +1,2 @@", "-diff --git a/x b/x", "+@@ -1 +1 @@", " \r@@ -5 +5 @@").join("\n"),
    );
    expect(change?.hunks).toHaveLength(1);
    expect(change).toMatchObject({ additions: 1, deletions: 1 });
  });

  it("keeps hunk ids when lines shift and separates identical hunks", () => {
    const at = (line: number) => [`@@ -${line},2 +${line},2 @@`, " ctx", "-a", "+b"];
    const ids = (...lines: string[]) =>
      parseDiff(raw(["M", "f"]), file(...lines).join("\n"))[0]?.hunks.map((h) => h.id) ?? [];
    const [first, second] = ids(...at(1), ...at(50));
    expect(first).not.toBe(second);
    expect(ids(...at(7))).toEqual([first]);
    const inFunction = [`${at(7)[0]} fn other()`, ...at(7).slice(1)];
    expect(ids(...inFunction)).not.toEqual([first]);
  });
});

describe("lineChanges", () => {
  const changesOf = (...lines: string[]) =>
    lineChanges(parseDiff(raw(["M", "a"]), file(...lines).join("\n"))[0]?.hunks ?? []);

  it("places deleted lines above what replaced them", () => {
    expect(changesOf("@@ -10,4 +12,5 @@", " ctx", "-old", "+new", "+more", " ctx", " ctx")).toEqual(
      {
        added: [12, 13],
        removed: [{ before: 12, oldLine: 10, text: "old" }],
      },
    );
  });

  it("handles hunks without context", () => {
    expect(changesOf("@@ -5,2 +4,0 @@", "-a", "-b", "@@ -9,0 +7,1 @@", "+c")).toEqual({
      added: [6],
      removed: [
        { before: 4, oldLine: 4, text: "a" },
        { before: 4, oldLine: 5, text: "b" },
      ],
    });
  });
});
