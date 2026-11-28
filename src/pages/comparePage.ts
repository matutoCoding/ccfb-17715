// 页面6: 方案对比 —— 双视口并排渲染 + 指标对比
import * as BABYLON from '@babylonjs/core';
import { App, Page, CheckReport } from '../app';
import { h, row, button, selectEl, checkbox } from '../ui/dom';
import { GpuLights } from '../scene/gpuLights';
import { buildDistrict, BuiltDistrict } from '../scene/district';
import { buildEmitters } from '../core/illum';
import { Scheme } from '../types';
import { fmt } from '../core/util';

const LAYER_B = 0x20000000;

export function createComparePage(app: App): Page {
  const el = h('div');
  let gpuB: GpuLights | null = null;
  let builtB: BuiltDistrict | null = null;
  let camB: BABYLON.ArcRotateCamera | null = null;
  let syncCam = true;
  let idA = '__current__';
  let idB = '';
  let syncObserver: BABYLON.Observer<BABYLON.Scene> | null = null;

  const schemeOptions = (): [string, string][] => [
    ['__current__', `当前方案 (${app.scheme.name})`],
    ...app.savedSchemes.map((s): [string, string] => [s.id, s.name]),
  ];

  const getScheme = (id: string): Scheme => {
    if (id === '__current__') return app.scheme;
    return app.savedSchemes.find((s) => s.id === id) ?? app.scheme;
  };

  const setup = () => {
    teardown();
    const schemeB = getScheme(idB);
    gpuB = new GpuLights(app.scene);
    gpuB.setDefs(app.defs);
    gpuB.setEmitters(buildEmitters(schemeB.lights, app.defs));
    builtB = buildDistrict(app.scene, app.district, gpuB, { layerMask: LAYER_B });
    for (const r of builtB.receivers) {
      const idx = gpuB.assignMesh(r.center, r.radius);
      const arr = new Array(48).fill(0);
      idx.forEach((v, i) => { arr[i] = v; });
      r.mat.setFloats('uIdx', arr);
      r.mat.setInt('uCount', idx.length);
      r.mat.setFloat('uExposure', app.exposure);
    }
    camB = new BABYLON.ArcRotateCamera('camB', -Math.PI / 2 - 0.5, 1.15, 280,
      new BABYLON.Vector3(0, 18, 0), app.scene);
    camB.layerMask = LAYER_B;
    camB.viewport = new BABYLON.Viewport(0.5, 0, 0.5, 1);
    camB.minZ = 0.5;
    camB.maxZ = 2000;

    app.camera.viewport = new BABYLON.Viewport(0, 0, 0.5, 1);
    app.camera.alpha = -Math.PI / 2 - 0.5;
    app.camera.beta = 1.15;
    app.camera.radius = 280;
    app.camera.target.set(0, 18, 0);
    app.scene.activeCameras = [app.camera, camB];
    app.viz.setEnabled(false);

    syncObserver = app.scene.onBeforeRenderObservable.add(() => {
      if (syncCam && camB) {
        camB.alpha = app.camera.alpha;
        camB.beta = app.camera.beta;
        camB.radius = app.camera.radius;
        camB.target.copyFrom(app.camera.target);
      }
    });
  };

  const teardown = () => {
    if (syncObserver) { app.scene.onBeforeRenderObservable.remove(syncObserver); syncObserver = null; }
    if (builtB) { builtB.dispose(); builtB = null; }
    if (gpuB) { gpuB.dispose(); gpuB = null; }
    if (camB) { camB.dispose(); camB = null; }
    app.camera.viewport = new BABYLON.Viewport(0, 0, 1, 1);
    app.scene.activeCameras = [];
    app.viz.setEnabled(true);
  };

  const metricRows = (a: CheckReport, b: CheckReport): [string, string, string][] => [
    ['灯具数量', `${a.lightCount}`, `${b.lightCount}`],
    ['总功率 (W)', fmt(a.totalPower, 0), fmt(b.totalPower, 0)],
    ['超限住户窗 (扇)', `${a.overCount}`, `${b.overCount}`],
    ['最大窗照度 (lx)', fmt(a.maxEv, 2), fmt(b.maxEv, 2)],
    ['射向天空', fmt(a.spill.sky * 100, 1) + '%', fmt(b.spill.sky * 100, 1) + '%'],
    ['溢散到非目标楼', fmt(a.spill.other * 100, 1) + '%', fmt(b.spill.other * 100, 1) + '%'],
    ['有效利用(目标楼)', fmt(a.spill.target * 100, 1) + '%', fmt(b.spill.target * 100, 1) + '%'],
    ['路面平均亮度 (cd/m²)', fmt(a.roadLum, 2), fmt(b.roadLum, 2)],
    ['眩光 TI 最大 (%)', fmt(Math.max(...a.ti, 0), 1), fmt(Math.max(...b.ti, 0), 1)],
  ];

  const render = () => {
    el.innerHTML = '';
    el.append(h('h3', {}, '方案对比'));
    el.append(h('div', { class: 'hint' }, '左屏方案A / 右屏方案B, 拖动左屏视角可同步。'));

    el.append(selectEl('方案 A', schemeOptions(), idA, (v) => { idA = v; render(); }));
    el.append(selectEl('方案 B', schemeOptions(), idB, (v) => { idB = v; setup(); render(); }));
    el.append(checkbox('同步视角', syncCam, (v) => { syncCam = v; }));

    if (app.savedSchemes.length === 0) {
      el.append(h('div', { class: 'hint' }, '还没有保存的方案快照。'));
    }
    el.append(row(
      button('把当前方案存为快照', () => {
        app.saveSchemeSnapshot();
        if (!idB) idB = app.savedSchemes[app.savedSchemes.length - 1]?.id ?? '';
        setup();
        render();
      }, 'act ghost'),
      button('删除选中快照', () => {
        if (idB && idB !== '__current__') {
          app.deleteScheme(idB);
          idB = app.savedSchemes[0]?.id ?? '';
          setup();
          render();
        }
      }, 'act warn'),
    ));

    const a = app.computeReport(getScheme(idA));
    const b = app.computeReport(getScheme(idB));
    const table = h('table', { class: 'data' });
    table.append(h('tr', {}, h('th', {}, '指标'), h('th', {}, 'A'), h('th', {}, 'B')));
    for (const [label, va, vb] of metricRows(a, b)) {
      table.append(h('tr', {}, h('td', {}, label), h('td', {}, va), h('td', {}, vb)));
    }
    el.append(h('h4', {}, '指标对比'));
    el.append(table);
  };

  return {
    el,
    activate() {
      if (!idB) idB = app.savedSchemes[0]?.id ?? '__current__';
      setup();
      render();
    },
    deactivate() {
      teardown();
    },
  };
}
