import { build } from "esbuild";
import { unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Semantic direction check for 2048-style games.
 *
 * Compiling proves syntax; the DOM smoke test proves mount/interaction does not
 * crash. Neither proves arrow directions are mapped correctly. This check finds
 * exported pure movement functions (move / moveBoard / ...) in a 2048-like
 * project and tests them on a fixed single-tile board:
 *
 *   left:  (r, 3) -> (r, 0)      right: (r, 0) -> (r, 3)
 *   up:    (3, c) -> (0, c)      down:  (0, c) -> (3, c)
 *
 * A common bug is swapping right/down rotations, which this catches with a
 * precise message. It is intentionally heuristic: only projects whose source
 * mentions "2048" are checked; non-game apps are untouched.
 */

type MoveFn = (board: number[][], direction: string) => unknown;

const DIRECTION_ALIASES: Record<string, string[]> = {
  left: ["left", "Left", "LEFT", "ArrowLeft"],
  right: ["right", "Right", "RIGHT", "ArrowRight"],
  up: ["up", "Up", "UP", "ArrowUp"],
  down: ["down", "Down", "DOWN", "ArrowDown"],
};

function makeBoard(row: number, col: number): number[][] {
  return Array.from({ length: 4 }, (_, r) =>
    Array.from({ length: 4 }, (_, c) => (r === row && c === col ? 2 : 0)),
  );
}

function tilePosition(board: unknown): [number, number] | null {
  if (!Array.isArray(board) || board.length !== 4) return null;
  for (let r = 0; r < 4; r += 1) {
    const row = board[r];
    if (!Array.isArray(row) || row.length !== 4) return null;
    for (let c = 0; c < 4; c += 1) {
      if (row[c] === 2) return [r, c];
    }
  }
  return null;
}

function extractBoard(result: unknown, fallback: number[][]): number[][] {
  if (Array.isArray(result) && result.length === 4 && Array.isArray(result[0])) {
    return result as number[][];
  }
  if (result && typeof result === "object") {
    const record = result as Record<string, unknown>;
    if (Array.isArray(record.board) && record.board.length === 4) return record.board as number[][];
    const nested = record.board as Record<string, unknown> | undefined;
    if (nested && Array.isArray(nested.board) && nested.board.length === 4) {
      return nested.board as number[][];
    }
  }
  return fallback;
}

const CASES: Record<string, Array<{ from: [number, number]; to: [number, number] }>> = {
  left: [
    { from: [0, 3], to: [0, 0] },
    { from: [1, 1], to: [1, 0] },
    { from: [3, 3], to: [3, 0] },
  ],
  right: [
    { from: [0, 0], to: [0, 3] },
    { from: [1, 1], to: [1, 3] },
    { from: [3, 0], to: [3, 3] },
  ],
  up: [
    { from: [3, 0], to: [0, 0] },
    { from: [1, 1], to: [0, 1] },
    { from: [3, 3], to: [0, 3] },
  ],
  down: [
    { from: [0, 0], to: [3, 0] },
    { from: [1, 1], to: [3, 1] },
    { from: [0, 3], to: [3, 3] },
  ],
};

function candidateExports(file: string, content: string): Array<{ file: string; name: string }> {
  const found: Array<{ file: string; name: string }> = [];
  const patterns = [
    /export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      const name = match[1];
      if (/^(move|slide|swipe)/i.test(name)) found.push({ file, name });
    }
  }
  return found;
}

const DIRECTION_LABEL: Record<string, string> = {
  left: "left (向左)",
  right: "right (向右)",
  up: "up (向上)",
  down: "down (向下)",
};

export async function checkGameDirections(
  workDir: string,
  relFiles: Record<string, string>,
  rootLabel = "",
): Promise<string[]> {
  const entries = Object.entries(relFiles);
  const sourceText = entries
    .filter(([file]) => /\.(js|jsx|mjs)$/.test(file) && !file.startsWith("api/"))
    .map(([, content]) => content)
    .join("\n");
  const looksLike2048 =
    /\b2048\b/.test(sourceText) &&
    /(Arrow(?:Left|Right|Up|Down)|keydown|direction|棋盘|方块)/i.test(sourceText);
  if (!looksLike2048) return [];

  const candidates = entries.flatMap(([file, content]) => {
    if (!/^src\/.+\.(js|mjs)$/.test(file)) return [];
    if (file.startsWith("src/api/") || file === "src/main.jsx") return [];
    return candidateExports(file, content);
  });
  if (candidates.length === 0) {
    return [
      `Direction check could not find an exported pure movement function in a 2048 app. Export one (for example "export function move(board, direction)" in ${rootLabel}src/gameLogic.js) that accepts a 4×4 numeric board and direction "left"|"right"|"up"|"down" so arrow directions can be verified automatically.`,
    ];
  }

  const errors: string[] = [];
  const checkedFiles = new Set<string>();
  let testedAny = false;

  for (const [index, candidate] of candidates.entries()) {
    const entryPath = path.join(workDir, rootLabel, candidate.file);
    const outFile = path.join(workDir, `__direction-check-${index}.mjs`);
    let mod: Record<string, unknown>;
    try {
      const built = await build({
        entryPoints: [entryPath],
        bundle: true,
        write: false,
        format: "esm",
        platform: "node",
        target: "node20",
        absWorkingDir: workDir,
        logLevel: "silent",
      });
      const code = built.outputFiles?.[0]?.text ?? "";
      if (!code) continue;
      await writeFile(outFile, code, "utf8");
      mod = (await import(`${pathToFileURL(outFile).href}?t=${Date.now()}-${index}`)) as Record<
        string,
        unknown
      >;
    } catch {
      // A candidate that cannot be loaded as pure logic is not testable; if no
      // other candidate works, the "no testable function" error below applies.
      continue;
    } finally {
      await unlink(outFile).catch(() => undefined);
    }

    const names = new Set([candidate.name, "move", "moveBoard", "moveTiles", "moveGrid", "applyMove"]);
    for (const name of names) {
      const fn = mod[name];
      if (typeof fn !== "function") continue;
      const moveFn = fn as MoveFn;

      // Probe whether this function behaves like a 4x4 board mover at all.
      let behavesLikeBoardMove = false;
      const directionResults: Record<string, { handled: boolean; failures: string[] }> = {};
      for (const direction of ["left", "right", "up", "down"]) {
        const result = { handled: false, failures: [] as string[] };
        for (const alias of DIRECTION_ALIASES[direction]) {
          let moved = false;
          const failures: string[] = [];
          let threw = false;
          for (const testCase of CASES[direction]) {
            const input = makeBoard(testCase.from[0], testCase.from[1]);
            let returned: unknown;
            try {
              returned = moveFn(input.map((row) => row.slice()), alias);
            } catch {
              threw = true;
              break;
            }
            const board = extractBoard(returned, input);
            const position = tilePosition(board);
            if (!position) {
              threw = true;
              break;
            }
            if (position[0] !== testCase.from[0] || position[1] !== testCase.from[1]) {
              moved = true;
            }
            if (position[0] !== testCase.to[0] || position[1] !== testCase.to[1]) {
              failures.push(
                `tile at (${testCase.from[0]},${testCase.from[1]}) should move to (${testCase.to[0]},${testCase.to[1]}), got (${position[0]},${position[1]})`,
              );
            }
          }
          if (threw) continue;
          if (moved) {
            result.handled = true;
            result.failures = failures;
            behavesLikeBoardMove = true;
            break;
          }
        }
        directionResults[direction] = result;
      }

      if (!behavesLikeBoardMove) continue;
      testedAny = true;
      checkedFiles.add(`${rootLabel}${candidate.file}`);
      for (const direction of ["left", "right", "up", "down"]) {
        const result = directionResults[direction];
        if (result.handled && result.failures.length) {
          const oppositeHint =
            direction === "right"
              ? " This often means right/down rotation mapping is swapped: right must move tiles right (row stays the same), down must move tiles down (column stays the same)."
              : direction === "down"
                ? " This often means right/down rotation mapping is swapped: down must move tiles down (column stays the same), right must move tiles right (row stays the same)."
                : "";
          errors.push(
            `Direction check failed in ${rootLabel}${candidate.file} (${candidate.name}, direction "${DIRECTION_LABEL[direction]}"): ${result.failures[0]}.${oppositeHint} Fix the direction mapping and run check_app again.`,
          );
        }
      }
    }
  }

  if (!testedAny) {
    errors.push(
      `Direction check could not test any exported 2048 movement function. Export a pure function such as "export function move(board, direction)" in ${rootLabel}src/gameLogic.js accepting a 4×4 numeric board and direction "left"|"right"|"up"|"down"; check_app will then verify all four directions on a fixed board.`,
    );
  }

  return Array.from(new Set(errors));
}
