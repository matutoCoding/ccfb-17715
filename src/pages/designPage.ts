// 页面3: 布灯设计 —— 单个摆放 / 沿立面自动排布 / 拖拽瞄准 / 分组调色
import * as BABYLON from '@babylonjs/core';
import { App, Page } from '../app';
import { h, row, button, slider, selectEl, seg, colorInput, numberInput } from '../ui/dom';
import { PlacedLight } from '../types';
import { KIND_LABEL } from '../core/iesGen';
import { quatFromAxis, norm, sub, V } from '../core/illum';
import { uid, rgbToHex, hexToRgb } from '../core/util';
import { buildingFacades } from '../scene/district';
import { MAX_LIGHTS } from '../scene/gpuLights';

type Mode = 'select' | 'place' | 'auto';

export function createDesignPage(app: App): Page {
  const el = h('div');
  let mode: Mode = 'select';
  let currentDefId = app.defs[0]?.id ?? '';
  let mountH = 0.4;
  let offset = 2.0;
  let aimRatio = 0.7;
  let spacing = 4;
  let autoLine: 'bottom' | 'top' = 'bottom';
  let selectedLightId: string | null = null;
  let observer: BABYLON.Observer<BABYLON.PointerInfo> | null = null;
  let downPos: { x: number; y: number } | null = null;
  let gizmoDragging = false;
  const gizmoObservers: BABYLON.Observer<unknown>[] = [];

  const trackGizmoDrag = () => {
    for (const g of [app.gizmos.gizmos.positionGizmo, app.gizmos.gizmos.rotationGizmo]) {
      if (!g) continue;
      gizmoObservers.push(g.onDragStartObservable.add(() => { gizmoDragging = true; }));
      gizmoObservers.push(g.onDragEndObservable.add(() => {
        setTimeout(() => { gizmoDragging = false; }, 0);
      }));
    }
  };

  const groups = (): string[] => [...new Set(app.scheme.lights.map((l) => l.group))];

  const addLight = (l: PlacedLight) => {
    app.scheme.lights.push(l);
    app.rebuildLighting();
    render();
  };

  const placeAt = (point: BABYLON.Vector3, normal: BABYLON.Vector3, buildingId?: string) => {
    const def = app.defs.find((d) => d.id === currentDefId);
    if (!def) return;
    const pos: [number, number, number] = [
      point.x + normal.x * offset,
      Math.max(0.15, mountH),
      point.z + normal.z * offset,
    ];
    const b = app.district.buildings.find((x) => x.id === buildingId);
    const h = b ? b.floors * b.floorHeight : 10;
    const aim = V(point.x, Math.min(h * aimRatio, h), point.z);
    const axis = norm(sub(aim, V(pos[0], pos[1], pos[2])));
    addLight({
      id: uid(), defId: def.id, position: pos, quaternion: quatFromAxis(axis),
      colorTempK: 3000, rgb: [1, 0.75, 0.4], useRgb: false, dimmer: 1,
      group: '泛光', targetBuildingId: buildingId,
    });
  };

  const autoArrange = (buildingId: string) => {
    const b = app.district.buildings.find((x) => x.id === buildingId);
    const def = app.defs.find((d) => d.id === currentDefId);
    if (!b || !def) return;
    const hgt = b.floors * b.floorHeight;
    const f = buildingFacades(b)[0]; // 朝街立面
    const n = Math.max(2, Math.floor(f.width / spacing));
    for (let i = 0; i < n; i++) {
      const along = -f.width / 2 + ((i + 0.5) / n) * f.width;
      const wx = f.nx === 0 ? f.cx + along : f.cx;
      const wz = f.nx === 0 ? f.cz : f.cz + along;
      const y = autoLine === 'bottom' ? mountH : hgt + 0.15;
      const pos: [number, number, number] = [
        wx + f.nx * offset, y, wz + f.nz * offset,
      ];
      let axis;
      if (autoLine === 'bottom') {
        axis = norm(sub(V(wx, hgt * aimRatio, wz), V(pos[0], pos[1], pos[2])));
      } else {
        axis = norm(V(f.nx * 1, 0.5, f.nz * 1)); // 顶部线条灯略向上朝外
      }
      app.scheme.lights.push({
        id: uid(), defId: def.id, position: pos, quaternion: quatFromAxis(axis),
        colorTempK: 3000, rgb: [1, 0.75, 0.4], useRgb: false, dimmer: 1,
        group: autoLine === 'bottom' ? '洗墙' : '轮廓', targetBuildingId: b.id,
      });
    }
    app.rebuildLighting();
    render();
  };

  const render = () => {
    el.innerHTML = '';
    el.append(h('h3', {}, '布灯设计'));

    el.append(seg([['select', '选择/拖拽'], ['place', '单个布置'], ['auto', '沿立面排布']], mode, (v) => {
      mode = v as Mode;
      app.gizmos.positionGizmoEnabled = mode === 'select';
      app.gizmos.rotationGizmoEnabled = mode === 'select';
      if (mode !== 'select') app.selectLightGizmo(null);
      render();
    }));
    el.append(h('div', { class: 'hint' },
      mode === 'select' ? '点击灯具选中, 用移动/旋转手柄调整位置与瞄准方向。'
        : mode === 'place' ? '点击建筑立面, 在离墙指定距离处布置一盏灯并自动瞄准。'
        : '选择楼栋, 沿朝街立面的底部或顶部自动排布一排灯。'));

    el.append(selectEl('灯具型号',
      app.defs.map((d) => [d.id, `${d.name} (${KIND_LABEL[d.kind]})`] as [string, string]),
      currentDefId, (v) => { currentDefId = v; }));

    if (mode === 'place') {
      el.append(slider('安装高度 m', 0.15, 30, 0.05, mountH, (v) => { mountH = v; }));
      el.append(slider('离墙距离 m', 0.2, 20, 0.1, offset, (v) => { offset = v; }));
      el.append(slider('瞄准高度比', 0.1, 1, 0.05, aimRatio, (v) => { aimRatio = v; }));
    }
    if (mode === 'auto') {
      el.append(selectEl('排布位置', [['bottom', '立面底部(洗墙)'], ['top', '屋顶轮廓(线条)']], autoLine,
        (v) => { autoLine = v as 'bottom' | 'top'; }));
      el.append(slider('间距 m', 1, 10, 0.5, spacing, (v) => { spacing = v; }));
      if (autoLine === 'bottom') {
        el.append(slider('离墙距离 m', 0.2, 20, 0.1, offset, (v) => { offset = v; }));
        el.append(slider('瞄准高度比', 0.1, 1, 0.05, aimRatio, (v) => { aimRatio = v; }));
      }
      el.append(selectEl('目标楼栋',
        app.district.buildings.map((b) => [b.id, b.name] as [string, string]),
        app.district.buildings[0]?.id ?? '', () => {}));
      const sel = el.querySelector('select:last-of-type') as HTMLSelectElement | null;
      el.append(row(button('生成一排灯', () => {
        const bid = sel?.value ?? app.district.buildings[0]?.id;
        if (bid) autoArrange(bid);
      })));
    }

    // 灯具列表
    el.append(h('h4', {}, `已布置 ${app.scheme.lights.length} 盏`));
    if (app.emitters.length > MAX_LIGHTS) {
      el.append(h('div', { class: 'hint', style: 'color:#ff9b7b' },
        `发射器总数 ${app.emitters.length} 超过 GPU 上限 ${MAX_LIGHTS}, 超出部分不参与夜景渲染(CPU 校核仍计入)`));
    }
    const list = h('div', { class: 'list' });
    const defById = new Map(app.defs.map((d) => [d.id, d]));
    app.scheme.lights.forEach((l, i) => {
      const d = defById.get(l.defId);
      const item = h('div', { class: 'item' + (l.id === selectedLightId ? ' sel' : '') },
        h('span', {}, `#${i + 1} ${d?.name ?? '?'}`),
        h('span', { class: 'sub' }, `${l.group} ${(l.dimmer * 100).toFixed(0)}%`));
      item.addEventListener('click', () => {
        selectedLightId = l.id;
        app.selectLightGizmo(l.id);
        mode = 'select';
        app.gizmos.positionGizmoEnabled = true;
        app.gizmos.rotationGizmoEnabled = true;
        render();
      });
      list.append(item);
    });
    el.append(list);

    const l = app.scheme.lights.find((x) => x.id === selectedLightId);
    if (l) {
      el.append(h('h4', {}, '选中灯具'));
      el.append(slider('调光', 0, 1, 0.01, l.dimmer, (v) => { l.dimmer = v; app.rebuildLighting(); }));
      el.append(selectEl('分组', [...new Set([...groups(), '泛光', '洗墙', '轮廓'])].map((g) => [g, g]),
        l.group, (v) => { l.group = v; app.rebuildLighting(); render(); }));
      el.append(seg([['cct', '色温'], ['rgb', 'RGB']], l.useRgb ? 'rgb' : 'cct', (v) => {
        l.useRgb = v === 'rgb';
        app.rebuildLighting(); render();
      }));
      if (l.useRgb) {
        el.append(colorInput('颜色', rgbToHex(l.rgb), (hex) => {
          l.rgb = hexToRgb(hex);
          app.rebuildLighting();
        }));
      } else {
        el.append(slider('色温 K', 1800, 6500, 100, l.colorTempK, (v) => {
          l.colorTempK = v;
          app.rebuildLighting();
        }, 0));
      }
      el.append(row(
        button('复制', () => {
          const copy: PlacedLight = JSON.parse(JSON.stringify(l));
          copy.id = uid();
          copy.position = [copy.position[0] + 2, copy.position[1], copy.position[2]];
          app.scheme.lights.push(copy);
          app.rebuildLighting(); render();
        }, 'act ghost'),
        button('删除', () => {
          app.scheme.lights = app.scheme.lights.filter((x) => x.id !== l.id);
          selectedLightId = null;
          app.selectLightGizmo(null);
          app.rebuildLighting(); render();
        }, 'act warn'),
      ));
    }

    el.append(h('hr'));
    el.append(row(
      button('清空全部灯具', () => {
        if (!confirm('确定清空当前方案的所有灯具?')) return;
        app.scheme.lights = [];
        selectedLightId = null;
        app.selectLightGizmo(null);
        app.rebuildLighting(); render();
      }, 'act warn'),
    ));
  };

  return {
    el,
    activate() {
      app.gizmos.positionGizmoEnabled = mode === 'select';
      app.gizmos.rotationGizmoEnabled = mode === 'select';
      trackGizmoDrag();
      render();
      observer = app.scene.onPointerObservable.add((pi) => {
        if (pi.type === BABYLON.PointerEventTypes.POINTERDOWN) {
          downPos = { x: app.scene.pointerX, y: app.scene.pointerY };
          return;
        }
        if (pi.type !== BABYLON.PointerEventTypes.POINTERUP || !downPos) return;
        const moved = Math.abs(app.scene.pointerX - downPos.x) + Math.abs(app.scene.pointerY - downPos.y);
        downPos = null;
        if (moved > 5) return;
        const dragging = gizmoDragging;
        if (dragging) return;
        const pick = app.scene.pick(app.scene.pointerX, app.scene.pointerY);
        if (!pick?.hit || !pick.pickedMesh) return;
        const mesh = pick.pickedMesh;
        if (mesh.metadata?.lightId) {
          selectedLightId = mesh.metadata.lightId;
          mode = 'select';
          app.gizmos.positionGizmoEnabled = true;
          app.gizmos.rotationGizmoEnabled = true;
          app.selectLightGizmo(selectedLightId);
          render();
          return;
        }
        if (mode === 'place' && pick.pickedPoint) {
          const n = pick.getNormal(true) ?? BABYLON.Vector3.Up();
          placeAt(pick.pickedPoint, n, mesh.metadata?.buildingId);
        }
      });
    },
    deactivate() {
      if (observer) app.scene.onPointerObservable.remove(observer);
      observer = null;
      for (const g of [app.gizmos.gizmos.positionGizmo, app.gizmos.gizmos.rotationGizmo]) {
        if (!g) continue;
        for (const ob of gizmoObservers) {
          g.onDragStartObservable.remove(ob);
          g.onDragEndObservable.remove(ob);
        }
      }
      gizmoObservers.length = 0;
      app.gizmos.positionGizmoEnabled = false;
      app.gizmos.rotationGizmoEnabled = false;
      app.selectLightGizmo(null);
    },
  };
}
