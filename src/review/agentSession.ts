import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type AgentSettings, runClaude, SessionNotFoundError } from "../adapters/claude";
import type { GitRepo } from "../adapters/git";
import { type AgentAnswer, ANSWER_SCHEMA, HUNKS_FILE, SYSTEM_PROMPT } from "./prompt";

/** A conversation to continue. Its setup cannot change, so another setup needs a new one. */
export interface Conversation {
  id: string;
  setup: string;
}

export interface Question {
  prompt: string;
  /** Revision whose source tree the agent reads. */
  revision: string;
  /** Content of the hunks file. */
  hunks: string;
  /** Stops only this question. */
  signal?: AbortSignal;
  onPartial?(answer: AgentAnswer): void;
}

/** One conversation with the agent, about one subject and in one working directory. */
export class AgentSession {
  /** What the agent did so far in the current turn. Empty if it is not running. */
  steps: readonly string[] = [];
  /** Settles when all work so far is done. */
  private settled: Promise<void> = Promise.resolve();
  /** Aborted to stop the current work and to drop the work that waits. */
  private abort = new AbortController();
  /** Revision of the source snapshot on disk. */
  private snapshot: string | undefined;

  constructor(
    private readonly repo: GitRepo,
    /** A stable path lets the agent continue its conversation. */
    private readonly directory: string,
    private readonly settings: () => AgentSettings,
    private readonly onChange: () => void,
    public conversation: Conversation | undefined,
  ) {}

  /** Runs work that asks the agent and saves the answer, after all earlier work is done. */
  enqueue(work: () => Promise<void>): Promise<void> {
    const { signal } = this.abort;
    return this.append(async () => {
      if (!signal.aborted) await work();
    });
  }

  /** Returns undefined if the agent was stopped. Only to be called by enqueued work. */
  async ask(question: Question): Promise<AgentAnswer | undefined> {
    const signal = AbortSignal.any([
      this.abort.signal,
      ...(question.signal ? [question.signal] : []),
    ]);
    if (signal.aborted) return undefined;
    this.report(["Preparing the source snapshot"]);
    try {
      return await this.answer(question, signal);
    } catch (error) {
      if (signal.aborted) return undefined;
      throw error;
    } finally {
      this.report([]);
    }
  }

  async stop(): Promise<void> {
    this.abort.abort();
    this.abort = new AbortController();
    await this.settled;
  }

  /** Stops and deletes the source snapshot. Later work waits for this and starts over. */
  release(): Promise<void> {
    this.stop();
    return this.append(async () => {
      this.snapshot = undefined;
      await rm(this.directory, { recursive: true, force: true });
    });
  }

  private append(work: () => Promise<void>): Promise<void> {
    const done = this.settled.then(work);
    this.settled = done.catch(() => {}); // Reported to whoever asked for the work.
    return done;
  }

  private report(steps: string[]): void {
    this.steps = steps;
    this.onChange();
  }

  private async answer(question: Question, signal: AbortSignal): Promise<AgentAnswer> {
    await this.prepareSnapshot(question.revision);
    await writeFile(join(this.directory, HUNKS_FILE), question.hunks);
    signal.throwIfAborted();

    const agent = this.settings();
    const setup = fingerprint(SYSTEM_PROMPT, ANSWER_SCHEMA, agent.model, agent.effort);
    if (this.conversation?.setup === setup) {
      try {
        return await this.runTurn(question, signal, agent, true);
      } catch (error) {
        // The CLI deletes old conversations.
        if (!(error instanceof SessionNotFoundError)) throw error;
      }
    }
    this.conversation = { id: randomUUID(), setup };
    return this.runTurn(question, signal, agent, false);
  }

  private async prepareSnapshot(revision: string): Promise<void> {
    if (this.snapshot === revision) return;
    this.snapshot = undefined;
    // Starting from scratch also removes files the agent may have left behind.
    await rm(this.directory, { recursive: true, force: true });
    await mkdir(this.directory, { recursive: true });
    await this.repo.exportTree(revision, this.directory);
    this.snapshot = revision;
  }

  private async runTurn(
    { prompt, onPartial }: Question,
    signal: AbortSignal,
    agent: AgentSettings,
    resume: boolean,
  ): Promise<AgentAnswer> {
    const answer = await runClaude(agent, {
      cwd: this.directory,
      prompt,
      systemPrompt: SYSTEM_PROMPT,
      schema: ANSWER_SCHEMA,
      session: { id: this.conversation?.id ?? "", resume },
      signal,
      onPartial: (partial) => onPartial?.(partial as AgentAnswer),
      onActivity: (step) => this.report([...this.steps, step]),
    });
    return answer as AgentAnswer;
  }
}

export function fingerprint(...parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);
}
