import type { DesignScheme } from '../core/design';
import type { LuminaireType } from '../core/luminaire';
import type { SchemeAnalysis } from '../core/analysis';
import { MATERIALS } from '../core/geometry';

/**
 * Portable scheme export: the JSON carries the full IES text of every fixture type
 * it references, so a design can be reopened on a machine that has none of the
 * original catalog files.
 */
export function schemeToJson(scheme: DesignScheme, analysis: SchemeAnalysis | null, types: Map<string, LuminaireType>) {
  const usedTypeIds = Array.from(new Set(scheme.fixtures.map((f) => f.typeId)));
  return {
    format: 'facade-flood-scheme',
    version: 1,
    exportedAt: new Date().toISOString(),
    scheme: {
      name: scheme.name,
      targets: scheme.targets,
      notes: scheme.notes,
      timeline: scheme.timeline,
      fixtures: scheme.fixtures,
    },
    luminaires: usedTypeIds
      .map((id) => {
        const t = types.get(id);
        if (!t) return null;
        return {
          id: t.id,
          name: t.name,
          brand: t.brand,
          kind: t.kind,
          power: t.power,
          cct: t.cct,
          rgb: t.rgb,
          length: t.length,
          ies: t.iesText,
        };
      })
      .filter(Boolean),
    metrics: analysis
      ? {
          totalLumens: analysis.summary.totalLumens,
          totalPowerW: analysis.summary.totalPowerW,
          windowExceedCount: analysis.summary.windowExceedCount,
          skyPct: analysis.summary.skyPct,
          otherFacadePct: analysis.summary.otherFacadePct,
          glareGr: analysis.summary.glareGr,
          avgLuminance: analysis.summary.avgLuminance,
        }
      : null,
  };
}

export function exportSchemeJson(scheme: DesignScheme, analysis: SchemeAnalysis | null, types: Map<string, LuminaireType>) {
  const json = JSON.stringify(schemeToJson(scheme, analysis, types), null, 2);
  downloadText(json, `${scheme.name}-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
}

export function downloadText(text: string, filename: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** CSV of every residential window's vertical illuminance, for the report appendix. */
export function windowsToCsv(analysis: SchemeAnalysis): string {
  const rows = [
    ['buildingId', 'building', 'wallIndex', 'floor', 'bay', 'evAvgLux', 'evMaxLux', 'limitLux', 'ratio', 'exceed'],
  ];
  for (const w of analysis.windows) {
    rows.push([
      w.window.buildingId,
      '',
      String(w.window.wallIndex),
      String(w.window.floor + 1),
      String(w.window.bay + 1),
      w.evAvg.toFixed(3),
      w.evMax.toFixed(3),
      w.limit.toFixed(2),
      w.ratio.toFixed(3),
      w.exceed ? 'YES' : '',
    ]);
  }
  return rows.map((r) => r.join(',')).join('\n');
}
