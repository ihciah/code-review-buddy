import { describe, expect, it } from "vitest";
import {
  digest,
  type Explanations,
  findGap,
  isEmpty,
  merge,
  mergePartial,
  restore,
} from "../src/core/explanations";
import type { FileChange, Hunk } from "../src/core/model";
import type { Note } from "../src/core/notes";

const hunk = (id: string): Hunk => ({
  id,
  oldRange: { start: 1, count: 1 },
  newRange: { start: 1, count: 1 },
  header: "",
  lines: [],
});

const note = (title: string): Note => ({
  ...{ title, change: "It counts.", risk: "low", role: "core" },
});

const file = (path: string, ...ids: string[]): FileChange => ({
  path,
  oldPath: path,
  status: "M",
  additions: 1,
  deletions: 1,
  binary: false,
  mode: "100644",
  blob: "1",
  oldBlob: "0",
  hunks: ids.map(hunk),
});

const files = [file("a.rs", "minor", "major"), file("b.rs", "unseen")];
const known: Explanations = {
  overview: "text",
  overviewOf: digest(files),
  hunks: { minor: { important: false, test: false }, major: { important: true, test: false } },
};

describe("findGap", () => {
  it.each([
    ["overview", []],
    ["important", ["major", "unseen"]],
    ["all", ["minor", "major", "unseen"]],
  ] as const)("scope %s needs %j", (scope, expected) => {
    expect(findGap(files, known, scope).hunks.map((h) => h.id)).toEqual(expected);
  });

  it("is empty once everything in scope is explained", () => {
    const explained = { important: true, test: false, notes: [note("n")] };
    const hunks = { minor: explained, major: explained, unseen: explained };
    expect(isEmpty(findGap(files, { ...known, hunks }, "all"))).toBe(true);
  });

  it("asks for a new overview only when the content changed", () => {
    expect(findGap(files, known, "overview").overview).toBe(false);
    expect(findGap(files.slice(0, 1), known, "overview").overview).toBe(true);
    const logo = file("logo.png");
    expect(digest([logo])).not.toBe(digest([{ ...logo, blob: "2" }]));
    expect(digest(files)).toBe(digest(files.map((f) => ({ ...f, blob: "2" }))));
  });
});

describe("mergePartial", () => {
  it("leaves out the last hunk and whatever does not follow the schema", () => {
    const explanations: Explanations = { hunks: {} };
    const note = (wrong = {}) =>
      JSON.stringify({ title: "T", change: "It counts.", risk: "low", role: "core", ...wrong });
    const answer = JSON.parse(`{ "headings": { "change": "Changed" }, "hunks": [
      { "id": "a", "notes": [${note()}] },
      { "id": "b", "notes": [${note({ risk: "severe" })}] },
      { "id": "c", "notes": [${note({ change: undefined })}] },
      { "id": "d", "notes": [${note({ role: "hero" })}] },
      { "id": "e" },
      { "id": "f" }
    ] }`);
    const hunks = ["a", "b", "c", "d", "e", "f"].map(hunk);
    mergePartial(explanations, answer, { hunks, overview: false });
    expect(Object.keys(explanations.hunks)).toEqual(["a", "e"]);
    expect(explanations.hunks.a?.headings).toEqual({ change: "Changed" });
  });
});

describe("restore", () => {
  it("only replaces what was explained again", () => {
    const rated = (important: boolean, title?: string) => ({
      ...{ important, test: false },
      ...(title ? { notes: [note(title)] } : {}),
    });
    const earlier: Explanations = {
      ...{ overview: "old", overviewOf: "digest" },
      hunks: { a: rated(true, "old a"), b: rated(true, "old b"), c: rated(true, "old c") },
    };
    const explanations: Explanations = {
      overview: "unfin",
      hunks: { a: rated(true, "new a"), b: rated(false), d: rated(true, "new d") },
    };
    restore(explanations, earlier);
    expect(explanations).toEqual({
      ...{ overview: "old", overviewOf: "digest" },
      hunks: {
        ...{ a: rated(true, "new a"), b: rated(false, "old b") },
        ...{ c: rated(true, "old c"), d: rated(true, "new d") },
      },
    });
  });
});

describe("merge", () => {
  it("keeps the notes of other hunks together with their headings", () => {
    const written = (heading: string, ...ids: string[]) => ({
      headings: { change: heading },
      hunks: ids.map((id) => ({ id, notes: [note(heading)] })),
    });
    const explanations: Explanations = { hunks: {} };
    const hunks = [hunk("a"), hunk("b")];
    merge(explanations, written("变更", "a", "b"), { hunks, overview: false });
    merge(explanations, written("Change", "b"), { hunks, overview: false });
    merge(explanations, { hunks: [{ id: "a" }] }, { hunks, overview: false });
    const { a, b } = explanations.hunks;
    expect([a?.headings?.change, a?.notes?.[0]?.title]).toEqual(["变更", "变更"]);
    expect([b?.headings?.change, b?.notes?.[0]?.title]).toEqual(["Change", "Change"]);
  });

  it("only takes what was asked for", () => {
    const explanations: Explanations = { overview: "whole change", hunks: {} };
    const answer = { overview: "one hunk", hunks: [{ id: "a", notes: [note("A")] }, { id: "b" }] };
    merge(explanations, answer, { hunks: [hunk("a")], overview: false });
    expect(explanations).toEqual({
      overview: "whole change",
      hunks: { a: { important: false, test: false, notes: [note("A")] } },
    });
  });
});
