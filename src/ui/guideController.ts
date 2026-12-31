import { basename, posix } from "node:path";
import * as vscode from "vscode";
import type { GitRepo } from "../adapters/git";
import { lineChanges } from "../core/diff";
import {
  type Guide,
  type PlacedCallout,
  type PlacedGuide,
  type PlacedLink,
  placeGuide,
  ROLE_NAMES,
} from "../core/guide";
import { t } from "../core/l10n";
import type { Change } from "../core/model";
import { CodeQuestion } from "../review/question";
import type { Subject } from "../review/subject";
import type { CanvasData } from "../webview/guide/protocol";
import type { AgentTree } from "./agentTree";
import { commandUri } from "./commandUri";
import type { DiscussionsView } from "./discussionsView";
import { reportErrors } from "./errors";
import type { GuideCanvas } from "./guideCanvas";
import { buildGuideTree, OPEN_CODE } from "./guideTree";
import { SourceFiles } from "./sourceFiles";
import { subjectContext } from "./subjectContext";
import type { ThreadItem, Threads } from "./threads";

/** Takes the id of a callout. */
export const OPEN_CANVAS = "reviewBuddy.openCanvas";

interface GuideViews {
  tree: AgentTree;
  threads: Threads;
  canvas: GuideCanvas;
  discussions: DiscussionsView;
}

/** Everything on screen about one guide. It is prepared first and then replaced as a whole. */
interface View {
  subject: Subject;
  change: Change;
  files: SourceFiles;
  /** What `guide` was derived from. */
  source: Guide | undefined;
  guide: PlacedGuide | undefined;
  /** The code the reader went to last. Callouts only appear in editors once there is some. */
  opened?: { path: string; line: number };
}

/** Presents the guide of a change or a question: on a canvas, as an outline and in the code. */
export class GuideController {
  private view: View | undefined;
  /** The latest call of `show`. Only that one takes effect. */
  private requested: { subject?: Subject } = {};
  private readonly writing = new Set<{ subject: Subject }>();
  /** Everything asked so far. A second object for one question would compete for its files. */
  private readonly questions = new Map<string, CodeQuestion>();

  constructor(
    private readonly storage: string,
    private readonly views: GuideViews,
  ) {
    this.render();
  }

  /** What the user picked last. */
  get subject(): Subject | undefined {
    return this.requested.subject;
  }

  /** Shows the guide of a subject, if it has one. Leaves the views alone if nothing changed. */
  async show(subject: Subject): Promise<void> {
    const request = { subject };
    this.requested = request;
    if (!this.isUpToDate(subject)) {
      const view = await loadView(subject);
      if (this.requested !== request) return; // The user already picked something else.
      const previous = this.view?.subject;
      this.view = view;
      this.views.tree.show(view.guide ? buildGuideTree(view.guide) : []);
      this.views.canvas.update(toCanvasData(view));
      this.render();
      // Reviews belong to the review controller.
      if (previous !== subject && previous instanceof CodeQuestion)
        reportErrors(previous.release());
    }
  }

  /** Shows a subject again after it changed, unless the user picked another one. */
  async showAgain(subject: Subject): Promise<void> {
    if (this.subject === subject) await this.show(subject);
  }

  /** Draws the guide of a subject and writes it first if it is missing or out of date. */
  async guideThrough(subject: Subject): Promise<void> {
    await this.show(subject);
    if (this.view?.subject !== subject) return; // The user already picked something else.
    if (!subject.isGuideCurrent) await this.write(subject, false);
    if (this.view?.subject === subject && this.view.guide) this.openCanvas();
  }

  async ask(repo: GitRepo): Promise<void> {
    const text = await vscode.window.showInputBox({
      title: t("Ask How Something Works"),
      placeHolder: t("How does a failed login get back to the login page?"),
      prompt: t("The answer is a guide through the code of the current commit."),
    });
    if (!text?.trim()) return;
    const request = {};
    this.requested = request;
    const context = subjectContext(repo, this.storage, () => this.render());
    const opened = await CodeQuestion.open(text.trim(), context);
    const known = this.questions.get(opened.id);
    await known?.discussions.locate(known.change); // Files on disk may have changed.
    if (this.requested !== request) return; // The user already picked something else.
    const question = known ?? opened;
    this.questions.set(question.id, question);
    this.render();
    await this.guideThrough(question);
  }

  async recreate(): Promise<void> {
    if (this.view) await this.write(this.view.subject, true);
  }

  async stop(): Promise<void> {
    await this.view?.subject.stop();
  }

  async close(): Promise<void> {
    this.requested = {};
    this.view = undefined;
    await Promise.allSettled([...this.questions.values()].map((question) => question.release()));
  }

  openCanvas(callout?: string): void {
    this.views.canvas.open(callout);
  }

  /** Opens code of the guide in an editor, with the callouts beside it. */
  async openCode(path: string, line: number): Promise<void> {
    const { view } = this;
    if (!view) return;
    const opened = { path, line };
    view.opened = opened;
    // Files on disk may have been edited since the last time.
    const files = await loadFiles(view);
    const isWanted = this.subject === view.subject && view.opened === opened;
    if (this.view !== view || !isWanted) return; // The user moved on.
    view.files = files;
    this.render();
    await files.open(path, line);
  }

  render(): void {
    const { view } = this;
    setContext("guideActive", view !== undefined);
    setContext("guideAvailable", view?.guide !== undefined);
    const isWorking = view !== undefined && this.isWorking(view.subject);
    setContext("guideRunning", isWorking);
    this.views.tree.describe({
      description: view?.subject.change.title,
      message: view && !isWorking ? describeStatus(view) : undefined,
      steps: isWorking ? view.subject.steps : undefined,
    });
    this.views.threads.show(view ? placeThreads(view) : []);
    this.views.discussions.show("guide", view?.subject);
  }

  private async write(subject: Subject, again: boolean): Promise<void> {
    const operation = { subject };
    this.writing.add(operation);
    this.render();
    try {
      const location = { viewId: "reviewBuddy.guide" };
      await vscode.window.withProgress({ location }, () => subject.createGuide(again));
    } finally {
      this.writing.delete(operation);
      this.render();
      await this.showAgain(subject);
    }
  }

  /** Other work on a review shows in the view of the changes. */
  private isWorking(subject: Subject): boolean {
    const isWriting = [...this.writing].some((operation) => operation.subject === subject);
    return isWriting || (subject instanceof CodeQuestion && subject.steps.length > 0);
  }

  private isUpToDate(subject: Subject): boolean {
    const { view } = this;
    return (
      view?.subject === subject && view.source === subject.guide && view.change === subject.change
    );
  }
}

function describeStatus({ subject, guide }: View): string | undefined {
  if (!guide) return undefined;
  if (!subject.isGuideCurrent) return t("The guide is out of date. Refresh to update it.");
  const { dropped } = guide;
  return dropped > 0 ? t("Left out {0} callouts that do not match the code.", dropped) : undefined;
}

async function loadView(subject: Subject): Promise<View> {
  const { repo, change, guide: source } = subject;
  const read = async (path: string) => `${await repo.read(change.head, path)}`;
  const guide = source && (await placeGuide(source, read));
  const files = await loadFiles({ subject, change, guide });
  return { subject, change, files, source, guide };
}

function loadFiles({ subject, change, guide }: Pick<View, "subject" | "change" | "guide">) {
  const paths = guide?.files.map(({ path }) => path) ?? [];
  return SourceFiles.create(subject.repo, change.head, paths);
}

function toCanvasData({ subject, change, guide }: View): CanvasData | undefined {
  if (!guide) return undefined;
  const { title, files } = change;
  const shown = new Set(guide.files.map(({ path }) => path));
  const changes = files
    .filter(({ path, hunks }) => shown.has(path) && hunks.length > 0)
    .map(({ path, hunks }) => [path, lineChanges(hunks)]);
  return {
    title,
    guide,
    repository: basename(subject.repo.root),
    changes: Object.fromEntries(changes),
  };
}

function placeThreads({ guide, files, opened }: View): ThreadItem[] {
  if (!guide || !opened) return [];
  return guide.callouts.map((callout) => ({
    key: callout.id,
    uri: files.uri(callout.path),
    range: callout,
    label: [ROLE_NAMES[callout.role], ...(callout.gotcha ? [t("gotcha")] : [])].join(" · "),
    comments: [{ body: renderCallout(callout, guide) }],
    expanded: contains(callout, opened.path, opened.line),
  }));
}

function contains(callout: PlacedCallout, path: string, line: number): boolean {
  return callout.path === path && callout.line <= line && line <= callout.endLine;
}

function renderCallout(callout: PlacedCallout, guide: PlacedGuide): vscode.MarkdownString {
  const links = guide.links.flatMap((link) => {
    if (link.from === callout.id) return [`→ ${link.label}: ${renderEnd(link, "target", guide)}`];
    if (link.to === callout.id) return [`← ${link.label}: ${renderEnd(link, "source", guide)}`];
    return [];
  });
  const canvas = `[${t("Show on the canvas")}](${commandUri(OPEN_CANVAS, callout.id)})`;
  const body = new vscode.MarkdownString(
    [`**${callout.title}**`, callout.body, [...links, canvas].join("  \n")].join("\n\n"),
  );
  body.isTrusted = { enabledCommands: [OPEN_CODE, OPEN_CANVAS] };
  return body;
}

function renderEnd(link: PlacedLink, end: "source" | "target", { externals }: PlacedGuide): string {
  const { node, line } = link[end];
  if (line === undefined) {
    const id = end === "source" ? link.from : link.to;
    return externals.find((external) => external.id === id)?.name ?? id;
  }
  return `[${posix.basename(node)}:${line + 1}](${commandUri(OPEN_CODE, node, line)})`;
}

function setContext(key: string, value: boolean): void {
  vscode.commands.executeCommand("setContext", `reviewBuddy.${key}`, value);
}
