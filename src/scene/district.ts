// 街区建模: 建筑按轮廓x层数挤出, 立面材质/反射率, 住户窗实例化标记
import * as BABYLON from '@babylonjs/core';
import { DistrictSpec, BuildingSpec } from '../types';
import { GpuLights } from './gpuLights';
import { createFacadeMaterial, createWindowMaterial } from './shaders';
import { WindowPoint, V } from '../core/illum';
import { mulberry32 } from '../core/util';

export interface LightReceiver {
  mat: BABYLON.ShaderMaterial;
  center: { x: number; y: number; z: number };
  radius: number;
}

export interface BuiltDistrict {
  root: BABYLON.TransformNode;
  buildings: { mesh: BABYLON.Mesh; spec: BuildingSpec }[];
  windowMesh: BABYLON.Mesh;
  windows: WindowPoint[];
  receivers: LightReceiver[];
  setWindowFlags(overIds: Set<string> | null): void;
  dispose(): void;
}

export const MATERIAL_TINT: Record<BuildingSpec['material'], [number, number, number]> = {
  stone: [0.82, 0.76, 0.66],
  glass: [0.4, 0.5, 0.62],
  paint: [0.9, 0.9, 0.87],
};

export const MATERIAL_LABEL: Record<BuildingSpec['material'], string> = {
  stone: '石材', glass: '玻璃', paint: '涂料',
};

const GLASS_COLOR: [number, number, number] = [0.05, 0.08, 0.13];
const RESI_COLOR: [number, number, number] = [0.32, 0.22, 0.09]; // 住户窗暖光
const FLAG_COLOR: [number, number, number] = [1.0, 0.12, 0.12];  // 超限标红

/** 建筑四个立面: 外法线 / 面宽 / 面心 */
export function buildingFacades(b: BuildingSpec): { nx: number; nz: number; width: number; cx: number; cz: number }[] {
  return [
    { nx: 0, nz: -Math.sign(b.z) || -1, width: b.width, cx: b.x, cz: b.z - Math.sign(b.z) * b.depth / 2 }, // 朝街面
    { nx: 0, nz: Math.sign(b.z) || 1, width: b.width, cx: b.x, cz: b.z + Math.sign(b.z) * b.depth / 2 },
    { nx: 1, nz: 0, width: b.depth, cx: b.x + b.width / 2, cz: b.z },
    { nx: -1, nz: 0, width: b.depth, cx: b.x - b.width / 2, cz: b.z },
  ];
}

export function buildDistrict(
  scene: BABYLON.Scene,
  spec: DistrictSpec,
  gpu: GpuLights,
  opts: { layerMask?: number } = {},
): BuiltDistrict {
  const layerMask = opts.layerMask ?? 0x0fffffff;
  const root = new BABYLON.TransformNode('district', scene);
  const receivers: LightReceiver[] = [];
  const buildings: { mesh: BABYLON.Mesh; spec: BuildingSpec }[] = [];
  const windows: WindowPoint[] = [];
  const windowMatrices: BABYLON.Matrix[] = [];
  const windowBaseColors: number[] = [];

  for (const b of spec.buildings) {
    const h = b.floors * b.floorHeight;
    const mesh = BABYLON.MeshBuilder.CreateBox(
      `bld_${b.id}`, { width: b.width, height: h, depth: b.depth }, scene);
    mesh.position.set(b.x, h / 2, b.z);
    mesh.layerMask = layerMask;
    mesh.metadata = { buildingId: b.id };
    mesh.parent = root;

    const mat = createFacadeMaterial(scene, `mat_${b.id}`);
    const tint = MATERIAL_TINT[b.material];
    mat.setColor3('uAlbedo', new BABYLON.Color3(tint[0] * b.albedo, tint[1] * b.albedo, tint[2] * b.albedo));
    gpu.bindMaterial(mat);
    mesh.material = mat;
    receivers.push({
      mat,
      center: { x: b.x, y: h / 2, z: b.z },
      radius: 0.5 * Math.sqrt(b.width ** 2 + b.depth ** 2 + h ** 2),
    });
    buildings.push({ mesh, spec: b });

    // 窗户(薄实例)
    const rng = mulberry32(spec.seed * 7919 + buildings.length * 131);
    const facades = buildingFacades(b);
    for (const f of facades) {
      const cols = Math.max(1, Math.floor(f.width / 3));
      for (let r = 0; r < b.floors; r++) {
        for (let c = 0; c < cols; c++) {
          if (rng() > b.windowRatio) continue;
          const along = -f.width / 2 + ((c + 0.5) / cols) * f.width;
          const wy = r * b.floorHeight + b.floorHeight * 0.55;
          let wx: number, wz: number, rotY: number;
          if (f.nx === 0) {
            wx = f.cx + along;
            wz = f.cz + f.nz * 0.07;
            rotY = f.nz > 0 ? 0 : Math.PI;
          } else {
            wx = f.cx + f.nx * 0.07;
            wz = f.cz + along;
            rotY = f.nx > 0 ? Math.PI / 2 : -Math.PI / 2;
          }
          const m = BABYLON.Matrix.Compose(
            new BABYLON.Vector3(1, 1, 1),
            BABYLON.Quaternion.RotationAxis(BABYLON.Axis.Y, rotY),
            new BABYLON.Vector3(wx, wy, wz),
          );
          const idx = windows.length;
          windows.push({
            id: `w${idx}`,
            buildingId: b.id,
            pos: V(wx, wy, wz),
            normal: V(f.nx, 0, f.nz),
            residential: b.residential,
            index: idx,
          });
          windowMatrices.push(m);
          const col = b.residential ? RESI_COLOR : GLASS_COLOR;
          windowBaseColors.push(col[0], col[1], col[2], 1);
        }
      }
    }
  }

  // 窗户实例网格
  const winMesh = BABYLON.MeshBuilder.CreatePlane('windows', { width: 1.5, height: 1.4 }, scene);
  winMesh.layerMask = layerMask;
  winMesh.parent = root;
  const winMat = createWindowMaterial(scene, 'winMat');
  winMesh.material = winMat;
  winMesh.thinInstanceAdd(windowMatrices);
  const colorArr = new Float32Array(windowBaseColors);
  winMesh.thinInstanceSetBuffer('color', colorArr, 4);
  winMesh.alwaysSelectAsActiveMesh = true;

  // 地面(3x3 块, 每块独立灯具列表, 沥青反射率)
  const groundMeshes: BABYLON.Mesh[] = [];
  const TILE = 220;
  for (let gx = -1; gx <= 1; gx++) {
    for (let gz = -1; gz <= 1; gz++) {
      const g = BABYLON.MeshBuilder.CreateGround(`gnd_${gx}_${gz}`, { width: TILE, height: TILE }, scene);
      g.position.set(gx * TILE, 0, gz * TILE);
      g.layerMask = layerMask;
      g.parent = root;
      g.metadata = { ground: true };
      const gm = createFacadeMaterial(scene, `gmat_${gx}_${gz}`);
      gm.setColor3('uAlbedo', new BABYLON.Color3(0.1, 0.1, 0.11));
      gpu.bindMaterial(gm);
      g.material = gm;
      receivers.push({ mat: gm, center: { x: gx * TILE, y: 0, z: gz * TILE }, radius: TILE * 0.71 });
      groundMeshes.push(g);
    }
  }

  return {
    root,
    buildings,
    windowMesh: winMesh,
    windows,
    receivers,
    setWindowFlags(overIds: Set<string> | null) {
      const arr = new Float32Array(windowBaseColors);
      if (overIds) {
        for (const w of windows) {
          if (overIds.has(w.id)) {
            arr[w.index * 4] = FLAG_COLOR[0];
            arr[w.index * 4 + 1] = FLAG_COLOR[1];
            arr[w.index * 4 + 2] = FLAG_COLOR[2];
          }
        }
      }
      winMesh.thinInstanceSetBuffer('color', arr, 4);
    },
    dispose() {
      root.dispose(false, true);
    },
  };
}
