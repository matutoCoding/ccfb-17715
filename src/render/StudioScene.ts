// StudioScene：Babylon 渲染主控。绑定自写光照着色器，管理发光体纹理、灯具网格与交互
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import type { PointerInfo } from '@babylonjs/core/Events/pointerEvents';
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents';
import { LIGHT_FRAGMENT, LIGHT_VERTEX, GLOW_FRAGMENT, GLOW_VERTEX } from './shaders';
import { buildEmitterTextures, buildPhotometryAtlas, updateEmitterTextures, EmitterTextures } from './texturePack';
import { buildBlockMeshes, BuildingMeshes, materialColor, reflectanceOf } from './meshBuilder';
import { PhotometryCache, expandEmitters } from '../core/emitter';
import { buildFacades } from '../core/geometry';
import type { PlacementDef, PointEmitter, Scheme, WindowResult } from '../core/types';
import { FIXTURE_LABEL } from '../core/types';
import { cctToRgb } from '../core/math3d';

export interface StudioCallbacks {
  onSelectPlacement?: (id: string | null) => void;
}

interface FixtureVisual {
  body: Mesh;
  handle: Mesh;
  glow: ShaderMaterial;
}

export class StudioScene {
  engine: Engine;
  scene: Scene;
  camera: ArcRotateCamera;
  private cache = new PhotometryCache();
  private scheme!: Scheme;
  private facadeMats: ShaderMaterial[] = [];
  private emitterTex: EmitterTextures | null = null;
  private fixtureVisuals = new Map<string, FixtureVisual>();
  private buildingMeshes: BuildingMeshes[] = [];
  private atlasOffsets: number[] = [];
  private heatmap = false;
  private maxLux = 100;
  private selectedId: string | null = null;
  private cb: StudioCallbacks;
  private timeS: number | undefined;
  private redMat: StandardMaterial;
  private baseWinMat: StandardMaterial;

  constructor(canvas: HTMLCanvasElement, cb: StudioCallbacks = {}) {
    this.cb = cb;
    this.engine = new Engine(canvas, true, { stencil: true, antialias: true, preserveDrawingBuffer: true }, true);
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.03, 0.04, 0.07, 1);
    this.camera = new ArcRotateCamera('cam', -Math.PI / 2, Math.PI / 3, 90, new Vector3(70, 18, 0), this.scene);
    this.camera.attachControl(canvas, true);
    this.camera.lowerRadiusLimit = 8;
    this.camera.upperRadiusLimit = 320;
    this.camera.upperBetaLimit = Math.PI / 2.05;
    this.camera.wheelDeltaPercentage = 0.01;
    this.camera.minZ = 0.1;
    this.camera.maxZ = 1200;

    this.baseWinMat = new StandardMaterial('win-base', this.scene);
    this.baseWinMat.emissiveColor = new Color3(0.5, 0.42, 0.28);
    this.baseWinMat.disableLighting = true;
    this.redMat = new StandardMaterial('win-red', this.scene);
    this.redMat.emissiveColor = new Color3(1, 0.08, 0.05);
    this.redMat.disableLighting = true;

    this.setupPointer();
    window.addEventListener('resize', this.onResize);
  }

  private onResize = (): void => this.engine.resize();

  /** 载入或切换方案：重建建筑网格与着色器 */
  loadScheme(scheme: Scheme): void {
    this.scheme = scheme;
    this.cache = new PhotometryCache();
    scheme.fixtures.forEach((f) => this.cache.get(f));
    this.disposeDynamic();

    const built = buildBlockMeshes(this.scene, scheme.block);
    this.buildingMeshes = built.buildingMeshes;

    const photos = this.cache.all();
    const { atlas, offsets } = buildPhotometryAtlas(this.engine, photos);
    this.atlasOffsets = offsets;

    this.facadeMats = [];
    for (const bm of this.buildingMeshes) {
      for (const fm of bm.facadeMeshes) {
        const kind = bm.building.materials[fm.edge.index] ?? 'paint';
        const mat = new ShaderMaterial(
          `lightmat-${bm.building.id}-${fm.edge.index}`,
          this.scene,
          { vertexSource: LIGHT_VERTEX, fragmentSource: LIGHT_FRAGMENT },
          {
            attributes: ['position', 'normal'],
            uniforms: ['world', 'viewProjection', 'emitterCount', 'albedo', 'reflectance', 'ambient', 'heatmap', 'maxLux'],
            samplers: ['emitterT0', 'emitterT1', 'emitterT2', 'emitterT3', 'emitterT4', 'photometryAtlas'],
            needAlphaBlending: false,
          },
        );
        const col = materialColor(kind);
        mat.setVector3('albedo', new Vector3(col.r, col.g, col.b));
        mat.setFloat('reflectance', reflectanceOf(bm.building, fm.edge.index));
        mat.setFloat('ambient', 0.04);
        mat.setFloat('heatmap', this.heatmap ? 1 : 0);
        mat.setFloat('maxLux', this.maxLux);
        mat.setTexture('photometryAtlas', atlas);
        fm.mesh.material = mat;
        this.facadeMats.push(mat);
      }
    }
    this.rebuildFixtureMeshes();
    this.updateEmitters();
  }

  private lastTimeUpdate = -1;
  setTime(t: number | undefined): void {
    this.timeS = t;
    // 节流：发光体重算+纹理上传有成本，时间相近（<30ms）时跳过，播放更顺滑
    if (t !== undefined && this.lastTimeUpdate >= 0 && Math.abs((t - this.lastTimeUpdate) * 1000) < 30) return;
    this.lastTimeUpdate = t ?? -1;
    this.updateEmitters();
  }

  setHeatmap(on: boolean, maxLux = this.maxLux): void {
    this.heatmap = on;
    this.maxLux = maxLux;
    for (const m of this.facadeMats) {
      m.setFloat('heatmap', on ? 1 : 0);
      m.setFloat('maxLux', maxLux);
    }
  }

  /** 展开发光体并刷新数据纹理 + 灯具发光强度（优先就地更新，避免每帧重建 GL 纹理） */
  private updateEmitters(): void {
    if (!this.scheme) return;
    const facades = buildFacades(this.scheme.block);
    const emitters = expandEmitters(this.scheme, facades, this.cache, this.timeS !== undefined ? { timeS: this.timeS } : {});
    const vScale = 1 / Math.max(1, this.cache.all().length);

    let inPlace = false;
    if (this.emitterTex) {
      inPlace = updateEmitterTextures(this.emitterTex, this.engine, emitters, this.atlasOffsets, vScale);
    }
    if (!inPlace) {
      const tex = buildEmitterTextures(this.engine, emitters, this.atlasOffsets, vScale);
      this.emitterTex?.dispose();
      this.emitterTex = tex;
      for (const mat of this.facadeMats) {
        mat.setTexture('emitterT0', tex.t0);
        mat.setTexture('emitterT1', tex.t1);
        mat.setTexture('emitterT2', tex.t2);
        mat.setTexture('emitterT3', tex.t3);
        mat.setTexture('emitterT4', tex.t4);
        mat.setFloat('emitterCount', emitters.length);
      }
    }
    const fluxByPlacement = new Map<string, number>();
    for (const e of emitters) fluxByPlacement.set(e.placementId, (fluxByPlacement.get(e.placementId) ?? 0) + e.fluxLm);
    for (const [pid, vis] of this.fixtureVisuals) {
      vis.glow.setFloat('intensity', Math.min(2, (fluxByPlacement.get(pid) ?? 0) / 4000));
    }
  }

  private rebuildFixtureMeshes(): void {
    for (const vis of this.fixtureVisuals.values()) {
      vis.body.dispose();
      vis.handle.dispose();
    }
    this.fixtureVisuals.clear();
    const fxMap = new Map(this.scheme.fixtures.map((f) => [f.id, f]));
    for (const p of this.scheme.placements) {
      const fx = fxMap.get(p.fixtureId);
      if (!fx) continue;
      const color = fx.useRgb ? fx.rgb : cctToRgb(fx.cctK);
      const body = MeshBuilder.CreateSphere(`fx-${p.id}`, { diameter: 0.55, segments: 8 }, this.scene);
      body.position = new Vector3(p.position[0], p.position[1], p.position[2]);
      const glow = new ShaderMaterial(
        `glow-${p.id}`,
        this.scene,
        { vertexSource: GLOW_VERTEX, fragmentSource: GLOW_FRAGMENT },
        { attributes: ['position'], uniforms: ['world', 'viewProjection', 'glowColor', 'intensity'] },
      );
      glow.setVector3('glowColor', new Vector3(color[0], color[1], color[2]));
      glow.setFloat('intensity', p.dimmer);
      body.material = glow;
      body.metadata = { placementId: p.id, kind: 'body', label: FIXTURE_LABEL[fx.kind] };

      const dir = new Vector3(p.aim[0] - p.position[0], p.aim[1] - p.position[1], p.aim[2] - p.position[2]);
      const len = Math.max(0.5, dir.length());
      const handle = MeshBuilder.CreateCylinder(`aim-${p.id}`, { height: len, diameter: 0.12, tessellation: 8 }, this.scene);
      handle.position = new Vector3((p.position[0] + p.aim[0]) / 2, (p.position[1] + p.aim[1]) / 2, (p.position[2] + p.aim[2]) / 2);
      handle.rotationQuaternion = quaternionFromY(dir.normalize());
      const hmat = new StandardMaterial(`hm-${p.id}`, this.scene);
      hmat.emissiveColor = new Color3(1, 0.8, 0.2);
      hmat.disableLighting = true;
      handle.material = hmat;
      handle.metadata = { placementId: p.id, kind: 'aim' };

      this.fixtureVisuals.set(p.id, { body, handle, glow });
    }
  }

  setView(mode: 'street' | 'far' | 'top'): void {
    if (mode === 'far') {
      this.camera.setTarget(new Vector3(70, 14, 0));
      this.camera.alpha = -Math.PI / 2;
      this.camera.beta = Math.PI / 3.2;
      this.camera.radius = 170;
    } else if (mode === 'top') {
      this.camera.setTarget(new Vector3(70, 0, 0));
      this.camera.alpha = -Math.PI / 2;
      this.camera.beta = 0.12;
      this.camera.radius = 150;
    } else {
      this.camera.setTarget(new Vector3(70, 6, 0));
      this.camera.alpha = -Math.PI / 2;
      this.camera.beta = Math.PI / 2.2;
      this.camera.radius = 45;
    }
  }

  private setupPointer(): void {
    this.scene.onPointerObservable.add((info: PointerInfo) => {
      if (info.type !== PointerEventTypes.POINTERTAP) return;
      const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY, (m) => !!m.metadata?.placementId);
      if (pick?.hit && pick.pickedMesh?.metadata) {
        this.selectedId = (pick.pickedMesh.metadata as { placementId: string }).placementId;
        this.cb.onSelectPlacement?.(this.selectedId);
      } else {
        this.selectedId = null;
        this.cb.onSelectPlacement?.(null);
      }
    });
  }

  getSelected(): string | null {
    return this.selectedId;
  }

  updatePlacementAim(id: string, aim: PlacementDef['aim']): void {
    const p = this.scheme.placements.find((x) => x.id === id);
    if (!p) return;
    p.aim = aim;
    this.rebuildFixtureMeshes();
    this.updateEmitters();
  }

  updatePlacementPosition(id: string, pos: PlacementDef['position']): void {
    const p = this.scheme.placements.find((x) => x.id === id);
    if (!p) return;
    p.position = pos;
    this.rebuildFixtureMeshes();
    this.updateEmitters();
  }

  /** 窗户校核标红：超标窗切换红色材质，其余恢复基础材质（复用两个材质，无逐窗新建） */
  applyWindowResults(results: WindowResult[]): void {
    const exceed = new Set(results.filter((r) => r.exceed).map((r) => r.windowId));
    for (const bm of this.buildingMeshes) {
      bm.windowMesh.instances?.forEach((inst) => {
        const wid = (inst.metadata as { windowId: string }).windowId;
        inst.material = exceed.has(wid) ? this.redMat : this.baseWinMat;
      });
    }
  }

  getScene(): Scene {
    return this.scene;
  }

  runRenderLoop(): void {
    this.engine.runRenderLoop(() => this.scene.render());
  }

  fps(): number {
    return this.engine.getFps();
  }

  private disposeDynamic(): void {
    for (const vis of this.fixtureVisuals.values()) {
      vis.body.dispose();
      vis.handle.dispose();
    }
    this.fixtureVisuals.clear();
    this.scene.meshes
      .filter((m) => m.name.startsWith('body-') || m.name.startsWith('facade-') || m.name.startsWith('win') || m.name === 'ground')
      .forEach((m) => m.dispose());
    this.facadeMats = [];
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.engine.stopRenderLoop();
    this.engine.dispose();
  }
}

/** 让默认沿本地 +Y 的圆柱对准世界方向 dir */
function quaternionFromY(dir: Vector3): Quaternion {
  const up = new Vector3(0, 1, 0);
  const axis = Vector3.Cross(up, dir);
  if (axis.lengthSquared() < 1e-8) {
    // 平行或反平行
    return dir.y >= 0 ? Quaternion.Identity() : new Quaternion(1, 0, 0, 0);
  }
  axis.normalize();
  const angle = Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(up, dir))));
  return Quaternion.RotationAxis(axis, angle);
}
