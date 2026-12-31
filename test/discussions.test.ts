import { describe, expect, it } from "vitest";
import { type Passage, relocate } from "../src/core/discussions";

const passage = (line: number, text: string): Passage => ({
  ...{ version: "head", path: "a.txt", line, text },
  endLine: line + text.split("\n").length - 1,
});

describe("relocate", () => {
  it.each([
    ["stays", 1, "b\nc", "a\nb\nc\nd", [1, 2]],
    ["follows code that moved", 0, "b\nc", "x\ny\nb\nc", [2, 3]],
    ["prefers the closest of several places", 5, "b", "b\na\na\na\nb\na\na\nb", [4, 4]],
    ["ignores the kind of line breaks", 0, "b\nc", "a\r\nb\r\nc\r\n", [1, 2]],
  ])("%s", (_, line, text, content, [start, end]: number[]) => {
    expect(relocate(passage(line, text), content)).toMatchObject({ line: start, endLine: end });
  });

  it.each([
    ["changed", "a\nB\nc"],
    ["is cut off", "a\nb"],
  ])("does not find code that %s", (_, content) => {
    expect(relocate(passage(1, "b\nc"), content)).toBeUndefined();
  });
});
