import { JSDOM, VirtualConsole } from "jsdom";
import type { SchemaSnapshot } from "./types";

/**
 * Headless runtime smoke test for generated apps.
 *
 * `esbuild` proves the project compiles; it cannot prove the React app mounts
 * or that basic interactions work. This module mounts the built HTML in a
 * headless DOM (jsdom), injects an in-memory mock of the platform SDK, and
 * exercises initial render + arrow keys + safe buttons while capturing runtime
 * errors. It is intentionally a smoke test, not a full browser E2E test.
 */

export type RuntimeSmokeResult = {
  ok: boolean;
  errors: string[];
  steps: string[];
};

type Row = Record<string, unknown>;

export type MockSdkState = {
  stores: Map<string, Row[]>;
  sequence: number;
};

export function createMockSdkState(schema: SchemaSnapshot): MockSdkState {
  const stores = new Map<string, Row[]>();
  for (const table of schema.tables) stores.set(table.name, []);
  return { stores, sequence: 0 };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function whereMatches(row: Row, where: unknown): boolean {
  if (!where || typeof where !== "object" || Array.isArray(where)) return true;
  return Object.entries(where as Row).every(([key, value]) => row[key] === value);
}

export function createMockSdk(
  schema: SchemaSnapshot,
  options?: { state?: MockSdkState; latencyMs?: number; visitorId?: string },
) {
  const state = options?.state ?? createMockSdkState(schema);
  const stores = state.stores;
  const latencyMs = options?.latencyMs ?? 0;
  const wait = () => (latencyMs > 0 ? new Promise<void>((resolve) => setTimeout(resolve, latencyMs)) : Promise.resolve());
  const tableNames = schema.tables.map((table) => table.name);
  for (const table of tableNames) if (!stores.has(table)) stores.set(table, []);

  const getStore = (table: string): Row[] => {
    if (!stores.has(table)) stores.set(table, []);
    return stores.get(table) as Row[];
  };
  const matches = (table: string, where: unknown): Row[] =>
    getStore(table).filter((row) => whereMatches(row, where));
  const sorted = (rows: Row[], options: unknown): Row[] => {
    if (!options || typeof options !== "object" || Array.isArray(options)) return rows;
    const record = options as Row;
    const result = [...rows];
    if (record.order && typeof record.order === "object" && !Array.isArray(record.order)) {
      const [column, direction] = Object.entries(record.order as Row)[0] ?? [];
      if (column) {
        const dir = String(direction).toLowerCase() === "asc" ? 1 : -1;
        result.sort((a, b) => {
          const av = a[column] as string | number | null | undefined;
          const bv = b[column] as string | number | null | undefined;
          if (av === bv) return 0;
          return (av ?? "") > (bv ?? "") ? dir : -dir;
        });
      }
    }
    return result;
  };
  const slice = (rows: Row[], options: unknown): Row[] => {
    if (!options || typeof options !== "object" || Array.isArray(options)) return rows;
    const limit = (options as Row).limit;
    if (typeof limit === "number" && Number.isFinite(limit)) {
      return rows.slice(0, Math.max(0, Math.floor(limit)));
    }
    return rows;
  };

  const api: Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>> = {};
  for (const table of tableNames) {
    api[table] = {
      list: async (options?: unknown) => {
        await wait();
        const opts = (options && typeof options === "object" ? options : {}) as Row;
        return clone(slice(sorted(matches(table, opts.where), opts), opts));
      },
      get: async (id: unknown) => {
        await wait();
        const row = getStore(table).find((item) => item.id === id);
        return row ? clone(row) : null;
      },
      create: async (input: unknown) => {
        await wait();
        const row = (input && typeof input === "object" ? input : {}) as Row;
        state.sequence += 1;
        const created: Row = {
          ...clone(row),
          id: `smoke-${state.sequence}`,
          created_at: new Date().toISOString(),
        };
        getStore(table).push(created);
        return clone(created);
      },
      update: async (id: unknown, patch: unknown) => {
        await wait();
        const row = getStore(table).find((item) => item.id === id);
        if (!row) return null;
        Object.assign(row, clone(patch && typeof patch === "object" ? patch : {}));
        return clone(row);
      },
      delete: async (id: unknown) => {
        await wait();
        const store = getStore(table);
        const index = store.findIndex((item) => item.id === id);
        if (index < 0) return null;
        const [removed] = store.splice(index, 1);
        return clone(removed);
      },
      count: async (options?: unknown) => {
        await wait();
        const opts = (options && typeof options === "object" ? options : {}) as Row;
        return matches(table, opts.where).length;
      },
      increment: async (id: unknown, column: unknown, delta: unknown) => {
        await wait();
        const row = getStore(table).find((item) => item.id === id);
        if (!row || typeof column !== "string") return null;
        const current = typeof row[column] === "number" ? (row[column] as number) : 0;
        row[column] = current + (typeof delta === "number" && Number.isFinite(delta) ? delta : 1);
        return clone(row);
      },
    };
  }

  const db = {
    list: (table: string, options?: unknown) => api[table]?.list(options) ?? Promise.resolve([]),
    get: (table: string, id: unknown) => api[table]?.get(id) ?? Promise.resolve(null),
    insert: (table: string, row: unknown) => api[table]?.create(row) ?? Promise.resolve(null),
    update: (table: string, id: unknown, patch: unknown) =>
      api[table]?.update(id, patch) ?? Promise.resolve(null),
    delete: (table: string, id: unknown) => api[table]?.delete(id) ?? Promise.resolve(null),
    count: (table: string, options?: unknown) => api[table]?.count(options) ?? Promise.resolve(0),
    increment: (table: string, id: unknown, column: unknown, delta: unknown) =>
      api[table]?.increment(id, column, delta) ?? Promise.resolve(null),
  };

  return {
    visitorId: options?.visitorId ?? "smoke-visitor",
    api,
    db,
    state,
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const IGNORED_ERROR_PATTERNS = [
  /Could not parse CSS stylesheet/i,
  /Not implemented:/i,
  /Could not load/i,
  /Failed to load resource/i,
  /The operation is insecure/i,
  /Cannot read properties of undefined \(reading 'getContext'\)/i,
];

function shouldIgnore(message: string): boolean {
  return IGNORED_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

const UNSAFE_BUTTON =
  /删除|移除|确认|确定|取消|清空|重置|退出|关闭|登录|注册|支付|购买|提交订单|下载|分享|外链|github|delete|remove|confirm|cancel|clear|reset|logout|sign\s*in|sign\s*up|checkout|pay\b/i;

function isSafeButton(button: Element): boolean {
  if ((button as HTMLButtonElement).disabled) return false;
  const text = (button.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (UNSAFE_BUTTON.test(text)) return false;
  if (button.closest("[aria-hidden='true']")) return false;
  return true;
}

function formatError(raw: unknown): string {
  if (raw instanceof Error) return `${raw.name}: ${raw.message}`;
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object") {
    const record = raw as { name?: unknown; message?: unknown; stack?: unknown };
    if (typeof record.message === "string" && record.message) {
      const name = typeof record.name === "string" && record.name ? record.name : "Error";
      return `${name}: ${record.message}`;
    }
  }
  try {
    return JSON.stringify(raw);
  } catch {
    return String(raw);
  }
}

/**
 * Mount the built HTML in jsdom, drive a few generic interactions, and return
 * any uncaught runtime errors. Does NOT talk to the real database or network.
 */
export async function smokeTestApp(
  html: string,
  schema: SchemaSnapshot,
): Promise<RuntimeSmokeResult> {
  const errors: string[] = [];
  const steps: string[] = [];
  let currentStep = "initial render";
  const addError = (raw: unknown) => {
    const message = formatError(raw);
    if (!message || shouldIgnore(message)) return;
    const line = `Runtime smoke test failed during ${currentStep}: ${message}`;
    if (!errors.includes(line)) errors.push(line);
  };

  const mockSdk = createMockSdk(schema);
  const virtualConsole = new VirtualConsole();
  let dom: JSDOM | null = null;
  try {
    virtualConsole.on("jsdomError", (error) => {
      addError(error);
    });
    dom = new JSDOM(html, {
      runScripts: "dangerously",
      pretendToBeVisual: true,
      url: "http://localhost/",
      virtualConsole,
      beforeParse(window) {
        (window as unknown as { Molecule: unknown }).Molecule = mockSdk;
        const errorWindow = window as unknown as Window & {
          onerror?: ((event: ErrorEvent) => void) | null;
          onunhandledrejection?: ((event: PromiseRejectionEvent) => void) | null;
        };
        window.addEventListener("error", (event) => {
          addError((event as ErrorEvent).error ?? (event as ErrorEvent).message);
        });
        window.addEventListener("unhandledrejection", (event) => {
          addError((event as PromiseRejectionEvent).reason ?? "unhandled promise rejection");
        });
        errorWindow.onerror = () => true;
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
        (window as unknown as { alert: unknown }).alert = () => undefined;
        (window as unknown as { confirm: unknown }).confirm = () => true;
        (window as unknown as { prompt: unknown }).prompt = () => null;
        (window as unknown as { scrollTo: unknown }).scrollTo = () => undefined;
        window.HTMLElement.prototype.scrollIntoView = () => undefined;
        if (window.crypto && !window.crypto.randomUUID) {
          (window.crypto as unknown as { randomUUID: () => string }).randomUUID = () =>
            `smoke-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        }
        if (!window.URL.createObjectURL) {
          (window.URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:smoke";
          (window.URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
        }
      },
    });

    const { window } = dom;
    const { document } = window;

    await sleep(650);
    steps.push("initial render");
    const root = document.getElementById("root") ?? document.body;
    const rootElementCount = root ? root.querySelectorAll("*").length : 0;
    const rootText = (root?.textContent ?? "").trim();
    if (!root || rootElementCount === 0 || rootText.length === 0) {
      addError(new Error("the app rendered no visible content into #root"));
    }

    // Keyboard interactions (critical for games, shortcuts, etc.).
    currentStep = "keyboard interactions";
    const keys = ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"];
    for (const key of keys) {
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }),
      );
      await sleep(100);
    }
    steps.push(`keyboard (${keys.join(", ")})`);

    // Safe buttons: open forms, filters, toggles, restart, etc. Avoid destructive actions.
    currentStep = "button interactions";
    const buttons = Array.from(document.querySelectorAll("button")).filter(isSafeButton).slice(0, 8);
    for (const button of buttons) {
      const label = (button.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 30);
      currentStep = `button "${label || "(icon)"}"`;
      (button as HTMLButtonElement).click();
      await sleep(130);
    }
    steps.push(`buttons (${buttons.length} safe buttons)`);

    await sleep(250);
    if (errors.length === 0) {
      // Confirm the app still has visible content after the interactions.
      const afterText = (document.getElementById("root")?.textContent ?? "").trim();
      if (!afterText) addError(new Error("the app became empty after basic interactions"));
    }
  } catch (error) {
    addError(error);
  } finally {
    try {
      dom?.window.close();
    } catch {
      // ignore cleanup errors
    }
  }

  return { ok: errors.length === 0, errors, steps };
}
