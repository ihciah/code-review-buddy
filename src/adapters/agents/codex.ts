import { type Agent, type AgentOptions, type AgentTurn, SessionNotFoundError } from "./agent";
import { runCli, toError } from "./cli";
import { answerAsText } from "./textAnswer";

type Message =
  | { type: "thread.started"; thread_id: string }
  | { type: "item.started" | "item.completed"; item: Item }
  | { type: "turn.failed"; error: { message: string } };

interface Item {
  type: string;
  /** Of an `agent_message`. */
  text?: string;
  /** Of a `command_execution`. */
  command?: string;
}

export const codex: Agent = {
  name: "Codex",
  command: "codex",
  website: "https://developers.openai.com/codex/cli",
  options: ["path", "model", "effort"],
  run: (turn, options) => answerAsText(turn, (asked) => runTurn(asked, options)),
};

async function runTurn(turn: AgentTurn, options: AgentOptions): Promise<string> {
  let answer: string | undefined;
  const args = buildArgs(turn, options);
  const stderr = await runCli<Message>(
    options.path,
    args,
    { ...turn, input: turn.prompt },
    (message) => {
      if (message.type === "thread.started") turn.onSession(message.thread_id);
      if (message.type === "turn.failed") throw new Error(message.error.message);
      if (message.type === "item.started" && message.item.command) {
        turn.onActivity(describeCommand(message.item.command));
      }
      // There may be remarks before the answer.
      if (message.type === "item.completed" && message.item.type === "agent_message") {
        answer = message.item.text;
      }
    },
  );
  if (stderr.includes("no rollout found")) throw new SessionNotFoundError(stderr);
  if (answer === undefined) throw toError(stderr);
  return answer;
}

function buildArgs(turn: AgentTurn, { model, effort }: AgentOptions): string[] {
  const config = {
    developer_instructions: turn.systemPrompt,
    // None of the user's own instructions, hooks, plugins or apps. The rest of the configuration
    // is needed, because it may define the provider of the model.
    project_doc_max_bytes: 0,
    "features.hooks": false,
    "features.plugins": false,
    "features.apps": false,
    ...(effort ? { model_reasoning_effort: effort } : {}),
  };
  return [
    ...["exec", ...(turn.session ? ["resume"] : [])],
    ...["--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox"],
    // The values are TOML, which writes strings like JSON does.
    ...Object.entries(config).flatMap(([key, value]) => ["-c", `${key}=${JSON.stringify(value)}`]),
    ...(model ? ["--model", model] : []),
    ...(turn.session ? [turn.session] : []),
    "-", // The prompt comes from stdin.
  ];
}

/** Leaves out the shell that runs the command. */
function describeCommand(command: string): string {
  return command.replace(/^\S+ -lc /, "");
}
