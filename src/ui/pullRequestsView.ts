import * as vscode from "vscode";
import { GitHub, type PullRequestSummary, type Stack } from "../adapters/github";
import type { Repositories } from "./repositories";

/** The default of `gh pr list`. */
const PAGE_SIZE = 30;

type Node =
  | { kind: "pullRequest"; pullRequest: PullRequestSummary; place?: Place }
  | { kind: "stack"; stack: Stack; wanted: number }
  | { kind: "base"; branch: string }
  | { kind: "more" };

/** Where a pull request is in its stack. */
interface Place {
  position: number;
  size: number;
  /** It is the one that the user searched for. */
  isWanted: boolean;
}

export class PullRequestsView implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly tree: vscode.TreeView<Node>;
  private query = "";
  private limit = PAGE_SIZE;
  /** Identifies the latest load. Older ones must not change the message anymore. */
  private latest: symbol | undefined;

  constructor(
    subscriptions: vscode.Disposable[],
    private readonly repositories: Repositories,
    private readonly openCommand: string,
    private readonly loadMoreCommand: string,
  ) {
    this.tree = vscode.window.createTreeView("reviewBuddy.pullRequests", {
      treeDataProvider: this,
    });
    subscriptions.push(this.tree);
    repositories.onDidChange(() => this.reload(), this, subscriptions);
  }

  reload(): void {
    this.limit = PAGE_SIZE;
    this.changed.fire();
  }

  loadMore(): void {
    this.limit += PAGE_SIZE;
    this.changed.fire();
  }

  async search(): Promise<void> {
    const query = await vscode.window.showInputBox({
      title: "Search Pull Requests",
      placeHolder: "123 or is:merged author:@me",
      prompt:
        "The number of a pull request or a stack, or GitHub search syntax. Empty lists open ones.",
      value: this.query,
    });
    if (query === undefined) return;
    this.query = query.trim();
    this.reload();
  }

  async getChildren(node?: Node): Promise<Node[]> {
    if (node) return node.kind === "stack" ? layersOf(node) : [];
    const repo = this.repositories.current;
    if (!repo) return [];
    const load = Symbol();
    this.latest = load;
    const setMessage = (message: string | undefined) => {
      if (this.latest === load) this.tree.message = message;
    };
    this.tree.description = this.query;
    try {
      const found = await this.load(new GitHub(repo));
      setMessage(found.length === 0 ? "No pull requests found." : undefined);
      return found;
    } catch (error) {
      setMessage((error as Error).message);
      return [];
    }
  }

  getTreeItem(node: Node): vscode.TreeItem {
    switch (node.kind) {
      case "pullRequest":
        return this.toItem(node.pullRequest, node.place);
      case "stack":
        return toStackItem(node.stack);
      case "base": {
        const item = new vscode.TreeItem(node.branch);
        return Object.assign(item, {
          ...{ description: "base", iconPath: new vscode.ThemeIcon("git-branch") },
        });
      }
      case "more": {
        const command = { title: "Load More", command: this.loadMoreCommand };
        return Object.assign(new vscode.TreeItem("Load more"), { command });
      }
    }
  }

  private async load(github: GitHub): Promise<Node[]> {
    const { query, limit } = this;
    const [, digits] = /^#?(\d+)$/.exec(query) ?? [];
    const found = digits && (await github.find(Number(digits)));
    if (found && "pullRequests" in found) {
      return [{ kind: "stack", stack: found, wanted: Number(digits) }];
    }
    // A number can also be part of a title.
    const list = found ? [found] : await github.list(query, limit);
    const nodes = list.map((pullRequest): Node => ({ kind: "pullRequest", pullRequest }));
    return list.length < limit ? nodes : [...nodes, { kind: "more" }];
  }

  private toItem(pullRequest: PullRequestSummary, place?: Place): vscode.TreeItem {
    const { number, title, additions, deletions, author } = pullRequest;
    const label = `#${number} ${title}`;
    const highlights: [number, number][] = place?.isWanted ? [[0, `#${number}`.length]] : [];
    const position = place && `${place.position}/${place.size}`;
    const size = `+${additions} −${deletions}`;
    return Object.assign(new vscode.TreeItem({ label, highlights }), {
      description: [position, size, author?.login].filter(Boolean).join(" · "),
      ...{ tooltip: label, iconPath: iconOf(pullRequest) },
      command: { title: "Review", command: this.openCommand, arguments: [number] },
    });
  }
}

/** Drawn like a stack: the last pull request on top, and what all of them build on below. */
function layersOf({ stack, wanted }: Extract<Node, { kind: "stack" }>): Node[] {
  const { pullRequests, base } = stack;
  const layers = pullRequests.map((pullRequest, i): Node => {
    const isWanted = pullRequest.number === wanted;
    const place = { position: i + 1, size: pullRequests.length, isWanted };
    return { kind: "pullRequest", pullRequest, place };
  });
  return [...layers.reverse(), { kind: "base", branch: base }];
}

function toStackItem({ number, pullRequests }: Stack): vscode.TreeItem {
  const { Expanded } = vscode.TreeItemCollapsibleState;
  const merged = pullRequests.filter(({ state }) => state === "MERGED").length;
  const counts = [`${pullRequests.length} pull requests`, merged > 0 && `${merged} merged`];
  return Object.assign(new vscode.TreeItem(`Stack #${number}`, Expanded), {
    description: counts.filter(Boolean).join(" · "),
    iconPath: new vscode.ThemeIcon("layers"),
  });
}

/** Shapes and colors of GitHub. */
function iconOf({ state, isDraft }: PullRequestSummary): vscode.ThemeIcon {
  const icon = (name: string, color: string) =>
    new vscode.ThemeIcon(name, new vscode.ThemeColor(color));
  if (state === "MERGED") return icon("git-merge", "charts.purple");
  if (state === "CLOSED") return icon("git-pull-request-closed", "charts.red");
  return isDraft
    ? icon("git-pull-request-draft", "descriptionForeground")
    : icon("git-pull-request", "charts.green");
}
