import {
  type Agent,
  type AgentOptions,
  type AgentTurn,
  describeTool,
  SessionNotFoundError,
} from "./agent";
import { runCli, toError } from "./cli";
import { PartialAnswer } from "./partialAnswer";
import { answerAsText } from "./textAnswer";

interface AssistantMessage {
  role: string;
  content: { type: string; text?: string }[];
  stopReason?: string;
  errorMessage?: string;
}

type Message =
  | { type: "session"; id: string }
  | { type: "message_update"; assistantMessageEvent: { type: string; delta?: string } }
  | { type: "message_end"; message: AssistantMessage }
  | { type: "tool_execution_start"; toolName: string; args: Record<string, unknown> };

export const pi: Agent = {
  name: "Pi",
  command: "pi",
  website: "https://pi.dev",
  options: ["path", "model", "effort"],
  run: (turn, options) => answerAsText(turn, (asked) => runTurn(asked, options)),
};

async function runTurn(turn: AgentTurn, options: AgentOptions): Promise<string> {
  const partial = new PartialAnswer(turn.onPartial);
  let last: AssistantMessage | undefined;
  const args = buildArgs(turn, options);
  const stderr = await runCli<Message>(
    options.path,
    args,
    { ...turn, input: turn.prompt },
    (message) => {
      if (message.type === "session") turn.onSession(message.id);
      if (message.type === "message_update") {
        const { type, delta = "" } = message.assistantMessageEvent;
        if (type === "text_start") partial.start();
        if (type === "text_delta") partial.push(delta);
      }
      if (message.type === "message_end" && message.message.role === "assistant") {
        last = message.message;
      }
      if (message.type === "tool_execution_start") {
        turn.onActivity(describeTool(message.toolName, message.args, turn.cwd));
      }
    },
  );
  if (stderr.includes("No session found")) throw new SessionNotFoundError(stderr);
  if (!last) throw toError(stderr);
  if (last.errorMessage) throw new Error(last.errorMessage);
  return last.content.map(({ type, text = "" }) => (type === "text" ? text : "")).join("");
}

function buildArgs(turn: AgentTurn, { model, effort }: AgentOptions): string[] {
  return [
    ...["--mode", "json"],
    // None of the user's own instructions, extensions, skills or MCP servers.
    ...["--no-context-files", "--no-extensions", "--no-skills", "--no-prompt-templates"],
    ...["--append-system-prompt", turn.systemPrompt],
    ...(turn.session ? ["--session", turn.session] : []),
    ...(model ? ["--model", model] : []),
    ...(effort ? ["--thinking", effort] : []),
  ];
}
