// 校核 Worker：在后台线程跑完整光污染分析
import { runAnalysis } from "../core/analysis";
import type { LuminaireDef, PhotometricData, Scheme } from "../core/types";

export interface AnalysisRequest {
  scheme: Scheme;
  luminaires: LuminaireDef[];
  photometrics: PhotometricData[];
  samples?: number;
}

self.onmessage = (ev: MessageEvent<AnalysisRequest>) => {
  const { scheme, luminaires, photometrics, samples } = ev.data;
  try {
    const report = runAnalysis(scheme, luminaires, photometrics, { samples: samples ?? 768 });
    (self as unknown as Worker).postMessage({ ok: true, report });
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: (err as Error).message });
  }
};
