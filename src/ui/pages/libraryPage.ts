// 灯具库页：四类灯具管理、IES 导入、色温/RGB 调节
import { h, labeled, numberInput, select } from "../dom";
import { store } from "../../data/store";
import { parseIes } from "../../core/photometrics";
import { uid } from "../../data/storage";
import { Photometry } from "../../core/photometry";
import type { LuminaireDef, LuminaireType } from "../../core/types";
import type { Page } from "./types";
import { toast } from "./streetPage";

const TYPE_LABEL: Record<LuminaireType, string> = {
  flood: "投光灯",
  wallwasher: "洗墙灯",
  linear: "线条灯",
  point: "点光源",
};

export const libraryPage: Page = {
  id: "library",
  renderPanel() {
    const wrap = h("div", { style: "display:flex;flex-direction:column;gap:16px" });
    wrap.append(h("h2", { class: "panel-title" }, "灯具库与配光"));

    // IES 导入
    const fileInput = h("input", { type: "file", accept: ".ies,text/plain", style: "display:none" }) as HTMLInputElement;
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const photo = parseIes(text);
        photo.id = uid("ies");
        photo.name = file.name.replace(/\.ies$/i, "");
        store.addPhotometric(photo);
        await store.persistLibraries();
        toast(`已导入 IES 配光：${photo.name}`, "ok");
      } catch (e) {
        toast(`IES 导入失败：${(e as Error).message}`, "bad");
      }
      fileInput.value = "";
    });

    wrap.append(h("div", { class: "card" },
      h("h3", { class: "section" }, "IES 配光导入"),
      h("p", { class: "muted" }, "支持 IES LM-63（TILT=NONE）。导入后可在灯具参数中选用。"),
      h("div", { class: "row" },
        h("button", { class: "primary", onclick: () => fileInput.click() }, "选择 .ies 文件"),
        fileInput,
      ),
    ));

    // 配光列表
    const photoList = h("div", { class: "card" }, h("h3", { class: "section" }, `配光曲线（${store.state.photometrics.length}）`));
    const photoTable = h("div", { class: "scroll-box" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "名称"), h("th", { class: "num" }, "垂直角"), h("th", { class: "num" }, "水平角"), h("th", {}, "类型"))),
      h("tbody", {}, store.state.photometrics.map((p) => {
        const flux = new Photometry(p).integratedFlux(360);
        return h("tr", {},
          h("td", {}, p.name),
          h("td", { class: "num" }, String(p.verticalAngles.length)),
          h("td", { class: "num" }, String(p.horizontalAngles.length)),
          h("td", {}, p.symmetric ? "旋转对称" : "非对称"),
          h("td", { class: "muted" }, `积分 ${flux.toFixed(0)} lm/1000`),
        );
      })),
    ));
    photoList.append(photoTable);
    wrap.append(photoList);

    // 灯具列表/编辑
    const lampCard = h("div", { class: "card" }, h("h3", { class: "section" }, `灯具（${store.state.luminaires.length}）`));
    const renderLamps = () => {
      const existing = lampCard.querySelector(".lamp-list");
      existing?.remove();
      const list = h("div", { class: "lamp-list", style: "display:flex;flex-direction:column;gap:12px" });
      for (const lum of store.state.luminaires) list.append(lampEditor(lum, renderLamps));
      lampCard.append(list);
    };
    wrap.append(lampCard);
    renderLamps();

    // 新建灯具
    wrap.append(h("div", { class: "card" },
      h("h3", { class: "section" }, "新建灯具"),
      h("button", {
        onclick: async () => {
          const def: LuminaireDef = {
            id: uid("lum"), name: "自定义灯具", type: "flood",
            photometricId: store.state.photometrics[0]?.id ?? "",
            luminousFlux: 5000, power: 50, length: 0, sourceArea: 0.02,
            cct: 4000, rgb: null,
          };
          store.addLuminaire(def);
          await store.persistLibraries();
          renderLamps();
          toast("已新增灯具，可在上方编辑参数", "ok");
        },
      }, "＋ 添加灯具"),
    ));

    return wrap;
  },
};

function lampEditor(lum: LuminaireDef, refresh: () => void): HTMLElement {
  const photoOptions: [string, string][] = store.state.photometrics.map((p) => [p.id, p.name]);
  const patch = (fn: (d: LuminaireDef) => void) => {
    store.mutateScheme(() => {}); // 触发响应（灯具在全局库中）
    const all = store.state.luminaires.map((d) => {
      if (d.id !== lum.id) return d;
      const copy = { ...d };
      fn(copy);
      return copy;
    });
    store.set("luminaires", all);
  };
  const cctColor = (kelvin: number) => {
    const t = kelvin / 100;
    const r = t <= 66 ? 255 : Math.min(255, 329.7 * Math.pow(t - 60, -0.133));
    const g = t <= 66 ? 99.5 * Math.log(t) - 161.1 : 288.1 * Math.pow(t - 60, -0.0755);
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5 * Math.log(t - 10) - 305;
    return `rgb(${r | 0},${Math.max(0, g) | 0},${Math.max(0, b) | 0})`;
  };

  return h("div", { style: "border:1px solid var(--line);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;background:var(--bg-2)" },
    h("div", { class: "row between" },
      h("input", {
        value: lum.name,
        oninput: (e) => patch((d) => { d.name = (e.target as HTMLInputElement).value; }),
      }),
      h("span", { class: "pill ok" }, TYPE_LABEL[lum.type]),
    ),
    h("div", { class: "row" },
      labeled("类型", select((Object.keys(TYPE_LABEL) as LuminaireType[]).map((t) => [t, TYPE_LABEL[t]]), lum.type, (v) => patch((d) => { d.type = v as LuminaireType; }))),
      labeled("配光", select(photoOptions, lum.photometricId, (v) => patch((d) => { d.photometricId = v; }))),
    ),
    h("div", { class: "row" },
      labeled("光通量 lm", numberInput(lum.luminousFlux, 100, (v) => patch((d) => { d.luminousFlux = Math.max(1, v); }))),
      labeled("功率 W", numberInput(lum.power, 1, (v) => patch((d) => { d.power = Math.max(0, v); }))),
      labeled("发光面 m²", numberInput(lum.sourceArea, 0.005, (v) => patch((d) => { d.sourceArea = Math.max(0.0001, v); }))),
    ),
    h("div", { class: "row" },
      labeled(`色温 ${lum.cct} K`, (() => {
        const range = h("input", { type: "range", min: "2200", max: "6500", step: "100", value: String(lum.cct) }) as HTMLInputElement;
        range.style.accentColor = cctColor(lum.cct);
        range.addEventListener("input", () => {
          patch((d) => { d.cct = Number(range.value); d.rgb = null; });
          refresh();
        });
        return range;
      })()),
      labeled("RGB 覆盖", (() => {
        const color = h("input", { type: "color", value: rgbToHex(lum.rgb) }) as HTMLInputElement;
        color.addEventListener("input", () => patch((d) => { d.rgb = hexToRgb(color.value); }));
        return color;
      })()),
      h("button", { class: "ghost", onclick: () => { patch((d) => { d.rgb = null; }); refresh(); } }, "清除 RGB"),
    ),
    h("div", { class: "row between" },
      h("button", {
        class: "primary",
        onclick: async () => { await store.persistLibraries(); toast("灯具库已保存到 IndexedDB", "ok"); },
      }, "保存灯具库"),
      h("button", {
        class: "danger",
        onclick: () => {
          store.set("luminaires", store.state.luminaires.filter((d) => d.id !== lum.id));
          refresh();
        },
      }, "删除"),
    ),
  );
}

function rgbToHex(rgb: [number, number, number] | null): string {
  if (!rgb) return "#ffd9a8";
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
  return `#${c(rgb[0])}${c(rgb[1])}${c(rgb[2])}`;
}
function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}
