// 共享 3D 视口：在容器内挂载 canvas 并复用/重建 StudioScene，管理生命周期
import { StudioScene } from '../render/StudioScene';
import { appState } from './appState';

export interface ViewportHandle {
  studio: StudioScene;
  dispose: () => void;
}

const live = new Set<StudioScene>();

export function mountViewport(container: HTMLElement, onSelect?: (id: string | null) => void): ViewportHandle {
  container.innerHTML = '';
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  container.appendChild(canvas);

  const studio = new StudioScene(canvas, {
    onSelectPlacement: (id) => {
      appState.selectPlacement(id);
      onSelect?.(id);
    },
  });
  if (appState.scheme) studio.loadScheme(appState.scheme);
  studio.runRenderLoop();
  live.add(studio);

  return {
    studio,
    dispose: () => {
      live.delete(studio);
      studio.dispose();
      container.innerHTML = '';
    },
  };
}

export function activeStudios(): StudioScene[] {
  return [...live];
}
