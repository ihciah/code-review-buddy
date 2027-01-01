import { basename, join } from "node:path";
import * as vscode from "vscode";
import type { Change, FileChange, Hunk, LineRange } from "../core/model";
import { fromReplaced, type Replacement } from "../core/replacements";
import { parseRevisionUri, revisionUri } from "./documents";

/** One of the sides can be missing. */
type Diff = Partial<Pick<vscode.TabInputTextDiff, "original" | "modified">>;

/**
 * Maps a change to the documents of VS Code's diff editors. Both sides come from Git and are
 * read-only, and VS Code offers no buttons that revert the change. Line numbers match, except for
 * those of the base below code that is hidden.
 */
export class DiffEditors {
  constructor(
    private readonly root: string,
    readonly change: Change,
    /** Makes code look unchanged that is not to be shown. */
    private readonly hidden: ReadonlyMap<FileChange, Replacement[]>,
  ) {}

  original(file: FileChange): vscode.Uri {
    const revision = file.status === "A" ? undefined : this.change.base;
    const replacements = this.hidden.get(file) ?? [];
    const overlay = { revision: this.headOf(file), path: file.path, replacements };
    const isWhole = replacements.length === 0;
    return revisionUri(this.root, revision, file.oldPath, isWhole ? undefined : overlay);
  }

  current(file: FileChange): vscode.Uri {
    return revisionUri(this.root, this.headOf(file), file.path);
  }

  /** The document that shows the base version of a file. */
  base(path: string): vscode.Uri {
    const file = this.change.files.find(
      ({ oldPath, status }) => oldPath === path && status !== "A",
    );
    return file ? this.original(file) : revisionUri(this.root, this.change.base, path);
  }

  /** Opens everything in one editor. It cannot show binary files, those only open one by one. */
  async openAll(files: FileChange[]): Promise<void> {
    await this.closeOutdated();
    const resources = files
      .filter((file) => !file.binary)
      .map((file) => [
        vscode.Uri.file(join(this.root, file.path)),
        file.status === "A" && !this.hidden.get(file)?.length ? undefined : this.original(file),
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

  private headOf({ status }: FileChange): string | undefined {
    return status === "D" ? undefined : this.change.head;
  }

  /** Closes editors of this change that show another version, because their titles are the same. */
  private async closeOutdated(): Promise<void> {
    const { title, base, head } = this.change;
    const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
    const outdated = tabs.filter((tab) => {
      const sides = diffsOf(tab).flatMap(({ original, modified }) => [
        ...(original ? [{ file: parseRevisionUri(original), version: base }] : []),
        ...(modified ? [{ file: parseRevisionUri(modified), version: head }] : []),
      ]);
      const isOwn =
        tab.label.includes(title) && sides.every(({ file }) => file?.root === this.root);
      return isOwn && sides.some(({ file, version }) => (file?.revision ?? version) !== version);
    });
    await vscode.window.tabGroups.close(outdated);
  }

  /** The hunk that contains a line (0-based) of one of the documents. */
  hunkAt(uri: vscode.Uri, line: number): Hunk | undefined {
    const key = uri.toString();
    const contains = (at: number | undefined, { start, count }: LineRange) =>
      at !== undefined && at >= start - 1 && at < start - 1 + count;
    for (const file of this.change.files) {
      if (this.current(file).toString() === key) {
        return file.hunks.find((hunk) => contains(line, hunk.newRange));
      }
      if (this.original(file).toString() === key) {
        const baseLine = fromReplaced(line, parseRevisionUri(uri)?.overlay?.replacements ?? []);
        return file.hunks.find((hunk) => contains(baseLine, hunk.oldRange));
      }
    }
    return undefined;
  }
}

function diffsOf({ input }: vscode.Tab): Diff[] {
  if (input instanceof vscode.TabInputTextDiff) return [input];
  // An editor with several files. The API has no type for it yet.
  return (input as { textDiffs?: Diff[] } | undefined)?.textDiffs ?? [];
}
