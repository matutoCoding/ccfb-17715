// 冒烟测试: 加载应用, 遍历六个页面, 跑精度自测, 采集控制台错误与 FPS
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:4173';
const shots = 'smoke-shots';

async function main() {
  const browser = await chromium.launch({ args: ['--use-angle=default'] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(4000);

  const navLabels = ['街区模型', '灯具库', '布灯设计', '夜景预览', '光污染校核', '方案对比'];
  for (const label of navLabels) {
    await page.click(`#nav button:has-text("${label}")`);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${shots}/${label}.png` });
    console.log(`page ok: ${label}`);
  }

  // 精度自测
  await page.click('#nav button:has-text("光污染校核")');
  await page.click('button:has-text("运行精度自测")');
  await page.waitForTimeout(4000);
  const acc = await page.textContent('#panel pre');
  console.log('accuracy:', acc);

  // 夜景 FPS
  await page.click('#nav button:has-text("夜景预览")');
  await page.waitForTimeout(3000);
  const fps = await page.evaluate(() => {
    const el = document.querySelector('#panel .hint:last-of-type');
    return el?.textContent ?? '';
  });
  console.log('fps info:', fps);
  await page.screenshot({ path: `${shots}/夜景-final.png` });

  console.log('console errors:', errors.length ? errors : '(none)');
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
