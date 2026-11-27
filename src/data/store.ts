// 全局应用状态：当前方案、灯具/配光库、校核结果，简单订阅式
import type {
  AnalysisReport,
  LuminaireDef,
  PhotometricData,
  PlacementDef,
  Scheme,
} from "../core/types";
import { createTestData } from "../core/testData";
import { storage, uid } from "./storage";

export type PageId =
  | "street"
  | "library"
  | "layout"
  | "preview"
  | "pollution"
  | "compare";

interface AppState {
  page: PageId;
  photometrics: PhotometricData[];
  luminaires: LuminaireDef[];
  scheme: Scheme;
  report: AnalysisReport | null;
  /** 对比页选择的另一个方案 id */
  compareSchemeId: string | null;
  selectedPlacementId: string | null;
  savedSchemeIds: string[];
  savedSchemes: Scheme[];
}

type Listener = (s: AppState) => void;

const testData = createTestData();

class Store {
  state: AppState = {
    page: "street",
    photometrics: testData.photometries,
    luminaires: testData.luminaires,
    scheme: testData.scheme,
    report: null,
    compareSchemeId: null,
    selectedPlacementId: null,
    savedSchemeIds: [],
    savedSchemes: [],
  };
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    // 浅拷贝顶层，保证订阅者感知变化
    this.state = { ...this.state };
    for (const fn of this.listeners) fn(this.state);
  }

  set<K extends keyof AppState>(key: K, value: AppState[K]) {
    this.state[key] = value;
    this.emit();
  }

  goto(page: PageId) {
    this.state.page = page;
    this.emit();
  }

  // ---- 方案编辑（不可变更新） ----
  mutateScheme(fn: (draft: Scheme) => void) {
    const draft: Scheme = structuredClone(this.state.scheme);
    fn(draft);
    draft.updatedAt = Date.now();
    this.state.scheme = draft;
    this.emit();
  }

  addPlacement(p: PlacementDef) {
    this.mutateScheme((s) => s.placements.push(p));
    this.state.selectedPlacementId = p.id;
    this.emit();
  }

  addPlacements(ps: PlacementDef[]) {
    this.mutateScheme((s) => s.placements.push(...ps));
  }

  updatePlacement(id: string, patch: Partial<PlacementDef>) {
    this.mutateScheme((s) => {
      const p = s.placements.find((x) => x.id === id);
      if (p) Object.assign(p, patch);
    });
  }

  removePlacement(id: string) {
    this.mutateScheme((s) => {
      s.placements = s.placements.filter((p) => p.id !== id);
    });
    if (this.state.selectedPlacementId === id) {
      this.state.selectedPlacementId = null;
      this.emit();
    }
  }

  selectPlacement(id: string | null) {
    this.state.selectedPlacementId = id;
    this.emit();
  }

  addLuminaire(def: LuminaireDef) {
    this.state.luminaires = [...this.state.luminaires.filter((d) => d.id !== def.id), def];
    this.emit();
  }

  addPhotometric(p: PhotometricData) {
    this.state.photometrics = [...this.state.photometrics.filter((d) => d.id !== p.id), p];
    this.emit();
  }

  setReport(r: AnalysisReport | null) {
    this.state.report = r;
    this.emit();
  }

  // ---- 持久化 ----
  async saveCurrentScheme(name?: string) {
    const s = structuredClone(this.state.scheme);
    if (name) s.name = name;
    s.updatedAt = Date.now();
    await storage.saveScheme(s);
    this.state.scheme = s;
    await this.refreshSavedList();
    this.emit();
  }

  async loadScheme(id: string) {
    const s = await storage.getScheme(id);
    if (s) {
      this.state.scheme = s;
      this.state.report = null;
      this.emit();
    }
  }

  async duplicateCurrentScheme(): Promise<string> {
    const copy = structuredClone(this.state.scheme);
    copy.id = uid("scheme");
    copy.name = `${copy.name}（副本）`;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    await storage.saveScheme(copy);
    await this.refreshSavedList();
    return copy.id;
  }

  async deleteSavedScheme(id: string) {
    await storage.deleteScheme(id);
    await this.refreshSavedList();
  }

  async refreshSavedList() {
    const all = await storage.allSchemes();
    this.state.savedSchemeIds = all.map((s) => s.id).sort();
    this.state.savedSchemes = all;
    this.emit();
  }

  async persistLibraries() {
    for (const l of this.state.luminaires) await storage.saveLuminaire(l);
    for (const p of this.state.photometrics) await storage.savePhotometric(p);
  }

  /** 另存为新方案并切换 */
  async saveAsNew(name: string) {
    const s = structuredClone(this.state.scheme);
    s.id = uid("scheme");
    s.name = name;
    s.createdAt = Date.now();
    s.updatedAt = Date.now();
    this.state.scheme = s;
    await storage.saveScheme(s);
    await this.refreshSavedList();
    this.emit();
  }
}

export const store = new Store();
