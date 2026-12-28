import { JSDOM, VirtualConsole } from "jsdom";
import { createMockSdk, createMockSdkState } from "./runtime-smoke";
import type { SchemaSnapshot, TableDef } from "./types";

/**
 * Persistence acceptance for 2048-style best-score apps.
 *
 * Simulates what a real user/evaluator does, with network latency:
 *   1. mount the built app against an in-memory SDK whose writes take ~250ms;
 *   2. press arrow keys quickly (~40 moves);
 *   3. wait for writes to settle, then read the UI's best score and the
 *      persisted rows;
 *   4. mount a SECOND app instance against the SAME persisted state (simulated
 *      refresh) and check the best score did not regress;
 *   5. require a single singleton best-score row (as required by the build spec).
 *
 * This catches bugs that unit tests and the direction fixture cannot:
 * duplicate creates on rapid input, stale closures, queued writes that lag
 * behind the UI, wrong load ordering on refresh.
 */

const WRITE_LATENCY_MS = 250;
const KEY_COUNT = 40;
const KEY_INTERVAL_MS = 60;
const SETTLE_MS = 3000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function findScoreTable(schema: SchemaSnapshot): { table: TableDef; column: string } | null {
  const numericColumns = (table: TableDef) =>
    table.columns.filter((column) => column.type === "integer" || column.type === "number");
  const candidates = schema.tables.filter((table) => numericColumns(table).length > 0);
  const preferred =
    candidates.find((table) => /best|high|score|record/i.test(table.name)) ?? candidates[0];
  if (!preferred) return null;
  const column =
    preferred.columns.find((c) => /best|high|score|value/i.test(c.name) && (c.type === "integer" || c.type === "number")) ??
    numericColumns(preferred)[0];
  return { table: preferred, column: column.name };
}

const BEST_LABEL_PATTERN = /(?:最高分|最高得分|历史最高分?|Best(?:\s*Score)?|High(?:\s*Score)?)\s*[:：]?\s*(\d{1,7})/i;

/**
 * Read the best score from the smallest DOM element whose text contains the
 * label + number. This avoids textContent concatenation across sibling nodes
 * (labels, score digits and tile digits can otherwise run together into a
 * bogus number such as "最高分444244").
 */
function parseBestScore(root: Element): number | null {
  let best: number | null = null;
  let shortest = Number.POSITIVE_INFINITY;
  const candidates: Element[] = [root, ...Array.from(root.querySelectorAll("*"))];
  for (const element of candidates) {
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 80) continue;
    const match = BEST_LABEL_PATTERN.exec(text);
    if (match && text.length < shortest) {
      best = Number(match[1]);
      shortest = text.length;
    }
  }
  return best;
}

type MountResult = {
  dom: JSDOM;
  errors: string[];
  close: () => void;
};

function mountApp(
  html: string,
  sdk: ReturnType<typeof createMockSdk>,
  errors: string[],
): MountResult {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    if (!/Could not parse CSS|Not implemented:/i.test(message)) errors.push(message);
  });
  const dom = new JSDOM(html, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
    url: "http://localhost/",
    virtualConsole,
    beforeParse(window) {
      (window as unknown as { Molecule: unknown }).Molecule = sdk;
      window.addEventListener("error", (event) => {
        const e = event as ErrorEvent;
        errors.push(e.error instanceof Error ? `${e.error.name}: ${e.error.message}` : String(e.error ?? e.message));
      });
      window.addEventListener("unhandledrejection", (event) => {
        const reason = (event as PromiseRejectionEvent).reason;
        errors.push(reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason));
      });
      if (!window.matchMedia) {
        (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addListener: () => undefined,
          removeListener: () => undefined,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
          dispatchEvent: () => false,
        });
      }
      class NoopObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      }
      (window as unknown as { ResizeObserver: unknown }).ResizeObserver = NoopObserver;
      (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = NoopObserver;
      (window as unknown as { scrollTo: unknown }).scrollTo = () => undefined;
      window.HTMLElement.prototype.scrollIntoView = () => undefined;
      if (window.crypto && !window.crypto.randomUUID) {
        (window.crypto as unknown as { randomUUID: () => string }).randomUUID = () =>
          `persist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      }
    },
  });
  return {
    dom,
    errors,
    close: () => {
      try {
        dom.window.close();
      } catch {
        // ignore
      }
    },
  };
}

function dispatchArrow(window: JSDOM["window"], target: Element | null, key: string): void {
  const event = new window.KeyboardEvent("keydown", {
    key,
    code: key,
    bubbles: true,
    cancelable: true,
  });
  (target ?? window.document.body).dispatchEvent(event);
}

export async function check2048Persistence(
  html: string,
  schema: SchemaSnapshot,
  sourceText: string,
): Promise<string[]> {
  const looksLike2048 =
    /\b2048\b/.test(sourceText) &&
    /(Arrow(?:Left|Right|Up|Down)|keydown|direction|棋盘|方块)/i.test(sourceText);
  if (!looksLike2048) return [];
  const score = findScoreTable(schema);
  if (!score) return [];

  const errors: string[] = [];
  const state = createMockSdkState(schema);
  const first = mountApp(html, createMockSdk(schema, { state, latencyMs: WRITE_LATENCY_MS }), []);
  let second: MountResult | null = null;
  try {
    const { window } = first.dom;
    await sleep(900);
    const root = window.document.getElementById("root") ?? window.document.body;
    const target = root.firstElementChild ?? root;
    const keys = ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"];
    for (let i = 0; i < KEY_COUNT; i += 1) {
      dispatchArrow(window, target, keys[i % keys.length]);
      await sleep(KEY_INTERVAL_MS);
    }
    // Wait for the writes to settle under simulated network latency.
    await sleep(SETTLE_MS);

    const rootBefore = window.document.getElementById("root") ?? window.document.body;
    const uiBestBefore = parseBestScore(rootBefore);
    const rows = state.stores.get(score.table.name) ?? [];
    const persistedBest = rows.length
      ? Math.max(...rows.map((row) => (typeof row[score.column] === "number" ? (row[score.column] as number) : 0)))
      : 0;

    if (first.errors.length) {
      errors.push(
        `Persistence acceptance failed: runtime error during rapid input: ${first.errors.slice(0, 2).join("; ")}`,
      );
    }
    if (rows.length === 0) {
      errors.push(
        `Persistence acceptance failed: after ${KEY_COUNT} rapid arrow presses no best score was saved to "${score.table.name}". Check that the best score is persisted through the generated request functions.`,
      );
    } else if (rows.length > 1) {
      errors.push(
        `Persistence acceptance failed: "${score.table.name}" ended up with ${rows.length} rows after rapid input; the best-score table must keep a single row (create once, then update the same row).`,
      );
    }
    if (uiBestBefore === null) {
      errors.push(
        `Persistence acceptance failed: could not read the displayed best score from the UI. Show it with a clear label such as 最高分 / Best score next to the number.`,
      );
    } else if (rows.length === 1 && uiBestBefore !== persistedBest) {
      errors.push(
        `Persistence acceptance failed: UI displays best score ${uiBestBefore}, but the persisted best score is ${persistedBest} after settling. Writes are lagging behind the UI or using a stale value (avoid accumulating one write per move; coalesce to the latest value and serialize writes).`,
      );
    }

    // Simulate a page refresh with the same persisted state.
    second = mountApp(html, createMockSdk(schema, { state, latencyMs: WRITE_LATENCY_MS }), []);
    await sleep(1200);
    const rootAfter = second.dom.window.document.getElementById("root") ?? second.dom.window.document.body;
    const uiBestAfter = parseBestScore(rootAfter);
    if (second.errors.length) {
      errors.push(
        `Persistence acceptance failed: runtime error after simulated refresh: ${second.errors.slice(0, 2).join("; ")}`,
      );
    }
    if (uiBestBefore !== null && uiBestAfter !== null && uiBestAfter !== uiBestBefore) {
      errors.push(
        `Persistence acceptance failed: after a simulated refresh the UI shows best score ${uiBestAfter}, but before refresh it showed ${uiBestBefore} (persisted ${persistedBest}). Load the highest persisted row instead of an arbitrary/oldest row.`,
      );
    }
    if (uiBestBefore !== null && uiBestAfter === null) {
      errors.push(`Persistence acceptance failed: best score is no longer visible after simulated refresh.`);
    }
    if (rows.length > 0) {
      const rowsAfter = state.stores.get(score.table.name) ?? [];
      if (rowsAfter.length !== rows.length) {
        errors.push(
          `Persistence acceptance failed: loading the app changed the number of "${score.table.name}" rows (${rows.length} → ${rowsAfter.length}); loading must not create records.`,
        );
      }
    }
  } catch (error) {
    errors.push(
      `Persistence acceptance failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    first.close();
    second?.close();
  }
  return Array.from(new Set(errors));
}
