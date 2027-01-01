import { isDeepStrictEqual } from "node:util";
import * as vscode from "vscode";
import type { GitRepo } from "../adapters/git";
import { GitHub } from "../adapters/github";
import { isEmpty } from "../core/explanations";
import type { Change, FileChange, ReviewTarget } from "../core/model";
import { placeNotes } from "../core/notes";
import { isAboutTests, TestCode } from "../core/testCode";
import { Review } from "../review/review";
import type { ChangesView, ListedFile } from "./changesView";
import { DiffEditors } from "./diffEditors";
import type { DiscussionsView } from "./discussionsView";
import type { GeneratedDocuments } from "./documents";
import { reportErrors } from "./errors";
import type { GuideController } from "./guideController";
import type { NoteItem, NotesView } from "./notesView";
import { testSettings } from "./settings";
import { subjectContext } from "./subjectContext";

const HIDE_TESTS_KEY = "tests.hidden";
const OVERVIEW = "Overview";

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
  /** The test code in that version. */
  tests: TestCode;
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
    const next = await withProgress(async () => {
      await known?.update();
      return this.prepare(known ?? (await this.load(repo, target)));
    });
    if (this.requested !== request) return; // The user already picked something else.

    const { review } = next;
    const previous = this.active?.review;
    this.reviews.set(key, review);
    this.active = next;
    this.render();
    if (previous && previous !== review) reportErrors(previous.release());

    await this.views.guide.show(review);
    if (this.active?.review !== review) return;
    await this.openEditors();
    const isNew = previous !== review;
    if (isNew && this.active?.review === review && review.isUnexplained) await this.explain(review);
  }

  /** Shows new pushes, but leaves it to the user whether the agent explains them. */
  async followPushes(): Promise<void> {
    const review = this.active?.review;
    if (review?.target.kind === "pullRequest") await withProgress(() => this.update(review));
  }

  /** Follows new pushes, then explains what is missing or, if asked to do it `again`, everything. */
  async refresh(again: boolean): Promise<void> {
    const review = this.active?.review;
    if (!review) return;
    await withProgress(() => this.update(review));
    if (this.active?.review !== review) return;
    await (again ? withProgress(() => review.regenerate()) : this.explain(review));
  }

  /** Follows new pushes, then writes the guide on screen unless it is current, or in any case. */
  async refreshGuide(again: boolean): Promise<void> {
    const { guide } = this.views;
    const { subject } = guide;
    const review = this.active?.review;
    // A guide can also answer a question, which has nothing to follow.
    if (review && review === subject) await withProgress(() => this.update(review), "guide");
    if (!subject || subject !== guide.subject) return;
    await (again ? guide.recreate() : guide.guideThrough(subject));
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
    if (!active) throw new Error("Open a commit or a pull request first.");
    await this.views.guide.guideThrough(active.review);
  }

  async showOverview(): Promise<void> {
    await this.views.documents.show(OVERVIEW);
  }

  async openChanges(): Promise<void> {
    const { active } = this;
    if (!active) return;
    const next = await this.prepare(active.review);
    if (this.active?.review !== active.review) return; // The user already picked something else.
    this.active = next;
    this.render();
    await this.openEditors();
  }

  /** Applies changed settings, except to editors that are already open. */
  async applySettings(): Promise<void> {
    const { active } = this;
    if (active) active.tests = await findTests(active.review.repo, active.editors.change);
    this.render();
  }

  async openFile(file: FileChange): Promise<void> {
    await this.active?.editors.open(file);
  }

  async explainChange(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const { active } = this;
    if (!editor || !active) return;
    const hunk = active.editors.hunkAt(editor.document.uri, editor.selection.active.line);
    if (!hunk) throw new Error("Place the cursor on a change to explain it.");
    await withProgress(() => active.review.explainHunk(hunk));
  }

  async setTestsHidden(hidden: boolean): Promise<void> {
    await this.context.workspaceState.update(HIDE_TESTS_KEY, hidden);
    this.render();
    await this.openChanges();
  }

  render(): void {
    const { review, editors } = this.active ?? {};
    const files = this.listFiles();
    setContext("active", review !== undefined);
    setContext("running", isWorking(review));
    setContext("upToDate", review !== undefined && isEmpty(review.gap));
    setContext("testsHidden", this.testsHidden);
    this.views.notes.show(this.placeNotes());
    this.views.documents.update(OVERVIEW, review ? renderOverview(review) : "");
    this.views.guide.render();
    this.views.discussions.show("review", review, editors && ((path) => editors.base(path)));
    this.views.changes.update(
      review &&
        editors && {
          files,
          hiddenFiles: editors.change.files.length - files.length,
          message: describeStatus(review),
          steps: isWorking(review) ? review.steps : undefined,
        },
    );
  }

  private load(repo: GitRepo, target: ReviewTarget): Promise<Review> {
    const context = subjectContext(repo, this.storage, () => this.render());
    return Review.open(target, { ...context, github: new GitHub(repo) });
  }

  /**
   * Gets the latest known version of a review ready to be shown. If the agent finds more tests
   * later, they stay in open editors, because opening those again would take the focus.
   */
  private async prepare(review: Review): Promise<ActiveReview> {
    const { repo, change, explanations } = review;
    const tests = await findTests(repo, change);
    const hidden = (this.testsHidden ? change.files : []).map(
      (file) => [file, tests.exclude(file, explanations.hunks).replacements] as const,
    );
    return { review, tests, editors: new DiffEditors(repo.root, change, new Map(hidden)) };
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
    const { active, testsHidden } = this;
    if (!active) return [];
    const { hunks } = active.review.explanations;
    return active.editors.change.files.flatMap((file) => {
      const { isTest, replacements, ...rest } = active.tests.exclude(file, hunks);
      if (testsHidden && isTest) return [];
      const { additions, deletions } = testsHidden ? rest : file;
      const isPartial = testsHidden && replacements.length > 0;
      return [{ file, isTest, additions, deletions, isPartial }];
    });
  }

  private placeNotes(): NoteItem[] {
    const { active, testsHidden } = this;
    if (!active) return [];
    const { hunks } = active.review.explanations;
    return active.editors.change.files.flatMap((file) => {
      const uri = active.editors.current(file);
      const tests = active.tests.linesOf(file, hunks);
      return file.hunks.flatMap((hunk) => {
        const { notes = [], headings } = hunks[hunk.id] ?? {};
        return placeNotes(hunk, notes)
          .map((note, i) => ({ key: `${hunk.id} ${i}`, uri, note, headings }))
          .filter(({ note }) => !testsHidden || !isAboutTests(hunk, note, tests));
      });
    });
  }
}

/** Starts over if the settings change meanwhile, so the result always belongs to the latest ones. */
async function findTests(repo: GitRepo, change: Change): Promise<TestCode> {
  const settings = testSettings();
  const tests = await TestCode.find(change.files, settings, (ids) => repo.readBlobs(ids));
  return isDeepStrictEqual(settings, testSettings()) ? tests : findTests(repo, change);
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
  if (gap.hunks.length === 0) return "The overview is out of date. Refresh to update it.";
  return `${gap.hunks.length} changes are not explained yet. Refresh to explain them.`;
}

function renderOverview({ change, explanations }: Review): string {
  return `# ${change.title}\n\n${explanations.overview ?? "_No overview yet._"}\n`;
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
