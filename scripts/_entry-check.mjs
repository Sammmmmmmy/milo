import puppeteer from 'puppeteer-core';
const projectId = 'prj_cfcaf488-2ab7-484d-98df-f4732c24f87f';
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox','--disable-setuid-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000 });
await page.setCookie({ name: 'molecule-lang', value: 'zh', url: 'http://localhost:3000' });
await page.goto(`http://localhost:3000/projects/${projectId}`, { waitUntil: 'networkidle0' });
await page.waitForSelector('iframe', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 900));
console.log(await page.evaluate(() => ({
  links: Array.from(document.querySelectorAll('a')).filter((a) => a.getAttribute('href')?.includes('/workflow')).map((a) => ({ text: a.textContent?.trim(), href: a.getAttribute('href'), visible: !!(a.offsetWidth || a.offsetHeight) })),
  headerText: document.querySelector('header')?.innerText,
})));
await page.screenshot({ path: 'spikes/screenshots/final-builder-with-workflow-zh.png', fullPage: false });
await browser.close();
