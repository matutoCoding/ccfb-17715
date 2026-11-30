import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-gl=angle'] });
const page = await (await browser.newContext({ viewport: { width: 1600, height: 950 } })).newPage();
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
await page.waitForTimeout(3500);
const out = '.artefact';
import fs from 'node:fs';
fs.mkdirSync(out, { recursive: true });
const nav = async (label) => {
  await page.evaluate((t) => { [...document.querySelectorAll('nav button')].find((b) => b.textContent?.includes(t))?.click(); }, label);
  await page.waitForTimeout(3200);
  await page.screenshot({ path: `${out}/${label}.jpg`, type: 'jpeg', quality: 82 });
};
// switch to scheme B for the pollution page so it shows a compliant result
await page.evaluate(() => {
  const sels = [...document.querySelectorAll('header select')];
  const s = sels.find((x) => [...x.options].some((o) => o.textContent?.includes('方案')));
  const t = [...s.options].find((o) => o.textContent?.includes('方案 B'));
  if (t) { s.value = t.value; s.dispatchEvent(new Event('change', { bubbles: true })); }
});
await page.waitForTimeout(3000);
await nav('光污染校核');
await page.evaluate(() => {
  const sels = [...document.querySelectorAll('header select')];
  const s = sels.find((x) => [...x.options].some((o) => o.textContent?.includes('方案')));
  const t = [...s.options].find((o) => o.textContent?.includes('方案 A'));
  if (t) { s.value = t.value; s.dispatchEvent(new Event('change', { bubbles: true })); }
});
await page.waitForTimeout(3000);
for (const label of ['夜景预览', '方案对比', '灯具库', '三维布灯', '校核报告', '街区模型', '精度验证']) {
  await nav(label);
}
await browser.close();
console.log('done');
