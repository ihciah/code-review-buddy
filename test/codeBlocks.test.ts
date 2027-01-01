import { describe, expect, it } from "vitest";
import { findBlocks } from "../src/core/codeBlocks";

const { default: defaults } =
  require("../package.json").contributes.configuration.properties["reviewBuddy.tests.inline"];

/** The numbers of the lines that the default pattern for a language finds. */
function find(glob: string, ...lines: string[]): number[] {
  const blocks = findBlocks(lines.join("\n"), new RegExp(defaults[glob], "gm"));
  return blocks.flatMap(({ line, endLine }) =>
    Array.from({ length: endLine - line + 1 }, (_, i) => line + i + 1),
  );
}

const rust = (...lines: string[]) => find("**/*.rs", ...lines);

describe("findBlocks in Rust", () => {
  it("finds a module to its end, with the blank lines around", () => {
    expect(
      rust("fn a() {}", "", "#[cfg(test)]", "mod tests {", "  #[test]", "  fn b() {}", "}"),
    ).toEqual([2, 3, 4, 5, 6, 7]);
    expect(rust("#[cfg(test)]", "mod tests;", "mod a;")).toEqual([1, 2]);
  });

  it("finds a function together with what is attached to it", () => {
    const attached = ["fn a() {}", "/// Checks.", "#[ignore]", "#[tokio::test]", "async fn b() {"];
    expect(rust(...attached, "  let c = [1; 2];", "}", "fn d() {}")).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it.each([
    'let json = r#"',
    'let quote = "}\\"}";',
    "let brace = '}'; let quote = '\"'; let other = '\\'';",
    "fn f<'a>(x: &'a str) -> &'a str { x }",
    "// }",
    "/* } */",
  ])("is not confused by %s", (line) => {
    const rest = line.endsWith('"') && line.includes("r#") ? ['}"', '"#;'] : [];
    const lines = ["#[test]", "fn a() {", line, ...rest, "}"];
    expect(rust(...lines, "fn b() {}")).toEqual(lines.map((_, i) => i + 1));
  });

  it.each([
    "/// #[test]",
    '#[cfg(feature = "test")]',
    "#[cfg_attr(test, derive(Debug))]",
    "#[cfg(not(test))]",
    "#[cfg(all(not(test), unix))]",
    '#[cfg(any(test, feature = "mocks"))]',
    "#[cfg(test_utils)]",
  ])("leaves out what follows %s", (line) => expect(rust(line, "fn a() {}")).toEqual([]));

  it.each(["#[cfg(all(test, unix))]", "#[cfg(all(unix, test))]", "#[rstest]", "#[test_case(1)]"])(
    "finds what follows %s",
    (line) => expect(rust(line, "fn a() {}", "fn b() {}")).toEqual([1, 2]),
  );

  it("only takes one field, variant or argument", () => {
    expect(rust("struct A {", "  #[cfg(test)]", "  b: u8,", "  c: D,", "}")).toEqual([2, 3]);
    expect(rust("enum A {", "  B { c: u8 },", "  #[cfg(test)]", "  D", "}")).toEqual([3, 4]);
  });

  it("follows the bounds of a function to its body", () => {
    const bounded = ["#[cfg(test)]", "fn a<T>()", "where", "  T: B,", "{", "}"];
    expect(rust(...bounded, "fn c() {}")).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("leaves out what has no end", () => {
    expect(rust("#[test]", "fn a() {", "  if b {", "}")).toEqual([]);
  });
});

it("finds tests in Zig", () => {
  const code = ["const a = 1;", 'test "adds {" {', "  const b =", "    \\\\ {", "  ;", "}"];
  expect(find("**/*.zig", ...code, "fn testing() void {}")).toEqual([2, 3, 4, 5, 6]);
});

it("finds tests in C++", () => {
  const code = ["int a() { return 1; }", 'TEST_CASE("a") {', "  CHECK(a() == 1);", "}"];
  expect(find("**/*.{cc,cpp,cxx,h,hh,hpp}", ...code, "TESTED(b);")).toEqual([2, 3, 4]);
});
