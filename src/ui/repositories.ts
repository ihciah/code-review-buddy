import * as vscode from "vscode";
import { GitRepo } from "../adapters/git";
import { t } from "../core/l10n";

/** The parts of the built-in Git extension's API that are used here. */
interface GitApi {
  git: { path: string };
  repositories: { rootUri: vscode.Uri }[];
  onDidOpenRepository: vscode.Event<unknown>;
  onDidCloseRepository: vscode.Event<unknown>;
}

/** Tracks which of the open repositories the views show. */
export class Repositories {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private selected: GitRepo | undefined;

  private constructor(
    private readonly api: GitApi,
    subscriptions: vscode.Disposable[],
  ) {
    const update = () => this.update();
    subscriptions.push(api.onDidOpenRepository(update), api.onDidCloseRepository(update));
    this.update();
  }

  static async create(subscriptions: vscode.Disposable[]): Promise<Repositories> {
    const git = vscode.extensions.getExtension("vscode.git");
    if (!git) throw new Error(t("The built-in Git extension is disabled."));
    return new Repositories((await git.activate()).getAPI(1), subscriptions);
  }

  get current(): GitRepo | undefined {
    return this.selected;
  }

  at(root: string): GitRepo {
    return new GitRepo(root, this.api.git.path);
  }

  async pick(): Promise<void> {
    const root = await vscode.window.showQuickPick(this.roots(), {
      placeHolder: t("Repository to review"),
    });
    if (root) this.select(root);
  }

  private update(): void {
    const roots = this.roots();
    if (this.selected && roots.includes(this.selected.root)) return;
    this.select(roots[0]);
  }

  private select(root: string | undefined): void {
    if (root === this.selected?.root) return;
    this.selected = root ? this.at(root) : undefined;
    this.changed.fire();
  }

  private roots(): string[] {
    return this.api.repositories.map((repository) => repository.rootUri.fsPath);
  }
}
