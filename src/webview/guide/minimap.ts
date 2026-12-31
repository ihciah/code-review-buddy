import type { PlacedCallout } from "../../core/guide";
import { create, createSvg } from "../dom";
import type { Point, Rect } from "./geometry";
import type { Scene } from "./scene";
import type { Unit } from "./units";

/** Shows where the screen is in the world. */
export class Minimap {
  readonly element = create("div", "panel minimap");
  private map: SVGSVGElement | undefined;
  private readonly screen = createSvg("rect", { class: "screen" });

  constructor(panTo: (point: Point) => void) {
    const pan = (event: PointerEvent) => {
      const toMap = this.map?.getScreenCTM()?.inverse();
      if (toMap) panTo(new DOMPoint(event.clientX, event.clientY).matrixTransform(toMap));
    };
    this.element.addEventListener("pointerdown", (event) => {
      this.element.setPointerCapture(event.pointerId);
      pan(event);
    });
    this.element.addEventListener("pointermove", (event) => {
      if (event.buttons === 1) pan(event);
    });
  }

  draw({ layout, units, level }: Scene): void {
    const shapes = [
      ...[...layout.folders.values()].map((rect) => createRect(rect, "folder")),
      ...[...units.values()].flatMap((unit) => drawUnit(unit, level === "system")),
    ];
    const viewBox = `0 0 ${layout.width} ${layout.height}`;
    this.map = createSvg("svg", { viewBox }, ...shapes, this.screen);
    this.element.replaceChildren(this.map);
  }

  showScreen(area: Rect): void {
    setRect(this.screen, area);
  }
}

function drawUnit(unit: Unit, isTile: boolean): SVGElement[] {
  const { node, x, y, card } = unit;
  const outline = createRect({ x, y, ...card }, node.kind);
  if (node.kind === "external") return [outline];
  const marks = node.callouts.map((callout) => {
    const [top, bottom] = isTile ? shareOf(callout, node.lines.length) : linesOf(callout, unit);
    const mark = createRect({ x, y: y + top, width: card.width, height: bottom - top }, "mark");
    mark.style.setProperty("--role", `var(--${callout.role})`);
    return mark;
  });
  return [outline, ...marks];

  function shareOf({ line, endLine }: PlacedCallout, length: number): [number, number] {
    return [(line / length) * card.height, ((endLine + 1) / length) * card.height];
  }
}

function linesOf({ line, endLine }: PlacedCallout, unit: Unit): [number, number] {
  return [unit.lineY(line), unit.lineY(endLine)];
}

function createRect(rect: Rect, className: string): SVGRectElement {
  const element = createSvg("rect", { class: className });
  setRect(element, rect);
  return element;
}

function setRect(element: SVGRectElement, { x, y, width, height }: Rect): void {
  for (const [name, value] of Object.entries({ x, y, width, height })) {
    element.setAttribute(name, `${value}`);
  }
}
