import type { AgentSettings } from "../adapters/agents/registry";
import type { GitRepo } from "../adapters/git";
import type { Discussion } from "../core/discussions";
import { digest, type Scope } from "../core/explanations";
import type { Guide } from "../core/guide";
import { t } from "../core/l10n";
import type { Change } from "../core/model";
import { AgentSession, type Conversation, type Question } from "./agentSession";
import { Discussions } from "./discussions";
import { type AgentAnswer, guidePrompt, questionPrompt, renderHunks } from "./prompt";
import type { Store } from "./store";

export interface ReviewSettings {
  scope: Scope;
  language: string;
  explainInstructions: string;
  guideInstructions: string;
  questionInstructions: string;
  agent: AgentSettings;
}

export interface SubjectContext {
  repo: GitRepo;
  /** Directory that holds the data of all subjects. */
  storage: string;
  settings(): ReviewSettings;
  /** Reads a file of the repository as it is in the working tree, with unsaved edits. */
  readWorkingTree(path: string): Promise<string>;
  onChange(): void;
}

export interface SubjectRecord {
  conversation?: Conversation;
  guide?: Guide;
  /** Digest of the change the guide was written for. */
  guideOf?: string;
  discussions?: Discussion[];
}

/**
 * Something the agent can write a guide and answer questions about, all in one conversation. There
 * must only be one object for each subject.
 */
export abstract class Subject<R extends SubjectRecord = SubjectRecord> {
  readonly discussions: Discussions;
  protected readonly session: AgentSession;

  protected constructor(
    protected readonly context: SubjectContext,
    private readonly store: Store<R>,
    protected record: R,
  ) {
    const { repo, settings, readWorkingTree, onChange } = context;
    this.session = new AgentSession(
      repo,
      store.snapshot,
      () => settings().agent,
      onChange,
      record.conversation,
    );
    record.discussions ??= [];
    this.discussions = new Discussions(record.discussions, {
      ...{ session: this.session, onChange },
      read: async ({ version, path }, revisions) =>
        version === "disk" ? readWorkingTree(path) : `${await repo.read(revisions[version], path)}`,
      answer: (discussion, options) => {
        const { language, questionInstructions: instructions } = settings();
        const prompt = questionPrompt(this.describe(), discussion, { instructions, language });
        return this.consult("answer", prompt, options);
      },
      save: () => this.save(),
    });
  }

  /** What the subject is about. Without a change, both revisions are the same. */
  abstract readonly change: Change;

  /** Tells the agent what the subject is. */
  protected abstract describe(): string;

  get repo(): GitRepo {
    return this.context.repo;
  }

  get guide(): Guide | undefined {
    return this.record.guide;
  }

  /** Whether the guide was written for the current content. */
  get isGuideCurrent(): boolean {
    return this.record.guideOf === digest(this.change.files);
  }

  /** What the agent did so far in its current turn. Empty if it is not running. */
  get steps(): readonly string[] {
    return this.session.steps;
  }

  /** Writes the guide unless it is current, or in any case if asked to do it `again`. */
  createGuide(again: boolean): Promise<void> {
    return this.session.enqueue(async () => {
      if (again || !this.isGuideCurrent) await this.writeGuide();
    });
  }

  stop(): Promise<void> {
    return this.session.stop();
  }

  /** Stops the agent and deletes temporary files until the subject is used again. */
  release(): Promise<void> {
    return this.session.release();
  }

  protected async save(): Promise<void> {
    this.record.conversation = this.session.conversation;
    await this.store.save(this.record);
    this.context.onChange();
  }

  private async writeGuide(): Promise<void> {
    const { language, guideInstructions: instructions } = this.context.settings();
    const { files } = this.change;
    const prompt = guidePrompt(this.describe(), { instructions, language });
    const guide = await this.consult("guide", prompt);
    if (!guide) return;
    this.record.guide = guide;
    this.record.guideOf = digest(files);
    await this.save();
  }

  /** Asks for one field of the answer, with the whole change at hand. */
  private async consult<K extends keyof AgentAnswer>(
    field: K,
    prompt: string,
    options: Pick<Question, "signal" | "onPartial"> = {},
  ): Promise<AgentAnswer[K] | undefined> {
    const { files, head } = this.change;
    const hunks = renderHunks(files, { hunks: files.flatMap((file) => file.hunks) });
    const answer = await this.session.ask({ revision: head, hunks, prompt, ...options });
    if (answer && !answer[field]) throw new Error(t("The agent did not return the {0}.", field));
    return answer?.[field];
  }
}
