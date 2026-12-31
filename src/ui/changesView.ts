import { posix } from "node:path";
import * as vscode from "vscode";
import { t } from "../core/l10n";
import type { FileChange, FileStatus } from "../core/model";
import { AgentTree, type TreeNode } from "./agentTree";

const SCHEME = "review-buddy-file";
const STATUS: Record<FileStatus, [name: string, color: string]> = {
  A: [t("Added"), "gitDecoration.addedResourceForeground"],
  C: [t("Copied"), "gitDecoration.addedResourceForeground"],
  D: [t("Deleted"), "gitDecoration.deletedResourceForeground"],
  M: [t("Modified"), "gitDecoration.modifiedResourceForeground"],
  R: [t("Renamed"), "gitDecoration.renamedResourceForeground"],
  T: [t("Type changed"), "gitDecoration.modifiedResourceForeground"],
};

export interface ListedFile {
  file: FileChange;
  isTest: boolean;
}

export interface ChangesState {
  files: ListedFile[];
  hiddenTests: number;
  message: string | undefined;
  /** What the agent did so far, if it is working. */
  steps: readonly string[] | undefined;
}

/** Lists the overview and the changed files of the active review. */
export class ChangesView implements vscode.FileDecorationProvider {
  private readonly tree: AgentTree;
  private files: ListedFile[] | undefined;

  constructor(
    subscriptions: vscode.Disposable[],
    private readonly openFile: vscode.Command,
    private readonly showOverview: vscode.Command,
  ) {
    this.tree = new AgentTree("reviewBuddy.changes", subscriptions);
    subscriptions.push(vscode.window.registerFileDecorationProvider(this));
  }

  update(state: ChangesState | undefined): void {
    const { files, message, steps } = state ?? {};
    if (!isSameList(this.files, files)) this.tree.show(files ? this.toNodes(files) : []);
    this.files = files;
    this.tree.describe({ description: state && summarize(state), message, steps });
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== SCHEME) return undefined;
    const status = uri.query as FileStatus;
    const [name, color] = STATUS[status];
    return new vscode.FileDecoration(status, name, new vscode.ThemeColor(color));
  }

  private toNodes(files: ListedFile[]): TreeNode[] {
    const icon = new vscode.ThemeIcon("book");
    const overview = { label: t("Overview"), icon, command: this.showOverview };
    return [overview, ...files.map((listed) => this.toNode(listed))];
  }

  private toNode({ file, isTest }: ListedFile): TreeNode {
    const directory = posix.dirname(file.path);
    const counts = file.binary ? t("binary") : `+${file.additions} −${file.deletions}`;
    return {
      label: posix.basename(file.path),
      description: [counts, isTest && t("test"), directory !== "." && directory]
        .filter(Boolean)
        .join(" · "),
      tooltip: file.oldPath === file.path ? file.path : `${file.oldPath} → ${file.path}`,
      icon: isTest ? new vscode.ThemeIcon("beaker") : vscode.ThemeIcon.File,
      // A scheme of its own keeps the decorations of the working tree away.
      resource: vscode.Uri.from({ scheme: SCHEME, path: `/${file.path}`, query: file.status }),
      command: { ...this.openFile, arguments: [file] },
    };
  }
}

/** A reloaded change has new file objects, so their identity tells whether nodes are current. */
function isSameList(a: ListedFile[] | undefined, b: ListedFile[] | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.length === b.length &&
    a.every(({ file, isTest }, i) => file === b[i]?.file && isTest === b[i]?.isTest)
  );
}

function summarize({ files, hiddenTests }: ChangesState): string {
  const total = (key: "additions" | "deletions") => files.reduce((sum, f) => sum + f.file[key], 0);
  const hidden = hiddenTests > 0 ? t(", {0} hidden", hiddenTests) : "";
  const count = t("files: {0}", files.length);
  return `+${total("additions")} −${total("deletions")} · ${count}${hidden}`;
}
