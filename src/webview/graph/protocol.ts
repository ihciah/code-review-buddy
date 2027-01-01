import type { GraphRow } from "../../core/graphLayout";
import type { FromReviewList, ToReviewList } from "../reviewList/protocol";

/** Messages between the commit graph webview and the extension. */
export type ToExtension = FromReviewList | { type: "search"; query: string };

export type ToWebview =
  ToReviewList | { type: "reset" } | { type: "rows"; rows: CommitRow[]; done: boolean };

export interface CommitRow {
  sha: string;
  message: string;
  author: string;
  date: number;
  refs: string[];
  /** Missing in search results, where commits are not connected. */
  graph?: GraphRow;
}
