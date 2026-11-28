// DOM 小组件
export function h(tag: string, attrs: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = String(v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else el.setAttribute(k, String(v));
  }
  for (const c of children) el.append(c);
  return el;
}

export function row(...children: (Node | string)[]): HTMLElement {
  return h('div', { class: 'row' }, ...children);
}

export function slider(
  label: string, min: number, max: number, step: number, value: number,
  oninput: (v: number) => void, digits = 2,
): HTMLElement {
  const val = h('span', { class: 'val' }, value.toFixed(digits));
  const input = h('input', { type: 'range', min, max, step, value }) as HTMLInputElement;
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    val.textContent = v.toFixed(digits);
    oninput(v);
  });
  return row(h('label', {}, label), input, val);
}

export function numberInput(
  label: string, value: number, onchange: (v: number) => void, step = 1,
): HTMLElement {
  const input = h('input', { type: 'number', value, step }) as HTMLInputElement;
  input.addEventListener('change', () => onchange(parseFloat(input.value)));
  return row(h('label', {}, label), input);
}

export function textInput(label: string, value: string, onchange: (v: string) => void): HTMLElement {
  const input = h('input', { type: 'text', value }) as HTMLInputElement;
  input.addEventListener('change', () => onchange(input.value));
  return row(h('label', {}, label), input);
}

export function selectEl(
  label: string, options: [string, string][], value: string,
  onchange: (v: string) => void,
): HTMLElement {
  const sel = h('select', {}) as HTMLSelectElement;
  for (const [v, t] of options) {
    const opt = h('option', { value: v }, t) as HTMLOptionElement;
    if (v === value) opt.selected = true;
    sel.append(opt);
  }
  sel.addEventListener('change', () => onchange(sel.value));
  return row(h('label', {}, label), sel);
}

export function checkbox(label: string, checked: boolean, onchange: (v: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox' }) as HTMLInputElement;
  input.checked = checked;
  input.addEventListener('change', () => onchange(input.checked));
  return row(h('label', {}, label), input);
}

export function button(text: string, onclick: () => void, cls = 'act'): HTMLButtonElement {
  return h('button', { class: cls, onclick }, text) as HTMLButtonElement;
}

export function seg(options: [string, string][], value: string, onchange: (v: string) => void): HTMLElement {
  const el = h('div', { class: 'seg' });
  const render = () => {
    el.innerHTML = '';
    for (const [v, t] of options) {
      el.append(h('button', {
        class: v === value ? 'on' : '',
        onclick: () => { value = v; render(); onchange(v); },
      }, t));
    }
  };
  render();
  return el;
}

export function colorInput(label: string, hex: string, onchange: (hex: string) => void): HTMLElement {
  const input = h('input', { type: 'color', value: hex }) as HTMLInputElement;
  input.addEventListener('input', () => onchange(input.value));
  return row(h('label', {}, label), input);
}
