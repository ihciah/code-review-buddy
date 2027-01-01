import * as vscode from "vscode";
import { GraphLayout } from "../core/graphLayout";
import type { Commit, ReviewTarget } from "../core/model";
import { matchesQuery } from "../core/search";
import type { CommitRow, ToExtension, ToWebview } from "../webview/graph/protocol";
import { ReviewListView } from "./reviewListView";

const BRANCHES_KEY = "graph.branches";

const BODY = `<input type="search" placeholder="Search message, author or hash" aria-label="Search commits">
  <div id="viewport"><div id="list"></div></div>`;

export class GraphView extends ReviewListView<ToWebview> {
  protected readonly kind = "commit";
  protected readonly page = "graph";
  protected override readonly body = BODY;
  private rows: AsyncGenerator<CommitRow[], void, void> | undefined;
  private query = "";

  reload(): void {
    this.rows?.return();
    this.rows = this.readRows(this.query);
    this.post({ type: "reset" });
  }

  protected async loadMore(): Promise<void> {
    const source = this.rows;
    const next = await source?.next();
    if (source !== this.rows) return; // A newer query replaced this one.
    const rows = next?.value ?? [];
    this.post({ type: "rows", rows, done: next?.done ?? true });
    this.showStates(rows.map(({ sha }) => sha));
  }

  async filterBranches(): Promise<void> {
    const repo = this.repositories.current;
    if (!repo) return;
    const chosen = new Set(this.branches(repo.root));
    const items = (await repo.refs()).map((ref) => ({
      label: ref.replace(/^refs\/(heads|remotes|tags)\//, ""),
      description: { heads: "", remotes: "remote", tags: "tag" }[ref.split("/")[1] ?? ""],
      picked: chosen.has(ref),
      ref,
    }));
    const picked = await vscode.window.showQuickPick(items, {
      canPickMany: true,
      placeHolder: "Branches to show. Select none to show all.",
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

  protected toTarget(sha: string): ReviewTarget {
    return { kind: "commit", sha };
  }

  protected override dispose(): void {
    super.dispose();
    this.rows?.return();
  }

  protected override async receive(message: ToExtension): Promise<void> {
    if (message.type !== "search") return super.receive(message);
    this.query = message.query;
    this.reload();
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
}

function toRow({ sha, parents, author, date, refs, message }: Commit, layout?: GraphLayout) {
  return { sha, message, author, date, refs, graph: layout?.next(sha, parents) };
}

function describeBranches(refs: string[]): string {
  const [first] = refs;
  if (!first) return "All branches";
  const name = first.replace(/^refs\/(heads|remotes|tags)\//, "");
  return refs.length === 1 ? name : `${name} and ${refs.length - 1} more`;
}
