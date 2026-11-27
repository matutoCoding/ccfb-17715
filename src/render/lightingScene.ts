// Babylon 场景管理：建筑挤出、窗面、灯具 gizmo、自定义着色材质
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3, Color3, Color4 } from "@babylonjs/core/Maths/math";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { FacadeFragment, FacadeVertex } from "./shaders";
import { PhotometricAtlas } from "./photometricAtlas";
import { LightDataTexture } from "./lightDataTexture";
import { buildingHeight, facadeGeoms, pointOnFacade } from "../core/geometry";
import { store } from "../data/store";
import type {
  BuildingDef,
  LuminaireDef,
  PhotometricData,
  PlacementDef,
  Scheme,
  StreetDef,
  Vec3,
} from "../core/types";

const MAX_LIGHTS = 512;
const MATERIAL_COLORS: Record<string, [number, number, number]> = {
  stone: [0.62, 0.58, 0.52],
  glass: [0.22, 0.34, 0.42],
  paint: [0.82, 0.8, 0.74],
};

export interface SceneCallbacks {
  onPickPlacement?: (id: string | null) => void;
  onMovePlacement?: (id: string, position: Vec3, aim: Vec3) => void;
}

export interface FacadePick {
  point: Vec3;
  normal: Vec3;
  buildingId: string;
  edge: number;
}

export class LightingScene {
  engine: Engine;
  scene: Scene;
  camera: ArcRotateCamera;
  private atlas: PhotometricAtlas;
  private facadeMat: ShaderMaterial;
  private buildingMeshes = new Map<string, Mesh[]>();
  private windowMeshes = new Map<string, Mesh[]>();
  private lampMeshes = new Map<string, Mesh>();
  private aimLines = new Map<string, Mesh>();
  private cb: SceneCallbacks;
  private scheme: Scheme;
  private luminaireDefs: Map<string, LuminaireDef>;
  private photoMap: Map<string, PhotometricData>;
  private falseColor = false;
  private lightTex: LightDataTexture;
  private lightCount = 0;
  /** 逐帧回调（节目动画用），参数为秒 */
  onFrame: ((timeSec: number) => void) | null = null;
  private startTime = performance.now();

  constructor(canvas: HTMLCanvasElement, scheme: Scheme, luminaires: LuminaireDef[], photometrics: PhotometricData[], cb: SceneCallbacks = {}) {
    this.scheme = scheme;
    this.cb = cb;
    this.luminaireDefs = new Map(luminaires.map((l) => [l.id, l]));
    this.photoMap = new Map(photometrics.map((p) => [p.id, p]));

    this.engine = new Engine(canvas, true, { stencil: false, antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.02, 0.03, 0.06, 1);

    this.camera = new ArcRotateCamera("cam", -Math.PI / 2, Math.PI / 3, 90, new Vector3(0, 8, 0), this.scene);
    this.camera.attachControl(canvas, true);
    this.camera.lowerRadiusLimit = 5;
    this.camera.upperRadiusLimit = 400;
    this.camera.wheelDeltaPercentage = 0.01;
    this.camera.minZ = 0.1;

    this.atlas = new PhotometricAtlas(this.scene, photometrics);
    this.lightTex = new LightDataTexture(this.scene, MAX_LIGHTS);
    this.facadeMat = this.createFacadeMaterial();

    this.buildGround();
    this.buildStreet(scheme.street);
    this.rebuildLamps();
    this.bindPicking(canvas);
  }

  private createFacadeMaterial(): ShaderMaterial {
    const mat = new ShaderMaterial(
      "facade",
      this.scene,
      { vertexSource: FacadeVertex, fragmentSource: FacadeFragment },
      {
        attributes: ["position", "normal"],
        uniforms: [
          "world", "view", "projection",
          "uCameraPos", "uBaseColor", "uReflectance", "uMode", "uNightMix",
          "uLightCount", "uAtlasHeight", "uLightTexHeight",
        ],
        samplers: ["uPhotoAtlas", "uLightTex"],
        needAlphaBlending: false,
      }
    );
    mat.setTexture("uPhotoAtlas", this.atlas.texture);
    mat.setTexture("uLightTex", this.lightTex.texture);
    mat.setFloat("uMode", 0);
    mat.setFloat("uNightMix", 0.04);
    mat.setFloat("uAtlasHeight", this.atlas.height);
    mat.setFloat("uLightTexHeight", MAX_LIGHTS);
    mat.setInt("uLightCount", 0);
    mat.backFaceCulling = false;
    return mat;
  }

  private buildGround() {
    const ground = MeshBuilder.CreateGround("ground", { width: 400, height: 400, subdivisions: 2 }, this.scene);
    const mat = new StandardMaterial("ground-mat", this.scene);
    mat.diffuseColor = new Color3(0.08, 0.09, 0.11);
    mat.specularColor = new Color3(0.02, 0.02, 0.02);
    ground.material = mat;
  }

  private buildStreet(street: StreetDef) {
    for (const b of street.buildings) this.buildBuilding(b);
  }

  private buildBuilding(b: BuildingDef) {
    const h = buildingHeight(b);
    const geoms = facadeGeoms(b);
    const meshes: Mesh[] = [];

    // 主体挤出：用 footprint 构建自定义顶点棱柱
    const body = this.createPrism(b, h);
    meshes.push(body);

    // 每条立面单独的着色面片（覆盖在棱柱外 1cm，承载自定义光照）
    geoms.forEach((g) => {
      const facadeMesh = this.createFacadeMesh(b.id, g.edgeIndex, g.start, g.end, h, g.normal, g.def.reflectance, g.def.material);
      meshes.push(facadeMesh);
    });

    // 整栋建筑的窗合并为单个 mesh（大幅降低 draw call）
    const winMesh = this.createMergedWindows(b, geoms);
    if (winMesh) {
      meshes.push(winMesh);
      this.windowMeshes.set(b.id, [winMesh]);
    }

    this.buildingMeshes.set(b.id, meshes);
  }

  /** 合并一栋楼所有立面的窗户为一个 mesh，使用共享窗格贴图 + 顶点色记录警告状态 */
  private createMergedWindows(b: BuildingDef, geoms: ReturnType<typeof facadeGeoms>): Mesh | null {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const windowIds: string[] = [];
    let vertexBase = 0;
    const angleFromNormal: Record<string, number> = {};

    for (const g of geoms) {
      angleFromNormal[`${g.normal.x},${g.normal.z}`] = Math.atan2(g.normal.x, g.normal.z);
      for (const w of g.def.windows) {
        const center = pointOnFacade(g, w.u, w.bottom + w.height / 2);
        const cx = center.x + g.normal.x * 0.03;
        const cy = center.y;
        const cz = center.z + g.normal.z * 0.03;
        const hw = w.width / 2, hh = w.height / 2;
        // 平面局部坐标：tangent 方向为 X，世界 Y 为 Y
        const tx = g.tangent.x, tz = g.tangent.z;
        const corners = [
          [-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh],
        ];
        for (const [lx, ly] of corners) {
          positions.push(cx + tx * lx, cy + ly, cz + tz * lx);
          normals.push(g.normal.x, g.normal.y, g.normal.z);
          uvs.push(lx / w.width + 0.5, ly / w.height + 0.5);
          colors.push(0.02, 0.03, 0.05, 1); // 初始暗色（emissive 基准）
        }
        indices.push(vertexBase, vertexBase + 1, vertexBase + 2, vertexBase, vertexBase + 2, vertexBase + 3);
        windowIds.push(w.id);
        vertexBase += 4;
      }
    }
    if (positions.length === 0) return null;

    const mesh = new Mesh(`windows-${b.id}`, this.scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.colors = colors;
    vd.indices = indices;
    vd.applyToMesh(mesh);
    mesh.hasVertexAlpha = false;

    const mat = new StandardMaterial(`win-mat-${b.id}`, this.scene);
    const tex = this.getSharedWindowTexture();
    mat.diffuseTexture = tex;
    mat.emissiveTexture = tex;
    // 用顶点色做 emissive：警告时改顶点色即可，无需重建材质
    mat.emissiveColor = Color3.White();
    mat.disableLighting = true;
    mesh.material = mat;
    mesh.metadata = { kind: "windows", buildingId: b.id, windowIds };
    return mesh;
  }

  private sharedWindowTexture: DynamicTexture | null = null;
  private getSharedWindowTexture(): DynamicTexture {
    if (this.sharedWindowTexture) return this.sharedWindowTexture;
    const tex = new DynamicTexture("shared-win-tex", { width: 64, height: 64 }, this.scene, false);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    ctx.fillStyle = "#cdd8e4";
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = "#1a2430";
    ctx.fillRect(3, 3, 58, 58);
    ctx.strokeStyle = "#46586a";
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, 58, 58);
    ctx.beginPath();
    ctx.moveTo(32, 3); ctx.lineTo(32, 61);
    ctx.moveTo(3, 32); ctx.lineTo(61, 32);
    ctx.stroke();
    tex.update(false);
    this.sharedWindowTexture = tex;
    return tex;
  }

  private createPrism(b: BuildingDef, h: number): Mesh {
    const poly = b.footprint;
    const n = poly.length;
    const positions: number[] = [];
    const indices: number[] = [];
    // 底面
    for (const p of poly) positions.push(p.x, 0, p.z);
    // 顶面
    for (const p of poly) positions.push(p.x, h, p.z);
    // 侧面
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      indices.push(i, j, n + j, i, n + j, n + i);
    }
    // 底/顶面扇形
    for (let i = 1; i < n - 1; i++) {
      indices.push(0, i + 1, i);
      indices.push(n, n + i, n + i + 1);
    }
    const mesh = new Mesh(`body-${b.id}`, this.scene);
    const normals = computeNormals(positions, indices);
    const vertexData = new VertexData();
    vertexData.positions = positions;
    vertexData.indices = indices;
    vertexData.normals = normals;
    vertexData.applyToMesh(mesh);
    const mat = new StandardMaterial(`body-mat-${b.id}`, this.scene);
    mat.diffuseColor = new Color3(0.3, 0.3, 0.32);
    mesh.material = mat;
    return mesh;
  }

  private createFacadeMesh(buildingId: string, edge: number, start: Vec3, end: Vec3, h: number, normal: Vec3, reflectance: number, material: string): Mesh {
    const e = { x: end.x - start.x, z: end.z - start.z };
    const len = Math.hypot(e.x, e.z);
    const mesh = MeshBuilder.CreatePlane(`facade-${buildingId}-${edge}`, { width: len, height: h }, this.scene);
    // 定位：中心在边中点上方 h/2，外移 8cm 避免与棱柱共面闪烁/被深度吃掉
    const cx = (start.x + end.x) / 2 + normal.x * 0.08;
    const cz = (start.z + end.z) / 2 + normal.z * 0.08;
    mesh.position = new Vector3(cx, h / 2, cz);
    // 朝向：平面默认法线 +Z，旋转使其法线 = 立面外法线
    const angle = Math.atan2(normal.x, normal.z);
    mesh.rotation.y = angle;

    const mat = this.facadeMat.clone(`facade-mat-${buildingId}-${edge}`);
    // 克隆材质自动共享灯光/配光纹理采样器
    mat.setTexture("uLightTex", this.lightTex.texture);
    mat.setTexture("uPhotoAtlas", this.atlas.texture);
    const base = MATERIAL_COLORS[material] ?? MATERIAL_COLORS.paint;
    mat.setVector3("uBaseColor", new Vector3(base[0], base[1], base[2]));
    mat.setFloat("uReflectance", reflectance);
    mesh.material = mat;
    mesh.metadata = { kind: "facade", buildingId, edge, reflectance };
    return mesh;
  }

  // ---------------- 灯具 ----------------

  rebuildLamps() {
    for (const m of this.lampMeshes.values()) m.dispose();
    for (const m of this.aimLines.values()) m.dispose();
    this.lampMeshes.clear();
    this.aimLines.clear();
    for (const p of this.scheme.placements.slice(0, MAX_LIGHTS)) this.createLamp(p);
    this.updateLightUniforms();
  }

  private createLamp(p: PlacementDef) {
    const def = this.luminaireDefs.get(p.luminaireId);
    const size = def?.type === "point" ? 0.18 : def?.type === "linear" ? 0.12 : 0.28;
    const mesh = MeshBuilder.CreateBox(`lamp-${p.id}`, { size }, this.scene);
    mesh.position = new Vector3(p.position.x, p.position.y, p.position.z);
    const mat = new StandardMaterial(`lamp-mat-${p.id}`, this.scene);
    const color = def?.rgb ? new Color3(...def.rgb) : new Color3(1, 0.9, 0.7);
    mat.emissiveColor = color;
    mat.diffuseColor = new Color3(0.1, 0.1, 0.1);
    mesh.material = mat;
    mesh.metadata = { kind: "lamp", placementId: p.id };
    this.lampMeshes.set(p.id, mesh);

    // 瞄准线
    const line = MeshBuilder.CreateLines(`aim-${p.id}`, {
      points: [new Vector3(p.position.x, p.position.y, p.position.z), new Vector3(p.aim.x, p.aim.y, p.aim.z)],
    }, this.scene);
    line.color = new Color3(1, 0.6, 0.2);
    this.aimLines.set(p.id, line);
  }

  /** 打包灯具运行时数据到灯光纹理，并更新灯数 uniform */
  updateLightUniforms(programState?: Map<string, { intensity: number; rgb: [number, number, number] | null }>) {
    this.lightCount = this.lightTex.update(
      this.scheme.placements,
      this.luminaireDefs,
      this.photoMap,
      (photoId) => this.atlas.vFor(photoId, 0),
      (photoId) => this.atlas.bands.get(photoId),
      programState
    );
    for (const mat of this.scene.materials) {
      if (mat instanceof ShaderMaterial && mat.name.startsWith("facade")) mat.setInt("uLightCount", this.lightCount);
    }
  }

  // ---------------- 交互 ----------------

  private bindPicking(canvas: HTMLCanvasElement) {
    let dragging: { id: string; mode: "move" | "aim" } | null = null;
    canvas.addEventListener("pointerdown", (evt) => {
      const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY, (m) => m.metadata?.kind === "lamp");
      if (pick?.hit && pick.pickedMesh) {
        const id = pick.pickedMesh.metadata.placementId as string;
        dragging = { id, mode: evt.shiftKey ? "aim" : "move" };
        this.cb.onPickPlacement?.(id);
      } else {
        this.cb.onPickPlacement?.(null);
      }
    });
    canvas.addEventListener("pointermove", (evt) => {
      if (!dragging) return;
      const p = this.scheme.placements.find((x) => x.id === dragging!.id);
      if (!p) return;
      const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY, (m) => m.metadata?.kind === "facade");
      if (!pick?.hit || !pick.pickedPoint) return;
      const pt = pick.pickedPoint;
      if (dragging.mode === "move") {
        p.position = { x: pt.x, y: pt.y, z: pt.z };
      } else {
        p.aim = { x: pt.x, y: pt.y, z: pt.z };
      }
      this.syncLampTransform(p);
      this.cb.onMovePlacement?.(p.id, p.position, p.aim);
    });
    window.addEventListener("pointerup", () => { dragging = null; });
  }

  private syncLampTransform(p: PlacementDef) {
    const mesh = this.lampMeshes.get(p.id);
    if (mesh) mesh.position = new Vector3(p.position.x, p.position.y, p.position.z);
    const line = this.aimLines.get(p.id);
    if (line) line.dispose();
    const fresh = MeshBuilder.CreateLines(`aim-${p.id}`, {
      points: [new Vector3(p.position.x, p.position.y, p.position.z), new Vector3(p.aim.x, p.aim.y, p.aim.z)],
    }, this.scene);
    fresh.color = new Color3(1, 0.6, 0.2);
    this.aimLines.set(p.id, fresh);
    this.updateLightUniforms();
  }

  // ---------------- 视图与模式 ----------------

  setFalseColor(on: boolean) {
    this.falseColor = on;
    for (const mat of this.scene.materials) {
      if (mat instanceof ShaderMaterial && mat.name.startsWith("facade")) mat.setFloat("uMode", on ? 1 : 0);
    }
  }

  setStreetView() {
    this.camera.alpha = -Math.PI / 2;
    this.camera.beta = Math.PI / 2.2;
    this.camera.radius = 60;
    const xs = this.scheme.street.buildings.flatMap((b) => b.footprint.map((p) => p.x));
    this.camera.target = new Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 2, 0);
  }

  setDistantView() {
    this.camera.alpha = -Math.PI / 2.6;
    this.camera.beta = Math.PI / 4.5;
    this.camera.radius = 220;
    this.camera.target = new Vector3(0, 12, 0);
  }

  /** 更新窗面高亮（超限标红）：直接改合并 mesh 的顶点色 */
  setWindowWarnings(warnings: Map<string, number>) {
    for (const [buildingId, meshes] of this.windowMeshes) {
      const mesh = meshes[0];
      const ids = mesh.metadata.windowIds as string[];
      const colors = mesh.getVerticesData(VertexBuffer.ColorKind) as number[] | null;
      if (!colors) continue;
      ids.forEach((winId, i) => {
        const base = i * 16; // 4 顶点 × RGBA
        const lux = warnings.get(winId);
        let r = 0.12, g = 0.16, b = 0.24; // 正常窗的冷暗底
        if (lux !== undefined) {
          const t = Math.min(1, lux / 50);
          r = 0.7 + 0.3 * t; g = 0.12 * (1 - t); b = 0.06;
        }
        for (let k = 0; k < 4; k++) {
          colors[base + k * 4] = r;
          colors[base + k * 4 + 1] = g;
          colors[base + k * 4 + 2] = b;
          colors[base + k * 4 + 3] = 1;
        }
      });
      mesh.updateVerticesData(VertexBuffer.ColorKind, colors);
      void buildingId;
    }
  }

  /** 节目播放时按分组状态更新 uniform */
  updateLightUniformsExternal(programState?: Map<string, { intensity: number; rgb: [number, number, number] | null }>) {
    this.scheme = store.state.scheme;
    this.updateLightUniforms(programState);
  }

  /** 外部修改了 scheme.placements 后调用：同步引用并重建灯具 */
  rebuildLampsExternal() {
    this.scheme = store.state.scheme;
    this.rebuildLamps();
  }

  replaceScheme(scheme: Scheme) {
    this.scheme = scheme;
    for (const meshes of this.buildingMeshes.values()) meshes.forEach((m) => m.dispose());
    for (const meshes of this.windowMeshes.values()) meshes.forEach((m) => m.dispose());
    this.buildingMeshes.clear();
    this.windowMeshes.clear();
    this.buildStreet(scheme.street);
    this.rebuildLamps();
  }

  start() {
    this.engine.runRenderLoop(() => {
      this.facadeMat.setVector3("uCameraPos", this.camera.position);
      if (this.onFrame) this.onFrame((performance.now() - this.startTime) / 1000);
      this.scene.render();
    });
  }

  /** 拾取当前指针下的立面 */
  pickFacade(): FacadePick | null {
    const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY, (m) => m.metadata?.kind === "facade");
    if (!pick?.hit || !pick.pickedMesh || !pick.pickedPoint) return null;
    const md = pick.pickedMesh.metadata;
    // 由元数据与几何计算外法线
    const b = this.scheme.street.buildings.find((x) => x.id === md.buildingId);
    if (!b) return null;
    const g = facadeGeoms(b).find((x) => x.edgeIndex === md.edge);
    if (!g) return null;
    return { point: { x: pick.pickedPoint.x, y: pick.pickedPoint.y, z: pick.pickedPoint.z }, normal: g.normal, buildingId: b.id, edge: md.edge };
  }

  setAimLinesVisible(visible: boolean) {
    for (const line of this.aimLines.values()) line.isVisible = visible;
  }

  setLampMeshesVisible(visible: boolean) {
    for (const m of this.lampMeshes.values()) m.isVisible = visible;
  }

  dispose() {
    this.engine.stopRenderLoop();
    this.scene.dispose();
    this.engine.dispose();
  }
}

// 仅用于法线计算
function computeNormals(positions: number[], indices: number[]): number[] {
  const normals = new Array(positions.length).fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const idx of [indices[i], indices[i + 1], indices[i + 2]]) {
      normals[idx * 3] += nx; normals[idx * 3 + 1] += ny; normals[idx * 3 + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= l; normals[i + 1] /= l; normals[i + 2] /= l;
  }
  return normals;
}
