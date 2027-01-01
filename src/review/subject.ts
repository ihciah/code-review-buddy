import type { AgentSettings } from "../adapters/agents/registry";
import type { GitRepo } from "../adapters/git";
import type { Discussion } from "../core/discussions";
import { digest, type Scope } from "../core/explanations";
import type { Guide } from "../core/guide";
import type { Change } from "../core/model";
import { AgentSession, type Conversation, type Question } from "./agentSession";
import type { AgentSlots } from "./agentSlots";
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
  /** Shared by all subjects. */
  slots: AgentSlots;
  settings(): ReviewSettings;
  /** Reads a file of the repository as it is in the working tree, with unsaved edits. */
  readWorkingTree(path: string): Promise<string>;
  onChange(): void;
}

export type ContextFactory = (repo: GitRepo, onChange: () => void) => SubjectContext;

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
    const { repo, slots, settings, readWorkingTree, onChange } = context;
    this.session = new AgentSession(
      repo,
      store.snapshot,
      slots,
      () => settings().agent,
      onChange,
      record.conversation,
    );
    record.discussions ??= [];
    this.discussions = new Discussions(record.discussions, {
      onChange,
      enqueue: (work) => this.enqueue(work),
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

  /** Whether the agent is working on this or has work that waits. */
  get isBusy(): boolean {
    return this.session.isBusy;
  }

  /** Writes the guide unless it is current, or in any case if asked to do it `again`. */
  createGuide(again: boolean): Promise<void> {
    return this.enqueue(async () => {
      if (again || !this.isGuideCurrent) await this.writeGuide();
    });
  }

  stop(): Promise<void> {
    return this.session.stop();
  }

  /** Lets the agent finish, then deletes temporary files until the subject is used again. */
  release(): Promise<void> {
    return this.session.release();
  }

  /** Stops the agent for good and deletes temporary files. */
  close(): Promise<void> {
    return this.session.close();
  }

  /** A failure tells what it is about, because the user may look at something else by then. */
  protected async enqueue(work: () => Promise<void>): Promise<void> {
    try {
      await this.session.enqueue(work);
    } catch (cause) {
      throw new Error(`${this.change.title}: ${(cause as Error).message}`, { cause });
    }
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
    if (answer && !answer[field]) throw new Error(`The agent did not return the ${field}.`);
    return answer?.[field];
  }
}
