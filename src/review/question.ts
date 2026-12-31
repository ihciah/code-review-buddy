import type { Change } from "../core/model";
import { fingerprint } from "./agentSession";
import { describeQuestion } from "./prompt";
import { Store } from "./store";
import { Subject, type SubjectContext, type SubjectRecord } from "./subject";

/** A question about how the code works, answered with a guide. */
export class CodeQuestion extends Subject {
  readonly change: Change;

  private constructor(
    readonly id: string,
    private readonly question: string,
    revision: string,
    context: SubjectContext,
    store: Store<SubjectRecord>,
    record: SubjectRecord,
  ) {
    super(context, store, record);
    this.change = { title: question, base: revision, head: revision, files: [] };
  }

  /** Asks about the current commit. */
  static async open(question: string, context: SubjectContext): Promise<CodeQuestion> {
    const { repo, storage } = context;
    const { sha } = await repo.commit("HEAD");
    const id = `question-${fingerprint(repo.root, question, sha)}`;
    const store = new Store<SubjectRecord>(storage, repo.root, id);
    const record = (await store.load()) ?? {};
    const opened = new CodeQuestion(id, question, sha, context, store, record);
    await opened.discussions.locate(opened.change);
    return opened;
  }

  /** Another revision is another question, so a guide never gets out of date. */
  override get isGuideCurrent(): boolean {
    return this.guide !== undefined;
  }

  protected describe(): string {
    return describeQuestion(this.question, this.change.head, this.repo.root);
  }
}
