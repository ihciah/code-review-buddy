import type { GitRepo } from "../adapters/git";
import { idOf, type PullRequestSummary, type ReviewTarget } from "../core/model";
import { Review, type ReviewContextFactory } from "./review";

/** Whether the agent never explained something, is working on it right now, or is done. */
export type ReviewState = "new" | "busy" | "done";

interface Listener {
  onChange(review: Review): void;
  onStateChange(review: Review): void;
}

/**
 * Everything reviewed so far, whether it is on screen or not. A second object for one target would
 * compete for its files.
 */
export class Reviews {
  private readonly opened = new Map<string, Promise<Review>>();
  /** Those that the agent works on. */
  private readonly busy = new Map<string, Review>();

  constructor(
    private readonly contextOf: ReviewContextFactory,
    private readonly listener: Listener,
  ) {}

  /** Returns the latest version of a target that is available. */
  async open(repo: GitRepo, target: ReviewTarget): Promise<Review> {
    const key = keyOf(repo, target);
    const known = this.opened.get(key);
    if (known) {
      const review = await known;
      await review.update();
      return review;
    }
    const opening = this.load(key, repo, target);
    this.opened.set(key, opening);
    opening.catch(() => this.opened.delete(key)); // The next attempt starts over.
    return opening;
  }

  /** Also knows what was reviewed earlier and is not open. */
  async stateOf(repo: GitRepo, target: ReviewTarget): Promise<ReviewState> {
    if (this.busy.has(keyOf(repo, target))) return "busy";
    const { storage } = this.contextOf(repo, () => {});
    // Whoever opens a review whose file is damaged gets to see the error.
    const isDone = await Review.isDone(target, { repo, storage }).catch(() => false);
    return isDone ? "done" : "new";
  }

  /** The pull requests that can be opened without GitHub, newest first. */
  loadedPullRequests(repo: GitRepo): PullRequestSummary[] {
    return this.contextOf(repo, () => {}).pullRequests.loaded;
  }

  /** Drops what the agent did not finish. Whatever it finished is already saved. */
  async stop(repo: GitRepo, target: ReviewTarget): Promise<void> {
    await this.busy.get(keyOf(repo, target))?.stop();
  }

  async close(): Promise<void> {
    await Promise.allSettled(
      [...this.opened.values()].map(async (opening) => (await opening).close()),
    );
  }

  private async load(key: string, repo: GitRepo, target: ReviewTarget): Promise<Review> {
    const context = this.contextOf(repo, () => this.notify(key, review));
    const review: Review = await Review.open(target, context);
    return review;
  }

  private notify(key: string, review: Review): void {
    this.listener.onChange(review);
    if (review.isBusy === this.busy.has(key)) return;
    if (review.isBusy) this.busy.set(key, review);
    else this.busy.delete(key);
    this.listener.onStateChange(review);
  }
}

function keyOf({ root }: GitRepo, target: ReviewTarget): string {
  return JSON.stringify([root, target.kind, idOf(target)]);
}
