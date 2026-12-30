export const $ = (selector) => document.querySelector(selector);

/** Build an element. Text always goes in as text, never as HTML. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat(3).filter((c) => c != null && c !== false));
  return node;
}

const PATHS = {
  library: 'M3 4h8v7H3zM13 4h8v4h-8zM13 10h8v10h-8zM3 13h8v7H3z', discover: 'M10 3a7 7 0 1 0 4.4 12.5l5 5 1.6-1.6-5-5A7 7 0 0 0 10 3zm0 2.3a4.7 4.7 0 1 1 0 9.4 4.7 4.7 0 0 1 0-9.4z',
  settings: 'M3 6h9v2H3zM16 6h5v2h-5zM12.5 4h2v6h-2zM3 16h4v2H3zM11 16h10v2H11zM7.5 14h2v6h-2z', plus: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z',
  play: 'M7 4l13 8-13 8z', stop: 'M6 6h12v12H6z', more: 'M5 10h4v4H5zM10 10h4v4h-4zM15 10h4v4h-4z', back: 'M14 5l2 2-5 5 5 5-2 2-7-7z', user: 'M8 3h8v8H8zM4 13h16v8H4z',
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}
export const button = (label, onclick, className = '', props = {}) => el('button', { type: 'button', className, onclick, ...props }, label);

let timer;
export function toast(message, error = false, action) {
  const box = $('#toast');
  box.replaceChildren(el('span', {}, message), ...(action ? [button(action.label, action.run)] : []));
  box.className = `show${error ? ' error' : ''}`;
  clearTimeout(timer);
  timer = setTimeout(() => { box.className = ''; }, error || action ? 12000 : 4000);
}
export async function call(name, ...args) {
  const { value, error } = await window.ashlar.call(name, ...args);
  if (error) throw new Error(error);
  return value;
}
/** Show errors from an action instead of losing them. */
export const guard = (fn) => async (...args) => { try { return await fn(...args); } catch (e) { toast(e.message, true); } };
/** Like guard, and keeps the pressed button disabled until the action ends. */
export const busy = (fn) => guard(async (e) => { const b = e.currentTarget; b.disabled = true; try { return await fn(e); } finally { b.disabled = false; } });

/** A small menu next to a button: [[label, action, danger?]]. */
export function menu(anchor, items) {
  $('.menu')?.remove();
  const box = el('div', { className: 'menu', role: 'menu', popover: 'auto' }, items.map(([label, run, danger]) => el('button', { type: 'button', role: 'menuitem', className: danger ? 'danger' : '', onclick: () => { box.remove(); run(); } }, label)));
  document.body.append(box);
  box.addEventListener('toggle', (e) => { if (e.newState === 'closed') box.remove(); });
  box.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...box.children];
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
  });
  box.showPopover();
  const at = anchor.getBoundingClientRect(), size = box.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(at.right - size.width, innerWidth - size.width - 8))}px`;
  box.style.top = `${at.bottom + size.height + 6 > innerHeight ? at.top - size.height - 4 : at.bottom + 4}px`;
  box.firstChild.focus();
}

/** A row of choices where one is active. */
export const segments = (choices, active, choose, label) => el('div', { className: 'segments', role: 'group', 'aria-label': label }, Object.entries(choices).map(([key, text]) => el('button', { type: 'button', 'aria-pressed': String(key === active), onclick: () => choose(key) }, text)));

export const count = (n) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export function ago(time) {
  if (!time) return 'Never played';
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 86400000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 30 ? `${days} days ago` : new Date(time).toLocaleDateString();
}
export function duration(ms = 0) {
  const minutes = Math.round(ms / 60000);
  return minutes < 1 ? 'Less than a minute' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
