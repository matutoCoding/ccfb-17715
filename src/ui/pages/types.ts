import type { LightingScene } from "../../render/lightingScene";

export interface PageContext {
  scene: LightingScene;
  /** 切换到其它页面 */
  goto: (page: string) => void;
}

export interface Page {
  id: string;
  /** 渲染右侧面板（返回根元素） */
  renderPanel(ctx: PageContext): HTMLElement;
  /** 进入页面时的 3D 视图调整 */
  enter?(ctx: PageContext): void;
  /** 离开页面时清理 */
  leave?(): void;
}
