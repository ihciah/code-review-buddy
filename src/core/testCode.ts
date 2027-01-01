import picomatch from "picomatch";
import { findBlocks, type LineSpan } from "./codeBlocks";
import { type ChangedLine, changedLines, firstLine } from "./diff";
import type { HunkExplanation } from "./explanations";
import type { FileChange, Hunk, LineRange } from "./model";
import type { Replacement } from "./replacements";

export interface TestSettings {
  /** Globs of files that only contain test code. */
  files: string[];
  /** What test code in other files starts with: regular expressions by glob. */
  inline: Record<string, string>;
}

/** The test code in both versions of a file. */
export interface TestLines {
  base: LineSpan[];
  head: LineSpan[];
}

/** Returns the contents of Git objects by id. Those that do not exist are missing. */
export type ReadBlobs = (ids: string[]) => Promise<Map<string, string>>;

/** Knows which lines of changed files are test code. */
export class TestCode {
  private constructor(
    private readonly isTestFile: (path: string) => boolean,
    private readonly inline: ReadonlyMap<FileChange, TestLines>,
  ) {}

  static async find(
    files: FileChange[],
    settings: TestSettings,
    read: ReadBlobs,
  ): Promise<TestCode> {
    const isTestFile = picomatch(settings.files, { dot: true });
    const patternOf = compile(settings.inline);
    const candidates = files.flatMap((file) => {
      const pattern = isTestFile(file.path) ? undefined : patternOf(file.path);
      return pattern && file.hunks.length > 0 ? [{ file, pattern }] : [];
    });
    const ids = candidates.flatMap(({ file }) => [file.oldBlob, file.blob]);
    const contents = ids.length > 0 ? await read(ids) : new Map<string, string>();
    const inline = candidates.map(({ file, pattern }) => {
      const find = (blob: string) => findBlocks(contents.get(blob) ?? "", pattern);
      return [file, { base: find(file.oldBlob), head: find(file.blob) }] as const;
    });
    return new TestCode(isTestFile, new Map(inline));
  }

  /** Combines the settings with the verdict of the agent, which also knows other conventions. */
  linesOf(file: FileChange, explained: Record<string, HunkExplanation>): TestLines {
    if (this.isTestFile(file.path)) return { base: [EVERYTHING], head: [EVERYTHING] };
    const { base = [], head = [] } = this.inline.get(file) ?? {};
    const tests = file.hunks.filter(({ id }) => explained[id]?.test);
    return {
      base: [...base, ...tests.map(({ oldRange }) => toSpan(oldRange))],
      head: [...head, ...tests.map(({ newRange }) => toSpan(newRange))],
    };
  }

  /** What is left of a file without its test code. */
  exclude(file: FileChange, explained: Record<string, HunkExplanation>): Remainder {
    const rest = withoutTests(file.hunks, this.linesOf(file, explained));
    // Without hunks, as in a renamed or a binary file, only the path can tell.
    const isTest = file.hunks.length > 0 ? isNothing(rest) : this.isTestFile(file.path);
    return { ...rest, isTest };
  }
}

interface Counts {
  additions: number;
  deletions: number;
}

export interface Remainder extends Counts {
  /** Nothing is left. */
  isTest: boolean;
  /** Makes the test code look unchanged. */
  replacements: Replacement[];
}

/** Whether all changes that a note is about are test code. */
export function isAboutTests(hunk: Hunk, note: LineSpan, tests: TestLines): boolean {
  const own = [...changedLines([hunk])].filter(({ version, head }) => {
    // Deleted lines are above `head`, so they also belong to a note on the line before them.
    const end = version === "base" ? note.endLine + 1 : note.endLine;
    return note.line <= head && head <= end;
  });
  return own.length > 0 && own.every((line) => isTest(line, tests));
}

function withoutTests(hunks: Hunk[], tests: TestLines): Omit<Remainder, "isTest"> {
  const rest = { additions: 0, deletions: 0, replacements: [] as Replacement[] };
  for (const line of changedLines(hunks)) {
    const { version, base, head } = line;
    const isAdded = version === "head";
    if (!isTest(line, tests)) {
      rest[isAdded ? "additions" : "deletions"]++;
      continue;
    }
    let last = rest.replacements.at(-1);
    if (!last || last.base + last.removed !== base || last.head + last.added !== head) {
      last = { base, removed: 0, head, added: 0 };
      rest.replacements.push(last);
    }
    last[isAdded ? "added" : "removed"]++;
  }
  return rest;
}

function isNothing({ additions, deletions }: Counts): boolean {
  return additions + deletions === 0;
}

const EVERYTHING: LineSpan = { line: 0, endLine: Number.POSITIVE_INFINITY };

function isTest({ version, ...lines }: ChangedLine, tests: TestLines): boolean {
  const at = lines[version];
  return tests[version].some(({ line, endLine }) => line <= at && at <= endLine);
}

function toSpan(range: LineRange): LineSpan {
  const line = firstLine(range);
  return { line, endLine: line + range.count - 1 };
}

/** An empty pattern turns a default off. */
function compile(inline: Record<string, string>): (path: string) => RegExp | undefined {
  const rules = Object.entries(inline)
    .filter(([, pattern]) => pattern)
    .map(([glob, pattern]) => ({
      ...{ matches: picomatch(glob, { dot: true }), pattern: toRegExp(pattern, glob) },
    }));
  return (path) => rules.find(({ matches }) => matches(path))?.pattern;
}

function toRegExp(pattern: string, glob: string): RegExp {
  try {
    return new RegExp(pattern, "gm");
  } catch (cause) {
    const { message } = cause as Error;
    throw new Error(`The pattern of test code in ${glob} is invalid. ${message}`, { cause });
  }
}
