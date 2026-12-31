import type { FileNode } from "./model";

/** One row of a code card. Lines are 0-based. */
export type Row =
  | { kind: "line"; line: number }
  | { kind: "removed"; before: number; oldLine: number; text: string }
  | { kind: "fold"; line: number; endLine: number };

export interface RowOptions {
  /** Whether to show the complete file instead of only the relevant lines. */
  complete: boolean;
  /** Whether to show deleted lines above what replaced them. */
  diff: boolean;
}

export function buildRows(file: FileNode, { complete, diff }: RowOptions): Row[] {
  const relevant = complete ? undefined : relevantLines(file, diff);
  const removed = Map.groupBy(diff ? file.changes.removed : [], ({ before }) => before);
  const rows: Row[] = [];
  for (let line = 0; line <= file.lines.length; line++) {
    for (const deletion of removed.get(line) ?? []) rows.push({ kind: "removed", ...deletion });
    if (line === file.lines.length) break;
    const previous = rows.at(-1);
    if (!relevant || relevant.has(line)) rows.push({ kind: "line", line });
    else if (previous?.kind === "fold") previous.endLine = line;
    else rows.push({ kind: "fold", line, endLine: line });
  }
  return rows.map(unfoldSingle);
}

/** Folding a single line would not save any room. */
function unfoldSingle(row: Row): Row {
  const isSingle = row.kind === "fold" && row.line === row.endLine;
  return isSingle ? { kind: "line", line: row.line } : row;
}

function relevantLines(file: FileNode, diff: boolean): Set<number> {
  const { callouts, outgoing, incoming, changes } = file;
  const lines = new Set(changes.added);
  for (const { line, endLine } of callouts) for (let i = line; i <= endLine; i++) lines.add(i);
  for (const { source } of outgoing) if (source.line !== undefined) lines.add(source.line);
  for (const { target } of incoming) if (target.line !== undefined) lines.add(target.line);
  // Deleted lines are hard to understand without their neighbors.
  if (diff) for (const { before } of changes.removed) lines.add(before - 1).add(before);
  return lines;
}

/** The index of the row that shows a line, or of the fold that hides it. */
export function rowOf(rows: Row[], line: number): number {
  return rows.findIndex(
    (row) =>
      (row.kind === "line" && row.line === line) ||
      (row.kind === "fold" && row.line <= line && line <= row.endLine),
  );
}

/** The line a row stands for. For a deleted line, that is the one that follows it. */
export function lineOf(row: Row): number {
  return row.kind === "removed" ? row.before : row.line;
}
