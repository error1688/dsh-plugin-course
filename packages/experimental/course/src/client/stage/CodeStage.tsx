/**
 * Code Stage pane built on CodeMirror 6: applies incremental `ChangeSpec` patches
 * to live code buffers, highlights target line ranges via `Decoration.line`,
 * supports click-a-line question callbacks, and displays sandbox run output echoes.
 * @module @deepseek-ai/dsh-course/client/stage/CodeStage
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, EditorView, lineNumbers } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { python } from '@codemirror/lang-python'
import { javascript } from '@codemirror/lang-javascript'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CodeFileState } from '../../types.ts'
import type { LatestCodePatchEffect } from '../beat-player.ts'
import type { NS } from '../locales.ts'
import css from './CodeStage.module.css'

/** Inputs of {@link CodeStage}. */
export interface CodeStageProps extends PropsLocale<typeof NS> {
  readonly files: Readonly<Record<string, CodeFileState>>
  readonly activeFilePath: string | null
  readonly latestPatch: LatestCodePatchEffect | null
  readonly onSelectFile: (filePath: string) => void
  readonly onAskLine: (filePath: string, lineNumber: number, lineText: string) => void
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

function languageExtensionFor(language: string): Extension {
  const normalized = language.trim().toLowerCase()
  if (normalized === 'python' || normalized === 'py') return python()
  if (normalized === 'typescript' || normalized === 'ts') return javascript({ typescript: true })
  if (normalized === 'tsx') return javascript({ typescript: true, jsx: true })
  if (normalized === 'javascript' || normalized === 'js' || normalized === 'jsx') {
    return javascript({ jsx: normalized === 'jsx' })
  }
  return []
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
 * Render the CodeMirror 6 Code Stage with incremental patch sync, line highlights,
 * click-to-ask line selection, and run output echo panel.
 * @param props - file buffers, active file, latest incremental patch, and callbacks.
 * @returns Code Stage panel element.
 */
export function CodeStage({
  files,
  activeFilePath,
  latestPatch,
  onSelectFile,
  onAskLine,
  t,
}: CodeStageProps): ReactNode {
  const filePaths = useMemo(() => Object.keys(files), [files])
  const activeFile = activeFilePath !== null ? files[activeFilePath] : undefined

  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const languageCompartmentRef = useRef(new Compartment())
  const mountedFileRef = useRef<{ path: string; revision: number } | null>(null)
  const [selectedLine, setSelectedLine] = useState<{ readonly line: number; readonly text: string } | null>(null)

  const activeFileRef = useRef<CodeFileState | undefined>(activeFile)
  activeFileRef.current = activeFile

  // Mount CodeMirror 6 once when the container becomes available; dispose cleanly on unmount.
  useEffect(() => {
    const container = hostRef.current
    if (container === null || activeFile === undefined) return
    if (viewRef.current !== null) return

    const initialFile = activeFile
    const state = EditorState.create({
      doc: initialFile.content,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        lineNumbers(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        languageCompartmentRef.current.of(languageExtensionFor(initialFile.language)),
        highlightedLinesField,
        editorTheme,
        EditorView.domEventHandlers({
          click(event, view) {
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
            if (pos === null) return false
            const lineObj = view.state.doc.lineAt(pos)
            setSelectedLine({ line: lineObj.number, text: lineObj.text })
            return false
          },
        }),
      ],
    })

    const view = new EditorView({ state, parent: container })
    view.dispatch({ effects: setHighlightedLinesEffect.of(initialFile.highlightLines) })
    viewRef.current = view
    mountedFileRef.current = { path: initialFile.filePath, revision: initialFile.revision }

    return () => {
      view.destroy()
      viewRef.current = null
      mountedFileRef.current = null
    }
    // Only recreate editor when transitioning between empty <-> non-empty state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile !== undefined])

  // Synchronize document content incrementally (via ChangeSpecs when revision advances by +1)
  // and update line highlight decorations + language grammar.
  useEffect(() => {
    const view = viewRef.current
    if (view === null || activeFile === undefined) return

    const prev = mountedFileRef.current
    const canApplyIncremental =
      prev !== null &&
      prev.path === activeFile.filePath &&
      latestPatch !== null &&
      latestPatch.filePath === activeFile.filePath &&
      latestPatch.revision === activeFile.revision &&
      prev.revision + 1 === activeFile.revision

    const langEffect = languageCompartmentRef.current.reconfigure(languageExtensionFor(activeFile.language))
    const highlightEffect = setHighlightedLinesEffect.of(activeFile.highlightLines)

    if (canApplyIncremental && latestPatch !== null) {
      view.dispatch({
        changes: latestPatch.changes.map(c => ({ from: c.from, to: c.to, insert: c.insert })),
        effects: [langEffect, highlightEffect],
      })
    } else if (view.state.doc.toString() !== activeFile.content) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: activeFile.content },
        effects: [langEffect, highlightEffect],
      })
    } else {
      view.dispatch({ effects: [langEffect, highlightEffect] })
    }

    mountedFileRef.current = { path: activeFile.filePath, revision: activeFile.revision }
    if (prev !== null && prev.path !== activeFile.filePath) {
      setSelectedLine(null)
    }
  }, [activeFile, latestPatch])

  return (
    <section className={css.root} aria-label={t('code.title')}>
      <header className={css.header}>
        <h3 className={css.title}>{t('code.title')}</h3>
        {activeFile !== undefined && (
          <span className={css.revBadge}>
            {t('code.revision', { rev: String(activeFile.revision) })}
          </span>
        )}
      </header>

      {activeFile === undefined ? (
        <div className={css.empty}>{t('code.empty')}</div>
      ) : (
        <>
          <div className={css.fileBar}>
            <div className={css.fileTabs} role="tablist">
              {filePaths.map((path) => (
                <button
                  key={path}
                  type="button"
                  role="tab"
                  aria-selected={path === activeFile.filePath}
                  className={path === activeFile.filePath ? `${css.fileTab} ${css.fileTabActive}` : css.fileTab}
                  onClick={() => onSelectFile(path)}
                >
                  {path}
                </button>
              ))}
            </div>
            <div className={css.toolbarRight}>
              {selectedLine !== null ? (
                <button
                  type="button"
                  className={css.askButton}
                  onClick={() => onAskLine(activeFile.filePath, selectedLine.line, selectedLine.text)}
                >
                  {t('code.askLine', { line: String(selectedLine.line) })}
                </button>
              ) : (
                <span className={css.hint}>{t('code.clickLineHint')}</span>
              )}
            </div>
          </div>

          <div ref={hostRef} className={css.editorHost} data-testid="course-codemirror-host" />

          {activeFile.lastAnnotations.length > 0 && (
            <div className={css.annotations}>
              {activeFile.lastAnnotations.map((note, idx) => (
                <div key={`${note.line}-${idx}`} className={css.annotationItem}>
                  {t('code.lineAnnotation', { line: String(note.line), text: note.text })}
                </div>
              ))}
            </div>
          )}

          <div className={css.outputPanel}>
            <div className={css.outputHeader}>
              <span>
                {t('code.outputTitle')}
                {activeFile.runOutput?.command ? ` · ${activeFile.runOutput.command}` : ''}
              </span>
              {activeFile.runOutput !== null && (
                <span className={activeFile.runOutput.exit_code === 0 ? css.exitOk : css.exitFail}>
                  {activeFile.runOutput.exit_code === 0
                    ? t('code.exitOk')
                    : t('code.exitFail', { code: String(activeFile.runOutput.exit_code) })}
                </span>
              )}
            </div>
            {activeFile.runOutput === null ? (
              <div className={css.hint}>{t('code.noOutput')}</div>
            ) : (
              <>
                {activeFile.runOutput.stdout.length > 0 && (
                  <pre className={css.outputPre}>{activeFile.runOutput.stdout}</pre>
                )}
                {activeFile.runOutput.stderr.length > 0 && (
                  <pre className={`${css.outputPre} ${css.outputStderr}`}>{activeFile.runOutput.stderr}</pre>
                )}
              </>
            )}
          </div>
        </>
      )}
    </section>
  )
}
