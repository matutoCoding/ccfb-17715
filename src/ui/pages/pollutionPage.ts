// 光污染校核页：窗户垂直照度 / 溢散光 / UGR 眩光，Worker 后台计算
import { h, labeled, numberInput } from "../dom";
import { store } from "../../data/store";
import { storage } from "../../data/storage";
import type { AnalysisReport } from "../../core/types";
import type { Page, PageContext } from "./types";
import { toast } from "./streetPage";
import AnalysisWorker from "../../render/analysis.worker?worker";

export const pollutionPage: Page = {
  id: "pollution",
  enter(ctx: PageContext) {
    ctx.scene.setFalseColor(false);
  },
  renderPanel(ctx) {
    const wrap = h("div", { style: "display:flex;flex-direction:column;gap:16px" });
    wrap.append(h("h2", { class: "panel-title" }, "光污染校核"));

    const limits = store.state.scheme.limits;
    wrap.append(h("div", { class: "card" },
      h("h3", { class: "section" }, "限值设置"),
      h("div", { class: "row" },
        labeled("住户窗垂直照度 lx", numberInput(limits.windowVerticalLux, 1, (v) =>
          store.mutateScheme((s) => { s.limits.windowVerticalLux = Math.max(1, v); }))),
        labeled("溢散光比例 %", numberInput(limits.maxSpillRatio * 100, 1, (v) =>
          store.mutateScheme((s) => { s.limits.maxSpillRatio = Math.min(1, v / 100); }))),
        labeled("UGR 眩光限值", numberInput(limits.maxGlare, 1, (v) =>
          store.mutateScheme((s) => { s.limits.maxGlare = v; }))),
      ),
    ));

    const resultHost = h("div", { style: "display:flex;flex-direction:column;gap:14px" });
    wrap.append(resultHost);

    const runBtn = h("button", { class: "primary" }, "运行校核（Worker 后台）") as HTMLButtonElement;
    const status = h("span", { class: "muted" }, "");
    wrap.append(h("div", { class: "card" }, h("div", { class: "row" }, runBtn, status)));

    runBtn.addEventListener("click", () => {
      runBtn.disabled = true;
      status.textContent = "计算中…";
      const worker = new AnalysisWorker();
      const t0 = performance.now();
      worker.postMessage({
        scheme: store.state.scheme,
        luminaires: store.state.luminaires,
        photometrics: store.state.photometrics,
        samples: 768,
      });
      worker.onmessage = async (ev: MessageEvent<{ ok: boolean; report?: AnalysisReport; error?: string }>) => {
        worker.terminate();
        runBtn.disabled = false;
        if (!ev.data.ok || !ev.data.report) {
          status.textContent = "失败";
          toast(`校核失败：${ev.data.error}`, "bad");
          return;
        }
        const report = ev.data.report;
        const wallMs = (performance.now() - t0).toFixed(0);
        status.textContent = `完成，耗时 ${report.elapsedMs.toFixed(0)} ms（界面 ${wallMs} ms）`;
        store.setReport(report);
        await storage.saveReport(report);
        renderReport(report);
        // 3D 窗面标红
        const warn = new Map<string, number>();
        report.windows.filter((w) => !w.pass).forEach((w) => warn.set(w.windowId, w.lux));
        ctx.scene.setWindowWarnings(warn);
        toast(report.pass ? "校核通过 ✔" : "存在超限项，已在场景中标红", report.pass ? "ok" : "bad");
      };
    });

    const renderReport = (r: AnalysisReport) => {
      resultHost.replaceChildren();
      // 总览
      resultHost.append(h("div", { class: "stat-grid" },
        stat("窗户照度", r.windowPass ? "通过" : "超限", r.windowPass),
        stat("溢散光", `${(r.spill.spillRatio * 100).toFixed(1)}%`, r.spillPass),
        stat("眩光 UGR", r.glare[0] ? r.glare[0].index.toFixed(1) : "—", r.glarePass),
        stat("总功率", `${r.totalPower.toFixed(0)} W`, null),
      ));

      // 溢散光构成
      const s = r.spill;
      resultHost.append(h("div", { class: "card" },
        h("h3", { class: "section" }, "溢散光通量构成"),
        barRow("打到目标立面", s.targetRatio, "var(--ok)"),
        barRow("射向天空", s.skyRatio, "var(--bad)"),
        barRow("打到对面楼", s.otherBuildingRatio, "var(--warn)"),
        barRow("落到地面", s.groundFlux / s.totalFlux, "var(--accent-2)"),
        h("div", { class: "muted" },
          `总通量 ${s.totalFlux.toFixed(0)} lm · 上天 ${s.skyFlux.toFixed(0)} lm · 邻楼 ${s.otherBuildingFlux.toFixed(0)} lm · 限值 ${(store.state.scheme.limits.maxSpillRatio * 100).toFixed(0)}%`),
      ));

      // 眩光
      resultHost.append(h("div", { class: "card" },
        h("h3", { class: "section" }, "眩光指数（街道视点 UGR）"),
        h("table", {},
          h("thead", {}, h("tr", {}, h("th", {}, "视点"), h("th", { class: "num" }, "UGR"), h("th", { class: "num" }, "限值"), h("th", {}, "判定"))),
          h("tbody", {}, r.glare.map((g, i) => h("tr", {},
            h("td", {}, `街道视点 ${i + 1}`),
            h("td", { class: "num" }, g.index.toFixed(1)),
            h("td", { class: "num" }, String(store.state.scheme.limits.maxGlare)),
            h("td", {}, h("span", { class: `pill ${g.index <= store.state.scheme.limits.maxGlare ? "ok" : "bad"}` },
              g.index <= store.state.scheme.limits.maxGlare ? "合格" : "超限")),
          ))),
        ),
      ));

      // 每扇窗（超限优先排序）
      const wins = [...r.windows].sort((a, b) => b.lux - a.lux);
      resultHost.append(h("div", { class: "card" },
        h("h3", { class: "section" }, `每扇住户窗垂直照度（共 ${wins.length} 扇，前 200 行）`),
        h("div", { class: "scroll-box", style: "max-height:38vh" }, h("table", {},
          h("thead", {}, h("tr", {}, h("th", {}, "建筑"), h("th", {}, "窗 ID"), h("th", { class: "num" }, "照度 lx"), h("th", { class: "num" }, "限值"), h("th", {}, "判定"))),
          h("tbody", {}, wins.slice(0, 200).map((w) => {
            const b = store.state.scheme.street.buildings.find((x) => x.id === w.buildingId);
            return h("tr", {},
              h("td", {}, b?.name ?? w.buildingId),
              h("td", { class: "mono" }, w.windowId),
              h("td", { class: "num" }, w.lux.toFixed(1)),
              h("td", { class: "num" }, String(w.limit)),
              h("td", {}, h("span", { class: `pill ${w.pass ? "ok" : "bad"}` }, w.pass ? "合格" : "超限")),
            );
          })),
        )),
      ));

      // 导出 JSON 报告
      resultHost.append(h("div", { class: "card" },
        h("h3", { class: "section" }, "报告导出"),
        h("div", { class: "row" },
          h("button", { onclick: () => downloadJson(r, `report-${r.schemeId}.json`) }, "下载 JSON 校核报告"),
          h("button", { onclick: () => downloadCsv(r) }, "下载窗户照度 CSV"),
        ),
      ));
    };

    if (store.state.report) renderReport(store.state.report);
    return wrap;
  },
};

function stat(k: string, v: string, pass: boolean | null): HTMLElement {
  return h("div", { class: "stat" },
    h("span", { class: "k" }, k),
    h("span", { class: `v ${pass === null ? "" : pass ? "ok" : "bad"}` }, v),
  );
}

function barRow(label: string, ratio: number, color: string): HTMLElement {
  return h("div", {},
    h("div", { class: "row between", style: "margin-bottom:4px" }, h("span", { class: "muted" }, label), h("span", { class: "mono" }, `${(ratio * 100).toFixed(1)}%`)),
    h("div", { class: "bar" }, h("i", { style: `width:${Math.min(100, ratio * 100)}%;background:${color}` })),
  );
}

function downloadJson(obj: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  triggerDownload(blob, filename);
}

function downloadCsv(r: AnalysisReport) {
  const lines = ["buildingId,windowId,lux,limit,pass"];
  for (const w of r.windows) lines.push(`${w.buildingId},${w.windowId},${w.lux.toFixed(2)},${w.limit},${w.pass}`);
  triggerDownload(new Blob([lines.join("\n")], { type: "text/csv" }), "window-illuminance.csv");
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
