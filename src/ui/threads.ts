import * as vscode from "vscode";

export interface ThreadItem {
  /** Identifies the thread between updates. */
  key: string;
  uri: vscode.Uri;
  /** 0-based lines. The thread appears below the last one. */
  range: { line: number; endLine: number };
  label: string;
  comments: ThreadComment[];
  expanded: boolean;
  canReply?: boolean;
  /** `commentThread` in the conditions of menus. */
  state?: string;
}

export interface ThreadComment {
  body: vscode.MarkdownString;
  author?: string;
  icon?: vscode.Uri;
}

/** Shows texts inside editors, as comment threads. */
export class Threads implements vscode.Disposable {
  readonly controller: vscode.CommentController;
  private readonly shown = new Map<string, { thread: vscode.CommentThread; item: ThreadItem }>();

  constructor(id: string, label: string) {
    this.controller = vscode.comments.createCommentController(id, label);
  }

  /** Replaces all threads. Unchanged ones are kept, so that they stay the way the user left them. */
  show(items: ThreadItem[]): void {
    const wanted = new Map(items.map((item) => [`${item.uri} ${item.key}`, item]));
    for (const [key, { thread }] of this.shown) {
      if (wanted.has(key)) continue;
      thread.dispose();
      this.shown.delete(key);
    }
    for (const [key, item] of wanted) {
      const known = this.shown.get(key);
      const thread =
        known?.thread ?? this.controller.createCommentThread(item.uri, rangeOf(item), []);
      update(thread, item, known?.item);
      this.shown.set(key, { thread, item });
    }
  }

  /** The key of the item a thread shows. */
  keyOf(thread: vscode.CommentThread): string | undefined {
    return [...this.shown.values()].find((shown) => shown.thread === thread)?.item.key;
  }

  dispose(): void {
    this.controller.dispose();
  }
}

function rangeOf({ range: { line, endLine } }: ThreadItem): vscode.Range {
  return new vscode.Range(line, 0, endLine, 0);
}

/** Only touches what changed, because VS Code draws the thread again every time. */
function update(thread: vscode.CommentThread, item: ThreadItem, previous?: ThreadItem): void {
  if (previous && !rangeOf(item).isEqual(rangeOf(previous))) thread.range = rangeOf(item);
  if (item.expanded !== previous?.expanded) {
    const { Expanded, Collapsed } = vscode.CommentThreadCollapsibleState;
    thread.collapsibleState = item.expanded ? Expanded : Collapsed;
  }
  if (!previous || item.canReply !== previous.canReply) thread.canReply = item.canReply ?? false;
  if (item.state !== previous?.state) thread.contextValue = item.state;
  if (item.label !== previous?.label) thread.label = item.label;
  if (!previous || !isSame(item.comments, previous.comments)) {
    thread.comments = item.comments.map(({ body, author = "Code Review Buddy", icon }) => ({
      ...{ author: { name: author, iconPath: icon }, body, mode: vscode.CommentMode.Preview },
    }));
  }
}

function isSame(a: ThreadComment[], b: ThreadComment[]): boolean {
  return a.length === b.length && a.every(({ body }, i) => body.value === b[i]?.body.value);
}
