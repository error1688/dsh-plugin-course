/**
 * Lazy-loaded CodeMirror 6 editor surface for {@link CodeStage}.
 * Isolated behind a dynamic `import()` boundary so `@codemirror/*` and `@lezer/*`
 * split into on-demand `client.<chunk>.js` chunks and language grammars load only
 * for the language actually displayed.
 * @module @deepseek-ai/dsh-course/client/stage/CodeMirrorEditor
 */

import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, EditorView, lineNumbers } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { python } from '@codemirror/lang-python'
import { javascript } from '@codemirror/lang-javascript'
import type { CodeFileState } from '../../types.ts'
import type { LatestCodePatchEffect } from '../beat-player.ts'
import css from './CodeStage.module.css'

/** Inputs of {@link CodeMirrorEditor}. */
export interface CodeMirrorEditorProps {
  readonly activeFile: CodeFileState
  readonly latestPatch: LatestCodePatchEffect | null
  readonly onSelectLine: (selection: { readonly line: number; readonly text: string }) => void
}

const setHighlightedLinesEffect = StateEffect.define<readonly number[]>()

function buildLineDecorations(doc: EditorState['doc'], lines: readonly number[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const unique = [...new Set(lines)].sort((a, b) => a - b)
  const lineDeco = Decoration.line({ class: css.highlightedLine ?? '' })
  for (const lineNo of unique) {
    if (lineNo >= 1 && lineNo <= doc.lines) {
      const line = doc.line(lineNo)
      builder.add(line.from, line.from, lineDeco)
    }
  }
  return builder.finish()
}

const highlightedLinesField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none
  },
  update(decorations, tr) {
    let next = decorations.map(tr.changes)
    for (const effect of tr.effects) {
      if (effect.is(setHighlightedLinesEffect)) {
        next = buildLineDecorations(tr.state.doc, effect.value)
      }
    }
    return next
  },
  provide: field => EditorView.decorations.from(field),
})

const languageCache = new Map<string, Extension>()

function normalizeLanguageKey(language: string): string {
  const normalized = language.trim().toLowerCase()
  if (normalized === 'py') return 'python'
  if (normalized === 'ts') return 'typescript'
  if (normalized === 'js') return 'javascript'
  return normalized
}

function languageExtensionFor(languageKey: string): Extension {
  const cached = languageCache.get(languageKey)
  if (cached !== undefined) return cached

  let ext: Extension = []
  if (languageKey === 'python') {
    ext = python()
  } else if (languageKey === 'typescript') {
    ext = javascript({ typescript: true })
  } else if (languageKey === 'tsx') {
    ext = javascript({ typescript: true, jsx: true })
  } else if (languageKey === 'javascript' || languageKey === 'jsx') {
    ext = javascript({ jsx: languageKey === 'jsx' })
  }
  languageCache.set(languageKey, ext)
  return ext
}

const editorTheme = EditorView.theme({
  '&': {
    fontSize: '12.5px',
    fontFamily: 'var(--dsw-font-mono, ui-monospace, SFMono-Regular, monospace)',
    backgroundColor: 'transparent',
  },
  '.cm-scroller': {
    overflow: 'auto',
    lineHeight: '1.55',
  },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    borderRight: '1px solid var(--dsw-border-subtle, rgba(15, 23, 42, 0.08))',
    color: 'var(--dsw-ink-muted, #94a3b8)',
  },
  '.cm-content': {
    padding: '8px 0',
  },
  '.cm-line': {
    padding: '0 10px',
    cursor: 'pointer',
  },
})

/**
 * Render a mounted read-only CodeMirror 6 editor with incremental patch sync,
 * line highlight decorations, click-to-select line reporting, and cached lazy
 * language grammar loading.
 * @param props - active file state, latest incremental patch, and line-select callback.
 * @returns CodeMirror host container element.
 */
export default function CodeMirrorEditor({
  activeFile,
  latestPatch,
  onSelectLine,
}: CodeMirrorEditorProps): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const languageCompartmentRef = useRef(new Compartment())
  const mountedFileRef = useRef<{ path: string; revision: number } | null>(null)
  const appliedLanguageRef = useRef<string | null>(null)
  const onSelectLineRef = useRef(onSelectLine)
  onSelectLineRef.current = onSelectLine

  // Mount CodeMirror 6 once; dispose cleanly on unmount.
  useEffect(() => {
    const container = hostRef.current
    if (container === null || viewRef.current !== null) return

    const initialLangKey = normalizeLanguageKey(activeFile.language)
    const initialLang = languageExtensionFor(initialLangKey)
    const state = EditorState.create({
      doc: activeFile.content,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        lineNumbers(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        languageCompartmentRef.current.of(initialLang),
        highlightedLinesField,
        editorTheme,
        EditorView.domEventHandlers({
          click(event, view) {
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
            if (pos === null) return false
            const lineObj = view.state.doc.lineAt(pos)
            onSelectLineRef.current({ line: lineObj.number, text: lineObj.text })
            return false
          },
        }),
      ],
    })

    const view = new EditorView({ state, parent: container })
    view.dispatch({ effects: setHighlightedLinesEffect.of(activeFile.highlightLines) })
    viewRef.current = view
    mountedFileRef.current = { path: activeFile.filePath, revision: activeFile.revision }
    appliedLanguageRef.current = initialLangKey

    return () => {
      view.destroy()
      viewRef.current = null
      mountedFileRef.current = null
      appliedLanguageRef.current = null
    }
  }, [])

  // Synchronize document content incrementally (via ChangeSpecs when revision advances by +1)
  // and update line highlight decorations.
  useEffect(() => {
    const view = viewRef.current
    if (view === null) return

    const prev = mountedFileRef.current
    const canApplyIncremental =
      prev !== null &&
      prev.path === activeFile.filePath &&
      latestPatch !== null &&
      latestPatch.filePath === activeFile.filePath &&
      latestPatch.revision === activeFile.revision &&
      prev.revision + 1 === activeFile.revision

    const highlightEffect = setHighlightedLinesEffect.of(activeFile.highlightLines)
    if (canApplyIncremental) {
      view.dispatch({
        changes: latestPatch.changes.map(c => ({ from: c.from, to: c.to, insert: c.insert })),
        effects: [highlightEffect],
      })
    } else if (view.state.doc.toString() !== activeFile.content) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: activeFile.content },
        effects: [highlightEffect],
      })
    } else {
      view.dispatch({ effects: [highlightEffect] })
    }

    mountedFileRef.current = { path: activeFile.filePath, revision: activeFile.revision }
  }, [activeFile, latestPatch])

  // Reconfigure language grammar ONLY when the normalized language actually changes.
  const langKey = normalizeLanguageKey(activeFile.language)
  useEffect(() => {
    const view = viewRef.current
    if (view === null || appliedLanguageRef.current === langKey) return
    view.dispatch({ effects: languageCompartmentRef.current.reconfigure(languageExtensionFor(langKey)) })
    appliedLanguageRef.current = langKey
  }, [langKey])

  return <div ref={hostRef} className={css.editorHost} data-testid="course-codemirror-host" />
}
