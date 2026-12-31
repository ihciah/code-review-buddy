import hljs from "highlight.js/lib/common";
import type { FileNode } from "./model";

const highlighted = new WeakMap<FileNode, string[]>();

/** The HTML of every line of a file. */
export function highlightFile(file: FileNode): string[] {
  const lines = highlighted.get(file) ?? highlightLines(file.path, file.lines);
  highlighted.set(file, lines);
  return lines;
}

/** Highlights files while nothing else happens, so that it does not interrupt a movement later. */
export async function highlightAhead(files: FileNode[], signal: AbortSignal): Promise<void> {
  for (const file of files) {
    await new Promise((resolve) => requestIdleCallback(resolve));
    if (signal.aborted) return;
    highlightFile(file);
  }
}

/** Highlights code and returns the HTML of every line. */
export function highlightLines(path: string, lines: string[]): string[] {
  // Languages are also registered under their file extensions.
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const language = hljs.getLanguage(extension) ? extension : "plaintext";
  const { value } = hljs.highlight(lines.join("\n"), { language, ignoreIllegals: true });
  return splitLines(value);
}

/** Closes the elements that are open at the end of a line and opens them again on the next one. */
function splitLines(html: string): string[] {
  const open: string[] = [];
  return html.split("\n").map((line) => {
    const start = open.join("");
    for (const [tag] of line.matchAll(/<span[^>]*>|<\/span>/g)) {
      if (tag === "</span>") open.pop();
      else open.push(tag);
    }
    return `${start}${line}${"</span>".repeat(open.length)}`;
  });
}
