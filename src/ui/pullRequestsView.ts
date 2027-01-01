import * as vscode from "vscode";
import { GitHub, type PullRequestSummary } from "../adapters/github";
import { t } from "../core/l10n";
import type { Repositories } from "./repositories";

/** The default of `gh pr list`. */
const PAGE_SIZE = 30;
const LOAD_MORE = "more";

type Node = PullRequestSummary | typeof LOAD_MORE;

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
      title: t("Search Pull Requests"),
      prompt: t("GitHub search syntax, for example: is:merged author:@me. Empty lists open ones."),
      value: this.query,
    });
    if (query === undefined) return;
    this.query = query.trim();
    this.reload();
  }

  async getChildren(node?: Node): Promise<Node[]> {
    const repo = this.repositories.current;
    if (node || !repo) return [];
    const load = Symbol();
    this.latest = load;
    const setMessage = (message: string | undefined) => {
      if (this.latest === load) this.tree.message = message;
    };
    this.tree.description = this.query;
    try {
      const found = await new GitHub(repo).list(this.query, this.limit);
      setMessage(found.length === 0 ? t("No pull requests found.") : undefined);
      return found.length < this.limit ? found : [...found, LOAD_MORE];
    } catch (error) {
      setMessage((error as Error).message);
      return [];
    }
  }

  getTreeItem(pr: Node): vscode.TreeItem {
    if (pr === LOAD_MORE) {
      const item = new vscode.TreeItem(t("Load more"));
      item.command = { title: t("Load more"), command: this.loadMoreCommand };
      return item;
    }
    const item = new vscode.TreeItem(`#${pr.number} ${pr.title}`);
    item.description = `+${pr.additions} −${pr.deletions} · ${pr.author.login}`;
    item.tooltip = `#${pr.number} ${pr.title}`;
    item.iconPath = new vscode.ThemeIcon(
      pr.isDraft ? "git-pull-request-draft" : "git-pull-request",
    );
    item.command = { title: t("Review"), command: this.openCommand, arguments: [pr.number] };
    return item;
  }
}
