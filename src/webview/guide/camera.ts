import type { Point } from "./geometry";

/** What the camera should show: a point of the world in the middle of the screen. */
export interface Target {
  scale: number;
  center: Point;
}

/** Maps the world, in the units of the current level, to the screen. */
export class Camera {
  scale = 1;
  /** Position of the world's origin on the screen. */
  x = 0;
  y = 0;

  toWorld({ x, y }: Point): Point {
    return { x: (x - this.x) / this.scale, y: (y - this.y) / this.scale };
  }

  toScreen({ x, y }: Point): Point {
    return { x: x * this.scale + this.x, y: y * this.scale + this.y };
  }

  pan(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
  }

  /** Moves the world so that one of its points is at a place on the screen. */
  pin(world: Point, screen: Point): void {
    this.x = screen.x - world.x * this.scale;
    this.y = screen.y - world.y * this.scale;
  }

  look({ scale, center }: Target, middle: Point): void {
    this.scale = scale;
    this.pin(center, middle);
  }
}

/** A steady movement between two targets. Zooming by equal factors takes equal time. */
export function interpolate(from: Target, to: Target, share: number): Target {
  const eased = share < 0.5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2;
  const mix = (a: number, b: number) => a + (b - a) * eased;
  return {
    scale: Math.exp(mix(Math.log(from.scale), Math.log(to.scale))),
    center: { x: mix(from.center.x, to.center.x), y: mix(from.center.y, to.center.y) },
  };
}
