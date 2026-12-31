import {
  type Agent,
  type AgentOptions,
  type AgentTurn,
  describeTool,
  promptWithSystem,
  SessionNotFoundError,
} from "./agent";
import { runCli, toError } from "./cli";
import { PartialAnswer } from "./partialAnswer";

interface Step {
  conversation_id: string;
  step_index: number;
  state: "ACTIVE" | "DONE";
  text_delta?: string;
  tool_info?: { name: string; parameters?: Record<string, unknown> };
}

interface Result {
  status: string;
  error?: string;
  structured_output?: unknown;
}

type Message = { event: "step_update"; step_update: Step } | { event: "result"; result: Result };

export const antigravity: Agent = {
  name: "Antigravity",
  command: "agy",
  website: "https://antigravity.google/docs/cli/",
  options: ["path", "model", "effort"],

  async run(turn, options) {
    const follow = followSteps(turn);
    let result: Result | undefined;
    const stderr = await runCli<Message>(
      options.path,
      buildArgs(turn, options),
      turn,
      (message) => {
        if (message.event === "step_update") follow(message.step_update);
        if (message.event === "result") result = message.result;
      },
    );
    if (result?.structured_output !== undefined) return result.structured_output;
    const error = result?.error ? new Error(result.error) : toError(stderr);
    throw /conversation .*not found/i.test(error.message)
      ? new SessionNotFoundError(error.message)
      : error;
  },
};

function buildArgs(turn: AgentTurn, { model, effort }: AgentOptions): string[] {
  return [
    ...["--print", promptWithSystem(turn)],
    "--dangerously-skip-permissions",
    ...["--output-format", "stream-json"],
    ...["--json-schema", JSON.stringify(turn.schema)],
    ...(turn.session ? ["--conversation", turn.session] : []),
    ...(model ? ["--model", model] : []),
    ...(effort ? ["--effort", effort] : []),
  ];
}

/** A step is reported several times: while it runs, and when it is done. */
function followSteps(turn: AgentTurn): (step: Step) => void {
  const partial = new PartialAnswer(turn.onPartial);
  let current: number | undefined;
  return ({ conversation_id, step_index, text_delta, tool_info }) => {
    if (step_index !== current) {
      current = step_index;
      turn.onSession(conversation_id);
      partial.start();
      if (tool_info)
        turn.onActivity(describeTool(tool_info.name, tool_info.parameters ?? {}, turn.cwd));
    }
    if (text_delta) partial.push(text_delta);
  };
}
