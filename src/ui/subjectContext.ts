import { join } from "node:path";
import * as vscode from "vscode";
import type { AgentSlots } from "../review/agentSlots";
import type { ContextFactory } from "../review/subject";
import { reviewSettings } from "./settings";

/** Connects subjects to VS Code. */
export function subjectContexts(storage: string, slots: AgentSlots): ContextFactory {
  return (repo, onChange) => ({
    ...{ repo, storage, slots, onChange, settings: reviewSettings },
    readWorkingTree: async (path) => {
      const uri = vscode.Uri.file(join(repo.root, path));
      return (await vscode.workspace.openTextDocument(uri)).getText();
    },
  });
}
