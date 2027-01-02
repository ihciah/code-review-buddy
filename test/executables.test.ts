import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { windowsShimTarget } from "../src/adapters/agents/executables";
import { detectAgent } from "../src/adapters/agents/registry";

let directory: string;

beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "review-buddy-")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

const npmShim = (script: string) =>
  [
    "@ECHO off",
    "GOTO start",
    ":find_dp0",
    "SET dp0=%~dp0",
    "EXIT /b",
    ":start",
    "SETLOCAL",
    "CALL :find_dp0",
    "",
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ") ELSE (",
    '  SET "_prog=node"',
    "  SET PATHEXT=%PATHEXT:;.JS;=;%",
    ")",
    "",
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & set PATHEXT=%PATHEXT:;.JS;=;% & "%_prog%"  "${script}" %*`,
  ].join("\r\n");

describe("Windows npm shims", () => {
  it("finds the executable a native npm package starts", () => {
    const directory = "C:\\Users\\Test User\\AppData\\Roaming\\npm";
    const content = [
      "@ECHO off",
      "GOTO start",
      ":find_dp0",
      "SET dp0=%~dp0",
      "EXIT /b",
      ":start",
      "SETLOCAL",
      "CALL :find_dp0",
      '"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*',
    ].join("\r\n");

    expect(windowsShimTarget(content, directory)).toEqual({
      kind: "executable",
      path: "C:\\Users\\Test User\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe",
    });
  });

  it("accepts the %~dp0 form and an absolute target", () => {
    expect(
      windowsShimTarget('"%~dp0\\node_modules\\tool\\bin\\tool.exe" %*', "C:\\Tools\\npm"),
    ).toEqual({ kind: "executable", path: "C:\\Tools\\npm\\node_modules\\tool\\bin\\tool.exe" });
    expect(windowsShimTarget('"C:\\Program Files\\Tool\\tool.exe" %*', "C:\\Tools\\npm")).toEqual({
      kind: "executable",
      path: "C:\\Program Files\\Tool\\tool.exe",
    });
  });

  it("runs a script with Node, next to the shim or from the PATH", () => {
    const content = [
      "@ECHO off",
      'IF EXIST "%~dp0\\node.exe" (',
      '  "%~dp0\\node.exe" "%~dp0\\node_modules\\tool\\cli.js" %*',
      ") ELSE (",
      '  node  "%~dp0\\node_modules\\tool\\cli.js" %*',
      ")",
    ].join("\r\n");

    expect(windowsShimTarget(content, "C:\\Tools\\npm")).toEqual({
      kind: "node",
      node: ["C:\\Tools\\npm\\node.exe", "node"],
      script: "C:\\Tools\\npm\\node_modules\\tool\\cli.js",
    });
  });

  it("follows the Node of the command an npm shim sets", () => {
    const content = npmShim("%dp0%\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js");

    expect(windowsShimTarget(content, "C:\\Users\\Test User\\AppData\\Roaming\\npm")).toEqual({
      kind: "node",
      node: ["C:\\Users\\Test User\\AppData\\Roaming\\npm\\node.exe", "node"],
      script:
        "C:\\Users\\Test User\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js",
    });
  });

  it("uses Node from the PATH when the shim names it without a path", () => {
    expect(
      windowsShimTarget('node "%~dp0\\node_modules\\tool\\cli.js" %*', "C:\\Tools\\npm"),
    ).toEqual({
      kind: "node",
      node: ["node"],
      script: "C:\\Tools\\npm\\node_modules\\tool\\cli.js",
    });
  });

  it("leaves a shim that runs another program with a script alone", () => {
    expect(windowsShimTarget('tool "%~dp0\\cli.js" %*', "C:\\Tools\\npm")).toBeUndefined();
  });

  it.runIf(process.platform === "win32")(
    "finds the executable an npm-installed agent starts",
    async () => {
      const bin = join(directory, "bin");
      const target = join(bin, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(process.execPath, target);
      writeFileSync(
        join(bin, "claude.cmd"),
        [
          "@ECHO off",
          "SET dp0=%~dp0",
          '"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe" %*',
        ].join("\r\n"),
      );

      vi.stubEnv("PATH", bin);
      vi.stubEnv("HOME", directory);
      vi.stubEnv("USERPROFILE", directory);

      const detection = await detectAgent("claude", "");
      expect(detection).toMatchObject({ path: target, others: [] });

      const chosen = await detectAgent("claude", join(bin, "claude.cmd"));
      expect(chosen).toMatchObject({ path: target });
    },
  );

  it.runIf(process.platform === "win32")("finds a Node script behind an npm shim", async () => {
    const bin = join(directory, "bin");
    const script = join(bin, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
    mkdirSync(dirname(script), { recursive: true });
    writeFileSync(script, 'console.log("1.2.3");\n');
    writeFileSync(
      join(bin, "claude.cmd"),
      [
        "@ECHO off",
        `"${process.execPath}" "%~dp0\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js" %*`,
      ].join("\r\n"),
    );

    vi.stubEnv("PATH", bin);
    vi.stubEnv("HOME", directory);
    vi.stubEnv("USERPROFILE", directory);

    await expect(detectAgent("claude", "")).resolves.toMatchObject({
      path: join(bin, "claude.cmd"),
      others: [],
      version: "1.2.3",
    });
    await expect(detectAgent("claude", join(bin, "claude.cmd"))).resolves.toMatchObject({
      path: join(bin, "claude.cmd"),
      version: "1.2.3",
    });
  });

  it.runIf(process.platform === "win32")("starts the Node next to an npm shim", async () => {
    const bin = join(directory, "bin");
    const script = join(bin, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
    mkdirSync(dirname(script), { recursive: true });
    copyFileSync(process.execPath, join(bin, "node.exe"));
    writeFileSync(script, 'console.log("1.2.3");\n');
    writeFileSync(
      join(bin, "claude.cmd"),
      npmShim("%dp0%\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js"),
    );

    vi.stubEnv("PATH", bin);
    vi.stubEnv("HOME", directory);
    vi.stubEnv("USERPROFILE", directory);

    await expect(detectAgent("claude", "")).resolves.toMatchObject({
      path: join(bin, "claude.cmd"),
      version: "1.2.3",
    });
  });

  it.runIf(process.platform !== "win32")("does not treat .cmd shims as commands", async () => {
    const bin = join(directory, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "claude.cmd"), "#!/bin/sh\necho 1.0.0\n");
    chmodSync(join(bin, "claude.cmd"), 0o755);

    vi.stubEnv("PATH", bin);
    vi.stubEnv("HOME", directory);
    vi.stubEnv("USERPROFILE", directory);

    await expect(detectAgent("claude", "")).resolves.toEqual({ others: [] });
  });
});
