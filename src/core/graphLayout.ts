/** A line between two columns. `color` is stable along a branch. */
export interface Edge {
  from: number;
  to: number;
  color: number;
}

export interface GraphRow {
  column: number;
  /** Edges from the top of the row to its middle. */
  above: Edge[];
  /** Edges from the middle of the row to its bottom. */
  below: Edge[];
  width: number;
}

/** Lays out a commit graph row by row. Commits must arrive children first. */
export class GraphLayout {
  /** For each column, the commit it is waiting for. */
  private lanes: (string | undefined)[] = [];

  next(sha: string, parents: string[]): GraphRow {
    const incoming = this.lanes;
    const found = incoming.indexOf(sha);
    const column = found >= 0 ? found : freeLane(incoming);

    const above = edges(incoming, (lane, index) => (lane === sha ? column : index));
    const passing = incoming.map((lane) => (lane === sha ? undefined : lane));
    const below = edges(passing, (_, index) => index);

    this.lanes = [...passing];
    parents.forEach((parent, index) => {
      // The first parent continues the lane. Lanes that share a parent join where it appears.
      const to = index === 0 ? column : this.laneOf(parent);
      this.lanes[to] = parent;
      below.push({ from: column, to, color: to });
    });
    while (this.lanes.length > 0 && this.lanes.at(-1) === undefined) this.lanes.pop();

    const width = Math.max(column + 1, incoming.length, this.lanes.length);
    return { column, above, below, width };
  }

  private laneOf(sha: string): number {
    const existing = this.lanes.indexOf(sha);
    return existing >= 0 ? existing : freeLane(this.lanes);
  }
}

function freeLane(lanes: (string | undefined)[]): number {
  const free = lanes.indexOf(undefined);
  return free >= 0 ? free : lanes.length;
}

function edges(
  lanes: (string | undefined)[],
  target: (lane: string, index: number) => number,
): Edge[] {
  return lanes.flatMap((lane, index) =>
    lane === undefined ? [] : [{ from: index, to: target(lane, index), color: index }],
  );
}
