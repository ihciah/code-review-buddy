import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
