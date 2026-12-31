import type { Forge } from "../adapters/forge";
import {
  digest,
  type Explanations,
  findGap,
  type Gap,
  isEmpty,
  merge,
  mergePartial,
  type Scope,
} from "../core/explanations";
import type { Change, Hunk, ReviewTarget } from "../core/model";
import { describeChange, explainPrompt, renderHunks } from "./prompt";
import { Store } from "./store";
import { Subject, type SubjectContext, type SubjectRecord } from "./subject";

export interface ReviewContext extends SubjectContext {
  forge: Forge;
}

type ReviewRecord = SubjectRecord & Explanations;

/** One commit or pull request under review, together with its explanations. */
export class Review extends Subject<ReviewRecord> {
  private updating: Promise<void> | undefined;

  private constructor(
    readonly target: ReviewTarget,
    /** Reads what the target is right now. */
    private readonly load: () => Promise<Change>,
    private current: Change,
    private readonly forge: Forge,
    context: ReviewContext,
    store: Store<ReviewRecord>,
    record: ReviewRecord,
  ) {
    super(context, store, record);
  }

  static async open(target: ReviewTarget, context: ReviewContext): Promise<Review> {
    const { repo, storage, forge } = context;
    const name = target.kind === "commit" ? `commit-${target.sha}` : `pr-${target.number}`;
    const store = new Store<ReviewRecord>(storage, repo.root, name);
    const load = () => resolve(target, context);
    const [change, record] = await Promise.all([load(), store.load()]);
    const review = new Review(target, load, change, forge, context, store, {
      hunks: {},
      ...record,
    });
    await review.discussions.locate(change);
    return review;
  }

  get change(): Change {
    return this.current;
  }

  get explanations(): Readonly<Explanations> {
    return this.record;
  }

  get gap(): Gap {
    return findGap(this.current.files, this.record, this.context.settings().scope);
  }

  /** Whether no run has completed yet, so there is nothing useful to show. */
  get isUnexplained(): boolean {
    return this.record.overviewOf === undefined;
  }

  /** Picks up new pushes. Explanations of hunks that did not change stay valid. */
  update(): Promise<void> {
    this.updating ??= this.reload().finally(() => {
      this.updating = undefined;
    });
    return this.updating;
  }

  /** Explains whatever is missing or out of date. */
  explainGap(): Promise<void> {
    return this.session.enqueue(() => this.explain(this.gap, this.context.settings().scope));
  }

  explainHunk(hunk: Hunk): Promise<void> {
    return this.session.enqueue(() => this.explain({ hunks: [hunk], overview: false }, "all"));
  }

  /** Discards the explanations and the conversation, and explains the change again. */
  regenerate(): Promise<void> {
    return this.session.enqueue(() => {
      this.record = { ...this.record, hunks: {}, overview: undefined, overviewOf: undefined };
      this.session.conversation = undefined;
      return this.explain(this.gap, this.context.settings().scope);
    });
  }

  private async reload(): Promise<void> {
    const change = await this.load();
    await this.discussions.locate(change);
    this.current = change;
    this.context.onChange();
  }

  private async explain(gap: Gap, scope: Scope): Promise<void> {
    if (isEmpty(gap)) return;
    const { language, explainInstructions: instructions } = this.context.settings();
    const { files, head } = this.current;
    try {
      const answer = await this.session.ask({
        revision: head,
        hunks: renderHunks(files, gap),
        prompt: explainPrompt(this.describe(), gap, scope, { instructions, language }),
        onPartial: (partial) => {
          mergePartial(this.record, partial, gap);
          this.context.onChange();
        },
      });
      if (!answer) return;
      merge(this.record, answer, gap);
      if (gap.overview && answer.overview) this.record.overviewOf = digest(files);
    } finally {
      await this.save(); // Also keeps the notes of an interrupted run.
    }
  }

  protected describe(): string {
    return describeChange(this.target, this.current, this.repo.root, this.forge);
  }
}

async function resolve(target: ReviewTarget, { repo, forge }: ReviewContext): Promise<Change> {
  if (target.kind === "pullRequest") {
    const { title, base, head } = await forge.resolve(target.number);
    const files = await repo.diff({ base, head });
    return { title: `${forge.sign}${target.number} ${title}`, base, head, files };
  }
  const commit = await repo.commit(target.sha);
  const revisions = await repo.commitRevisions(commit);
  const [subject = ""] = commit.message.split("\n");
  const title = `${commit.sha.slice(0, 8)} ${subject}`;
  return { title, ...revisions, files: await repo.diff(revisions) };
}
