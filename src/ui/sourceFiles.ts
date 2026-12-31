import { lstat } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import type { GitRepo } from "../adapters/git";
import { revisionUri } from "./documents";

/**
 * Files of a revision, taken from the disk where they are the same, because language features and
 * editing only work there.
 */
export class SourceFiles {
  private constructor(
    private readonly root: string,
    private readonly revision: string,
    private readonly onDisk: Set<string>,
  ) {}

  static async create(repo: GitRepo, revision: string, paths: string[]): Promise<SourceFiles> {
    const modified = await repo.modifiedSince(revision);
    const areFiles = await Promise.all(paths.map((path) => isFile(join(repo.root, path))));
    const unsaved = vscode.workspace.textDocuments.filter(({ isDirty }) => isDirty);
    const dirty = new Set(unsaved.map(({ uri }) => uri.fsPath));
    const onDisk = paths.filter(
      (path, i) => areFiles[i] && !modified.has(path) && !dirty.has(join(repo.root, path)),
    );
    return new SourceFiles(repo.root, revision, new Set(onDisk));
  }

  uri(path: string): vscode.Uri {
    return this.onDisk.has(path)
      ? vscode.Uri.file(join(this.root, path))
      : revisionUri(this.root, this.revision, path);
  }

  /** Opens a file at a line (0-based). */
  async open(path: string, line: number): Promise<void> {
    const selection = new vscode.Range(line, 0, line, 0);
    await vscode.window.showTextDocument(this.uri(path), { selection });
  }
}

/** Not for symlinks, which an editor would follow. */
async function isFile(path: string): Promise<boolean> {
  const stats = await lstat(path).catch(() => undefined);
  return stats?.isFile() ?? false;
}
