// 页面2: 灯具库 —— 投光/洗墙/线条/点光源, IES 导入, 配光曲线
import { App, Page } from '../app';
import { h, row, button, selectEl, numberInput, textInput } from '../ui/dom';
import { LuminaireDef, LuminaireKind } from '../types';
import { KIND_LABEL, makeDef } from '../core/iesGen';
import { parseIES, sampleWeb, totalFlux } from '../core/photometry';

function drawPhotometricCurve(canvas: HTMLCanvasElement, def: LuminaireDef): void {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#0d1220';
  ctx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = 14, R = H - 28;
  const web = def.web!;
  let imax = 0;
  for (let g = 0; g <= web.maxGamma; g += 2) imax = Math.max(imax, sampleWeb(web, g, 0));
  if (imax <= 0) return;
  ctx.strokeStyle = '#232a38';
  for (const rr of [0.33, 0.66, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, R * rr, 0, Math.PI);
    ctx.stroke();
  }
  // 两个 C 面: C=0 实线, C=90 虚线
  const draw = (cAngle: number, color: string, dash: number[]) => {
    ctx.strokeStyle = color;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (let g = 0; g <= web.maxGamma; g += 1) {
      const i = sampleWeb(web, g, cAngle) / imax;
      const a = (g / 180) * Math.PI;
      const x = cx + Math.sin(a) * i * R;
      const y = cy + Math.cos(a) * i * R;
      if (g === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };
  draw(0, '#7fb4ff', []);
  draw(90, '#ffb47f', [4, 3]);
}

export function createLibraryPage(app: App): Page {
  const el = h('div');
  let selectedId: string | null = app.defs[0]?.id ?? null;

  const render = () => {
    el.innerHTML = '';
    el.append(h('h3', {}, '灯具库'));
    el.append(h('div', { class: 'hint' }, '配光以 IES 文件为准; 修改参数后场景中所有引用灯具即时更新。'));

    const list = h('div', { class: 'list' });
    for (const d of app.defs) {
      const item = h('div', { class: 'item' + (d.id === selectedId ? ' sel' : '') },
        h('span', {}, d.name),
        h('span', { class: 'sub' }, `${KIND_LABEL[d.kind]} ${d.ratedLumens}lm ${d.powerW}W`));
      item.addEventListener('click', () => { selectedId = d.id; render(); });
      list.append(item);
    }
    el.append(list);

    // 新建 / 导入
    let newKind: LuminaireKind = 'flood';
    el.append(row(
      selectEl('类型', (Object.keys(KIND_LABEL) as LuminaireKind[]).map((k) => [k, KIND_LABEL[k]]),
        newKind, (v) => { newKind = v as LuminaireKind; }),
      button('新建灯具', () => {
        const d = makeDef(newKind);
        app.defs.push(d);
        app.gpu.setDefs(app.defs);
        app.rebuildLighting();
        selectedId = d.id;
        render();
      }, 'act ghost'),
    ));
    const fileInput = h('input', { type: 'file', accept: '.ies,.IES', style: 'display:none' }) as HTMLInputElement;
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try {
        const text = await f.text();
        const web = parseIES(text);
        const d: LuminaireDef = {
          id: Math.random().toString(36).slice(2, 10),
          name: f.name.replace(/\.ies$/i, ''),
          kind: 'flood',
          ratedLumens: Math.round(totalFlux(web)),
          powerW: web.inputWatts || 0,
          iesText: text,
          emitters: 1, length: 0,
        };
        app.defs.push(d);
        app.rebuildWebs();
        app.gpu.setDefs(app.defs);
        app.rebuildLighting();
        selectedId = d.id;
        render();
      } catch (err) {
        alert(`IES 解析失败: ${err}`);
      }
    });
    el.append(row(button('导入 IES 配光文件…', () => fileInput.click(), 'act'), fileInput));

    const d = app.defs.find((x) => x.id === selectedId);
    if (!d) return;
    el.append(h('h4', {}, `编辑: ${d.name}`));
    el.append(textInput('名称', d.name, (v) => { d.name = v; app.schedulePersist(); render(); }));
    el.append(numberInput('额定光通量 lm', d.ratedLumens, (v) => {
      d.ratedLumens = Math.max(1, v);
      app.rebuildLighting();
    }, 100));
    el.append(numberInput('功率 W', d.powerW, (v) => { d.powerW = Math.max(0, v); app.schedulePersist(); }, 1));
    if (d.kind === 'linear') {
      el.append(numberInput('长度 m', d.length, (v) => { d.length = Math.max(0.1, v); app.rebuildLighting(); }, 0.1));
      el.append(numberInput('虚拟点源数', d.emitters, (v) => {
        d.emitters = Math.max(1, Math.min(16, Math.round(v)));
        app.rebuildLighting();
      }));
    }
    const canvas = h('canvas', { width: 300, height: 170, style: 'width:100%;border:1px solid #232a38;border-radius:6px' }) as HTMLCanvasElement;
    el.append(h('h4', {}, '配光曲线 (蓝: C0面 橙: C90面)'));
    el.append(canvas);
    drawPhotometricCurve(canvas, d);
    const web = d.web!;
    el.append(h('div', { class: 'hint' },
      `最大光强 ${Math.round(sampleWeb(web, 0, 0))} cd · 实测总通量 ${Math.round(totalFlux(web))} lm · γ范围 0-${web.maxGamma}°`));
    el.append(row(button('删除该灯具', () => {
      const used = app.scheme.lights.filter((l) => l.defId === d.id).length;
      if (used > 0 && !confirm(`场景中有 ${used} 盏灯引用, 删除后这些灯也会移除, 继续?`)) return;
      app.scheme.lights = app.scheme.lights.filter((l) => l.defId !== d.id);
      app.defs = app.defs.filter((x) => x.id !== d.id);
      app.gpu.setDefs(app.defs);
      app.rebuildLighting();
      selectedId = app.defs[0]?.id ?? null;
      render();
    }, 'act warn')));
  };

  return {
    el,
    activate() { render(); },
    deactivate() {},
  };
}
