import { firstLine } from "./diff";
import type { Hunk } from "./model";
import type { Role } from "./roles";

export const RISKS = ["high", "medium", "low"] as const;

/** How much can go wrong. */
export type Risk = (typeof RISKS)[number];

/** What a note tells, in this order. */
export const PARTS = ["change", "motivation", "concern"] as const;

export type Part = (typeof PARTS)[number];

/** What the reader sees of a note besides its text. The agent translates it with the notes. */
export const WORDS = {
  ...{ change: "Change", motivation: "Motivation", concern: "Risk" },
  ...{ high: "High risk", medium: "Medium risk", low: "Low risk" },
  ...{ core: "Core", supporting: "Supporting", plumbing: "Plumbing", contract: "Contract" },
  test: "Test",
} satisfies Record<Part | Risk | Role, string>;

/** Translations of these words. Notes from older versions only have some. */
export type Headings = Partial<Record<keyof typeof WORDS, string>>;

/** Explains some lines of a hunk. They end where the next note starts. */
export interface Note {
  /** The first line, quoted from the hunk. Unset if that is where the hunk starts. */
  from?: string;
  title: string;
  risk: Risk;
  /** Unset in notes from older versions. */
  role?: Role;
  /** What the code does now. */
  change: string;
  /** Why it was done, unless that is obvious. */
  motivation?: string;
  /** What could go wrong, if anything. */
  concern?: string;
}

export interface PlacedNote extends Note {
  /** 0-based lines of the new version. */
  line: number;
  endLine: number;
}

/** Finds the code of each note. A note with an unknown start shares the part of the previous one. */
export function placeNotes(hunk: Hunk, notes: Note[]): PlacedNote[] {
  const { lines } = hunk;
  const starts: number[] = [];
  for (const { from } of notes) {
    const previous = starts.at(-1);
    const found = from ? findLine(lines, from, previous === undefined ? 0 : previous + 1) : -1;
    starts.push(found >= 0 ? found : (previous ?? lines.findIndex(isChange)));
  }
  const end = lines.findLastIndex(isChange) + 1;
  return notes.map((note, i) => {
    const start = starts[i] ?? 0;
    const next = starts.find((other) => other > start) ?? end;
    const last = lines.slice(0, next).findLastIndex((line) => line.slice(1).trim());
    return { ...note, ...rangeOf(hunk, start, Math.max(last, start) + 1) };
  });
}

/** The quote may include the marker in front of the line. Prefers a line with the same indentation. */
function findLine(lines: string[], quote: string, from: number): number {
  const find = (normalize: (text: string) => string) =>
    lines.findIndex(
      (line, i) =>
        i >= from && [line, line.slice(1)].some((text) => normalize(text) === normalize(quote)),
    );
  const exact = find((text) => text);
  return exact >= 0 ? exact : find((text) => text.trim());
}

function rangeOf({ newRange, lines }: Hunk, start: number, end: number) {
  const lineAt = (index: number) =>
    firstLine(newRange) + lines.slice(0, index).filter((line) => /^[+ ]/.test(line)).length;
  const [line, next] = [lineAt(start), lineAt(end)];
  if (next > line) return { line, endLine: next - 1 };
  // Deleted lines have no place in the new version. They follow the line before them.
  const before = Math.max(line - 1, 0);
  return { line: before, endLine: before };
}

function isChange(line: string): boolean {
  return /^[+-]/.test(line);
}
