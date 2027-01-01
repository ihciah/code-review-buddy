import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface RunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** What the command reads from its stdin. */
  input?: string;
}

/** Runs a command to completion and returns its stdout. Rejects with stderr as the message. */
export async function run(command: string, args: string[], options: RunOptions): Promise<string> {
  return (await runBytes(command, args, options)).toString("utf8");
}

export async function runBytes(
  command: string,
  args: string[],
  { cwd, env, input }: RunOptions,
): Promise<Buffer> {
  try {
    const running = execFileAsync(command, args, {
      ...{ cwd, env: { ...process.env, ...env } },
      encoding: "buffer",
      maxBuffer: Number.POSITIVE_INFINITY,
    });
    // Whether the command read everything shows in how it exits.
    if (input !== undefined) running.child.stdin?.on("error", () => {}).end(input);
    return (await running).stdout;
  } catch (error) {
    throw describeFailure(command, error as Failure);
  }
}

type Failure = NodeJS.ErrnoException & { stderr?: Buffer };

export function describeFailure(command: string, error: Failure): Error {
  if (error.code === "ENOENT") return new Error(`Cannot run "${command}". Is it installed?`);
  return new Error(error.stderr?.toString().trim() || error.message, { cause: error });
}
