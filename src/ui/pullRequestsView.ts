import * as vscode from "vscode";
import { GitHub } from "../adapters/github";
import type { PullRequestSummary, ReviewTarget } from "../core/model";
import type { Review } from "../review/review";
import type { Content, ToWebview } from "../webview/pullRequests/protocol";
import { warnOutdated } from "./errors";
import { ReviewListView } from "./reviewListView";

const VIEW_ID = "reviewBuddy.pullRequests";

/** The default of `gh pr list`. */
const PAGE_SIZE = 30;

const MINE = "is:open author:@me";

/** Describes a list that does not answer the search. */
const LOADED_EARLIER = "Loaded earlier";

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
  /** What GitHub found last, and for which query. */
  private answer: { query: string; found: Content } | undefined;
  /** What the agent worked on since the last search, in any repository. */
  private readonly followed = new Set<Review>();

  reload(): void {
    this.limit = PAGE_SIZE;
    this.load();
  }

  protected async loadMore(): Promise<void> {
    this.limit = pullRequestsIn(this.found).length + PAGE_SIZE;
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
    if (query !== undefined) await this.searchFor(query.trim());
  }

  /** Searches for what the user has open. An empty search lists everything again. */
  async showMine(): Promise<void> {
    await this.searchFor(MINE);
  }

  private async searchFor(query: string): Promise<void> {
    this.query = query;
    this.forgetFinished();
    this.reload();
    // If the view was never on screen, it only loads once it is.
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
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
    this.answer = undefined;
    this.forgetFinished();
    this.show();
    super.startOver();
  }

  protected toTarget(id: string): ReviewTarget {
    return { kind: "pullRequest", number: Number(id) };
  }

  private async load(): Promise<void> {
    const { view, query } = this;
    if (!view) return;
    const load = Symbol();
    this.latest = load;
    view.description = query;
    const location = { viewId: VIEW_ID };
    try {
      const found = await vscode.window.withProgress({ location }, () => this.find());
      if (this.latest !== load) return;
      this.answer = { query, found };
      this.found = found;
    } catch (error) {
      if (this.latest !== load) return;
      this.found = this.recall(error as Error);
    }
    this.show();
  }

  /** Lists what is known without GitHub, or tells why nothing is. */
  private recall(reason: Error): Content {
    const { view, query, answer } = this;
    const isAnswered = answer?.query === query && answer.found.kind !== "message";
    const known = isAnswered ? answer.found : this.listLoaded();
    if (pullRequestsIn(known).length === 0) return { kind: "message", text: reason.message };
    if (view && !isAnswered && numberIn(query) === undefined) view.description = LOADED_EARLIER;
    warnOutdated(reason);
    return known;
  }

  /** Only GitHub understands its search syntax, but a number is easy to find. */
  private listLoaded(): Content {
    const repo = this.repositories.current;
    const loaded = repo ? this.reviews.loadedPullRequests(repo) : [];
    const wanted = numberIn(this.query);
    const pullRequests = loaded.filter(({ number }) => number === (wanted ?? number));
    return { kind: "list", pullRequests, hasMore: false };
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
    const wanted = numberIn(query);
    if (wanted !== undefined) {
      const found = await github.find(wanted);
      if (found && "pullRequests" in found) return { kind: "stack", stack: found, wanted };
      if (found) return { kind: "list", pullRequests: [found], hasMore: false };
    }
    // A number can also be part of a title.
    const pullRequests = await github.list(query, limit);
    if (pullRequests.length === 0) return { kind: "message", text: "No pull requests found." };
    return { kind: "list", pullRequests, hasMore: pullRequests.length >= limit };
  }
}

function numberIn(query: string): number | undefined {
  const [, digits] = /^#?(\d+)$/.exec(query) ?? [];
  return digits ? Number(digits) : undefined;
}

function pullRequestsIn(content: Content): PullRequestSummary[] {
  if (content.kind === "message") return [];
  return (content.kind === "stack" ? content.stack : content).pullRequests;
}
