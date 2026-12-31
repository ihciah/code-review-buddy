import { basename, join } from "node:path";
import * as vscode from "vscode";
import type { Change, FileChange, Hunk, LineRange } from "../core/model";
import { revisionUri } from "./documents";

/**
 * Maps a change to the documents of VS Code's diff editors. Both sides come from Git and are
 * read-only: line numbers always match, and VS Code offers no buttons that revert the change.
 */
export class DiffEditors {
  constructor(
    private readonly root: string,
    readonly change: Change,
  ) {}

  original(file: FileChange): vscode.Uri {
    const revision = file.status === "A" ? undefined : this.change.base;
    return revisionUri(this.root, revision, file.oldPath);
  }

  current(file: FileChange): vscode.Uri {
    const revision = file.status === "D" ? undefined : this.change.head;
    return revisionUri(this.root, revision, file.path);
  }

  /** Opens everything in one editor. It cannot show binary files, those only open one by one. */
  async openAll(files: FileChange[]): Promise<void> {
    const resources = files
      .filter((file) => !file.binary)
      .map((file) => [
        vscode.Uri.file(join(this.root, file.path)),
        file.status === "A" ? undefined : this.original(file),
        // An empty document instead of none, because notes need one to be attached to.
        this.current(file),
      ]);
    await vscode.commands.executeCommand("vscode.changes", this.change.title, resources);
  }

  async open(file: FileChange): Promise<void> {
    const title = `${basename(file.path)} (${this.change.title})`;
    await vscode.commands.executeCommand(
      ...["vscode.diff", this.original(file), this.current(file), title],
    );
  }

  /** The hunk that contains a line (0-based) of one of the documents. */
  hunkAt(uri: vscode.Uri, line: number): Hunk | undefined {
    const key = uri.toString();
    for (const file of this.change.files) {
      const contains = ({ start, count }: LineRange) =>
        line >= start - 1 && line < start - 1 + count;
      if (this.current(file).toString() === key) {
        return file.hunks.find((hunk) => contains(hunk.newRange));
      }
      if (this.original(file).toString() === key) {
        return file.hunks.find((hunk) => contains(hunk.oldRange));
      }
    }
    return undefined;
  }
}
