import { build } from "esbuild";
import path from "node:path";
import vm from "node:vm";

/**
 * Independent acceptance fixture for 2048-style games.
 *
 * Compiling and mount-smoke cannot prove that arrow directions are mapped
 * correctly. This check loads the generated project's exported pure movement
 * function (move / moveBoard / ...) and drives it with a fixed single-tile
 * board for left/right/up/down:
 *
 *   left:  (r, 3) -> (r, 0)      right: (r, 0) -> (r, 3)
 *   up:    (3, c) -> (0, c)      down:  (0, c) -> (3, c)
 *
 * Accepted function shapes:
 *   move(board, direction) where board is a 4×4 number array OR a flat
 *   16-number array, direction is "left"|"right"|"up"|"down" (aliases accepted),
 *   returning a new board, a flat array, or { board } / { grid }.
 *
 * Only projects that look like 2048 (source mentions 2048 + arrows/keyboard or
 * board/方块) are checked. Diagnostics are explicit so the builder does not
 * have to guess why a function could not be tested.
 */

type BoardFormat = "2d" | "flat";

const DIRECTION_ALIASES: Record<string, string[]> = {
  left: ["left", "Left", "LEFT", "ArrowLeft"],
  right: ["right", "Right", "RIGHT", "ArrowRight"],
  up: ["up", "Up", "UP", "ArrowUp"],
  down: ["down", "Down", "DOWN", "ArrowDown"],
};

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

const DIRECTION_LABEL: Record<string, string> = {
  left: "left (向左)",
  right: "right (向右)",
  up: "up (向上)",
  down: "down (向下)",
};

function makeInput(row: number, col: number, format: BoardFormat): number[][] | number[] {
  if (format === "flat") {
    const flat = Array<number>(16).fill(0);
    flat[row * 4 + col] = 2;
    return flat;
  }
  return Array.from({ length: 4 }, (_, r) =>
    Array.from({ length: 4 }, (_, c) => (r === row && c === col ? 2 : 0)),
  );
}

function describeShape(value: unknown): string {
  if (Array.isArray(value)) {
    if (value.length === 16 && value.every((item) => typeof item === "number")) return "flat 16-number array";
    if (value.length === 4 && Array.isArray(value[0])) return "4×4 array";
    return `array(length=${value.length})`;
  }
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).slice(0, 6);
    return `object{${keys.join(",")}}`;
  }
  return typeof value;
}

/** Extract the single tile position from any accepted result shape. */
function tilePosition(result: unknown, fallback: number[][] | number[]): [number, number] | null {
  const candidates: unknown[] = [result];
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const record = result as Record<string, unknown>;
    candidates.push(record.board, record.grid, record.next, record.state, record.result);
    if (record.board && typeof record.board === "object" && !Array.isArray(record.board)) {
      const nested = record.board as Record<string, unknown>;
      candidates.push(nested.board, nested.grid);
    }
  }
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      if (candidate.length === 4 && Array.isArray(candidate[0])) {
        for (let r = 0; r < 4; r += 1) {
          const row = candidate[r] as unknown[];
          if (!Array.isArray(row) || row.length !== 4) return null;
          for (let c = 0; c < 4; c += 1) if (row[c] === 2) return [r, c];
        }
      } else if (candidate.length === 16 && candidate.every((item) => typeof item === "number")) {
        const index = (candidate as number[]).findIndex((item) => item === 2);
        if (index >= 0) return [Math.floor(index / 4), index % 4];
      }
    }
  }
  // Some implementations mutate the input instead of returning a new board.
  if (Array.isArray(fallback)) {
    if (fallback.length === 4 && Array.isArray(fallback[0])) {
      const board = fallback as number[][];
      for (let r = 0; r < 4; r += 1) {
        for (let c = 0; c < 4; c += 1) if (board[r][c] === 2) return [r, c];
      }
    } else if (fallback.length === 16) {
      const index = (fallback as number[]).findIndex((item) => item === 2);
      if (index >= 0) return [Math.floor(index / 4), index % 4];
    }
  }
  return null;
}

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

type MoveFn = (board: unknown, direction: string) => unknown;

export async function checkGameDirections(
  workDir: string,
  relFiles: Record<string, string>,
  rootLabel = "",
): Promise<string[]> {
  const entries = Object.entries(relFiles);
  const sourceText = entries
    .filter(([file]) => /\.(js|jsx|mjs)$/.test(file) && !file.startsWith("api/") && !file.startsWith("tests/"))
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
      `Direction acceptance could not find an exported pure movement function in the 2048 app. Export one in ${rootLabel}src/gameLogic.js (for example "export function move(board, direction)") accepting a 4×4 number array (or flat 16-number array) and direction "left"|"right"|"up"|"down", returning the new board or { board }.`,
    ];
  }

  const errors: string[] = [];
  const untestable: string[] = [];
  let testedAny = false;

  for (const [index, candidate] of candidates.entries()) {
    const entryPath = path.join(workDir, rootLabel, candidate.file);
    let mod: Record<string, unknown>;
    try {
      const built = await build({
        entryPoints: [entryPath],
        bundle: true,
        write: false,
        format: "cjs",
        platform: "node",
        target: "node20",
        absWorkingDir: workDir,
        logLevel: "silent",
      });
      const code = built.outputFiles?.[0]?.text ?? "";
      if (!code) continue;
      // Evaluate the bundled pure logic in an isolated VM context. This avoids
      // Next's server bundler rewriting dynamic import() (which caused
      // "Cannot find module 'unknown'" inside next start) and exposes no Node
      // globals to the generated module.
      const moduleObject = { exports: {} as Record<string, unknown> };
      vm.runInNewContext(
        code,
        {
          module: moduleObject,
          exports: moduleObject.exports,
          console: { log: () => undefined, warn: () => undefined, error: () => undefined },
        },
        { timeout: 2000 },
      );
      mod = moduleObject.exports as Record<string, unknown>;
    } catch (error) {
      untestable.push(
        `${rootLabel}${candidate.file}: could not load module: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }

    const names = new Set([candidate.name, "move", "moveBoard", "moveTiles", "moveGrid", "applyMove"]);
    for (const name of names) {
      const fn = mod[name];
      if (typeof fn !== "function") continue;
      const moveFn = fn as MoveFn;

      // Probe which input format the function understands: 4×4 array first,
      // then flat 16-number array. Record diagnostics when neither works.
      let chosenFormat: BoardFormat | null = null;
      for (const format of ["2d", "flat"] as BoardFormat[]) {
        let anyMovement = false;
        for (const direction of ["left", "right", "up", "down"]) {
          for (const alias of DIRECTION_ALIASES[direction]) {
            for (const testCase of CASES[direction]) {
              const input = makeInput(testCase.from[0], testCase.from[1], format);
              try {
                const result = moveFn(
                  format === "2d" ? (input as number[][]).map((row) => row.slice()) : [...(input as number[])],
                  alias,
                );
                const pos = tilePosition(result, input as number[][] | number[]);
                if (pos && (pos[0] !== testCase.from[0] || pos[1] !== testCase.from[1])) {
                  anyMovement = true;
                }
              } catch {
                // recorded below if no format works
              }
              if (anyMovement) break;
            }
            if (anyMovement) break;
          }
          if (anyMovement) break;
        }
        if (anyMovement) {
          chosenFormat = format;
          break;
        }
      }

      if (!chosenFormat) {
        // Build a precise diagnostic for the first probe so the builder can fix it.
        const input2d = makeInput(0, 0, "2d");
        const flat = makeInput(0, 0, "flat");
        const probe = (format: BoardFormat, input: number[][] | number[], alias: string) => {
          try {
            const result = moveFn(
              format === "2d" ? (input as number[][]).map((row) => row.slice()) : [...(input as number[])],
              alias,
            );
            return `${format} input, direction "${alias}": returned ${describeShape(result)}, tile at ${JSON.stringify(tilePosition(result, input as number[][] | number[]))}`;
          } catch (error) {
            return `${format} input, direction "${alias}": threw ${error instanceof Error ? error.message : String(error)}`;
          }
        };
        untestable.push(
          `${rootLabel}${candidate.file} (${name}): no movement was detected for any direction. Expected move(board, "right") to shift a tile from (0,0) to (0,3) with a 4×4 number array (or flat 16-number array) and return the new board or { board }. Probes: ${probe("2d", input2d, "right")}; ${probe("flat", flat, "right")}.`,
        );
        continue;
      }

      testedAny = true;
      const directionResults: Record<string, { handled: boolean; failures: string[] }> = {};
      for (const direction of ["left", "right", "up", "down"]) {
        const result = { handled: false, failures: [] as string[] };
        for (const alias of DIRECTION_ALIASES[direction]) {
          let moved = false;
          const failures: string[] = [];
          let threw = false;
          for (const testCase of CASES[direction]) {
            const input = makeInput(testCase.from[0], testCase.from[1], chosenFormat);
            let returned: unknown;
            try {
              returned = moveFn(
                chosenFormat === "2d" ? (input as number[][]).map((row) => row.slice()) : [...(input as number[])],
                alias,
              );
            } catch {
              threw = true;
              break;
            }
            const position = tilePosition(returned, input as number[][] | number[]);
            if (!position) {
              threw = true;
              break;
            }
            if (position[0] !== testCase.from[0] || position[1] !== testCase.from[1]) moved = true;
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
            break;
          }
        }
        directionResults[direction] = result;
      }

      for (const direction of ["left", "right", "up", "down"]) {
        const result = directionResults[direction];
        if (!result.handled) {
          // A direction that never moves the tile is either a missing handler or
          // a mapping bug; report it explicitly rather than silently passing.
          errors.push(
            `Direction acceptance failed in ${rootLabel}${candidate.file} (${candidate.name}): direction "${DIRECTION_LABEL[direction]}" did not move a single tile from any tested start cell (using ${chosenFormat === "flat" ? "flat 16-array" : "4×4 array"} input). Check the direction branches/aliases in move(board, direction); right must move right and down must move down.`,
          );
          continue;
        }
        if (result.failures.length) {
          const hint =
            direction === "right"
              ? " This usually means right/down rotation mapping is swapped: right must move tiles right (row unchanged), down must move tiles down (column unchanged)."
              : direction === "down"
                ? " This usually means right/down rotation mapping is swapped: down must move tiles down (column unchanged), right must move tiles right (row unchanged)."
                : "";
          errors.push(
            `Direction acceptance failed in ${rootLabel}${candidate.file} (${candidate.name}, direction "${DIRECTION_LABEL[direction]}"): ${result.failures[0]}.${hint} Fix the movement mapping, update tests, and run check_app again.`,
          );
        }
      }
    }
  }

  if (errors.length > 0) return Array.from(new Set(errors));
  if (testedAny) return [];
  if (untestable.length > 0) {
    return [
      `Direction acceptance could not verify the 2048 movement function(s). Expected "export function move(board, direction)" (or moveBoard) where board is a 4×4 number array or flat 16-number array and direction is "left"|"right"|"up"|"down"; return the new board or { board }. ${untestable.slice(0, 2).join(" ")}`,
    ];
  }
  return [
    `Direction acceptance found exported movement candidates but could not test any of them in ${rootLabel}src/. Export a pure "move(board, direction)" / "moveBoard(board, direction)" function (4×4 or flat 16-number board; directions left/right/up/down; return board or { board }).`,
  ];
}
