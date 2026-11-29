// 夜景预览页：街道/远景/俯视、热力图、动态节目时间线、FPS 监测
import { appState } from '../appState';
import { mountViewport, ViewportHandle } from '../viewport';

export function renderPreviewPage(root: HTMLElement): void {
  const scheme = appState.scheme;
  if (!scheme) return;
  root.innerHTML = `
    <div style="display:flex;flex-direction:column;width:100%;height:100%;">
      <div class="toolbar" style="padding:10px 14px;margin:0;border-bottom:1px solid var(--border);background:var(--bg-panel);">
        <div class="toggle-group" id="view-group">
          <button data-view="street" class="active">街道视点</button>
          <button data-view="far">远处视点</button>
          <button data-view="top">俯视</button>
        </div>
        <label class="checkbox-row" style="margin:0;">
          <input type="checkbox" id="heat-toggle" /> 立面照度热力图
        </label>
        <div class="field" style="margin:0;display:flex;align-items:center;gap:6px;">
          <label style="margin:0;">热力上限 lx</label>
          <input id="heat-max" type="number" value="100" style="width:80px;" />
        </div>
        <span id="fps" class="badge">— FPS</span>
      </div>
      <div style="flex:1;position:relative;">
        <div id="preview-viewport" style="position:absolute;inset:0;"></div>
        <div class="timeline">
          <div class="timeline-controls">
            <button class="btn small" id="play-btn">▶ 播放</button>
            <span class="hint">节目时长 ${scheme.program.durationS}s · ${scheme.program.keyframes.length} 关键帧 · ${scheme.program.flows.length} 流动效果</span>
            <input type="range" id="time-range" min="0" max="${scheme.program.durationS}" step="0.1" value="0" />
            <span id="time-label" class="badge">0.0s</span>
          </div>
          <div class="track" id="track">
            ${scheme.program.keyframes.map((k) => `<div class="keyframe" style="left:${(k.timeS / scheme.program.durationS) * 100}%;" title="${k.timeS}s"></div>`).join('')}
            <div class="playhead" id="playhead" style="left:0%;"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  const handle = mountViewport(root.querySelector('#preview-viewport') as HTMLElement);
  handle.studio.setView('street');

  root.querySelector('#view-group')!.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!btn) return;
    root.querySelectorAll('#view-group button').forEach((b) => b.classList.toggle('active', b === btn));
    handle.studio.setView(btn.dataset.view as 'street' | 'far' | 'top');
  });

  const heatToggle = root.querySelector('#heat-toggle') as HTMLInputElement;
  const heatMax = root.querySelector('#heat-max') as HTMLInputElement;
  const applyHeat = (): void => handle.studio.setHeatmap(heatToggle.checked, Number(heatMax.value));
  heatToggle.addEventListener('change', applyHeat);
  heatMax.addEventListener('change', applyHeat);

  // 时间线播放
  let playing = false;
  let raf = 0;
  let last = 0;
  let t = 0;
  const range = root.querySelector('#time-range') as HTMLInputElement;
  const label = root.querySelector('#time-label') as HTMLElement;
  const playhead = root.querySelector('#playhead') as HTMLElement;
  const playBtn = root.querySelector('#play-btn') as HTMLButtonElement;

  const seek = (time: number): void => {
    t = time;
    range.value = String(t);
    label.textContent = `${t.toFixed(1)}s`;
    playhead.style.left = `${(t / scheme.program.durationS) * 100}%`;
    handle.studio.setTime(t);
  };

  const loop = (now: number): void => {
    if (!playing) return;
    if (!last) last = now;
    t += (now - last) / 1000;
    last = now;
    if (t >= scheme.program.durationS) {
      if (scheme.program.loop) t = 0;
      else {
        t = scheme.program.durationS;
        playing = false;
        playBtn.textContent = '▶ 播放';
      }
    }
    seek(t);
    raf = requestAnimationFrame(loop);
  };
  playBtn.addEventListener('click', () => {
    playing = !playing;
    playBtn.textContent = playing ? '⏸ 暂停' : '▶ 播放';
    last = 0;
    if (playing) raf = requestAnimationFrame(loop);
    else handle.studio.setTime(undefined);
  });
  range.addEventListener('input', () => seek(Number(range.value)));

  // FPS 监测（每 500ms），40fps 阈值着色
  const fpsEl = root.querySelector('#fps') as HTMLElement;
  const fpsTimer = window.setInterval(() => {
    const fps = handle.studio.fps();
    fpsEl.textContent = `${fps.toFixed(0)} FPS`;
    fpsEl.classList.toggle('good', fps >= 40);
    fpsEl.classList.toggle('bad', fps < 40);
  }, 500);

  const observer = new MutationObserver(() => {
    if (!document.body.contains(root)) {
      cancelAnimationFrame(raf);
      window.clearInterval(fpsTimer);
      handle.dispose();
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
