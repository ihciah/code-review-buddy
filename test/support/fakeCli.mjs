#!/usr/bin/env node
// Stands in for the CLI of any agent: logs how it was called and prints what the test prepared.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const directory = process.env.FAKE_CLI_DIR;
const args = process.argv.slice(2);
const { stdout, stderr, exitCode } = JSON.parse(readFileSync(join(directory, "output.json")));
if (args[0] !== "--version") {
  writeFileSync(
    join(directory, "call.json"),
    JSON.stringify({ args, input: readFileSync(0, "utf8"), cwd: process.cwd() }),
  );
}
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exitCode = exitCode;
