// 布灯设计页：沿立面自动阵列、单点摆放、瞄准方向编辑、选中灯具联动
import { appState, toast } from '../appState';
import { mountViewport, ViewportHandle } from '../viewport';
import { buildFacades, pointOnFacade } from '../../core/geometry';
import { FIXTURE_LABEL, PlacementDef } from '../../core/types';

export function renderLayoutPage(root: HTMLElement): void {
  const scheme = appState.scheme;
  if (!scheme) return;
  root.innerHTML = `
    <div class="split">
      <div class="sidebar">
        <div class="panel-section">
          <h3>布置方式</h3>
          <div class="field">
            <label>选择灯具</label>
            <select id="lay-fx">${scheme.fixtures.map((f) => `<option value="${f.id}">${f.name}（${FIXTURE_LABEL[f.kind]}）</option>`).join('')}</select>
          </div>
          <div class="field"><label>目标建筑</label>
            <select id="lay-building">${scheme.block.buildings.map((b) => `<option value="${b.id}">${b.name}</option>`).join('')}</select>
          </div>
          <div class="field"><label>立面（边序号）</label><select id="lay-facade"></select></div>
          <div class="field-row">
            <div class="field"><label>灯具数量</label><input id="lay-count" type="number" min="1" value="4" /></div>
            <div class="field"><label>边距 m</label><input id="lay-margin" type="number" step="0.1" value="1" /></div>
          </div>
          <div class="field-row">
            <div class="field"><label>安装高度 m</label><input id="lay-height" type="number" step="0.1" value="0.4" /></div>
            <div class="field"><label>离墙距离 m</label><input id="lay-offset" type="number" step="0.1" value="0.6" /></div>
          </div>
          <div class="field"><label>调光 0..1</label><input id="lay-dimmer" type="number" step="0.05" min="0" max="1" value="0.9" /></div>
          <button class="btn primary" id="lay-array" style="width:100%;">沿立面自动排灯</button>
        </div>
        <div class="panel-section">
          <h3>单点摆放</h3>
          <p class="hint">在 3D 视口点击灯具球体可选中；也可在下方手动输入坐标与瞄准点。</p>
          <button class="btn" id="lay-single" style="width:100%;">在所选立面中心放一盏</button>
        </div>
        <div class="panel-section">
          <h3>已布置灯具（${scheme.placements.length}）</h3>
          <div class="list" id="lay-list" style="max-height:260px;overflow:auto;"></div>
        </div>
        <div class="panel-section" id="lay-editor"></div>
      </div>
      <div class="viewport" id="lay-viewport"></div>
    </div>
  `;

  const handle = mountViewport(root.querySelector('#lay-viewport') as HTMLElement, (id) => {
    appState.selectPlacement(id);
    drawList();
    drawEditor(root, handle);
  });
  handle.studio.setView('far');

  const buildingSel = root.querySelector('#lay-building') as HTMLSelectElement;
  const facadeSel = root.querySelector('#lay-facade') as HTMLSelectElement;
  const fillFacades = (): void => {
    const b = scheme.block.buildings.find((x) => x.id === buildingSel.value)!;
    const edges = buildFacades(scheme.block).get(b.id)!;
    facadeSel.innerHTML = edges.map((e) => `<option value="${e.index}">立面 ${e.index + 1}（${e.width.toFixed(1)}m）</option>`).join('');
  };
  fillFacades();
  buildingSel.addEventListener('change', fillFacades);

  const drawList = (): void => {
    const list = root.querySelector('#lay-list') as HTMLElement;
    list.innerHTML = scheme.placements
      .map((p) => {
        const fx = scheme.fixtures.find((f) => f.id === p.fixtureId);
        return `<div class="list-item ${appState.selectedPlacementId === p.id ? 'selected' : ''}" data-pid="${p.id}">
          <div>${fx?.name ?? p.fixtureId} ${p.array ? '<span class="tag">阵列×' + p.array.count + '</span>' : '<span class="tag">单点</span>'}</div>
          <div class="meta">${p.id} · 调光 ${p.dimmer}</div>
        </div>`;
      })
      .join('');
  };
  drawList();

  root.querySelector('#lay-list')!.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest('[data-pid]') as HTMLElement | null;
    if (!item) return;
    appState.selectPlacement(item.dataset.pid!);
    drawList();
    drawEditor(root, handle);
  });

  root.querySelector('#lay-array')!.addEventListener('click', () => {
    const fxId = (root.querySelector('#lay-fx') as HTMLSelectElement).value;
    const buildingId = buildingSel.value;
    const facadeIndex = Number(facadeSel.value);
    const count = Number((root.querySelector('#lay-count') as HTMLInputElement).value);
    const margin = Number((root.querySelector('#lay-margin') as HTMLInputElement).value);
    const height = Number((root.querySelector('#lay-height') as HTMLInputElement).value);
    const offset = Number((root.querySelector('#lay-offset') as HTMLInputElement).value);
    const dimmer = Number((root.querySelector('#lay-dimmer') as HTMLInputElement).value);
    const b = scheme.block.buildings.find((x) => x.id === buildingId)!;
    const edge = buildFacades(scheme.block).get(buildingId)![facadeIndex];
    const base = pointOnFacade(edge, edge.width / 2, height);
    const pos: [number, number, number] = [base[0] + edge.normal[0] * offset, height, base[2] + edge.normal[2] * offset];
    const aim: [number, number, number] = [base[0] + edge.dir[0] * 0, b.floors * b.floorHeight * 0.55, base[2] + edge.dir[2] * 0];
    const groupId = 'g-flood';
    if (!scheme.groups.some((g) => g.id === groupId)) scheme.groups.push({ id: groupId, name: '立面投光' });
    appState.mutate((s) => {
      s.placements.push({
        id: `P-${Date.now()}`, fixtureId: fxId, position: pos, aim, axis: [1, 0, 0], dimmer, groupId,
        array: { buildingId, facadeIndex, spacingM: 3, marginM: margin, count, heightM: height, offsetM: offset },
      });
    });
    handle.studio.loadScheme(appState.scheme!);
    drawList();
    toast(`已在 ${b.name} 立面 ${facadeIndex + 1} 阵列 ${count} 盏`);
  });

  root.querySelector('#lay-single')!.addEventListener('click', () => {
    const fxId = (root.querySelector('#lay-fx') as HTMLSelectElement).value;
    const buildingId = buildingSel.value;
    const facadeIndex = Number(facadeSel.value);
    const b = scheme.block.buildings.find((x) => x.id === buildingId)!;
    const edge = buildFacades(scheme.block).get(buildingId)![facadeIndex];
    const mid = pointOnFacade(edge, edge.width / 2, 1.5);
    const pos: [number, number, number] = [mid[0] + edge.normal[0], 1.5, mid[2] + edge.normal[2]];
    const aim: [number, number, number] = [mid[0], b.floors * b.floorHeight * 0.5, mid[2]];
    appState.mutate((s) => {
      s.placements.push({ id: `P-${Date.now()}`, fixtureId: fxId, position: pos, aim, axis: [1, 0, 0], dimmer: 0.9, groupId: 'g-flood' });
    });
    handle.studio.loadScheme(appState.scheme!);
    drawList();
    toast('已单点放置一盏灯');
  });

  if (appState.selectedPlacementId) drawEditor(root, handle);
}

function drawEditor(root: HTMLElement, handle: ViewportHandle): void {
  const scheme = appState.scheme;
  const host = root.querySelector('#lay-editor') as HTMLElement;
  const p = scheme?.placements.find((x) => x.id === appState.selectedPlacementId);
  if (!p || !scheme) {
    host.innerHTML = '';
    return;
  }
  const fx = scheme.fixtures.find((f) => f.id === p.fixtureId);
  host.innerHTML = `
    <h3>选中：${fx?.name ?? ''}</h3>
    <div class="field-row">
      <div class="field"><label>位置 X</label><input id="p-px" type="number" step="0.1" value="${p.position[0].toFixed(2)}" /></div>
      <div class="field"><label>Y</label><input id="p-py" type="number" step="0.1" value="${p.position[1].toFixed(2)}" /></div>
      <div class="field"><label>Z</label><input id="p-pz" type="number" step="0.1" value="${p.position[2].toFixed(2)}" /></div>
    </div>
    <div class="field-row">
      <div class="field"><label>瞄准 X</label><input id="p-ax" type="number" step="0.1" value="${p.aim[0].toFixed(2)}" /></div>
      <div class="field"><label>Y</label><input id="p-ay" type="number" step="0.1" value="${p.aim[1].toFixed(2)}" /></div>
      <div class="field"><label>Z</label><input id="p-az" type="number" step="0.1" value="${p.aim[2].toFixed(2)}" /></div>
    </div>
    <div class="field"><label>调光</label><input id="p-dim" type="number" step="0.05" min="0" max="1" value="${p.dimmer}" /></div>
    <div class="field"><label>分组</label>
      <select id="p-group">${scheme.groups.map((g) => `<option value="${g.id}" ${g.id === p.groupId ? 'selected' : ''}>${g.name}</option>`).join('')}</select>
    </div>
    <div class="toolbar">
      <button class="btn danger small" id="p-del">删除该灯具</button>
    </div>
  `;
  const readVec = (prefix: 'p' | 'a'): [number, number, number] => [
    Number((root.querySelector(`#p-${prefix}x`) as HTMLInputElement).value),
    Number((root.querySelector(`#p-${prefix}y`) as HTMLInputElement).value),
    Number((root.querySelector(`#p-${prefix}z`) as HTMLInputElement).value),
  ];
  const apply = (): void => {
    const next: PlacementDef = { ...p, position: readVec('p'), aim: readVec('a'), dimmer: Number((root.querySelector('#p-dim') as HTMLInputElement).value), groupId: (root.querySelector('#p-group') as HTMLSelectElement).value };
    appState.mutate((s) => {
      const idx = s.placements.findIndex((x) => x.id === p.id);
      if (idx >= 0) s.placements[idx] = next;
    });
    handle.studio.loadScheme(appState.scheme!);
  };
  ['#p-px', '#p-py', '#p-pz', '#p-ax', '#p-ay', '#p-az', '#p-dim', '#p-group'].forEach((sel) =>
    root.querySelector(sel)!.addEventListener('change', apply),
  );
  root.querySelector('#p-del')!.addEventListener('click', () => {
    appState.mutate((s) => {
      s.placements = s.placements.filter((x) => x.id !== p.id);
    });
    appState.selectPlacement(null);
    handle.studio.loadScheme(appState.scheme!);
    host.innerHTML = '';
    toast('已删除灯具');
  });
}
