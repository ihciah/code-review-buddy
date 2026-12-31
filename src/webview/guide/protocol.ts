import type { LineChanges } from "../../core/diff";
import type { PlacedGuide } from "../../core/guide";

export interface CanvasData {
  title: string;
  repository: string;
  guide: PlacedGuide;
  /** What changed in the files, by path. */
  changes: Record<string, LineChanges>;
}

/** Messages between the guide canvas and the extension. */
export type ToCanvas =
  | { type: "show"; data: CanvasData | undefined }
  /** Moves to the callout with this id. */
  | { type: "reveal"; callout: string };

export type FromCanvas = { type: "ready" } | { type: "openCode"; path: string; line: number };
