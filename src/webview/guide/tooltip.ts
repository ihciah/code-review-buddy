import type { PlacedCallout, PlacedLink } from "../../core/guide";
import { create, prose } from "../dom";
import { describeSpot, type GuideModel } from "./model";

/** Describes what is too small to be labelled at System level. */
export class Tooltip {
  readonly element = create("div", "tooltip");

  constructor(private readonly model: GuideModel) {
    this.hide();
  }

  showCallout({ role, title, body, path, line }: PlacedCallout, event: MouseEvent): void {
    this.show(event, [
      create("div", "kind", role),
      create("b", "", ...prose(title)),
      create("div", "meta", describeSpot(this.model, { node: path, line })),
      create("div", "", ...prose(body)),
    ]);
  }

  showLinks(links: PlacedLink[], event: MouseEvent): void {
    const describe = ({ source, target }: PlacedLink) =>
      `${describeSpot(this.model, source)} → ${describeSpot(this.model, target)}`;
    this.show(
      event,
      links.flatMap((link) => [
        create("b", link.kind, link.label),
        create("div", "meta", describe(link)),
      ]),
    );
  }

  hide(): void {
    this.element.hidden = true;
  }

  private show({ clientX, clientY }: MouseEvent, content: Node[]): void {
    this.element.replaceChildren(...content);
    this.element.hidden = false;
    const { offsetWidth, offsetHeight, style } = this.element;
    style.left = `${Math.max(Math.min(clientX + 14, innerWidth - offsetWidth - 10), 10)}px`;
    style.top = `${Math.max(Math.min(clientY + 14, innerHeight - offsetHeight - 10), 10)}px`;
  }
}
