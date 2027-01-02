import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { describeFailure } from "../process";
import { AgentNotFoundError } from "./agent";
import { launchOf } from "./executables";

export interface CliOptions {
  cwd: string;
  signal: AbortSignal;
  /** Written to stdin. */
  input?: string;
}

/** Runs a CLI that prints one JSON message per line. Returns what it wrote to stderr. */
export async function runCli<Message>(
  command: string,
  args: string[],
  { cwd, signal, input = "" }: CliOptions,
  onMessage: (message: Message) => void,
): Promise<string> {
  const launch = await launchOf(command);
  const child = spawn(launch.command, [...launch.args, ...args], { cwd, signal, stdio: "pipe" });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (text) => {
    stderr += text;
  });
  const failed = new Promise<never>((_, reject) => {
    child.on("error", (error: NodeJS.ErrnoException) => {
      const missing = error.code === "ENOENT";
      reject(missing ? new AgentNotFoundError(command) : describeFailure(command, error));
    });
  });
  child.stdin.on("error", () => {}); // Reported through the exit of the process.
  child.stdin.end(input);

  const readMessages = async () => {
    for await (const line of readLines(child.stdout)) {
      if (signal.aborted) break; // Output that was already on its way.
      if (line.startsWith("{")) onMessage(JSON.parse(line));
    }
  };
  try {
    await Promise.race([readMessages(), failed]);
    return stderr;
  } finally {
    await terminate(child);
  }
}

/** The error of a CLI that ended without an answer. */
export function toError(stderr: string): Error {
  const [, message] = /^error: (.*)/ims.exec(stderr) ?? [];
  return new Error((message ?? stderr).trim() || "The agent ended without an answer.");
}

/** Unlike `readline`, this does not split at the Unicode separators that JSON may contain. */
async function* readLines(stream: NodeJS.ReadableStream): AsyncGenerator<string> {
  let rest = "";
  for await (const chunk of stream.setEncoding("utf8")) {
    const lines = `${rest}${chunk}`.split("\n");
    rest = lines.pop() ?? "";
    yield* lines;
  }
  if (rest) yield rest;
}

/** Makes sure that nothing runs in the working directory anymore. */
async function terminate(child: ChildProcess): Promise<void> {
  const isRunning = child.pid && child.exitCode === null && child.signalCode === null;
  if (!isRunning) return;
  const exited = once(child, "exit");
  child.kill();
  await exited;
}
