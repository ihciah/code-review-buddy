import { overlap, type Point, type Rect, type Size } from "./geometry";

/** Something a label should not cover. The higher the weight, the worse it is. */
export type Obstacle = Rect & { weight: number };

/** Obstacles with this weight must not be covered at all. */
export const SOLID = 1;

const ALONG = [0.5, 0.3, 0.7, 0.15, 0.85];
const BESIDE = [0, -1, 1, -2, 2, -3, 3];

/** Finds the best place for a label on or beside a line, or none if it would cover a solid. */
export function placeLabel(line: Point[], size: Size, obstacles: Obstacle[]): Rect | undefined {
  const costOf = ({ rect, penalty }: Candidate) =>
    obstacles.reduce((sum, obstacle) => sum + overlap(rect, obstacle) * obstacle.weight, penalty);
  const isClear = ({ rect }: Candidate) =>
    obstacles.every((obstacle) => obstacle.weight < SOLID || overlap(rect, obstacle) === 0);
  const [best] = candidates(line, size)
    .filter(isClear)
    .map((candidate) => ({ rect: candidate.rect, cost: costOf(candidate) }))
    .sort((a, b) => a.cost - b.cost);
  return best?.rect;
}

interface Candidate {
  rect: Rect;
  /** Prefers places close to the middle of a segment. */
  penalty: number;
}

function candidates(line: Point[], { width, height }: Size): Candidate[] {
  return line.slice(1).flatMap((end, i) => {
    const start = line[i] ?? end;
    const isHorizontal = Math.abs(end.y - start.y) < Math.abs(end.x - start.x);
    return ALONG.flatMap((along) =>
      BESIDE.map((step) => {
        const dx = isHorizontal ? 0 : step * (width / 2 + 6);
        const dy = isHorizontal ? step * (height / 2 + 6) : 0;
        const x = start.x + (end.x - start.x) * along + dx - width / 2;
        const y = start.y + (end.y - start.y) * along + dy - height / 2;
        const penalty = Math.hypot(dx, dy) * 2 + Math.abs(along - 0.5) * 20;
        return { rect: { x, y, width, height }, penalty };
      }),
    );
  });
}

/** An item beside a line, such as a callout. */
export interface Stacked {
  /** Where its top would ideally be. */
  top: number;
  height: number;
}

/** Moves items down until they neither overlap each other nor cover one of the blocked lines. */
export function stack(items: Stacked[], blocked: number[], gap: number): number[] {
  const lines = blocked.toSorted((a, b) => a - b);
  let bottom = Number.NEGATIVE_INFINITY;
  return items.map(({ top: wanted, height }) => {
    let top = Math.max(wanted, bottom + gap);
    for (const y of lines)
      if (top < y + CLEARANCE && top + height > y - CLEARANCE) top = y + CLEARANCE;
    bottom = top + height;
    return top;
  });
}

/** Space between an item and a blocked line. */
const CLEARANCE = 8;
