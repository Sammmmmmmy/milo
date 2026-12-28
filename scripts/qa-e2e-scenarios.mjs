#!/usr/bin/env node
/**
 * Hidden regression runner: executes QA E2E JSON scenarios against a published
 * app with a REAL Chrome browser, REAL API and REAL database.
 *
 * The scenarios in qa/hidden/ are platform-owned acceptance tests: they are
 * NOT copied into generated projects and are not shown to the Builder/QA agents
 * (so generated apps cannot overfit to them). QA-authored scenarios in
 * app/tests/e2e/qa-*.json use the same DSL and can be replayed here as well.
 *
 * Usage:
 *   MILO_BASE_URL=http://localhost:3000 MILO_E2E_PROJECT_ID=prj_xxx \
 *     pnpm test:qa-hidden
 *   MILO_QA_SPECS=app/tests/e2e/qa-*.json ...   (optional, run a QA scenario file)
 */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import puppeteer from "puppeteer-core";

const BASE = process.env.MILO_BASE_URL ?? "https://milo-production-953e7645.up.railway.app";
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PROJECT = process.env.MILO_E2E_PROJECT_ID;
if (!PROJECT) {
  console.error("Set MILO_E2E_PROJECT_ID to a published project id.");
  process.exit(2);
}

async function loadSpecs() {
  if (process.env.MILO_QA_SPECS) {
    return process.env.MILO_QA_SPECS.split(",").map((file) => path.resolve(file.trim()));
  }
  const dir = path.resolve("qa/hidden");
  const files = (await readdir(dir)).filter((file) => file.endsWith(".json")).sort();
  return files.map((file) => path.join(dir, file));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const norm = (text) => (text ?? "").replace(/\s+/g, " ").trim();

function visibleText(frame) {
  return frame.evaluate(() => {
    const clone = document.body.cloneNode(true);
    clone.querySelectorAll("script, style, noscript, template").forEach((node) => node.remove());
    return clone.textContent || "";
  });
}

async function findFrame(page) {
  await page.waitForSelector("iframe", { timeout: 30_000 });
  await sleep(1800);
  return page.frames().find((frame) => frame !== page.mainFrame());
}

async function clickByText(frame, wanted) {
  const clicked = await frame.evaluate((text) => {
    const candidates = Array.from(document.querySelectorAll('button, a, [role="button"], input[type="submit"], label'));
    const n = (value) => (value || "").replace(/\s+/g, " ").trim();
    let target = candidates.find((el) => n(el.textContent) === text) ||
      candidates.filter((el) => n(el.textContent).includes(text)).sort((a, b) => n(a.textContent).length - n(b.textContent).length)[0];
    if (!target) {
      target = Array.from(document.querySelectorAll("body *"))
        .filter((el) => n(el.textContent) === text)
        .sort((a, b) => a.children.length - b.children.length)[0];
    }
    if (!target) return false;
    target.click();
    return true;
  }, wanted);
  if (!clicked) throw new Error(`could not find clickable element text="${wanted}"`);
}

async function fillByPlaceholder(frame, placeholder, value) {
  const filled = await frame.evaluate((ph, val) => {
    const inputs = Array.from(document.querySelectorAll("input, textarea, select"));
    const el = inputs.find((item) => item.getAttribute("placeholder") === ph) || inputs[0];
    if (!el) return false;
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, val); else el.value = val;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, placeholder, value);
  if (!filled) throw new Error(`could not find input placeholder="${placeholder}"`);
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox"],
});
let failed = false;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1000 });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${BASE}/p/${PROJECT}`, { waitUntil: "networkidle0", timeout: 60_000 });
  let frame = await findFrame(page);

  for (const file of await loadSpecs()) {
    const scenario = JSON.parse(await readFile(file, "utf8"));
    const label = scenario.name || path.basename(file);
    try {
      for (const [index, step] of scenario.steps.entries()) {
        const where = `"${label}" step ${index + 1} (${step.action})`;
        if (step.action === "fill") {
          await fillByPlaceholder(frame, step.placeholder, step.value ?? "");
          await sleep(100);
        } else if (step.action === "click") {
          if (step.selector) {
            const el = await frame.$(step.selector);
            if (!el) throw new Error(`${where}: selector not found: ${step.selector}`);
            await el.click();
          } else {
            await clickByText(frame, step.text);
          }
          await sleep(150);
        } else if (step.action === "press") {
          await page.keyboard.press(step.key);
          await sleep(100);
        } else if (step.action === "expectText") {
          await sleep(150);
          const text = norm(await visibleText(frame));
          if (!text.includes(norm(step.text))) throw new Error(`${where}: expected text "${step.text}" missing; got "${text.slice(0, 240)}"`);
        } else if (step.action === "expectNoText") {
          await sleep(150);
          const text = norm(await visibleText(frame));
          if (text.includes(norm(step.text))) throw new Error(`${where}: text "${step.text}" should not be present`);
        } else if (step.action === "reload") {
          await page.reload({ waitUntil: "networkidle0", timeout: 60_000 });
          frame = await findFrame(page);
          await sleep(900);
        } else if (step.action === "wait") {
          await sleep(step.ms ?? 200);
        } else if (step.action === "expectRows") {
          const res = await (await fetch(`${BASE}/api/apps/${PROJECT}/api/${step.table}`)).json();
          const rows = res.result ?? [];
          if (rows.length !== step.count) throw new Error(`${where}: expected ${step.count} rows in ${step.table}, found ${rows.length}`);
        } else {
          throw new Error(`${where}: unsupported action`);
        }
      }
      console.log(`PASS  ${label}`);
    } catch (error) {
      failed = true;
      console.error(`FAIL  ${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (pageErrors.length) {
    failed = true;
    console.error(`FAIL  page errors: ${pageErrors.slice(0, 3).join("; ")}`);
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
