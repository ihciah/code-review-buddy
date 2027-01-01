import * as vscode from "vscode";
import { GraphLayout } from "../core/graphLayout";
import { t } from "../core/l10n";
import type { Commit } from "../core/model";
import { matchesQuery } from "../core/search";
import type { CommitRow, ToExtension, ToWebview } from "../webview/graph/protocol";
import { reportErrors } from "./errors";
import type { Repositories } from "./repositories";
import { loadPage } from "./webviewPage";

const BRANCHES_KEY = "graph.branches";

const BODY = `<input type="search" placeholder="${t("Search message, author or hash")}" aria-label="${t("Search commits")}">
  <div id="viewport"><div id="list"></div></div>`;

export class GraphView implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private rows: AsyncGenerator<CommitRow[], void, void> | undefined;
  private query = "";
  private selected: string | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly repositories: Repositories,
    private readonly open: (sha: string) => void,
  ) {
    repositories.onDidChange(() => this.reload(), this, context.subscriptions);
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.onDidReceiveMessage((message: ToExtension) => reportErrors(this.receive(message)));
    view.onDidDispose(() => {
      this.view = undefined;
      this.rows?.return();
    });
    loadPage(view.webview, this.context.extensionUri, "graph", BODY);
  }

  reload(): void {
    this.rows?.return();
    this.rows = this.readRows(this.query);
    this.post({ type: "reset" });
  }

  select(sha: string | undefined): void {
    this.selected = sha;
    this.post({ type: "select", sha });
  }

  async filterBranches(): Promise<void> {
    const repo = this.repositories.current;
    if (!repo) return;
    const chosen = new Set(this.branches(repo.root));
    const items = (await repo.refs()).map((ref) => ({
      label: ref.replace(/^refs\/(heads|remotes|tags)\//, ""),
      description: { heads: "", remotes: t("remote"), tags: t("tag") }[ref.split("/")[1] ?? ""],
      picked: chosen.has(ref),
      ref,
    }));
    const picked = await vscode.window.showQuickPick(items, {
      canPickMany: true,
      placeHolder: t("Branches to show. Select none to show all."),
    });
    if (!picked) return;
    const stored = this.context.workspaceState.get<Record<string, string[]>>(BRANCHES_KEY, {});
    const branches = { ...stored, [repo.root]: picked.map((item) => item.ref) };
    await this.context.workspaceState.update(BRANCHES_KEY, branches);
    this.reload();
  }

  private branches(root: string): string[] {
    return this.context.workspaceState.get<Record<string, string[]>>(BRANCHES_KEY, {})[root] ?? [];
  }

  private async receive(message: ToExtension): Promise<void> {
    switch (message.type) {
      case "ready":
        this.reload();
        this.select(this.selected);
        break;
      case "search":
        this.query = message.query;
        this.reload();
        break;
      case "more":
        await this.sendMore();
        break;
      case "open":
        this.open(message.sha);
        break;
    }
  }

  private async sendMore(): Promise<void> {
    const source = this.rows;
    const next = await source?.next();
    if (source !== this.rows) return; // A newer query replaced this one.
    this.post({ type: "rows", rows: next?.value ?? [], done: next?.done ?? true });
  }

  private async *readRows(query: string): AsyncGenerator<CommitRow[], void, void> {
    const repo = this.repositories.current;
    if (!repo) return;
    const existing = new Set(await repo.refs());
    const branches = this.branches(repo.root).filter((ref) => existing.has(ref));
    if (this.view) this.view.description = describeBranches(branches);
    const layout = new GraphLayout();
    for await (const commits of repo.log(branches)) {
      yield query.trim()
        ? commits.filter((commit) => matchesQuery(commit, query)).map((commit) => toRow(commit))
        : commits.map((commit) => toRow(commit, layout));
    }
  }

  private post(message: ToWebview): void {
    this.view?.webview.postMessage(message);
  }
}

function toRow({ sha, parents, author, date, refs, message }: Commit, layout?: GraphLayout) {
  return { sha, message, author, date, refs, graph: layout?.next(sha, parents) };
}

function describeBranches(refs: string[]): string {
  const [first] = refs;
  if (!first) return t("All branches");
  const name = first.replace(/^refs\/(heads|remotes|tags)\//, "");
  return refs.length === 1 ? name : t("{0} and {1} more", name, refs.length - 1);
}
