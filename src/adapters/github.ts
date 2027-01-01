import type { Revisions } from "../core/model";
import type { GitRepo } from "./git";
import { run } from "./process";

export interface PullRequestSummary {
  number: number;
  title: string;
  /** Null if the account was deleted. */
  author: { login: string } | null;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  additions: number;
  deletions: number;
}

/** Pull requests that build on each other. */
export interface Stack {
  number: number;
  /** The branch that the first one targets. */
  base: string;
  /** Each one builds on the one before it. */
  pullRequests: PullRequestSummary[];
}

const SUMMARY_FIELDS = "number,title,author,state,isDraft,additions,deletions";

/** Returns whole stacks: GitHub limits them to 100 pull requests. */
const FIND_QUERY = `query ($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      ...summary
      stack {
        number
        baseRefName
        entries(first: 100) { nodes { position pullRequest { ...summary } } }
      }
    }
  }
}
fragment summary on PullRequest {
  number title author { login } state isDraft additions deletions
}`;

/** What the query returns for a pull request. */
type Found = PullRequestSummary & {
  stack: {
    number: number;
    baseRefName: string;
    entries: { nodes: { position: number; pullRequest: PullRequestSummary | null }[] };
  } | null;
};

/** Reads pull requests through the user's own `gh` login. */
export class GitHub {
  constructor(private readonly repo: GitRepo) {}

  /** The newest open pull requests, or the best matches of a GitHub search query. */
  async list(search: string, limit: number): Promise<PullRequestSummary[]> {
    const filter = search ? ["--search", search] : [];
    const args = [...filter, "--limit", `${limit}`, "--json", SUMMARY_FIELDS];
    return JSON.parse(await this.gh("pr", "list", ...args));
  }

  /**
   * Finds the stack with this number or, because both share one sequence of numbers, the pull
   * request. If that belongs to a stack, returns the stack.
   */
  async find(number: number): Promise<PullRequestSummary | Stack | undefined> {
    const viewed = await this.view(number).catch(() => undefined);
    const found = viewed ?? (await this.viewBottom(number));
    if (!found) return this.viewAlone(number);
    const { stack, ...pullRequest } = found;
    if (!stack) return pullRequest;
    const entries = stack.entries.nodes.toSorted((a, b) => a.position - b.position);
    return {
      ...{ number: stack.number, base: stack.baseRefName },
      pullRequests: entries.flatMap((entry) => entry.pullRequest ?? []),
    };
  }

  /** Resolves the latest revisions of a pull request and makes them available locally. */
  async resolve(number: number): Promise<Revisions & { title: string }> {
    const view = await this.gh(
      "pr",
      "view",
      `${number}`,
      "--json",
      "title,url,baseRefOid,headRefOid",
    );
    const { title, url, baseRefOid, headRefOid } = JSON.parse(view);
    await this.repo.fetch(await this.remoteFor(url), [baseRefOid, headRefOid]);
    return { title, base: await this.repo.mergeBase(baseRefOid, headRefOid), head: headRefOid };
  }

  private async view(number: number): Promise<Found | null> {
    const variables = ["-F", "owner={owner}", "-F", "name={repo}", "-F", `number=${number}`];
    const out = await this.gh("api", "graphql", ...variables, "-f", `query=${FIND_QUERY}`);
    return JSON.parse(out).data.repository.pullRequest;
  }

  /** The first pull request of a stack. Only the REST API can look up a stack by its number. */
  private async viewBottom(stack: number): Promise<Found | null> {
    const out = await this.gh("api", `repos/{owner}/{repo}/stacks/${stack}`).catch(() => "{}");
    const [bottom] = JSON.parse(out).pull_requests ?? [];
    return bottom ? this.view(bottom.number) : null;
  }

  /** For servers that do not know stacks and reject the queries above. */
  private async viewAlone(number: number): Promise<PullRequestSummary | undefined> {
    const args = ["pr", "view", `${number}`, "--json", SUMMARY_FIELDS];
    const out = await this.gh(...args).catch(() => undefined);
    return out && JSON.parse(out);
  }

  /** Prefers a configured remote, which carries the user's choice of protocol and credentials. */
  private async remoteFor(pullRequestUrl: string): Promise<string> {
    const repository = pullRequestUrl.replace(/\/pull\/\d+$/, "");
    const { hostname, pathname } = new URL(repository.toLowerCase());
    const candidates = (await this.repo.remotes())
      .map(({ name, url }) => ({ name, location: locationOf(url) }))
      .filter(({ location }) => location.endsWith(pathname));
    // The host may be an alias from the user's SSH configuration, so it only ranks the matches.
    const exact = candidates.find(({ location }) => location === `${hostname}${pathname}`);
    const match = exact ?? candidates[0];
    return match?.name ?? repository;
  }

  private gh(...args: string[]): Promise<string> {
    return run("gh", args, { cwd: this.repo.root });
  }
}

/** Reduces the forms Git accepts, such as `git@host:owner/repo.git`, to `host/owner/repo`. */
function locationOf(remote: string): string {
  const address = remote.toLowerCase().replace(/(\.git)?\/?$/, "");
  if (address.includes("://") && URL.canParse(address)) {
    const { hostname, pathname } = new URL(address);
    return `${hostname}${pathname}`;
  }
  return address.replace(/^[^/@]*@/, "").replace(":", "/");
}
