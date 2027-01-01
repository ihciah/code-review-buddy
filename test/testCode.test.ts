import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HunkExplanation } from "../src/core/explanations";
import type { FileChange } from "../src/core/model";
import { placeNotes } from "../src/core/notes";
import { fromReplaced, mapSpan, replaceLines, toReplaced } from "../src/core/replacements";
import { isAboutTests, TestCode, type TestSettings } from "../src/core/testCode";
import { TempRepo } from "./support/tempRepo";

const { properties } = require("../package.json").contributes.configuration;
const settings: TestSettings = {
  files: properties["reviewBuddy.tests.patterns"].default,
  inline: properties["reviewBuddy.tests.inline"].default,
};

const CODE = ["fn a() {", "  1;", "}", ""];
const TESTS = ["#[cfg(test)]", "mod tests {", "  #[test]", "  fn b() {}", "}", ""];
const text = (...parts: string[][]) => parts.flat().join("\n");

let temp: TempRepo;
beforeEach(() => {
  temp = new TempRepo();
});
afterEach(() => temp.dispose());

/** Commits two versions of a file, of which either can be missing. */
async function change(before: string | undefined, after: string | undefined, path = "src/a.rs") {
  temp.commit("empty");
  const base = temp.commit("before", before === undefined ? {} : { [path]: before });
  if (after === undefined) temp.git("rm", "-q", path);
  const head = temp.commit("after", after === undefined ? {} : { [path]: after });
  const files = await temp.repo.diff({ base, head });
  const [file] = files;
  if (!file) throw new Error("There is no change.");
  const tests = await TestCode.find(files, settings, (ids) => temp.repo.readBlobs(ids));
  return { file, tests };
}

/** The change that is left when the test code is hidden, as Git would print it. */
function visible(
  before: string,
  after: string,
  { file, tests }: Awaited<ReturnType<typeof change>>,
) {
  const base = replaceLines(before, after, tests.exclude(file, {}).replacements);
  temp.write("shown-before", base);
  temp.write("shown-after", after);
  const diff = temp.diffFiles("shown-before", "shown-after");
  return diff.split("\n").filter((line) => /^[+-](?![+-])/.test(line));
}

describe("default patterns of files", () => {
  const isTest = async (path: string) => {
    const file = { path, oldPath: path, hunks: [] as FileChange["hunks"] } as FileChange;
    const tests = await TestCode.find([file], settings, async () => new Map());
    return tests.exclude(file, {}).isTest;
  };

  it.each([
    ...["tests/a.rs", "pkg/test/x.go", "pkg/server_test.go", "src/a.spec.tsx", "test_api.py"],
    ...["sdk/conftest.py", "src/FooTest.java", ".ci/tests/run.sh", "src/parser/tests.rs"],
  ])("match %s", async (path) => expect(await isTest(path)).toBe(true));

  it.each(["src/latest.ts", "src/contest.py", "src/attestation/key.rs", "src/testing.go"])(
    "ignore %s",
    async (path) => expect(await isTest(path)).toBe(false),
  );
});

describe("TestCode", () => {
  it("hides the tests of a new file and keeps its code", async () => {
    const after = text(CODE, TESTS);
    const changed = await change(undefined, after);
    expect(changed.tests.exclude(changed.file, {})).toMatchObject({
      ...{ isTest: false, additions: 3, deletions: 0 },
    });
    expect(visible("", after, changed)).toEqual(["+fn a() {", "+  1;", "+}"]);
  });

  it("hides changed, added and deleted tests around changed code", async () => {
    const other = ["#[test]", "fn c() {", "  3;", "}", ""];
    const before = text(TESTS, CODE, other);
    const edited = TESTS.map((line) => line.replace("fn b() {}", "fn b() { 2; }"));
    const after = text(edited, CODE, ["#[test]", "fn d() {}", ""]).replace("1;", "4;");
    const changed = await change(before, after);
    expect(visible(before, after, changed)).toEqual(["-  1;", "+  4;"]);
  });

  it("recognizes a file in which only tests changed", async () => {
    const { file, tests } = await change(text(CODE), text(CODE, TESTS));
    expect(tests.exclude(file, {})).toMatchObject({ isTest: true, additions: 0 });
    const deleted = await change(text(TESTS), undefined, "src/b.rs");
    expect(deleted.tests.exclude(deleted.file, {}).isTest).toBe(true);
  });

  it("also trusts the agent, hunk by hunk", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
    const after = lines.with(2, "check").with(25, "code");
    const { file, tests } = await change(text(lines), text(after), "a.txt");
    const [first, second] = file.hunks.map(({ id }) => id);
    const test: HunkExplanation = { important: false, test: true };
    expect(tests.exclude(file, {}).isTest).toBe(false);
    expect(tests.exclude(file, { [`${first}`]: test })).toMatchObject({
      ...{ isTest: false, additions: 1, deletions: 1 },
      replacements: [{ base: 2, removed: 1, head: 2, added: 1 }],
    });
    const all = { [`${first}`]: test, [`${second}`]: test };
    expect(tests.exclude(file, all).isTest).toBe(true);
  });

  it("tells which notes are about tests", async () => {
    const { file, tests } = await change(undefined, text(CODE, TESTS));
    const [hunk] = file.hunks;
    if (!hunk) throw new Error("There is no hunk.");
    const lines = tests.linesOf(file, {});
    expect(isAboutTests(hunk, { line: 4, endLine: 7 }, lines)).toBe(true);
    expect(isAboutTests(hunk, { line: 0, endLine: 7 }, lines)).toBe(false);
  });

  it("keeps notes on code that was deleted below a test", async () => {
    const [before, after] = [
      text(TESTS.slice(0, -1), ["a();", "b();"]),
      text(TESTS.slice(0, -1), ["c();"]),
    ];
    const { file, tests } = await change(before, after);
    const [hunk] = file.hunks;
    if (!hunk) throw new Error("There is no hunk.");
    const [first] = placeNotes(
      hunk,
      ["a();", "b();"].map((from) => ({ from, title: "", change: "", risk: "low" })),
    );
    if (!first) throw new Error("There is no note.");
    expect(first.line).toBe(4); // The end of the test, because the line itself is gone.
    expect(isAboutTests(hunk, first, tests.linesOf(file, {}))).toBe(false);
  });

  it("follows the settings", async () => {
    const { file } = await change(text(CODE), text(CODE, TESTS));
    const find = (inline: Record<string, string>) =>
      TestCode.find([file], { files: [], inline }, (ids) => temp.repo.readBlobs(ids));
    expect((await find({ "**/*.rs": "" })).exclude(file, {}).isTest).toBe(false);
    expect((await find({ "src/**": "^fn b" })).exclude(file, {}).isTest).toBe(false);
    expect((await find({ "src/**": "^#\\[cfg" })).exclude(file, {}).isTest).toBe(true);
    await expect(find({ "**/*.rs": "(" })).rejects.toThrow("**/*.rs is invalid");
  });
});

describe("replacements", () => {
  const replacements = [
    { base: 1, removed: 2, head: 1, added: 0 },
    { base: 5, removed: 0, head: 3, added: 3 },
  ];

  it("maps lines in both directions", () => {
    const lines = [0, 1, 2, 3, 4, 5, 6];
    expect(lines.map((line) => toReplaced(line, replacements))).toEqual([
      ...[0, undefined, undefined, 1, 2, 6, 7],
    ]);
    expect([...lines, 7].map((line) => fromReplaced(line, replacements))).toEqual([
      ...[0, 3, 4, undefined, undefined, undefined, 5, 6],
    ]);
  });

  it("only maps lines that stay together", () => {
    const map = (line: number) => toReplaced(line, replacements);
    expect(mapSpan({ line: 3, endLine: 4 }, map)).toEqual({ line: 1, endLine: 2 });
    expect(mapSpan({ line: 0, endLine: 3 }, map)).toBeUndefined();
    expect(mapSpan({ line: 4, endLine: 5 }, map)).toBeUndefined();
    const swapped = [{ base: 1, removed: 1, head: 1, added: 1 }];
    expect(mapSpan({ line: 0, endLine: 2 }, (at) => fromReplaced(at, swapped))).toBeUndefined();
  });
});
