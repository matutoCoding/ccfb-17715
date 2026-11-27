// IndexedDB 持久化：方案、灯具库、配光库、校核报告
import type { AnalysisReport, LuminaireDef, PhotometricData, Scheme } from "../core/types";

const DB_NAME = "facade-lighting-studio";
const DB_VERSION = 1;
const STORE = {
  schemes: "schemes",
  luminaires: "luminaires",
  photometrics: "photometrics",
  reports: "reports",
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE.schemes)) db.createObjectStore(STORE.schemes, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE.luminaires)) db.createObjectStore(STORE.luminaires, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE.photometrics)) db.createObjectStore(STORE.photometrics, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE.reports)) db.createObjectStore(STORE.reports, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export async function idbPut<T>(store: keyof typeof STORE, value: T): Promise<void> {
  await tx(STORE[store], "readwrite", (s) => s.put(value as unknown as object));
}

export async function idbGet<T>(store: keyof typeof STORE, key: string): Promise<T | undefined> {
  return tx(STORE[store], "readonly", (s) => s.get(key) as IDBRequest<T>);
}

export async function idbGetAll<T>(store: keyof typeof STORE): Promise<T[]> {
  return tx(STORE[store], "readonly", (s) => s.getAll() as IDBRequest<T[]>);
}

export async function idbDelete(store: keyof typeof STORE, key: string): Promise<void> {
  await tx(STORE[store], "readwrite", (s) => s.delete(key));
}

export async function idbClear(store: keyof typeof STORE): Promise<void> {
  await tx(STORE[store], "readwrite", (s) => s.clear());
}

// ---- 类型化便捷方法 ----

export const storage = {
  saveScheme: (s: Scheme) => idbPut("schemes", s),
  getScheme: (id: string) => idbGet<Scheme>("schemes", id),
  allSchemes: () => idbGetAll<Scheme>("schemes"),
  deleteScheme: (id: string) => idbDelete("schemes", id),

  saveLuminaire: (l: LuminaireDef) => idbPut("luminaires", l),
  allLuminaires: () => idbGetAll<LuminaireDef>("luminaires"),
  deleteLuminaire: (id: string) => idbDelete("luminaires", id),

  savePhotometric: (p: PhotometricData) => idbPut("photometrics", p),
  allPhotometrics: () => idbGetAll<PhotometricData>("photometrics"),
  deletePhotometric: (id: string) => idbDelete("photometrics", id),

  saveReport: (r: AnalysisReport) => idbPut("reports", r),
  allReports: () => idbGetAll<AnalysisReport>("reports"),
};

export function uid(prefix = "id"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
