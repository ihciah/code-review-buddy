import * as vscode from "vscode";
import type { GitRepo } from "../adapters/git";
import { GitHub } from "../adapters/github";
import { isEmpty } from "../core/explanations";
import { t } from "../core/l10n";
import type { Change, FileChange, ReviewTarget } from "../core/model";
import { placeNotes } from "../core/notes";
import { isTestFile, testFileMatcher } from "../core/testFiles";
import { Review } from "../review/review";
import type { ChangesView, ListedFile } from "./changesView";
import { DiffEditors } from "./diffEditors";
import type { DiscussionsView } from "./discussionsView";
import type { GeneratedDocuments } from "./documents";
import { reportErrors } from "./errors";
import type { GuideController } from "./guideController";
import type { NoteItem, NotesView } from "./notesView";
import { testPatterns } from "./settings";
import { subjectContext } from "./subjectContext";

const HIDE_TESTS_KEY = "tests.hidden";
const OVERVIEW = t("Overview");

interface ReviewViews {
  changes: ChangesView;
  notes: NotesView;
  documents: GeneratedDocuments;
  guide: GuideController;
  discussions: DiscussionsView;
}

interface ActiveReview {
  review: Review;
  /** Decides which version of the change is on screen. The review may already know a newer one. */
  editors: DiffEditors;
}

/** Owns the review on screen and keeps the views in sync with it. */
export class ReviewController {
  private active: ActiveReview | undefined;
  /** Identifies the latest call of `open`. Only that one takes effect. */
  private requested: symbol | undefined;
  /** Everything reviewed so far. A second object for one target would compete for its files. */
  private readonly reviews = new Map<string, Review>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly storage: string,
    private readonly views: ReviewViews,
  ) {
    this.render();
  }

  async open(repo: GitRepo, target: ReviewTarget): Promise<void> {
    const request = Symbol("open");
    this.requested = request;
    const key = JSON.stringify([repo.root, target]);
    const known = this.reviews.get(key);
    if (known && known === this.active?.review) {
      await this.views.guide.show(known);
      return this.openChanges();
    }
    const review = await withProgress(async () => {
      await known?.update();
      return known ?? this.load(repo, target);
    });
    if (this.requested !== request) return; // The user already picked something else.

    const previous = this.active?.review;
    this.reviews.set(key, review);
    this.active = { review, editors: new DiffEditors(repo.root, review.change) };
    this.render();
    if (previous) reportErrors(previous.release());

    await this.views.guide.show(review);
    if (this.active?.review !== review) return;
    await this.openEditors();
    if (this.active?.review === review && review.isUnexplained) await this.explain(review);
  }

  /** Follows new pushes, then explains what is missing. */
  async refresh(): Promise<void> {
    const review = this.active?.review;
    if (!review) return;
    await withProgress(() => this.update(review));
    if (this.active?.review === review) await this.explain(review);
  }

  /** Follows new pushes, then writes the guide on screen if it is missing or out of date. */
  async refreshGuide(): Promise<void> {
    const { guide } = this.views;
    const { subject } = guide;
    const review = this.active?.review;
    // A guide can also answer a question, which has nothing to follow.
    if (review && review === subject) await withProgress(() => this.update(review), "guide");
    if (subject && subject === guide.subject) await guide.guideThrough(subject);
  }

  async regenerate(): Promise<void> {
    await withProgress(() => this.active?.review.regenerate());
  }

  async stop(): Promise<void> {
    await this.active?.review.stop();
  }

  async close(): Promise<void> {
    this.requested = undefined;
    this.active = undefined;
    await Promise.allSettled([...this.reviews.values()].map((review) => review.release()));
  }

  async guideThroughChange(): Promise<void> {
    const { active } = this;
    if (!active) throw new Error(t("Open a commit or a pull request first."));
    await this.views.guide.guideThrough(active.review);
  }

  async showOverview(): Promise<void> {
    await this.views.documents.show(OVERVIEW);
  }

  async openChanges(): Promise<void> {
    const { active } = this;
    if (!active) return;
    active.editors = new DiffEditors(active.review.repo.root, active.review.change);
    this.render();
    await this.openEditors();
  }

  async openFile(file: FileChange): Promise<void> {
    await this.active?.editors.open(file);
  }

  async explainChange(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const { active } = this;
    if (!editor || !active) return;
    const hunk = active.editors.hunkAt(editor.document.uri, editor.selection.active.line);
    if (!hunk) throw new Error(t("Place the cursor on a change to explain it."));
    await withProgress(() => active.review.explainHunk(hunk));
  }

  async setTestsHidden(hidden: boolean): Promise<void> {
    await this.context.workspaceState.update(HIDE_TESTS_KEY, hidden);
    await this.openChanges();
    this.render();
  }

  render(): void {
    const { review, editors } = this.active ?? {};
    setContext("active", review !== undefined);
    setContext("running", isWorking(review));
    setContext("testsHidden", this.testsHidden);
    this.views.notes.show(this.placeNotes());
    this.views.documents.update(OVERVIEW, review ? renderOverview(review) : "");
    this.views.guide.render();
    this.views.discussions.show("review", review);
    this.views.changes.update(
      review &&
        editors && {
          files: this.listFiles(),
          hiddenTests: editors.change.files.length - this.listFiles().length,
          message: describeStatus(review),
          steps: isWorking(review) ? review.steps : undefined,
        },
    );
  }

  private load(repo: GitRepo, target: ReviewTarget): Promise<Review> {
    const context = subjectContext(repo, this.storage, () => this.render());
    return Review.open(target, { ...context, github: new GitHub(repo) });
  }

  /** Makes all views follow new pushes, unless the user opened another review meanwhile. */
  private async update(review: Review): Promise<void> {
    await review.update();
    const { active } = this;
    if (active?.review !== review || isSameRevision(active.editors.change, review.change)) return;
    await this.openChanges();
    await this.views.guide.showAgain(review);
  }

  private explain(review: Review): Promise<void> {
    return withProgress(() => review.explainGap());
  }

  private async openEditors(): Promise<void> {
    await this.active?.editors.openAll(this.listFiles().map(({ file }) => file));
  }

  private get testsHidden(): boolean {
    return this.context.workspaceState.get(HIDE_TESTS_KEY, false);
  }

  private listFiles(): ListedFile[] {
    const { active } = this;
    if (!active) return [];
    const matches = testFileMatcher(testPatterns());
    const { hunks } = active.review.explanations;
    return active.editors.change.files
      .map((file) => ({ file, isTest: isTestFile(file, matches, hunks) }))
      .filter(({ isTest }) => !isTest || !this.testsHidden);
  }

  private placeNotes(): NoteItem[] {
    const { active } = this;
    if (!active) return [];
    const { hunks } = active.review.explanations;
    return this.listFiles().flatMap(({ file }) =>
      file.hunks.flatMap((hunk) => {
        const { notes = [], headings, test } = hunks[hunk.id] ?? {};
        if (test && this.testsHidden) return [];
        const uri = active.editors.current(file);
        return placeNotes(hunk, notes).map((note, i) => ({
          ...{ key: `${hunk.id} ${i}`, uri, note, headings },
        }));
      }),
    );
  }
}

function isSameRevision(a: Change, b: Change): boolean {
  return a.base === b.base && a.head === b.head;
}

function isWorking(review: Review | undefined): boolean {
  return review !== undefined && review.steps.length > 0;
}

function describeStatus(review: Review): string | undefined {
  if (isWorking(review)) return undefined;
  const { gap } = review;
  if (isEmpty(gap)) return undefined;
  if (gap.hunks.length === 0) return t("The overview is out of date. Refresh to update it.");
  return t("{0} changes are not explained yet. Refresh to explain them.", gap.hunks.length);
}

function renderOverview({ change, explanations }: Review): string {
  return `# ${change.title}\n\n${explanations.overview ?? `_${t("No overview yet.")}_`}\n`;
}

function setContext(key: string, value: boolean): void {
  vscode.commands.executeCommand("setContext", `reviewBuddy.${key}`, value);
}

async function withProgress<T>(
  work: () => Promise<T> | undefined,
  view: "changes" | "guide" = "changes",
): Promise<T> {
  const location = { viewId: `reviewBuddy.${view}` };
  return vscode.window.withProgress({ location }, async () => (await work()) as T);
}
