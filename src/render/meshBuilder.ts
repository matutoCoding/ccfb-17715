// Babylon 网格构建：建筑挤出体、立面发光着色层、窗户实例、地面道路
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { BlockDef, BuildingDef, WindowDef } from '../core/types';
import { DEFAULT_REFLECTANCE, MATERIAL_LABEL } from '../core/types';
import { buildFacades, FacadeEdge, pointOnFacade } from '../core/geometry';

export interface BuildingMeshes {
  building: BuildingDef;
  body: Mesh;
  facadeMeshes: { edge: FacadeEdge; mesh: Mesh }[];
  windowMesh: Mesh;
}

const MAT_COLOR: Record<string, Color3> = {
  stone: new Color3(0.62, 0.58, 0.52),
  glass: new Color3(0.25, 0.35, 0.42),
  paint: new Color3(0.78, 0.76, 0.72),
};

/** footprint 在 XZ 平面的有符号面积（>0 表示逆时针，俯视 +Y） */
function signedAreaXZ(pts: { x: number; z: number }[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}

/**
 * 凸多边形 footprint 沿 Y 挤出为棱柱（不依赖 earcut）。
 * 侧面四边形 + 顶/底扇形三角化，法向由顶点数据自动计算。
 */
function prismVertexData(footprint: [number, number, number][], height: number): VertexData {
  const n = footprint.length;
  const positions: number[] = [];
  const indices: number[] = [];
  // 底/顶角点
  for (const p of footprint) positions.push(p[0], 0, p[2]);
  for (const p of footprint) positions.push(p[0], height, p[2]);
  const bottomCentroid = 2 * n;
  const topCentroid = 2 * n + 1;
  let cx = 0;
  let cz = 0;
  for (const p of footprint) {
    cx += p[0];
    cz += p[2];
  }
  cx /= n;
  cz /= n;
  positions.push(cx, 0, cz, cx, height, cz);

  const ccw = signedAreaXZ(footprint.map((p) => ({ x: p[0], z: p[2] }))) > 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    // 侧面：底边 i,j 与顶边 n+i,n+j，绕序使法向朝外
    if (ccw) indices.push(i, n + i, n + j, i, n + j, j);
    else indices.push(i, j, n + j, i, n + j, n + i);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    // 顶盖（+Y）与底盖（-Y），绕序相反
    if (ccw) {
      indices.push(topCentroid, n + i, n + j);
      indices.push(bottomCentroid, j, i);
    } else {
      indices.push(topCentroid, n + j, n + i);
      indices.push(bottomCentroid, i, j);
    }
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  return vd;
}

/** 单个矩形面片（用于立面）的顶点数据，面朝外法向 */
function quadVertexData(edge: FacadeEdge, outward = 0.015): VertexData {
  const n = edge.normal;
  const a = new Vector3(edge.a[0] + n[0] * outward, edge.a[1], edge.a[2] + n[2] * outward);
  const b = new Vector3(edge.b[0] + n[0] * outward, edge.b[1], edge.b[2] + n[2] * outward);
  const c = new Vector3(edge.topB[0] + n[0] * outward, edge.topB[1], edge.topB[2] + n[2] * outward);
  const d = new Vector3(edge.topA[0] + n[0] * outward, edge.topA[1], edge.topA[2] + n[2] * outward);
  const positions = [a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z];
  const indices = [0, 1, 2, 0, 2, 3];
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  return vd;
}

/** 构造全部建筑与窗户，返回可更新的网格句柄 */
export function buildBlockMeshes(scene: Scene, block: BlockDef): {
  buildingMeshes: BuildingMeshes[];
  facadeMap: Map<string, FacadeEdge[]>;
  windowDefs: WindowDef[];
} {
  const facadeMap = buildFacades(block);
  const buildingMeshes: BuildingMeshes[] = [];
  const windowDefs: WindowDef[] = [];

  block.buildings.forEach((b, bi) => {
    const h = b.floors * b.floorHeight;
    // 自写棱柱挤出（避免 Babylon ExtrudePolygon 对全局 earcut 的依赖）
    const body = new Mesh(`body-${b.id}`, scene);
    prismVertexData(b.footprint, h).applyToMesh(body);
    const bodyMat = new StandardMaterial(`bodymat-${b.id}`, scene);
    bodyMat.diffuseColor = new Color3(0.45, 0.44, 0.43);
    bodyMat.specularColor = new Color3(0.05, 0.05, 0.05);
    body.material = bodyMat;

    // 立面发光层（每条边一个 quad，稍后绑定 ShaderMaterial）
    const edges = facadeMap.get(b.id)!;
    const facadeMeshes = edges.map((edge) => {
      const mesh = new Mesh(`facade-${b.id}-${edge.index}`, scene);
      quadVertexData(edge).applyToMesh(mesh);
      mesh.metadata = { buildingId: b.id, facadeIndex: edge.index, material: b.materials[edge.index] };
      return { edge, mesh };
    });

    // 窗户：先收集全部窗的世界矩阵，用一个 InstancedMesh 渲染
    b.windows.forEach((w) => windowDefs.push(w));
    const windows = buildWindowInstances(scene, b, edges);

    buildingMeshes.push({ building: b, body, facadeMeshes, windowMesh: windows });
    void bi;
  });

  // 地面 + 街道
  const ground = MeshBuilder.CreateGround('ground', { width: block.groundWidth + 30, height: block.groundDepth + 30, subdivisions: 2 }, scene);
  const gmat = new StandardMaterial('groundMat', scene);
  gmat.diffuseColor = new Color3(0.12, 0.13, 0.14);
  gmat.specularColor = new Color3(0.02, 0.02, 0.02);
  ground.material = gmat;
  ground.position.y = -0.02;

  return { buildingMeshes, facadeMap, windowDefs };
}

/** 单栋楼的窗户实例化网格（薄片 box，贴在立面外） */
function buildWindowInstances(scene: Scene, b: BuildingDef, edges: FacadeEdge[]): Mesh {
  const prototype = MeshBuilder.CreateBox(`winproto-${b.id}`, { width: 1, height: 1, depth: 0.06 }, scene);
  const mat = new StandardMaterial(`winmat-${b.id}`, scene);
  mat.emissiveColor = new Color3(0.5, 0.42, 0.28); // 暖光窗
  mat.disableLighting = true;
  prototype.material = mat;
  prototype.setEnabled(false);

  const wins = b.windows;
  if (wins.length === 0) return prototype;
  const instances = wins.map((w, i) => {
    const edge = edges[w.facadeIndex];
    const p = pointOnFacade(edge, w.u, w.v);
    const inst = prototype.createInstance(`win-${b.id}-${i}`);
    inst.scaling.x = w.width;
    inst.scaling.y = w.height;
    inst.scaling.z = 1;
    // 朝向：盒子默认 z 面，转到立面外法向
    inst.position = new Vector3(p[0] + edge.normal[0] * 0.06, p[1], p[2] + edge.normal[2] * 0.06);
    inst.rotation.y = Math.atan2(edge.normal[0], edge.normal[2]);
    inst.metadata = { windowId: w.id, buildingId: b.id };
    return inst;
  });
  void instances;
  return prototype;
}

export function materialColor(kind: string): Color3 {
  return MAT_COLOR[kind] ?? MAT_COLOR.paint;
}

export function reflectanceOf(b: BuildingDef, facadeIndex: number): number {
  return b.reflectance[facadeIndex] ?? DEFAULT_REFLECTANCE[b.materials[facadeIndex] ?? 'paint'];
}

export function materialLabel(kind: string): string {
  return MATERIAL_LABEL[kind as keyof typeof MATERIAL_LABEL] ?? kind;
}
