// 页面1: 街区模型 —— 楼栋编辑(层数/材质/反射率/住户窗)
import * as BABYLON from '@babylonjs/core';
import { App, Page } from '../app';
import { h, row, button, slider, selectEl, checkbox, numberInput, textInput } from '../ui/dom';
import { BuildingSpec } from '../types';
import { MATERIAL_LABEL } from '../scene/district';
import { defaultDistrict } from '../store/seed';

export function createDistrictPage(app: App): Page {
  const el = h('div');
  let observer: BABYLON.Observer<BABYLON.PointerInfo> | null = null;
  let selectedId: string | null = null;

  const render = () => {
    el.innerHTML = '';
    el.append(h('h3', {}, '街区模型'));
    el.append(h('div', { class: 'hint' },
      `${app.district.buildings.length} 栋楼 · 街道宽 ${app.district.streetWidth}m · 点击场景中的楼栋或下方列表进行选择`));

    // 重新生成
    const seedInput = h('input', { type: 'number', value: app.district.seed, style: 'width:70px' }) as HTMLInputElement;
    el.append(row(
      h('label', {}, '随机种子'),
      seedInput,
      button('重新生成街区', () => {
        app.district = defaultDistrict(parseInt(seedInput.value) || 1);
        selectedId = null;
        app.rebuildDistrict();
        render();
      }, 'act ghost'),
    ));

    // 楼栋列表
    const list = h('div', { class: 'list' });
    for (const b of app.district.buildings) {
      const item = h('div', { class: 'item' + (b.id === selectedId ? ' sel' : '') },
        h('span', {}, b.name),
        h('span', { class: 'sub' }, `${b.floors}层 ${MATERIAL_LABEL[b.material]}${b.residential ? ' 住宅' : ''}`));
      item.addEventListener('click', () => { selectedId = b.id; render(); });
      list.append(item);
    }
    el.append(list);

    const b = app.district.buildings.find((x) => x.id === selectedId);
    if (!b) return;

    el.append(h('h4', {}, `编辑: ${b.name}`));
    el.append(textInput('名称', b.name, (v) => { b.name = v; app.schedulePersist(); render(); }));
    el.append(numberInput('层数', b.floors, (v) => {
      b.floors = Math.max(1, Math.round(v));
      app.rebuildDistrict(); render();
    }));
    el.append(numberInput('层高 (m)', b.floorHeight, (v) => {
      b.floorHeight = Math.max(2, v);
      app.rebuildDistrict(); render();
    }, 0.1));
    el.append(selectEl('立面材质',
      (Object.keys(MATERIAL_LABEL) as BuildingSpec['material'][]).map((k) => [k, MATERIAL_LABEL[k]]),
      b.material, (v) => {
        b.material = v as BuildingSpec['material'];
        b.albedo = v === 'stone' ? 0.45 : v === 'glass' ? 0.18 : 0.65;
        app.rebuildDistrict(); render();
      }));
    el.append(slider('反射率', 0.05, 0.9, 0.01, b.albedo, (v) => {
      b.albedo = v;
      app.rebuildDistrict();
    }));
    el.append(slider('开窗率', 0.1, 1, 0.05, b.windowRatio, (v) => {
      b.windowRatio = v;
      app.rebuildDistrict();
    }));
    el.append(checkbox('住宅楼(窗户计入住户窗照度校核)', b.residential, (v) => {
      b.residential = v;
      app.rebuildDistrict(); render();
    }));
    el.append(h('div', { class: 'hint' }, '住户窗在场景中以暖色显示; 超限校核后标红。'));
  };

  return {
    el,
    activate() {
      app.setViewpoint('top');
      render();
      observer = app.scene.onPointerObservable.add((pi) => {
        if (pi.type !== BABYLON.PointerEventTypes.POINTERPICK) return;
        const mesh = pi.pickInfo?.pickedMesh;
        const bid = mesh?.metadata?.buildingId;
        if (bid) { selectedId = bid; render(); }
      });
    },
    deactivate() {
      if (observer) app.scene.onPointerObservable.remove(observer);
      observer = null;
    },
  };
}
