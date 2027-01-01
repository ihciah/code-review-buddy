import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GitRepo } from "../src/adapters/git";
import type { Commit } from "../src/core/model";
import { TempRepo } from "./support/tempRepo";

let temp: TempRepo;
beforeEach(() => {
  temp = new TempRepo();
});
afterEach(() => temp.dispose());

async function readLog(refs: string[] = []): Promise<Commit[]> {
  const commits: Commit[] = [];
  for await (const batch of temp.repo.log(refs)) commits.push(...batch);
  return commits;
}

describe("GitRepo", () => {
  it("reads history with refs and full messages, and filters by ref", async () => {
    const root = temp.commit("first\n\nbody, with\nlines", { "a.txt": "1" });
    temp.git("checkout", "-q", "-b", "topic");
    const tip = temp.commit("second");
    const all = await readLog();
    expect(all.map((c) => c.sha)).toEqual([tip, root]);
    expect(all[0]).toMatchObject({ parents: [root], refs: ["HEAD -> refs/heads/topic"] });
    expect(all[1]).toMatchObject({ parents: [], message: "first\n\nbody, with\nlines" });
    expect(await readLog(["refs/heads/main"])).toHaveLength(1);
    expect(await temp.repo.refs()).toEqual(
      expect.arrayContaining(["refs/heads/main", "refs/heads/topic"]),
    );
  });

  it("reads files by object id", async () => {
    const [first, second] = ["é\n\nb", ""];
    const head = temp.commit("files", { a: first, b: second });
    const ids = ["a", "b"].map((path) => temp.git("rev-parse", `${head}:${path}`));
    const contents = await temp.repo.readBlobs([ids[0] ?? "", "0".repeat(40), ids[1] ?? ""]);
    expect([...contents]).toEqual([
      [ids[0], first],
      [ids[1], second],
    ]);
  });

  it("reads nothing from a new repository and reports failures", async () => {
    expect(await readLog()).toEqual([]);
    await expect(readLog(["refs/heads/gone"])).rejects.toThrow("refs/heads/gone");
  });

  it("stops git when the reader stops early", async () => {
    temp.commit("only");
    const log = temp.repo.log([]);
    await log.next();
    await log.return();
    expect(await log.next()).toMatchObject({ done: true });
  });

  it("diffs a root commit and unusual paths", async () => {
    const sha = temp.commit("init", { 'dir/sp ace "q" é.txt': "a\nb\n" });
    const commit = await temp.repo.commit(sha);
    const files = await temp.repo.diff(await temp.repo.commitRevisions(commit));
    expect(files).toMatchObject([{ path: 'dir/sp ace "q" é.txt', status: "A", additions: 2 }]);
    expect(`${await temp.repo.read(sha, 'dir/sp ace "q" é.txt')}`).toBe("a\nb\n");
  });

  it("handles a file that becomes a symlink", async () => {
    temp.commit("init", { link: "text\n", z: "1\n" });
    temp.git("rm", "-q", "link");
    symlinkSync("z", join(temp.root, "link"));
    const sha = temp.commit("swap", { z: "2\n" });
    const files = await temp.repo.diff({ base: `${sha}^`, head: sha });
    expect(files).toMatchObject([
      { path: "link", status: "T", additions: 1, deletions: 1, mode: "120000" },
      { path: "z", status: "M", additions: 1, deletions: 1, mode: "100644" },
    ]);
  });

  it("tells changes in files of other encodings apart", async () => {
    const commit = (byte: number) => {
      writeFileSync(join(temp.root, "gbk.txt"), Buffer.from([0x61, byte, 0x0a]));
      return temp.commit("bytes");
    };
    const [base, a, b] = [commit(0x7a), commit(0x80), commit(0x81)];
    const id = async (head: string) => (await temp.repo.diff({ base, head }))[0]?.hunks[0]?.id;
    expect(await id(a)).not.toBe(await id(b));
  });

  it("does not mistake the end of a shallow clone for the first commit", async () => {
    temp.commit("one");
    temp.commit("two");
    const clone = join(temp.directory, "shallow");
    temp.git("clone", "-q", "--depth=1", `file://${temp.root}`, clone);
    const shallow = new GitRepo(clone, "git");
    const revisions = shallow.commitRevisions(await shallow.commit("HEAD"));
    await expect(revisions).rejects.toThrow("shallow clone");
  });

  it("exports a snapshot and leaves the repository alone", async () => {
    symlinkSync("/etc/hosts", join(temp.root, "link"));
    const sha = temp.commit("one", { "dir/a.txt": "1" });
    temp.write("dir/a.txt", "uncommitted");
    const target = join(temp.directory, "snapshot");
    const read = (path: string) => readFileSync(join(target, "head", path), "utf8");

    await temp.repo.exportTree(sha, target);
    expect([read("dir/a.txt"), read("link")]).toEqual(["1", "/etc/hosts"]);

    expect(temp.git("status", "--porcelain")).toBe("M dir/a.txt");
    expect(temp.git("worktree", "list").split("\n")).toHaveLength(1);
  });

  it("exports paths beyond the 260 characters Windows allows by default", async () => {
    const path = `${"d".repeat(80)}/${"f".repeat(80)}.txt`;
    const sha = temp.commit("one", { [path]: "1" });
    const target = join(temp.directory, "s".repeat(120));

    await temp.repo.exportTree(sha, target);
    expect(readFileSync(join(target, "head", path), "utf8")).toBe("1");
  });

  it("knows which files differ from the working tree", async () => {
    const sha = temp.commit("init", { a: "1", b: "1" });
    temp.write("b", "changed");
    expect(await temp.repo.modifiedSince(sha)).toEqual(new Set(["b"]));
  });
});
