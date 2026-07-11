import { describe, it, expect, vi, beforeEach } from 'vitest';
import { el, svgIcon, icons, toast, showFloating, closeFloating, menu, dialog, field } from '../src/ui.js';

beforeEach(() => {
  document.body.innerHTML = '<div id="overlay-root"></div><div id="toast-root"></div>';
});

describe('el', () => {
  it('sets class, html, attributes and boolean attributes', () => {
    const n = el('div', { class: 'a b', 'data-x': '1', hidden: true, skipped: false, gone: null });
    expect(n.className).toBe('a b');
    expect(n.getAttribute('data-x')).toBe('1');
    expect(n.hasAttribute('hidden')).toBe(true);
    expect(n.hasAttribute('skipped')).toBe(false);
    expect(n.hasAttribute('gone')).toBe(false);
  });

  it('sets innerHTML via html key', () => {
    expect(el('div', { html: '<b>x</b>' }).querySelector('b')).toBeTruthy();
  });

  it('wires event handlers', () => {
    const fn = vi.fn();
    const n = el('button', { onclick: fn });
    n.click();
    expect(fn).toHaveBeenCalledOnce();
  });

  it('appends flat/nested children, skipping null-ish', () => {
    const n = el('div', {}, 'a', null, undefined, false, [el('span', {}, 'b'), 'c']);
    expect(n.textContent).toBe('abc');
    expect(n.querySelector('span')).toBeTruthy();
  });
});

describe('svgIcon', () => {
  it('builds an svg with defaults and options', () => {
    const s = svgIcon(icons.db);
    expect(s.tagName.toLowerCase()).toBe('svg');
    expect(s.getAttribute('width')).toBe('15');
    const big = svgIcon(icons.plus, { size: 24, stroke: 2, fill: 'red' });
    expect(big.getAttribute('width')).toBe('24');
    expect(big.getAttribute('fill')).toBe('red');
  });
});

describe('toast', () => {
  it('renders kinds and auto-removes', () => {
    vi.useFakeTimers();
    toast('hello', 'error');
    toast('yay', 'ok', 1000);
    toast('plain');
    const root = document.getElementById('toast-root');
    expect(root.children).toHaveLength(3);
    expect(root.querySelector('.toast.err').textContent).toBe('hello');
    expect(root.querySelector('.toast.ok').textContent).toBe('yay');
    vi.advanceTimersByTime(1001);
    expect(root.children).toHaveLength(2);
    vi.advanceTimersByTime(4000);
    expect(root.children).toHaveLength(0);
    vi.useRealTimers();
  });
});

describe('showFloating / closeFloating', () => {
  it('positions below the anchor and closes on outside mousedown', async () => {
    const anchor = document.body.appendChild(el('button', {}, 'x'));
    const node = el('div', { class: 'pop' }, 'content');
    showFloating(node, anchor);
    expect(document.querySelector('.pop')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 1));
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.pop')).toBeNull();
  });

  it('replaces a previously open floating element and supports alignRight', () => {
    const anchor = document.body.appendChild(el('button', {}, 'x'));
    showFloating(el('div', { class: 'p1' }), anchor);
    showFloating(el('div', { class: 'p2' }), anchor, { alignRight: true });
    expect(document.querySelector('.p1')).toBeNull();
    const p2 = document.querySelector('.p2');
    expect(p2.style.right).not.toBe('');
    closeFloating();
    expect(document.querySelector('.p2')).toBeNull();
  });

  it('does not leave a stale document listener after closeFloating (menu-item path)', async () => {
    const anchor = document.body.appendChild(el('button', {}, 'x'));
    // Open A and let its document listener register.
    showFloating(el('div', { class: 'pA' }), anchor);
    await new Promise((r) => setTimeout(r, 1));
    // Simulate a menu item / Clear button closing the popover directly.
    closeFloating();
    expect(document.querySelector('.pA')).toBeNull();

    // Open B and let its own listener register.
    const nodeB = el('div', { class: 'pB' }, 'b');
    showFloating(nodeB, anchor);
    await new Promise((r) => setTimeout(r, 1));
    // A mousedown INSIDE B must not close B (A's stale listener would have).
    nodeB.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.pB')).toBeTruthy();
  });

  it('still closes on outside mousedown (regression guard)', async () => {
    const anchor = document.body.appendChild(el('button', {}, 'x'));
    showFloating(el('div', { class: 'pC' }), anchor);
    await new Promise((r) => setTimeout(r, 1));
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.pC')).toBeNull();
  });
});

describe('menu', () => {
  it('renders items and separators, runs actions and closes', () => {
    const anchor = document.body.appendChild(el('button', {}, 'x'));
    const action = vi.fn();
    menu([
      { label: 'Do it', icon: icons.plus, action },
      'sep',
      { label: 'Other', icon: icons.db, action: vi.fn() },
    ], anchor);
    expect(document.querySelectorAll('.menu-item')).toHaveLength(2);
    expect(document.querySelectorAll('.menu-sep')).toHaveLength(1);
    document.querySelector('.menu-item').click();
    expect(action).toHaveBeenCalledOnce();
    expect(document.querySelector('.menu')).toBeNull();
  });
});

describe('dialog', () => {
  it('renders title, body, fields and closes on action', async () => {
    const input = el('input', { class: 'input' });
    dialog({
      title: 'T',
      body: 'B',
      fields: [field('Label', input)],
      actions: [{ label: 'Close', primary: true }],
    });
    expect(document.querySelector('.dialog-title').textContent).toBe('T');
    expect(document.querySelector('.field label').textContent).toBe('Label');
    expect(document.activeElement).toBe(input);
    document.querySelector('.dialog-actions button').click();
    await Promise.resolve();
    expect(document.querySelector('.dialog-backdrop')).toBeNull();
  });

  it('keeps the dialog open when an action returns true', async () => {
    dialog({
      title: 'T',
      actions: [{ label: 'Stay', action: () => true }],
    });
    document.querySelector('.dialog-actions button').click();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector('.dialog-backdrop')).toBeTruthy();
  });

  it('closes when the action resolves falsy and on backdrop click', async () => {
    const act = vi.fn(async () => {});
    dialog({ title: 'T', actions: [{ label: 'Go', primary: true, action: act }] });
    document.querySelector('.dialog-actions button').click();
    await Promise.resolve();
    await Promise.resolve();
    expect(act).toHaveBeenCalled();
    expect(document.querySelector('.dialog-backdrop')).toBeNull();

    const backdrop = dialog({ title: 'T2', actions: [{ label: 'x' }] });
    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.dialog-backdrop')).toBeNull();
  });
});
