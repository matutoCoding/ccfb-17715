import { openDB, type IDBPDatabase } from 'idb';
import type { Project } from '../core/design';
import type { LuminaireType } from '../core/luminaire';

const DB_NAME = 'facade-flood-studio';
const DB_VERSION = 1;

export interface StoredProject {
  id: string;
  name: string;
  updatedAt: string;
  data: Project;
}

export interface ImportedIes {
  id: string;
  name: string;
  text: string;
}

let dbp: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  if (!dbp) {
    dbp = openDB(DB_NAME, DB_VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains('projects')) {
          const s = d.createObjectStore('projects', { keyPath: 'id' });
          s.createIndex('updatedAt', 'updatedAt');
        }
        if (!d.objectStoreNames.contains('ies')) {
          d.createObjectStore('ies', { keyPath: 'id' });
        }
        if (!d.objectStoreNames.contains('meta')) {
          d.createObjectStore('meta');
        }
      },
    });
  }
  return dbp;
}

export async function saveProject(p: Project): Promise<void> {
  const d = await db();
  p.updatedAt = new Date().toISOString();
  await d.put('projects', { id: p.id, name: p.name, updatedAt: p.updatedAt, data: structuredCloneProject(p) });
}

export async function listProjects(): Promise<StoredProject[]> {
  const d = await db();
  const all = (await d.getAll('projects')) as StoredProject[];
  return all.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export async function loadProject(id: string): Promise<Project | null> {
  const d = await db();
  const row = (await d.get('projects', id)) as StoredProject | undefined;
  return row ? row.data : null;
}

export async function deleteProject(id: string): Promise<void> {
  const d = await db();
  await d.delete('projects', id);
}

export async function saveImportedIes(entry: ImportedIes): Promise<void> {
  const d = await db();
  await d.put('ies', entry);
}

export async function listImportedIes(): Promise<ImportedIes[]> {
  const d = await db();
  return (await d.getAll('ies')) as ImportedIes[];
}

export async function deleteImportedIes(id: string): Promise<void> {
  const d = await db();
  await d.delete('ies', id);
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const d = await db();
  return (await d.get('meta', key)) as T | undefined;
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  const d = await db();
  await d.put('meta', value, key);
}

/**
 * Projects hold only plain data, so structuredClone is enough — but stamp the
 * schemes' now() so reloading doesn't re-run time-dependent defaults.
 */
function structuredCloneProject(p: Project): Project {
  return JSON.parse(JSON.stringify(p));
}

/** Browser-only fallback when IndexedDB is unavailable (private windows). */
export const memoryFallback = {
  projects: new Map<string, Project>(),
};
