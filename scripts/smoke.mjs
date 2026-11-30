import { chromium } from 'playwright';

const url = process.argv[2] ?? 'http://localhost:5173/';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-gl=angle'] });
const page = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('crash', () => errors.push('!! PAGE CRASHED'));
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('404')) errors.push(`console: ${m.text().slice(0, 200)}`);
});

const step = async (name, fn) => {
  try {
    await fn();
    console.log(`✓ ${name}`);
  } catch (e) {
    console.log(`✗ ${name}: ${e.message.slice(0, 160)}`);
  }
  await page.waitForTimeout(1400);
};

const nav = (label) =>
  page.evaluate((t) => {
    [...document.querySelectorAll('nav button')].find((b) => b.textContent?.includes(t))?.click();
  }, label);

const setScheme = (name) =>
  page.evaluate((n) => {
    const sels = [...document.querySelectorAll('header select')];
    const s = sels.find((x) => [...x.options].some((o) => o.textContent?.includes('方案')));
    if (!s) return;
    const t = [...s.options].find((o) => o.textContent?.includes(n));
    if (t) { s.value = t.value; s.dispatchEvent(new Event('change', { bubbles: true })); }
  }, name);

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);

// 1. every page loads
for (const label of ['街区模型', '灯具库', '布灯设计', '夜景预览', '光污染校核', '灯光节目', '校核报告', '方案对比', '精度验证']) {
  await step(`page ${label}`, () => nav(label));
}

// 2. empty scheme must not crash the analysis / report
await step('new empty scheme', () =>
  page.evaluate(() => {
    [...document.querySelectorAll('header button')].find((b) => b.textContent?.trim() === '+')?.click();
  }),
);
await step('report on empty scheme', () => nav('校核报告'));
await step('pollution on empty scheme', () => nav('光污染校核'));
await step('night on empty scheme', () => nav('夜景预览'));

// 3. clear all fixtures on a populated scheme
await setScheme('方案 A');
await page.waitForTimeout(1200);
await step('layout page', () => nav('布灯设计'));
await step('clear fixtures', () =>
  page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === '清空');
    b?.click();
  }),
);
await step('report after clear', () => nav('校核报告'));
await step('pollution after clear', () => nav('光污染校核'));

// 4. auto-layout again
await nav('布灯设计');
await step('auto layout', () =>
  page.evaluate(() => {
    [...document.querySelectorAll('button')].find((x) => x.textContent?.includes('生成布灯'))?.click();
  }),
);
await step('night after regen', () => nav('夜景预览'));

// 5. camera view switching
for (const v of ['远处视点', '鸟瞰', '对面楼窗视点', '街道视点']) {
  await step(`camera ${v}`, () => page.evaluate((n) => { [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === n)?.click(); }, v));
}

// 6. compliance overlay
await step('toggle compliance overlay', () =>
  page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('窗面照度标红'))?.click(); }),
);
await page.waitForTimeout(1200);
await page.screenshot({ path: '.shots-prod/compliance_overlay.png' });

// 7. switch zone
for (const z of ['E1', 'E3', 'E4', 'E2']) {
  await step(`zone ${z}`, () =>
    page.evaluate((zz) => {
      const sels = [...document.querySelectorAll('header select')];
      const s = sels.find((x) => [...x.options].some((o) => o.textContent?.trim() === 'E2'));
      if (s) { s.value = zz; s.dispatchEvent(new Event('change', { bubbles: true })); }
    }, z),
  );
}

// 8. timeline scrub + play
await nav('灯光节目');
await step('timeline scrub', () =>
  page.evaluate(() => {
    const r = document.querySelector('input[type=range]');
    if (r) { r.value = '12'; r.dispatchEvent(new Event('input', { bubbles: true })); }
  }),
);

// 9. persistence: reload and check it comes back
await page.waitForTimeout(2000);
const beforeReload = await page.evaluate(() => document.body.innerText.includes('方案 A'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
const afterReload = await page.evaluate(() => document.body.innerText.includes('方案 A'));
console.log(`persistence: before=${beforeReload} after=${afterReload}`);

console.log('\n--- ERRORS ---');
console.log(errors.length ? errors.slice(0, 15).join('\n') : 'none');
await browser.close();
