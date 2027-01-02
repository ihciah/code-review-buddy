import type { ReviewState } from "../../review/reviews";
import { create, createSvg } from "../dom";
import type { FromReviewList, ToReviewList } from "./protocol";

const TITLES: Record<ReviewState, string> = {
  new: "Not explained yet",
  busy: "The agent is working on this. Click to cancel.",
  done: "Explained",
};

/** What is drawn inside of the circle: a cross to cancel the work, or a check mark. */
const SYMBOLS: Record<ReviewState, string> = {
  new: "",
  busy: "M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4",
  done: "M5.2 8.2l2 2 3.7-4.2",
};

/** The rows of a list, each of which stands for something to review. */
export class ReviewList {
  private selected: string | undefined;
  private readonly states = new Map<string, ReviewState>();

  constructor(
    private readonly element: HTMLElement,
    send: (message: FromReviewList) => void,
  ) {
    const activate = (target: Element) => {
      const id = target.closest<HTMLElement>(".row")?.dataset.id;
      if (id) send({ type: target.closest(".busy") ? "stop" : "open", id });
    };
    element.addEventListener("click", ({ target }) => activate(target as Element));
    element.addEventListener("keydown", (event) => {
      const { key, target } = event;
      const row = (target as Element).closest(".row");
      const next = { ArrowDown: row?.nextElementSibling, ArrowUp: row?.previousElementSibling }[
        key
      ];
      if (next) {
        event.preventDefault(); // Scrolls by more than a row.
        (next as HTMLElement).focus();
      }
      // The browser already turns this key into a click on buttons.
      if (key === "Enter" && !(target instanceof HTMLButtonElement)) activate(target as Element);
    });
  }

  receive(message: ToReviewList): void {
    if (message.type === "select") this.selected = message.id;
    else for (const [id, state] of message.states) this.states.set(id, state);
  }

  /** Draws the rows again and leaves the focus on the one that has it. */
  redraw(draw: () => void): void {
    const focused = document.hasFocus() && document.activeElement?.closest<HTMLElement>(".row");
    draw();
    if (!focused) return;
    const row = this.element.querySelector<HTMLElement>(`.row[data-id="${focused.dataset.id}"]`);
    row?.focus({ preventScroll: true });
  }

  createRow(id: string): HTMLElement {
    const row = create("div", id === this.selected ? "row selected" : "row");
    row.dataset.id = id;
    row.tabIndex = 0;
    return row;
  }

  /** A circle that tells what the agent did. It is a button to cancel the work while it lasts. */
  createMark(id: string): HTMLElement {
    const state = this.states.get(id) ?? "new";
    const mark = create(state === "busy" ? "button" : "span", `mark ${state}`);
    mark.title = TITLES[state];
    mark.ariaLabel = mark.title;
    mark.append(
      createSvg(
        "svg",
        { viewBox: "0 0 16 16" },
        createSvg("circle", { cx: 8, cy: 8, r: 6 }),
        createSvg("path", { d: SYMBOLS[state] }),
      ),
    );
    return mark;
  }
}
