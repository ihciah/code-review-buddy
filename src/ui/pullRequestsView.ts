import * as vscode from "vscode";
import { GitHub } from "../adapters/github";
import type { PullRequestSummary, ReviewTarget } from "../core/model";
import type { Review } from "../review/review";
import type { Content, ToWebview } from "../webview/pullRequests/protocol";
import { ReviewListView } from "./reviewListView";

/** The default of `gh pr list`. */
const PAGE_SIZE = 30;

const NOTHING: Content = { kind: "message", text: "" };

/** Lists pull requests, or a stack of them, and then what else the agent works on. */
export class PullRequestsView extends ReviewListView<ToWebview> {
  protected readonly kind = "pullRequest";
  protected readonly page = "pullRequests";
  private query = "";
  private limit = PAGE_SIZE;
  /** Identifies the latest load. Only that one is shown. */
  private latest: symbol | undefined;
  private found = NOTHING;
  /** What the agent worked on since the last search, in any repository. */
  private readonly followed = new Set<Review>();

  reload(): void {
    this.limit = PAGE_SIZE;
    this.load();
  }

  protected async loadMore(): Promise<void> {
    this.limit += PAGE_SIZE;
    await this.load();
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
    this.forgetFinished();
    this.reload();
  }

  override update(review: Review): void {
    super.update(review);
    if (review.target.kind !== this.kind || !review.isBusy) return;
    this.followed.add(review);
    this.show();
  }

  /** The numbers in the list mean other pull requests now, so it must not be used any longer. */
  protected override startOver(): void {
    this.found = NOTHING;
    this.forgetFinished();
    this.show();
    super.startOver();
  }

  protected toTarget(id: string): ReviewTarget {
    return { kind: "pullRequest", number: Number(id) };
  }

  private async load(): Promise<void> {
    const { view } = this;
    if (!view) return;
    const load = Symbol();
    this.latest = load;
    view.description = this.query;
    const location = { viewId: "reviewBuddy.pullRequests" };
    const found = await vscode.window.withProgress({ location }, () =>
      this.find().catch((error: Error): Content => ({ kind: "message", text: error.message })),
    );
    if (this.latest !== load) return;
    this.found = found;
    this.show();
  }

  /** Shows what was found, followed by what the agent works on and was not found. */
  private show(): void {
    const { found } = this;
    const root = this.repositories.current?.root;
    const listed = pullRequestsIn(found);
    const numbers = new Set(listed.map(({ number }) => number));
    const others = [...this.followed]
      .filter(({ repo }) => repo.root === root)
      .flatMap(({ change }) => change.pullRequest ?? [])
      .filter(({ number }) => !numbers.has(number));
    this.post({ type: "show", found, others });
    this.showStates([...listed, ...others].map(({ number }) => `${number}`));
  }

  /** Finished work stays in the list until the user looks for something else. */
  private forgetFinished(): void {
    for (const review of this.followed) if (!review.isBusy) this.followed.delete(review);
  }

  private async find(): Promise<Content> {
    const { query, limit } = this;
    const repo = this.repositories.current;
    if (!repo) return NOTHING;
    const github = new GitHub(repo);
    const [, digits] = /^#?(\d+)$/.exec(query) ?? [];
    const found = digits && (await github.find(Number(digits)));
    if (found && "pullRequests" in found) {
      return { kind: "stack", stack: found, wanted: Number(digits) };
    }
    // A number can also be part of a title.
    const pullRequests = found ? [found] : await github.list(query, limit);
    if (pullRequests.length === 0) return { kind: "message", text: "No pull requests found." };
    return { kind: "list", pullRequests, hasMore: pullRequests.length >= limit };
  }
}

function pullRequestsIn(content: Content): PullRequestSummary[] {
  if (content.kind === "message") return [];
  return (content.kind === "stack" ? content.stack : content).pullRequests;
}
