// 夜景预览页：街道/远视点、伪彩亮度分布、节目时间线播放
import { h } from "../dom";
import { store } from "../../data/store";
import { createDemoProgram, sampleProgram } from "../../core/program";
import { uid } from "../../data/storage";
import type { Cue, LightingProgram } from "../../core/types";
import type { Page, PageContext } from "./types";
import { toast } from "./streetPage";

let previewCleanup: (() => void) | null = null;

export const previewPage: Page = {
  id: "preview",
  enter(ctx: PageContext) {
    ctx.scene.setFalseColor(store.state.scheme ? false : false);
    ctx.scene.setAimLinesVisible(false);
  },
  renderPanel(ctx) {
    const wrap = h("div", { style: "display:flex;flex-direction:column;gap:16px" });
    wrap.append(h("h2", { class: "panel-title" }, "夜景预览"));

    // 视点与显示模式
    wrap.append(h("div", { class: "card" },
      h("h3", { class: "section" }, "视点"),
      h("div", { class: "row" },
        h("button", { class: "primary", onclick: () => ctx.scene.setStreetView() }, "街道视点（1.5m 人眼）"),
        h("button", { onclick: () => ctx.scene.setDistantView() }, "远处视点"),
      ),
      h("h3", { class: "section" }, "显示模式"),
      h("div", { class: "row" },
        h("button", { id: "btn-real", class: "primary", onclick: () => toggleColor(false) }, "真实夜景"),
        h("button", { id: "btn-false", onclick: () => toggleColor(true) }, "伪彩亮度分布"),
      ),
      h("div", { class: "legend" },
        h("span", {}, h("i", { style: "background:#0d1a8c" }), "0 lx"),
        h("span", {}, h("i", { style: "background:#0da6d9" }), "低"),
        h("span", {}, h("i", { style: "background:#33cc40" }), "中"),
        h("span", {}, h("i", { style: "background:#f2d926" }), "高"),
        h("span", {}, h("i", { style: "background:#d91a14" }), "≥150 lx"),
      ),
    ));
    const toggleColor = (on: boolean) => {
      ctx.scene.setFalseColor(on);
      wrap.querySelector("#btn-real")?.classList.toggle("primary", !on);
      wrap.querySelector("#btn-false")?.classList.toggle("primary", on);
    };

    // 节目区
    const programCard = h("div", { class: "card" }, h("h3", { class: "section" }, "动态灯光节目"));
    let playing = false;
    let playTime = 0;
    let raf = 0;
    let lastTs = 0;

    const ensureProgram = (): LightingProgram => {
      if (!store.state.scheme.program) {
        const prog = createDemoProgram(store.state.scheme.placements);
        store.mutateScheme((s) => { s.program = prog; });
      }
      return store.state.scheme.program!;
    };

    const timeline = h("div", { class: "timeline" });
    const playhead = h("div", { class: "playhead" });
    const track = h("div", { class: "track" });
    timeline.append(track, playhead);

    const drawCues = (prog: LightingProgram) => {
      timeline.querySelectorAll(".cue-dot").forEach((d) => d.remove());
      const groupId = prog.groups[0]?.id;
      if (!groupId) return;
      prog.cues.filter((c) => c.states[groupId]).forEach((c) => {
        const dot = h("div", { class: "cue-dot", title: `t=${c.t}s` }) as HTMLElement;
        dot.style.left = `${(c.t / prog.duration) * 100}%`;
        dot.addEventListener("click", () => {
          playTime = c.t;
          applyFrame();
        });
        timeline.append(dot);
      });
    };

    const applyFrame = () => {
      const prog = store.state.scheme.program;
      if (!prog) return;
      const states = sampleProgram(prog, store.state.scheme.placements, playTime);
      const mapped = new Map<string, { intensity: number; rgb: [number, number, number] | null }>();
      states.forEach((v, k) => mapped.set(k, v));
      ctx.scene.updateLightUniformsExternal(mapped);
      playhead.style.left = `${(playTime / prog.duration) * 100}%`;
    };

    const tick = (ts: number) => {
      if (!playing) return;
      if (!lastTs) lastTs = ts;
      playTime += (ts - lastTs) / 1000;
      lastTs = ts;
      const prog = store.state.scheme.program;
      if (prog) {
        if (playTime >= prog.duration) playTime = 0;
        applyFrame();
      }
      raf = requestAnimationFrame(tick);
    };

    const timeLabel = h("span", { class: "mono" }, "0.0 s");
    programCard.append(
      h("div", { class: "row" },
        h("button", { id: "btn-play", class: "primary", onclick: () => {
          ensureProgram();
          playing = !playing;
          (programCard.querySelector("#btn-play") as HTMLButtonElement).textContent = playing ? "⏸ 暂停" : "▶ 播放";
          lastTs = 0;
          if (playing) raf = requestAnimationFrame(tick);
          else cancelAnimationFrame(raf);
        } }, "▶ 播放"),
        h("button", { onclick: () => { ensureProgram(); playTime = 0; applyFrame(); } }, "⏮ 回到开头"),
        timeLabel,
      ),
      timeline,
      h("div", { class: "row" },
        h("button", {
          onclick: () => {
            const prog = ensureProgram();
            // 在当前播放头添加一个渐变 cue（暖→蓝交替）
            const gi = prog.groups[0];
            if (!gi) return;
            const warm: [number, number, number] = [1, 0.78, 0.5];
            const cool: [number, number, number] = [0.5, 0.75, 1];
            const useCool = prog.cues.filter((c) => c.states[gi.id]).length % 2 === 1;
            const cue: Cue = {
              id: uid("cue"), t: Math.round(playTime * 10) / 10, fade: 1,
              states: { [gi.id]: { intensity: 0.9, rgb: useCool ? cool : warm } },
            };
            store.mutateScheme((s) => {
              const p = s.program!;
              p.cues = [...p.cues.filter((c) => c.id !== cue.id), cue].sort((a, b) => a.t - b.t);
            });
            drawCues(store.state.scheme.program!);
            applyFrame();
            toast("已在时间线添加 cue", "ok");
          },
        }, "＋ 当前时刻加 Cue"),
        h("button", {
          onclick: () => {
            const prog = ensureProgram();
            const gi = prog.groups[0];
            if (!gi) return;
            store.mutateScheme((s) => {
              const p = s.program!;
              p.cues.forEach((c) => {
                if (c.states[gi.id]) c.states[gi.id].flow = !c.states[gi.id].flow;
              });
            });
            drawCues(prog);
            toast("已切换流动跑灯效果", "ok");
          },
        }, "切换流动效果"),
      ),
      h("p", { class: "muted" }, "点击时间线上的圆点可跳转；节目随方案一起存入 IndexedDB。"),
    );

    const prog0 = store.state.scheme.program;
    if (prog0) drawCues(prog0);
    wrap.append(programCard);

    // 保存
    wrap.append(h("div", { class: "card" },
      h("h3", { class: "section" }, "方案"),
      h("div", { class: "row" },
        h("button", { class: "primary", onclick: () => store.saveCurrentScheme().then(() => toast("方案已保存", "ok")) }, "保存方案"),
        h("button", { onclick: () => {
          const name = prompt("新方案名称", `${store.state.scheme.name} 变体`);
          if (name) store.saveAsNew(name).then(() => toast("已另存为新方案", "ok"));
        } }, "另存为…"),
      ),
    ));

    previewCleanup = () => { cancelAnimationFrame(raf); playing = false; };
    return wrap;
  },
  leave() {
    previewCleanup?.();
    previewCleanup = null;
  },
};
