import { join, relative } from "node:path";
import * as vscode from "vscode";
import type { Discussion, Exchange, Passage } from "../core/discussions";
import { t } from "../core/l10n";
import type { State } from "../review/discussions";
import type { Subject } from "../review/subject";
import { parseRevisionUri, revisionUri } from "./documents";
import { type ThreadComment, type ThreadItem, Threads } from "./threads";

/** A discussion and the subject it belongs to. */
interface Entry {
  subject: Subject;
  discussion: Discussion;
}

/** Lets the reviewer ask about code in editors. The answers appear below it. */
export class DiscussionsView implements vscode.Disposable {
  private readonly threads = new Threads(
    "reviewBuddy.discussions",
    t("Code Review Buddy Questions"),
  );
  private readonly subjects: Partial<Record<"review" | "guide", Subject>> = {};

  constructor() {
    this.threads.controller.options = { placeHolder: t("Ask about this code") };
    this.threads.controller.commentingRangeProvider = {
      provideCommentingRanges: ({ uri, lineCount }) =>
        parseRevisionUri(uri) ? [new vscode.Range(0, 0, lineCount - 1, 0)] : [],
    };
  }

  /** Shows the discussions of a subject, in place of the one before it. */
  show(owner: "review" | "guide", subject: Subject | undefined): void {
    this.subjects[owner] = subject;
    this.threads.show(this.entries().map(toThread));
  }

  /** Asks about the selection, or the line of the cursor. */
  async askAboutSelection(): Promise<void> {
    const { document, selection } = vscode.window.activeTextEditor ?? {};
    if (!document || !selection) return;
    this.find(document.uri); // Complains before the question is typed.
    const question = await vscode.window.showInputBox({
      title: t("Ask About This Code"),
      placeHolder: t("Can this be called twice?"),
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
    await subject.discussions.start({ ...place, ...readLines(document, range) }, question.trim());
  }

  /** Finds what the document in the active editor belongs to. */
  private find(uri: vscode.Uri): { subject: Subject; place: Place } {
    const { review, guide } = this.subjects;
    // Both can contain the document. Guides show code in plain editors, reviews show differences.
    const isPlain =
      vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputText;
    for (const subject of isPlain ? [guide, review] : [review, guide]) {
      const place = subject && placeOf(uri, subject);
      if (place) return { subject, place };
    }
    throw new Error(t("Open the commit, pull request or guide that this code belongs to first."));
  }

  private entries(): Entry[] {
    const subjects = new Set(Object.values(this.subjects).filter((subject) => subject));
    return [...subjects].flatMap((subject) =>
      subject.discussions.visible.map((discussion) => ({ subject, discussion })),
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

function uriOf({ version, path }: Place, { repo, change }: Subject): vscode.Uri {
  return version === "disk"
    ? vscode.Uri.file(join(repo.root, path))
    : revisionUri(repo.root, change[version], path);
}

function readLines(document: vscode.TextDocument, { start, end }: vscode.Range) {
  // Selecting complete lines leaves the cursor at the start of the next one.
  const endLine = end.character === 0 ? Math.max(start.line, end.line - 1) : end.line;
  const lines = [];
  for (let line = start.line; line <= endLine; line++) lines.push(document.lineAt(line).text);
  const selected = start.line === end.line && document.getText(new vscode.Range(start, end));
  return { line: start.line, endLine, text: lines.join("\n"), selection: selected || undefined };
}

function toThread({ subject, discussion }: Entry): ThreadItem {
  const { id, passage, exchanges } = discussion;
  const { line, endLine } = passage;
  const state = subject.discussions.stateOf(discussion);
  return {
    ...{ key: id, uri: uriOf(passage, subject), range: passage, expanded: true },
    label:
      line === endLine
        ? t("Question about line {0}", line + 1)
        : t("Question about lines {0}–{1}", line + 1, endLine + 1),
    comments: exchanges.flatMap((exchange, i) =>
      toComments(exchange, i === exchanges.length - 1 ? state : "done"),
    ),
    ...{ canReply: state === "done", state },
  };
}

const PROGRESS: Record<State, string> = {
  waiting: `$(loading~spin) ${t("Waiting for the agent to finish its current work")}`,
  answering: `$(loading~spin) ${t("Working on it")}`,
  done: "",
};

function toComments({ question, answer }: Exchange, state: State): ThreadComment[] {
  const text = answer ?? (state === "done" ? `_${t("No answer.")}_` : "");
  // One line whose height does not change, because it moves the code below.
  const body = new vscode.MarkdownString(`${text}\n\n${PROGRESS[state]}`, state !== "done");
  return [{ author: t("You"), body: new vscode.MarkdownString(question) }, { body }];
}
