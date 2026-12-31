import type { GraphRow } from "../../core/graphLayout";

/** Messages between the commit graph webview and the extension. */
export type ToExtension =
  | { type: "ready" }
  | { type: "search"; query: string }
  | { type: "more" }
  | { type: "open"; sha: string };

export type ToWebview =
  | { type: "reset" }
  | { type: "rows"; rows: CommitRow[]; done: boolean }
  | { type: "select"; sha: string | undefined };

export interface CommitRow {
  sha: string;
  message: string;
  author: string;
  date: number;
  refs: string[];
  /** Missing in search results, where commits are not connected. */
  graph?: GraphRow;
}
