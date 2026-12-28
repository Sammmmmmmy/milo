import { build } from "esbuild";
import { spawn } from "node:child_process";
import { unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Generated-project unit tests.
 *
 * New apps must ship their own tests under `app/tests/*.test.js` (legacy root:
 * `tests/*.test.js`). They use Node's built-in `node:test` + `node:assert`
 * and test pure logic (for example 2048 movement/merge rules or data helpers).
 *
 * check_app / commit_version bundle each test with esbuild and run it in a
 * separate Node process with a minimal environment and a timeout. Failures
 * block version creation. Tests are part of the project source/export so the
 * evaluator can inspect and re-run them.
 */

export const TEST_FILE_PATTERN = /^tests\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.test\.js$/;

const MAX_TEST_FILES = 8;
const TEST_TIMEOUT_MS = 20_000;

export function isProjectTestFile(relPath: string): boolean {
  return TEST_FILE_PATTERN.test(relPath);
}

function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/g, "");
}

function safeTail(value: string, lines = 14): string {
  const cleaned = stripAnsi(value).trim();
  if (!cleaned) return "(no output)";
  return cleaned.split("\n").slice(-lines).join("\n");
}

/** Static guardrail: generated tests may only import test/assert builtins and project modules. */
function checkTestImports(file: string, content: string): string[] {
  const errors: string[] = [];
  const imports = new Set<string>();
  const patterns = [
    /\bimport\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/g,
    /\bexport\s+(?:type\s+)?[^'"]*?\s+from\s+["']([^"']+)["']/g,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) imports.add(match[1]);
  }
  for (const specifier of imports) {
    const allowed =
      specifier === "node:test" ||
      specifier === "node:assert" ||
      specifier === "node:assert/strict" ||
      specifier.startsWith("./") ||
      specifier.startsWith("../");
    if (!allowed) {
      errors.push(
        `Unit test ${file}: import "${specifier}" is not allowed. Use only node:test, node:assert and relative project modules.`,
      );
    }
  }
  const banned: Array<[RegExp, string]> = [
    [/\bimport\s*\(/, "dynamic import()"],
    [/\brequire\s*\(/, "require()"],
    [/\bprocess\s*\./, "process.*"],
    [/\bfetch\s*\(/, "fetch()"],
    [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
    [/\bWebSocket\b/, "WebSocket"],
    [/\beval\s*\(/, "eval()"],
    [/\bnew\s+Function\b/, "new Function"],
  ];
  for (const [pattern, label] of banned) {
    if (pattern.test(content)) {
      errors.push(`Unit test ${file}: ${label} is not allowed in generated tests.`);
    }
  }
  return errors;
}

async function runOneTest(
  workDir: string,
  rootLabel: string,
  relFile: string,
  index: number,
): Promise<{ ok: boolean; details: string }> {
  const entryPath = path.join(workDir, rootLabel, relFile);
  let bundled: string;
  try {
    const result = await build({
      entryPoints: [entryPath],
      bundle: true,
      write: false,
      format: "esm",
      platform: "node",
      target: "node20",
      external: ["node:*"],
      absWorkingDir: workDir,
      logLevel: "silent",
    });
    bundled = result.outputFiles?.[0]?.text ?? "";
  } catch (error) {
    return {
      ok: false,
      details: `Could not bundle unit test: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!bundled) return { ok: false, details: "Could not bundle unit test (empty output)." };

  const outFile = path.join(workDir, `__project-test-${index}.mjs`);
  await writeFile(outFile, bundled, "utf8");
  try {
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--test", outFile], {
        cwd: workDir,
        env: {
          PATH: process.env.PATH ?? "",
          NODE_ENV: "test",
          HOME: workDir,
          TMPDIR: workDir,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, TEST_TIMEOUT_MS);
      const append = (chunk: Buffer) => {
        output += chunk.toString("utf8");
        if (output.length > 40_000) output = output.slice(-40_000);
      };
      child.stdout.on("data", append);
      child.stderr.on("data", append);
      child.on("error", (error) => {
        clearTimeout(timer);
        resolve({ ok: false, details: `Could not start test runner: ${error.message}` });
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        if (timedOut) {
          resolve({ ok: false, details: `Test timed out after ${TEST_TIMEOUT_MS / 1000}s.\n${safeTail(output)}` });
          return;
        }
        if (code === 0) {
          resolve({ ok: true, details: "" });
          return;
        }
        resolve({ ok: false, details: safeTail(output) || `Test process exited with code ${code ?? signal ?? "?"}.` });
      });
    });
  } finally {
    await unlink(outFile).catch(() => undefined);
  }
}

/**
 * Run all generated unit tests. If `requireTests` is true (first commit of a new
 * project), at least one test file must exist.
 */
export async function runProjectTests(
  workDir: string,
  relFiles: Record<string, string>,
  rootLabel = "",
  options?: { requireTests?: boolean },
): Promise<string[]> {
  const testFiles = Object.keys(relFiles).filter(isProjectTestFile).sort();
  if (testFiles.length === 0) {
    if (options?.requireTests) {
      return [
        `Project tests are required before the first commit. Add at least one unit test under ${rootLabel}tests/*.test.js (using node:test + node:assert/strict) covering the core logic; for 2048 include fixed-board direction/merge tests. check_app will run them automatically.`,
      ];
    }
    return [];
  }
  if (testFiles.length > MAX_TEST_FILES) {
    return [`Too many unit test files (${testFiles.length}); keep at most ${MAX_TEST_FILES}.`];
  }

  const errors: string[] = [];
  for (const [index, file] of testFiles.entries()) {
    const content = relFiles[file];
    const importErrors = checkTestImports(`${rootLabel}${file}`, content);
    if (importErrors.length) {
      errors.push(...importErrors);
      continue;
    }
    const result = await runOneTest(workDir, rootLabel, file, index);
    if (!result.ok) {
      errors.push(
        `Project unit test failed: ${rootLabel}${file}\n${result.details}\nFix the failing test or implementation and run check_app again (tests are part of the project and must pass before commit_version).`,
      );
    }
  }
  return errors;
}
