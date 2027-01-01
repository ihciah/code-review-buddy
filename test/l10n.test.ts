import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setTranslations, t } from "../src/core/l10n";

const readJson = (path: string): Record<string, string> => JSON.parse(readFileSync(path, "utf8"));
const placeholders = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort();

/** The texts that the code passes to `t`, also as `condition ? "one" : "other"`. */
function textsInCode(): Set<string> {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" });
  const literal = /"(?:[^"\\]|\\.)*"|'[^']*'/.source;
  const call = new RegExp(
    `\\bt\\(\\s*(?:[^"'\`()]*\\?\\s*)?(${literal})(?:\\s*:\\s*(${literal}))?`,
    "g",
  );
  const sources = files
    .filter((file) => file.endsWith(".ts"))
    .map((file) => readFileSync(join("src", file), "utf8"));
  const literals = sources.flatMap((source) =>
    [...source.matchAll(call)].flatMap(([, one, other]) => [one, other]),
  );
  return new Set(literals.flatMap((text) => (text ? [text.slice(1, -1)] : [])));
}

afterEach(() => setTranslations(undefined));

describe("t", () => {
  it("translates and fills in values, and falls back to English", () => {
    expect(t("{0} of {1}", 1, "$&")).toBe("1 of $&");
    setTranslations({ "{0} of {1}": "{1} 中的 {0}" });
    expect(t("{0} of {1}", 1, 2)).toBe("2 中的 1");
    expect(t("Other {0}")).toBe("Other {0}");
  });
});

describe("translations", () => {
  const bundles = readdirSync("l10n").map((file) => join("l10n", file));
  const manifests = readdirSync(".").filter((file) => /^package\.nls\..+\.json$/.test(file));

  it.each(bundles)("%s covers the texts in the code", (path) => {
    const bundle = readJson(path);
    expect(Object.keys(bundle).sort()).toEqual([...textsInCode()].sort());
    for (const [text, translated] of Object.entries(bundle)) {
      expect(placeholders(translated), text).toEqual(placeholders(text));
    }
  });

  it.each(["package.nls.json", ...manifests])("%s covers the texts in package.json", (path) => {
    const used = [...readFileSync("package.json", "utf8").matchAll(/"%([^%"]+)%"/g)];
    expect(Object.keys(readJson(path)).sort()).toEqual(used.map(([, key]) => key).sort());
  });

  it("is packaged", () => {
    const included = readFileSync(".vscodeignore", "utf8").split("\n");
    expect(included).toEqual(expect.arrayContaining(["!l10n/**", "!package.nls*.json"]));
  });
});
