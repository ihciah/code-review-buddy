import type { Revisions } from "../core/model";
import type { Forge, PullRequestSummary } from "./forge";
import type { GitRepo } from "./git";
import { run } from "./process";
import { remoteFor } from "./remotes";

const SUMMARY_FIELDS = "number,title,author,isDraft,additions,deletions";

/** Reads pull requests through the user's own `gh` login. */
export class GitHub implements Forge {
  readonly noun = "pull request";
  readonly sign = "#";
  readonly searchHelp =
    "GitHub search syntax, for example: is:merged author:@me. Empty lists open ones.";

  constructor(private readonly repo: GitRepo) {}

  async list(search: string, limit: number): Promise<PullRequestSummary[]> {
    const filter = search ? ["--search", search] : [];
    const args = [...filter, "--limit", `${limit}`, "--json", SUMMARY_FIELDS];
    return JSON.parse(await this.gh("pr", "list", ...args));
  }

  async resolve(number: number): Promise<Revisions & { title: string }> {
    const view = await this.gh(
      "pr",
      "view",
      `${number}`,
      "--json",
      "title,url,baseRefOid,headRefOid",
    );
    const { title, url, baseRefOid, headRefOid } = JSON.parse(view);
    const repository = url.replace(/\/pull\/\d+$/, "");
    await this.repo.fetch(await remoteFor(this.repo, repository), [baseRefOid, headRefOid]);
    return { title, base: await this.repo.mergeBase(baseRefOid, headRefOid), head: headRefOid };
  }

  private gh(...args: string[]): Promise<string> {
    return run("gh", args, { cwd: this.repo.root });
  }
}
