import { access, constants, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve, win32 } from "node:path";

const WINDOWS = process.platform === "win32";
const EXTENSIONS = WINDOWS ? [".exe", ".cmd"] : [""];

/** What a Windows npm shim runs: an executable, or a script that Node runs. */
export type WindowsShimTarget =
  { kind: "executable"; path: string } | { kind: "node"; node: string[]; script: string };

/** How to start a file: itself, or for a Windows npm shim what it forwards to. */
export interface Launch {
  command: string;
  args: string[];
}

/**
 * Every executable of that name, starting with the one that a shell would run. A path stands for
 * itself. The results are absolute, because an agent runs inside the reviewed code, which must not
 * provide the executable.
 */
export async function findExecutables(name: string): Promise<string[]> {
  if (/[\\/]/.test(name)) {
    const file = resolve(homedir(), name.replace(/^~(?=[\\/])/, "."));
    return [(await executable(file)) ?? file];
  }
  const files = searchDirectories().flatMap((directory) =>
    fileNames(name).map((file) => join(directory, file)),
  );
  const found = await Promise.all(files.map(executable));
  return [...new Set(found.filter((file): file is string => file !== undefined))];
}

/** How to start the file without a shell, which would interpret the prompt. */
export async function launchOf(file: string): Promise<Launch> {
  if (WINDOWS && /\.cmd$/i.test(file)) {
    const content = await readFile(file, "utf8").catch(() => undefined);
    const target = content === undefined ? undefined : windowsShimTarget(content, dirname(file));
    if (target?.kind === "executable") return { command: target.path, args: [] };
    if (target?.kind === "node") {
      const node = await nodeExecutable(target.node);
      if (node) return { command: node, args: [target.script] };
    }
  }
  return { command: file, args: [] };
}

/**
 * Node cannot start the `.cmd` files of npm without a shell, which would interpret the prompt.
 * A shim runs either the executable of a native package or Node with a script, so read the line
 * that forwards the original arguments to find what to start directly.
 */
export function windowsShimTarget(
  content: string,
  directory: string,
): WindowsShimTarget | undefined {
  for (const line of content.split(/\r?\n/)) {
    // Only the command that forwards the original arguments can tell what the shim runs.
    if (!line.includes("%*")) continue;
    const node = nodeTarget(line, content, directory);
    if (node) return node;
    for (const match of line.matchAll(/"([^"]+\.exe)"/gi)) {
      const path = insideDirectory(match[1] ?? "", directory);
      if (path) return { kind: "executable", path };
    }
  }
  return undefined;
}

/** A shim line that runs Node with a script, unless the program of the line is something else. */
function nodeTarget(
  line: string,
  content: string,
  directory: string,
): WindowsShimTarget | undefined {
  for (const match of line.matchAll(/"([^"]+\.(?:[cm]?js|ts))"/gi)) {
    const script = insideDirectory(match[1] ?? "", directory);
    if (!script) continue;
    const program = lastToken(line.slice(0, match.index)).replace(/^"|"$/g, "");
    if (/^%_prog%$/i.test(program)) {
      const node = progOf(content, directory);
      if (node.length > 0) return { kind: "node", node, script };
    } else if (/^node(?:\.exe)?$/i.test(program)) {
      return { kind: "node", node: ["node"], script };
    } else if (/(?:^|[\\/])node\.exe$/i.test(program)) {
      const node = insideDirectory(program, directory);
      if (node) return { kind: "node", node: [node, "node"], script };
    }
  }
  return undefined;
}

/** The `_prog` an npm shim sets for its command, in the order the shim tries them. */
function progOf(content: string, directory: string): string[] {
  const node: string[] = [];
  for (const match of content.matchAll(/set\s+"_prog=([^"]*)"/gi)) {
    const value = (match[1] ?? "").trim();
    if (/^node$/i.test(value)) node.push("node");
    else if (/(?:^|[\\/])node\.exe$/i.test(value)) {
      const path = insideDirectory(value, directory);
      if (path) node.push(path);
    }
  }
  return node;
}

/** The program at the end of a command line, which is quoted when its path has spaces. */
function lastToken(text: string): string {
  const trimmed = text.trimEnd();
  if (!trimmed) return "";
  if (trimmed.endsWith('"')) {
    const start = trimmed.lastIndexOf('"', trimmed.length - 2);
    if (start >= 0) return trimmed.slice(start);
  }
  return /([^\s&]+)$/.exec(trimmed)?.[1] ?? "";
}

/** A path in the shim: relative to the directory of the shim (`%dp0%`), or an absolute path. */
function insideDirectory(value: string, directory: string): string | undefined {
  const path = value.replace(/%~?dp0%?/gi, `${directory}\\`);
  if (!win32.isAbsolute(path)) return undefined;
  return win32.normalize(win32.resolve(directory, path));
}

function searchDirectories(): string[] {
  const path = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
  // Installers of agents use this directory even if it is not in the `PATH`.
  return [...new Set([...path, join(homedir(), ".local", "bin")])];
}

function fileNames(name: string): string[] {
  if (!WINDOWS) return [name];
  const lower = name.toLowerCase();
  if (EXTENSIONS.some((extension) => lower.endsWith(extension))) return [name];
  return EXTENSIONS.map((extension) => name + extension);
}

async function executable(file: string): Promise<string | undefined> {
  if (WINDOWS && /\.cmd$/i.test(file)) {
    const content = await readFile(file, "utf8").catch(() => undefined);
    const target = content === undefined ? undefined : windowsShimTarget(content, dirname(file));
    if (target?.kind === "executable") {
      return (await isExecutable(target.path)) ? target.path : undefined;
    }
    if (target?.kind === "node") {
      // The shim itself stands for what it runs: Node starts the script directly.
      const runnable = (await isExecutable(target.script)) && (await nodeExecutable(target.node));
      return runnable ? file : undefined;
    }
    return undefined;
  }
  return (await isExecutable(file)) ? file : undefined;
}

/** The Node of a shim: one next to it, or the one its name finds on the `PATH`. */
async function nodeExecutable(candidates: string[]): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (!/^node$/i.test(candidate)) {
      if (await isExecutable(candidate)) return candidate;
      continue;
    }
    for (const directory of searchDirectories()) {
      const file = join(directory, "node.exe");
      if (await isExecutable(file)) return file;
    }
  }
  return undefined;
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
