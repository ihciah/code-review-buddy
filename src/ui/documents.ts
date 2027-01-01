import { join } from "node:path";
import * as vscode from "vscode";
import { type Replacement, replaceLines } from "../core/replacements";
import type { Repositories } from "./repositories";

const REVISION_SCHEME = "review-buddy";
const GENERATED_SCHEME = "review-buddy-generated";

/** A file as it was at a revision, or an empty document when `revision` is undefined. */
export function revisionUri(
  root: string,
  revision: string | undefined,
  path: string,
  overlay?: Overlay,
): vscode.Uri {
  const query = JSON.stringify({ root, revision, path, overlay });
  // The path matches the file on disk, so diff editors do not mistake the file for a renamed one.
  const { path: location } = vscode.Uri.joinPath(vscode.Uri.file(root), path);
  return vscode.Uri.from({ scheme: REVISION_SCHEME, path: location, query });
}

export interface RevisionFile {
  root: string;
  revision?: string;
  path: string;
  overlay?: Overlay;
}

/** Lines that come from another version of the file, which is empty without a revision. */
export interface Overlay {
  revision?: string;
  path: string;
  replacements: Replacement[];
}

/** The file a document of `revisionUri` shows. Undefined for all other documents. */
export function parseRevisionUri({ scheme, query }: vscode.Uri): RevisionFile | undefined {
  return scheme === REVISION_SCHEME ? JSON.parse(query) : undefined;
}

/** Goes from a revision to the same line on disk, where language features and editing work. */
export async function openOnDisk(): Promise<void> {
  const { document, selection } = vscode.window.activeTextEditor ?? {};
  const file = document && parseRevisionUri(document.uri);
  if (!file) return;
  const uri = vscode.Uri.file(join(file.root, file.path));
  await vscode.window.showTextDocument(uri, { selection });
}

/**
 * Serves files from Git objects. A file system, unlike a text document provider, activates the
 * extension when VS Code restores editors, and can deliver binary files.
 */
export class RevisionFiles implements vscode.FileSystemProvider {
  /** Never fires: the content of a revision does not change. */
  readonly onDidChangeFile = new vscode.EventEmitter<vscode.FileChangeEvent[]>().event;

  constructor(private readonly repositories: Repositories) {}

  register(): vscode.Disposable {
    return vscode.workspace.registerFileSystemProvider(REVISION_SCHEME, this, { isReadonly: true });
  }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const { length } = await this.readFile(uri);
    return { type: vscode.FileType.File, ctime: 0, mtime: 0, size: length };
  }

  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const file = parseRevisionUri(uri);
    if (!file) throw vscode.FileSystemError.FileNotFound(uri);
    const { root, revision, path, overlay } = file;
    const repo = this.repositories.at(root);
    const read = (file: Pick<RevisionFile, "revision" | "path">) =>
      file.revision ? repo.read(file.revision, file.path) : Buffer.alloc(0);
    const content = await read({ revision, path });
    if (!overlay) return content;
    const other = await read(overlay);
    // As bytes, because files can have any encoding.
    const [own, taken] = [content.toString("latin1"), other.toString("latin1")];
    return Buffer.from(replaceLines(own, taken, overlay.replacements), "latin1");
  }

  watch(): vscode.Disposable {
    return new vscode.Disposable(() => {});
  }

  readDirectory = rejectAccess;
  createDirectory = rejectAccess;
  writeFile = rejectAccess;
  delete = rejectAccess;
  rename = rejectAccess;
}

function rejectAccess(): never {
  throw vscode.FileSystemError.NoPermissions();
}

/** Markdown written by the agent, shown with the built-in preview. */
export class GeneratedDocuments implements vscode.TextDocumentContentProvider {
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;
  private readonly contents = new Map<string, string>();

  register(): vscode.Disposable {
    return vscode.workspace.registerTextDocumentContentProvider(GENERATED_SCHEME, this);
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.path) ?? "";
  }

  update(name: string, content: string): void {
    const uri = generatedUri(name);
    if (content === this.contents.get(uri.path)) return;
    this.contents.set(uri.path, content);
    this.changed.fire(uri);
  }

  async show(name: string): Promise<void> {
    await vscode.commands.executeCommand("markdown.showPreview", generatedUri(name));
  }
}

function generatedUri(name: string): vscode.Uri {
  return vscode.Uri.from({ scheme: GENERATED_SCHEME, path: `/${name}.md` });
}
