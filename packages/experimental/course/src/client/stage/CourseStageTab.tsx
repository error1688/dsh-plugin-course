/**
 * Right-Sidebar tab container (`CourseStageTab`) connecting Host Session
 * Projections, DSH theme/tab hooks, and remote course RPC actions to
 * {@link CourseStageView}.
 * @module @deepseek-ai/dsh-course/client/stage/CourseStageTab
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {
  InjectFace,
  PropsLocale,
  PropsRenderSlots,
  PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { CourseError } from '../../errors.ts'
import { buildCourseExportArtifact, type CourseStudyCard } from '../../export.ts'
import type {
  CodeRunOutput,
  CourseCoStudyShareInfo,
  CourseCoStudyStatus,
  CourseExportFormat,
  CourseExportValue,
  CourseHistoricalSnapshot,
  CourseLibraryEntry,
  CourseNudgeStalledValue,
  CourseOutlineChapter,
  CourseSteeringSignal,
  PedagogyMode,
  QaAnchor,
  SimParamValue,
} from '../../types.ts'
import type { WidgetActionEvent } from '../../widget-protocol.ts'
import { createHostStreamTtsBackend } from '../audio/tts-backends.ts'
import type { NS } from '../locales.ts'
import {
  COURSE_QA_CONVERSATION_SLOT,
  type CourseStageTabInjected,
  type LiveQaHost,
} from '../qa-live-session.ts'
import type { CourseCoStudyShareOptions, CourseStartPreferences } from './CoursePanels.tsx'
import { CourseStageView } from './CourseStage.tsx'
import type { CourseVoiceTranscriber } from './CourseVoiceButton.tsx'
import { isCourseStageTabParams, toRemoteQaAnchor } from './stage-helpers.ts'

/** Composed right-Sidebar tab props for {@link CourseStageTab}. */
export type CourseStageTabProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsRenderSlots<'course.qa.conversation'>
  & Partial<InjectFace<CourseStageTabInjected>>
  & PropsLocale<typeof NS>

function useOptionalSnapshot<T>(source: ObservableSnapshot<T> | undefined): T | undefined {
  const [value, setValue] = useState<T | undefined>(() => source?.getSnapshot())
  useEffect(() => {
    if (source === undefined) {
      setValue(undefined)
      return
    }
    setValue(source.getSnapshot())
    return source.subscribe(() => {
      setValue(source.getSnapshot())
    })
  }, [source])
  return value
}

/**
 * Right-Sidebar tab body registered under `sidebar.right.pane.tab` with key
 * `@deepseek-ai/dsh-course`. Subscribes to the Session's `'course'` projection
 * via `useProjection('course')`, Session running state via `useSession` / `useSessions`,
 * and the active DSH theme via `useTheme(s => s.active)`, wiring live `course`
 * Remote actions and the embedded native Q&A child-session host.
 * @param props - composed slot runtime, Session projection hook, theme hook, remote actions, and locale props.
 * @returns three-in-one course stage tab body.
 */
export function CourseStageTab({
  useProjection,
  useSession,
  useSessions,
  useTheme,
  useTabInfo,
  SessionProvider,
  renderSlot,
  sessionId,
  courseActions,
  retainQaSession,
  brain,
  audioOutput,
  ttsStatus,
  sttStatus,
  audioPreferences,
  accountSignInAvailable,
  openAccountSignIn,
  toggleFullscreen,
  toggleFloat,
  onStageVisibilityChange,
  openDocumentResource,
  openWebInBrowser,
  openTerminal,
  t,
}: CourseStageTabProps): ReactNode {
  const projection = useProjection('course')
  const sessionRunningFromBinding = typeof useSession === 'function' ? useSession(s => s.running) : undefined
  const hasSessionId = (sessionId as string | undefined) !== undefined
  const sessionRunningFromList = typeof useSessions === 'function' && hasSessionId
    ? useSessions(list => list.byId[sessionId]?.running)
    : undefined
  const sessionRunning = sessionRunningFromBinding ?? sessionRunningFromList
  const activeTheme = typeof useTheme === 'function' ? useTheme(s => s.active) : undefined
  const tabInfo = typeof useTabInfo === 'function' ? useTabInfo() : undefined
  const [remoteError, setRemoteError] = useState<string | null>(null)
  const brainSnapshot = useOptionalSnapshot(brain)
  const hostTtsStatus = useOptionalSnapshot(ttsStatus)
  const hostSttStatus = useOptionalSnapshot(sttStatus)
  const canOpenSignIn = useOptionalSnapshot(accountSignInAvailable) ?? false
  const [coStudyStatus, setCoStudyStatus] = useState<CourseCoStudyStatus | undefined>(undefined)
  const raiseHandAbortRef = useRef<AbortController | null>(null)

  const extraFlashcards = useMemo<readonly CourseStudyCard[]>(() => {
    if (brainSnapshot === undefined || (sessionId as string | undefined) === undefined) return []
    return brainSnapshot.cards
      .filter(card => card.sourceSessionId === sessionId)
      .map(card => ({
        id: card.cardId,
        front: card.front,
        back: card.back,
        ...(card.reading === undefined ? {} : { reading: card.reading }),
        tags: card.tags,
      }))
  }, [brainSnapshot, sessionId])

  const sessionLibraryEntries = useMemo<readonly CourseLibraryEntry[]>(() => {
    if (brainSnapshot === undefined || (sessionId as string | undefined) === undefined) return []
    return brainSnapshot.courses.filter(entry => entry.sessionId === sessionId)
  }, [brainSnapshot, sessionId])

  useEffect(() => {
    const fetchCoStudy = courseActions?.getCoStudyStatus
    if (fetchCoStudy === undefined) {
      setCoStudyStatus(undefined)
      return
    }
    let cancelled = false
    void fetchCoStudy().then((res) => {
      if (!cancelled && res.ok) setCoStudyStatus(res.value)
    }, (_coStudyUnavailable: unknown) => {
      // Optional LiveShare transport is absent or disconnected; keep co-study badge hidden.
    })
    return () => { cancelled = true }
  }, [courseActions?.getCoStudyStatus])

  useEffect(() => {
    if (onStageVisibilityChange === undefined) return
    onStageVisibilityChange(tabInfo?.tab.visible ?? false)
    return () => {
      onStageVisibilityChange(false)
    }
  }, [onStageVisibilityChange, tabInfo?.tab.visible])

  useEffect(() => () => {
    raiseHandAbortRef.current?.abort()
    raiseHandAbortRef.current = null
  }, [])

  const runRemoteAction = useCallback(
    async <T,>(
      action: () => Promise<
        | { readonly ok: true; readonly value: T }
        | { readonly ok: false; readonly error: { readonly message: string } }
      >,
    ): Promise<
      | { readonly ok: true; readonly value: T }
      | { readonly ok: false; readonly error: { readonly message: string } }
      | null
    > => {
      setRemoteError(null)
      try {
        const result = await action()
        if (!result.ok) setRemoteError(result.error.message)
        return result
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
        return null
      }
    },
    [],
  )

  const handleStartCourse = useMemo(() => {
    if (courseActions === undefined) return undefined
    return async (topic: string, preferences?: CourseStartPreferences) => {
      await runRemoteAction(() => courseActions.startCourse({
        topic,
        ...(preferences?.targetLevel === undefined ? {} : { targetLevel: preferences.targetLevel }),
        ...(preferences?.outlineGoal === undefined ? {} : { outlineGoal: preferences.outlineGoal }),
        ...(preferences?.startMode === undefined ? {} : { startMode: preferences.startMode }),
        ...(preferences?.pedagogyMode === undefined ? {} : { pedagogyMode: preferences.pedagogyMode }),
      }))
    }
  }, [courseActions, runRemoteAction])

  const handleUpdateOutlineChapters = useMemo(() => {
    const fn = courseActions?.updateOutlineChapters
    if (fn === undefined) return undefined
    return async (chapters: readonly CourseOutlineChapter[], confirm: boolean) => {
      await runRemoteAction(() => fn(chapters, confirm))
    }
  }, [courseActions?.updateOutlineChapters, runRemoteAction])

  const handleRunLabCode = useMemo(() => {
    const fn = courseActions?.runLabCode
    if (fn === undefined) return undefined
    return async (request: {
      readonly moduleId?: string | undefined
      readonly filePath: string
      readonly language: string
      readonly content: string
    }): Promise<CodeRunOutput> => {
      const result = await fn({
        filePath: request.filePath,
        language: request.language,
        content: request.content,
        ...(request.moduleId === undefined ? {} : { moduleId: request.moduleId }),
      })
      if (!result.ok) {
        setRemoteError(result.error.message)
        return { stdout: '', stderr: result.error.message, exit_code: 1 }
      }
      if (result.value.runner === 'unavailable') {
        const stderr = result.value.runOutput.stderr.length > 0
          ? result.value.runOutput.stderr
          : t('code.runnerUnavailable')
        return { ...result.value.runOutput, stderr, exit_code: result.value.runOutput.exit_code || 1 }
      }
      return result.value.runOutput
    }
  }, [courseActions?.runLabCode, t])

  const handleSubmitLabWork = useMemo(() => {
    const fn = courseActions?.submitLabWork
    if (fn === undefined) return undefined
    return async (request: {
      readonly moduleId?: string | undefined
      readonly filePath: string
      readonly language: string
      readonly content: string
      readonly runOutput?: CodeRunOutput | undefined
    }) => {
      await runRemoteAction(() => fn({
        filePath: request.filePath,
        language: request.language,
        content: request.content,
        ...(request.moduleId === undefined ? {} : { moduleId: request.moduleId }),
        ...(request.runOutput === undefined ? {} : { runOutput: request.runOutput }),
      }))
    }
  }, [courseActions?.submitLabWork, runRemoteAction])

  const handleWidgetAction = useMemo(() => {
    const fn = courseActions?.submitWidgetAction
    if (fn === undefined) return undefined
    return async (event: WidgetActionEvent) => {
      await runRemoteAction(() => fn({
        moduleId: event.moduleId,
        widgetType: event.widgetType,
        actionType: event.actionType,
        summary: event.summary,
        ...(event.payload === undefined ? {} : { payload: event.payload }),
        ...(event.snapshotImage === undefined ? {} : { snapshotImage: event.snapshotImage }),
      }))
    }
  }, [courseActions?.submitWidgetAction, runRemoteAction])

  const handleAbortCourse = useMemo(() => {
    if (courseActions === undefined) return undefined
    return async () => {
      await runRemoteAction(() => courseActions.abortCourse(t('stage.abortConfirm')))
    }
  }, [courseActions, runRemoteAction, t])

  const handleRaiseHand = useMemo(() => {
    if (courseActions === undefined) return undefined
    return async (
      anchor: QaAnchor,
      detail?: {
        readonly beatId?: string | undefined
        readonly question?: string | undefined
        readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>
        readonly audioOffsetMs: number
      },
    ): Promise<boolean> => {
      setRemoteError(null)
      raiseHandAbortRef.current?.abort()
      const controller = new AbortController()
      raiseHandAbortRef.current = controller
      try {
        const result = await courseActions.raiseHand(
          {
            anchor: toRemoteQaAnchor(anchor),
            ...(detail?.beatId === undefined ? {} : { beatId: detail.beatId }),
            ...(detail?.question === undefined ? {} : { question: detail.question }),
            ...(detail?.simParamsSnapshot === undefined ? {} : { simParamsSnapshot: detail.simParamsSnapshot }),
            audioOffsetMs: detail?.audioOffsetMs ?? 0,
          },
          controller.signal,
        )
        if (controller.signal.aborted) return false
        if (!result.ok) {
          setRemoteError(result.error.message)
          return false
        }
        return true
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setRemoteError(error instanceof Error ? error.message : String(error))
        }
        return false
      }
    }
  }, [courseActions])

  const handleResumeFromQa = useMemo(() => {
    if (courseActions === undefined) return undefined
    return async (qaSessionId: string, summaryNote?: string) => {
      await runRemoteAction(() => courseActions.resumeFromQa(qaSessionId as SessionId, summaryNote))
    }
  }, [courseActions, runRemoteAction])

  const handleSubmitCheckpoint = useMemo(() => {
    if (courseActions === undefined) return undefined
    return async (checkpointId: string, answer: string, elapsedMs: number) => {
      await runRemoteAction(() => courseActions.submitCheckpoint(checkpointId, answer, elapsedMs))
    }
  }, [courseActions, runRemoteAction])

  const handleSkipCheckpoint = useMemo(() => {
    if (courseActions === undefined) return undefined
    return async (checkpointId: string) => {
      await runRemoteAction(() => courseActions.skipCheckpoint(checkpointId))
    }
  }, [courseActions, runRemoteAction])

  const handleSetPedagogyMode = useMemo(() => {
    const fn = courseActions?.setPedagogyMode
    if (fn === undefined) return undefined
    return async (mode: PedagogyMode) => {
      await runRemoteAction(() => fn(mode))
    }
  }, [courseActions?.setPedagogyMode, runRemoteAction])

  const handleSteerCourse = useMemo(() => {
    const fn = courseActions?.steerCourse
    if (fn === undefined) return undefined
    return async (signal: CourseSteeringSignal, note?: string) => {
      await runRemoteAction(() => fn(signal, note))
    }
  }, [courseActions?.steerCourse, runRemoteAction])

  const handleLoadCourseSnapshot = useMemo(() => {
    const fn = courseActions?.getCourseSnapshot
    if (fn === undefined) return undefined
    return async (courseId: string): Promise<CourseHistoricalSnapshot | null> => {
      const res = await runRemoteAction(() => fn(courseId))
      if (res === null || !res.ok) return null
      return res.value
    }
  }, [courseActions?.getCourseSnapshot, runRemoteAction])

  const handleNudgeStalledCourse = useMemo(() => {
    const fn = courseActions?.nudgeStalledCourse
    if (fn === undefined) return undefined
    return async (): Promise<CourseNudgeStalledValue | null> => {
      const res = await runRemoteAction(() => fn())
      if (res === null || !res.ok) return null
      return res.value
    }
  }, [courseActions?.nudgeStalledCourse, runRemoteAction])

  const activeLanguage = t('settings.sampleLanguage')
  const handleExportCourse = useCallback(
    async (format: CourseExportFormat, courseId?: string): Promise<CourseExportValue> => {
      if (courseActions?.exportCourse !== undefined) {
        const result = await courseActions.exportCourse(format, activeLanguage, courseId)
        if (result.ok) return result.value
        setRemoteError(result.error.message)
        if (format === 'latex_pdf') {
          throw new CourseError(result.error.message, 'COURSE_LATEX_UNAVAILABLE')
        }
      }
      if (format === 'latex_pdf') {
        throw new CourseError('PDF export requires Host LuaLaTeX compilation', 'COURSE_LATEX_UNAVAILABLE')
      }
      if (projection !== null && projection !== undefined) {
        return buildCourseExportArtifact(projection, format, activeLanguage, extraFlashcards)
      }
      throw new CourseError('No active course to export', 'COURSE_INVALID_INPUT')
    },
    [courseActions, projection, activeLanguage, extraFlashcards],
  )

  const handleTranscribeVoice = useMemo<CourseVoiceTranscriber | undefined>(() => {
    const fn = courseActions?.transcribeVoice
    if (fn === undefined) return undefined
    return async (request, signal) => {
      const result = await fn(request, signal)
      if (!result.ok) throw new CourseError(result.error.message, 'COURSE_VOICE_RECORDING_ERROR')
      return result.value
    }
  }, [courseActions?.transcribeVoice])

  const handleShareCoStudy = useMemo(() => {
    const fn = courseActions?.shareCoStudyClassroom
    if (fn === undefined) return undefined
    return async (options?: CourseCoStudyShareOptions): Promise<CourseCoStudyShareInfo | null> => {
      const title = projection?.outline?.title ?? projection?.planningTopic ?? undefined
      const res = await runRemoteAction(() => fn({
        ...(title === undefined ? {} : { title }),
        allowsFork: options?.allowsFork ?? false,
        ttlMinutes: options?.ttlMinutes ?? 120,
      }))
      if (res === null || !res.ok) return null
      setCoStudyStatus(prev => ({
        available: true,
        activeShares: [res.value, ...(prev?.activeShares.filter(s => s.shareId !== res.value.shareId) ?? [])],
      }))
      return res.value
    }
  }, [courseActions?.shareCoStudyClassroom, projection?.outline?.title, projection?.planningTopic, runRemoteAction])

  const liveQaHost = useMemo<LiveQaHost | undefined>(() => {
    if (retainQaSession === undefined) return undefined
    return {
      retainSession: retainQaSession,
      SessionProvider,
      renderConversation: () => renderSlot(COURSE_QA_CONVERSATION_SLOT, {}),
    }
  }, [retainQaSession, SessionProvider, renderSlot])

  const liveTtsBackend = useMemo(() => {
    const synthesizeBeat = courseActions?.synthesizeBeat
    if (synthesizeBeat === undefined) return undefined
    return createHostStreamTtsBackend((request, signal) => synthesizeBeat(
      {
        beatId: request.beatId,
        ...(request.voice === undefined ? {} : { voice: request.voice }),
        ...(request.speechRate === undefined ? {} : { speechRate: request.speechRate }),
      },
      signal,
    ))
  }, [courseActions?.synthesizeBeat])

  const handleDismissRemoteError = useCallback(() => {
    setRemoteError(null)
  }, [])

  const handleToggleFloat = useMemo(() => {
    if (toggleFloat === undefined || tabInfo === undefined) return undefined
    return () => {
      toggleFloat(tabInfo.tab.id, tabInfo.panel.id, tabInfo.panel.isFloating)
    }
  }, [toggleFloat, tabInfo])

  const navigationRequest = useMemo(() => {
    if (tabInfo === undefined) return undefined
    const rawParams = tabInfo.tab.navigation.params
    if (!isCourseStageTabParams(rawParams)) return undefined
    return {
      revision: tabInfo.tab.navigation.revision,
      params: rawParams,
    }
  }, [tabInfo])

  return (
    <CourseStageView
      projection={projection}
      sessionRunning={sessionRunning}
      sessionLibraryEntries={sessionLibraryEntries}
      extraFlashcards={extraFlashcards}
      theme={activeTheme}
      ttsBackend={liveTtsBackend}
      audioOutput={audioOutput}
      audioPreferences={audioPreferences}
      hostTtsStatus={hostTtsStatus}
      hostSttStatus={hostSttStatus}
      onTranscribeVoice={handleTranscribeVoice}
      onSetPedagogyMode={handleSetPedagogyMode}
      onSteerCourse={handleSteerCourse}
      onExportCourse={handleExportCourse}
      onLoadCourseSnapshot={handleLoadCourseSnapshot}
      onNudgeStalledCourse={handleNudgeStalledCourse}
      coStudyStatus={coStudyStatus}
      onShareCoStudy={handleShareCoStudy}
      onSignInForTts={canOpenSignIn ? openAccountSignIn : undefined}
      onStartCourse={handleStartCourse}
      onAbortCourse={handleAbortCourse}
      onRaiseHand={handleRaiseHand}
      onResumeFromQa={handleResumeFromQa}
      onSubmitCheckpoint={handleSubmitCheckpoint}
      onSkipCheckpoint={handleSkipCheckpoint}
      onUpdateOutlineChapters={handleUpdateOutlineChapters}
      onRunLabCode={handleRunLabCode}
      onSubmitLabWork={handleSubmitLabWork}
      onOpenDocument={openDocumentResource}
      onOpenWeb={openWebInBrowser}
      onOpenTerminal={openTerminal}
      onWidgetAction={handleWidgetAction}
      liveQaHost={liveQaHost}
      remoteError={remoteError}
      onDismissRemoteError={handleDismissRemoteError}
      isFullscreen={tabInfo?.sidebar.fullscreen ?? false}
      onToggleFullscreen={toggleFullscreen}
      isFloating={tabInfo?.panel.isFloating ?? false}
      onToggleFloat={handleToggleFloat}
      navigationRequest={navigationRequest}
      t={t}
    />
  )
}
