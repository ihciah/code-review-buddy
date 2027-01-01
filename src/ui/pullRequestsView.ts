import * as vscode from "vscode";
import { type Forge, forgeOf, type PullRequestSummary } from "../adapters/forge";
import type { Repositories } from "./repositories";
import { gitlabHosts } from "./settings";

/** The default of `gh pr list`. */
const PAGE_SIZE = 30;
const LOAD_MORE = "more";

type Node = PullRequestSummary | typeof LOAD_MORE;

export class PullRequestsView implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly tree: vscode.TreeView<Node>;
  /** Where the listed pull requests come from. */
  private forge: Forge | undefined;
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
    const repo = this.repositories.current;
    if (!repo) return;
    const { noun, searchHelp } = await forgeOf(repo, gitlabHosts());
    const query = await vscode.window.showInputBox({
      title: `Search ${titleOf(noun)}s`,
      prompt: searchHelp,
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
      const forge = await forgeOf(repo, gitlabHosts());
      if (this.latest === load) {
        this.forge = forge;
        this.tree.title = `${titleOf(forge.noun)}s`;
      }
      const found = await forge.list(this.query, this.limit);
      setMessage(found.length === 0 ? `No ${forge.noun}s found.` : undefined);
      return found.length < this.limit ? found : [...found, LOAD_MORE];
    } catch (error) {
      setMessage((error as Error).message);
      return [];
    }
  }

  getTreeItem(pr: Node): vscode.TreeItem {
    if (pr === LOAD_MORE) {
      const item = new vscode.TreeItem("Load more");
      item.command = { title: "Load More", command: this.loadMoreCommand };
      return item;
    }
    const item = new vscode.TreeItem(`${this.forge?.sign}${pr.number} ${pr.title}`);
    const { additions, deletions, author } = pr;
    const counts = additions === undefined ? "" : `+${additions} −${deletions} · `;
    item.description = `${counts}${author.login}`;
    item.tooltip = item.label as string;
    item.iconPath = new vscode.ThemeIcon(
      pr.isDraft ? "git-pull-request-draft" : "git-pull-request",
    );
    item.command = { title: "Review", command: this.openCommand, arguments: [pr.number] };
    return item;
  }
}

/** "merge request" as "Merge Request". */
export function titleOf(noun: string): string {
  return noun.replace(/\b\w/g, (letter) => letter.toUpperCase());
}
