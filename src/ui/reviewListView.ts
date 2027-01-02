import type * as vscode from "vscode";
import { idOf, type ReviewTarget } from "../core/model";
import type { Review } from "../review/review";
import type { Reviews } from "../review/reviews";
import type { FromReviewList, ToReviewList } from "../webview/reviewList/protocol";
import { reportErrors } from "./errors";
import type { Repositories } from "./repositories";
import { loadPage } from "./webviewPage";

/** What lists of commits and of pull requests have in common: each row is something to review. */
export abstract class ReviewListView<Message> implements vscode.WebviewViewProvider {
  protected abstract readonly kind: ReviewTarget["kind"];
  protected abstract readonly page: "graph" | "pullRequests";
  protected readonly body: string = "";
  protected view: vscode.WebviewView | undefined;
  private selected: string | undefined;
  private sent: Promise<void> = Promise.resolve();

  constructor(
    protected readonly context: vscode.ExtensionContext,
    protected readonly repositories: Repositories,
    protected readonly reviews: Reviews,
    private readonly open: (target: ReviewTarget) => void,
  ) {
    repositories.onDidChange(() => this.startOver(), this, context.subscriptions);
  }

  /** Starts over from the first row. */
  abstract reload(): void;
  /** Shows the rows after those that are already there. */
  protected abstract loadMore(): Promise<void>;
  protected abstract toTarget(id: string): ReviewTarget;

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.onDidReceiveMessage((message) => reportErrors(this.receive(message)));
    view.onDidDispose(() => this.dispose());
    loadPage(view.webview, this.context.extensionUri, this.page, this.body);
  }

  /** Highlights what is on screen. */
  select(target: ReviewTarget): void {
    this.highlight(target.kind === this.kind ? idOf(target) : undefined);
  }

  /** To be called when the agent starts or finishes its work on a review. */
  update({ target }: Review): void {
    if (target.kind === this.kind) this.showStates([idOf(target)]);
  }

  /** Marks what the agent did about these rows. One after the other, so the latest state wins. */
  protected showStates(ids: string[]): void {
    this.sent = this.sent.then(async () => {
      const repo = this.repositories.current;
      if (!repo) return;
      const states = await Promise.all(
        ids.map(async (id) => {
          const state = await this.reviews.stateOf(repo, this.toTarget(id));
          return [id, state] as [string, typeof state];
        }),
      );
      // Another repository has other pull requests with these numbers.
      if (repo === this.repositories.current) this.post({ type: "states", states });
    });
  }

  /** Shows another repository. */
  protected startOver(): void {
    this.reload();
    this.highlight(undefined);
  }

  private highlight(id: string | undefined): void {
    this.selected = id;
    this.post({ type: "select", id });
  }

  protected dispose(): void {
    this.view = undefined;
  }

  protected async receive(message: FromReviewList): Promise<void> {
    const repo = this.repositories.current;
    switch (message.type) {
      case "ready":
        this.reload();
        this.post({ type: "select", id: this.selected });
        break;
      case "more":
        await this.loadMore();
        break;
      case "open":
        this.open(this.toTarget(message.id));
        break;
      case "stop":
        if (repo) await this.reviews.stop(repo, this.toTarget(message.id));
        break;
    }
  }

  protected post(message: Message | ToReviewList): void {
    this.view?.webview.postMessage(message);
  }
}
