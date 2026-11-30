// Deep imports only: the barrel pulls the whole 7 MB engine in. These are the
// exact modules the renderer uses.
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector2, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Constants } from '@babylonjs/core/Engines/constants';
// Deep imports drop the barrel's side effects; picking needs Ray's method
// extensions on Scene/Mesh, which live in these modules.
import '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Meshes/mesh.vertexData';

import type { Project, CameraView } from '../core/design';
import { buildWalls, buildWindows, roofTriangles, MATERIALS } from '../core/geometry';
import type { Building, Wall } from '../core/geometry';
import { rgbToCss, cctTint } from '../core/color';
import type { LightEnv } from '../core/analysis';
import type { LuminaireType } from '../core/luminaire';
import { toHalf, type BakedWall } from './bake';
import {
  FACADE_VERTEX,
  FACADE_FRAGMENT,
  SKY_VERTEX,
  SKY_FRAGMENT,
  GROUND_FRAGMENT,
  WINDOW_VERTEX,
  WINDOW_FRAGMENT,
  SIMPLE_FRAGMENT,
  GLSL_COMMON,
  MAX_GROUPS,
} from './shaders';

export interface RenderFrameState {
  time: number;
  groupColors: { rgb: [number, number, number]; level: number; rgbB: [number, number, number]; fxAmount: number; fxType: number; fxSpeed: number; wavelength: number }[];
  checkMode: boolean;
  /** windowId -> 0..1 fail severity */
  windowCompliance: Map<string, number>;
  selectedWall?: string | null;
  selectedFixtures: Set<string>;
  showFixtures: boolean;
  showAim: boolean;
}

export interface SceneHandles {
  engine: Engine;
  scene: Scene;
  camera: ArcRotateCamera;
  setView(v: { position: [number, number, number]; target: [number, number, number]; fov: number }): void;
  dispose(): void;
}

export class FacadeRenderer {
  engine: Engine;
  scene: Scene;
  camera: ArcRotateCamera;
  private facades: { mesh: Mesh; mat: ShaderMaterial; wall: Wall; baked?: BakedWall }[] = [];
  private roofMats: StandardMaterial[] = [];
  private windowMeshes: { mesh: Mesh; mat: ShaderMaterial; id: string }[] = [];
  private fixturesGroup: Mesh[] = [];
  private aimLines: Mesh[] = [];
  private sky: Mesh;
  private ground: Mesh;
  private groundMat: ShaderMaterial;
  private baseGroupColors: Float32Array = new Float32Array(MAX_GROUPS * 4);
  private baseGroupColorsB: Float32Array = new Float32Array(MAX_GROUPS * 4);
  private baseGroupFx: Float32Array = new Float32Array(MAX_GROUPS * 4);
  private groupColorArr: number[] = new Array(MAX_GROUPS * 4).fill(0);
  private groupColorBArr: number[] = new Array(MAX_GROUPS * 4).fill(0);
  private groupFxArr: number[] = new Array(MAX_GROUPS * 4).fill(0);
  private bakeTextures0 = new Map<string, Texture>();
  private bakeTextures1 = new Map<string, Texture>();
  private project: Project;
  private types: Map<string, LuminaireType>;
  private env: LightEnv | null = null;
  private baked: Map<string, BakedWall> = new Map();
  private groupOrder: string[] = [];
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, project: Project, types: Map<string, LuminaireType>) {
    this.project = project;
    this.types = types;
    this.engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: false,
      antialias: true,
      powerPreference: 'high-performance',
      adaptToDeviceRatio: true,
    });
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.engine.setHardwareScalingLevel(1 / this.dpr);

    const scene = new Scene(this.engine);
    scene.clearColor = new Color4(0.008, 0.012, 0.028, 1);
    scene.ambientColor = new Color3(0.02, 0.025, 0.04);
    this.scene = scene;

    this.camera = new ArcRotateCamera(
      'cam',
      -Math.PI / 2,
      Math.PI / 2.35,
      60,
      new Vector3(0, 10, 0),
      scene,
    );
    this.camera.minZ = 0.2;
    this.camera.maxZ = 1200;
    this.camera.lowerRadiusLimit = 3;
    this.camera.upperRadiusLimit = 400;
    this.camera.wheelDeltaPercentage = 0.02;
    this.camera.panningSensibility = 60;
    this.camera.inertia = 0.82;
    this.camera.fov = 0.9;
    this.camera.attachControl(canvas, true);

    const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene);
    hemi.intensity = 0.02;
    hemi.diffuse = new Color3(0.6, 0.7, 1);

    this.sky = this.buildSky();
    this.ground = this.buildGround();
    this.groundMat = this.ground.material as ShaderMaterial;
    this.buildBuildings();
  }

  /* ------------------------------------------------------------ */

  private buildSky(): Mesh {
    const dome = MeshBuilder.CreateSphere('sky', { diameter: 900, segments: 24 }, this.scene);
    dome.infiniteDistance = true;
    const mat = new ShaderMaterial(
      'skyMat',
      this.scene,
      { vertexSource: SKY_VERTEX, fragmentSource: SKY_FRAGMENT },
      {
        attributes: ['position'],
        uniforms: ['worldViewProjection', 'uSkyLuminance', 'uMoon', 'uFogColor'],
      },
    );
    mat.backFaceCulling = false;
    mat.setFloat('uSkyLuminance', 1);
    mat.setFloat('uMoon', 1);
    mat.setColor3('uFogColor', new Color3(0.06, 0.055, 0.07));
    dome.material = mat;
    dome.isPickable = false;
    return dome;
  }

  private buildGround(): Mesh {
    const size = 900;
    const ground = MeshBuilder.CreateGround('ground', { width: size, height: size, subdivisions: 1 }, this.scene);
    const mat = new ShaderMaterial(
      'groundMat',
      this.scene,
      { vertexSource: FACADE_VERTEX, fragmentSource: GROUND_FRAGMENT },
      {
        attributes: ['position', 'normal', 'uv2'],
        uniforms: [
          'world',
          'worldViewProjection',
          'uAmbientSky',
          'uStreetLuminance',
          'uExposure',
          'uFogDensity',
          'uFogColor',
          'uStripe',
          'uCameraPos',
        ],
      },
    );
    mat.setColor3('uAmbientSky', new Color3(0.05, 0.055, 0.075));
    mat.setFloat('uStreetLuminance', 1.0);
    mat.setFloat('uExposure', 1.0);
    mat.setFloat('uFogDensity', 1.0);
    mat.setColor3('uFogColor', new Color3(0.06, 0.055, 0.07));
    mat.setFloat('uStripe', 1);
    ground.material = mat;
    ground.isPickable = false;
    return ground;
  }

  /** Build all building meshes with an `uv2` facade parameterisation. */
  private buildBuildings() {
    for (const b of this.project.buildings) {
      const walls = buildWalls(b);
      for (const w of walls) {
        this.addFacadeMesh(w, b);
      }
      // roof
      const roofMat = new StandardMaterial(`roof_${b.id}`, this.scene);
      roofMat.diffuseColor = new Color3(0.035, 0.037, 0.045);
      roofMat.specularColor = new Color3(0.01, 0.01, 0.012);
      roofMat.ambientColor = new Color3(0.02, 0.02, 0.03);
      this.roofMats.push(roofMat);
      for (const tri of roofTriangles(b)) {
        const m = this.triMesh(`roof_${b.id}_${Math.random().toString(36).slice(2, 6)}`, tri, [0, 1, 0]);
        m.material = roofMat;
        m.isPickable = false;
      }
      // windows
      const wins = buildWindows(b, walls);
      for (const win of wins) {
        this.addWindowMesh(win);
      }
    }
  }

  private addFacadeMesh(w: Wall, b: Building) {
    const vd = new VertexData();
    const positions = [
      w.origin[0],
      w.origin[1],
      w.origin[2],
      w.origin[0] + w.u[0] * w.width,
      w.origin[1],
      w.origin[2] + w.u[2] * w.width,
      w.origin[0] + w.u[0] * w.width,
      w.origin[1] + w.height,
      w.origin[2] + w.u[2] * w.width,
      w.origin[0],
      w.origin[1] + w.height,
      w.origin[2],
    ];
    vd.positions = positions;
    vd.indices = [0, 1, 2, 0, 2, 3];
    const nrm = [w.n[0], w.n[1], w.n[2]];
    vd.normals = [...nrm, ...nrm, ...nrm, ...nrm];
    // uv2: metres along the wall (0..width) and metres up (0..height) — used for the bake lookup
    vd.uvs2 = [0, 0, w.width, 0, w.width, w.height, 0, w.height];
    const mesh = new Mesh(`facade_${w.buildingId}_${w.edge}`, this.scene);
    vd.applyToMesh(mesh);
    mesh.receiveShadows = false;

    const matProps = MATERIALS[w.material];
    const mat = new ShaderMaterial(
      `fmat_${w.buildingId}_${w.edge}`,
      this.scene,
      { vertexSource: FACADE_VERTEX, fragmentSource: FACADE_FRAGMENT },
      {
        attributes: ['position', 'normal', 'uv2'],
        uniforms: [
          'world',
          'worldViewProjection',
          'cameraPosition',
          'uBake0',
          'uBake1',
          'uGroupColor',
          'uGroupColorB',
          'uGroupFx',
          'uTime',
          'uMaterialTint',
          'uReflectance',
          'uSpecular',
          'uRoughness',
          'uExposure',
          'uAmbientSky',
          'uAmbientGround',
          'uFogColor',
          'uFogDensity',
          'uHighlightGain',
          'uBaked',
          'uSelectedWall',
          'uOutlineColor',
          'uCameraPos',
          'uFacadeUVScale',
          'uDebugMode',
        ],
        samplers: ['uBake0', 'uBake1'],
      },
    );
    mat.setColor3('uMaterialTint', new Color3(...matProps.tint));
    mat.setFloat('uReflectance', w.reflectivity);
    mat.setFloat('uSpecular', matProps.specular);
    mat.setFloat('uRoughness', matProps.roughness);
    mat.setFloat('uExposure', 0.055);
    mat.setColor3('uAmbientSky', new Color3(0.0055, 0.0072, 0.0135));
    mat.setColor3('uAmbientGround', new Color3(0.0022, 0.0020, 0.0023));
    mat.setColor3('uFogColor', new Color3(0.06, 0.055, 0.07));
    mat.setFloat('uFogDensity', 1.0);
    mat.setFloat('uHighlightGain', 1.0);
    mat.setFloat('uBaked', 0);
    mat.setFloat('uDebugMode', 0);
    mat.setVector2('uFacadeUVScale', new Vector2(1 / Math.max(0.01, w.width), 1 / Math.max(0.01, w.height)));
    mat.setFloat('uSelectedWall', 0);
    mat.setColor3('uOutlineColor', new Color3(1.0, 0.72, 0.2));
    mat.setArray4('uGroupColor', Array.from(new Float32Array(MAX_GROUPS * 4)));
    mat.setArray4('uGroupColorB', Array.from(new Float32Array(MAX_GROUPS * 4)));
    mat.setArray4('uGroupFx', Array.from(new Float32Array(MAX_GROUPS * 4)));
    mat.setTexture('uBake0', this.blankTexture(0));
    mat.setTexture('uBake1', this.blankTexture(1));
    mesh.material = mat;
    mesh.metadata = { wallKey: `${w.buildingId}#${w.edge}` };
    this.facades.push({ mesh, mat, wall: w });
  }

  private blankCache = new Map<number, RawTexture>();
  private blankTexture(slot: number): RawTexture {
    let t = this.blankCache.get(slot);
    if (!t) {
      const data = new Float32Array(4);
      t = RawTexture.CreateRGBATexture(
        data,
        1,
        1,
        this.scene,
        false,
        false,
        Texture.NEAREST_SAMPLINGMODE,
        Constants.TEXTURETYPE_HALF_FLOAT,
      );
      this.blankCache.set(slot, t);
    }
    return t;
  }

  private addWindowMesh(win: ReturnType<typeof buildWindows>[number]) {
    const vd = new VertexData();
    const [c0, c1, c2, c3] = win.corners;
    // push slightly off the facade to avoid z-fighting
    const off = 0.02;
    const pos: number[] = [];
    for (const c of [c0, c1, c2, c3]) {
      pos.push(c[0] + win.normal[0] * off, c[1], c[2] + win.normal[2] * off);
    }
    vd.positions = pos;
    vd.indices = [0, 1, 2, 0, 2, 3];
    const nrm = [win.normal[0], win.normal[1], win.normal[2]];
    vd.normals = [...nrm, ...nrm, ...nrm, ...nrm];
    vd.uvs2 = [0, 0, 1, 0, 1, 1, 0, 1];
    const mesh = new Mesh(`win_${win.id}`, this.scene);
    vd.applyToMesh(mesh);
    mesh.isPickable = false;

    const mat = new ShaderMaterial(
      `wmat_${win.id}`,
      this.scene,
      { vertexSource: WINDOW_VERTEX, fragmentSource: WINDOW_FRAGMENT },
      {
        attributes: ['position', 'uv2'],
        uniforms: [
          'world',
          'worldViewProjection',
          'cameraPosition',
          'uWindowColor',
          'uCheckMode',
          'uCompliance',
          'uExposure',
          'uFogDensity',
          'uFogColor',
          'uCameraPos',
        ],
      },
    );
    const warm = cctTint(2600);
    mat.setColor4('uWindowColor', new Color4(warm.r, warm.g, warm.b, 0));
    mat.setFloat('uCheckMode', 0);
    mat.setFloat('uCompliance', 0);
    mat.setFloat('uExposure', 1);
    mat.setFloat('uFogDensity', 1);
    mat.setColor3('uFogColor', new Color3(0.06, 0.055, 0.07));
    mesh.material = mat;
    this.windowMeshes.push({ mesh, mat, id: win.id });
  }

  private triMesh(name: string, tri: [number, number, number][], normal: [number, number, number]): Mesh {
    const vd = new VertexData();
    vd.positions = [...tri[0], ...tri[1], ...tri[2]];
    vd.indices = [0, 1, 2];
    vd.normals = [...normal, ...normal, ...normal];
    vd.uvs2 = [0, 0, 1, 0, 1, 1];
    const m = new Mesh(name, this.scene);
    vd.applyToMesh(m);
    return m;
  }

  /* ------------------------------------------------------------ */

  setCamera(v: { position: [number, number, number]; target: [number, number, number]; fov: number }) {
    const tgt = new Vector3(...v.target);
    const eye = new Vector3(...v.position);
    // ArcRotateCamera derives its position from alpha/beta/radius, so a direct
    // `.position =` assignment is overwritten on the next frame. setPosition
    // re-solves the orbit angles from the requested eye point.
    this.camera.setTarget(tgt);
    this.camera.setPosition(eye);
    this.camera.fov = v.fov;
    this.camera.lowerRadiusLimit = 1;
  }

  /** Upload baked per-group illuminance as two RGBA textures per wall. */
  applyBake(baked: Map<string, BakedWall>, groupOrder: string[], env: LightEnv) {
    this.baked = baked;
    this.groupOrder = groupOrder;
    this.env = env;
    // dispose old textures
    for (const t of this.bakeTextures0.values()) t.dispose();
    for (const t of this.bakeTextures1.values()) t.dispose();
    this.bakeTextures0.clear();
    this.bakeTextures1.clear();

    for (const f of this.facades) {
      const key = `${f.wall.buildingId}#${f.wall.edge}`;
      const bk = baked.get(key);
      if (!bk) {
        f.baked = undefined;
        f.mat.setFloat('uBaked', 0);
        continue;
      }
      const t0 = RawTexture.CreateRGBATexture(
        toHalf(bk.tile0),
        bk.w,
        bk.h,
        this.scene,
        false,
        false,
        Texture.BILINEAR_SAMPLINGMODE,
        Constants.TEXTURETYPE_HALF_FLOAT,
      );
      const t1 = RawTexture.CreateRGBATexture(
        toHalf(bk.tile1),
        bk.w,
        bk.h,
        this.scene,
        false,
        false,
        Texture.BILINEAR_SAMPLINGMODE,
        Constants.TEXTURETYPE_HALF_FLOAT,
      );
      t0.wrapU = Texture.CLAMP_ADDRESSMODE;
      t0.wrapV = Texture.CLAMP_ADDRESSMODE;
      t1.wrapU = Texture.CLAMP_ADDRESSMODE;
      t1.wrapV = Texture.CLAMP_ADDRESSMODE;
      this.bakeTextures0.set(key, t0);
      this.bakeTextures1.set(key, t1);
      f.mat.setTexture('uBake0', t0);
      f.mat.setTexture('uBake1', t1);
      f.mat.setFloat('uBaked', 1);
      f.baked = bk;
    }
    this.refreshGroupUniforms();
  }

  private refreshGroupUniforms() {
    // Recompute from current group order + design colors is done in renderFrame;
    // here just ensure arrays exist.
  }

  /** Build luminaire body/aim gizmos from the active scheme. */
  buildFixtures(
    fixtures: { id: string; typeId: string; position: [number, number, number]; aim: [number, number, number]; dim: number }[],
  ) {
    for (const m of this.fixturesGroup) m.dispose();
    for (const m of this.aimLines) m.dispose();
    this.fixturesGroup = [];
    this.aimLines = [];
    for (const f of fixtures) {
      const type = this.types.get(f.typeId);
      const isLinear = type && (type.kind === 'linear');
      const len = isLinear ? 0.45 : 0.16;
      // A small, clearly visible body. It is deliberately a little larger than the
      // real product so it is clickable at street scale.
      const body = MeshBuilder.CreateCylinder(
        `fx_${f.id}`,
        { height: len, diameterTop: 0.16, diameterBottom: 0.22, tessellation: 10 },
        this.scene,
      );
      body.material = this.fixtureMaterial();
      // orient +Y of the cylinder along the aim
      const from = new Vector3(0, 1, 0);
      const to = new Vector3(...f.aim).normalize();
      const axis = Vector3.Cross(from, to);
      const sinA = axis.length();
      if (sinA > 1e-6) {
        // use an explicit quaternion; Babylon's rotationQuaternion overrides .rotation
        body.rotationQuaternion = QuaternionFromAxisAngle(axis.scale(1 / sinA), Math.atan2(sinA, Vector3.Dot(from, to)));
      } else {
        body.rotationQuaternion = null;
      }
      body.position = new Vector3(...f.position);
      body.isPickable = true;
      body.metadata = { fixtureId: f.id };
      // force the world matrix and bounding info now: the ray picker reads them,
      // and a freshly created mesh still holds an empty bounding box
      body.computeWorldMatrix(true);
      body.refreshBoundingInfo();
      this.fixturesGroup.push(body);

      // aim line
      const line = MeshBuilder.CreateLines(
        `aim_${f.id}`,
        {
          points: [
            new Vector3(...f.position),
            new Vector3(
              f.position[0] + f.aim[0] * 1.6,
              f.position[1] + f.aim[1] * 1.6,
              f.position[2] + f.aim[2] * 1.6,
            ),
          ],
        },
        this.scene,
      );
      line.color = new Color3(1, 0.68, 0.18);
      line.isPickable = false;
      this.aimLines.push(line);

      const tip = MeshBuilder.CreateSphere(`tip_${f.id}`, { diameter: 0.12, segments: 6 }, this.scene);
      tip.position = new Vector3(
        f.position[0] + f.aim[0] * 1.6,
        f.position[1] + f.aim[1] * 1.6,
        f.position[2] + f.aim[2] * 1.6,
      );
      tip.material = this.gizmoMaterial();
      tip.isPickable = false;
      this.aimLines.push(tip);
    }
  }

  private fm: StandardMaterial | null = null;
  private fixtureMaterial(): StandardMaterial {
    if (!this.fm) {
      const m = new StandardMaterial('fxm', this.scene);
      m.emissiveColor = new Color3(1.0, 0.82, 0.45);
      m.diffuseColor = new Color3(0.3, 0.3, 0.34);
      m.specularColor = new Color3(0.4, 0.4, 0.45);
      this.fm = m;
    }
    return this.fm;
  }
  private gm: StandardMaterial | null = null;
  private gizmoMaterial(): StandardMaterial {
    if (!this.gm) {
      const m = new StandardMaterial('gm', this.scene);
      m.emissiveColor = new Color3(1.0, 0.55, 0.1);
      m.diffuseColor = new Color3(0, 0, 0);
      m.disableLighting = true;
      this.gm = m;
    }
    return this.gm;
  }

  showFixtures(show: boolean) {
    for (const m of this.fixturesGroup) m.setEnabled(show);
  }
  showAim(show: boolean) {
    for (const m of this.aimLines) m.setEnabled(show);
  }

  /* ------------------------------------------------------------ */

  /** Per-frame state push: timeline color/level/fx + compliance overlay. */
  renderFrame(s: RenderFrameState) {
    const time = s.time;
    const cam = this.camera.position;
    for (const f of this.facades) f.mat.setVector3('uCameraPos', cam);
    this.groundMat.setVector3('uCameraPos', cam);
    for (const w of this.windowMeshes) w.mat.setVector3('uCameraPos', cam);
    for (let i = 0; i < MAX_GROUPS; i++) {
      const g = s.groupColors[i];
      if (!g) {
        this.baseGroupColors[i * 4] = 0;
        this.baseGroupColors[i * 4 + 1] = 0;
        this.baseGroupColors[i * 4 + 2] = 0;
        this.baseGroupColors[i * 4 + 3] = 0;
        this.baseGroupColorsB[i * 4] = 0;
        this.baseGroupColorsB[i * 4 + 1] = 0;
        this.baseGroupColorsB[i * 4 + 2] = 0;
        this.baseGroupColorsB[i * 4 + 3] = 0;
        this.baseGroupFx[i * 4] = 0;
        this.baseGroupFx[i * 4 + 1] = 0;
        this.baseGroupFx[i * 4 + 2] = 1;
        this.baseGroupFx[i * 4 + 3] = 0;
        continue;
      }
      this.baseGroupColors[i * 4] = g.rgb[0];
      this.baseGroupColors[i * 4 + 1] = g.rgb[1];
      this.baseGroupColors[i * 4 + 2] = g.rgb[2];
      this.baseGroupColors[i * 4 + 3] = g.level;
      this.baseGroupColorsB[i * 4] = g.rgbB[0];
      this.baseGroupColorsB[i * 4 + 1] = g.rgbB[1];
      this.baseGroupColorsB[i * 4 + 2] = g.rgbB[2];
      this.baseGroupColorsB[i * 4 + 3] = g.fxAmount;
      this.baseGroupFx[i * 4] = g.fxType;
      this.baseGroupFx[i * 4 + 1] = g.fxSpeed;
      this.baseGroupFx[i * 4 + 2] = g.wavelength;
      this.baseGroupFx[i * 4 + 3] = 0;
    }
    for (let i = 0; i < MAX_GROUPS * 4; i++) {
      this.groupColorArr[i] = this.baseGroupColors[i];
      this.groupColorBArr[i] = this.baseGroupColorsB[i];
      this.groupFxArr[i] = this.baseGroupFx[i];
    }
    for (const f of this.facades) {
      f.mat.setArray4('uGroupColor', this.groupColorArr);
      f.mat.setArray4('uGroupColorB', this.groupColorBArr);
      f.mat.setArray4('uGroupFx', this.groupFxArr);
      f.mat.setFloat('uTime', time);
      const key = `${f.wall.buildingId}#${f.wall.edge}`;
      f.mat.setFloat('uSelectedWall', s.selectedWall === key ? 1 : 0);
    }
    for (const w of this.windowMeshes) {
      const comp = s.windowCompliance.get(w.id) ?? 0;
      w.mat.setFloat('uCheckMode', s.checkMode ? 1 : 0);
      w.mat.setFloat('uCompliance', comp);
      w.mat.setFloat('uTime', time);
    }
    this.showFixtures(s.showFixtures);
    this.showAim(s.showAim);
  }

  /**
   * Pick through the scene. Walls are pickable with `wallKey` metadata, luminaire
   * bodies carry `fixtureId`, so the viewport can drive selection and aim editing.
   */
  pick(x: number, y: number): { kind: 'fixture' | 'wall'; fixtureId?: string; wallKey?: string } | null {
    // Explicit ray + manual traversal: Scene.pick depends on pointer state and on
    // the camera having already drawn a frame, which is not reliable when the
    // event arrives in the same tick as a camera change.
    const ray = this.scene.createPickingRay(x, y, Matrix.Identity(), this.camera);
    let bestT = Infinity;
    let bestMesh: Mesh | null = null;
    const origin = ray.origin;
    const dir = ray.direction;
    for (const m of this.scene.meshes) {
      const md = m.metadata;
      if (!md || (!md.wallKey && !md.fixtureId) || !m.isEnabled() || !m.isVisible) continue;
      const info = ray.intersectsMesh(m as Mesh, false);
      const hitT = info?.pickedPoint ? Vector3.Distance(origin, info.pickedPoint) : Infinity;
      if (info?.hit && hitT < bestT) {
        bestT = hitT;
        bestMesh = m as Mesh;
      }
    }
    if (!bestMesh) return null;
    const md = bestMesh.metadata;
    if (md.fixtureId) return { kind: 'fixture', fixtureId: md.fixtureId };
    if (md.wallKey) return { kind: 'wall', wallKey: md.wallKey };
    return null;
  }

  /** World point under the cursor, found by intersecting the picked mesh. */
  pickPoint(x: number, y: number): Vector3 | null {
    const info = this.scene.pick(x, y, (m) => !!m.metadata?.picks);
    return info?.hit && info.pickedPoint ? info.pickedPoint : null;
  }

  /**
   * Aim editing: intersect the cursor ray with a plane through the fixture that
   * faces the camera, and return the new aim vector. This is the "drag the beam"
   * gesture — no gizmo handles needed, and it works at any view angle.
   */
  aimAtCursor(fixturePos: [number, number, number], x: number, y: number): [number, number, number] | null {
    const ray = this.scene.createPickingRay(x, y, Matrix.Identity(), this.camera);
    const p = new Vector3(...fixturePos);
    const planeNormal = this.camera.getForwardRay().direction.clone().scale(-1);
    const denom = Vector3.Dot(ray.direction, planeNormal);
    if (Math.abs(denom) < 1e-6) return null;
    const t = Vector3.Dot(p.subtract(ray.origin), planeNormal) / denom;
    if (t <= 0.01 || t > 500) return null;
    const hit = ray.origin.add(ray.direction.scale(t));
    const dir = hit.subtract(p);
    if (dir.length() < 0.15) return null;
    dir.normalize();
    return [dir.x, dir.y, dir.z];
  }

  setAimPreview(pos: [number, number, number], aim: [number, number, number]) {
    // reuse the aim lines' geometry: move the last gizmo pair we own
    if (!this.aimPreview) {
      const line = MeshBuilder.CreateLines('aimPreview', { points: [new Vector3(0, 0, 0), new Vector3(0, 1, 0)] }, this.scene);
      line.color = new Color3(0.35, 0.95, 0.65);
      line.isPickable = false;
      this.aimPreview = line as Mesh;
    }
    const p = new Vector3(...pos);
    const a = new Vector3(...aim).scale(2.2).add(p);
    this.aimPreview = this.rebuildLine(this.aimPreview, 'aimPreview', [p, a]);
    this.aimPreview.setEnabled(true);
  }

  hideAimPreview() {
    this.aimPreview?.setEnabled(false);
  }

  private aimPreview: Mesh | null = null;
  private rebuildLine(old: Mesh, name: string, points: Vector3[]): Mesh {
    old.dispose();
    const line = MeshBuilder.CreateLines(name, { points }, this.scene);
    line.color = new Color3(0.35, 0.95, 0.65);
    line.isPickable = false;
    return line as Mesh;
  }

  /** Bake statistics used by the performance panel. */
  bakeStats() {
    let texels = 0,
      walls = 0,
      maxLux = 0;
    for (const b of this.baked.values()) {
      walls++;
      texels += b.w * b.h;
      maxLux = Math.max(maxLux, b.maxLux);
    }
    return { walls, texels, maxLux };
  }

  resize() {
    this.engine.resize();
  }

  dispose() {
    this.engine.stopRenderLoop();
    this.scene.dispose();
    this.engine.dispose();
  }
}

function QuaternionFromAxisAngle(axis: Vector3, angle: number) {
  const half = angle / 2;
  const s = Math.sin(half);
  return new Quaternion(axis.x * s, axis.y * s, axis.z * s, Math.cos(half));
}

function QuaternionFromMatrix(m: Matrix) {
  // Babylon's Matrix -> Quaternion without importing the class at module scope
  const q = { x: 0, y: 0, z: 0, w: 0 };
  const trace = m.m[0] + m.m[5] + m.m[10];
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0);
    q.w = 0.25 / s;
    q.x = (m.m[6] - m.m[9]) * s;
    q.y = (m.m[8] - m.m[2]) * s;
    q.z = (m.m[1] - m.m[4]) * s;
  } else if (m.m[0] > m.m[5] && m.m[0] > m.m[10]) {
    const s = 2.0 * Math.sqrt(1.0 + m.m[0] - m.m[5] - m.m[10]);
    q.w = (m.m[6] - m.m[9]) / s;
    q.x = 0.25 * s;
    q.y = (m.m[4] + m.m[1]) / s;
    q.z = (m.m[8] + m.m[2]) / s;
  } else if (m.m[5] > m.m[10]) {
    const s = 2.0 * Math.sqrt(1.0 + m.m[5] - m.m[0] - m.m[10]);
    q.w = (m.m[8] - m.m[2]) / s;
    q.x = (m.m[4] + m.m[1]) / s;
    q.y = 0.25 * s;
    q.z = (m.m[9] + m.m[6]) / s;
  } else {
    const s = 2.0 * Math.sqrt(1.0 + m.m[10] - m.m[0] - m.m[5]);
    q.w = (m.m[1] - m.m[4]) / s;
    q.x = (m.m[8] + m.m[2]) / s;
    q.y = (m.m[9] + m.m[6]) / s;
    q.z = 0.25 * s;
  }
  // Babylon Quaternion is a class; return a plain object cast where used
  return q as any;
}
