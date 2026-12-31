import type { PlacedCallout, PlacedLink, Spot } from "../../core/guide";
import { create } from "../dom";
import { splitIds } from "./edges";
import { highlightAhead } from "./highlight";
import {
  createLegend,
  freeRoom,
  type HudActions,
  InfoPanel,
  TourBar,
  ZOOM_STEP,
  ZoomBar,
} from "./hud";
import { isFollowing, listenToPointer } from "./input";
import { LEVELS, type Level, nextLevel } from "./levels";
import { Minimap } from "./minimap";
import { buildModel, entryLine, type Focus, focusOn, type GuideModel } from "./model";
import type { CanvasData } from "./protocol";
import { Stage } from "./stage";
import { Tooltip } from "./tooltip";
import type { UnitOptions } from "./units";

/** An explorable drawing of a guide. */
export class Canvas implements HudActions {
  private readonly model: GuideModel;
  private readonly options: UnitOptions;
  private readonly stage: Stage;
  private readonly info: InfoPanel;
  private readonly zoomBar: ZoomBar;
  private readonly tourBar: TourBar;
  private readonly minimap: Minimap;
  private readonly tooltip: Tooltip;
  private readonly tour: PlacedCallout[];
  /** Stops listening to the window. */
  private readonly lifetime = new AbortController();
  private step: number | undefined;
  /** What is emphasized, by what asked for it. The first one wins. */
  private focus: Partial<Record<"preview" | "chosen" | "step", Focus>> = {};

  constructor(
    data: CanvasData,
    private readonly openCode: (path: string, line: number) => void,
  ) {
    this.model = buildModel(data);
    const { callouts } = this.model;
    this.tour = data.guide.tour.flatMap((id) => callouts.get(id) ?? []);
    this.options = { model: this.model, open: new Set(), diff: true };
    this.info = new InfoPanel(this.model, this);
    this.zoomBar = new ZoomBar(Object.keys(data.changes).length > 0, this);
    this.tourBar = new TourBar(this.tour, this);
    this.tooltip = new Tooltip(this.model);
    this.stage = new Stage(this.options, {
      room: (size) => freeRoom(this.info.element, size),
      onMove: () => this.showPosition(),
      onSceneChange: () => this.showScene(),
    });
    this.minimap = new Minimap((point) => this.stage.panTo(point));
  }

  async open(host: HTMLElement): Promise<void> {
    host.replaceChildren(
      this.stage.viewport,
      ...[this.info.element, this.zoomBar.element, this.tooltip.element],
      create(
        ...(["div", "bottom"] as const),
        ...[createLegend(this.model), this.tourBar.element, this.minimap.element],
      ),
    );
    this.zoomBar.showDiff(this.options.diff);
    host.inert = true; // There is nothing to control yet.
    await this.stage.build();
    host.inert = false;
    this.listen();
    const files = [...this.model.nodes.values()].filter((node) => node.kind === "file");
    highlightAhead(files, this.lifetime.signal);
  }

  close(): void {
    this.lifetime.abort();
  }

  /** Moves to a callout and opens it. */
  reveal(id: string): void {
    const callout = this.model.callouts.get(id);
    if (!callout) return;
    this.setCalloutOpen(callout, true);
    this.choose([id]);
    this.stage.goTo("code", { node: callout.path, line: callout.line }, () => this.flash(callout));
  }

  preview(callouts: string[] | undefined): void {
    this.setFocus({ preview: callouts && focusOn(this.model, callouts, "between") });
  }

  frame(callouts: string[]): void {
    this.choose(callouts);
    this.stage.frame(callouts.flatMap((id) => this.spotOf(id) ?? []));
  }

  goToLevel(level: Level): void {
    this.stage.goToLevel(level);
  }

  zoomBy(factor: number): void {
    this.stage.zoomBy(factor);
  }

  toggleDiff(): void {
    this.options.diff = !this.options.diff;
    this.zoomBar.showDiff(this.options.diff);
    this.stage.rebuild();
  }

  goToStep(step: number | undefined): void {
    const callout = step === undefined ? undefined : this.tour[step];
    if (step !== undefined && !callout) return;
    this.step = step;
    this.tourBar.show(step);
    this.setFocus({
      chosen: undefined,
      step: callout && focusOn(this.model, [callout.id], "touching"),
    });
    if (callout) {
      const spot = { node: callout.path, line: callout.line };
      this.stage.goTo("code", spot, () => this.flash(callout));
    }
  }

  private listen(): void {
    const { signal } = this.lifetime;
    listenToPointer(this.stage.viewport, {
      pan: (dx, dy) => this.stage.pan(dx, dy),
      zoomBy: (factor, around) => this.stage.zoomBy(factor, around),
      click: (event, target) => this.click(event, target),
    });
    this.stage.viewport.addEventListener("dblclick", ({ target }) => {
      const spot = this.spotAt(target as Element);
      if (spot) this.stage.goTo("code", spot);
    });
    this.stage.viewport.addEventListener("mousemove", (event) => this.hover(event));
    window.addEventListener("resize", () => this.stage.resized(), { signal });
    window.addEventListener("keydown", (event) => this.press(event), { signal });
    for (const type of ["keydown", "keyup", "mousemove"] as const) {
      window.addEventListener(type, (event) => this.showFollowing(isFollowing(event)), { signal });
    }
    window.addEventListener("blur", () => this.showFollowing(false), { signal });
  }

  /** Shows that a click would go one level deeper. */
  private showFollowing(isFollowing: boolean): void {
    this.stage.viewport.classList.toggle("following", isFollowing);
  }

  private press({ key, metaKey, ctrlKey, altKey }: KeyboardEvent): void {
    if (metaKey || ctrlKey || altKey) return;
    const level = LEVELS[Number(key) - 1];
    if (level) this.stage.goToLevel(level);
    else if (key === "0") this.stage.fit();
    else if (key === "+" || key === "=") this.zoomBy(ZOOM_STEP);
    else if (key === "-") this.zoomBy(1 / ZOOM_STEP);
    else if (key === "d") this.toggleDiff();
    else if (key === "ArrowRight") this.goToStep((this.step ?? -1) + 1);
    else if (key === "ArrowLeft" && this.step !== undefined) this.goToStep(this.step - 1);
    else if (key === "Escape") this.leave();
  }

  private leave(): void {
    if (this.focus.chosen) this.setFocus({ chosen: undefined });
    else this.goToStep(undefined);
  }

  private click(event: MouseEvent, target: Element): void {
    this.tooltip.hide();
    const spot = this.spotAt(target);
    if (isFollowing(event)) {
      if (spot) this.descend(spot);
      return;
    }
    const callout = this.calloutAt(target);
    if (callout && this.stage.level === "code") {
      this.setCalloutOpen(callout, !this.options.open.has(callout.id));
    } else if (callout) {
      this.reveal(callout.id);
    } else if (spot && target.closest(".chip, [data-links]")) {
      this.stage.goTo("code", spot, () => this.flash({ path: spot.node, line: spot.line }));
    } else if (this.focus.chosen) {
      this.setFocus({ chosen: undefined });
    }
  }

  /** Goes to the same place at the next level. After the code comes the editor. */
  private descend(spot: Spot): void {
    const level = nextLevel(this.stage.level);
    if (level) this.stage.goTo(level, spot, () => this.flash({ path: spot.node, line: spot.line }));
    else {
      const node = this.model.nodes.get(spot.node);
      if (node?.kind === "file") this.openCode(node.path, spot.line ?? entryLine(node) ?? 0);
    }
  }

  /** Everything on the canvas stands for a place in the code. */
  private spotAt(target: Element): Spot | undefined {
    const chip = target.closest<HTMLElement>(".chip")?.dataset;
    if (chip) return this.model.links.get(chip.link ?? "")?.[chip.end as "source" | "target"];
    const [link] = this.linksAt(target);
    if (link) return link.target;
    const callout = this.calloutAt(target);
    if (callout) return this.spotOf(callout.id);
    const node = target.closest<HTMLElement>("[data-node]")?.dataset.node;
    if (node === undefined) return undefined;
    const line = target.closest<HTMLElement>("[data-line]")?.dataset.line;
    return { node, line: line === undefined ? undefined : Number(line) };
  }

  private spotOf(callout: string): Spot | undefined {
    const found = this.model.callouts.get(callout);
    return found && { node: found.path, line: found.line };
  }

  private calloutAt(target: Element): PlacedCallout | undefined {
    const id = target.closest<HTMLElement>("[data-callout]")?.dataset.callout;
    return this.model.callouts.get(id ?? "");
  }

  private linksAt(target: Element): PlacedLink[] {
    const element = target.closest<SVGElement>("[data-links]");
    return element ? splitIds(element).flatMap((id) => this.model.links.get(id) ?? []) : [];
  }

  private hover(event: MouseEvent): void {
    const target = event.target as Element;
    const [callout, links] = [this.calloutAt(target), this.linksAt(target)];
    if (callout && this.stage.level === "system") this.tooltip.showCallout(callout, event);
    else if (links.length > 0) this.tooltip.showLinks(links, event);
    else this.tooltip.hide();
  }

  private setCalloutOpen({ id, path }: PlacedCallout, isOpen: boolean): void {
    if (isOpen) this.options.open.add(id);
    else this.options.open.delete(id);
    this.stage.arrangeCallouts(path);
  }

  private choose(callouts: string[]): void {
    this.setFocus({ preview: undefined, chosen: focusOn(this.model, callouts, "between") });
  }

  private setFocus(change: typeof this.focus): void {
    this.focus = { ...this.focus, ...change };
    const { preview, chosen, step } = this.focus;
    this.stage.scene.applyFocus(preview ?? chosen ?? step);
  }

  private flash({ path, line }: { path: string; line?: number }): void {
    if (line !== undefined) this.stage.scene.units.get(path)?.code?.flash(line);
  }

  private showPosition(): void {
    this.zoomBar.show(this.stage.level, this.stage.zoom);
    this.minimap.showScreen(this.stage.visible);
  }

  private showScene(): void {
    this.info.showLevel(this.stage.level);
    this.minimap.draw(this.stage.scene);
    this.setFocus({});
  }
}
