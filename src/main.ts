import { appState, toast } from './ui/appState';
import { makeDemoScheme } from './data/demoData';
import { schemeStore } from './storage/schemeStore';
import { renderBlockPage } from './ui/pages/blockPage';
import { renderFixturePage } from './ui/pages/fixturePage';
import { renderLayoutPage } from './ui/pages/layoutPage';
import { renderPreviewPage } from './ui/pages/previewPage';
import { renderVerifyPage } from './ui/pages/verifyPage';
import { renderComparePage } from './ui/pages/comparePage';

const pageRenderers: Record<string, (root: HTMLElement) => void> = {
  block: renderBlockPage,
  fixture: renderFixturePage,
  layout: renderLayoutPage,
  preview: renderPreviewPage,
  verify: renderVerifyPage,
  compare: renderComparePage,
};

function renderRoute(): void {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', (t as HTMLElement).dataset.tab === appState.activeTab));
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${appState.activeTab}`));
  const root = document.getElementById(`page-${appState.activeTab}`);
  if (root) pageRenderers[appState.activeTab](root);
}

function refreshSubtitle(): void {
  const el = document.getElementById('scheme-subtitle');
  if (el && appState.scheme) {
    el.textContent = `${appState.scheme.name} · ${appState.scheme.block.buildings.length} 栋楼 · ${appState.scheme.placements.length} 组灯具`;
  }
}

function bindChrome(): void {
  document.getElementById('tabs')!.addEventListener('click', (e) => {
    const tab = (e.target as HTMLElement).closest('.tab') as HTMLElement | null;
    if (tab?.dataset.tab) appState.setTab(tab.dataset.tab);
  });
  document.getElementById('btn-save')!.addEventListener('click', async () => {
    if (!appState.scheme) return;
    await schemeStore.put(appState.scheme);
    toast('方案已保存到 IndexedDB');
  });
  document.getElementById('btn-new')!.addEventListener('click', async () => {
    const fresh = makeDemoScheme();
    fresh.id = `scheme-${Date.now()}`;
    fresh.name = `方案 ${new Date().toLocaleString('zh-CN')}`;
    appState.setScheme(fresh);
    await schemeStore.put(fresh);
    toast('已基于示范街区创建新方案');
  });
}

async function boot(): Promise<void> {
  bindChrome();
  appState.subscribe(() => {
    refreshSubtitle();
    renderRoute();
  });
  // 启动载入已存方案，否则用示范方案
  const stored = await schemeStore.list();
  const initial = stored[0] ?? makeDemoScheme();
  appState.setScheme(initial);
  renderRoute();
}

void boot();
