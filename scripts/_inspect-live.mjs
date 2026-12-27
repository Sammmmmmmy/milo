import puppeteer from 'puppeteer-core';
const browser=await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox','--disable-setuid-sandbox']});
try {
  const page=await browser.newPage();
  await page.setViewport({width:1440,height:1000,deviceScaleFactor:1});
  await page.setCookie({name:'molecule-lang',value:'zh',url:'https://milo-production-953e7645.up.railway.app'});
  await page.goto('https://milo-production-953e7645.up.railway.app/',{waitUntil:'networkidle0',timeout:60000});
  await new Promise(r=>setTimeout(r,1200));
  console.log('TEXT:', (await page.evaluate(()=>document.body.innerText)).replace(/\s+/g,' ').slice(0,700));
  console.log('BUTTONS:', await page.evaluate(()=>Array.from(document.querySelectorAll('button')).map(b=>b.innerText.trim()).filter(Boolean).slice(0,30)));
  console.log('INPUTS:', await page.evaluate(()=>Array.from(document.querySelectorAll('input,textarea')).map(i=>({ph:i.placeholder,tag:i.tagName,aria:i.getAttribute('aria-label')})).slice(0,20)));
  await page.screenshot({path:'spikes/screenshots/live-home.png',fullPage:false});
} finally { await browser.close(); }
