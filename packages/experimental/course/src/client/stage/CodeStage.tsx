/**
 * Code Stage pane: renders file tabs, click-to-ask line selection, annotations,
 * sandbox run output echoes, and lazy-loads the CodeMirror 6 editor chunk
 * ({@link CodeMirrorEditor}) only once a code buffer is active.
 * @module @deepseek-ai/dsh-course/client/stage/CodeStage
 */

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CodeFileState } from '../../types.ts'
import type { LatestCodePatchEffect } from '../beat-player.ts'
import type { NS } from '../locales.ts'
import css from './CodeStage.module.css'

const LazyCodeMirrorEditor = lazy(() => import('./CodeMirrorEditor.tsx'))

/** Inputs of {@link CodeStage}. */
export interface CodeStageProps extends PropsLocale<typeof NS> {
  readonly files: Readonly<Record<string, CodeFileState>>
  readonly activeFilePath: string | null
  readonly latestPatch: LatestCodePatchEffect | null
  readonly onSelectFile: (filePath: string) => void
  readonly onAskLine: (filePath: string, lineNumber: number, lineText: string) => void
}

/**
 * Render the Code Stage with lazy-loaded CodeMirror 6 incremental patch sync,
 * line highlights, click-to-ask line selection, and run output echo panel.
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
  const prevFilePathRef = useRef<string | null>(activeFile?.filePath ?? null)
  const [selectedLine, setSelectedLine] = useState<{ readonly line: number; readonly text: string } | null>(null)

  useEffect(() => {
    const nextPath = activeFile?.filePath ?? null
    if (prevFilePathRef.current !== null && prevFilePathRef.current !== nextPath) {
      setSelectedLine(null)
    }
    prevFilePathRef.current = nextPath
  }, [activeFile?.filePath])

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
              {filePaths.map(path => (
                <button
                  key={path}
                  type="button"
                  role="tab"
                  aria-selected={path === activeFile.filePath}
                  className={path === activeFile.filePath ? `${css.fileTab} ${css.fileTabActive}` : css.fileTab}
                  onClick={() => { onSelectFile(path) }}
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
                  onClick={() => { onAskLine(activeFile.filePath, selectedLine.line, selectedLine.text) }}
                >
                  {t('code.askLine', { line: String(selectedLine.line) })}
                </button>
              ) : (
                <span className={css.hint}>{t('code.clickLineHint')}</span>
              )}
            </div>
          </div>

          <Suspense
            fallback={(
              <pre className={`${css.editorHost} ${css.fallbackPre}`} data-testid="course-codemirror-host">
                {activeFile.content}
              </pre>
            )}
          >
            <LazyCodeMirrorEditor
              activeFile={activeFile}
              latestPatch={latestPatch}
              onSelectLine={setSelectedLine}
            />
          </Suspense>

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
