import * as vscode from "vscode";
import type { Scope } from "../core/explanations";
import type { ReviewSettings } from "../review/subject";

const SECTION = "reviewBuddy";

function read<T>(key: string): T {
  // Every setting has a default in package.json.
  return vscode.workspace.getConfiguration(SECTION).get(key) as T;
}

export function reviewSettings(): ReviewSettings {
  return {
    scope: read<Scope>("explain.scope"),
    language: read<string>("explain.language") || vscode.env.language,
    explainInstructions: read("explain.prompt"),
    guideInstructions: read("guide.prompt"),
    questionInstructions: read("question.prompt"),
    agent: {
      path: read("agent.path"),
      model: read("agent.model"),
      effort: read("agent.effort"),
    },
  };
}

export function testPatterns(): string[] {
  return read("tests.patterns");
}

export function editPrompt(): Thenable<unknown> {
  return vscode.commands.executeCommand("workbench.action.openSettings", `${SECTION} prompt`);
}

export function onDidChangeSettings(listener: () => void): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration(SECTION)) listener();
  });
}
