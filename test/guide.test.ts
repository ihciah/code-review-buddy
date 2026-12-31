import { describe, expect, it } from "vitest";
import { type Guide, placeGuide } from "../src/core/guide";

const files: Record<string, string> = {
  "web/form.tsx": "import x\n\nexport function Form() {\n  post(flow)\n  done()\n}\n",
  "api/route.ts": "const a = 1;\r\nreturn redirect(flow);\r\nconst a = 1;\r\n",
};
const read = async (path: string) => {
  const content = files[path];
  if (content === undefined) throw new Error("missing");
  return content;
};

const callout = (id: string, path: string, quote: string, until?: string) => ({
  ...{ id, path, quote, until, role: "core" as const, title: id, body: "" },
});

const guide: Guide = {
  summary: [{ text: "Flow survives", refs: ["form", "twice"] }],
  files: [
    { path: "web/form.tsx", role: "Posts" },
    { path: "web/gone.ts", role: "?" },
  ],
  externals: [{ id: "auth", name: "Auth", role: "Sends mail" }],
  callouts: [
    callout("form", "web/form.tsx", "export function Form() {\n  post(flow)\n"),
    callout("block", "web/form.tsx", "export function Form() {", "}"),
    callout("odd", "web/form.tsx", "post(flow)", "import x"),
    callout("route", "api/route.ts", "redirect(flow)"),
    callout("twice", "api/route.ts", "const a = 1;"),
    callout("missing", "api/route.ts", "nope"),
    callout("empty", "api/route.ts", ""),
    callout("gone", "web/gone.ts", "x"),
  ],
  links: [
    { from: "form", to: "route", at: "post(flow)", kind: "http", label: "POST" },
    { from: "route", to: "auth", at: "nope", kind: "call", label: "verify" },
    { from: "auth", to: "form", kind: "data", label: "mail" },
    { from: "form", to: "twice", kind: "call", label: "broken" },
  ],
  tour: ["form", "missing", "route"],
};

describe("placeGuide", () => {
  it("derives lines from quotes and drops whatever does not resolve exactly", async () => {
    const placed = await placeGuide(guide, read);
    expect(placed.callouts.map(({ id, line, endLine }) => [id, line, endLine])).toEqual([
      ["form", 2, 3],
      ["block", 2, 5],
      ["odd", 3, 3],
      ["route", 1, 1],
    ]);
    expect(placed.dropped).toBe(4);
    expect(placed.tour).toEqual(["form", "route"]);
    expect(placed.summary[0]?.refs).toEqual(["form"]);
  });

  it("drops callouts whose id is taken", async () => {
    const callouts = [
      callout("a", "api/route.ts", "nope"),
      callout("a", "web/form.tsx", "post(flow)"),
      callout("a", "web/form.tsx", "done()"),
      callout("auth", "web/form.tsx", "import x"),
    ];
    const placed = await placeGuide({ ...guide, callouts }, read);
    expect(placed.callouts.map(({ id, line }) => [id, line])).toEqual([["a", 3]]);
    expect(placed.dropped).toBe(3);
  });

  it("connects lines, and falls back to the start of the callout", async () => {
    const { links } = await placeGuide(guide, read);
    expect(links.map(({ label, source, target }) => [label, source, target])).toEqual([
      ["POST", { node: "web/form.tsx", line: 3 }, { node: "api/route.ts", line: 1 }],
      ["verify", { node: "api/route.ts", line: 1 }, { node: "//auth" }],
      ["mail", { node: "//auth" }, { node: "web/form.tsx", line: 2 }],
    ]);
  });

  it("includes the content of every file, also of those that only have callouts", async () => {
    const placed = await placeGuide(guide, read);
    expect(placed.files).toEqual([
      expect.objectContaining({ path: "web/form.tsx", role: "Posts" }),
      {
        path: "api/route.ts",
        role: "",
        lines: ["const a = 1;", "return redirect(flow);", "const a = 1;"],
      },
    ]);
  });
});
