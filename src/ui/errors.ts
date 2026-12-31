import * as vscode from "vscode";

/** Shows a failure to the user instead of losing it in the extension host log. */
export async function reportErrors(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (error) {
    vscode.window.showErrorMessage(
      `Code Review Buddy: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
