// 灯具可视化: 锥体 + 瞄准线, 支持选择/拖拽
import * as BABYLON from '@babylonjs/core';
import { PlacedLight } from '../types';
import { rotateByQuat, V } from '../core/illum';

export class LuminaireViz {
  root: BABYLON.TransformNode;
  meshes = new Map<string, BABYLON.Mesh>();
  private lines: BABYLON.LinesMesh[] = [];

  constructor(private scene: BABYLON.Scene) {
    this.root = new BABYLON.TransformNode('lumViz', scene);
  }

  refresh(
    lights: PlacedLight[],
    colorOf: (l: PlacedLight) => [number, number, number],
  ): void {
    const seen = new Set<string>();
    for (const l of lights) {
      seen.add(l.id);
      let mesh = this.meshes.get(l.id);
      if (!mesh) {
        mesh = BABYLON.MeshBuilder.CreateCylinder(`lum_${l.id}`, {
          diameterTop: 0.06, diameterBottom: 0.4, height: 0.7, tessellation: 10,
        }, this.scene);
        const mat = new BABYLON.StandardMaterial(`lumat_${l.id}`, this.scene);
        mat.disableLighting = true;
        mesh.material = mat;
        mesh.metadata = { lightId: l.id };
        mesh.parent = this.root;
        this.meshes.set(l.id, mesh);
      }
      mesh.position.set(l.position[0], l.position[1], l.position[2]);
      mesh.rotationQuaternion = new BABYLON.Quaternion(
        l.quaternion[0], l.quaternion[1], l.quaternion[2], l.quaternion[3]);
      const c = colorOf(l);
      const mat = mesh.material as BABYLON.StandardMaterial;
      mat.emissiveColor = new BABYLON.Color3(
        Math.min(1, c[0] * l.dimmer + 0.15),
        Math.min(1, c[1] * l.dimmer + 0.15),
        Math.min(1, c[2] * l.dimmer + 0.15));
    }
    for (const [id, mesh] of this.meshes) {
      if (!seen.has(id)) { mesh.dispose(); this.meshes.delete(id); }
    }
    // 瞄准线
    for (const lm of this.lines) lm.dispose();
    this.lines = [];
    for (const l of lights) {
      const axis = rotateByQuat(V(0, -1, 0), l.quaternion);
      const p0 = new BABYLON.Vector3(l.position[0], l.position[1], l.position[2]);
      const p1 = p0.add(new BABYLON.Vector3(axis.x, axis.y, axis.z).scale(2.5));
      const line = BABYLON.MeshBuilder.CreateLines(`aim_${l.id}`, { points: [p0, p1] }, this.scene);
      line.color = new BABYLON.Color3(0.5, 0.7, 1);
      line.alpha = 0.5;
      line.parent = this.root;
      line.isPickable = false;
      this.lines.push(line);
    }
  }

  setEnabled(on: boolean): void {
    this.root.setEnabled(on);
  }

  dispose(): void {
    this.root.dispose(false, true);
  }
}
