/**
 * Code Stage pane: IDE-style single-row file bar with FileTypeIcon tabs,
 * DSH shiki-themed lazy CodeMirror 6 editor, distinct teacher vs learner line
 * highlights, compact annotations, and an on-demand collapsible run-output drawer.
 * @module @deepseek-ai/dsh-course/client/stage/CodeStage
 */

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button,
  DiffBlock,
  type DiffBlockLabels,
  FileTypeIcon,
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  IconCodeOutlineRegular,
  IconCopyOutlineRegular,
  IconFilesDiffOutlineRegular,
  IconFolderOpenOutlineRegular,
  IconPlayOutlineRegular,
  IconQuestionOutlineRegular,
  IconRefreshOutlineRegular,
  IconSendOutlineRegular,
  IconTerminalOutlineRegular,
  Tag,
  Tooltip,
  useClipboardCopy,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CodeFileState, CodeRunOutput, LabMode } from '../../types.ts'
import type { LatestCodePatchEffect } from '../beat-player.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import { canRunInBrowserWorker, runJavaScriptInWorker } from './lab-worker-runner.ts'
import css from './CodeStage.module.css'

const LazyCodeMirrorEditor = lazy(() => import('./CodeMirrorEditor.tsx'))

/** Inputs of {@link CodeStage}. */
export interface CodeStageProps extends PropsLocale<typeof NS> {
  readonly files: Readonly<Record<string, CodeFileState>>
  readonly activeFilePath: string | null
  readonly latestPatch: LatestCodePatchEffect | null
  readonly onSelectFile: (filePath: string) => void
  readonly onAskLine: (filePath: string, lineNumber: number, lineText: string) => void
  /** Optional default interactive mode (`'observe' | 'editable' | 'fill-blank' | 'diff'`). */
  readonly defaultMode?: LabMode | undefined
  /** Whether to show the one-click Run button when not overridden per file. */
  readonly runnable?: boolean | undefined
  /** Optional Host sandbox code runner (`course.runLabCode`). Falls back to browser JS Worker when absent. */
  readonly onRunCode?: ((request: {
    readonly filePath: string
    readonly language: string
    readonly content: string
  }) => Promise<CodeRunOutput>) | undefined
  /** Optional callback submitting learner-edited buffer and run output to the tutor. */
  readonly onSubmitCode?: ((request: {
    readonly filePath: string
    readonly language: string
    readonly content: string
    readonly runOutput?: CodeRunOutput | undefined
  }) => void | Promise<void>) | undefined
  /** Optional callback opening a workspace-bound local file in the right-Sidebar document preview. */
  readonly onOpenLocalFile?: ((localPath: string) => void) | undefined
  /** Optional callback opening a right-Sidebar terminal alongside the lab. */
  readonly onOpenTerminal?: (() => void) | undefined
}

function modeLocaleKey(mode: LabMode): CourseLocaleKey {
  switch (mode) {
    case 'editable': return 'code.modeEditable'
    case 'fill-blank': return 'code.modeFillBlank'
    case 'diff': return 'code.modeDiff'
    case 'observe': return 'code.modeObserve'
  }
}

function FileTabButton({
  path,
  isActive,
  revision,
  onSelectFile,
  t,
}: {
  readonly path: string
  readonly isActive: boolean
  readonly revision: number | undefined
  readonly onSelectFile: (path: string) => void
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelectFile(path)
  }, [path, onSelectFile])
  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      className={clsx(css.fileTab, isActive && css.fileTabActive)}
      onClick={handleClick}
    >
      <FileTypeIcon path={path} size={14} className={css.fileIcon} />
      <span className={css.fileName}>{path}</span>
      {isActive && revision !== undefined && (
        <Tag tone="quiet" className={css.revTag}>
          {t('code.revision', { rev: String(revision) })}
        </Tag>
      )}
    </button>
  )
}

/**
 * Render the Code Stage / Editable Lab with multi-language CodeMirror 6,
 * `observe | editable | fill-blank | diff` modes (`DiffBlock`), one-click Run
 * (Host sandbox or browser JS Worker), and Submit-to-tutor workflow.
 * @param props - file buffers, active file, latest incremental patch, lab callbacks, and translator.
 * @returns Code Stage / Lab panel element.
 */
export function CodeStage({
  files,
  activeFilePath,
  latestPatch,
  onSelectFile,
  onAskLine,
  defaultMode = 'observe',
  runnable = false,
  onRunCode,
  onSubmitCode,
  onOpenLocalFile,
  onOpenTerminal,
  t,
}: CodeStageProps): ReactNode {
  const filePaths = useMemo(() => Object.keys(files), [files])
  const activeFile = activeFilePath !== null ? files[activeFilePath] : undefined
  const prevFilePathRef = useRef<string | null>(activeFile?.filePath ?? null)
  const [selectedLine, setSelectedLine] = useState<{ readonly line: number; readonly text: string } | null>(null)
  const [outputExpanded, setOutputExpanded] = useState(true)
  const [diffViewOverride, setDiffViewOverride] = useState<boolean | null>(null)
  const [draftsByFile, setDraftsByFile] = useState<
    Readonly<Record<string, { readonly revision: number; readonly content: string }>>
  >({})
  const [localRunOutputs, setLocalRunOutputs] = useState<Readonly<Record<string, CodeRunOutput>>>({})
  const [running, setRunning] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const effectiveMode: LabMode = activeFile?.mode ?? defaultMode
  const isEditable = effectiveMode === 'editable' || effectiveMode === 'fill-blank'
  const canShowDiff = activeFile?.previousContent !== undefined
  const showDiffView = canShowDiff && (diffViewOverride ?? effectiveMode === 'diff')

  const activeDraft = activeFile === undefined ? undefined : draftsByFile[activeFile.filePath]
  const currentContent = activeFile === undefined
    ? ''
    : (activeDraft !== undefined && activeDraft.revision === activeFile.revision
      ? activeDraft.content
      : activeFile.content)
  const isDirty = activeFile !== undefined && currentContent !== (activeFile.starterContent ?? activeFile.content)
  const effectiveRunOutput = activeFile === undefined
    ? null
    : (localRunOutputs[activeFile.filePath] ?? activeFile.runOutput)
  const canRun = activeFile !== undefined
    && (activeFile.runnable ?? runnable)
    && (onRunCode !== undefined || canRunInBrowserWorker(activeFile.language))
  const normalizedLang = activeFile?.language.trim().toLowerCase() ?? ''
  const isTypeScriptLab = normalizedLang === 'ts' || normalizedLang === 'typescript' || normalizedLang === 'tsx'
  const showLabBar = activeFile !== undefined && (
    isEditable
    || effectiveMode === 'diff'
    || canRun
    || activeFile.localPath !== undefined
    || isTypeScriptLab
  )

  const { copied, onCopy } = useClipboardCopy(currentContent)

  const diffLabels = useMemo<DiffBlockLabels>(() => ({
    codeLabel: t('code.title'),
    wrapLabel: t('code.wrapLines'),
    unwrapLabel: t('code.unwrapLines'),
    copy: t('code.copyCode'),
    copied: t('math.copied'),
    collapseAria: t('code.diffCollapse'),
    expandAria: hidden => t('code.diffExpand', { count: String(hidden) }),
    collapse: t('code.diffCollapse'),
    expand: hidden => t('code.diffExpand', { count: String(hidden) }),
  }), [t])

  useEffect(() => {
    const nextPath = activeFile?.filePath ?? null
    if (prevFilePathRef.current !== null && prevFilePathRef.current !== nextPath) {
      setSelectedLine(null)
      setDiffViewOverride(null)
    }
    prevFilePathRef.current = nextPath
  }, [activeFile?.filePath])

  useEffect(() => {
    if (effectiveRunOutput !== null) {
      setOutputExpanded(true)
    }
  }, [activeFile?.filePath, activeFile?.revision, effectiveRunOutput])

  const handleDraftChange = useCallback((nextContent: string) => {
    /* v8 ignore next -- editor only mounts when activeFile !== undefined */
    if (activeFile === undefined) return
    setDraftsByFile(prev => ({
      ...prev,
      [activeFile.filePath]: { revision: activeFile.revision, content: nextContent },
    }))
  }, [activeFile])

  const handleResetDraft = useCallback(() => {
    /* v8 ignore next -- reset button only mounts when activeFile !== undefined */
    if (activeFile === undefined) return
    const baseline = activeFile.starterContent ?? activeFile.content
    setDraftsByFile(prev => ({
      ...prev,
      [activeFile.filePath]: { revision: activeFile.revision, content: baseline },
    }))
  }, [activeFile])

  const handleRunCode = useCallback(async () => {
    /* v8 ignore next -- run button only mounts when activeFile !== undefined and is disabled while running */
    if (activeFile === undefined || running) return
    setRunning(true)
    try {
      const output = onRunCode !== undefined
        ? await onRunCode({
          filePath: activeFile.filePath,
          language: activeFile.language,
          content: currentContent,
        })
        : await runJavaScriptInWorker(currentContent)
      setLocalRunOutputs(prev => ({ ...prev, [activeFile.filePath]: output }))
      setOutputExpanded(true)
    } finally {
      setRunning(false)
    }
  }, [activeFile, running, onRunCode, currentContent])

  const handleRunClick = useCallback(() => {
    void handleRunCode()
  }, [handleRunCode])

  const handleSubmitWork = useCallback(async () => {
    /* v8 ignore next -- submit button only mounts when activeFile/onSubmitCode are defined and is disabled while submitting */
    if (activeFile === undefined || onSubmitCode === undefined || submitting) return
    setSubmitting(true)
    try {
      await onSubmitCode({
        filePath: activeFile.filePath,
        language: activeFile.language,
        content: currentContent,
        ...(effectiveRunOutput === null ? {} : { runOutput: effectiveRunOutput }),
      })
    } finally {
      setSubmitting(false)
    }
  }, [activeFile, onSubmitCode, submitting, currentContent, effectiveRunOutput])

  const handleSubmitClick = useCallback(() => {
    void handleSubmitWork()
  }, [handleSubmitWork])

  const handleToggleDiff = useCallback(() => {
    setDiffViewOverride(prev => !(prev ?? effectiveMode === 'diff'))
  }, [effectiveMode])

  const handleOpenLocalFile = useCallback(() => {
    /* v8 ignore next -- open-local button only mounts when localPath and onOpenLocalFile are defined */
    if (activeFile?.localPath === undefined || onOpenLocalFile === undefined) return
    onOpenLocalFile(activeFile.localPath)
  }, [activeFile?.localPath, onOpenLocalFile])

  const diffHunks = useMemo(() => {
    if (activeFile === undefined || activeFile.previousContent === undefined) return []
    return [{
      path: activeFile.filePath,
      oldText: activeFile.previousContent,
      newText: currentContent,
    }]
  }, [activeFile, currentContent])

  return (
    <section
      className={css.root}
      aria-label={t('code.title')}
      data-lab-mode={effectiveMode}
    >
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
              {filePaths.map(path => (
                <FileTabButton
                  key={path}
                  path={path}
                  isActive={path === activeFile.filePath}
                  revision={files[path]?.revision}
                  onSelectFile={onSelectFile}
                  t={t}
                />
              ))}
            </div>

            <div className={css.toolbarRight}>
              {selectedLine !== null && !showDiffView && (
                <button
                  type="button"
                  className={css.askLineButton}
                  onClick={() => { onAskLine(activeFile.filePath, selectedLine.line, selectedLine.text) }}
                >
                  <IconQuestionOutlineRegular size={14} />
                  <span>{t('code.askLine', { line: String(selectedLine.line) })}</span>
                </button>
              )}

              {canShowDiff && (
                <Tooltip label={t('code.toggleDiff')} side="bottom" portal>
                  <button
                    type="button"
                    className={clsx(css.iconBtn, showDiffView && css.iconBtnActive)}
                    aria-label={t('code.toggleDiff')}
                    aria-pressed={showDiffView}
                    data-testid="course-code-diff-toggle"
                    onClick={handleToggleDiff}
                  >
                    <IconFilesDiffOutlineRegular size={14} />
                  </button>
                </Tooltip>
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

          {showLabBar && (
            <div className={css.labBar} data-testid="course-lab-bar">
              <div className={css.labBarMeta}>
                <Tag tone={isEditable ? 'info' : 'neutral'}>{t(modeLocaleKey(effectiveMode))}</Tag>
                {isTypeScriptLab && (
                  <span className={css.tsNote} data-testid="course-lab-ts-note">
                    {t('code.tsNoTypeCheck')}
                  </span>
                )}
                {activeFile.localPath !== undefined && (
                  <span className={css.localPathText} title={activeFile.localPath}>
                    {activeFile.localPath}
                  </span>
                )}
                {activeFile.localPath !== undefined && onOpenLocalFile !== undefined && (
                  <Tooltip label={t('code.openLocalFile')} side="bottom" portal>
                    <button
                      type="button"
                      className={css.iconBtn}
                      aria-label={t('code.openLocalFile')}
                      data-testid="course-lab-open-local"
                      onClick={handleOpenLocalFile}
                    >
                      <IconFolderOpenOutlineRegular size={14} />
                    </button>
                  </Tooltip>
                )}
                {onOpenTerminal !== undefined && (
                  <Tooltip label={t('code.openTerminal')} side="bottom" portal>
                    <button
                      type="button"
                      className={css.iconBtn}
                      aria-label={t('code.openTerminal')}
                      data-testid="course-lab-open-terminal"
                      onClick={onOpenTerminal}
                    >
                      <IconTerminalOutlineRegular size={14} />
                    </button>
                  </Tooltip>
                )}
              </div>

              <div className={css.labBarActions}>
                {isEditable && isDirty && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<IconRefreshOutlineRegular size={13} />}
                    data-testid="course-lab-reset"
                    onClick={handleResetDraft}
                  >
                    {t('code.resetStarter')}
                  </Button>
                )}
                {canRun && (
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<IconPlayOutlineRegular size={13} />}
                    disabled={running}
                    data-testid="course-lab-run"
                    onClick={handleRunClick}
                  >
                    {running ? t('code.running') : t('code.runCode')}
                  </Button>
                )}
                {isEditable && onSubmitCode !== undefined && (
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<IconSendOutlineRegular size={13} />}
                    disabled={submitting}
                    data-testid="course-lab-submit"
                    onClick={handleSubmitClick}
                  >
                    {submitting ? t('code.submitting') : t('code.submitCode')}
                  </Button>
                )}
              </div>
            </div>
          )}

          {showDiffView ? (
            <div className={css.diffWrap} data-testid="course-code-diff-view">
              <DiffBlock diffs={diffHunks} labels={diffLabels} />
            </div>
          ) : (
            <div className={css.editorWrap}>
              <Suspense
                fallback={(
                  <pre className={`${css.editorHost} ${css.fallbackPre}`} data-testid="course-codemirror-host">
                    {currentContent}
                  </pre>
                )}
              >
                <LazyCodeMirrorEditor
                  activeFile={activeFile}
                  latestPatch={latestPatch}
                  selectedLineNumber={selectedLine?.line ?? null}
                  editable={isEditable}
                  value={isEditable ? currentContent : undefined}
                  onChange={isEditable ? handleDraftChange : undefined}
                  onSelectLine={setSelectedLine}
                />
              </Suspense>
            </div>
          )}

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

          {effectiveRunOutput !== null && (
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
                    {effectiveRunOutput.command ?? t('code.outputTitle')}
                  </span>
                </span>
                <span className={css.outputHeaderRight}>
                  <Tag tone={effectiveRunOutput.exit_code === 0 ? 'success' : 'danger'}>
                    {effectiveRunOutput.exit_code === 0
                      ? t('code.exitOk')
                      : t('code.exitFail', { code: String(effectiveRunOutput.exit_code) })}
                  </Tag>
                  {outputExpanded
                    ? <IconChevronDownOutlineRegular size={14} className={css.outputChevron} />
                    : <IconChevronUpOutlineRegular size={14} className={css.outputChevron} />}
                </span>
              </button>

              {outputExpanded && (
                <div className={css.outputBody}>
                  {effectiveRunOutput.stdout.length > 0 && (
                    <pre className={css.outputPre}>{effectiveRunOutput.stdout}</pre>
                  )}
                  {effectiveRunOutput.stderr.length > 0 && (
                    <pre className={clsx(css.outputPre, css.outputStderr)}>
                      {effectiveRunOutput.stderr}
                    </pre>
                  )}
                  {effectiveRunOutput.stdout.length === 0 && effectiveRunOutput.stderr.length === 0 && (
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
