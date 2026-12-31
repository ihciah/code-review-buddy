import { describe, expect, it } from "vitest";
import { parseDiff } from "../src/core/diff";
import { type Note, placeNotes } from "../src/core/notes";

const note = (from?: string): Note => ({
  from,
  title: from ?? "",
  change: "It counts.",
  risk: "low",
});

/** The lines of the notes as an editor numbers them. */
function linesOf(diff: string[], ...starts: (string | undefined)[]): [number, number][] {
  const patch = ["diff --git a/x b/x", ...diff, ""].join("\n");
  const [hunk] = parseDiff(":1 1 a b M\0x\0", patch)[0]?.hunks ?? [];
  if (!hunk) throw new Error("There is no hunk.");
  return placeNotes(hunk, starts.map(note)).map(({ line, endLine }) => [line + 1, endLine + 1]);
}

const MODIFIED = ["@@ -10,4 +12,5 @@ fn", " a", " b", "-old", "+new", "+more", " c"];
const CREATED = ["@@ -0,0 +1,6 @@", "+import x", "+", "+fn a() {", "+}", "+fn b() {", "+}"];

describe("placeNotes", () => {
  it("places a single note on the changed lines", () => {
    expect(linesOf(MODIFIED, undefined)).toEqual([[14, 15]]);
    expect(linesOf(CREATED, undefined)).toEqual([[1, 6]]);
  });

  it("splits a hunk where the notes start", () => {
    expect(linesOf(CREATED, undefined, "fn a() {", "+fn b() {")).toEqual([
      [1, 1],
      [3, 4],
      [5, 6],
    ]);
  });

  it("prefers lines with the same indentation", () => {
    const nested = ["@@ -0,0 +1,4 @@", "+a", "+  if (b) {", "+if (b) {", "+c"];
    expect(linesOf(nested, undefined, "if (b) {")).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(linesOf(nested, undefined, "    if (b) {")).toEqual([
      [1, 1],
      [2, 4],
    ]);
  });

  it("looks for repeated lines below the previous note", () => {
    const repeated = ["@@ -0,0 +1,4 @@", "+}", "+a", "+}", "+b"];
    expect(linesOf(repeated, "}", "}")).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("keeps notes whose start is unknown beside the previous one", () => {
    expect(linesOf(CREATED, "fn a() {", "nowhere", "fn b() {")).toEqual([
      [3, 4],
      [3, 4],
      [5, 6],
    ]);
  });

  it("places deletions on the line before them", () => {
    expect(linesOf(["@@ -5,3 +5,2 @@", " a", "-gone", " b"], undefined)).toEqual([[5, 5]]);
    expect(linesOf(["@@ -1,2 +0,0 @@", "-a", "-b"], undefined)).toEqual([[1, 1]]);
    expect(linesOf(["@@ -3 +2,0 @@", "-a"], undefined)).toEqual([[2, 2]]);
  });
});
