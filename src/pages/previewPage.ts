// 页面4: 夜景预览 —— 视点切换 / 曝光 / 伪彩亮度 / 动态灯光节目时间线
import { App, Page } from '../app';
import { h, row, button, slider, selectEl, seg, colorInput, numberInput } from '../ui/dom';
import { ShowTrack, ShowKeyframe } from '../types';
import { rgbToHex, hexToRgb } from '../core/util';

export function createPreviewPage(app: App): Page {
  const el = h('div');
  let fpsTimer: ReturnType<typeof setInterval> | null = null;
  let selectedGroup: string | null = null;

  const groups = (): string[] => [...new Set(app.scheme.lights.map((l) => l.group))];

  const getTrack = (group: string): ShowTrack => {
    let t = app.scheme.show.tracks.find((x) => x.group === group);
    if (!t) {
      t = { group, effect: 'gradient', speed: 1, keyframes: [{ t: 0, color: [1, 0.8, 0.5], intensity: 1 }] };
      app.scheme.show.tracks.push(t);
    }
    return t;
  };

  const render = () => {
    el.innerHTML = '';
    el.append(h('h3', {}, '夜景预览'));

    el.append(h('h4', {}, '视点'));
    el.append(row(
      button('街道视点', () => app.setViewpoint('street'), 'act ghost'),
      button('远处视点', () => app.setViewpoint('far'), 'act ghost'),
      button('鸟瞰', () => app.setViewpoint('top'), 'act ghost'),
    ));

    el.append(h('h4', {}, '显示'));
    el.append(slider('曝光', 0.2, 4, 0.05, app.exposure, (v) => app.setExposure(v)));
    el.append(seg([['normal', '夜景'], ['false', '伪彩亮度分布']], app.falseColor ? 'false' : 'normal', (v) => {
      app.setFalseColor(v === 'false');
    }));
    el.append(h('div', { class: 'hint' }, '伪彩色标: 蓝 0.01 → 绿 1 → 红 100 cd/m², 用于检查立面亮度分布是否均匀。'));
    const fpsEl = h('div', { class: 'hint' }, '');
    el.append(fpsEl);

    // ---------- 灯光节目 ----------
    el.append(h('h4', {}, '动态灯光节目'));
    const gs = groups();
    if (gs.length === 0) {
      el.append(h('div', { class: 'hint' }, '当前方案没有灯具, 请先到"布灯设计"布置。'));
    } else {
      if (!selectedGroup || !gs.includes(selectedGroup)) selectedGroup = gs[0];
      el.append(selectEl('编辑分组', gs.map((g) => [g, g]), selectedGroup, (v) => {
        selectedGroup = v; render();
      }));
      const track = getTrack(selectedGroup);
      el.append(seg([['static', '静态'], ['gradient', '整体渐变'], ['flow', '流动']],
        track.effect, (v) => {
          track.effect = v as ShowTrack['effect'];
          app.schedulePersist(); render();
        }));
      el.append(slider('速度', 0.1, 3, 0.1, track.speed, (v) => {
        track.speed = v; app.schedulePersist();
      }, 1));
      el.append(numberInput('节目时长 s', app.scheme.show.duration, (v) => {
        app.scheme.show.duration = Math.max(1, v);
        app.schedulePersist();
      }));

      el.append(h('h4', {}, `关键帧 (${track.keyframes.length})`));
      track.keyframes.forEach((kf, i) => {
        const tInput = h('input', { type: 'number', value: kf.t, step: 0.5, style: 'width:56px' }) as HTMLInputElement;
        tInput.addEventListener('change', () => {
          kf.t = Math.max(0, parseFloat(tInput.value) || 0);
          app.schedulePersist();
        });
        const cInput = h('input', { type: 'color', value: rgbToHex(kf.color) }) as HTMLInputElement;
        cInput.addEventListener('input', () => { kf.color = hexToRgb(cInput.value); app.schedulePersist(); });
        const iInput = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: kf.intensity }) as HTMLInputElement;
        iInput.addEventListener('input', () => { kf.intensity = parseFloat(iInput.value); app.schedulePersist(); });
        el.append(row(
          h('label', {}, `#${i + 1} t(s)`), tInput, cInput, iInput,
          button('✕', () => {
            track.keyframes.splice(i, 1);
            app.schedulePersist(); render();
          }, 'act ghost'),
        ));
      });
      el.append(row(
        button('添加关键帧', () => {
          const last = track.keyframes[track.keyframes.length - 1];
          track.keyframes.push({ t: Math.min(app.scheme.show.duration, (last?.t ?? 0) + 2), color: [1, 1, 1], intensity: 1 });
          app.schedulePersist(); render();
        }, 'act ghost'),
        button('删除该分组轨道', () => {
          app.scheme.show.tracks = app.scheme.show.tracks.filter((x) => x.group !== selectedGroup);
          app.schedulePersist(); render();
        }, 'act warn'),
      ));
    }

    // 播放控制
    el.append(h('h4', {}, '播放'));
    const timeSlider = h('input', { type: 'range', min: 0, max: app.scheme.show.duration, step: 0.1, value: app.showTime, style: 'flex:1' }) as HTMLInputElement;
    timeSlider.addEventListener('input', () => {
      app.showTime = parseFloat(timeSlider.value);
      app.applyShowFrame();
    });
    el.append(row(
      button(app.showPlaying ? '暂停' : '播放', () => {
        app.showPlaying = !app.showPlaying;
        render();
      }),
      button('停止', () => {
        app.showPlaying = false;
        app.showTime = 0;
        app.rebuildLighting();
        render();
      }, 'act ghost'),
      timeSlider,
    ));

    if (fpsTimer) clearInterval(fpsTimer);
    fpsTimer = setInterval(() => {
      fpsEl.textContent = `渲染帧率: ${app.engine.getFps().toFixed(0)} FPS (目标 ≥40 @1080p)`;
      app.updateStatus();
    }, 500);
  };

  return {
    el,
    activate() {
      app.setViewpoint('street');
      render();
    },
    deactivate() {
      if (fpsTimer) clearInterval(fpsTimer);
      fpsTimer = null;
      app.showPlaying = false;
      app.showTime = 0;
      app.rebuildLighting();
    },
  };
}
