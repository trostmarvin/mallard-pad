// CodeMirror 6 SQL editor themed to the Nocturne tokens, with schema-aware autocomplete.
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, placeholder } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { sql, PostgreSQL } from '@codemirror/lang-sql';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { syntaxHighlighting, HighlightStyle, bracketMatching } from '@codemirror/language';
import { tags } from '@lezer/highlight';

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--color-accent-300)' },
  { tag: tags.function(tags.variableName), color: 'var(--color-accent-2-200)' },
  { tag: tags.string, color: 'var(--syn-string)' },
  { tag: tags.number, color: 'var(--color-neutral-200)' },
  { tag: tags.bool, color: 'var(--color-neutral-200)' },
  { tag: tags.null, color: 'var(--color-neutral-200)', fontStyle: 'italic' },
  { tag: tags.comment, color: 'color-mix(in srgb, var(--color-text) 42%, transparent)' },
  { tag: tags.operator, color: 'var(--color-neutral-400)' },
  { tag: tags.punctuation, color: 'var(--color-neutral-400)' },
  { tag: tags.typeName, color: 'var(--color-accent-2-200)' },
]);

const editorTheme = EditorView.theme({
  '&': { color: 'var(--color-text)', backgroundColor: 'transparent', height: '100%' },
  '.cm-content': { padding: '14px 16px', caretColor: 'var(--color-accent)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-accent)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    background: 'color-mix(in srgb, var(--color-accent) 24%, transparent)',
  },
  '.cm-gutters': {
    backgroundColor: 'transparent', border: 'none',
    color: 'var(--color-neutral-700)', minWidth: '50px',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 8px' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--color-text) 3.5%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--color-neutral-500)' },
  '.cm-placeholder': { color: 'color-mix(in srgb, var(--color-text) 38%, transparent)', fontStyle: 'normal' },
  '.cm-tooltip': {
    backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-divider)',
    borderRadius: '8px', boxShadow: 'var(--shadow-md)', overflow: 'hidden',
    fontFamily: 'var(--font-body)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', fontSize: '13px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '5px 11px', color: 'var(--color-text)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    background: 'var(--color-accent-800)', color: 'var(--color-accent-100)',
  },
  '.cm-completionDetail': { fontStyle: 'normal', fontSize: '11px', opacity: 0.75, fontFamily: 'var(--font-body)' },
  '.cm-completionIcon': { display: 'none' },
}, { dark: true });

const sqlCompartment = new Compartment();

function sqlExt(schema) {
  return sql({ dialect: PostgreSQL, schema, upperCaseKeywords: true });
}

export function createEditor(parent, { doc, onChange, onRun }) {
  const runKeymap = [
    { key: 'Mod-Enter', run: () => { onRun(); return true; } },
  ];
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        placeholder('-- Add a source, then write SQL here…'),
        keymap.of([...runKeymap, ...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        sqlCompartment.of(sqlExt({})),
        syntaxHighlighting(highlight),
        editorTheme,
        EditorView.updateListener.of((u) => { if (u.docChanged) onChange(); }),
      ],
    }),
  });
  return view;
}

// schema: {tableName: [colNames]}
export function updateEditorSchema(view, schema) {
  view.dispatch({ effects: sqlCompartment.reconfigure(sqlExt(schema)) });
}

export function getEditorText(view) {
  return view.state.doc.toString();
}

export function getSelectionText(view) {
  const { from, to } = view.state.selection.main;
  return from === to ? '' : view.state.sliceDoc(from, to);
}

export function setEditorText(view, text) {
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
}

export function insertAtCursor(view, text) {
  const { from, to } = view.state.selection.main;
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
  view.focus();
}
