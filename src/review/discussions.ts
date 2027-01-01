import { randomUUID } from "node:crypto";
import { type Discussion, type Exchange, type Passage, relocate } from "../core/discussions";
import type { Revisions } from "../core/model";
import type { Question } from "./agentSession";

interface Host {
  /** Runs work of the agent after all earlier work is done. */
  enqueue(work: () => Promise<void>): Promise<void>;
  /** Reads the file of a passage. */
  read(passage: Passage, revisions: Revisions): Promise<string>;
  /** Answers the last question. Returns undefined if the agent was stopped. */
  answer(
    discussion: Discussion,
    options: Pick<Question, "signal" | "onPartial">,
  ): Promise<string | undefined>;
  save(): Promise<void>;
  onChange(): void;
}

/** Whether the last question still waits for the agent, or is being answered. */
export type State = "waiting" | "answering" | "done";

interface Turn {
  abort: AbortController;
  state: State;
}

/** What the reviewer asked about selected code. */
export class Discussions {
  /** Those whose code still exists. */
  visible: readonly Discussion[] = [];
  /** Those that are not done. */
  private readonly pending = new Map<Discussion, Turn>();

  constructor(
    private readonly all: Discussion[],
    private readonly host: Host,
  ) {}

  /** Follows the code to where it is in the given revisions. */
  async locate(revisions: Revisions): Promise<void> {
    const lost = new Set<Discussion>();
    await Promise.all(
      this.all.map(async (discussion) => {
        const content = await this.host.read(discussion.passage, revisions).catch(() => undefined);
        const place = content === undefined ? undefined : relocate(discussion.passage, content);
        if (place) discussion.passage = place;
        else lost.add(discussion);
      }),
    );
    this.visible = this.all.filter((discussion) => !lost.has(discussion));
  }

  async start(passage: Passage, question: string): Promise<void> {
    const discussion: Discussion = { id: randomUUID(), passage, exchanges: [] };
    this.all.push(discussion);
    this.visible = [...this.visible, discussion];
    await this.ask(discussion, question);
  }

  /** Answers after all earlier work of the agent is done. */
  async ask(discussion: Discussion, question: string): Promise<void> {
    const exchange: Exchange = { question };
    const turn: Turn = { abort: new AbortController(), state: "waiting" };
    discussion.exchanges.push(exchange);
    this.pending.set(discussion, turn);
    this.host.onChange();
    try {
      const answered = this.host.enqueue(async () => {
        if (turn.abort.signal.aborted) return;
        turn.state = "answering";
        await this.answer(discussion, exchange, turn.abort.signal);
      });
      await Promise.all([this.host.save(), answered]);
    } finally {
      this.finish(discussion, turn);
    }
  }

  stateOf(discussion: Discussion): State {
    return this.pending.get(discussion)?.state ?? "done";
  }

  stop(discussion: Discussion): void {
    const turn = this.pending.get(discussion);
    turn?.abort.abort();
    // Otherwise there is an answer to be saved first.
    if (turn?.state === "waiting") this.finish(discussion, turn);
  }

  async remove(discussion: Discussion): Promise<void> {
    this.all.splice(this.all.indexOf(discussion), 1);
    this.visible = this.visible.filter((other) => other !== discussion);
    await this.host.save();
  }

  /** Unless the reviewer stopped this turn and asked something else meanwhile. */
  private finish(discussion: Discussion, turn: Turn): void {
    if (this.pending.get(discussion) !== turn) return;
    this.pending.delete(discussion);
    this.host.onChange();
  }

  private async answer(
    discussion: Discussion,
    exchange: Exchange,
    signal: AbortSignal,
  ): Promise<void> {
    const update = (answer: string | undefined) => {
      if (answer) exchange.answer = answer;
    };
    try {
      const onPartial: Question["onPartial"] = ({ answer }) => {
        update(answer);
        this.host.onChange();
      };
      update(await this.host.answer(discussion, { signal, onPartial }));
    } finally {
      await this.host.save(); // Also keeps the beginning of an interrupted answer.
    }
  }
}
