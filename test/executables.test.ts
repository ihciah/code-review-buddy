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
import { executableFromWindowsShim } from "../src/adapters/agents/executables";
import { detectAgent } from "../src/adapters/agents/registry";

let directory: string;

beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "review-buddy-")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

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

    expect(executableFromWindowsShim(content, directory)).toBe(
      "C:\\Users\\Test User\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe",
    );
  });

  it("accepts the %~dp0 form and an absolute target", () => {
    expect(
      executableFromWindowsShim('"%~dp0\\node_modules\\tool\\bin\\tool.exe" %*', "C:\\Tools\\npm"),
    ).toBe("C:\\Tools\\npm\\node_modules\\tool\\bin\\tool.exe");
    expect(
      executableFromWindowsShim('"C:\\Program Files\\Tool\\tool.exe" %*', "C:\\Tools\\npm"),
    ).toBe("C:\\Program Files\\Tool\\tool.exe");
  });

  it("leaves a shim that starts Node with a script alone", () => {
    const content = [
      "@ECHO off",
      'IF EXIST "%~dp0\\node.exe" (',
      '  "%~dp0\\node.exe" "%~dp0\\node_modules\\tool\\cli.js" %*',
      ") ELSE (",
      '  node  "%~dp0\\node_modules\\tool\\cli.js" %*',
      ")",
    ].join("\r\n");

    expect(executableFromWindowsShim(content, "C:\\Tools\\npm")).toBeUndefined();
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

  it.runIf(process.platform === "win32")("leaves a Node-based npm shim alone", async () => {
    const bin = join(directory, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "claude.cmd"),
      [
        "@ECHO off",
        'IF EXIST "%~dp0\\node.exe" (',
        '  "%~dp0\\node.exe" "%~dp0\\node_modules\\tool\\cli.js" %*',
        ") ELSE (",
        '  node  "%~dp0\\node_modules\\tool\\cli.js" %*',
        ")",
      ].join("\r\n"),
    );

    vi.stubEnv("PATH", bin);
    vi.stubEnv("HOME", directory);
    vi.stubEnv("USERPROFILE", directory);

    await expect(detectAgent("claude", "")).resolves.toEqual({ others: [] });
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
