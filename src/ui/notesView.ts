import * as vscode from "vscode";
import { type Headings, PARTS, type Part, type PlacedNote, type Risk, WORDS } from "../core/notes";
import type { Role } from "../core/roles";
import { commandUri } from "./commandUri";
import { type ThreadItem, Threads } from "./threads";

export interface NoteItem {
  /** Identifies the note between updates. */
  key: string;
  uri: vscode.Uri;
  note: PlacedNote;
  headings?: Headings;
}

/** Takes the key of a note and one of its parts. */
const TOGGLE_PART = "reviewBuddy.togglePart";

/** Markdown such as a list, which cannot continue the line of the heading. */
const BLOCK = /^\s*([-*+] |\d+[.)] |[>#|]|```|~~~)/;

const STYLES: Record<Risk, { color: string; inRuler: boolean }> = {
  high: { color: "editorError.foreground", inRuler: true },
  medium: { color: "editorWarning.foreground", inRuler: true },
  low: { color: "editorInfo.foreground", inRuler: false },
};

/** Labels are plain text, so this is how they get a color. The same ones as in the guide. */
const ROLE_MARKS: Record<Role, string> = {
  core: "🟩",
  supporting: "🟪",
  plumbing: "⬜",
  contract: "🟦",
  test: "🟥",
};

/** Shows notes below the code they explain. Icons and lines beside the code tell the risk. */
export class NotesView implements vscode.Disposable {
  private readonly threads = new Threads("reviewBuddy", "Code Review Buddy");
  private readonly marks = Object.entries(STYLES).map(
    ([risk, style]) => [risk as Risk, createMark(style)] as const,
  );
  private readonly listener = vscode.window.onDidChangeVisibleTextEditors(() => this.mark());
  private items: NoteItem[] = [];
  /** Parts of which only the heading is shown. */
  private readonly folded = new Set<string>();

  constructor(private readonly extension: vscode.Uri) {}

  show(items: NoteItem[]): void {
    this.items = items;
    this.threads.show(items.map((item) => this.toThread(item)));
    this.mark();
  }

  /** Folds or unfolds a part of a note. */
  togglePart(key: string, part: Part): void {
    const id = `${key} ${part}`;
    if (!this.folded.delete(id)) this.folded.add(id);
    this.show(this.items);
  }

  dispose(): void {
    for (const [, mark] of this.marks) mark.dispose();
    this.listener.dispose();
    this.threads.dispose();
  }

  private toThread(item: NoteItem): ThreadItem {
    const { key, uri, note } = item;
    return {
      ...{ key, uri, range: note, expanded: true, label: labelOf(item) },
      comments: [
        {
          icon: vscode.Uri.joinPath(this.extension, "media", `risk-${note.risk}.svg`),
          body: this.render(item),
        },
      ],
    };
  }

  private render({ key, note, headings }: NoteItem): vscode.MarkdownString {
    const parts = PARTS.filter((part) => note[part]).map((part) => {
      const isFolded = this.folded.has(`${key} ${part}`);
      const heading = `${isFolded ? "▸" : "▾"} **${wordFor(part, headings)}**`;
      const link = `[${heading}](${commandUri(TOGGLE_PART, key, part)})`;
      const text = note[part] ?? "";
      return isFolded ? link : `${link}${BLOCK.test(text) ? "\n\n" : " "}${text}`;
    });
    const body = new vscode.MarkdownString([`**${note.title}**`, ...parts].join("\n\n"));
    body.isTrusted = { enabledCommands: [TOGGLE_PART] };
    return body;
  }

  private mark(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      const uri = `${editor.document.uri}`;
      const here = this.items.filter((item) => `${item.uri}` === uri);
      for (const [risk, mark] of this.marks) {
        const notes = here.filter(({ note }) => note.risk === risk);
        editor.setDecorations(
          mark,
          notes.map(({ note }) => new vscode.Range(note.line, 0, note.endLine, 0)),
        );
      }
    }
  }
}

/** Everything that helps to decide whether to read the note, in one line. */
function labelOf({ note: { risk, role }, headings }: NoteItem): string {
  const kind = role ? [`${ROLE_MARKS[role]} ${wordFor(role, headings)}`] : [];
  return [wordFor(risk, headings), ...kind].join(" · ");
}

function wordFor(name: keyof typeof WORDS, headings: Headings | undefined): string {
  return headings?.[name] || WORDS[name];
}

function createMark({ color, inRuler }: (typeof STYLES)[Risk]): vscode.TextEditorDecorationType {
  const themeColor = new vscode.ThemeColor(color);
  return vscode.window.createTextEditorDecorationType({
    ...{ isWholeLine: true, borderStyle: "solid", borderWidth: "0 0 0 3px" },
    borderColor: themeColor,
    overviewRulerColor: inRuler ? themeColor : undefined,
    overviewRulerLane: vscode.OverviewRulerLane.Center,
  });
}
