import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { t } from "../core/l10n";

const execFileAsync = promisify(execFile);

export interface RunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

/** Runs a command to completion and returns its stdout. Rejects with stderr as the message. */
export async function run(command: string, args: string[], options: RunOptions): Promise<string> {
  return (await runBytes(command, args, options)).toString("utf8");
}

export async function runBytes(
  command: string,
  args: string[],
  { cwd, env }: RunOptions,
): Promise<Buffer> {
  try {
    const { stdout } = await execFileAsync(command, args, {
      ...{ cwd, env: { ...process.env, ...env } },
      encoding: "buffer",
      maxBuffer: Number.POSITIVE_INFINITY,
    });
    return stdout;
  } catch (error) {
    throw describeFailure(command, error as Failure);
  }
}

type Failure = NodeJS.ErrnoException & { stderr?: Buffer };

export function describeFailure(command: string, error: Failure): Error {
  if (error.code === "ENOENT") return new Error(t('Cannot run "{0}". Is it installed?', command));
  return new Error(error.stderr?.toString().trim() || error.message, { cause: error });
}
