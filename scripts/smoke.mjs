// headless 冒烟测试：控制台错误、页面导航、FPS、校核 Worker、截图
// 用法：node scripts/smoke.mjs
import puppeteer from "puppeteer-core";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = "http://localhost:5199/";
const PAGES = ["street", "library", "layout", "preview", "pollution", "compare"];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: [
    "--window-size=1600,900",
    
    
    "--ignore-gpu-blocklist","--enable-gpu",
    "--enable-webgl",
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 900 });

const errors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
});
page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 45000 });
await sleep(7000);

// WebGL 上下文检查
const glInfo = await page.evaluate(() => {
  const c = document.querySelector("#render-canvas");
  const gl = c.getContext("webgl2") || c.getContext("webgl");
  return gl ? { vendor: gl.getParameter(gl.VERSION), renderer: gl.getParameter(gl.RENDERER) } : null;
});
console.log("WebGL:", JSON.stringify(glInfo));

// 逐页导航
for (const pid of PAGES) {
  await page.evaluate((id) => {
    const items = [...document.querySelectorAll(".nav-item")];
    const target = items.find((el) => el.textContent.includes(id === "street" ? "街区" : id === "library" ? "灯具库" : id === "layout" ? "布灯" : id === "preview" ? "夜景" : id === "pollution" ? "校核" : "对比"));
    target?.click();
  }, pid);
  await sleep(1500);
  const title = await page.$eval(".panel-title", (el) => el.textContent).catch(() => "(无标题)");
  console.log(`页面 ${pid}: ${title}`);
  await page.screenshot({ path: `scripts/shot-${pid}.png` });
}

// 回到布灯页检查灯具数，再去校核页跑一次分析
await page.evaluate(() => [...document.querySelectorAll(".nav-item")].find((el) => el.textContent.includes("布灯"))?.click());
await sleep(1000);
const lampCount = await page.$eval("#hud", (el) => el.textContent);
console.log("HUD:", lampCount);

await page.evaluate(() => [...document.querySelectorAll(".nav-item")].find((el) => el.textContent.includes("校核"))?.click());
await sleep(1000);
await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("运行校核"))?.click());
await sleep(8000);
const status = await page.evaluate(() => document.querySelector(".card .muted")?.textContent ?? "");
const stats = await page.evaluate(() => [...document.querySelectorAll(".stat .v")].map((el) => el.textContent));
console.log("校核状态:", status);
console.log("校核指标:", JSON.stringify(stats));
await page.screenshot({ path: "scripts/shot-pollution-done.png" });

// FPS
const fps = await page.$eval("#fps-badge", (el) => el.textContent).catch(() => "无 FPS 徽章");
console.log("FPS:", fps);

console.log("\n==== 控制台/页面错误 ====");
if (errors.length === 0) console.log("无错误 ✔");
else errors.forEach((e, i) => console.log(`${i + 1}. ${e}`));

await browser.close();
process.exit(errors.length ? 1 : 0);
