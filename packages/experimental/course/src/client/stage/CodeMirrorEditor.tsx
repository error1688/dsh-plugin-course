/**
 * Lazy-loaded CodeMirror 6 editor surface for {@link CodeStage}.
 * Isolated behind a dynamic `import()` boundary so `@codemirror/*` and `@lezer/*`
 * split into on-demand `client.<chunk>.js` chunks and syntax colors ride DSH's
 * `--shiki-token-*` CSS variables across light and dark palettes automatically.
 * @module @deepseek-ai/dsh-course/client/stage/CodeMirrorEditor
 */

import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, EditorView, lineNumbers } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { python } from '@codemirror/lang-python'
import { javascript } from '@codemirror/lang-javascript'
import type { CodeFileState } from '../../types.ts'
import type { LatestCodePatchEffect } from '../beat-player.ts'
import css from './CodeStage.module.css'

/** Inputs of {@link CodeMirrorEditor}. */
export interface CodeMirrorEditorProps {
  readonly activeFile: CodeFileState
  readonly latestPatch: LatestCodePatchEffect | null
  readonly selectedLineNumber?: number | null | undefined
  readonly onSelectLine: (selection: { readonly line: number; readonly text: string }) => void
}

const setHighlightedLinesEffect = StateEffect.define<readonly number[]>()
const setSelectedLineEffect = StateEffect.define<number | null>()

function buildLineDecorations(
  doc: EditorState['doc'],
  lines: readonly number[],
  className: string,
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const unique = [...new Set(lines)].sort((a, b) => a - b)
  const lineDeco = Decoration.line({ class: className })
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
        next = buildLineDecorations(tr.state.doc, effect.value, css.highlightedLine ?? '')
      }
    }
    return next
  },
  provide: field => EditorView.decorations.from(field),
})

const selectedLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none
  },
  update(decorations, tr) {
    let next = decorations.map(tr.changes)
    for (const effect of tr.effects) {
      if (effect.is(setSelectedLineEffect)) {
        next = effect.value === null
          ? Decoration.none
          : buildLineDecorations(tr.state.doc, [effect.value], css.selectedLine ?? '')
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

/** Syntax highlight rules bound directly to ui-theme's `--shiki-token-*` variables. */
const shikiHighlightStyle = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.operatorKeyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.modifier,
    ],
    color: 'var(--shiki-token-keyword)',
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.docString, tags.character],
    color: 'var(--shiki-token-string)',
  },
  {
    tag: [tags.regexp, tags.escape],
    color: 'var(--shiki-token-string-expression)',
  },
  {
    tag: [tags.number, tags.bool, tags.null, tags.atom, tags.self, tags.constant(tags.variableName)],
    color: 'var(--shiki-token-constant)',
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment, tags.meta],
    color: 'var(--shiki-token-comment)',
    fontStyle: 'italic',
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.function(tags.variableName)),
      tags.className,
      tags.typeName,
      tags.tagName,
    ],
    color: 'var(--shiki-token-function)',
  },
  {
    tag: [tags.definition(tags.variableName), tags.attributeName],
    color: 'var(--shiki-token-parameter)',
  },
  {
    tag: [tags.variableName, tags.propertyName],
    color: 'var(--shiki-foreground)',
  },
  {
    tag: [
      tags.operator,
      tags.punctuation,
      tags.bracket,
      tags.paren,
      tags.squareBracket,
      tags.brace,
      tags.separator,
    ],
    color: 'var(--shiki-token-punctuation)',
  },
  {
    tag: [tags.link, tags.url],
    color: 'var(--shiki-token-link)',
  },
])

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    font: 'var(--dsw-font-markdown-code-block)',
    fontSize: 'var(--dsw-font-markdown-code-font-size)',
    lineHeight: 'var(--dsw-font-markdown-code-line-height)',
    color: 'var(--shiki-foreground, var(--dsw-alias-label-primary))',
    backgroundColor: 'var(--dsw-alias-markdown-code-block)',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--ds-font-family-code)',
    lineHeight: 'var(--dsw-font-markdown-code-line-height)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--dsw-alias-markdown-code-block)',
    borderRight: '0.5px solid var(--dsw-alias-border-l2)',
    color: 'var(--dsw-alias-label-tertiary)',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-gutterElement': {
    padding: '0 8px 0 12px',
  },
  '.cm-content': {
    padding: '10px 0',
  },
  '.cm-line': {
    padding: '0 14px 0 12px',
    cursor: 'pointer',
  },
})

/**
 * Render a mounted read-only CodeMirror 6 editor with incremental patch sync,
 * teacher line highlights, learner line selection, DSH shiki-token syntax coloring,
 * and cached lazy language grammar loading.
 * @param props - active file state, latest incremental patch, selected line, and callback.
 * @returns CodeMirror host container element.
 */
export default function CodeMirrorEditor({
  activeFile,
  latestPatch,
  selectedLineNumber = null,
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
        syntaxHighlighting(shikiHighlightStyle, { fallback: true }),
        languageCompartmentRef.current.of(initialLang),
        highlightedLinesField,
        selectedLineField,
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
    view.dispatch({
      effects: [
        setHighlightedLinesEffect.of(activeFile.highlightLines),
        setSelectedLineEffect.of(selectedLineNumber),
      ],
    })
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

  // Sync learner-clicked line highlight independently from teacher highlight lines.
  useEffect(() => {
    const view = viewRef.current
    if (view === null) return
    view.dispatch({ effects: setSelectedLineEffect.of(selectedLineNumber) })
  }, [selectedLineNumber])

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
