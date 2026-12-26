import puppeteer from 'puppeteer-core';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = process.env.PREVIEW_URL || 'http://127.0.0.1:4317/team-polls-preview.html';
const outDir = resolve(process.cwd(), 'spikes/screenshots');
mkdirSync(outDir, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox'],
});

const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 1000, deviceScaleFactor: 1 });
page.setDefaultTimeout(15000);

page.on('pageerror', (error) => console.error('PAGE ERROR:', error.message));
page.on('console', (message) => {
  if (message.type() === 'error') console.error('CONSOLE ERROR:', message.text());
});

try {
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.poll-item');
  const title = await page.title();
  const initialPollCount = await page.$$eval('.poll-item', (els) => els.length);
  await page.screenshot({ path: resolve(outDir, '01-polls.png'), fullPage: true });

  // Create form.
  await page.click('.tab[data-tab="create"]');
  await page.waitForSelector('#panel-create', { visible: true });
  await page.screenshot({ path: resolve(outDir, '02-create-form.png'), fullPage: true });

  await page.type('#question', 'Where should we go for the team offsite?');
  const optionInputs = await page.$$('.option-input');
  await optionInputs[0].type('Kyoto');
  await optionInputs[1].type('Lisbon');
  await page.click('#create-poll');
  await page.waitForFunction(() => document.querySelectorAll('.poll-item').length === 4);
  const newPollQuestion = await page.$eval('.poll-item .poll-question', (el) => el.textContent);
  await page.screenshot({ path: resolve(outDir, '03-after-create.png'), fullPage: true });

  // Vote on the new poll and show results.
  await page.click('.poll-item .option-vote[data-vote="1"]');
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  await page.click('.poll-item [data-show-results]');
  const newPollMeta = await page.$eval('.poll-item .poll-meta', (el) => el.textContent);
  await page.screenshot({ path: resolve(outDir, '04-after-vote.png'), fullPage: true });

  // Reload: localStorage-backed mock should keep the new poll and vote.
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => document.querySelectorAll('.poll-item').length === 4);
  const pollCountAfterReload = await page.$$eval('.poll-item', (els) => els.length);
  const questionAfterReload = await page.$eval('.poll-item .poll-question', (el) => el.textContent);
  const metaAfterReload = await page.$eval('.poll-item .poll-meta', (el) => el.textContent);
  await page.screenshot({ path: resolve(outDir, '05-after-reload.png'), fullPage: true });

  console.log(
    JSON.stringify(
      {
        url: URL,
        title,
        initialPollCount,
        createdPollQuestion: newPollQuestion,
        newPollMetaAfterVote: newPollMeta?.trim(),
        pollCountAfterReload,
        persistedQuestionAfterReload: questionAfterReload,
        persistedMetaAfterReload: metaAfterReload?.trim(),
        screenshots: [
          'spikes/screenshots/01-polls.png',
          'spikes/screenshots/02-create-form.png',
          'spikes/screenshots/03-after-create.png',
          'spikes/screenshots/04-after-vote.png',
          'spikes/screenshots/05-after-reload.png',
        ],
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
