// 街区模型页：建筑轮廓/层数信息、立面材质与反射率编辑、住户窗标注
import { appState, toast } from '../appState';
import { mountViewport, ViewportHandle } from '../viewport';
import { DEFAULT_REFLECTANCE, FacadeMaterial, MATERIAL_LABEL } from '../../core/types';
import { buildFacades } from '../../core/geometry';

const MATERIALS: FacadeMaterial[] = ['stone', 'glass', 'paint'];

export function renderBlockPage(root: HTMLElement): void {
  const scheme = appState.scheme;
  if (!scheme) {
    root.innerHTML = '<div class="empty">无方案</div>';
    return;
  }
  root.innerHTML = `
    <div class="split">
      <div class="sidebar">
        <div class="panel-section">
          <h3>街区概况</h3>
          <div class="metric-grid">
            <div class="metric"><div class="value">${scheme.block.buildings.length}</div><div class="label">建筑栋数</div></div>
            <div class="metric"><div class="value">${scheme.block.buildings.reduce((s, b) => s + b.windows.length, 0)}</div><div class="label">住户窗户</div></div>
          </div>
          <p class="hint">建筑由地面轮廓按层数 × 层高挤出。每条边（立面）可独立设置材质与反射率，住户窗逐扇标注参与校核。</p>
        </div>
        <div class="panel-section">
          <h3>建筑列表</h3>
          <div class="list" id="building-list">
            ${scheme.block.buildings
              .map(
                (b, i) => `
              <div class="list-item ${appState.selectedBuildingId === b.id ? 'selected' : ''}" data-bid="${b.id}">
                <div>${b.name} <span class="tag">${b.floors} 层 / ${(b.floors * b.floorHeight).toFixed(0)}m</span></div>
                <div class="meta">窗 ${b.windows.length} 扇 · 轮廓 ${b.footprint.length} 边</div>
              </div>`,
              )
              .join('')}
          </div>
        </div>
        <div class="panel-section" id="facade-editor"></div>
      </div>
      <div class="viewport" id="block-viewport"></div>
    </div>
  `;

  let handle: ViewportHandle | null = null;
  const vpEl = root.querySelector('#block-viewport') as HTMLElement;
  handle = mountViewport(vpEl);
  handle.studio.setView('far');

  root.querySelector('#building-list')!.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest('[data-bid]') as HTMLElement | null;
    if (!item) return;
    appState.selectedBuildingId = item.dataset.bid ?? null;
    renderFacadeEditor(root, () => remountViewport(root, handle!));
    root.querySelectorAll('#building-list .list-item').forEach((el) => el.classList.toggle('selected', (el as HTMLElement).dataset.bid === appState.selectedBuildingId));
  });

  if (appState.selectedBuildingId) renderFacadeEditor(root, () => remountViewport(root, handle!));

  // 卸载
  const observer = new MutationObserver(() => {
    if (!document.body.contains(root) && handle) {
      handle.dispose();
      handle = null;
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function remountViewport(root: HTMLElement, old: ViewportHandle): ViewportHandle {
  old.dispose();
  const vp = root.querySelector('#block-viewport') as HTMLElement;
  const h = mountViewport(vp);
  h.studio.setView('far');
  return h;
}

function renderFacadeEditor(root: HTMLElement, onChanged: () => void): void {
  const scheme = appState.scheme;
  const host = root.querySelector('#facade-editor') as HTMLElement;
  const b = scheme?.block.buildings.find((x) => x.id === appState.selectedBuildingId);
  if (!b || !scheme) {
    host.innerHTML = '';
    return;
  }
  const facades = buildFacades(scheme.block).get(b.id)!;
  host.innerHTML = `
    <h3>${b.name} · 立面材质</h3>
    ${facades
      .map((e) => {
        const mat = b.materials[e.index] ?? 'paint';
        const rho = b.reflectance[e.index] ?? DEFAULT_REFLECTANCE[mat];
        return `
        <div class="field" style="border:1px solid var(--border);border-radius:6px;padding:9px;margin-bottom:8px;">
          <label>立面 ${e.index + 1}（宽 ${e.width.toFixed(1)}m × 高 ${e.height.toFixed(1)}m）</label>
          <div class="field-row">
            <div class="field">
              <select data-facade="${e.index}" data-key="material">
                ${MATERIALS.map((m) => `<option value="${m}" ${m === mat ? 'selected' : ''}>${MATERIAL_LABEL[m]}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>反射率 ρ</label>
              <input type="number" step="0.01" min="0.02" max="0.95" value="${rho}" data-facade="${e.index}" data-key="reflectance" />
            </div>
          </div>
        </div>`;
      })
      .join('')}
    <p class="hint">反射率影响立面亮度 L = E·ρ/π；玻璃幕墙默认低反射，涂料默认高反射。</p>
  `;

  host.querySelectorAll<HTMLSelectElement | HTMLInputElement>('select, input').forEach((el) => {
    el.addEventListener('change', () => {
      const fi = Number((el as HTMLElement).dataset.facade);
      const key = (el as HTMLElement).dataset.key;
      appState.mutate((s) => {
        const bb = s.block.buildings.find((x) => x.id === b.id)!;
        if (key === 'material') {
          const m = (el as HTMLSelectElement).value as FacadeMaterial;
          bb.materials[fi] = m;
          bb.reflectance[fi] = DEFAULT_REFLECTANCE[m];
        } else {
          bb.reflectance[fi] = Math.min(0.95, Math.max(0.02, Number((el as HTMLInputElement).value)));
        }
      });
      toast('材质已更新，重新载入视口');
      onChanged();
    });
  });
}
