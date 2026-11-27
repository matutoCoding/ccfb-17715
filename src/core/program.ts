// 动态灯光节目：时间线 cue 插值、颜色渐变、流动跑灯
import type { Cue, CueState, LightingProgram, PlacementDef } from "./types";
import { clamp, lerp } from "./math3d";

export interface SampledState {
  intensity: number;
  rgb: [number, number, number] | null;
}

const DEFAULT_STATE: SampledState = { intensity: 1, rgb: null };

function lerpRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** 在时间线上采样某分组的状态（cue 间线性渐变） */
export function sampleGroup(program: LightingProgram, groupId: string, t: number): SampledState {
  const cues = program.cues
    .filter((c) => c.states[groupId])
    .sort((a, b) => a.t - b.t);
  if (cues.length === 0) return DEFAULT_STATE;
  if (t <= cues[0].t) return normalize(cues[0].states[groupId]);
  const last = cues[cues.length - 1];
  if (t >= last.t) return normalize(last.states[groupId]);

  let a: Cue = cues[0];
  let b: Cue = last;
  for (let i = 0; i < cues.length - 1; i++) {
    if (t >= cues[i].t && t <= cues[i + 1].t) {
      a = cues[i];
      b = cues[i + 1];
      break;
    }
  }
  const sa = normalize(a.states[groupId]);
  const sb = normalize(b.states[groupId]);
  const span = Math.max(1e-6, b.t - a.t);
  const k = clamp((t - a.t) / span, 0, 1);
  // 缓动用 fade 控制：fade<=0 线性，否则 smoothstep
  const eased = b.fade > 0 ? k * k * (3 - 2 * k) : k;
  return {
    intensity: lerp(sa.intensity, sb.intensity, eased),
    rgb: sa.rgb && sb.rgb ? lerpRgb(sa.rgb, sb.rgb, eased) : sb.rgb ?? sa.rgb,
  };
}

function normalize(s: CueState): SampledState {
  return { intensity: s.intensity, rgb: s.rgb ? [s.rgb[0], s.rgb[1], s.rgb[2]] : null };
}

/**
 * 整节目采样 → 每个 placement 的最终状态。
 * 流动效果：同组内按 memberIndex 相位偏移，形成跑灯。
 */
export function sampleProgram(
  program: LightingProgram,
  placements: PlacementDef[],
  t: number
): Map<string, SampledState> {
  const out = new Map<string, SampledState>();
  const tt = t % program.duration;
  for (const group of program.groups) {
    const base = sampleGroup(program, group.id, tt);
    const members = placements.filter((p) => group.placementIds.includes(p.id));
    members.forEach((p, idx) => {
      const cue = activeCue(program, group.id, tt);
      let state = base;
      if (cue?.states[group.id]?.flow) {
        // 跑灯：正弦相位沿成员顺序推进
        const phase = (tt * 2 + idx / Math.max(1, members.length)) % 1;
        const wave = 0.25 + 0.75 * Math.max(0, Math.sin(phase * Math.PI * 2));
        state = { intensity: base.intensity * wave, rgb: base.rgb };
      }
      out.set(p.id, state);
    });
  }
  return out;
}

function activeCue(program: LightingProgram, groupId: string, t: number): Cue | null {
  const cues = program.cues.filter((c) => c.states[groupId]).sort((a, b) => b.t - a.t);
  return cues.find((c) => c.t <= t) ?? cues[cues.length - 1] ?? null;
}

/** 构造一个带渐变+流动的演示节目 */
export function createDemoProgram(placements: PlacementDef[]): LightingProgram {
  const groupIds = Array.from(new Set(placements.map((p) => p.groupId).filter(Boolean))) as string[];
  const groups = groupIds.map((id) => ({
    id,
    name: id,
    placementIds: placements.filter((p) => p.groupId === id).map((p) => p.id),
  }));
  const warm: [number, number, number] = [1, 0.78, 0.5];
  const cool: [number, number, number] = [0.5, 0.75, 1];
  const cues: Cue[] = [];
  groups.forEach((g, gi) => {
    const alt = gi % 2 === 0;
    cues.push({
      id: `cue-${g.id}-0`, t: 0, fade: 1,
      states: { [g.id]: { intensity: 0.9, rgb: alt ? warm : cool } },
    });
    cues.push({
      id: `cue-${g.id}-1`, t: 8, fade: 1,
      states: { [g.id]: { intensity: 0.5, rgb: alt ? cool : warm, flow: true } },
    });
    cues.push({
      id: `cue-${g.id}-2`, t: 16, fade: 1,
      states: { [g.id]: { intensity: 0.9, rgb: alt ? warm : cool } },
    });
  });
  return { id: "prog-demo", name: "演示节目（暖冷渐变+流动）", duration: 24, groups, cues };
}
