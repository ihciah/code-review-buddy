import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fingerprint } from "./agentSession";

/** Snapshots are temporary. Whatever is left in here at startup comes from a crash. */
export function snapshotsDirectory(storage: string): string {
  return join(storage, "snapshots");
}

/** Where the data about one subject, such as a commit, is kept. */
export class Store<T extends object> {
  readonly snapshot: string;
  private readonly file: string;
  private saved: Promise<void> = Promise.resolve();

  constructor(storage: string, repository: string, subject: string) {
    const name = `${fingerprint(repository)}-${subject}`;
    this.snapshot = join(snapshotsDirectory(storage), name);
    this.file = join(storage, "explanations", `${name}.json`);
  }

  async load(): Promise<T | undefined> {
    try {
      return JSON.parse(await readFile(this.file, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  /** One after the other, because all of them write to the same temporary file. */
  save(record: T): Promise<void> {
    const content = JSON.stringify(record);
    this.saved = this.saved.catch(() => {}).then(() => this.write(content));
    return this.saved;
  }

  private async write(content: string): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(`${this.file}.tmp`, content);
    await rename(`${this.file}.tmp`, this.file);
  }
}
