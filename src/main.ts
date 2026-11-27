// 应用入口：导航、场景生命周期、FPS 监测、页面路由
import "./ui/styles.css";
import { h } from "./ui/dom";
import { store, type PageId } from "./data/store";
import { LightingScene } from "./render/lightingScene";
import type { Page, PageContext } from "./ui/pages/types";
import { streetPage } from "./ui/pages/streetPage";
import { libraryPage } from "./ui/pages/libraryPage";
import { layoutPage } from "./ui/pages/layoutPage";
import { previewPage } from "./ui/pages/previewPage";
import { pollutionPage } from "./ui/pages/pollutionPage";
import { comparePage } from "./ui/pages/comparePage";

const NAV: { id: PageId; label: string; icon: string }[] = [
  { id: "street", label: "街区模型", icon: "🏢" },
  { id: "library", label: "灯具库", icon: "💡" },
  { id: "layout", label: "布灯设计", icon: "🎯" },
  { id: "preview", label: "夜景预览", icon: "🌃" },
  { id: "pollution", label: "光污染校核", icon: "📊" },
  { id: "compare", label: "方案对比", icon: "⚖️" },
];

const PAGES: Record<PageId, Page> = {
  street: streetPage,
  library: libraryPage,
  layout: layoutPage,
  preview: previewPage,
  pollution: pollutionPage,
  compare: comparePage,
};

const canvas = document.getElementById("render-canvas") as HTMLCanvasElement;
let scene: LightingScene | null = null;

function initScene() {
  scene = new LightingScene(
    canvas,
    store.state.scheme,
    store.state.luminaires,
    store.state.photometrics,
    {
      onPickPlacement: (id) => store.selectPlacement(id),
      onMovePlacement: (id, position, aim) => store.updatePlacement(id, { position, aim }),
    }
  );
  scene.start();
  startFpsMeter();
}

function startFpsMeter() {
  const badge = document.getElementById("fps-badge")!;
  let frames = 0;
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const fps = (frames * 1000) / (now - last);
    frames = 0;
    last = now;
    badge.textContent = `${fps.toFixed(0)} FPS · 1080p 目标 ≥40`;
    badge.className = fps >= 40 ? "good" : "low";
  }, 1000);
  const origRender = scene!.engine.runRenderLoop.bind(scene!.engine);
  void origRender;
  const counter = () => {
    frames++;
    requestAnimationFrame(counter);
  };
  requestAnimationFrame(counter);
}

const navEl = document.getElementById("nav")!;
const panelEl = document.getElementById("panel")!;
const hudEl = document.getElementById("hud")!;
let currentPage: Page | null = null;

function renderNav() {
  navEl.replaceChildren();
  for (const item of NAV) {
    const el = h("div", {
      class: `nav-item ${store.state.page === item.id ? "active" : ""}`,
      onclick: () => navigate(item.id),
    }, h("span", { class: "ico" }, item.icon), h("span", {}, item.label));
    navEl.append(el);
  }
}

function navigate(pageId: PageId) {
  currentPage?.leave?.();
  store.goto(pageId);
  currentPage = PAGES[pageId];
  panelEl.replaceChildren(currentPage.renderPanel(ctx));
  currentPage.enter?.(ctx);
  renderNav();
  renderHud();
}

const ctx: PageContext = {
  get scene() { return scene!; },
  goto: (p) => navigate(p as PageId),
};

function renderHud() {
  const s = store.state.scheme;
  const lampCount = s.placements.length;
  const winCount = s.street.buildings.reduce((n, b) => n + b.facades.reduce((m, f) => m + f.windows.length, 0), 0);
  hudEl.replaceChildren(
    h("div", { class: "hud-chip" }, "建筑 ", h("b", {}, String(s.street.buildings.length))),
    h("div", { class: "hud-chip" }, "灯具 ", h("b", {}, String(lampCount))),
    h("div", { class: "hud-chip" }, "住户窗 ", h("b", {}, String(winCount))),
    h("div", { class: "hud-chip" }, "方案 ", h("b", {}, s.name)),
  );
  document.getElementById("scheme-meta")!.textContent =
    `${s.name} · 更新于 ${new Date(s.updatedAt).toLocaleString("zh-CN", { hour12: false })}`;
}

// 方案结构变化时刷新 HUD（灯具增删等）
let lastLampCount = -1;
store.subscribe((st) => {
  if (st.scheme.placements.length !== lastLampCount) {
    lastLampCount = st.scheme.placements.length;
    renderHud();
  }
});

async function boot() {
  await store.refreshSavedList();
  initScene();
  renderNav();
  navigate("street");
  renderHud();
}

boot();
