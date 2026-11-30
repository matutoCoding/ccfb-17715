 import type React from 'react';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import './ui/theme.css';
import { initialState, reducer, useActiveScheme } from './state/store';
import { useAnalysisBundle } from './state/useAnalysis';
import { analyseScheme } from './core/analysis';
import { targetsFor } from './core/compliance';
import { PAGES, type PageId, type PageContext } from './ui/types';
import { BlockPage } from './ui/pages/BlockPage';
import { LibraryPage } from './ui/pages/LibraryPage';
import { LayoutPage } from './ui/pages/LayoutPage';
import { PlacePage } from './ui/pages/PlacePage';
import { NightPage } from './ui/pages/NightPage';
import { PollutionPage } from './ui/pages/PollutionPage';
import { TimelinePage } from './ui/pages/TimelinePage';
import { ReportPage } from './ui/pages/ReportPage';
import { ComparePage } from './ui/pages/ComparePage';
import { VerifyPage } from './ui/pages/VerifyPage';
import { TopBar } from './ui/TopBar';
import { listProjects, loadProject, saveProject } from './store/db';

const PAGE_COMPONENTS: Record<PageId, (p: PageContext) => React.ReactElement> = {
  block: BlockPage,
  library: LibraryPage,
  layout: LayoutPage,
  place: PlacePage,
  night: NightPage,
  pollution: PollutionPage,
  timeline: TimelinePage,
  report: ReportPage,
  compare: ComparePage,
  verify: VerifyPage,
};

export default function App() {
  const [state, dispatch] = useReducer(reducer, undefined, () => initialState());
  const [page, setPage] = useState<PageId>('night');
  const scheme = useActiveScheme(state.project);
  const types = state.catalog.byId;
  const bundle = useAnalysisBundle(state.project, scheme, types);
  const targets = targetsFor(state.project.zone, state.project.curfew);

  // full CPU analysis, memoised on everything that can change the result
  const analysis = useMemo(
    () => analyseScheme(state.project, scheme, types, targets),
    [state.project.buildings, scheme.fixtures, scheme.timeline.tracks, state.project.zone, state.project.curfew, types],
  );

  const compare = useMemo(() => {
    const id = state.project.compareSchemeId;
    if (!id) return null;
    const s = state.project.schemes.find((x) => x.id === id);
    if (!s) return null;
    return { scheme: s, analysis: analyseScheme(state.project, s, types, targets) };
  }, [state.project.compareSchemeId, state.project.schemes, state.project.buildings, state.project.zone, state.project.curfew, types]);

  const view = state.project.views.find((v) => v.id === state.activeViewId) ?? state.project.views[0];

  // autosave (debounced)
  const saveTimer = useRef<number | null>(null);
  useEffect(() => {
    if (!state.dirty) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => {
      try {
        await saveProject(state.project);
        dispatch({ type: 'saved' });
      } catch (e) {
        console.warn('save failed', e);
      }
    }, 1200);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [state.dirty, state.project]);

  const ctx: PageContext = {
    state,
    dispatch,
    scheme,
    types,
    env: bundle.env,
    baked: bundle.baked,
    groupOrder: bundle.groupOrder,
    analysis,
    compare,
    view,
    navigate: setPage,
  };

  const Page = PAGE_COMPONENTS[page];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <TopBar
        state={state}
        dispatch={dispatch}
        page={page}
        onNavigate={setPage}
        scheme={scheme}
        analysis={analysis}
        bakeMs={bundle.bakeMs}
      />
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <Page {...ctx} />
      </div>
    </div>
  );
}
