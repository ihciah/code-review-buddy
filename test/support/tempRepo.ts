import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GitRepo } from "../../src/adapters/git";

/** A throwaway git repository. */
export class TempRepo {
  readonly directory = realpathSync(mkdtempSync(join(tmpdir(), "review-buddy-")));
  readonly root = join(this.directory, "repo");
  readonly repo = new GitRepo(this.root, "git");

  constructor() {
    mkdirSync(this.root);
    this.git("init", "-q", "-b", "main");
  }

  git(...args: string[]): string {
    const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    return execFileSync("git", [...identity, "-c", "commit.gpgsign=false", ...args], {
      cwd: this.root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  }

  /** Compares two files that need not be part of the repository. */
  diffFiles(before: string, after: string): string {
    const args = ["diff", "--no-index", "--unified=0", before, after];
    // Exits with 1 if there is a difference.
    return spawnSync("git", args, { cwd: this.root, encoding: "utf8" }).stdout;
  }

  write(path: string, content: string): void {
    mkdirSync(dirname(join(this.root, path)), { recursive: true });
    writeFileSync(join(this.root, path), content);
  }

  commit(message: string, files: Record<string, string> = {}): string {
    for (const [path, content] of Object.entries(files)) this.write(path, content);
    this.git("add", "-A");
    this.git("commit", "-q", "--allow-empty", "-m", message);
    return this.git("rev-parse", "HEAD");
  }

  dispose(): void {
    rmSync(this.directory, { recursive: true, force: true });
  }
}
