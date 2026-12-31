import { parse } from "partial-json";

/** Follows an answer while its JSON is being written. */
export class PartialAnswer {
  private json: string | undefined;

  constructor(private readonly onPartial: (answer: unknown) => void) {}

  /** What follows is the answer, or something else. */
  start(isAnswer = true): void {
    this.json = isAnswer ? "" : undefined;
  }

  push(text: string): void {
    if (this.json === undefined) return;
    this.json += text;
    // Parsing everything again is only worth it when an object or a line of text is complete.
    if (!/}|\\n/.test(text)) return;
    const start = this.json.indexOf("{");
    if (start < 0) return;
    let answer: unknown;
    try {
      answer = parse(this.json.slice(start));
    } catch {
      return; // A remark of the agent that is not the answer.
    }
    this.onPartial(answer);
  }
}
