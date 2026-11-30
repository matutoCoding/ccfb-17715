import { useCallback, useMemo } from 'react';
import type { Project, DesignScheme } from '../core/design';
import type { LuminaireType } from '../core/luminaire';
import type { LightEnv } from '../core/analysis';
import { prepareLights } from '../core/analysis';
import { bakeWalls, type BakedWall } from '../render/bake';
import { buildWalls } from '../core/geometry';

export interface AnalysisBundle {
  env: LightEnv;
  baked: Map<string, BakedWall>;
  groupOrder: string[];
}

/**
 * Baking is the expensive step (it evaluates the full light loop per texel).
 * Memoised on the fixture array identity, which only changes when a fixture is
 * added, moved, re-aimed or dimmed — never when the timeline animates.
 */
export function useAnalysisBundle(project: Project, scheme: DesignScheme, types: Map<string, LuminaireType>): AnalysisBundle & { bakeMs: number } {
  return useMemo(() => {
    const t0 = performance.now();
    const env = prepareLights(scheme, types);
    const walls = project.buildings.flatMap((b) => buildWalls(b));
    const { baked, groupOrder } = bakeWalls(walls, env, scheme.timeline.tracks.map((t) => t.group));
    return { env, baked, groupOrder, bakeMs: performance.now() - t0 };
  }, [project.buildings, scheme.fixtures, scheme.timeline.tracks, types]);
}
