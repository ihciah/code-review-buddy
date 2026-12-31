import * as vscode from "vscode";
import { AgentNotFoundError } from "../adapters/agents/agent";
import { t } from "../core/l10n";

const CONFIGURE = t("Configure Agent");

/** Shows a failure to the user instead of losing it in the extension host log. */
export async function reportErrors(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (error) {
    const message = `Code Review Buddy: ${error instanceof Error ? error.message : String(error)}`;
    const actions = error instanceof AgentNotFoundError ? [CONFIGURE] : [];
    vscode.window.showErrorMessage(message, ...actions).then((action) => {
      if (action) vscode.commands.executeCommand("reviewBuddy.configureAgent");
    });
  }
}
