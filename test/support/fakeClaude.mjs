#!/usr/bin/env node
// Stands in for the Claude CLI: explains every hunk it finds and logs how it was called.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const emit = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const directory = process.env.FAKE_CLAUDE_DIR;
const resumed = args.includes("--resume");

const prompt = readFileSync(0, "utf8");
const hunks = [...readFileSync("hunks.diff", "utf8").matchAll(/^\[hunk (\w+)\]/gm)].map(
  (m) => m[1],
);
appendFileSync(
  join(directory, "calls.jsonl"),
  `${JSON.stringify({ resumed, session: option(resumed ? "--resume" : "--session-id"), prompt, hunks, cwd: process.cwd(), args })}\n`,
);

if (resumed && existsSync(join(directory, "expired"))) {
  const errors = [`No conversation found with session ID: ${option("--resume")}`];
  emit({ type: "result", subtype: "error_during_execution", is_error: true, errors });
  process.exit(1);
}

const guide = {
  summary: [{ text: "It changes", refs: ["c1"] }],
  files: [{ path: "a.txt", role: "Data" }],
  externals: [],
  callouts: [
    { id: "c1", path: "a.txt", quote: "line 1\n", role: "core", title: "Title", body: "Body" },
  ],
  links: [],
  tour: ["c1"],
};
const explanation = {
  ...(prompt.includes("Write the overview.") ? { overview: "What it does" } : {}),
  headings: { change: "Changed", motivation: "Why", concern: "Danger", core: "Heart" },
  hunks: hunks.map((id) => ({
    id,
    important: true,
    test: false,
    notes: [{ title: id, change: "It counts.", risk: "low", role: "core" }],
  })),
};
const answer = prompt.includes("Create a guide")
  ? { guide }
  : prompt.includes("Answer the reviewer's question")
    ? { answer: "First line\nSecond line" }
    : explanation;
const event = (event) => emit({ type: "stream_event", parent_tool_use_id: null, event });
event({
  type: "content_block_start",
  content_block: { type: "tool_use", name: "StructuredOutput" },
});
for (const part of JSON.stringify(answer).split(/(?<=\}|\\n)/)) {
  event({ type: "content_block_delta", delta: { type: "input_json_delta", partial_json: part } });
}
if (existsSync(join(directory, "hang"))) setInterval(() => {}, 1000);
else emit({ type: "result", subtype: "success", is_error: false, structured_output: answer });
