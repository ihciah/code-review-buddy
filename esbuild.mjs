import { context } from "esbuild";

const production = process.argv.includes("--production");
const shared = { bundle: true, minify: production, sourcemap: !production, logLevel: "info" };

const contexts = await Promise.all([
  context({
    ...shared,
    entryPoints: ["src/ui/extension.ts"],
    outfile: "dist/extension.js",
    platform: "node",
    format: "cjs",
    external: ["vscode"],
  }),
  context({
    ...shared,
    entryPoints: ["graph", "pullRequests", "guide", "agents"].flatMap((page) => [
      { in: `src/webview/${page}/main.ts`, out: page },
      { in: `src/webview/${page}/${page}.css`, out: page },
    ]),
    outdir: "dist/webview",
    platform: "browser",
    format: "iife",
  }),
]);

if (process.argv.includes("--watch")) {
  await Promise.all(contexts.map((c) => c.watch()));
} else {
  await Promise.all(contexts.map((c) => c.rebuild()));
  await Promise.all(contexts.map((c) => c.dispose()));
}
