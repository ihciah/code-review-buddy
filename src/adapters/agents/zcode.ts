import {
  type Agent,
  type AgentTurn,
  describeTool,
  promptWithSystem,
  SessionNotFoundError,
} from "./agent";
import { runCli, toError } from "./cli";
import { PartialAnswer } from "./partialAnswer";
import { answerAsText } from "./textAnswer";

type Message = { sessionId: string } & (
  | { type: "result"; response: string }
  | { type: "model.streaming"; payload: Streaming }
);

interface Streaming {
  kind: string;
  delta: string;
  /** Of a `tool_call`. */
  toolName?: string;
  input?: Record<string, unknown>;
}

export const zcode: Agent = {
  name: "ZCode",
  command: "zcode",
  website: "https://github.com/zai-org/ZCode",
  options: ["path"], // The model can only be chosen in ZCode itself.
  run: (turn, { path }) => answerAsText(turn, (asked) => runTurn(asked, path)),
};

async function runTurn(turn: AgentTurn, path: string): Promise<string> {
  const partial = new PartialAnswer(turn.onPartial);
  let session: string | undefined;
  let answer: string | undefined;
  const stderr = await runCli<Message>(path, buildArgs(turn), turn, (message) => {
    if (!session) {
      session = message.sessionId;
      turn.onSession(session);
    }
    if (message.type === "result") answer = message.response;
    if (message.type !== "model.streaming" || message.sessionId !== session) return;
    const { kind, delta, toolName, input } = message.payload;
    if (kind === "text_start") partial.start();
    if (kind === "text_delta") partial.push(delta);
    if (kind === "tool_call") turn.onActivity(describeTool(toolName ?? "", input ?? {}, turn.cwd));
  });
  if (stderr.includes("Session not found")) throw new SessionNotFoundError(stderr);
  if (answer === undefined) throw toError(stderr);
  return answer;
}

function buildArgs(turn: AgentTurn): string[] {
  return [
    ...["--prompt", promptWithSystem(turn)],
    ...["--mode", "yolo"],
    ...["--output-format", "stream-json"],
    ...(turn.session ? ["--resume", turn.session] : []),
  ];
}
