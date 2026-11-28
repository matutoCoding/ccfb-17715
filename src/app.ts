// 应用主框架: 引擎/场景/状态/页面切换/持久化/节目播放
import * as BABYLON from '@babylonjs/core';
import { DistrictSpec, LuminaireDef, Scheme, PlacedLight } from './types';
import { parseIES, kelvinToRgb } from './core/photometry';
import {
  Emitter, DynMult, buildEmitters, WindowPoint,
  illuminanceScalar, spillAnalysis, glareTI, avgRoadLuminance,
  buildingAABBs, Observer, V,
} from './core/illum';
import { GpuLights } from './scene/gpuLights';
import { buildDistrict, BuiltDistrict } from './scene/district';
import { LuminaireViz } from './scene/lumViz';
import { registerShaders } from './scene/shaders';
import { DB } from './store/db';
import { defaultDistrict, defaultScheme } from './store/seed';
import { defaultLuminaires } from './core/iesGen';
import { uid } from './core/util';

export interface Page {
  el: HTMLElement;
  activate(): void;
  deactivate(): void;
}

export interface CheckReport {
  windows: { id: string; building: string; ev: number; over: boolean }[];
  overCount: number;
  maxEv: number;
  spill: { sky: number; other: number; ground: number; target: number };
  ti: number[];
  roadLum: number;
  totalPower: number;
  lightCount: number;
}

const PAGES: [string, string][] = [
  ['district', '街区模型'],
  ['library', '灯具库'],
  ['design', '布灯设计'],
  ['preview', '夜景预览'],
  ['check', '光污染校核'],
  ['compare', '方案对比'],
];

export class App {
  canvas: HTMLCanvasElement;
  engine: BABYLON.Engine;
  scene!: BABYLON.Scene;
  camera!: BABYLON.ArcRotateCamera;
  db = new DB();

  district!: DistrictSpec;
  defs: LuminaireDef[] = [];
  scheme!: Scheme;
  savedSchemes: Scheme[] = [];

  gpu!: GpuLights;
  built!: BuiltDistrict;
  viz!: LuminaireViz;
  gizmos!: BABYLON.GizmoManager;
  emitters: Emitter[] = [];

  exposure = 1.2;
  falseColor = false;
  showTime = 0;
  showPlaying = false;

  pageName = '';
  page: Page | null = null;
  private pageFactories = new Map<string, (app: App) => Page>();
  private navEl: HTMLElement;
  private panelEl: HTMLElement;
  private statusEl: HTMLElement;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFrameTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.engine = new BABYLON.Engine(canvas, true, { stencil: true });
    this.navEl = document.getElementById('nav')!;
    this.panelEl = document.getElementById('panel')!;
    this.statusEl = document.getElementById('statusbar')!;
  }

  registerPage(name: string, factory: (app: App) => Page): void {
    this.pageFactories.set(name, factory);
  }

  async init(): Promise<void> {
    registerShaders();
    await this.db.open();

    // 载入或播种
    const seeded = await this.db.get<boolean>('seeded');
    if (seeded) {
      this.district = (await this.db.get<DistrictSpec>('district'))!;
      this.defs = (await this.db.get<LuminaireDef[]>('defs'))!;
      this.scheme = (await this.db.get<Scheme>('scheme'))!;
      this.savedSchemes = (await this.db.get<Scheme[]>('schemes')) ?? [];
    } else {
      this.district = defaultDistrict(7);
      this.defs = defaultLuminaires();
      this.scheme = defaultScheme(this.defs, this.district);
      this.savedSchemes = [];
      await this.persistNow();
      await this.db.set('seeded', true);
    }
    this.rebuildWebs();

    // 场景
    this.scene = new BABYLON.Scene(this.engine);
    this.scene.clearColor = new BABYLON.Color4(0.015, 0.02, 0.045, 1);
    this.camera = new BABYLON.ArcRotateCamera('cam', -Math.PI / 2, 1.25, 120, new BABYLON.Vector3(0, 12, 0), this.scene);
    this.camera.attachControl(this.canvas, true);
    this.camera.wheelDeltaPercentage = 0.01;
    this.camera.panningSensibility = 80;
    this.camera.minZ = 0.5;
    this.camera.maxZ = 2000;
    this.camera.lowerRadiusLimit = 5;
    this.camera.upperRadiusLimit = 600;

    this.gpu = new GpuLights(this.scene);
    this.gpu.setDefs(this.defs);
    this.built = buildDistrict(this.scene, this.district, this.gpu);
    this.viz = new LuminaireViz(this.scene);
    this.gizmos = new BABYLON.GizmoManager(this.scene);
    this.gizmos.positionGizmoEnabled = false;
    this.gizmos.rotationGizmoEnabled = false;
    this.gizmos.usePointerToAttachGizmos = false;
    this.hookGizmoDragEnd();

    this.rebuildLighting();

    // 导航
    this.navEl.append(Object.assign(document.createElement('span'), {
      className: 'brand', textContent: '泛光照明设计 · 光污染校核',
    }));
    for (const [key, label] of PAGES) {
      const btn = document.createElement('button');
      btn.textContent = label;
      btn.dataset.page = key;
      btn.addEventListener('click', () => this.setPage(key));
      this.navEl.append(btn);
    }

    this.lastFrameTime = performance.now();
    this.engine.runRenderLoop(this.renderLoopFn);
    window.addEventListener('resize', () => this.engine.resize());

    this.setPage('district');
  }

  private renderLoopFn = (): void => {
    const now = performance.now();
    const dt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    if (this.showPlaying && this.scheme.show.duration > 0) {
      this.showTime = (this.showTime + dt) % this.scheme.show.duration;
      this.applyShowFrame();
    }
    this.scene.render();
  };

  pauseLoop(): void {
    this.engine.stopRenderLoop();
  }

  resumeLoop(): void {
    this.lastFrameTime = performance.now();
    this.engine.runRenderLoop(this.renderLoopFn);
  }

  rebuildWebs(): void {
    for (const d of this.defs) d.web = parseIES(d.iesText);
  }

  webs() { return this.defs.map((d) => d.web!); }

  rebuildDistrict(): void {
    this.built.dispose();
    this.built = buildDistrict(this.scene, this.district, this.gpu);
    this.assignMeshLights();
    this.schedulePersist();
  }

  rebuildLighting(): void {
    const dyn = this.showTime > 0 || this.showPlaying ? this.dynMultipliers(this.showTime) : undefined;
    this.emitters = buildEmitters(this.scheme.lights, this.defs, dyn);
    this.gpu.setEmitters(this.emitters);
    this.assignMeshLights();
    this.viz.refresh(this.scheme.lights, (l) => (l.useRgb ? l.rgb : kelvinToRgb(l.colorTempK)));
    this.schedulePersist();
  }

  assignMeshLights(): void {
    for (const r of this.built.receivers) {
      const idx = this.gpu.assignMesh(r.center, r.radius);
      const arr = new Array(48).fill(0);
      idx.forEach((v, i) => { arr[i] = v; });
      r.mat.setFloats('uIdx', arr);
      r.mat.setInt('uCount', idx.length);
      r.mat.setFloat('uExposure', this.exposure);
      r.mat.setFloat('uMode', this.falseColor ? 1 : 0);
    }
  }

  setExposure(v: number): void {
    this.exposure = v;
    for (const r of this.built.receivers) r.mat.setFloat('uExposure', v);
  }

  setFalseColor(on: boolean): void {
    this.falseColor = on;
    for (const r of this.built.receivers) r.mat.setFloat('uMode', on ? 1 : 0);
  }

  // ---------- 灯光节目 ----------

  dynMultipliers(t: number): Map<string, DynMult> {
    const map = new Map<string, DynMult>();
    const groups = new Map<string, PlacedLight[]>();
    for (const l of this.scheme.lights) {
      const arr = groups.get(l.group) ?? [];
      arr.push(l);
      groups.set(l.group, arr);
    }
    for (const track of this.scheme.show.tracks) {
      const members = groups.get(track.group);
      if (!members || track.keyframes.length === 0) continue;
      const kfs = [...track.keyframes].sort((a, b) => a.t - b.t);
      const dur = this.scheme.show.duration || 1;
      const sample = (time: number): DynMult => {
        const tt = ((time % dur) + dur) % dur;
        let a = kfs[0], b = kfs[kfs.length - 1];
        for (let i = 0; i < kfs.length; i++) {
          const k0 = kfs[i], k1 = kfs[(i + 1) % kfs.length];
          const t1 = i === kfs.length - 1 ? dur : k1.t;
          if (tt >= k0.t && tt <= t1) { a = k0; b = k1; break; }
        }
        const t1 = b === kfs[kfs.length - 1] && a === b ? dur : b.t;
        const span = Math.max(1e-6, t1 - a.t);
        const f = Math.min(1, Math.max(0, (tt - a.t) / span));
        return {
          color: [
            a.color[0] + (b.color[0] - a.color[0]) * f,
            a.color[1] + (b.color[1] - a.color[1]) * f,
            a.color[2] + (b.color[2] - a.color[2]) * f,
          ],
          intensity: a.intensity + (b.intensity - a.intensity) * f,
        };
      };
      members.forEach((l, i) => {
        if (track.effect === 'static') {
          map.set(l.id, sample(track.keyframes[0].t));
        } else if (track.effect === 'gradient') {
          map.set(l.id, sample(t * track.speed));
        } else {
          // flow: 沿 x 方向相位偏移
          map.set(l.id, sample(t * track.speed + l.position[0] * 0.06 + i * 0.02));
        }
      });
    }
    return map;
  }

  applyShowFrame(): void {
    const dyn = this.dynMultipliers(this.showTime);
    this.emitters = buildEmitters(this.scheme.lights, this.defs, dyn);
    this.gpu.setEmitters(this.emitters);
  }

  // ---------- 校核计算 ----------

  computeReport(scheme: Scheme): CheckReport {
    const emitters = buildEmitters(scheme.lights, this.defs);
    const webs = this.webs();
    const limit = scheme.windowEvLimit;
    const bName = new Map(this.district.buildings.map((b) => [b.id, b.name]));
    const windows = this.built.windows
      .filter((w) => w.residential)
      .map((w) => {
        const ev = illuminanceScalar(w.pos, w.normal, emitters, webs);
        return { id: w.id, building: bName.get(w.buildingId) ?? w.buildingId, ev, over: ev > limit };
      });
    windows.sort((a, b) => b.ev - a.ev);
    const spill = spillAnalysis(emitters, webs, buildingAABBs(this.district));
    const roadLum = avgRoadLuminance(emitters, webs, this.district.streetWidth);
    const observers: Observer[] = [
      { pos: V(0, 1.6, 0), look: V(1, 0, 0) },
      { pos: V(-70, 1.6, 0), look: V(1, 0, 0) },
      { pos: V(70, 1.6, 0), look: V(-1, 0, 0) },
    ];
    const ti = glareTI(observers, emitters, webs, roadLum);
    const defById = new Map(this.defs.map((d) => [d.id, d]));
    const totalPower = scheme.lights.reduce((s, l) => s + (defById.get(l.defId)?.powerW ?? 0) * l.dimmer, 0);
    return {
      windows,
      overCount: windows.filter((w) => w.over).length,
      maxEv: windows.length ? windows[0].ev : 0,
      spill: {
        sky: spill.total ? spill.sky / spill.total : 0,
        other: spill.total ? spill.other / spill.total : 0,
        ground: spill.total ? spill.ground / spill.total : 0,
        target: spill.total ? spill.target / spill.total : 0,
      },
      ti, roadLum, totalPower,
      lightCount: scheme.lights.length,
    };
  }

  flagOverWindows(report: CheckReport | null): void {
    if (!report) {
      this.built.setWindowFlags(null);
      return;
    }
    this.built.setWindowFlags(new Set(report.windows.filter((w) => w.over).map((w) => w.id)));
  }

  // ---------- 相机预设 ----------

  setViewpoint(kind: 'street' | 'far' | 'top'): void {
    const cam = this.camera;
    if (kind === 'street') {
      // 街道内人视高度, 沿街看
      cam.target.set(20, 3, 0); cam.alpha = Math.PI; cam.beta = 1.52; cam.radius = 60;
    } else if (kind === 'far') {
      cam.target.set(0, 18, 0); cam.alpha = -Math.PI / 2 - 0.5; cam.beta = 1.15; cam.radius = 280;
    } else {
      cam.target.set(0, 0, 0); cam.alpha = -Math.PI / 2; cam.beta = 0.15; cam.radius = 260;
    }
  }

  // ---------- 页面 ----------

  setPage(name: string): void {
    if (this.page) this.page.deactivate();
    this.pageName = name;
    for (const btn of this.navEl.querySelectorAll('button')) {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.page === name);
    }
    this.panelEl.innerHTML = '';
    const factory = this.pageFactories.get(name);
    if (factory) {
      this.page = factory(this);
      this.panelEl.append(this.page.el);
      this.page.activate();
    }
    this.updateStatus();
  }

  statusExtra = '';
  updateStatus(): void {
    const fps = this.engine.getFps().toFixed(0);
    this.statusEl.innerHTML =
      `<span>方案 <b>${this.scheme.name}</b></span>` +
      `<span>灯具 <b>${this.scheme.lights.length}</b> 盏 (发射器 ${this.emitters.length})</span>` +
      `<span>楼栋 <b>${this.district.buildings.length}</b></span>` +
      `<span>FPS <b>${fps}</b></span>` +
      (this.statusExtra ? `<span>${this.statusExtra}</span>` : '');
  }

  // ---------- 持久化 ----------

  schedulePersist(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this.persistNow(), 600);
    this.updateStatus();
  }

  async persistNow(): Promise<void> {
    const defs = this.defs.map((d) => ({ ...d, web: undefined }));
    await this.db.set('district', this.district);
    await this.db.set('defs', defs);
    await this.db.set('scheme', this.scheme);
    await this.db.set('schemes', this.savedSchemes);
  }

  saveSchemeSnapshot(name?: string): void {
    const snap: Scheme = JSON.parse(JSON.stringify(this.scheme));
    snap.id = uid();
    snap.name = name ?? `${this.scheme.name} 副本`;
    snap.updatedAt = Date.now();
    this.savedSchemes.push(snap);
    this.schedulePersist();
  }

  loadScheme(id: string): void {
    const s = this.savedSchemes.find((x) => x.id === id);
    if (!s) return;
    this.scheme = JSON.parse(JSON.stringify(s));
    this.showTime = 0;
    this.rebuildLighting();
    this.updateStatus();
  }

  deleteScheme(id: string): void {
    this.savedSchemes = this.savedSchemes.filter((x) => x.id !== id);
    this.schedulePersist();
  }

  private hookGizmoDragEnd(): void {
    const sync = () => {
      const mesh = this.gizmos.attachedMesh;
      if (!mesh?.metadata?.lightId) return;
      const l = this.scheme.lights.find((x) => x.id === mesh.metadata.lightId);
      if (!l) return;
      l.position = [mesh.position.x, mesh.position.y, mesh.position.z];
      const q = mesh.rotationQuaternion ?? BABYLON.Quaternion.Identity();
      l.quaternion = [q.x, q.y, q.z, q.w];
      this.rebuildLighting();
    };
    this.gizmos.onAttachedToMeshObservable.add((mesh) => {
      if (this.gizmos.gizmos.positionGizmo) {
        this.gizmos.gizmos.positionGizmo.onDragEndObservable.add(sync);
      }
      if (this.gizmos.gizmos.rotationGizmo) {
        this.gizmos.gizmos.rotationGizmo.onDragEndObservable.add(sync);
      }
    });
  }

  selectLightGizmo(lightId: string | null): void {
    if (!lightId) {
      this.gizmos.attachToMesh(null);
      return;
    }
    const mesh = this.viz.meshes.get(lightId);
    if (mesh) this.gizmos.attachToMesh(mesh);
  }
}
