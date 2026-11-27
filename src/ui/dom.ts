// 极简 DOM 构建辅助
export type ElChild = Node | string | number | false | null | undefined | ElChild[];

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | EventListener | undefined> = {},
  ...children: ElChild[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, val] of Object.entries(attrs)) {
    if (val === undefined || val === null || val === false) continue;
    if (k.startsWith("on") && typeof val === "function") {
      el.addEventListener(k.slice(2).toLowerCase(), val as EventListener);
    } else if (k === "class") {
      el.className = String(val);
    } else if (k === "html") {
      el.innerHTML = String(val);
    } else {
      el.setAttribute(k, String(val));
    }
  }
  const appendChild = (c: ElChild) => {
    if (c === false || c === null || c === undefined) return;
    if (Array.isArray(c)) { c.forEach(appendChild); return; }
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  for (const c of children) appendChild(c);
  return el;
}

export function clear(el: HTMLElement): HTMLElement {
  el.replaceChildren();
  return el;
}

export function labeled(label: string, input: HTMLElement): HTMLElement {
  return h("label", { class: "field" }, h("span", {}, label), input);
}

export function numberInput(value: number, step: number, on: (v: number) => void): HTMLInputElement {
  const input = h("input", {
    type: "number", step: String(step), value: String(value),
    oninput: () => on(Number((input as HTMLInputElement).value) || 0),
  }) as HTMLInputElement;
  return input;
}

export function select(options: [string, string][], value: string, on: (v: string) => void): HTMLSelectElement {
  const sel = h("select", {
    onchange: () => on((sel as HTMLSelectElement).value),
  }) as HTMLSelectElement;
  for (const [v, text] of options) {
    const opt = h("option", { value: v }, text);
    if (v === value) opt.selected = true;
    sel.append(opt);
  }
  return sel;
}
