import { chromium } from 'playwright';

const url = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? '.shots';
const only = (process.argv[4] ?? '').split(',').filter(Boolean);

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-gl=angle'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 950 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(`console: ${m.text().slice(0, 160)}`); });

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);

const labels = ['街区模型', '灯具库', '布灯设计', '三维布灯', '夜景预览', '光污染校核', '灯光节目', '校核报告', '方案对比', '精度验证'];
const targets = only.length ? only : labels;
const fps = {};
for (const label of targets) {
  await page.evaluate((t) => {
    [...document.querySelectorAll('nav button')].find((b) => b.textContent?.includes(t))?.click();
  }, label);
  await page.waitForTimeout(3200);
  fps[label] = await page.evaluate(() => {
    const el = [...document.querySelectorAll('div')].find((d) => /^\d+\s*FPS/.test((d.textContent ?? '').trim()) && (d.textContent ?? '').length < 40);
    return el?.textContent?.trim() ?? 'n/a';
  });
  await page.screenshot({ path: `${out}/${label}.png` });
}
console.log('ERRORS:', errors.length ? errors.slice(0, 10).join('\n') : 'none');
console.log('FPS:', JSON.stringify(fps));
await browser.close();
