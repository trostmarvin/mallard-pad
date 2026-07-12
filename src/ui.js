// Small UI primitives: element builder, toasts, menus, dialogs.

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(c));
  }
  return node;
}

export function svgIcon(paths, { size = 15, stroke = 1.7, fill = 'none' } = {}) {
  const s = el('span');
  s.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return s.firstChild;
}

export const icons = {
  file: '<path d="M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z"/><path d="M13 3v6h6"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M3.5 10h17M3.5 15h17M9.5 4.5v15"/>',
  upload: '<path d="M12 15V4M8 8l4-4 4 4"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  paste: '<rect x="7" y="4" width="13" height="17" rx="2"/><path d="M4 8v12a1 1 0 0 0 1 1h9"/>',
  link: '<path d="M10 14a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 10a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  export: '<path d="M12 4v11M8 11l4 4 4-4"/><path d="M5 19h14"/>',
  trash: '<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7"/>',
};

export function toast(message, kind = 'info', ms = 3800) {
  const root = document.getElementById('toast-root');
  const t = el('div', { class: `toast ${kind === 'error' ? 'err' : kind === 'ok' ? 'ok' : ''}` }, message);
  root.append(t);
  setTimeout(() => t.remove(), ms);
}

let openFloating = null;
let openFloatingOnDoc = null;

export function closeFloating() {
  if (openFloatingOnDoc) { document.removeEventListener('mousedown', openFloatingOnDoc); openFloatingOnDoc = null; }
  if (openFloating) { openFloating.remove(); openFloating = null; }
}

// Show a floating element anchored below an anchor rect.
export function showFloating(node, anchorEl, { alignRight = false } = {}) {
  closeFloating();
  const r = anchorEl.getBoundingClientRect();
  node.style.top = `${r.bottom + 6}px`;
  if (alignRight) node.style.right = `${window.innerWidth - r.right}px`;
  else node.style.left = `${r.left}px`;
  document.getElementById('overlay-root').append(node);
  openFloating = node;
  setTimeout(() => {
    // If this floating element was closed/replaced before the timer fired, do nothing.
    if (openFloating !== node) return;
    const onDoc = (e) => {
      if (!node.contains(e.target)) closeFloating();
    };
    openFloatingOnDoc = onDoc;
    document.addEventListener('mousedown', onDoc);
  }, 0);
  return node;
}

export function menu(items, anchorEl, opts) {
  const m = el('div', { class: 'menu' });
  for (const it of items) {
    if (it === 'sep') { m.append(el('div', { class: 'menu-sep' })); continue; }
    m.append(el('button', {
      class: 'menu-item',
      onclick: () => { closeFloating(); it.action(); },
    }, svgIcon(it.icon, { size: 15, stroke: 1.6 }), it.label));
  }
  return showFloating(m, anchorEl, opts);
}

// Modal dialog. fields render inside; returns backdrop element.
export function dialog({ title, body, fields = [], actions }) {
  const backdrop = el('div', { class: 'dialog-backdrop' });
  const close = () => backdrop.remove();
  const box = el('div', { class: 'dialog' },
    el('div', { class: 'dialog-title' }, title),
    body ? el('p', { class: 'dialog-body' }, body) : null,
    ...fields,
    el('div', { class: 'dialog-actions' },
      ...actions.map((a) => el('button', {
        class: `btn ${a.primary ? 'btn-primary' : 'btn-secondary'}`,
        onclick: async () => {
          if (a.action) {
            const keep = await a.action(close);
            if (keep !== true) close();
          } else close();
        },
      }, a.label)),
    ),
  );
  backdrop.append(box);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  document.getElementById('overlay-root').append(backdrop);
  const first = box.querySelector('input, textarea, select');
  if (first) first.focus();
  return backdrop;
}

export function field(labelText, inputEl) {
  return el('div', { class: 'field' }, el('label', {}, labelText), inputEl);
}
