import { type LinkKind, type PlacedCallout, ROLE_NAMES, type Role } from "../../core/guide";
import { t } from "../../core/l10n";
import { create, prose } from "../dom";
import { fitScale, type Rect, type Size } from "./geometry";
import { LEVELS, type Level } from "./levels";
import type { GuideModel } from "./model";

export const MODIFIER = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl";

const LEVEL_NAMES: Record<Level, string> = {
  system: t("System"),
  snippets: t("Snippets"),
  code: t("Code"),
};

const ROLES: Record<Role, string> = {
  core: t("does what the guide is about"),
  supporting: t("changes how the core runs"),
  plumbing: t("passes things along"),
  contract: t("types, schemas and APIs"),
  test: t("pins the behavior"),
};

const KINDS: Record<LinkKind, string> = { call: t("call"), http: "http", data: t("data") };

const HINTS = [
  t("Drag or scroll to pan"),
  t("Pinch or {0}-scroll to zoom", MODIFIER),
  t("{0}-click to go one level deeper, from Code into the editor", MODIFIER),
  t("Click an arrow or a chip to follow it"),
];

export interface HudActions {
  /** Emphasizes some callouts while the pointer is on a point of the summary. */
  preview(callouts: string[] | undefined): void;
  frame(callouts: string[]): void;
  goToLevel(level: Level): void;
  zoomBy(factor: number): void;
  toggleDiff(): void;
  /** Moves to a step of the tour, or leaves it. */
  goToStep(step: number | undefined): void;
}

export function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const element = create("button", "", label);
  element.title = title;
  element.addEventListener("click", onClick);
  return element;
}

/** Title and summary. Only open at System level, where there is room for it. */
export class InfoPanel {
  readonly element = create("div", "panel info");
  /** Set once the user decided. */
  private isPinned = false;

  constructor({ title, guide }: GuideModel, actions: HudActions) {
    const points = guide.summary.map(({ text, refs }) => {
      const point = create("li", refs.length > 0 ? "linked" : "", ...prose(text));
      if (refs.length === 0) return point;
      point.append(create("span", "meta", ` · ${refs.length}`));
      point.addEventListener("pointerenter", () => actions.preview(refs));
      point.addEventListener("pointerleave", () => actions.preview(undefined));
      point.addEventListener("click", () => actions.frame(refs));
      return point;
    });
    const toggle = button("–", t("Collapse or expand"), () => {
      this.isPinned = true;
      this.element.classList.toggle("collapsed");
    });
    this.element.append(toggle, create("h1", "", ...prose(title)), create("ul", "", ...points));
  }

  showLevel(level: Level): void {
    if (!this.isPinned) this.element.classList.toggle("collapsed", level !== "system");
  }
}

export class ZoomBar {
  readonly element = create("div", "panel zoom");
  private readonly percentage = create("span", "percentage");
  private readonly levels = new Map<Level, HTMLButtonElement>();
  private readonly diff: HTMLButtonElement;

  constructor(hasChanges: boolean, actions: HudActions) {
    for (const [i, level] of LEVELS.entries()) {
      this.levels.set(
        level,
        button(LEVEL_NAMES[level], `${i + 1}`, () => actions.goToLevel(level)),
      );
    }
    this.diff = button(t("Diff"), t("Show deleted lines (d)"), () => actions.toggleDiff());
    this.diff.hidden = !hasChanges;
    this.element.append(
      create("div", "segments", ...this.levels.values()),
      this.percentage,
      this.diff,
      button("−", t("Zoom out (-)"), () => actions.zoomBy(1 / ZOOM_STEP)),
      button("+", t("Zoom in (+)"), () => actions.zoomBy(ZOOM_STEP)),
      button(t("Fit"), t("Show everything (0)"), () => actions.goToLevel("system")),
    );
  }

  show(current: Level, zoom: number): void {
    this.percentage.textContent = `${Math.round(zoom * 100)}%`;
    for (const [level, element] of this.levels) element.classList.toggle("on", level === current);
  }

  showDiff(isOn: boolean): void {
    this.diff.classList.toggle("on", isOn);
  }
}

export const ZOOM_STEP = 1.25;

export class TourBar {
  readonly element = create("div", "panel tour");
  private readonly start: HTMLButtonElement;
  private readonly previous: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private readonly exit: HTMLButtonElement;
  private step = 0;

  constructor(
    private readonly tour: PlacedCallout[],
    actions: HudActions,
  ) {
    const steps = t(tour.length === 1 ? "{0} step" : "{0} steps", tour.length);
    this.start = button(`▶ ${t("Start tour")} · ${steps}`, "→", () => actions.goToStep(0));
    this.previous = button("←", t("Previous step (←)"), () => actions.goToStep(this.step - 1));
    this.next = button("→", t("Next step (→)"), () => actions.goToStep(this.step + 1));
    this.exit = button("✕", t("Leave the tour (Esc)"), () => actions.goToStep(undefined));
    this.element.hidden = tour.length === 0;
    this.show(undefined);
  }

  show(step: number | undefined): void {
    const callout = step === undefined ? undefined : this.tour[step];
    if (step === undefined || !callout) {
      this.element.replaceChildren(this.start);
      return;
    }
    this.step = step;
    this.previous.disabled = step === 0;
    this.next.disabled = step === this.tour.length - 1;
    this.element.replaceChildren(
      this.previous,
      create("span", "step", `${step + 1}/${this.tour.length}`),
      create(
        ...(["div", "text"] as const),
        create("b", "", ...prose(callout.title)),
        create("div", "", ...prose(callout.body)),
      ),
      this.next,
      this.exit,
    );
  }
}

/** Explains the colors and lines that occur in the guide. */
export function createLegend({ guide, changes }: GuideModel): HTMLElement {
  const roles = (Object.keys(ROLES) as Role[]).filter((role) =>
    guide.callouts.some((callout) => callout.role === role),
  );
  const kinds = (["call", "http", "data"] as const).filter((kind) =>
    guide.links.some((link) => link.kind === kind),
  );
  const swatch = (role: Role) => {
    const color = create("i", "swatch");
    color.style.background = `var(--${role})`;
    return color;
  };
  const badges = [
    ...(guide.callouts.some(({ gotcha }) => gotcha)
      ? [create("span", "badge gotcha", t("gotcha"))]
      : []),
    ...(Object.keys(changes).length > 0 ? [create("span", "badge changed", t("changed"))] : []),
  ];
  return create(
    ...(["div", "panel legend"] as const),
    create(
      ...(["div", "keys"] as const),
      ...roles.map((role) => create("span", "", swatch(role), ROLE_NAMES[role])),
      ...badges,
      ...kinds.map((kind) => create("span", "", create("i", `stroke ${kind}`), KINDS[kind])),
    ),
    create(
      ...(["div", "details"] as const),
      ...roles.map((role) =>
        create("div", "", swatch(role), create("b", "", ROLE_NAMES[role]), ` ${ROLES[role]}`),
      ),
      ...HINTS.map((hint) => create("div", "meta", hint)),
    ),
  );
}

/** The part of the screen beside or below the info panel, whichever suits the size better. */
export function freeRoom(info: HTMLElement, size: Size): Rect {
  const [margin, top, bottom] = [24, 64, 80];
  const all = {
    x: margin,
    y: top,
    width: innerWidth - 2 * margin,
    height: innerHeight - top - bottom,
  };
  if (info.classList.contains("collapsed")) return all;
  const panel = info.getBoundingClientRect();
  const beside = { ...all, x: panel.right + 16, width: innerWidth - panel.right - 16 - margin };
  const below = { ...all, y: panel.bottom + 16, height: innerHeight - panel.bottom - 16 - bottom };
  const usable = [beside, below].filter(({ width, height }) => width > 0 && height > 0);
  const [best] = usable.sort((a, b) => fitScale(size, b) - fitScale(size, a));
  return best ?? all;
}
