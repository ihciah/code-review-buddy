/** Where code was selected: in one of the compared revisions, or in the reviewer's working tree. */
export type Version = "base" | "head" | "disk";

export interface Passage {
  version: Version;
  path: string;
  /** 0-based lines. */
  line: number;
  endLine: number;
  /** The complete lines. */
  text: string;
  /** What was selected, if that is only a part of a line. */
  selection?: string;
}

export interface Exchange {
  question: string;
  /** Unset if the agent failed or was stopped before it wrote anything. */
  answer?: string;
}

/** Questions about one piece of code. */
export interface Discussion {
  id: string;
  passage: Passage;
  exchanges: Exchange[];
}

/** Finds a passage in another state of its file: the same lines, closest to where they were. */
export function relocate(passage: Passage, content: string): Passage | undefined {
  const lines = content.split(/\r?\n/);
  const wanted = passage.text.split("\n");
  const distance = (start: number) => Math.abs(start - passage.line);
  const [line] = lines
    .map((_, start) => start)
    .filter((start) => wanted.every((text, i) => lines[start + i] === text))
    .toSorted((a, b) => distance(a) - distance(b));
  return line === undefined ? undefined : { ...passage, line, endLine: line + wanted.length - 1 };
}
