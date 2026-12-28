import { JSDOM, VirtualConsole } from "jsdom";
import { createMockSdk, createMockSdkState } from "./runtime-smoke";
import type { SchemaSnapshot } from "./types";

/**
 * Generic QA E2E scenarios.
 *
 * The independent QA agent may write JSON scenarios under
 * `app/tests/e2e/qa-*.json` for ANY app (todo/CRUD, film list, polls, games...).
 * check_app executes them against the built app in a headless DOM with a mock
 * SDK; the same scenario files can be executed against a real deployment with
 * Puppeteer in CI (`scripts/qa-e2e-scenarios.mjs`).
 *
 * Scenario format:
 * {
 *   "name": "todos: add, complete, reload, delete",
 *   "steps": [
 *     { "action": "fill", "placeholder": "添加待办", "value": "买牛奶" },
 *     { "action": "click", "text": "添加" },
 *     { "action": "expectText", "text": "买牛奶" },
 *     { "action": "click", "text": "买牛奶" },
 *     { "action": "reload" },
 *     { "action": "expectText", "text": "买牛奶" }
 *   ]
 * }
 *
 * Supported actions: click {text|selector,nth}, fill {placeholder|label|aria|name|selector,value},
 * press {key}, expectText {text}, expectNoText {text}, reload, wait {ms}.
 */

type ScenarioStep = {
  action: string;
  text?: string;
  selector?: string;
  nth?: number;
  placeholder?: string;
  label?: string;
  aria?: string;
  name?: string;
  value?: string;
  key?: string;
  ms?: number;
};

type Scenario = { name?: string; steps?: ScenarioStep[] };

const SCENARIO_FILE = /^(?:app\/)?tests\/e2e\/qa-[A-Za-z0-9._-]+\.json$/;

export function isE2eScenarioFile(relPath: string): boolean {
  return SCENARIO_FILE.test(relPath);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function normalize(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

function visibleText(doc: Document): string {
  const clone = doc.body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("script, style, noscript, template").forEach((node) => node.remove());
  return normalize(clone.textContent);
}

function parseScenario(file: string, raw: string): { scenario?: Scenario; error?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { error: `E2E scenario ${file}: invalid JSON (${error instanceof Error ? error.message : String(error)})` };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: `E2E scenario ${file}: expected a JSON object with "steps".` };
  }
  const scenario = parsed as Scenario;
  if (!Array.isArray(scenario.steps) || scenario.steps.length === 0) {
    return { error: `E2E scenario ${file}: "steps" must be a non-empty array.` };
  }
  if (scenario.steps.length > 80) {
    return { error: `E2E scenario ${file}: too many steps (max 80).` };
  }
  for (const [index, step] of scenario.steps.entries()) {
    if (!step || typeof step !== "object" || typeof step.action !== "string") {
      return { error: `E2E scenario ${file}: step ${index + 1} needs an "action".` };
    }
    if (!["click", "fill", "press", "expectText", "expectNoText", "reload", "wait"].includes(step.action)) {
      return { error: `E2E scenario ${file}: step ${index + 1} has unsupported action "${step.action}".` };
    }
  }
  return { scenario };
}

function findClickTarget(doc: Document, step: ScenarioStep): Element | null {
  if (step.selector) {
    const list = Array.from(doc.querySelectorAll(step.selector));
    return list[step.nth ?? 0] ?? null;
  }
  const wanted = normalize(step.text);
  if (!wanted) return null;
  const candidates = Array.from(
    doc.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"], label'),
  );
  const matches = candidates.filter((element) => {
    const text = normalize(
      element.tagName === "INPUT" ? (element as HTMLInputElement).value : element.textContent,
    );
    return step.nth === undefined ? text.includes(wanted) : text === wanted || text.includes(wanted);
  });
  if (step.nth !== undefined) return matches[step.nth] ?? null;
  const preferred =
    matches.find((element) => normalize(element.textContent) === wanted) ??
    matches.sort((a, b) => normalize(a.textContent).length - normalize(b.textContent).length)[0];
  if (preferred) return preferred;
  // Fallback for clickable text spans/divs (for example a todo title with onClick):
  // pick the deepest/shortest element whose visible text exactly matches.
  const all = Array.from(doc.querySelectorAll("body *"));
  const exact = all
    .filter((element) => normalize(element.textContent) === wanted)
    .sort((a, b) => a.children.length - b.children.length);
  return exact[0] ?? null;
}

function setNativeValue(element: HTMLElement, value: string): void {
  const view = element.ownerDocument.defaultView;
  if (!view) return;
  const prototype =
    element.tagName === "TEXTAREA"
      ? view.HTMLTextAreaElement.prototype
      : element.tagName === "SELECT"
        ? view.HTMLSelectElement.prototype
        : view.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (setter) setter.call(element, value);
  else (element as HTMLInputElement).value = value;
  element.dispatchEvent(new view.Event("input", { bubbles: true }));
  element.dispatchEvent(new view.Event("change", { bubbles: true }));
}

function findFillTarget(doc: Document, step: ScenarioStep): HTMLElement | null {
  if (step.selector) return doc.querySelector(step.selector) as HTMLElement | null;
  const inputs = Array.from(doc.querySelectorAll("input, textarea, select")) as HTMLElement[];
  if (step.placeholder) {
    const match = inputs.find((item) => (item.getAttribute("placeholder") ?? "") === step.placeholder);
    if (match) return match;
  }
  if (step.aria) {
    const match = inputs.find((item) => (item.getAttribute("aria-label") ?? "") === step.aria);
    if (match) return match;
  }
  if (step.name) {
    const match = inputs.find((item) => (item.getAttribute("name") ?? "") === step.name);
    if (match) return match;
  }
  if (step.label) {
    const labels = Array.from(doc.querySelectorAll("label"));
    const label = labels.find((item) => normalize(item.textContent).includes(step.label as string));
    if (label) {
      const forId = label.getAttribute("for");
      if (forId) {
        const control = doc.getElementById(forId);
        if (control) return control as HTMLElement;
      }
      const inside = label.querySelector("input, textarea, select");
      if (inside) return inside as HTMLElement;
    }
  }
  return inputs[0] ?? null;
}

function mount(
  html: string,
  sdk: ReturnType<typeof createMockSdk>,
  errors: string[],
): JSDOM {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    if (!/Could not parse CSS|Not implemented:/i.test(message)) errors.push(message);
  });
  return new JSDOM(html, {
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
      window.HTMLElement.prototype.scrollIntoView = () => undefined;
      if (window.crypto && !window.crypto.randomUUID) {
        (window.crypto as unknown as { randomUUID: () => string }).randomUUID = () =>
          `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      }
    },
  });
}

export async function checkE2eScenarios(
  html: string,
  schema: SchemaSnapshot,
  relFiles: Record<string, string>,
): Promise<string[]> {
  const scenarioFiles = Object.keys(relFiles)
    .filter(isE2eScenarioFile)
    .sort();
  if (scenarioFiles.length === 0) return [];

  const errors: string[] = [];
  const state = createMockSdkState(schema);
  for (const file of scenarioFiles) {
    const parsed = parseScenario(file, relFiles[file]);
    if (parsed.error || !parsed.scenario) {
      errors.push(parsed.error ?? `E2E scenario ${file}: invalid scenario.`);
      continue;
    }
    const scenario = parsed.scenario;
    const label = scenario.name || file;
    const runtimeErrors: string[] = [];
    let dom: JSDOM | null = null;
    try {
      dom = mount(html, createMockSdk(schema, { state, latencyMs: 40 }), runtimeErrors);
      await sleep(700);
      for (const [index, step] of (scenario.steps ?? []).entries()) {
        const where = `E2E scenario "${label}" step ${index + 1} (${step.action})`;
        const { window } = dom;
        const { document } = window;
        if (step.action === "click") {
          const target = findClickTarget(document, step);
          if (!target) throw new Error(`${where}: could not find clickable element text="${step.text ?? ""}" selector="${step.selector ?? ""}".`);
          (target as HTMLElement).click();
          await sleep(120);
        } else if (step.action === "fill") {
          const target = findFillTarget(document, step);
          if (!target) throw new Error(`${where}: could not find input (placeholder="${step.placeholder ?? ""}" label="${step.label ?? ""}").`);
          setNativeValue(target, step.value ?? "");
          await sleep(80);
        } else if (step.action === "press") {
          const target = (document.activeElement as Element | null) ?? document.body;
          target.dispatchEvent(
            new window.KeyboardEvent("keydown", {
              key: step.key ?? "",
              code: step.key ?? "",
              bubbles: true,
              cancelable: true,
            }),
          );
          await sleep(80);
        } else if (step.action === "expectText") {
          await sleep(80);
          const text = visibleText(document);
          if (!text.includes(normalize(step.text))) {
            throw new Error(`${where}: expected page text to include "${step.text}". Current text: "${text.slice(0, 280)}"`);
          }
        } else if (step.action === "expectNoText") {
          await sleep(80);
          if (visibleText(document).includes(normalize(step.text))) {
            throw new Error(`${where}: expected page text NOT to include "${step.text}".`);
          }
        } else if (step.action === "reload") {
          // Simulated refresh against the same persisted mock state.
          dom.window.close();
          dom = mount(html, createMockSdk(schema, { state, latencyMs: 40 }), runtimeErrors);
          await sleep(900);
        } else if (step.action === "wait") {
          await sleep(Math.min(Math.max(step.ms ?? 100, 0), 3000));
        }
      }
      if (runtimeErrors.length) {
        throw new Error(`runtime errors: ${runtimeErrors.slice(0, 2).join("; ")}`);
      }
    } catch (error) {
      errors.push(
        `E2E acceptance failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      try {
        dom?.window.close();
      } catch {
        // ignore
      }
    }
  }
  return errors;
}
