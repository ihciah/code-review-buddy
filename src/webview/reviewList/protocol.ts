import type { ReviewState } from "../../review/reviews";

/** What lists of commits and of pull requests have in common. The ids are hashes or numbers. */
export type FromReviewList =
  | { type: "ready" }
  /** The list is scrolled to its end, or the user asks for more. */
  | { type: "more" }
  | { type: "open"; id: string }
  | { type: "stop"; id: string };

export type ToReviewList =
  | { type: "select"; id: string | undefined }
  | { type: "states"; states: [id: string, state: ReviewState][] };
