import type { Spot } from "../../core/guide";
import { create } from "../dom";
import { Camera, interpolate, type Target } from "./camera";
import { centerOf, clamp, fitScale, type Point, type Rect, type Size } from "./geometry";
import { clampZoom, type Level, levelAt, scaleRange, toScale, toZoom } from "./levels";
import { entryLine } from "./model";
import { fade, isMotionReduced, morph } from "./motion";
import { buildDetails, buildSystem, type Scene } from "./scene";
import type { UnitOptions } from "./units";

const FLIGHT_MS = 700;
/** Space between a unit and the border of the screen. */
const MARGIN = 24;

interface StageEvents {
  /** The part of the screen that no panel covers and that suits something of this size best. */
  room(size: Size): Rect;
  /** The camera moved. */
  onMove(): void;
  /** Another level or another version of it is on screen. */
  onSceneChange(): void;
}

/** The zoomable world. Zooming in replaces tiles with snippets and snippets with complete files. */
export class Stage {
  readonly viewport = create("div", "viewport");
  private readonly world = create("div", "world");
  private readonly camera = new Camera();
  private readonly scenes = new Map<Level, Scene>();
  private current: Level = "system";
  /** Identifies the flight in progress. */
  private flight: symbol | undefined;
  /** What the camera stays on when the size of the screen changes, until it is moved by hand. */
  private resting: (() => Target) | undefined;
  private rebuilding: Promise<void> = Promise.resolve();

  constructor(
    private readonly options: UnitOptions,
    private readonly events: StageEvents,
  ) {
    this.viewport.append(this.world);
  }

  /** Lays everything out. The viewport must be in the document. */
  async build(): Promise<void> {
    const overview = await buildSystem(this.world, this.options, (size) => this.fittingScale(size));
    this.scenes.set("system", overview);
    await this.buildCode();
    this.scene.setVisible(true);
    this.events.onSceneChange();
    this.rest(() => this.overviewTarget());
  }

  get level(): Level {
    return this.current;
  }

  get zoom(): number {
    return toZoom(this.current, this.camera.scale);
  }

  get scene(): Scene {
    return this.sceneAt(this.current);
  }

  /** The visible part of the world. */
  get visible(): Rect {
    const { x, y } = this.camera.toWorld({ x: 0, y: 0 });
    const { scale } = this.camera;
    return { x, y, width: innerWidth / scale, height: innerHeight / scale };
  }

  pan(dx: number, dy: number): void {
    this.resting = undefined;
    this.camera.pan(dx, dy);
    this.moved();
  }

  panTo(center: Point): void {
    this.resting = undefined;
    this.camera.pin(center, this.middle);
    this.moved();
  }

  /** Zooms around a point on the screen, and changes the level where the next one takes over. */
  zoomBy(factor: number, around: Point = this.middle): void {
    if (this.flight) return;
    this.resting = undefined;
    const fixed = this.camera.toWorld(around);
    this.camera.scale = toScale(this.current, clampZoom(this.zoom * factor));
    this.camera.pin(fixed, around);
    this.switchTo(levelAt(this.zoom), around);
    this.moved();
  }

  /** Shows the whole overview. */
  fit(): void {
    this.fly("system", () => this.overviewTarget());
  }

  /** Shows everything, or the code that is closest to the middle of the screen. */
  goToLevel(level: Level): void {
    const place = this.scene.locate(centerOf(this.visible));
    if (level === "system" || !place) this.fit();
    else this.goTo(level, { node: place.node, line: place.line?.line });
  }

  goTo(level: Level, spot: Spot, onArrival?: () => void): void {
    if (this.sceneAt(level).units.has(spot.node)) {
      this.fly(level, () => this.targetOf(level, spot), onArrival);
    }
  }

  /** Shows several places at the closest level at which they all fit. */
  frame(spots: Spot[]): void {
    if (spots.length === 0) return;
    const fits = (level: Level) => {
      const area = this.sceneAt(level).areaOf(spots);
      return fitScale(area, this.events.room(area)) >= scaleRange(level)[0];
    };
    const level = (["code", "snippets"] as const).find(fits) ?? "system";
    this.fly(level, () => this.framed(this.scene.areaOf(spots)));
  }

  /** Opens or closes a callout in the code. */
  arrangeCallouts(node: string): void {
    this.sceneAt("code").units.get(node)?.arrangeCallouts();
  }

  /** Builds the code again after an option changed. */
  rebuild(): Promise<void> {
    this.rebuilding = this.rebuilding.then(async () => {
      const outdated = [this.sceneAt("snippets"), this.sceneAt("code")];
      const place = this.scene.locate(centerOf(this.visible));
      await this.buildCode();
      for (const { root } of outdated) root.remove();
      this.scene.setVisible(true);
      if (place && this.current !== "system")
        this.camera.pin(this.scene.resolve(place), this.middle);
      this.events.onSceneChange();
      this.moved();
    });
    return this.rebuilding;
  }

  /** To be called whenever the size of the screen changed. */
  resized(): void {
    if (this.resting && !this.flight) this.rest(this.resting);
    else this.moved();
  }

  private moved(): void {
    const { x, y, scale } = this.camera;
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    this.viewport.style.backgroundPosition = `${x}px ${y}px`;
    this.viewport.style.backgroundSize = `${40 * scale}px ${40 * scale}px`;
    this.scene.show(this.visible);
    this.events.onMove();
  }

  private async buildCode(): Promise<void> {
    const overview = this.sceneAt("system");
    for (const level of ["snippets", "code"] as const) {
      this.scenes.set(level, await buildDetails(level, this.world, this.options, overview));
    }
  }

  private sceneAt(level: Level): Scene {
    const scene = this.scenes.get(level);
    if (!scene) throw new Error(`The level ${level} is not ready.`);
    return scene;
  }

  private get middle(): Point {
    return { x: innerWidth / 2, y: innerHeight / 2 };
  }

  /** Changes the level in a way that keeps what is at `anchor` in its place. */
  private switchTo(level: Level, anchor: Point = this.middle): void {
    if (level === this.current) return;
    const [before, previous] = [Object.assign(new Camera(), this.camera), this.scene];
    const place = previous.locate(this.camera.toWorld(anchor));
    this.camera.scale = toScale(level, this.zoom);
    this.current = level;
    if (place) this.camera.pin(this.scene.resolve(place), anchor);
    previous.setVisible(false);
    this.scene.setVisible(true);
    morph({ scene: previous, camera: before }, { scene: this.scene, camera: this.camera });
    fade(this.scene);
    this.events.onSceneChange();
  }

  /** Moves the camera steadily. The target is determined after the level changed. */
  private fly(level: Level, targetOf: () => Target, onArrival?: () => void): void {
    const flight = Symbol("flight");
    this.flight = flight;
    this.switchTo(level);
    const [from, to] = [{ scale: this.camera.scale, center: centerOf(this.visible) }, targetOf()];
    const start = performance.now();
    const step = (now: number) => {
      if (this.flight !== flight) return; // Another flight took over.
      const share = isMotionReduced() ? 1 : clamp((now - start) / FLIGHT_MS, 0, 1);
      if (share < 1) {
        this.camera.look(interpolate(from, to, share), this.middle);
        this.moved();
        requestAnimationFrame(step);
      } else {
        this.flight = undefined;
        this.rest(targetOf);
        onArrival?.();
      }
    };
    step(start);
  }

  private rest(targetOf: () => Target): void {
    this.resting = targetOf;
    this.camera.look(targetOf(), this.middle);
    this.moved();
  }

  private fittingScale(size: Size): number {
    return Math.min(fitScale(size, this.events.room(size)), 1);
  }

  private overviewTarget(): Target {
    return this.framed({ x: 0, y: 0, ...this.sceneAt("system").layout });
  }

  private framed(area: Rect): Target {
    const room = this.events.room(area);
    const [min, max] = scaleRange(this.current);
    const scale = clamp(fitScale(area, room), min, Math.min(max, 1));
    const [middle, offset] = [centerOf(area), centerOf(room)];
    const center = {
      x: middle.x - (offset.x - this.middle.x) / scale,
      y: middle.y - (offset.y - this.middle.y) / scale,
    };
    return { scale, center };
  }

  /** Shows a unit in full width, or its left side if it is too wide. */
  private targetOf(level: Level, spot: Spot): Target {
    const unit = this.sceneAt(level).units.get(spot.node);
    if (!unit) return this.overviewTarget();
    const line = spot.line ?? entryLine(unit.node);
    const [min, max] = scaleRange(level);
    const scale = clamp((innerWidth - 2 * MARGIN) / unit.width, min, Math.min(max, 1));
    const width = Math.min(unit.width, innerWidth / scale - 2 * MARGIN);
    const height = Math.min(unit.height, innerHeight / scale);
    const y = line === undefined ? height / 2 : unit.lineY(line);
    return { scale, center: { x: unit.x + width / 2, y: unit.y + y } };
  }
}
