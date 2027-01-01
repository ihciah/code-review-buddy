import { createHash } from "node:crypto";
import type { FileChange, FileStatus, Hunk, LineRange } from "./model";

type RawEntry = Pick<FileChange, "path" | "oldPath" | "status" | "mode" | "blob" | "oldBlob">;

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * Combines `git diff-tree --raw -z` (exact paths) with `git diff-tree --patch` (content).
 * Both list files in the same order, so they are matched by position and no path has to be
 * recovered from the patch text. The patch is a string of bytes ("latin1"), because files can
 * have any encoding and hunks are identified by their exact content.
 */
export function parseDiff(raw: string, patch: string): FileChange[] {
  const sections = splitSections(patch);
  let next = 0;
  return parseRaw(raw).map((entry) => {
    // Git prints a type change (e.g. file -> symlink) as a deletion followed by a creation.
    const count = entry.status === "T" ? 2 : 1;
    const own = sections.slice(next, next + count);
    next += count;
    return { ...entry, ...parseSections(entry.path, own) };
  });
}

/** A change drawn into the new version of a file. Lines are 0-based. */
export interface LineChanges {
  added: number[];
  /** Every deleted line, with the line of the new version that follows it. */
  removed: { before: number; oldLine: number; text: string }[];
}

export function lineChanges(hunks: Hunk[]): LineChanges {
  const changes: LineChanges = { added: [], removed: [] };
  for (const { version, base, head, text } of changedLines(hunks)) {
    if (version === "head") changes.added.push(head);
    else changes.removed.push({ before: head, oldLine: base, text });
  }
  return changes;
}

export interface ChangedLine {
  /** The version that has this line. */
  version: "base" | "head";
  /** Where it is in both versions, or would be. 0-based. */
  base: number;
  head: number;
  text: string;
}

/** All added and deleted lines, from top to bottom. */
export function* changedLines(hunks: Hunk[]): Generator<ChangedLine, void, void> {
  for (const { oldRange, newRange, lines } of hunks) {
    let [base, head] = [firstLine(oldRange), firstLine(newRange)];
    for (const line of lines) {
      const text = line.slice(1);
      if (line.startsWith("+")) yield { version: "head", base, head: head++, text };
      else if (line.startsWith("-")) yield { version: "base", base: base++, head, text };
      else if (line.startsWith(" ")) [base, head] = [base + 1, head + 1];
    }
  }
}

/** The 0-based start. With an empty range git reports the line before the change instead of the first line. */
export function firstLine({ start, count }: LineRange): number {
  return count === 0 ? start : start - 1;
}

function parseRaw(raw: string): RawEntry[] {
  const fields = raw.split("\0");
  const entries: RawEntry[] = [];
  for (let i = 0; fields[i]?.startsWith(":"); ) {
    const [, mode = "", oldBlob = "", blob = "", score] = fields[i++]?.split(" ") ?? [];
    const status = score?.[0] as FileStatus;
    const oldPath = fields[i++] ?? "";
    const path = status === "R" || status === "C" ? (fields[i++] ?? "") : oldPath;
    entries.push({ status, oldPath, path, mode, blob, oldBlob });
  }
  return entries;
}

function splitSections(patch: string): string[][] {
  const sections: string[][] = [];
  // Content lines are always prefixed, so a bare "diff --git" can only be a file header.
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) sections.push([]);
    sections.at(-1)?.push(line);
  }
  return sections;
}

function parseSections(path: string, sections: string[][]) {
  const hunks = sections
    .flatMap(splitHunks)
    .map(([header = "", ...body]) => parseHunk(header, body));
  assignIds(path, hunks);
  for (const hunk of hunks) {
    hunk.header = decode(hunk.header);
    hunk.lines = hunk.lines.map(decode);
  }
  const changed = hunks.flatMap((hunk) => hunk.lines);
  return {
    hunks,
    additions: changed.filter((line) => line.startsWith("+")).length,
    deletions: changed.filter((line) => line.startsWith("-")).length,
    binary: sections.some((lines) => lines.some((line) => line.startsWith("Binary files "))),
  };
}

function splitHunks(lines: string[]): string[][] {
  const hunks: string[][] = [];
  for (const line of lines) {
    if (HUNK_HEADER.test(line)) hunks.push([line]);
    else if (/^[ +\-\\]/.test(line)) hunks.at(-1)?.push(line);
  }
  return hunks;
}

function parseHunk(header: string, lines: string[]): Hunk {
  const [, oldStart, oldCount = "1", newStart, newCount = "1"] = HUNK_HEADER.exec(header) ?? [];
  return {
    id: "",
    oldRange: { start: Number(oldStart), count: Number(oldCount) },
    newRange: { start: Number(newStart), count: Number(newCount) },
    header,
    lines,
  };
}

function assignIds(path: string, hunks: Hunk[]): void {
  const seen = new Map<string, number>();
  for (const hunk of hunks) {
    // The heading after the ranges names the enclosing function.
    const heading = hunk.header.replace(HUNK_HEADER, "");
    const content = JSON.stringify([path, heading, hunk.lines]);
    const occurrence = seen.get(content) ?? 0;
    seen.set(content, occurrence + 1);
    hunk.id = createHash("sha256").update(`${occurrence}\n${content}`).digest("hex").slice(0, 12);
  }
}

function decode(bytes: string): string {
  return Buffer.from(bytes, "latin1").toString("utf8");
}
