import type { Building, FacadeMaterial } from './geometry';
import type { Fixture } from './luminaire';
import type { Zone } from './compliance';
import type { RGB } from './color';

export interface CameraView {
  id: string;
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  kind: 'street' | 'distant' | 'aerial' | 'free';
}

export interface TimelineKey {
  /** seconds */
  t: number;
  color: RGB;
  /** 0..1 relative brightness for the group */
  level: number;
}

export interface TimelineTrack {
  group: string;
  label: string;
  keys: TimelineKey[];
  /** flowing gradient effect settings for this group */
  fx: {
    type: 'none' | 'flow' | 'chase' | 'breathe' | 'gradient';
    /** metres per second along the facade for flow/chase */
    speed: number;
    /** 0..1 strength */
    amount: number;
    /** second colour for two-tone effects */
    colorB: RGB;
    /** spatial wavelength in metres for flow/gradient */
    wavelength: number;
  };
}

export interface Timeline {
  duration: number;
  loop: boolean;
  tracks: TimelineTrack[];
}

export interface DesignScheme {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  fixtures: Fixture[];
  timeline: Timeline;
  /** per-surface luminance targets in cd/m² */
  targets: { facadeLuminance: number; uniformityMin: number };
  notes: string;
}

export interface Project {
  id: string;
  name: string;
  /** ISO date string */
  createdAt: string;
  updatedAt: string;
  zone: Zone;
  curfew: 'pre' | 'post';
  buildings: Building[];
  streetWidth: number;
  /** scheme A and optional scheme B for comparison */
  schemes: DesignScheme[];
  views: CameraView[];
  /** which scheme is being edited */
  activeSchemeId: string;
  /** compare mode: B shown side by side */
  compareSchemeId: string | null;
  /** ambient background luminance for the preview, cd/m² */
  ambient: { skyLuminance: number; streetLuminance: number; moon: boolean };
}

export const DEFAULT_ZONE: Zone = 'E2';

export function uid(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
}

export function emptyTimeline(): Timeline {
  return {
    duration: 24,
    loop: true,
    tracks: [],
  };
}

export function defaultViews(): CameraView[] {
  return [
    {
      id: 'street',
      name: '街道视点',
      kind: 'street',
      position: [0, 1.65, 26],
      target: [0, 14, -6],
      fov: 0.95,
    },
    {
      id: 'distant',
      name: '远处视点',
      kind: 'distant',
      position: [96, 34, 118],
      target: [4, 12, -4],
      fov: 0.72,
    },
    {
      id: 'aerial',
      name: '鸟瞰',
      kind: 'aerial',
      position: [58, 96, 84],
      target: [0, 8, 0],
      fov: 0.85,
    },
  ];
}

export function newScheme(name: string): DesignScheme {
  return {
    id: uid('scheme'),
    name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    fixtures: [],
    timeline: {
      duration: 24,
      loop: true,
      tracks: [
        {
          group: 'A',
          label: 'A 组 · 主立面',
          keys: [
            { t: 0, color: { r: 1, g: 0.92, b: 0.78 }, level: 1 },
            { t: 12, color: { r: 1, g: 0.55, b: 0.25 }, level: 0.8 },
            { t: 24, color: { r: 1, g: 0.92, b: 0.78 }, level: 1 },
          ],
          fx: { type: 'gradient', speed: 0.4, amount: 0.35, colorB: { r: 0.25, g: 0.55, b: 1 }, wavelength: 18 },
        },
      ],
    },
    targets: { facadeLuminance: 8, uniformityMin: 0.4 },
    notes: '',
  };
}

/** Material label helper kept here so data files don't import geometry. */
export const MATERIAL_LABELS: Record<FacadeMaterial, string> = {
  stone: '石材',
  glass: '玻璃',
  paint: '涂料',
};
