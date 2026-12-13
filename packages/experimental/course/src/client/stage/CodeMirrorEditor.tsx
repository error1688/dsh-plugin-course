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
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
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
  readonly editable?: boolean | undefined
  readonly value?: string | undefined
  readonly onChange?: ((nextContent: string) => void) | undefined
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
  if (normalized === 'rs') return 'rust'
  if (normalized === 'sh' || normalized === 'zsh' || normalized === 'bash') return 'shell'
  return normalized
}

function syncLanguageExtensionFor(languageKey: string): Extension | null {
  const cached = languageCache.get(languageKey)
  if (cached !== undefined) return cached

  if (languageKey === 'python') {
    const ext = python()
    languageCache.set(languageKey, ext)
    return ext
  }
  if (languageKey === 'typescript') {
    const ext = javascript({ typescript: true })
    languageCache.set(languageKey, ext)
    return ext
  }
  if (languageKey === 'tsx') {
    const ext = javascript({ typescript: true, jsx: true })
    languageCache.set(languageKey, ext)
    return ext
  }
  if (languageKey === 'javascript' || languageKey === 'jsx') {
    const ext = javascript({ jsx: languageKey === 'jsx' })
    languageCache.set(languageKey, ext)
    return ext
  }
  return null
}

async function resolveAsyncLanguageExtension(
  languageKey: string,
  filePath: string,
): Promise<Extension> {
  const syncExt = syncLanguageExtensionFor(languageKey)
  if (syncExt !== null) return syncExt

  const desc = LanguageDescription.matchLanguageName(languages, languageKey, true)
    ?? LanguageDescription.matchFilename(languages, filePath)
  if (desc === null) {
    languageCache.set(languageKey, [])
    return []
  }
  try {
    const support = await desc.load()
    languageCache.set(languageKey, support)
    return support
  } catch {
    return []
  }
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
  editable = false,
  value,
  onChange,
  onSelectLine,
}: CodeMirrorEditorProps): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const languageCompartmentRef = useRef(new Compartment())
  const editableCompartmentRef = useRef(new Compartment())
  const mountedFileRef = useRef<{ path: string; revision: number } | null>(null)
  const appliedLanguageRef = useRef<string | null>(null)
  const applyingExternalRef = useRef(false)
  const onSelectLineRef = useRef(onSelectLine)
  onSelectLineRef.current = onSelectLine
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const effectiveContent = value ?? activeFile.content

  // Mount CodeMirror 6 once; dispose cleanly on unmount.
  useEffect(() => {
    const container = hostRef.current
    if (container === null || viewRef.current !== null) return

    const initialLangKey = normalizeLanguageKey(activeFile.language)
    const initialLang = syncLanguageExtensionFor(initialLangKey) ?? []
    const state = EditorState.create({
      doc: effectiveContent,
      extensions: [
        editableCompartmentRef.current.of([
          EditorState.readOnly.of(!editable),
          EditorView.editable.of(editable),
        ]),
        lineNumbers(),
        syntaxHighlighting(shikiHighlightStyle, { fallback: true }),
        languageCompartmentRef.current.of(initialLang),
        highlightedLinesField,
        selectedLineField,
        editorTheme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !applyingExternalRef.current) {
            onChangeRef.current?.(update.state.doc.toString())
          }
        }),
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
    appliedLanguageRef.current = syncLanguageExtensionFor(initialLangKey) !== null ? initialLangKey : null

    return () => {
      view.destroy()
      viewRef.current = null
      mountedFileRef.current = null
      appliedLanguageRef.current = null
    }
  }, [])

  // Dynamically toggle read-only vs editable mode without recreating CodeMirror.
  useEffect(() => {
    const view = viewRef.current
    if (view === null) return
    view.dispatch({
      effects: editableCompartmentRef.current.reconfigure([
        EditorState.readOnly.of(!editable),
        EditorView.editable.of(editable),
      ]),
    })
  }, [editable])

  // Synchronize document content incrementally (via ChangeSpecs when revision advances by +1)
  // and update line highlight decorations.
  useEffect(() => {
    const view = viewRef.current
    if (view === null) return

    const prev = mountedFileRef.current
    const canApplyIncremental =
      value === undefined &&
      prev !== null &&
      prev.path === activeFile.filePath &&
      latestPatch !== null &&
      latestPatch.filePath === activeFile.filePath &&
      latestPatch.revision === activeFile.revision &&
      prev.revision + 1 === activeFile.revision

    const highlightEffect = setHighlightedLinesEffect.of(activeFile.highlightLines)
    applyingExternalRef.current = true
    try {
      if (canApplyIncremental) {
        view.dispatch({
          changes: latestPatch.changes.map(c => ({ from: c.from, to: c.to, insert: c.insert })),
          effects: [highlightEffect],
        })
      } else if (view.state.doc.toString() !== effectiveContent) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: effectiveContent },
          effects: [highlightEffect],
        })
      } else {
        view.dispatch({ effects: [highlightEffect] })
      }
    } finally {
      applyingExternalRef.current = false
    }

    mountedFileRef.current = { path: activeFile.filePath, revision: activeFile.revision }
  }, [activeFile, latestPatch, effectiveContent, value])

  // Sync learner-clicked line highlight independently from teacher highlight lines.
  useEffect(() => {
    const view = viewRef.current
    if (view === null) return
    view.dispatch({ effects: setSelectedLineEffect.of(selectedLineNumber) })
  }, [selectedLineNumber])

  // Load any language grammar via `@codemirror/language-data` asynchronously when needed.
  const langKey = normalizeLanguageKey(activeFile.language)
  useEffect(() => {
    const view = viewRef.current
    if (view === null || appliedLanguageRef.current === langKey) return
    const syncExt = syncLanguageExtensionFor(langKey)
    if (syncExt !== null) {
      view.dispatch({ effects: languageCompartmentRef.current.reconfigure(syncExt) })
      appliedLanguageRef.current = langKey
      return
    }
    let cancelled = false
    void resolveAsyncLanguageExtension(langKey, activeFile.filePath).then((ext) => {
      if (cancelled || viewRef.current !== view) return
      view.dispatch({ effects: languageCompartmentRef.current.reconfigure(ext) })
      appliedLanguageRef.current = langKey
    })
    return () => { cancelled = true }
  }, [langKey, activeFile.filePath])

  return <div ref={hostRef} className={css.editorHost} data-testid="course-codemirror-host" />
}
