// 全局应用状态：当前方案、选中对象、校核结果、页面路由，轻量发布订阅
import type { Scheme, VerificationReport } from '../core/types';

type Listener = () => void;

class AppState {
  scheme: Scheme | null = null;
  report: VerificationReport | null = null;
  selectedPlacementId: string | null = null;
  selectedBuildingId: string | null = null;
  activeTab = 'block';
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  setScheme(scheme: Scheme): void {
    this.scheme = scheme;
    this.report = null;
    this.selectedPlacementId = null;
    this.emit();
  }

  mutate(fn: (s: Scheme) => void): void {
    if (!this.scheme) return;
    fn(this.scheme);
    this.scheme.updatedAt = Date.now();
    this.emit();
  }

  setReport(report: VerificationReport): void {
    this.report = report;
    this.emit();
  }

  setTab(tab: string): void {
    this.activeTab = tab;
    this.emit();
  }

  selectPlacement(id: string | null): void {
    this.selectedPlacementId = id;
    this.emit();
  }
}

export const appState = new AppState();

let toastTimer: number | undefined;
export function toast(msg: string): void {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.add('hidden'), 2600);
}
