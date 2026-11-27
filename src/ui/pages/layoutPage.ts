// 布灯设计页：单点摆放 / 沿线自动排 / 瞄准方向拖拽 / 属性编辑
import { h, labeled, numberInput, select } from "../dom";
import { store } from "../../data/store";
import { uid } from "../../data/storage";
import { add, scale } from "../../core/math3d";
import { autoPlaceLights } from "../../core/testData";
import type { PlacementDef } from "../../core/types";
import type { Page, PageContext } from "./types";
import { toast } from "./streetPage";

type PlaceMode = "none" | "single" | "line-start" | "line-end";

let layoutCleanup: (() => void) | null = null;

export const layoutPage: Page = {
  id: "layout",
  enter(ctx: PageContext) {
    ctx.scene.setAimLinesVisible(true);
    ctx.scene.setLampMeshesVisible(true);
  },
  renderPanel(ctx) {
    const wrap = h("div", { style: "display:flex;flex-direction:column;gap:16px" });
    wrap.append(h("h2", { class: "panel-title" }, "布灯设计"));

    let mode: PlaceMode = "none";
    let lineStart: { position: PlacementDef["position"] } | null = null;
    let chosenLum = store.state.luminaires[0]?.id ?? "";
    let lineCount = 6;

    const modeCard = h("div", { class: "card" },
      h("h3", { class: "section" }, "摆放方式"),
      h("div", { class: "row" },
        h("button", { id: "btn-single" }, "单点摆放"),
        h("button", { id: "btn-line" }, "沿线自动排"),
      ),
      h("p", { class: "muted", id: "mode-hint" }, "在 3D 视图里点击灯具可选中；拖动灯具移动，按住 Shift 拖动改瞄准点。"),
      labeled("灯具型号", select(store.state.luminaires.map((l) => [l.id, l.name]), chosenLum, (v) => { chosenLum = v; })),
      labeled("沿线数量", numberInput(lineCount, 1, (v) => { lineCount = Math.max(1, Math.round(v)); })),
    );
    wrap.append(modeCard);

    const setMode = (m: PlaceMode) => {
      mode = m;
      modeCard.querySelectorAll("button").forEach((b) => b.classList.remove("primary"));
      const hint = modeCard.querySelector("#mode-hint") as HTMLElement;
      if (m === "single") {
        modeCard.querySelector("#btn-single")?.classList.add("primary");
        hint.textContent = "单点模式：点击建筑立面即可放置一盏灯（自动向外偏移并瞄准墙面）。";
      } else if (m.startsWith("line")) {
        modeCard.querySelector("#btn-line")?.classList.add("primary");
        hint.textContent = "沿线模式：依次点击立面上的起点与终点，自动等距排灯。";
      } else {
        hint.textContent = "在 3D 视图里点击灯具可选中；拖动灯具移动，按住 Shift 拖动改瞄准点。";
      }
    };
    modeCard.querySelector("#btn-single")!.addEventListener("click", () => setMode("single"));
    modeCard.querySelector("#btn-line")!.addEventListener("click", () => setMode("line-start"));

    // 视图点击：放置
    const canvas = document.getElementById("render-canvas") as HTMLCanvasElement;
    const onClick = () => {
      if (mode === "none") return;
      const pick = ctx.scene.pickFacade();
      if (!pick) return;
      const def = store.state.luminaires.find((l) => l.id === chosenLum);
      if (!def) { toast("请先选择灯具型号", "bad"); return; }

      if (mode === "single") {
        const position = add(pick.point, scale(pick.normal, 0.5));
        const aim = add(pick.point, scale(pick.normal, 0.02));
        const p: PlacementDef = {
          id: uid("p"), luminaireId: chosenLum, position, aim, roll: 0, dimmer: 1,
          hostBuildingId: pick.buildingId, groupId: null,
        };
        store.addPlacement(p);
        ctx.scene.rebuildLampsExternal();
        toast("已放置灯具", "ok");
      } else if (mode === "line-start") {
        lineStart = { position: add(pick.point, scale(pick.normal, 0.4)) };
        setMode("line-end");
      } else if (mode === "line-end" && lineStart) {
        const end = { position: add(pick.point, scale(pick.normal, 0.4)) };
        const placements = placeAlongLine(lineStart, end, lineCount, chosenLum, pick.buildingId);
        store.addPlacements(placements);
        ctx.scene.rebuildLampsExternal();
        lineStart = null;
        setMode("none");
        toast(`沿线排布 ${placements.length} 盏灯`, "ok");
      }
    };
    canvas.addEventListener("click", onClick);

    // 选中灯具属性
    const propCard = h("div", { class: "card" }, h("h3", { class: "section" }, "灯具属性"));
    const renderProps = () => {
      propCard.replaceChildren(h("h3", { class: "section" }, "灯具属性"));
      const id = store.state.selectedPlacementId;
      const p = store.state.scheme.placements.find((x) => x.id === id);
      if (!p) {
        propCard.append(h("p", { class: "muted" }, "未选中灯具。点击场景中的灯具（橙色方块）进行选择。"));
        return;
      }
      const def = store.state.luminaires.find((l) => l.id === p.luminaireId);
      const update = (patch: Partial<PlacementDef>) => {
        store.updatePlacement(p.id, patch);
        ctx.scene.rebuildLampsExternal();
      };
      propCard.append(
        h("div", { class: "muted" }, `${def?.name ?? p.luminaireId} · ${p.id}`),
        labeled("调光 0..100%", (() => {
          const range = h("input", { type: "range", min: "0", max: "1", step: "0.01", value: String(p.dimmer ?? 1) }) as HTMLInputElement;
          range.addEventListener("input", () => update({ dimmer: Number(range.value) }));
          return range;
        })()),
        h("div", { class: "row" },
          labeled("位置 X", numberInput(p.position.x, 0.1, (v) => update({ position: { ...p.position, x: v } }))),
          labeled("Y", numberInput(p.position.y, 0.1, (v) => update({ position: { ...p.position, y: v } }))),
          labeled("Z", numberInput(p.position.z, 0.1, (v) => update({ position: { ...p.position, z: v } }))),
        ),
        h("div", { class: "row" },
          labeled("瞄准 X", numberInput(p.aim.x, 0.1, (v) => update({ aim: { ...p.aim, x: v } }))),
          labeled("Y", numberInput(p.aim.y, 0.1, (v) => update({ aim: { ...p.aim, y: v } }))),
          labeled("Z", numberInput(p.aim.z, 0.1, (v) => update({ aim: { ...p.aim, z: v } }))),
        ),
        labeled("滚转角 (°)", numberInput((p.roll * 180) / Math.PI, 5, (v) => update({ roll: (v * Math.PI) / 180 }))),
        h("div", { class: "row" },
          h("button", {
            onclick: () => { store.removePlacement(p.id); ctx.scene.rebuildLampsExternal(); renderProps(); },
            class: "danger",
          }, "删除该灯"),
          h("button", {
            onclick: () => {
              const copy: PlacementDef = { ...p, id: uid("p"), position: { ...p.position, x: p.position.x + 1 } };
              store.addPlacement(copy);
              ctx.scene.rebuildLampsExternal();
              renderProps();
            },
          }, "复制"),
        ),
      );
    };
    store.subscribe(renderProps);
    renderProps();
    wrap.append(propCard);

    // 灯具清单
    const listCard = h("div", { class: "card" }, h("h3", { class: "section" }, `方案灯具（${store.state.scheme.placements.length}）`));
    const list = h("div", { class: "scroll-box", style: "max-height:30vh" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "ID"), h("th", {}, "型号"), h("th", { class: "num" }, "调光"))),
      h("tbody", {}, store.state.scheme.placements.slice(0, 200).map((p) => {
        const def = store.state.luminaires.find((l) => l.id === p.luminaireId);
        const tr = h("tr", { style: "cursor:pointer" },
          h("td", { class: "mono" }, p.id.slice(-6)),
          h("td", {}, def?.name ?? "?"),
          h("td", { class: "num" }, `${Math.round((p.dimmer ?? 1) * 100)}%`),
        );
        tr.addEventListener("click", () => { store.selectPlacement(p.id); });
        return tr;
      })),
    ));
    listCard.append(list);
    wrap.append(listCard);

    // 自动整街布灯
    wrap.append(h("div", { class: "card" },
      h("h3", { class: "section" }, "快捷操作"),
      h("div", { class: "row" },
        h("button", {
          class: "primary",
          onclick: () => {
            store.mutateScheme((s) => { s.placements = autoPlaceLights(s.street); });
            ctx.scene.rebuildLampsExternal();
            toast(`已自动布灯 ${store.state.scheme.placements.length} 盏`, "ok");
          },
        }, "整街自动布灯"),
        h("button", {
          class: "danger",
          onclick: () => { store.mutateScheme((s) => { s.placements = []; }); ctx.scene.rebuildLampsExternal(); },
        }, "清空全部"),
      ),
    ));

    layoutCleanup = () => canvas.removeEventListener("click", onClick);
    return wrap;
  },
  leave() {
    layoutCleanup?.();
    layoutCleanup = null;
  },
};

function placeAlongLine(
  start: { position: PlacementDef["position"] },
  end: { position: PlacementDef["position"] },
  count: number,
  luminaireId: string,
  host: string
): PlacementDef[] {
  const out: PlacementDef[] = [];
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const position = {
      x: start.position.x + (end.position.x - start.position.x) * t,
      y: start.position.y + (end.position.y - start.position.y) * t,
      z: start.position.z + (end.position.z - start.position.z) * t,
    };
    out.push({
      id: uid("p"), luminaireId, position,
      aim: { x: position.x, y: Math.max(0.2, position.y - 0.5), z: position.z },
      roll: 0, dimmer: 1, hostBuildingId: host, groupId: null,
    });
  }
  return out;
}
