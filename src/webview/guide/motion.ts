import type { Camera } from "./camera";
import type { Rect } from "./geometry";
import type { Scene } from "./scene";

const DURATION_MS = 380;

interface Shot {
  scene: Scene;
  camera: Camera;
}

export function isMotionReduced(): boolean {
  return document.body.classList.contains("vscode-reduce-motion");
}

/** Lets files and folders glide from where they were at the previous level. */
export function morph(from: Shot, to: Shot): void {
  if (isMotionReduced()) return;
  for (const [id, unit] of to.scene.units) {
    glide(unit.element, from.scene.units.get(id), unit, from.camera, to.camera);
  }
  for (const element of to.scene.root.querySelectorAll<HTMLElement>("[data-folder]")) {
    const id = element.dataset.folder ?? "";
    const [before, after] = [from.scene.layout.folders.get(id), to.scene.layout.folders.get(id)];
    if (after) glide(element, before, after, from.camera, to.camera);
  }
}

function glide(
  element: HTMLElement,
  before: Rect | undefined,
  after: Rect,
  from: Camera,
  to: Camera,
): void {
  if (!before) return;
  const start = to.toWorld(from.toScreen(before));
  const ratio = from.scale / to.scale;
  const size = [(before.width * ratio) / after.width, (before.height * ratio) / after.height];
  const move = `translate(${start.x - after.x}px, ${start.y - after.y}px) scale(${size})`;
  element.animate(
    [
      { transform: move, opacity: 0.35 },
      { transform: "none", opacity: 1 },
    ],
    {
      ...{ duration: DURATION_MS, easing: "cubic-bezier(.3,.7,.2,1)" },
    },
  );
}

/** Links do not move with the files, so they only appear once these have arrived. */
export function fade({ root }: Scene): void {
  if (isMotionReduced()) return;
  for (const edges of root.querySelectorAll(":scope > .edges")) {
    const options: KeyframeAnimationOptions = {
      duration: 450,
      delay: DURATION_MS,
      fill: "backwards",
    };
    edges.animate([{ opacity: 0 }, { opacity: 1 }], options);
  }
}
