// 街区模型页：建筑列表、轮廓/层数/材质/反射率/窗户编辑
import { h, clear, labeled, numberInput, select } from "../dom";
import { store } from "../../data/store";
import { facadeGeoms, buildingHeight, generateWindows } from "../../core/geometry";
import { createTestStreet } from "../../core/testData";
import type { FacadeMaterial } from "../../core/types";
import type { Page, PageContext } from "./types";

const MATERIALS: [FacadeMaterial, string][] = [
  ["stone", "石材"],
  ["glass", "玻璃"],
  ["paint", "涂料"],
];

export const streetPage: Page = {
  id: "street",
  enter() {
    store.state;
  },
  renderPanel() {
    const scheme = store.state.scheme;
    const wrap = h("div", { class: "page-wrap", style: "display:flex;flex-direction:column;gap:16px" });

    wrap.append(
      h("h2", { class: "panel-title" }, "街区模型"),
      h("div", { class: "card" },
        h("div", { class: "row between" },
          h("strong", {}, `${scheme.street.name} · ${scheme.street.buildings.length} 栋建筑`),
          h("button", {
            class: "ghost",
            onclick: () => {
              store.mutateScheme((s) => {
                const fresh = createTestStreet();
                s.street = fresh;
                s.placements = [];
              });
              toast("已重置为 20 栋测试街区（布灯已清空）");
            },
          }, "重置测试街区"),
        ),
        h("div", { class: "muted" }, "建筑由轮廓多边形按层数挤出；每条立面可设材质与反射率，住户窗独立标记并参与校核。"),
      ),
    );

    const list = h("div", { class: "scroll-box", style: "max-height:46vh" },
      h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "建筑"), h("th", { class: "num" }, "层数"), h("th", { class: "num" }, "高度 m"), h("th", { class: "num" }, "窗户"))),
        h("tbody", {}, scheme.street.buildings.map((b) => {
          const wins = b.facades.reduce((n, f) => n + f.windows.length, 0);
          return h("tr", {},
            h("td", {}, b.name),
            h("td", { class: "num" }, String(b.floors)),
            h("td", { class: "num" }, buildingHeight(b).toFixed(1)),
            h("td", { class: "num" }, String(wins)),
          );
        })),
      ),
    );
    wrap.append(h("div", { class: "card" }, h("h3", { class: "section" }, "建筑清单"), list));

    // 建筑编辑卡
    const editor = h("div", { style: "display:flex;flex-direction:column;gap:14px" });
    const selectedId = scheme.street.buildings[0]?.id;
    const renderEditor = (buildingId: string) => {
      clear(editor);
      const b = scheme.street.buildings.find((x) => x.id === buildingId);
      if (!b) return;
      editor.append(
        h("div", { class: "card" },
          h("h3", { class: "section" }, `编辑：${b.name}`),
          labeled("层数", numberInput(b.floors, 1, (v) => {
            store.mutateScheme((s) => {
              const bb = s.street.buildings.find((x) => x.id === b.id)!;
              bb.floors = Math.max(1, Math.round(v));
              bb.facades.forEach((f, fi) => {
                const g = facadeGeoms(bb)[fi];
                f.windows = generateWindows(f, g, bb.floors, bb.floorHeight, Math.max(2, Math.round(g.length / 4)));
              });
            });
          })),
          labeled("层高 (m)", numberInput(b.floorHeight, 0.1, (v) => {
            store.mutateScheme((s) => { s.street.buildings.find((x) => x.id === b.id)!.floorHeight = Math.max(2, v); });
          })),
        ),
      );
      // 立面材质
      const geoms = facadeGeoms(b);
      b.facades.forEach((f, fi) => {
        const g = geoms[fi];
        editor.append(h("div", { class: "card" },
          h("div", { class: "row between" },
            h("strong", {}, `立面 ${fi + 1}（${g.length.toFixed(1)} m）`),
            h("span", { class: "muted" }, `${f.windows.length} 扇窗`),
          ),
          labeled("材质", select(MATERIALS.map(([m, t]) => [m, t]), f.material, (v) => {
            store.mutateScheme((s) => { s.street.buildings.find((x) => x.id === b.id)!.facades[fi].material = v as FacadeMaterial; });
          })),
          labeled(`反射率 ρ = ${f.reflectance.toFixed(2)}`, (() => {
            const range = h("input", { type: "range", min: "0.05", max: "0.85", step: "0.01", value: String(f.reflectance) }) as HTMLInputElement;
            range.addEventListener("input", () => store.mutateScheme((s) => {
              s.street.buildings.find((x) => x.id === b.id)!.facades[fi].reflectance = Number(range.value);
            }));
            return range;
          })()),
          h("div", { class: "row" },
            h("button", {
              onclick: () => store.mutateScheme((s) => {
                const bb = s.street.buildings.find((x) => x.id === b.id)!;
                const ff = bb.facades[fi];
                const gg = facadeGeoms(bb)[fi];
                const cols = Math.max(2, Math.round(gg.length / 4));
                ff.windows = generateWindows(ff, gg, bb.floors, bb.floorHeight, cols);
                toast(`立面 ${fi + 1} 已生成 ${ff.windows.length} 扇住户窗`);
              }),
            }, "重新排布窗户"),
            h("button", {
              class: "danger",
              onclick: () => store.mutateScheme((s) => { s.street.buildings.find((x) => x.id === b.id)!.facades[fi].windows = []; }),
            }, "清空窗户"),
          ),
        ));
      });
    };
    if (selectedId) renderEditor(selectedId);
    wrap.append(editor);

    // 点击表格切换编辑对象
    list.querySelectorAll("tbody tr").forEach((tr, i) => tr.addEventListener("click", () => {
      list.querySelectorAll("tr").forEach((x) => x.classList.remove("sel"));
      tr.classList.add("sel");
      renderEditor(scheme.street.buildings[i].id);
    }));

    return wrap;
  },
};

// 简单 toast（挂在 window 上供各页复用）
export function toast(msg: string, kind: "ok" | "bad" | "" = "") {
  const el = h("div", { class: `toast ${kind}` }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), 2600);
}
