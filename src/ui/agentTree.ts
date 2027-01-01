import * as vscode from "vscode";

export interface TreeNode {
  label: string;
  description?: string;
  tooltip?: string | vscode.MarkdownString;
  icon?: vscode.ThemeIcon;
  /** What the node stands for. Decides its color and the icon of a file. */
  resource?: vscode.Uri;
  command?: vscode.Command;
  children?: TreeNode[];
  expanded?: boolean;
}

export interface TreeStatus {
  description: string | undefined;
  message: string | undefined;
  /** What the agent did so far, if it is working. */
  steps: readonly string[] | undefined;
}

/** A view that lists nodes, below a line that tells what the agent does. */
export class AgentTree implements vscode.TreeDataProvider<TreeNode> {
  private readonly changed = new vscode.EventEmitter<TreeNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly tree: vscode.TreeView<TreeNode>;
  private nodes: TreeNode[] = [];
  private working: WorkingNode | undefined;
  /** Ends the progress bar of the view. */
  private finish = () => {};

  constructor(
    private readonly id: string,
    subscriptions: vscode.Disposable[],
  ) {
    this.tree = vscode.window.createTreeView(id, { treeDataProvider: this });
    subscriptions.push(this.tree);
  }

  show(nodes: TreeNode[]): void {
    this.nodes = nodes;
    this.changed.fire(undefined);
  }

  describe({ description, message, steps }: TreeStatus): void {
    this.tree.description = description;
    this.tree.message = message;
    if (steps === this.working?.steps) return;
    if (steps && this.working) {
      this.working.steps = steps;
      this.changed.fire(this.working); // The same node, so it stays open or closed.
    } else {
      this.working = steps && new WorkingNode(steps);
      this.changed.fire(undefined);
      this.finish();
      if (steps) this.startProgress();
    }
  }

  getChildren(node?: TreeNode): TreeNode[] {
    if (node) return node.children ?? [];
    return this.working ? [this.working, ...this.nodes] : this.nodes;
  }

  getTreeItem(node: TreeNode): vscode.TreeItem {
    const { None, Expanded, Collapsed } = vscode.TreeItemCollapsibleState;
    const state = node.expanded ? Expanded : Collapsed;
    const item = new vscode.TreeItem(node.label, node.children?.length ? state : None);
    const { description, tooltip, icon: iconPath, resource: resourceUri, command } = node;
    return Object.assign(item, { description, tooltip, iconPath, resourceUri, command });
  }

  private startProgress(): void {
    const finished = new Promise<void>((resolve) => {
      this.finish = resolve;
    });
    vscode.window.withProgress({ location: { viewId: this.id } }, () => finished);
  }
}

/** The current step in one line, which unfolds into all steps so far. */
class WorkingNode implements TreeNode {
  readonly label = "Working";
  readonly icon = new vscode.ThemeIcon("loading~spin");

  constructor(public steps: readonly string[]) {}

  get description(): string {
    return toLine(this.tooltip);
  }

  get tooltip(): string {
    return this.steps.at(-1) ?? "Starting the agent";
  }

  get children(): TreeNode[] {
    return this.steps.map((step) => ({ label: toLine(step), tooltip: step }));
  }
}

function toLine(text: string): string {
  return text.replace(/\s+/g, " ");
}
