import { type PlacedCallout, ROLE_NAMES } from "../../core/guide";
import { t } from "../../core/l10n";
import { create, createSvg, prose } from "../dom";
import type { Level, LevelStyle } from "./levels";
import type { FileNode } from "./model";
import { stack } from "./placement";

interface Item {
  callout: PlacedCallout;
  element: HTMLElement;
  details: HTMLElement;
  connector: SVGPathElement;
  /** Middle of the line the callout belongs to. */
  anchor: number;
}

/** The callouts beside the code of a file, connected to their lines. */
export class CalloutStack {
  readonly element = create("div", "callouts");
  private readonly items: Item[];

  constructor(
    file: FileNode,
    private readonly level: Level,
    private readonly style: LevelStyle,
    lineY: (line: number) => number,
    /** Heights at which links cross the gutter. */
    private readonly crossings: number[],
    /** Ids of the callouts that show their details. */
    private readonly open: Set<string>,
  ) {
    this.items = file.callouts.map((callout) => ({
      ...createCallout(callout, isChanged(file, callout), level),
      ...{ callout, connector: createConnector(callout, style), anchor: lineY(callout.line) },
    }));
    const { cardWidth, calloutX, gutter } = style;
    for (const { element } of this.items) {
      element.style.left = `${cardWidth + calloutX}px`;
      element.style.width = `${gutter - calloutX - 18}px`;
    }
    const lines = this.items.map(({ connector }) => connector);
    this.element.append(
      createSvg("svg", { class: "connectors", width: cardWidth + gutter, height: 1 }, ...lines),
      ...this.items.map(({ element }) => element),
    );
  }

  /** The lower end if every callout showed its details. */
  get fullHeight(): number {
    return Math.max(0, ...this.place(() => true).map(({ top, height }) => top + height));
  }

  /** Moves every callout beside its line, as far as there is room. */
  arrange(): void {
    const isOpen = ({ callout }: Item) => this.level === "code" && this.open.has(callout.id);
    this.place(isOpen).forEach(({ item, top, middle }) => {
      const { element, connector, anchor } = item;
      element.classList.toggle("open", isOpen(item));
      element.style.top = `${top}px`;
      connector.style.setProperty("d", this.connect(anchor, top + middle));
    });
  }

  private place(isOpen: (item: Item) => boolean) {
    const sizes = this.items.map((item) => {
      const { element, details, anchor } = item;
      const [head] = element.children as unknown as HTMLElement[];
      const middle = head ? head.offsetTop + head.offsetHeight / 2 : 0;
      // The details slide open, so their current height does not say how tall they will be.
      const closed = element.offsetHeight - details.offsetHeight;
      const height = closed + (isOpen(item) ? (details.firstElementChild?.scrollHeight ?? 0) : 0);
      return { item, top: anchor - middle, middle, height };
    });
    const tops = stack(sizes, this.crossings, this.style.calloutGap);
    return sizes.map((size, i) => ({ ...size, top: tops[i] ?? 0 }));
  }

  private connect(from: number, to: number): string {
    const { cardWidth, calloutX } = this.style;
    const end = cardWidth + calloutX;
    const [bend1, bend2] = [cardWidth + calloutX * 0.6, end - calloutX * 0.4];
    return `path("M${cardWidth} ${from}C${bend1} ${from} ${bend2} ${to} ${end} ${to}")`;
  }
}

function createCallout(callout: PlacedCallout, changed: boolean, level: Level) {
  const { id, role, gotcha, title, body } = callout;
  const badges = [
    ...(gotcha ? [create("span", "badge gotcha", t("gotcha"))] : []),
    ...(changed ? [create("span", "badge changed", t("changed"))] : []),
  ];
  const kind = create("div", "kind", ROLE_NAMES[role], ...badges);
  const warning = gotcha ? [create("span", "badge gotcha", "!")] : [];
  const text = create("div", "text", ...prose(body));
  const isCollapsible = level === "code";
  const details = create(
    "div",
    "details",
    ...(isCollapsible ? [create("div", "", kind, text)] : []),
  );
  const head = isCollapsible
    ? [create("div", "title", create("span", "caret", "▸"), ...warning, ...prose(title))]
    : [kind, create("div", "title", ...prose(title))];
  const element = create("div", "callout", ...head, details);
  element.dataset.callout = id;
  element.style.setProperty("--role", `var(--${role})`);
  return { element, details };
}

function createConnector({ role }: PlacedCallout, { edgeWidth }: LevelStyle): SVGPathElement {
  const connector = createSvg("path", { "stroke-width": edgeWidth * 0.8 });
  connector.style.stroke = `var(--${role})`;
  return connector;
}

function isChanged({ changes }: FileNode, { line, endLine }: PlacedCallout): boolean {
  const isInside = (changed: number) => line <= changed && changed <= endLine;
  return changes.added.some(isInside) || changes.removed.some(({ before }) => isInside(before));
}
