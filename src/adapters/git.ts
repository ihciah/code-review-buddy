import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseDiff } from "../core/diff";
import type { Commit, FileChange, Revisions } from "../core/model";
import { describeFailure, run, runBytes } from "./process";

const LOG_FIELDS = ["%H", "%P", "%an", "%at", "%D", "%B"].join("%x1f");
const DIFF_OPTIONS = ["-r", "-M", "--no-color", "--no-ext-diff", "--no-textconv"];

export class GitRepo {
  constructor(
    readonly root: string,
    private readonly gitPath: string,
  ) {}

  /** The .git directory shared by all worktrees of the repository. */
  async commonDir(): Promise<string> {
    return (await this.git("rev-parse", "--path-format=absolute", "--git-common-dir")).trim();
  }

  /** Branches and tags, most recently updated first. */
  async refs(): Promise<string[]> {
    const args = ["--sort=-creatordate", "--format=%(refname)"];
    const out = await this.git("for-each-ref", ...args, "refs/heads", "refs/remotes", "refs/tags");
    return out.split("\n").filter(Boolean);
  }

  /**
   * Streams history, children first. Git is suspended while the consumer does not ask for more,
   * so scrolling decides how much history is read.
   */
  async *log(refs: string[]): AsyncGenerator<Commit[], void, void> {
    const selection = refs.length > 0 ? refs : await this.everything();
    const args = ["log", "-z", "--topo-order", "--decorate=full", "--no-show-signature"];
    const child = spawn(
      this.gitPath,
      [...args, "--encoding=UTF-8", `--format=${LOG_FIELDS}`, ...selection, "--"],
      { cwd: this.root, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (text) => {
      stderr += text;
    });
    const succeeded = new Promise<void>((resolve, reject) => {
      child.on("error", (error) => reject(describeFailure(this.gitPath, error)));
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim()))));
    });
    succeeded.catch(() => {}); // Only of interest if the reader gets to the end.
    child.stdout.setEncoding("utf8");
    try {
      let rest = "";
      for await (const chunk of child.stdout) {
        const records = (rest + chunk).split("\0");
        rest = records.pop() ?? "";
        if (records.length > 0) yield records.map(parseCommit);
      }
      await succeeded;
      if (rest) yield [parseCommit(rest)];
    } finally {
      child.kill();
    }
  }

  async commit(sha: string): Promise<Commit> {
    return parseCommit(
      await this.git("log", "-1", "--no-show-signature", `--format=${LOG_FIELDS}`, sha),
    );
  }

  /** A commit is compared with its first parent, or with nothing if it has none. */
  async commitRevisions({ sha, parents: [parent] }: Commit): Promise<Revisions> {
    if (parent) return { base: parent, head: sha };
    // Git hides the parents of the oldest commits in a shallow clone, but not in the raw object.
    const [header = ""] = (await this.git("cat-file", "commit", sha)).split("\n\n");
    if (/^parent /m.test(header)) {
      throw new Error(
        "This commit's parent is missing from the shallow clone. Fetch more history.",
      );
    }
    return { base: await this.emptyTree(), head: sha };
  }

  async mergeBase(a: string, b: string): Promise<string> {
    return (await this.git("merge-base", a, b)).trim();
  }

  async diff({ base, head }: Revisions): Promise<FileChange[]> {
    const [raw, patch] = await Promise.all([
      this.git("diff-tree", ...DIFF_OPTIONS, "--raw", "-z", base, head),
      this.gitBytes("diff-tree", ...DIFF_OPTIONS, "--patch", base, head),
    ]);
    return parseDiff(raw, patch.toString("latin1"));
  }

  async read(revision: string, path: string): Promise<Buffer> {
    const object = `${revision}:${path}`;
    const type = (await this.git("cat-file", "-t", object).catch(() => "commit")).trim();
    if (type === "blob") {
      return this.gitBytes("cat-file", "blob", object);
    }
    // A submodule entry points to a commit of another repository. Show it the way git does.
    return Buffer.from(`Subproject commit ${await this.git("rev-parse", object)}`);
  }

  /** Contents of files by object id, read by a single process. Leaves out what does not exist. */
  async readBlobs(ids: string[]): Promise<Map<string, string>> {
    const input = `${ids.join("\n")}\n`;
    const out = await runBytes(this.gitPath, ["cat-file", "--batch"], { cwd: this.root, input });
    const contents = new Map<string, string>();
    for (let start = 0; start < out.length; ) {
      const headerEnd = out.indexOf("\n", start);
      const [id = "", , size] = out.toString("latin1", start, headerEnd).split(" ");
      start = headerEnd + 1;
      if (size === undefined) continue; // Git answered "<id> missing".
      contents.set(id, out.toString("utf8", start, start + Number(size)));
      start += Number(size) + 1;
    }
    return contents;
  }

  /** Files whose working tree content differs from `revision`. */
  async modifiedSince(revision: string): Promise<Set<string>> {
    const args = ["--no-optional-locks", "diff", "--name-only", "--no-renames", "-z", revision];
    const out = await this.git(...args);
    return new Set(out.split("\0").filter(Boolean));
  }

  /** Makes the commits available locally without creating refs or touching FETCH_HEAD. */
  async fetch(repository: string, shas: string[]): Promise<void> {
    await this.git("fetch", "--no-tags", "--no-write-fetch-head", repository, ...shas);
  }

  async remotes(): Promise<{ name: string; url: string }[]> {
    const names = (await this.git("remote")).split("\n").filter(Boolean);
    const urls = names.map(async (name) => (await this.git("remote", "get-url", name)).trim());
    return (await Promise.all(urls)).map((url, i) => ({ name: names[i] ?? "", url }));
  }

  /**
   * Writes the tree of `revision` into the new directory `directory/head`. The private index
   * keeps this invisible to the user's repository: no worktree is registered.
   */
  async exportTree(revision: string, directory: string): Promise<void> {
    const workTree = join(directory, "head");
    await mkdir(workTree, { recursive: true });
    await run(
      this.gitPath,
      [
        // Links could point outside the snapshot, so they are written as plain files.
        ...["-c", "core.symlinks=false"],
        // The storage directory is deep, and Windows stops at 260 characters unless git is told.
        ...["-c", "core.longpaths=true"],
        ...["--git-dir", await this.commonDir(), "--work-tree", workTree],
        ...["read-tree", "-m", "-u", revision],
      ],
      {
        cwd: workTree,
        env: { GIT_INDEX_FILE: join(directory, "index"), GIT_LFS_SKIP_SMUDGE: "1" },
      },
    );
  }

  /** Selects all history. HEAD matters when it is detached, and is missing in a new repository. */
  private async everything(): Promise<string[]> {
    const head = await this.git("rev-parse", "--verify", "--quiet", "HEAD").catch(() => "");
    return ["--branches", "--remotes", "--tags", ...(head ? ["HEAD"] : [])];
  }

  private async emptyTree(): Promise<string> {
    return (await this.git("hash-object", "-t", "tree", "/dev/null")).trim();
  }

  private gitBytes(...args: string[]): Promise<Buffer> {
    return runBytes(this.gitPath, args, { cwd: this.root });
  }

  private git(...args: string[]): Promise<string> {
    return run(this.gitPath, args, { cwd: this.root });
  }
}

function parseCommit(record: string): Commit {
  const [sha = "", parents = "", author = "", date = "", refs = "", ...message] =
    record.split("\x1f");
  return {
    sha: sha.trim(),
    parents: parents.split(" ").filter(Boolean),
    author,
    date: Number(date),
    refs: refs.split(", ").filter(Boolean),
    message: message.join("\x1f").trim(),
  };
}
