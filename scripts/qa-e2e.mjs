#!/usr/bin/env node
/**
 * Real-browser E2E regression for a published 2048 app.
 *
 * Usage:
 *   MILO_2048_PROJECT_ID=<projectId> pnpm test:e2e
 *   MILO_BASE_URL=http://localhost:3000 CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ...
 *
 * Assertions (against the real app, real API and real DB):
 *   1. mount the public page, press 60 rapid arrow keys;
 *   2. read the displayed best score before refresh;
 *   3. reload, read the displayed best score after refresh;
 *   4. fetch /api/apps/:id/api/<score table> and assert exactly one row and
 *      that its max equals the displayed best score before/after refresh.
 */
import puppeteer from "puppeteer-core";

const BASE = process.env.MILO_BASE_URL ?? "https://milo-production-953e7645.up.railway.app";
const CHROME =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PROJECT = process.env.MILO_2048_PROJECT_ID;
if (!PROJECT) {
  console.error("Set MILO_2048_PROJECT_ID to a published 2048 project id.");
  process.exit(2);
}

function parseBest(text) {
  const match = /(?:最高分|最高得分|历史最高分?|Best(?:\s*Score)?|High(?:\s*Score)?)\s*[:：]?\s*(\d{1,7})/i.exec(
    text.replace(/\s+/g, " "),
  );
  return match ? Number(match[1]) : null;
}

function fail(message) {
  console.error(`E2E FAIL: ${message}`);
  process.exitCode = 1;
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox"],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1000 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const state = await (await fetch(`${BASE}/api/projects/${PROJECT}`)).json();
  const scoreTable = (state.project?.schemaSnapshot?.tables ?? []).find((table) =>
    table.columns.some((c) => c.type === "integer" || c.type === "number"),
  );
  if (!scoreTable) throw new Error("No numeric score table found in schema");

  const readBest = async () => {
    await page.waitForSelector("iframe", { timeout: 30_000 });
    await new Promise((resolve) => setTimeout(resolve, 2200));
    const frame = page.frames().find((item) => item !== page.mainFrame());
    const text = (await frame.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
    return parseBest(text);
  };

  await page.goto(`${BASE}/p/${PROJECT}`, { waitUntil: "networkidle0", timeout: 60_000 });
  const initial = await readBest();
  console.log("initial best:", initial);
  const viewport = page.viewport();
  await page.mouse.click(Math.round((viewport?.width ?? 1280) * 0.7), Math.round((viewport?.height ?? 1000) * 0.6));
  const keys = ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"];
  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press(keys[i % keys.length]);
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const frame = page.frames().find((item) => item !== page.mainFrame());
  const beforeReload = parseBest((await frame.evaluate(() => document.body.innerText)).replace(/\s+/g, " "));
  console.log("best after rapid moves:", beforeReload);

  await page.reload({ waitUntil: "networkidle0" });
  const afterReload = await readBest();
  console.log("best after reload:", afterReload);

  const rows = (await (await fetch(`${BASE}/api/apps/${PROJECT}/api/${scoreTable.name}`)).json()).result ?? [];
  const numericColumns = scoreTable.columns.filter((c) => c.type === "integer" || c.type === "number");
  const persistedMax = rows.length
    ? Math.max(...rows.map((row) => Math.max(...numericColumns.map((c) => Number(row[c.name] ?? 0)))))
    : 0;
  console.log("persisted rows:", rows.length, "persisted max:", persistedMax);

  if (errors.length) fail(`page errors: ${errors.slice(0, 3).join("; ")}`);
  if (initial === null || beforeReload === null || afterReload === null) fail("best score not visible in UI");
  if (rows.length !== 1) fail(`expected exactly 1 ${scoreTable.name} row, found ${rows.length}`);
  if (beforeReload !== persistedMax) fail(`UI best ${beforeReload} != persisted ${persistedMax}`);
  if (afterReload !== beforeReload) fail(`best regressed after reload: ${beforeReload} -> ${afterReload}`);
  if (!process.exitCode) console.log("E2E PASS (2048 rapid moves + reload + single row)");
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await browser.close();
}
