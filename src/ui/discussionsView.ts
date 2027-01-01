import { join, relative } from "node:path";
import * as vscode from "vscode";
import type { Discussion, Exchange, Passage } from "../core/discussions";
import { fromReplaced, mapSpan, type Replacement, toReplaced } from "../core/replacements";
import type { State } from "../review/discussions";
import type { Subject } from "../review/subject";
import { parseRevisionUri, revisionUri } from "./documents";
import { type ThreadComment, type ThreadItem, Threads } from "./threads";

/** Finds the document that shows the base version of a file. */
export type BaseDocument = (path: string) => vscode.Uri;

interface Shown {
  subject: Subject;
  baseDocument: BaseDocument;
}

/** A discussion and what it belongs to. */
interface Entry extends Shown {
  discussion: Discussion;
}

/** Lets the reviewer ask about code in editors. The answers appear below it. */
export class DiscussionsView implements vscode.Disposable {
  private readonly threads = new Threads("reviewBuddy.discussions", "Code Review Buddy Questions");
  private readonly shown: Partial<Record<"review" | "guide", Shown>> = {};

  constructor() {
    this.threads.controller.options = { placeHolder: "Ask about this code" };
    this.threads.controller.commentingRangeProvider = {
      provideCommentingRanges: ({ uri, lineCount }) =>
        parseRevisionUri(uri) ? [new vscode.Range(0, 0, lineCount - 1, 0)] : [],
    };
  }

  /** Shows the discussions of a subject, in place of the one before it. */
  show(owner: "review" | "guide", subject: Subject | undefined, baseDocument?: BaseDocument): void {
    this.shown[owner] = subject && {
      subject,
      baseDocument:
        baseDocument ?? ((path) => revisionUri(subject.repo.root, subject.change.base, path)),
    };
    this.threads.show(this.entries().flatMap(toThread));
  }

  /** Asks about the selection, or the line of the cursor. */
  async askAboutSelection(): Promise<void> {
    const { document, selection } = vscode.window.activeTextEditor ?? {};
    if (!document || !selection) return;
    this.find(document.uri); // Complains before the question is typed.
    const question = await vscode.window.showInputBox({
      title: "Ask About This Code",
      placeHolder: "Can this be called twice?",
    });
    await this.start(document, selection, question);
  }

  /** Asks what was typed into a thread. */
  async submit({ thread, text }: vscode.CommentReply): Promise<void> {
    const entry = this.entryOf(thread);
    if (entry) return entry.subject.discussions.ask(entry.discussion, text);
    const { uri, range } = thread;
    this.find(uri); // Complains while the text is still there.
    thread.dispose(); // Only holds the input box of a new question.
    const document = await vscode.workspace.openTextDocument(uri);
    await this.start(document, range ?? new vscode.Range(0, 0, 0, 0), text);
  }

  stop(thread: vscode.CommentThread): void {
    const { subject, discussion } = this.entryOf(thread) ?? {};
    if (discussion) subject?.discussions.stop(discussion);
  }

  async remove(thread: vscode.CommentThread): Promise<void> {
    const { subject, discussion } = this.entryOf(thread) ?? {};
    if (discussion) await subject?.discussions.remove(discussion);
  }

  dispose(): void {
    this.threads.dispose();
  }

  private async start(
    document: vscode.TextDocument,
    range: vscode.Range,
    question: string | undefined,
  ): Promise<void> {
    if (!question?.trim()) return;
    const { subject, place } = this.find(document.uri);
    const passage = { ...place, ...readLines(document, range) };
    await subject.discussions.start(toBase(passage, replacementsOf(document.uri)), question.trim());
  }

  /** Finds what the document in the active editor belongs to. */
  private find(uri: vscode.Uri): { subject: Subject; place: Place } {
    const { review, guide } = this.shown;
    // Both can contain the document. Guides show code in plain editors, reviews show differences.
    const isPlain =
      vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputText;
    for (const shown of isPlain ? [guide, review] : [review, guide]) {
      const place = shown && placeOf(uri, shown.subject);
      if (place) return { subject: shown.subject, place };
    }
    throw new Error("Open the commit, pull request or guide that this code belongs to first.");
  }

  private entries(): Entry[] {
    const { review, guide } = this.shown;
    // The guide of the review has the same discussions.
    const shown = [review, guide?.subject === review?.subject ? undefined : guide];
    return shown.flatMap((one) =>
      one ? one.subject.discussions.visible.map((discussion) => ({ ...one, discussion })) : [],
    );
  }

  private entryOf(thread: vscode.CommentThread): Entry | undefined {
    const id = this.threads.keyOf(thread);
    return this.entries().find(({ discussion }) => discussion.id === id);
  }
}

type Place = Pick<Passage, "version" | "path">;

function placeOf(uri: vscode.Uri, { repo, change }: Subject): Place | undefined {
  if (uri.scheme === "file") {
    const path = relative(repo.root, uri.fsPath);
    return path.startsWith("..") ? undefined : { version: "disk", path };
  }
  const { root, revision, path = "" } = parseRevisionUri(uri) ?? {};
  if (root !== repo.root) return undefined;
  if (revision === change.head) return { version: "head", path };
  return revision === change.base ? { version: "base", path } : undefined;
}

function uriOf({ version, path }: Place, { subject, baseDocument }: Shown): vscode.Uri {
  const { repo, change } = subject;
  if (version === "disk") return vscode.Uri.file(join(repo.root, path));
  return version === "base" ? baseDocument(path) : revisionUri(repo.root, change.head, path);
}

/** What hides code in a document of the base version. */
function replacementsOf(uri: vscode.Uri): Replacement[] {
  return parseRevisionUri(uri)?.overlay?.replacements ?? [];
}

function toBase(passage: Passage, replacements: Replacement[]): Passage {
  const span = mapSpan(passage, (line) => fromReplaced(line, replacements));
  if (!span) throw new Error("Test code is hidden here. Show it to ask about this code.");
  return { ...passage, ...span };
}

function readLines(document: vscode.TextDocument, { start, end }: vscode.Range) {
  // Selecting complete lines leaves the cursor at the start of the next one.
  const endLine = end.character === 0 ? Math.max(start.line, end.line - 1) : end.line;
  const lines = [];
  for (let line = start.line; line <= endLine; line++) lines.push(document.lineAt(line).text);
  const selected = start.line === end.line && document.getText(new vscode.Range(start, end));
  return { line: start.line, endLine, text: lines.join("\n"), selection: selected || undefined };
}

/** Returns nothing if some of the code is hidden. */
function toThread({ discussion, ...shown }: Entry): ThreadItem[] {
  const { subject } = shown;
  const { id, passage, exchanges } = discussion;
  const { line, endLine } = passage;
  const uri = uriOf(passage, shown);
  const range = mapSpan(passage, (at) => toReplaced(at, replacementsOf(uri)));
  if (!range) return [];
  const state = subject.discussions.stateOf(discussion);
  const lines = line === endLine ? `line ${line + 1}` : `lines ${line + 1}–${endLine + 1}`;
  return [
    {
      ...{ key: id, uri, range, expanded: true },
      label: `Question about ${lines}`,
      comments: exchanges.flatMap((exchange, i) =>
        toComments(exchange, i === exchanges.length - 1 ? state : "done"),
      ),
      ...{ canReply: state === "done", state },
    },
  ];
}

const PROGRESS: Record<State, string> = {
  waiting: "$(loading~spin) Waiting for the agent to finish its current work",
  answering: "$(loading~spin) Working on it",
  done: "",
};

function toComments({ question, answer }: Exchange, state: State): ThreadComment[] {
  const text = answer ?? (state === "done" ? "_No answer._" : "");
  // One line whose height does not change, because it moves the code below.
  const body = new vscode.MarkdownString(`${text}\n\n${PROGRESS[state]}`, state !== "done");
  return [{ author: "You", body: new vscode.MarkdownString(question) }, { body }];
}
