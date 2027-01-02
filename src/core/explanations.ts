import { createHash } from "node:crypto";
import type { FileChange, Hunk } from "./model";
import { type Headings, type Note, RISKS } from "./notes";
import { ROLES, type Role } from "./roles";

export type Scope = "important" | "all" | "overview";

export interface HunkExplanation {
  important: boolean;
  /** The hunk only touches test code. Catches tests that live inside source files. */
  test: boolean;
  /** From top to bottom. */
  notes?: Note[];
  /** Words that go with these notes, in their language. */
  headings?: Headings;
}

export interface Explanations {
  overview?: string;
  /** Digest of the hunks the overview was written for. Unset until a full run completes. */
  overviewOf?: string;
  hunks: Record<string, HunkExplanation>;
}

/** The part of the explanations that is missing or out of date. */
export interface Gap {
  hunks: Hunk[];
  overview: boolean;
}

export function findGap(files: FileChange[], known: Explanations, scope: Scope): Gap {
  return {
    hunks: files.flatMap((file) => file.hunks).filter((h) => !isCovered(known.hunks[h.id], scope)),
    overview: known.overviewOf !== digest(files),
  };
}

export function isEmpty(gap: Gap): boolean {
  return gap.hunks.length === 0 && !gap.overview;
}

/** Identifies a change by its content, so a plain rebase does not invalidate the overview. */
export function digest(files: FileChange[]): string {
  const parts = files.flatMap(({ status, oldPath, path, mode, blob, hunks }) => [
    ...[status, oldPath, path, mode],
    ...(hunks.length > 0 ? hunks.map((hunk) => hunk.id) : [blob]),
  ]);
  return createHash("sha256").update(parts.join("\0")).digest("hex");
}

function isCovered(known: HunkExplanation | undefined, scope: Scope): boolean {
  switch (scope) {
    case "overview":
      return true;
    case "important":
      return known !== undefined && (!known.important || known.notes !== undefined);
    case "all":
      return known?.notes !== undefined;
  }
}

/** Fills up explanations that were not written to the end with those from before. */
export function restore(known: Explanations, earlier: Explanations): void {
  // A hunk may have been rated again, but still lack notes.
  const hunks = Object.entries(known.hunks).map(([id, hunk]) => [
    id,
    { ...earlier.hunks[id], ...hunk },
  ]);
  known.hunks = { ...earlier.hunks, ...Object.fromEntries(hunks) };
  known.overview = earlier.overview;
  known.overviewOf = earlier.overviewOf;
}

/** What the agent returns for one turn. */
export interface Answer {
  overview?: string;
  headings?: Headings;
  hunks?: (Partial<HunkExplanation> & { id?: string })[];
}

/** Adds an answer that is still being written; its last hunk may be cut off. */
export function mergePartial(known: Explanations, answer: Answer, asked: Gap): void {
  if (!Array.isArray(answer.hunks)) return;
  const hunks = answer.hunks.slice(0, -1).filter(({ notes = [] }) => areNotes(notes));
  merge(known, { ...answer, hunks }, asked);
}

/** Only complete answers have been checked against the schema. */
function areNotes(notes: unknown): notes is Note[] {
  const isNote = (note: Note | undefined) =>
    note?.title && note.change && RISKS.includes(note.risk) && ROLES.includes(note.role as Role);
  return Array.isArray(notes) && notes.every(isNote);
}

/** Adds an answer, but only what was asked for: an overview of a few hunks is not one of all. */
export function merge(known: Explanations, answer: Answer, asked: Gap): void {
  if (asked.overview) known.overview = answer.overview || known.overview;
  const ids = new Set(asked.hunks.map((hunk) => hunk.id));
  for (const { id, important = false, test = false, notes } of answer.hunks ?? []) {
    if (!id || !ids.has(id)) continue;
    const written = notes?.length ? { notes, headings: answer.headings } : {};
    known.hunks[id] = { ...known.hunks[id], important, test, ...written };
  }
}
