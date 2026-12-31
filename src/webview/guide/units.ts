import { create } from "../dom";
import { CalloutStack } from "./callouts";
import { CodeCard, createExternalCard, createTile } from "./cards";
import type { Point, Rect, Size } from "./geometry";
import type { Port } from "./layout";
import { type Level, type LevelStyle, STYLES } from "./levels";
import type { FileNode, GuideModel, GuideNode } from "./model";

export interface UnitOptions {
  model: GuideModel;
  /** Ids of the callouts that show their details. */
  open: Set<string>;
  /** Whether deleted lines are shown. */
  diff: boolean;
}

/** A file or an external system on the canvas, together with its callouts. */
export class Unit implements Rect {
  readonly element = create("div", "unit");
  readonly code: CodeCard | undefined;
  /** Where links are attached. At System level they are attached to the unit as a whole. */
  readonly ports: Port[] = [];
  /** Size of the card, without the callouts beside it. */
  card: Size = { width: 0, height: 0 };
  x = 0;
  y = 0;
  width = 0;
  height = 0;
  private callouts: CalloutStack | undefined;
  private readonly style: LevelStyle;

  constructor(
    readonly node: GuideNode,
    private readonly level: Level,
    private readonly options: UnitOptions,
  ) {
    this.style = STYLES[level];
    this.element.dataset.node = node.id;
    const isCode = node.kind === "file" && level !== "system";
    this.code = isCode ? this.createCode(node) : undefined;
    this.element.append(this.code?.element ?? this.createCard());
  }

  /**
   * Determines the size and adds what depends on it. The unit must be in the document.
   * @param reversed Ids of the links that run from right to left.
   */
  measure(reversed: Set<string>): void {
    const card = this.element.firstElementChild as HTMLElement;
    this.card = { width: card.offsetWidth, height: card.offsetHeight };
    Object.assign(this, this.card);
    if (this.level === "system") return;
    this.ports.push(...this.createPorts(reversed));
    if (this.node.kind === "file" && this.node.callouts.length > 0) {
      this.callouts = this.createCallouts(this.node);
      this.element.append(this.callouts.element);
      this.width += this.style.gutter;
      this.height = Math.max(this.height, this.callouts.fullHeight);
      this.callouts.arrange();
    }
  }

  arrangeCallouts(): void {
    this.callouts?.arrange();
  }

  moveTo({ x, y }: Point): void {
    Object.assign(this, { x, y });
    Object.assign(this.element.style, { left: `${x}px`, top: `${y}px` });
  }

  /** The vertical middle of a line, relative to the unit. */
  lineY(line: number | undefined): number {
    return this.code?.lineY(line) ?? this.card.height / 2;
  }

  private createCode(file: FileNode): CodeCard {
    const { model, diff } = this.options;
    const code = new CodeCard(model, file, this.style, { complete: this.level === "code", diff });
    code.element.style.width = `${this.style.cardWidth}px`;
    return code;
  }

  private createCard(): HTMLElement {
    const { node, level, style } = this;
    const isFile = node.kind === "file";
    const card = isFile ? createTile(node) : createExternalCard(node, level, this.options.model);
    card.style.width = `${isFile ? style.cardWidth : style.externalWidth}px`;
    return card;
  }

  private createPorts(reversed: Set<string>): Port[] {
    const { outgoing, incoming } = this.node;
    const ends = [
      ...outgoing.map(({ id, source }) => ({
        id: `${id}:source`,
        line: source.line,
        isEast: !reversed.has(id),
      })),
      ...incoming.map(({ id, target }) => ({
        id: `${id}:target`,
        line: target.line,
        isEast: reversed.has(id),
      })),
    ];
    const used = new Set<string>();
    return ends.map(({ id, line, isEast }) => {
      const side = isEast ? "EAST" : "WEST";
      if (!this.code) return { id, side };
      let y = this.code.lineY(line);
      while (used.has(`${side} ${y}`)) y += 3; // Links of the same line stay apart.
      used.add(`${side} ${y}`);
      return { id, side, y };
    });
  }

  private createCallouts(file: FileNode): CalloutStack {
    const crossings = this.ports.flatMap(({ side, y }) => (side === "EAST" ? [y ?? 0] : []));
    const lineY = (line: number) => this.lineY(line);
    return new CalloutStack(file, this.level, this.style, lineY, crossings, this.options.open);
  }
}
