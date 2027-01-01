import * as vscode from "vscode";
import { AgentNotFoundError } from "../adapters/agents/agent";

const CONFIGURE = "Configure Agent";

/** Shows a failure to the user instead of losing it in the extension host log. */
export async function reportErrors(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (error) {
    const message = `Code Review Buddy: ${error instanceof Error ? error.message : String(error)}`;
    const reason = error instanceof Error && error.cause ? error.cause : error;
    const actions = reason instanceof AgentNotFoundError ? [CONFIGURE] : [];
    vscode.window.showErrorMessage(message, ...actions).then((action) => {
      if (action) vscode.commands.executeCommand("reviewBuddy.configureAgent");
    });
  }
}
