import { join } from "node:path";
import * as vscode from "vscode";
import type { GitRepo } from "../adapters/git";
import type { SubjectContext } from "../review/subject";
import { reviewSettings } from "./settings";

/** Connects a subject to VS Code. */
export function subjectContext(
  repo: GitRepo,
  storage: string,
  onChange: () => void,
): SubjectContext {
  return {
    ...{ repo, storage, onChange, settings: reviewSettings },
    readWorkingTree: async (path) => {
      const uri = vscode.Uri.file(join(repo.root, path));
      return (await vscode.workspace.openTextDocument(uri)).getText();
    },
  };
}
