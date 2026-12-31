import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { parse as parsePartial } from "partial-json";
import { describeFailure } from "./process";

export interface AgentSettings {
  path: string;
  model: string;
  effort: string;
}

export interface AgentTurn {
  cwd: string;
  prompt: string;
  systemPrompt: string;
  /** JSON schema of the answer. */
  schema: object;
  session: { id: string; resume: boolean };
  signal: AbortSignal;
  /** Receives the answer while it is being written; its last elements may be incomplete. */
  onPartial(answer: unknown): void;
  onActivity(description: string): void;
}

export class SessionNotFoundError extends Error {}

const ANSWER_TOOL = "StructuredOutput";

/** Runs one turn of a headless Claude CLI session and returns the structured answer. */
export async function runClaude(settings: AgentSettings, turn: AgentTurn): Promise<unknown> {
  const child = spawn(settings.path, buildArgs(settings, turn), {
    cwd: turn.cwd,
    signal: turn.signal,
    stdio: "pipe",
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (text) => {
    stderr += text;
  });
  const failed = new Promise<never>((_, reject) => {
    child.on("error", (error) => reject(describeFailure(settings.path, error)));
  });
  child.stdin.on("error", () => {}); // Reported through the exit of the process.
  child.stdin.end(turn.prompt);

  try {
    const result = await Promise.race([readResult(child.stdout, turn), failed]);
    if (!result) throw new Error(stderr.trim() || "The Claude CLI exited without a result.");
    if (result.structured_output === undefined) throw toError(result);
    return result.structured_output;
  } finally {
    await terminate(child);
  }
}

/** Makes sure that nothing runs in the working directory anymore. */
async function terminate(child: ChildProcess): Promise<void> {
  const isRunning = child.pid && child.exitCode === null && child.signalCode === null;
  if (!isRunning) return;
  const exited = once(child, "exit");
  child.kill();
  await exited;
}

function buildArgs({ model, effort }: AgentSettings, turn: AgentTurn): string[] {
  return [
    "--print",
    // Full permissions, but none of the user's own instructions, hooks, plugins or MCP servers.
    "--safe-mode",
    ...["--permission-mode", "bypassPermissions"],
    ...["--output-format", "stream-json", "--verbose", "--include-partial-messages"],
    ...["--append-system-prompt", turn.systemPrompt],
    ...["--json-schema", JSON.stringify(turn.schema)],
    ...[turn.session.resume ? "--resume" : "--session-id", turn.session.id],
    ...(model ? ["--model", model] : []),
    ...(effort ? ["--effort", effort] : []),
  ];
}

interface ResultMessage {
  type: "result";
  result?: string;
  errors?: string[];
  structured_output?: unknown;
}

async function readResult(
  stdout: NodeJS.ReadableStream,
  turn: AgentTurn,
): Promise<ResultMessage | undefined> {
  const answer = new AnswerStream(turn.onPartial);
  let result: ResultMessage | undefined;
  for await (const line of createInterface({ input: stdout })) {
    if (turn.signal.aborted) break; // Output that was already on its way.
    if (!line.startsWith("{")) continue;
    const message = JSON.parse(line);
    if (message.type === "result") result = message;
    if (message.parent_tool_use_id) continue; // Subagent traffic.
    if (message.type === "stream_event") answer.push(message.event);
    if (message.type === "assistant") reportActivity(message.message.content, turn);
  }
  return result;
}

/** Follows the tool call that carries the structured answer while its JSON is being written. */
class AnswerStream {
  private json: string | undefined;

  constructor(private readonly onPartial: (answer: unknown) => void) {}

  push(event: {
    type: string;
    content_block?: { name?: string };
    delta?: { type: string; partial_json?: string };
  }): void {
    if (event.type === "content_block_start") {
      this.json = event.content_block?.name === ANSWER_TOOL ? "" : undefined;
    }
    if (event.delta?.type !== "input_json_delta" || this.json === undefined) return;
    this.json += event.delta.partial_json;
    // Parsing everything again is only worth it when an object or a line of text is complete.
    if (/}|\\n/.test(event.delta.partial_json ?? "")) this.onPartial(parsePartial(this.json));
  }
}

function reportActivity(
  content: { type: string; name?: string; input?: Record<string, unknown> }[],
  turn: AgentTurn,
): void {
  for (const block of content) {
    if (block.type !== "tool_use" || block.name === ANSWER_TOOL) continue;
    const detail = block.input?.file_path ?? block.input?.command ?? block.input?.pattern ?? "";
    turn.onActivity(`${block.name} ${String(detail).replace(`${turn.cwd}/`, "")}`);
  }
}

function toError(result: ResultMessage): Error {
  const message = result.errors?.join("\n") || result.result || "The agent returned no answer.";
  return message.startsWith("No conversation found")
    ? new SessionNotFoundError(message)
    : new Error(message);
}
