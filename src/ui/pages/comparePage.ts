// 方案对比页：两个独立 Babylon 视口并排，指标对照
import { h } from "../dom";
import { store } from "../../data/store";
import { runAnalysis } from "../../core/analysis";
import { LightingScene } from "../../render/lightingScene";
import type { AnalysisReport, Scheme } from "../../core/types";
import type { Page, PageContext } from "./types";
import { toast } from "./streetPage";

interface CompareSlot {
  scheme: Scheme;
  scene: LightingScene | null;
  report: AnalysisReport | null;
}

let compareCleanup: (() => void) | null = null;

export const comparePage: Page = {
  id: "compare",
  renderPanel() {
    const wrap = h("div", { style: "display:flex;flex-direction:column;gap:16px" });
    wrap.append(h("h2", { class: "panel-title" }, "方案对比"));

    // 主视图区隐藏，对比页用双小视口，面板占满整行
    const mainViewport = document.getElementById("viewport") as HTMLElement;
    mainViewport.style.display = "none";
    const main = document.getElementById("main") as HTMLElement;
    main.style.gridTemplateColumns = "1fr";
    const panel = document.getElementById("panel") as HTMLElement;
    panel.style.borderLeft = "none";

    const grid = h("div", { class: "compare-grid" });
    const panelSlot = h("div", { style: "display:flex;flex-direction:column;gap:16px" });
    wrap.append(grid, panelSlot);

    const slots: CompareSlot[] = [
      { scheme: structuredClone(store.state.scheme), scene: null, report: null },
      { scheme: structuredClone(store.state.scheme), scene: null, report: null },
    ];

    const savedSchemes = store.state.savedSchemes;
    const options = (): [string, string][] => [
      [slots[0].scheme.id, `${slots[0].scheme.name}（当前）`],
      ...savedSchemes.filter((s) => s.id !== slots[0].scheme.id).map((s) => [s.id, s.name] as [string, string]),
    ];

    const buildSlot = (index: number) => {
      const card = h("div", { class: "card", style: "padding:0;overflow:hidden" });
      const canvasWrap = h("div", { class: "compare-canvas-wrap" });
      const label = h("div", { class: "compare-label" }, slots[index].scheme.name);
      const canvas = document.createElement("canvas");
      canvasWrap.append(label, canvas);
      card.append(canvasWrap);
      grid.append(card);

      // 延迟初始化引擎（元素挂载后）
      queueMicrotask(() => {
        const ls = new LightingScene(canvas, slots[index].scheme, store.state.luminaires, store.state.photometrics);
        ls.setDistantView();
        ls.setAimLinesVisible(false);
        ls.setLampMeshesVisible(false);
        ls.start();
        slots[index].scene = ls;
      });

      return { card, label, canvasWrap };
    };

    const ui0 = buildSlot(0);
    const ui1 = buildSlot(1);

    // 指标对照表
    const metrics = h("div", { class: "card" });
    panelSlot.append(
      h("div", { class: "card" },
        h("h3", { class: "section" }, "选择对比方案"),
        h("div", { class: "row" },
          h("span", { class: "muted" }, "右侧方案："),
          schemeSelect(slots, 1, () => {
            ui1.label.textContent = slots[1].scheme.name;
            slots[1].scene?.replaceScheme(slots[1].scheme);
          }),
          h("button", {
            class: "primary",
            onclick: () => {
              runBoth();
            },
          }, "运行双方案校核"),
        ),
        h("p", { class: "muted" }, "左侧固定为当前工作方案；右侧可从 IndexedDB 已存方案中选择。"),
      ),
      metrics,
    );

    const runBoth = () => {
      metrics.replaceChildren(h("h3", { class: "section" }, "指标对照（计算中…）"));
      setTimeout(() => {
        try {
          slots[0].report = runAnalysis(slots[0].scheme, store.state.luminaires, store.state.photometrics, { samples: 512 });
          slots[1].report = runAnalysis(slots[1].scheme, store.state.luminaires, store.state.photometrics, { samples: 512 });
          renderMetrics(metrics, slots);
          toast("双方案校核完成", "ok");
        } catch (e) {
          toast(`对比失败：${(e as Error).message}`, "bad");
        }
      }, 30);
    };

    compareCleanup = () => {
      slots.forEach((s) => s.scene?.dispose());
      mainViewport.style.display = "";
      main.style.gridTemplateColumns = "";
      panel.style.borderLeft = "";
    };
    return wrap;
  },
  leave() {
    compareCleanup?.();
    compareCleanup = null;
  },
};

function schemeSelect(slots: CompareSlot[], index: number, onChange: () => void): HTMLElement {
  const sel = h("select", {}) as HTMLSelectElement;
  const fill = () => {
    sel.replaceChildren();
    const current = store.state.savedSchemes;
    const all: Scheme[] = [slots[0].scheme, ...current.filter((s) => s.id !== slots[0].scheme.id)];
    for (const s of all) {
      const opt = h("option", { value: s.id }, s.name);
      if (s.id === slots[index].scheme.id) opt.selected = true;
      sel.append(opt);
    }
  };
  fill();
  sel.addEventListener("change", () => {
    const chosen = store.state.savedSchemes.find((s) => s.id === sel.value)
      ?? (sel.value === slots[0].scheme.id ? slots[0].scheme : null);
    if (chosen) {
      slots[index].scheme = structuredClone(chosen);
      onChange();
    }
  });
  return sel;
}

function renderMetrics(host: HTMLElement, slots: CompareSlot[]) {
  const [a, b] = slots.map((s) => s.report!);
  host.replaceChildren(
    h("h3", { class: "section" }, "指标对照"),
    h("table", {},
      h("thead", {}, h("tr", {},
        h("th", {}, "指标"),
        h("th", {}, slots[0].scheme.name),
        h("th", {}, slots[1].scheme.name),
        h("th", {}, "优劣"),
      )),
      h("tbody", {},
        row("窗户合格数", `${a.windows.filter((w) => w.pass).length}/${a.windows.length}`,
          `${b.windows.filter((w) => w.pass).length}/${b.windows.length}`,
          countPass(a) >= countPass(b)),
        row("最大窗照度 lx", maxLux(a).toFixed(1), maxLux(b).toFixed(1), maxLux(a) <= maxLux(b)),
        row("溢散光比例", pct(a.spill.spillRatio), pct(b.spill.spillRatio), a.spill.spillRatio <= b.spill.spillRatio),
        row("上天光比例", pct(a.spill.skyRatio), pct(b.spill.skyRatio), a.spill.skyRatio <= b.spill.skyRatio),
        row("邻楼光比例", pct(a.spill.otherBuildingRatio), pct(b.spill.otherBuildingRatio), a.spill.otherBuildingRatio <= b.spill.otherBuildingRatio),
        row("最大 UGR", maxUgr(a).toFixed(1), maxUgr(b).toFixed(1), maxUgr(a) <= maxUgr(b)),
        row("总通量 lm", a.totalFlux.toFixed(0), b.totalFlux.toFixed(0), null),
        row("总功率 W", a.totalPower.toFixed(0), b.totalPower.toFixed(0), a.totalPower <= b.totalPower),
        row("灯具数量", String(slots[0].scheme.placements.length), String(slots[1].scheme.placements.length), null),
        row("综合判定", a.pass ? "通过" : "不通过", b.pass ? "通过" : "不通过", a.pass === b.pass ? null : a.pass),
      ),
    ),
  );
}

function row(name: string, va: string, vb: string, aBetter: boolean | null): HTMLElement {
  const verdict = aBetter === null ? "—" : aBetter ? h("span", { class: "pill ok" }, "左优") : h("span", { class: "pill warn" }, "右优");
  return h("tr", {}, h("td", {}, name), h("td", { class: "num" }, va), h("td", { class: "num" }, vb), h("td", {}, verdict as string | HTMLElement));
}
const countPass = (r: AnalysisReport) => r.windows.filter((w) => w.pass).length;
const maxLux = (r: AnalysisReport) => Math.max(0, ...r.windows.map((w) => w.lux));
const maxUgr = (r: AnalysisReport) => Math.max(0, ...r.glare.map((g) => g.index));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
