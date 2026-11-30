import { chromium } from 'playwright';
const b = await chromium.launch({ channel:'chrome' });
const p = await (await b.newContext({ viewport:{width:1200,height:900} })).newPage();
const errs = [];
p.on('pageerror', e=>errs.push(e.message));
await p.goto('file:///D:/work/biaozhu/userFeedBack/task-data/17715/workspace/.artefact/delivery.html', { waitUntil:'networkidle' });
await p.waitForTimeout(1200);
const stat = await p.evaluate(()=>{
  const imgs = [...document.querySelectorAll('img')];
  return { imgs: imgs.length, broken: imgs.filter(i=>!i.complete||i.naturalWidth===0).length, height: document.body.scrollHeight };
});
console.log('stat:', JSON.stringify(stat), 'errors:', errs.length);
await p.screenshot({ path:'.artefact/preview_top.png' });
await b.close();
