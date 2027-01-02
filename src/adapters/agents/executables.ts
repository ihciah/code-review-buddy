import { access, constants, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve, win32 } from "node:path";

const WINDOWS = process.platform === "win32";
const EXTENSIONS = WINDOWS ? [".exe", ".cmd"] : [""];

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
  const path = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
  // Installers of agents use this directory even if it is not in the `PATH`.
  const directories = new Set([...path, join(homedir(), ".local", "bin")]);
  const files = [...directories].flatMap((directory) =>
    fileNames(name).map((file) => join(directory, file)),
  );
  const found = await Promise.all(files.map(executable));
  return [...new Set(found.filter((file): file is string => file !== undefined))];
}

/**
 * Node cannot start the `.cmd` files of npm without a shell, which would interpret the prompt.
 * A shim of a native package only forwards to an `.exe`, so read that target and start it directly.
 */
export function executableFromWindowsShim(content: string, directory: string): string | undefined {
  for (const line of content.split(/\r?\n/)) {
    // Only the command that forwards the original arguments can tell what the shim runs.
    if (!line.includes("%*") || /\.(?:[cm]?js|ts)\b/i.test(line)) continue;
    for (const match of line.matchAll(/"([^"]+\.exe)"/gi)) {
      const target = match[1];
      if (!target || (!/%~?dp0%?/i.test(target) && !win32.isAbsolute(target))) continue;
      const path = target.replace(/%~?dp0%?/gi, `${directory}\\`);
      return win32.normalize(win32.resolve(directory, path));
    }
  }
  return undefined;
}

function fileNames(name: string): string[] {
  if (!WINDOWS) return [name];
  const lower = name.toLowerCase();
  if (EXTENSIONS.some((extension) => lower.endsWith(extension))) return [name];
  return EXTENSIONS.map((extension) => name + extension);
}

async function executable(file: string): Promise<string | undefined> {
  if (WINDOWS && file.toLowerCase().endsWith(".cmd")) {
    const content = await readFile(file, "utf8").catch(() => undefined);
    const target = content && executableFromWindowsShim(content, dirname(file));
    return target && (await isExecutable(target)) ? target : undefined;
  }
  return (await isExecutable(file)) ? file : undefined;
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
