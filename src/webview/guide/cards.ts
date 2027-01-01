import type { PlacedCallout, PlacedLink } from "../../core/guide";
import { t } from "../../core/l10n";
import { create, prose } from "../dom";
import { highlightFile, highlightLines } from "./highlight";
import type { Level, LevelStyle } from "./levels";
import {
  calloutsAt,
  describeSpot,
  type ExternalNode,
  type FileNode,
  type Focus,
  type GuideModel,
} from "./model";
import { buildRows, lineOf, type Row, type RowOptions, rowOf } from "./rows";

/** A file at System level. The strip on its right maps the file from top to bottom. */
export function createTile(file: FileNode): HTMLElement {
  const { path, name, role, callouts, changes } = file;
  const count = t(callouts.length === 1 ? "{0} callout" : "{0} callouts", callouts.length);
  const tile = create(
    ...(["div", "card tile"] as const),
    create("div", "name", name),
    create("div", "purpose", ...prose(role)),
    create("div", "meta", count, ...describeChanges(file, " · ")),
    createStrip(callouts, changes.added, file.lines.length),
  );
  tile.title = path;
  return tile;
}

function createStrip(callouts: PlacedCallout[], added: number[], length: number): HTMLElement {
  const place = (element: HTMLElement, line: number, endLine: number) => {
    element.style.top = `${(line / length) * 100}%`;
    element.style.height = `${((endLine - line + 1) / length) * 100}%`;
    return element;
  };
  const marks = callouts.map((callout) => {
    const mark = create("i", callout.gotcha ? "mark gotcha" : "mark");
    mark.dataset.callout = callout.id;
    mark.style.setProperty("--role", `var(--${callout.role})`);
    return place(mark, callout.line, callout.endLine);
  });
  return create("div", "strip", ...added.map((line) => place(create("b"), line, line)), ...marks);
}

function describeChanges({ changes }: FileNode, separator = ""): (Node | string)[] {
  const { added, removed } = changes;
  return [
    ...(added.length + removed.length > 0 ? [separator] : []),
    ...(added.length > 0 ? [create("span", "added-count", `+${added.length}`)] : []),
    ...(removed.length > 0 ? [create("span", "removed-count", ` −${removed.length}`)] : []),
  ];
}

export function createExternalCard(
  { name, role, incoming }: ExternalNode,
  level: Level,
  model: GuideModel,
): HTMLElement {
  const chips = level === "system" ? [] : incoming.map((link) => createChip(link, "source", model));
  return create(
    ...(["div", "card external"] as const),
    create("div", "name", name),
    create("div", "purpose", ...prose(role)),
    ...chips,
  );
}

/** A link at the place where it starts or ends. Leads to the other end. */
function createChip(link: PlacedLink, end: "source" | "target", model: GuideModel): HTMLElement {
  const place = describeSpot(model, link[end]);
  const text = end === "target" ? `→ ${place} · ${link.label}` : `← ${place}`;
  const chip = create("span", `chip ${link.kind}`, text);
  chip.title = link.label;
  Object.assign(chip.dataset, { link: link.id, end });
  return chip;
}

/** A file with its code. Only the rows on screen exist in the DOM. */
export class CodeCard {
  readonly element: HTMLElement;
  private readonly body = create("div", "rows");
  private readonly rows: Row[];
  private readonly added: Set<number>;
  private rendered = { first: 0, last: 0 };
  private focus: Focus | undefined;

  constructor(
    private readonly model: GuideModel,
    private readonly file: FileNode,
    { rowHeight }: LevelStyle,
    options: RowOptions,
  ) {
    this.rowHeight = rowHeight;
    this.rows = buildRows(file, options);
    this.added = new Set(file.changes.added);
    this.body.style.height = `${this.rows.length * rowHeight}px`;
    const { path, name, role, lines } = file;
    this.element = create(
      ...(["div", "card code"] as const),
      create(
        ...(["div", "path"] as const),
        create("span", "directory", path.slice(0, path.length - name.length)),
        create("b", "", name),
        create("span", "meta", ...describeChanges(file), ` ${t("{0} lines", lines.length)}`),
      ),
      create("div", "purpose", ...prose(role)),
      this.body,
    );
  }

  private readonly rowHeight: number;

  /** The vertical middle of a line, or of the header if there is no line. */
  lineY(line: number | undefined): number {
    const row = line === undefined ? -1 : rowOf(this.rows, line);
    return row < 0 ? this.body.offsetTop / 2 : this.rowY(row);
  }

  /** The line at a height and the distance to its middle. */
  lineAt(y: number): { line: number; offset: number } | undefined {
    const index = Math.floor((y - this.body.offsetTop) / this.rowHeight);
    const row = this.rows[index];
    return row && { line: lineOf(row), offset: y - this.rowY(index) };
  }

  /** Creates the rows between two heights, and as many above and below to scroll into. */
  show(top: number, bottom: number): void {
    const indexAt = (y: number) =>
      Math.min(
        Math.max(Math.floor((y - this.body.offsetTop) / this.rowHeight), 0),
        this.rows.length,
      );
    const [first, last] = [indexAt(top), indexAt(bottom) + 1];
    if (first >= this.rendered.first && last <= this.rendered.last) return;
    const spare = last - first;
    this.rendered = { first: Math.max(first - spare, 0), last: last + spare };
    this.render();
  }

  setFocus(focus: Focus | undefined): void {
    this.focus = focus;
    this.render();
  }

  flash(line: number): void {
    const row = this.body.querySelector(`.row:not(.removed)[data-line="${line}"]`);
    const highlight = { backgroundColor: "var(--flash)" };
    row?.animate([highlight, { ...highlight, offset: 0.3 }, {}], { duration: 1600 });
  }

  private rowY(index: number): number {
    return this.body.offsetTop + (index + 0.5) * this.rowHeight;
  }

  private render(): void {
    const { first, last } = this.rendered;
    const rows = this.rows.slice(first, last).map((row, i) => {
      const element = row.kind === "line" ? this.createLine(row.line) : this.createOther(row);
      element.dataset.line = `${lineOf(row)}`;
      element.style.top = `${(first + i) * this.rowHeight}px`;
      return element;
    });
    this.body.replaceChildren(...rows);
  }

  private createLine(line: number): HTMLElement {
    const { file, focus } = this;
    const source = create("span", "source");
    source.innerHTML = highlightFile(file)[line] ?? "";
    const callouts = calloutsAt(file.callouts, line);
    const links = [
      ...file.outgoing
        .filter((link) => link.source.line === line)
        .map((link) => ({ link, end: "target" as const })),
      ...file.incoming
        .filter((link) => link.target.line === line)
        .map((link) => ({ link, end: "source" as const })),
    ];
    const isFocused =
      callouts.some(({ id }) => focus?.callouts.has(id)) ||
      links.some(({ link }) => focus?.links.has(link.id));
    const row = create("div", "row", create("span", "number", `${line + 1}`), source);
    row.classList.toggle("added", this.added.has(line));
    row.classList.toggle("explained", callouts.length > 0);
    row.classList.toggle(
      "gotcha",
      callouts.some(({ gotcha }) => gotcha),
    );
    row.classList.toggle("glow", isFocused);
    if (callouts[0]) row.style.setProperty("--role", `var(--${callouts[0].role})`);
    if (links.length > 0) {
      row.append(
        create("span", "chips", ...links.map(({ link, end }) => createChip(link, end, this.model))),
      );
    }
    return row;
  }

  private createOther(row: Exclude<Row, { kind: "line" }>): HTMLElement {
    if (row.kind === "removed") {
      const source = create("span", "source");
      source.innerHTML = highlightLines(this.file.path, [row.text])[0] ?? "";
      return create("div", "row removed", create("span", "number", `${row.oldLine + 1}`), source);
    }
    const count = row.endLine - row.line + 1;
    const text = t(count === 1 ? "{0} line folded" : "{0} lines folded", count);
    return create("div", "row fold", create("span", "number", "⋯"), create("span", "source", text));
  }
}
