import { clamp, type Point } from "./geometry";

/** How far the pointer may move before a click becomes a drag. */
const CLICK_TOLERANCE = 4;

interface InputHandlers {
  pan(dx: number, dy: number): void;
  zoomBy(factor: number, around: Point): void;
  click(event: MouseEvent, target: Element): void;
}

/** Turns drags, scrolling and pinching on an element into movements of the camera. */
export function listenToPointer(element: HTMLElement, { pan, zoomBy, click }: InputHandlers): void {
  let distance = 0;
  element.addEventListener("pointerdown", () => {
    distance = 0;
  });
  element.addEventListener("pointermove", (event) => {
    if (event.buttons !== 1) return;
    distance += Math.hypot(event.movementX, event.movementY);
    if (distance <= CLICK_TOLERANCE) return;
    element.setPointerCapture(event.pointerId);
    element.classList.add("panning");
    pan(event.movementX, event.movementY);
  });
  element.addEventListener("lostpointercapture", () => element.classList.remove("panning"));
  element.addEventListener("click", (event) => {
    if (distance <= CLICK_TOLERANCE) click(event, event.target as Element);
  });
  element.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      // Browsers report pinching as scrolling with the control key.
      const isZoom = event.ctrlKey || event.metaKey;
      if (isZoom)
        zoomBy(Math.exp(-clamp(event.deltaY, -60, 60) * 0.008), {
          x: event.clientX,
          y: event.clientY,
        });
      else pan(-event.deltaX, -event.deltaY);
    },
    { passive: false },
  );
}

/** Whether the key that opens links in editors is pressed. */
export function isFollowing(event: MouseEvent | KeyboardEvent): boolean {
  return navigator.platform.startsWith("Mac") ? event.metaKey : event.ctrlKey;
}
