/**
 * Code Stage pane: IDE-style single-row file bar with FileTypeIcon tabs,
 * DSH shiki-themed lazy CodeMirror 6 editor, distinct teacher vs learner line
 * highlights, compact annotations, and an on-demand collapsible run-output drawer.
 * @module @deepseek-ai/dsh-course/client/stage/CodeStage
 */

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  FileTypeIcon,
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  IconCodeOutlineRegular,
  IconCopyOutlineRegular,
  IconQuestionOutlineRegular,
  IconTerminalOutlineRegular,
  Tag,
  Tooltip,
  useClipboardCopy,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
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
 * Render the Code Stage with an integrated file bar, lazy-loaded CodeMirror 6
 * incremental patch sync, annotations, and collapsible run-output drawer.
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
  const [outputExpanded, setOutputExpanded] = useState(true)
  const { copied, onCopy } = useClipboardCopy(activeFile?.content ?? '')

  useEffect(() => {
    const nextPath = activeFile?.filePath ?? null
    if (prevFilePathRef.current !== null && prevFilePathRef.current !== nextPath) {
      setSelectedLine(null)
    }
    prevFilePathRef.current = nextPath
  }, [activeFile?.filePath])

  useEffect(() => {
    if (activeFile?.runOutput !== null && activeFile?.runOutput !== undefined) {
      setOutputExpanded(true)
    }
  }, [activeFile?.filePath, activeFile?.revision, activeFile?.runOutput])

  return (
    <section className={css.root} aria-label={t('code.title')}>
      {activeFile === undefined ? (
        <>
          <header className={css.emptyHeader}>
            <IconCodeOutlineRegular size={14} className={css.headerIcon} />
            <h3 className={css.headerTitle}>{t('code.title')}</h3>
          </header>
          <div className={css.empty}>
            <IconCodeOutlineRegular size={20} className={css.emptyIcon} />
            <span>{t('code.empty')}</span>
          </div>
        </>
      ) : (
        <>
          <header className={css.fileBar}>
            <div className={css.fileTabs} role="tablist" aria-label={t('code.title')}>
              {filePaths.map((path) => {
                const isActive = path === activeFile.filePath
                const fileState = files[path]
                return (
                  <button
                    key={path}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={clsx(css.fileTab, isActive && css.fileTabActive)}
                    onClick={() => { onSelectFile(path) }}
                  >
                    <FileTypeIcon path={path} size={14} className={css.fileIcon} />
                    <span className={css.fileName}>{path}</span>
                    {isActive && fileState !== undefined && (
                      <Tag tone="quiet" className={css.revTag}>
                        {t('code.revision', { rev: String(fileState.revision) })}
                      </Tag>
                    )}
                  </button>
                )
              })}
            </div>

            <div className={css.toolbarRight}>
              {selectedLine !== null && (
                <button
                  type="button"
                  className={css.askLineButton}
                  onClick={() => { onAskLine(activeFile.filePath, selectedLine.line, selectedLine.text) }}
                >
                  <IconQuestionOutlineRegular size={14} />
                  <span>{t('code.askLine', { line: String(selectedLine.line) })}</span>
                </button>
              )}

              <Tooltip label={copied ? t('math.copied') : t('code.copyCode')} side="bottom" portal>
                <button
                  type="button"
                  className={clsx(css.iconBtn, copied && css.iconBtnCopied)}
                  aria-label={copied ? t('math.copied') : t('code.copyCode')}
                  onClick={onCopy}
                >
                  {copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
                </button>
              </Tooltip>
            </div>
          </header>

          <div className={css.editorWrap}>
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
                selectedLineNumber={selectedLine?.line ?? null}
                onSelectLine={setSelectedLine}
              />
            </Suspense>
          </div>

          {activeFile.lastAnnotations.length > 0 && (
            <div className={css.annotations}>
              {activeFile.lastAnnotations.map((note, idx) => (
                <div key={`${note.line}-${idx}`} className={css.annotationItem}>
                  <span className={css.annotationText}>
                    {t('code.lineAnnotation', { line: String(note.line), text: note.text })}
                  </span>
                </div>
              ))}
            </div>
          )}

          {activeFile.runOutput !== null && (
            <div className={css.outputDrawer}>
              <button
                type="button"
                className={css.outputHeader}
                aria-expanded={outputExpanded}
                aria-label={t('code.outputToggle')}
                onClick={() => { setOutputExpanded(prev => !prev) }}
              >
                <span className={css.outputTitleGroup}>
                  <IconTerminalOutlineRegular size={14} className={css.outputIcon} />
                  <span className={css.outputCommand}>
                    {activeFile.runOutput.command ?? t('code.outputTitle')}
                  </span>
                </span>
                <span className={css.outputHeaderRight}>
                  <Tag tone={activeFile.runOutput.exit_code === 0 ? 'success' : 'danger'}>
                    {activeFile.runOutput.exit_code === 0
                      ? t('code.exitOk')
                      : t('code.exitFail', { code: String(activeFile.runOutput.exit_code) })}
                  </Tag>
                  {outputExpanded
                    ? <IconChevronDownOutlineRegular size={14} className={css.outputChevron} />
                    : <IconChevronUpOutlineRegular size={14} className={css.outputChevron} />}
                </span>
              </button>

              {outputExpanded && (
                <div className={css.outputBody}>
                  {activeFile.runOutput.stdout.length > 0 && (
                    <pre className={css.outputPre}>{activeFile.runOutput.stdout}</pre>
                  )}
                  {activeFile.runOutput.stderr.length > 0 && (
                    <pre className={clsx(css.outputPre, css.outputStderr)}>
                      {activeFile.runOutput.stderr}
                    </pre>
                  )}
                  {activeFile.runOutput.stdout.length === 0 && activeFile.runOutput.stderr.length === 0 && (
                    <div className={css.outputEmpty}>{t('code.noOutput')}</div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
