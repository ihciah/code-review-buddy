import { t } from "../../core/l10n";
import type { AgentTurn } from "./agent";
import { findProblem } from "./schema";

/**
 * Gets an answer that matches the schema from an agent whose CLI only returns text. Codex could
 * enforce a schema, but models of other providers then answer without looking at the code.
 */
export async function answerAsText(
  turn: AgentTurn,
  run: (turn: AgentTurn) => Promise<string>,
): Promise<unknown> {
  const systemPrompt = `${turn.systemPrompt}\n\n${describeFormat(turn.schema)}`;
  return parseAnswer(await run({ ...turn, systemPrompt }), turn.schema);
}

function describeFormat(schema: object): string {
  return `A program reads the last message of each of your turns. It must be a single JSON object that matches the schema below, without a code fence or any other text around it. Leave out optional fields that do not apply.\n${JSON.stringify(schema)}`;
}

function parseAnswer(text: string, schema: object): unknown {
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let answer: unknown;
  try {
    answer = JSON.parse(json, dropNullField);
  } catch (error) {
    throw new Error(t("The agent did not answer in the requested format."), { cause: error });
  }
  const problem = findProblem(answer, schema);
  if (problem)
    throw new Error(t("The agent did not answer in the requested format: {0}.", problem));
  return answer;
}

/** Some models write null instead of leaving a field out. */
function dropNullField(this: unknown, _key: string, value: unknown): unknown {
  return value === null && !Array.isArray(this) ? undefined : value;
}
