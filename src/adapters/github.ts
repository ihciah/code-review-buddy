import type { Revisions } from "../core/model";
import type { GitRepo } from "./git";
import { run } from "./process";

export interface PullRequestSummary {
  number: number;
  title: string;
  author: { login: string };
  isDraft: boolean;
  additions: number;
  deletions: number;
}

const SUMMARY_FIELDS = "number,title,author,isDraft,additions,deletions";

/** Reads pull requests through the user's own `gh` login. */
export class GitHub {
  constructor(private readonly repo: GitRepo) {}

  /** The newest open pull requests, or the best matches of a GitHub search query. */
  async list(search: string, limit: number): Promise<PullRequestSummary[]> {
    const filter = search ? ["--search", search] : [];
    const args = [...filter, "--limit", `${limit}`, "--json", SUMMARY_FIELDS];
    return JSON.parse(await this.gh("pr", "list", ...args));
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
