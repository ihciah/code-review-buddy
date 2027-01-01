import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHub } from "../src/adapters/github";
import * as processes from "../src/adapters/process";
import { TempRepo } from "./support/tempRepo";

let temp: TempRepo;
beforeEach(() => {
  temp = new TempRepo();
});
afterEach(() => {
  vi.restoreAllMocks();
  temp.dispose();
});

/** Opens a pull request of github.com/acme/widgets and returns where it was fetched from. */
async function fetchedFrom(remotes: Record<string, string>): Promise<unknown> {
  const head = temp.commit("init");
  for (const [name, url] of Object.entries(remotes)) temp.git("remote", "add", name, url);
  const url = "https://github.com/Acme/widgets/pull/1";
  const view = JSON.stringify({ title: "PR", url, baseRefOid: head, headRefOid: head });
  const run = processes.run;
  vi.spyOn(processes, "run").mockImplementation(async (command, args, options) =>
    command === "gh" ? view : run(command, args, options),
  );
  const fetch = vi.spyOn(temp.repo, "fetch").mockResolvedValue();
  await new GitHub(temp.repo).resolve(1);
  return fetch.mock.calls[0]?.[0];
}

it.each([
  [{ fork: "git@github.com:me/widgets.git", up: "git@github.com:acme/widgets.git" }, "up"],
  [{ ghe: "ssh://git@github.com.corp/acme/widgets", gh: "https://github.com/acme/widgets/" }, "gh"],
  [{ ghe: "ssh://git@ghe.corp/acme/widgets", ssh: "ssh://git@github.com:22/acme/widgets" }, "ssh"],
  [{ alias: "git@github-work:acme/widgets.git" }, "alias"],
  [{ other: "git@github.com:acme/widgets2.git" }, "https://github.com/Acme/widgets"],
])("fetches from the matching remote of %j", async (remotes, expected) => {
  expect(await fetchedFrom(remotes)).toBe(expected);
});

describe("find", () => {
  const pullRequest = (number: number) => ({
    ...{ number, title: `PR ${number}`, author: { login: "me" }, state: "OPEN" },
    ...{ isDraft: false, additions: 1, deletions: 0 },
  });
  const [first, second, single] = [pullRequest(1), pullRequest(2), pullRequest(4)];
  const stack = {
    ...{ number: 3, baseRefName: "main" },
    entries: {
      nodes: [
        { position: 2, pullRequest: second },
        { position: 1, pullRequest: first },
      ],
    },
  };
  const known = [
    { ...first, stack },
    { ...second, stack },
    { ...single, stack: null },
  ];

  /** Answers like GitHub: stack 3 consists of the pull requests 1 and 2, and 4 is on its own. */
  const answer = (args: string[]) => {
    if (args[1] === "graphql") {
      const number = Number(args.find((arg) => arg.startsWith("number="))?.slice(7));
      const found = known.find((one) => one.number === number);
      if (!found) throw new Error("Could not resolve to a PullRequest");
      return { data: { repository: { pullRequest: found } } };
    }
    if (args[1] === "repos/{owner}/{repo}/stacks/3") return { pull_requests: [first, second] };
    if (args[1] === "view" && args[2] === "6") return pullRequest(6);
    throw new Error("Not Found (HTTP 404)");
  };

  const find = (number: number) => {
    vi.spyOn(processes, "run").mockImplementation(async (_, args) => JSON.stringify(answer(args)));
    return new GitHub(temp.repo).find(number);
  };

  it.each([1, 2, 3])("finds the whole stack by #%i", async (number) => {
    const expected = { number: 3, base: "main", pullRequests: [first, second] };
    expect(await find(number)).toEqual(expected);
  });

  it("finds a pull request that is not in a stack", async () => {
    expect(await find(4)).toEqual(single);
    expect(await find(5)).toBeUndefined();
    expect(await find(6)).toEqual(pullRequest(6)); // As if the server did not know stacks.
  });
});
