import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHub } from "../src/adapters/github";
import type { Passage } from "../src/core/discussions";
import type { ReviewTarget } from "../src/core/model";
import { CodeQuestion } from "../src/review/question";
import { Review, type ReviewContext } from "../src/review/review";
import type { ReviewSettings } from "../src/review/subject";
import { TempRepo } from "./support/tempRepo";

const lines = (...changes: [number, string][]) => {
  const content = Array.from({ length: 40 }, (_, i) => `line ${i}`);
  for (const [index, text] of changes) content[index] = text;
  return `${content.join("\n")}\n`;
};

let temp: TempRepo;
let settings: ReviewSettings;
let context: ReviewContext;
let onChange: () => void;

beforeEach(() => {
  temp = new TempRepo();
  vi.stubEnv("FAKE_CLAUDE_DIR", temp.directory);
  settings = {
    ...{ scope: "all", language: "en" },
    ...{ explainInstructions: "Be kind.", guideInstructions: "Be visual." },
    questionInstructions: "Be brief.",
    agent: {
      ...{ kind: "claude", path: resolve("test/support/fakeClaude.mjs") },
      ...{ model: "", effort: "" },
    },
  };
  onChange = () => {};
  context = {
    repo: temp.repo,
    github: new GitHub(temp.repo),
    storage: join(temp.directory, "storage"),
    settings: () => settings,
    readWorkingTree: (path) => readFile(join(temp.root, path), "utf8"),
    onChange: () => onChange(),
  };
});
afterEach(() => {
  vi.unstubAllEnvs();
  temp.dispose();
});

const calls = () =>
  readFileSync(join(temp.directory, "calls.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

function commitTarget(): ReviewTarget {
  temp.commit("base", { "a.txt": lines() });
  return { kind: "commit", sha: temp.commit("change", { "a.txt": lines([5, "x"], [30, "y"]) }) };
}

const passage = (line: number, text: string): Passage => ({
  ...{ version: "head", path: "a.txt", line, endLine: line, text },
});

/** A pull request whose head the test can move. */
function pullRequest(): { target: ReviewTarget; push(content: string): void } {
  const base = temp.commit("base", { "a.txt": lines() });
  let head = base;
  context.github.resolve = async () => ({ title: "PR", base, head });
  return {
    target: { kind: "pullRequest", number: 7 },
    push: (content) => {
      head = temp.commit("push", { "a.txt": content });
    },
  };
}

/** Resolves as soon as a condition holds after a change. */
function until(condition: () => boolean): Promise<void> {
  return new Promise((done) => {
    onChange = () => condition() && done();
  });
}

describe("language", () => {
  it.each([
    ["zh-cn", "in Chinese (China) (zh-cn), even"],
    ["简体中文", "in 简体中文, even"],
  ])("asks for explanations, guides and answers in %s", async (language, expected) => {
    settings = { ...settings, language };
    const review = await Review.open(commitTarget(), context);
    await review.explainGap();
    await review.createGuide(false);
    await review.discussions.start(passage(5, "x"), "Why?");
    const prompts: string[] = calls().map(({ prompt }) => prompt);
    expect(prompts).toHaveLength(3);
    for (const prompt of prompts) expect(prompt.split("# Language")[1]).toContain(expected);
  });
});

describe("Discussions", () => {
  it("answers questions in the conversation of the review and keeps them", async () => {
    const target = commitTarget();
    const review = await Review.open(target, context);
    await review.explainGap();
    await review.discussions.start({ ...passage(5, "x"), selection: "x" }, "Why?");
    const [discussion] = review.discussions.visible;
    if (!discussion) throw new Error("expected a discussion");
    await review.discussions.ask(discussion, "And then?");
    await review.regenerate();

    const [explained, first, second] = calls();
    expect(first).toMatchObject({ resumed: true, session: explained.session });
    expect(first.hunks).toHaveLength(2);
    expect(first.prompt).toContain("Be brief.");
    expect(first.prompt).toContain("Selected in this line: x");
    expect(first.prompt).not.toContain("Earlier question");
    expect(second.prompt).toMatch(
      /Earlier question: Why\?\nAnswer: First line[\s\S]*Question: And then\?/,
    );

    const reopened = await Review.open(target, context);
    const answer = "First line\nSecond line";
    expect(reopened.discussions.visible).toMatchObject([
      {
        exchanges: [
          { question: "Why?", answer },
          { question: "And then?", answer },
        ],
      },
    ]);
    const [kept] = reopened.discussions.visible;
    if (kept) await reopened.discussions.remove(kept);
    expect((await Review.open(target, context)).discussions.visible).toEqual([]);
  });

  it("follows the code of a pull request and hides what is gone", async () => {
    const { target, push } = pullRequest();
    push(lines([5, "x"], [30, "y"]));
    const review = await Review.open(target, context);
    await review.discussions.start(passage(5, "x"), "One?");
    await review.discussions.start(passage(30, "y"), "Two?");
    await review.discussions.start({ ...passage(5, "line 5"), version: "base" }, "Three?");
    push(`new\n${lines([5, "x"])}`);
    await review.update();
    const places = review.discussions.visible.map(({ passage: { version, line } }) => [
      version,
      line,
    ]);
    expect(places).toEqual([
      ["head", 6],
      ["base", 5],
    ]);
  });

  it("stops one question without touching other work", async () => {
    writeFileSync(join(temp.directory, "hang"), "");
    const review = await Review.open(commitTarget(), context);
    const { discussions } = review;
    const answered = until(() => discussions.visible[0]?.exchanges[0]?.answer === "First line\n");
    const running = discussions.start(passage(5, "x"), "Running?");
    const waiting = discussions.start(passage(5, "x"), "Waiting?");
    const guide = review.createGuide(false);
    await answered;
    const [first, second] = discussions.visible;
    if (!first || !second) throw new Error("expected two discussions");
    expect([first, second].map((one) => discussions.stateOf(one))).toEqual([
      ...["answering", "waiting"],
    ]);

    rmSync(join(temp.directory, "hang"));
    discussions.stop(second);
    expect(discussions.stateOf(second)).toBe("done");
    const again = discussions.ask(second, "Again?");
    discussions.stop(first);
    await Promise.all([running, waiting, guide]);
    expect(discussions.stateOf(second)).not.toBe("done");
    await again;
    expect(first.exchanges).toEqual([{ question: "Running?", answer: "First line\n" }]);
    expect(second.exchanges).toEqual([
      { question: "Waiting?" },
      { question: "Again?", answer: "First line\nSecond line" },
    ]);
    expect(discussions.stateOf(first)).toBe("done");
    expect(calls()).toHaveLength(3);
    expect(review.guide).toBeDefined();
  });

  it("keeps a question that was waiting when the agent was stopped", async () => {
    writeFileSync(join(temp.directory, "hang"), "");
    const target = commitTarget();
    const review = await Review.open(target, context);
    const running = until(() => Object.keys(review.explanations.hunks).length > 0);
    review.explainGap();
    const asked = review.discussions.start(passage(5, "x"), "Lost?");
    await running;
    await review.stop();
    await asked;
    expect((await Review.open(target, context)).discussions.visible).toMatchObject([
      { exchanges: [{ question: "Lost?" }] },
    ]);
  });

  it("asks about code on disk while following a guide", async () => {
    temp.commit("base", { "a.txt": lines() });
    const question = await CodeQuestion.open("How?", context);
    temp.write("a.txt", lines([3, "edited"]));
    await question.discussions.start({ ...passage(3, "edited"), version: "disk" }, "This?");
    expect(calls()[0].prompt).toMatch(
      /How\?[\s\S]*a\.txt, lines 4 to 4 in the reviewer's working tree/,
    );
    expect((await CodeQuestion.open("How?", context)).discussions.visible).toHaveLength(1);
    temp.write("a.txt", lines());
    expect((await CodeQuestion.open("How?", context)).discussions.visible).toEqual([]);
  });
});

describe("Review", () => {
  it("explains a new change once and serves it from the cache afterwards", async () => {
    const target = commitTarget();
    const review = await Review.open(target, context);
    expect(review.isUnexplained).toBe(true);
    await review.explainGap();
    expect(review.explanations.overview).toBe("What it does");
    expect(Object.keys(review.explanations.hunks)).toHaveLength(2);

    const reopened = await Review.open(target, context);
    expect(reopened.isUnexplained).toBe(false);
    await reopened.explainGap();
    expect(calls()).toHaveLength(1);
  });

  it("continues the conversation with only the hunks a push changed", async () => {
    const { target, push } = pullRequest();
    push(lines([5, "x"], [30, "y"]));
    const review = await Review.open(target, context);
    await review.explainGap();
    push(lines([5, "x"], [30, "z"]));
    await review.update();
    expect(review.gap).toMatchObject({ hunks: [{ newRange: { start: 28 } }], overview: true });
    await review.explainGap();

    const [first, second] = calls();
    expect(second).toMatchObject({ resumed: true, session: first.session, cwd: first.cwd });
    expect(first.hunks).toHaveLength(2);
    expect(second.hunks).toHaveLength(1);
  });

  it("still explains a single hunk after the change was reloaded", async () => {
    const review = await Review.open(commitTarget(), context);
    const [hunk] = review.change.files[0]?.hunks ?? [];
    if (!hunk) throw new Error("expected a hunk");
    await review.update();
    await review.explainHunk(hunk);
    expect(calls()[0].hunks).toEqual([hunk.id]);
    expect(review.isUnexplained).toBe(true);
  });

  it("starts over when the conversation expired or its setup changed", async () => {
    const review = await Review.open(commitTarget(), context);
    await review.explainGap();
    const [hunk] = review.change.files[0]?.hunks ?? [];
    if (!hunk) throw new Error("expected a hunk");

    writeFileSync(join(temp.directory, "expired"), "");
    await review.explainHunk(hunk);
    rmSync(join(temp.directory, "expired"));
    settings = { ...settings, agent: { ...settings.agent, model: "other" } };
    await review.explainHunk(hunk);
    await review.explainHunk(hunk);

    expect(calls().map((c) => c.resumed)).toEqual([false, true, false, false, true]);
    expect(new Set(calls().map((c) => c.session)).size).toBe(3);
    expect(calls()[3].args.join(" ")).toContain("--model other");
  });

  it("starts a new conversation to regenerate the explanations, and keeps the guide", async () => {
    const review = await Review.open(commitTarget(), context);
    await review.explainGap();
    await review.createGuide(false);
    await review.regenerate();
    expect(calls().map(({ hunks, resumed }) => [hunks.length, resumed])).toEqual([
      [2, false],
      [2, true],
      [2, false],
    ]);
    expect(review.guide).toBeDefined();
  });

  it("answers questions one after the other and does not repeat finished work", async () => {
    const review = await Review.open(commitTarget(), context);
    await Promise.all([
      ...[review.explainGap(), review.explainGap()],
      ...[review.createGuide(false), review.createGuide(false)],
    ]);
    expect(calls().map(({ hunks, resumed }) => [hunks.length, resumed])).toEqual([
      [2, false],
      [2, true],
    ]);
    expect(review.explanations.overview).toBe("What it does");
    expect(review.guide).toBeDefined();

    await review.createGuide(true);
    expect(calls()).toHaveLength(3);
  });

  it("keeps finished notes when stopped, and deletes the snapshot when released", async () => {
    writeFileSync(join(temp.directory, "hang"), "");
    const target = commitTarget();
    const review = await Review.open(target, context);
    const partial = until(() => Object.keys(review.explanations.hunks).length > 0);
    review.explainGap();
    review.createGuide(false);
    await partial;
    await review.stop();
    expect(review.steps).toEqual([]);
    expect(calls()).toHaveLength(1); // The guide that was waiting is dropped, too.
    review.release();
    await review.stop(); // Does not cancel the release.
    expect(existsSync(calls()[0].cwd)).toBe(false);

    const reopened = await Review.open(target, context);
    expect(Object.keys(reopened.explanations.hunks).length).toBeGreaterThan(0);
    expect(reopened.isUnexplained).toBe(true);

    rmSync(join(temp.directory, "hang"));
    review.release();
    await review.explainGap(); // Waits for the release and creates the snapshot again.
    expect(review.isUnexplained).toBe(false);
  });

  it("writes a guide in the same conversation and notices when it is out of date", async () => {
    const { target, push } = pullRequest();
    push(lines([5, "x"]));
    const review = await Review.open(target, context);
    await review.explainGap();
    await review.createGuide(false);
    expect(review.guide?.tour).toEqual(["c1"]);
    expect(review.isGuideCurrent).toBe(true);
    const [explained, guided] = calls();
    expect(guided).toMatchObject({ resumed: true, session: explained.session });
    expect(guided.prompt).toContain("Be visual.");

    push(lines([5, "y"]));
    await review.update();
    expect(review.isGuideCurrent).toBe(false);
    expect((await Review.open(target, context)).guide).toEqual(review.guide);
  });

  it("answers a question about the current commit from the cache the second time", async () => {
    temp.commit("base", { "a.txt": lines() });
    const question = await CodeQuestion.open("How?", context);
    await question.createGuide(false);
    expect(calls()[0].prompt).toContain("How?");
    expect((await CodeQuestion.open("How?", context)).guide).toEqual(question.guide);
    temp.commit("next", { "a.txt": "new" });
    expect((await CodeQuestion.open("How?", context)).guide).toBeUndefined();
  });

  it("reports a missing CLI", async () => {
    settings = { ...settings, agent: { ...settings.agent, path: "/nonexistent/claude" } };
    const review = await Review.open(commitTarget(), context);
    await expect(review.explainGap()).rejects.toThrow("Is it installed?");
  });
});
