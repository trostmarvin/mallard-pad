import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createEditor, updateEditorSchema, getEditorText, getSelectionText, setEditorText, insertAtCursor } from '../src/editor.js';

describe('editor', () => {
  let view;
  let onChange;
  let onRun;

  beforeEach(() => {
    document.body.innerHTML = '<div id="host"></div>';
    onChange = vi.fn();
    onRun = vi.fn();
    view = createEditor(document.getElementById('host'), { doc: 'SELECT 1;', onChange, onRun });
  });

  it('creates an editor with the initial document', () => {
    expect(getEditorText(view)).toBe('SELECT 1;');
    expect(document.querySelector('.cm-editor')).toBeTruthy();
  });

  it('setEditorText replaces the whole document and fires onChange', () => {
    setEditorText(view, 'SELECT 2;');
    expect(getEditorText(view)).toBe('SELECT 2;');
    expect(onChange).toHaveBeenCalled();
  });

  it('getSelectionText returns empty string without a selection and the slice with one', () => {
    expect(getSelectionText(view)).toBe('');
    view.dispatch({ selection: { anchor: 0, head: 6 } });
    expect(getSelectionText(view)).toBe('SELECT');
  });

  it('insertAtCursor inserts at the cursor and moves it', () => {
    view.dispatch({ selection: { anchor: 7 } });
    insertAtCursor(view, 'x, ');
    expect(getEditorText(view)).toBe('SELECT x, 1;');
    expect(view.state.selection.main.anchor).toBe(10);
  });

  it('updateEditorSchema reconfigures without breaking the view', () => {
    updateEditorSchema(view, { customers: ['id', 'name'] });
    expect(getEditorText(view)).toBe('SELECT 1;');
    setEditorText(view, 'SELECT name FROM customers');
    expect(getEditorText(view)).toBe('SELECT name FROM customers');
  });
});
