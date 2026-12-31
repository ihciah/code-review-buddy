import type { Revisions } from "../core/model";
import type { Forge, PullRequestSummary } from "./forge";
import type { GitRepo } from "./git";
import { run } from "./process";
import { remoteFor } from "./remotes";

/** The most that GitLab returns at once. */
const PAGE_SIZE = 100;

interface MergeRequest {
  iid: number;
  title: string;
  web_url: string;
  draft?: boolean;
  author: { username: string };
  /** Missing or empty until GitLab has prepared a new merge request. */
  diff_refs?: { base_sha?: string; head_sha?: string } | null;
}

/** Parts of a search that are not text, written the way GitHub does. */
const QUALIFIERS: Record<string, (value: string) => Record<string, string>> = {
  is: (state) => ({ state: state === "open" ? "opened" : state }),
  author: (name) => person(name, "author_username", "created_by_me"),
  assignee: (name) => person(name, "assignee_username", "assigned_to_me"),
  reviewer: (name) => person(name, "reviewer_username", "reviews_for_me"),
  label: (labels) => ({ labels }),
};

/**
 * Reads merge requests through the user's own `glab` login. It calls the API, because older
 * versions of `glab mr` cannot print JSON.
 */
export class GitLab implements Forge {
  readonly noun = "merge request";
  readonly sign = "!";
  readonly searchHelp =
    "Text in the title or description. Also is:merged, is:closed, is:all, author:, assignee:, reviewer: and label:, for example: is:merged author:@me. Empty lists open ones.";
  readonly agentHint = "It is on GitLab, so use glab instead of gh.";

  constructor(private readonly repo: GitRepo) {}

  async list(search: string, limit: number): Promise<PullRequestSummary[]> {
    const pages = Array.from({ length: Math.ceil(limit / PAGE_SIZE) }, (_, i) => {
      const page = { per_page: `${Math.min(limit, PAGE_SIZE)}`, page: `${i + 1}` };
      return this.get<MergeRequest[]>(
        `?${new URLSearchParams({ ...parseSearch(search), ...page })}`,
      );
    });
    return (await Promise.all(pages))
      .flat()
      .slice(0, limit)
      .map(({ iid, title, author, draft }) => ({
        ...{ number: iid, title, author: { login: author.username }, isDraft: draft ?? false },
      }));
  }

  async resolve(number: number): Promise<Revisions & { title: string }> {
    const { title, web_url, diff_refs } = await this.get<MergeRequest>(`/${number}`);
    const { base_sha: base, head_sha: head } = diff_refs ?? {};
    if (!base || !head) {
      throw new Error("GitLab has not prepared the changes of this merge request. Try again soon.");
    }
    const repository = web_url.replace(/(\/-)?\/merge_requests\/\d+$/, "");
    await this.repo.fetch(await remoteFor(this.repo, repository), [base, head]);
    return { title, base, head };
  }

  /** `glab` fills in the project, and finds the host and the token that belong to it. */
  private async get<T extends object>(path: string): Promise<T> {
    const args = ["api", `projects/:fullpath/merge_requests${path}`];
    const options = { cwd: this.repo.root, env: { NO_PROMPT: "1" } };
    const response: T | Failure = JSON.parse(await run("glab", args, options));
    // Some versions exit successfully even if GitLab refused the request.
    if ("message" in response || "error" in response) {
      const { message, error } = response as Failure;
      const reason = message ?? error;
      throw new Error(`GitLab: ${typeof reason === "string" ? reason : JSON.stringify(reason)}`);
    }
    return response as T;
  }
}

interface Failure {
  message?: unknown;
  error?: unknown;
}

/** Whatever is not a known qualifier is text to look for. */
function parseSearch(search: string): Record<string, string> {
  const query: Record<string, string> = { state: "opened" };
  const text = search.replace(/(\w+):("[^"]*"|\S+)/g, (part, name: string, value: string) => {
    const qualifier = Object.hasOwn(QUALIFIERS, name) ? QUALIFIERS[name] : undefined;
    if (!qualifier) return part;
    Object.assign(query, qualifier(value.replaceAll('"', "")));
    return "";
  });
  const words = text.trim().replace(/\s+/g, " ");
  return words ? { ...query, search: words } : query;
}

function person(name: string, parameter: string, scopeOfMe: string): Record<string, string> {
  return name === "@me" ? { scope: scopeOfMe } : { [parameter]: name.replace(/^@/, "") };
}
