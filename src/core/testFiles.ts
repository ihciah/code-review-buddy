import picomatch from "picomatch";
import type { HunkExplanation } from "./explanations";
import type { FileChange } from "./model";

export type FileMatcher = (path: string) => boolean;

export function testFileMatcher(patterns: string[]): FileMatcher {
  return picomatch(patterns, { dot: true });
}

export function isTestFile(
  file: FileChange,
  matches: FileMatcher,
  explained: Record<string, HunkExplanation>,
): boolean {
  if (matches(file.path)) return true;
  return file.hunks.length > 0 && file.hunks.every((hunk) => explained[hunk.id]?.test);
}
