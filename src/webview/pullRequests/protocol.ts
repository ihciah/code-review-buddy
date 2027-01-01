import type { PullRequestSummary, Stack } from "../../adapters/github";
import type { FromReviewList, ToReviewList } from "../reviewList/protocol";

/** Messages between the list of pull requests and the extension. */
export type ToExtension = FromReviewList;

export type ToWebview = ToReviewList | { type: "show"; content: Content };

export type Content =
  | { kind: "list"; pullRequests: PullRequestSummary[]; hasMore: boolean }
  /** With the number that the user searched for, which is the one of the stack or of a part. */
  | { kind: "stack"; stack: Stack; wanted: number }
  | { kind: "message"; text: string };
