import type { LineSpan } from "./codeBlocks";

/**
 * Lines of the base that are shown the way they are in the head, so that they do not appear as
 * changed. Lines are 0-based.
 */
export interface Replacement {
  base: number;
  removed: number;
  head: number;
  added: number;
}

/** Applies replacements, which are sorted, to the base. */
export function replaceLines(base: string, head: string, replacements: Replacement[]): string {
  const [old, current] = [base.split("\n"), head.split("\n")];
  const lines: string[] = [];
  let next = 0;
  for (const { base: start, removed, head: from, added } of replacements) {
    lines.push(...old.slice(next, start), ...current.slice(from, from + added));
    next = start + removed;
  }
  return [...lines, ...old.slice(next)].join("\n");
}

/** Maps lines one by one. Undefined unless all of them are there and still together. */
export function mapSpan(
  { line, endLine }: LineSpan,
  map: (line: number) => number | undefined,
): LineSpan | undefined {
  const start = map(line);
  if (start === undefined) return undefined;
  for (let i = line; i <= endLine; i++) if (map(i) !== start + i - line) return undefined;
  return { line: start, endLine: start + endLine - line };
}

/** Where a line of the base is after the replacements. Undefined if it was replaced. */
export function toReplaced(line: number, replacements: Replacement[]): number | undefined {
  let shift = 0;
  for (const { base, removed, added } of replacements) {
    if (line < base) break;
    if (line < base + removed) return undefined;
    shift += added - removed;
  }
  return line + shift;
}

/** The opposite of `toReplaced`. Undefined for a line that comes from the head. */
export function fromReplaced(line: number, replacements: Replacement[]): number | undefined {
  let shift = 0;
  for (const { base, removed, added } of replacements) {
    if (line < base + shift) break;
    if (line < base + shift + added) return undefined;
    shift += added - removed;
  }
  return line - shift;
}
