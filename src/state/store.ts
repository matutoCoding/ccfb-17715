import type { Project, DesignScheme, CameraView, TimelineTrack } from '../core/design';
import { newScheme, uid, defaultViews } from '../core/design';
import { buildDemoProject } from '../data/testBlock';
import { buildCatalog } from '../data/catalog';
import type { LuminaireType } from '../core/luminaire';
import { makeCatalog, type CatalogState } from '../store/catalog';
import type { Fixture } from '../core/luminaire';
import {
  listImportedIes,
  saveImportedIes,
  deleteImportedIes,
  saveProject,
  listProjects,
  loadProject,
  type ImportedIes,
} from '../store/db';
import type { Zone } from '../core/compliance';

const BASE_CATALOG = buildCatalog();

export interface AppState {
  project: Project;
  catalog: CatalogState;
  imported: ImportedIes[];
  /** runtime UI state */
  playing: boolean;
  time: number;
  checkMode: boolean;
  selectedFixtureId: string | null;
  selectedBuildingId: string | null;
  activeViewId: string;
  status: string;
  dirty: boolean;
  perf: { fps: number; bakeMs: number; analyseMs: number; texels: number; walls: number };
}

type Action =
  | { type: 'setProject'; project: Project }
  | { type: 'patchProject'; patch: Partial<Project> }
  | { type: 'setScheme'; scheme: DesignScheme }
  | { type: 'patchScheme'; id: string; patch: Partial<DesignScheme> }
  | { type: 'addFixture'; fixture: Fixture }
  | { type: 'addFixtures'; fixtures: Fixture[] }
  | { type: 'updateFixture'; id: string; patch: Partial<Fixture> }
  | { type: 'removeFixtures'; ids: string[] }
  | { type: 'clearFixtures' }
  | { type: 'addTrack'; track: TimelineTrack }
  | { type: 'patchTrack'; group: string; patch: Partial<TimelineTrack> }
  | { type: 'removeTrack'; group: string }
  | { type: 'setTime'; t: number }
  | { type: 'setPlaying'; playing: boolean }
  | { type: 'setCheckMode'; on: boolean }
  | { type: 'select'; fixtureId: string | null }
  | { type: 'selectBuilding'; id: string | null }
  | { type: 'setView'; id: string }
  | { type: 'saveView'; view: CameraView }
  | { type: 'status'; text: string }
  | { type: 'imported'; list: ImportedIes[] }
  | { type: 'perf'; perf: Partial<AppState['perf']> }
  | { type: 'saved' }
  | { type: 'addScheme'; scheme: DesignScheme }
  | { type: 'duplicateScheme'; id: string }
  | { type: 'deleteScheme'; id: string }
  | { type: 'setZone'; zone: Zone }
  | { type: 'setActiveScheme'; id: string }
  | { type: 'setCurfew'; curfew: 'pre' | 'post' };

function activeSchemeOf(p: Project): DesignScheme {
  return p.schemes.find((s) => s.id === p.activeSchemeId) ?? p.schemes[0];
}

function patchActive(p: Project, fn: (s: DesignScheme) => DesignScheme): Project {
  return {
    ...p,
    schemes: p.schemes.map((s) => (s.id === p.activeSchemeId ? fn(s) : s)),
    updatedAt: new Date().toISOString(),
  };
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'setProject':
      return { ...state, project: action.project, dirty: false };
    case 'patchProject':
      return { ...state, project: { ...state.project, ...action.patch }, dirty: true };
    case 'setScheme':
      return {
        ...state,
        project: { ...state.project, schemes: state.project.schemes.map((s) => (s.id === action.scheme.id ? action.scheme : s)) },
        dirty: true,
      };
    case 'patchScheme':
      return {
        ...state,
        project: patchActive(state.project, (s) => ({ ...s, ...action.patch, updatedAt: Date.now() })),
        dirty: true,
      };
    case 'addFixture':
    case 'addFixtures': {
      const items = action.type === 'addFixture' ? [action.fixture] : action.fixtures;
      return {
        ...state,
        project: patchActive(state.project, (s) => ({
          ...s,
          fixtures: [...s.fixtures, ...items],
          updatedAt: Date.now(),
        })),
        dirty: true,
      };
    }
    case 'updateFixture':
      return {
        ...state,
        project: patchActive(state.project, (s) => ({
          ...s,
          fixtures: s.fixtures.map((f) => (f.id === action.id ? { ...f, ...action.patch } : f)),
          updatedAt: Date.now(),
        })),
        dirty: true,
      };
    case 'removeFixtures':
      return {
        ...state,
        project: patchActive(state.project, (s) => ({
          ...s,
          fixtures: s.fixtures.filter((f) => !action.ids.includes(f.id)),
          updatedAt: Date.now(),
        })),
        selectedFixtureId: action.ids.includes(state.selectedFixtureId ?? '') ? null : state.selectedFixtureId,
        dirty: true,
      };
    case 'clearFixtures':
      return {
        ...state,
        project: patchActive(state.project, (s) => ({ ...s, fixtures: [], updatedAt: Date.now() })),
        selectedFixtureId: null,
        dirty: true,
      };
    case 'addTrack':
      return {
        ...state,
        project: patchActive(state.project, (s) => ({
          ...s,
          timeline: {
            ...s.timeline,
            tracks: [...s.timeline.tracks.filter((t) => t.group !== action.track.group), action.track],
          },
        })),
        dirty: true,
      };
    case 'patchTrack':
      return {
        ...state,
        project: patchActive(state.project, (s) => ({
          ...s,
          timeline: {
            ...s.timeline,
            tracks: s.timeline.tracks.map((t) => (t.group === action.group ? { ...t, ...action.patch } : t)),
          },
        })),
        dirty: true,
      };
    case 'removeTrack':
      return {
        ...state,
        project: patchActive(state.project, (s) => ({
          ...s,
          timeline: { ...s.timeline, tracks: s.timeline.tracks.filter((t) => t.group !== action.group) },
        })),
        dirty: true,
      };
    case 'setTime':
      return { ...state, time: action.t };
    case 'setPlaying':
      return { ...state, playing: action.playing };
    case 'setCheckMode':
      return { ...state, checkMode: action.on };
    case 'select':
      return { ...state, selectedFixtureId: action.fixtureId };
    case 'selectBuilding':
      return { ...state, selectedBuildingId: action.id };
    case 'setView':
      return { ...state, activeViewId: action.id };
    case 'saveView':
      return {
        ...state,
        project: {
          ...state.project,
          views: state.project.views.some((v) => v.id === action.view.id)
            ? state.project.views.map((v) => (v.id === action.view.id ? action.view : v))
            : [...state.project.views, action.view],
        },
        activeViewId: action.view.id,
        dirty: true,
      };
    case 'status':
      return { ...state, status: action.text };
    case 'imported':
      return {
        ...state,
        imported: action.list,
        catalog: makeCatalog(BASE_CATALOG.types, action.list),
      };
    case 'perf':
      return { ...state, perf: { ...state.perf, ...action.perf } };
    case 'saved':
      return { ...state, dirty: false, status: `已保存 ${new Date().toLocaleTimeString('zh-CN')}` };
    case 'addScheme':
      return {
        ...state,
        project: { ...state.project, schemes: [...state.project.schemes, action.scheme], activeSchemeId: action.scheme.id },
        dirty: true,
      };
    case 'duplicateScheme': {
      const src = state.project.schemes.find((s) => s.id === action.id);
      if (!src) return state;
      const copy: DesignScheme = {
        ...JSON.parse(JSON.stringify(src)),
        id: uid('scheme'),
        name: `${src.name} 副本`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      copy.fixtures = copy.fixtures.map((f: Fixture) => ({ ...f, id: uid('fx') }));
      return {
        ...state,
        project: { ...state.project, schemes: [...state.project.schemes, copy], activeSchemeId: copy.id },
        dirty: true,
      };
    }
    case 'deleteScheme': {
      if (state.project.schemes.length <= 1) return state;
      const schemes = state.project.schemes.filter((s) => s.id !== action.id);
      return {
        ...state,
        project: {
          ...state.project,
          schemes,
          activeSchemeId: state.project.activeSchemeId === action.id ? schemes[0].id : state.project.activeSchemeId,
          compareSchemeId: state.project.compareSchemeId === action.id ? null : state.project.compareSchemeId,
        },
        dirty: true,
      };
    }
    case 'setActiveScheme':
      return {
        ...state,
        project: { ...state.project, activeSchemeId: action.id },
        selectedFixtureId: null,
        dirty: true,
      };
    case 'setZone':
      return { ...state, project: { ...state.project, zone: action.zone }, dirty: true };
    case 'setCurfew':
      return { ...state, project: { ...state.project, curfew: action.curfew }, dirty: true };
    default:
      return state;
  }
}

export function initialState(project?: Project): AppState {
  return {
    project: project ?? buildDemoProject(),
    catalog: makeCatalog(BASE_CATALOG.types, []),
    imported: [],
    playing: true,
    time: 0,
    checkMode: false,
    selectedFixtureId: null,
    selectedBuildingId: null,
    activeViewId: 'street',
    status: '就绪',
    dirty: false,
    perf: { fps: 0, bakeMs: 0, analyseMs: 0, texels: 0, walls: 0 },
  };
}

export const BASE_CATALOG_TYPES = BASE_CATALOG.types;

export function useActiveScheme(project: Project): DesignScheme {
  return project.schemes.find((s) => s.id === project.activeSchemeId) ?? project.schemes[0];
}
