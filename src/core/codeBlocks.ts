/** 0-based lines, including the last one. */
export interface LineSpan {
  line: number;
  endLine: number;
}

/** Comments and literals. A lifetime of Rust, such as `'a`, is not mistaken for a character. */
const LITERALS = new RegExp(
  [
    /\/\/.*/,
    /\/\*[\s\S]*?\*\//,
    /\\\\.*/, // A line of a string in Zig.
    /\b[bc]?r(#*)"[\s\S]*?"\1/,
    /"(?:\\[\s\S]|[^"\\])*"/,
    /'(?:\\.[^'\n]*|[^'\\\n])'/,
  ]
    .map(({ source }) => source)
    .join("|"),
  "gu",
);

const TOKENS = /[{}()[\];]|,(?=\s*\n)|\bwhere\b/g;

/**
 * Finds the pieces of code that start where the pattern matches, such as a function below its
 * attributes. Works for languages that put blocks in braces. What has no clear end is left out.
 */
export function findBlocks(content: string, start: RegExp): LineSpan[] {
  const code = blankLiterals(content);
  const lines = content.split("\n");
  const blocks: LineSpan[] = [];
  let end = -1;
  for (const { index } of code.matchAll(start)) {
    if (index <= end) continue; // Inside of the previous block.
    const found = findEnd(code, index);
    if (found === undefined) continue;
    end = found;
    blocks.push(extend(lines, { line: lineAt(code, index), endLine: lineAt(code, end) }));
  }
  return blocks;
}

/** Neither their brackets nor what looks like code in them counts. Keeps every position. */
function blankLiterals(content: string): string {
  return content.replace(LITERALS, (literal) => literal.replace(/\S/g, " "));
}

/** The position of the last character that belongs to the item at `start`. */
function findEnd(code: string, start: number): number | undefined {
  let depth = 0;
  let hasBounds = false;
  for (const { 0: token, index } of code.slice(start).matchAll(TOKENS)) {
    const position = start + index;
    if (token === "where") hasBounds = true;
    else if ("{([".includes(token)) depth++;
    else if ("})]".includes(token)) {
      // The last field, variant or argument, without a comma.
      if (depth === 0) return start + code.slice(start, position).trimEnd().length - 1;
      depth--;
      if (depth === 0 && token === "}") return position;
    } else if (depth === 0 && (token === ";" || !hasBounds)) return position;
  }
  return undefined;
}

/** Adds the comments and attributes above, and the blank lines around. */
function extend(lines: string[], { line, endLine }: LineSpan): LineSpan {
  const isBlank = (index: number) => lines[index]?.trim() === "";
  while (/^\s*(\/\/|#\[)/.test(lines[line - 1] ?? "")) line--;
  while (isBlank(line - 1)) line--;
  while (isBlank(endLine + 1)) endLine++;
  return { line, endLine };
}

function lineAt(code: string, position: number): number {
  return code.slice(0, position).split("\n").length - 1;
}
