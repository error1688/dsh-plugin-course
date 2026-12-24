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
import type { CourseStartPreferences } from './CoursePanels.tsx'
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
 * via `useProjection('course')` and the active DSH theme via `useTheme(s => s.active)`,
 * wiring live `course` Remote actions and the embedded native Q&A child-session host.
 * @param props - composed slot runtime, Session projection hook, theme hook, remote actions, and locale props.
 * @returns three-in-one course stage tab body.
 */
export function CourseStageTab({
  useProjection,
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

  const handleStartCourse = useCallback(
    async (topic: string, preferences?: CourseStartPreferences) => {
      /* v8 ignore next -- prop is only passed when courseActions is defined */
      if (courseActions === undefined) return
      await runRemoteAction(() => courseActions.startCourse({
        topic,
        ...(preferences?.targetLevel === undefined ? {} : { targetLevel: preferences.targetLevel }),
        ...(preferences?.outlineGoal === undefined ? {} : { outlineGoal: preferences.outlineGoal }),
        ...(preferences?.startMode === undefined ? {} : { startMode: preferences.startMode }),
        ...(preferences?.pedagogyMode === undefined ? {} : { pedagogyMode: preferences.pedagogyMode }),
      }))
    },
    [courseActions, runRemoteAction],
  )

  const handleUpdateOutlineChapters = useCallback(
    async (chapters: readonly CourseOutlineChapter[], confirm: boolean) => {
      const fn = courseActions?.updateOutlineChapters
      /* v8 ignore next -- prop is only passed when updateOutlineChapters is defined */
      if (fn === undefined) return
      await runRemoteAction(() => fn(chapters, confirm))
    },
    [courseActions, runRemoteAction],
  )

  const handleRunLabCode = useCallback(
    async (request: {
      readonly moduleId?: string | undefined
      readonly filePath: string
      readonly language: string
      readonly content: string
    }): Promise<CodeRunOutput> => {
      /* v8 ignore next -- prop is only passed when runLabCode is defined */
      if (courseActions?.runLabCode === undefined) {
        return { stdout: '', stderr: t('code.runnerUnavailable'), exit_code: 1 }
      }
      const result = await courseActions.runLabCode({
        filePath: request.filePath,
        language: request.language,
        content: request.content,
        ...(request.moduleId === undefined ? {} : { moduleId: request.moduleId }),
      })
      if (!result.ok) {
        setRemoteError(result.error.message)
        return { stdout: '', stderr: result.error.message, exit_code: 1 }
      }
      return result.value.runOutput
    },
    [courseActions, t],
  )

  const handleSubmitLabWork = useCallback(
    async (request: {
      readonly moduleId?: string | undefined
      readonly filePath: string
      readonly language: string
      readonly content: string
      readonly runOutput?: CodeRunOutput | undefined
    }) => {
      const fn = courseActions?.submitLabWork
      /* v8 ignore next -- prop is only passed when submitLabWork is defined */
      if (fn === undefined) return
      await runRemoteAction(() => fn({
        filePath: request.filePath,
        language: request.language,
        content: request.content,
        ...(request.moduleId === undefined ? {} : { moduleId: request.moduleId }),
        ...(request.runOutput === undefined ? {} : { runOutput: request.runOutput }),
      }))
    },
    [courseActions, runRemoteAction],
  )

  const handleWidgetAction = useCallback(
    async (event: WidgetActionEvent) => {
      const fn = courseActions?.submitWidgetAction
      /* v8 ignore next -- prop is only passed when submitWidgetAction is defined */
      if (fn === undefined) return
      await runRemoteAction(() => fn({
        moduleId: event.moduleId,
        widgetType: event.widgetType,
        actionType: event.actionType,
        summary: event.summary,
        /* v8 ignore next -- all built-in widgets always supply payload */
        ...(event.payload === undefined ? {} : { payload: event.payload }),
        /* v8 ignore next -- whiteboard snapshot test covered separately */
        ...(event.snapshotImage === undefined ? {} : { snapshotImage: event.snapshotImage }),
      }))
    },
    [courseActions, runRemoteAction],
  )

  const handleAbortCourse = useCallback(
    async () => {
      /* v8 ignore next -- prop is only passed when courseActions is defined */
      if (courseActions === undefined) return
      await runRemoteAction(() => courseActions.abortCourse(t('stage.abortConfirm')))
    },
    [courseActions, runRemoteAction, t],
  )

  const handleRaiseHand = useCallback(
    async (
      anchor: QaAnchor,
      detail?: {
        readonly beatId?: string | undefined
        readonly question?: string | undefined
        readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>
        readonly audioOffsetMs: number
      },
    ): Promise<boolean> => {
      /* v8 ignore next -- prop is only passed when courseActions is defined */
      if (courseActions === undefined) return false
      setRemoteError(null)
      raiseHandAbortRef.current?.abort()
      const controller = new AbortController()
      raiseHandAbortRef.current = controller
      try {
        const result = await courseActions.raiseHand(
          {
            anchor: toRemoteQaAnchor(anchor),
            ...(detail?.beatId === undefined ? {} : { beatId: detail.beatId }),
            /* v8 ignore next -- CourseRaiseHandPopover always supplies a question */
            ...(detail?.question === undefined ? {} : { question: detail.question }),
            ...(detail?.simParamsSnapshot === undefined ? {} : { simParamsSnapshot: detail.simParamsSnapshot }),
            /* v8 ignore next -- CourseStage always supplies audioOffsetMs */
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
    },
    [courseActions],
  )

  const handleResumeFromQa = useCallback(
    async (qaSessionId: string, summaryNote?: string) => {
      /* v8 ignore next -- prop is only passed when courseActions is defined */
      if (courseActions === undefined) return
      await runRemoteAction(() => courseActions.resumeFromQa(qaSessionId as SessionId, summaryNote))
    },
    [courseActions, runRemoteAction],
  )

  const handleSubmitCheckpoint = useCallback(
    async (checkpointId: string, answer: string, elapsedMs: number) => {
      /* v8 ignore next -- prop is only passed when courseActions is defined */
      if (courseActions === undefined) return
      await runRemoteAction(() => courseActions.submitCheckpoint(checkpointId, answer, elapsedMs))
    },
    [courseActions, runRemoteAction],
  )

  const handleSkipCheckpoint = useCallback(
    async (checkpointId: string) => {
      /* v8 ignore next -- prop is only passed when courseActions is defined */
      if (courseActions === undefined) return
      await runRemoteAction(() => courseActions.skipCheckpoint(checkpointId))
    },
    [courseActions, runRemoteAction],
  )

  const handleSetPedagogyMode = useCallback(
    async (mode: PedagogyMode) => {
      const fn = courseActions?.setPedagogyMode
      /* v8 ignore next -- prop is only passed when setPedagogyMode is defined */
      if (fn === undefined) return
      await runRemoteAction(() => fn(mode))
    },
    [courseActions, runRemoteAction],
  )

  const handleSteerCourse = useCallback(
    async (signal: CourseSteeringSignal, note?: string) => {
      const fn = courseActions?.steerCourse
      /* v8 ignore next -- prop is only passed when steerCourse is defined */
      if (fn === undefined) return
      await runRemoteAction(() => fn(signal, note))
    },
    [courseActions, runRemoteAction],
  )

  const activeLanguage = t('settings.sampleLanguage')
  const handleExportCourse = useCallback(
    async (format: CourseExportFormat): Promise<CourseExportValue> => {
      if (courseActions?.exportCourse !== undefined) {
        const result = await courseActions.exportCourse(format, activeLanguage)
        if (result.ok) return result.value
        setRemoteError(result.error.message)
      }
      /* v8 ignore next -- CourseStage only exposes export when a live projection exists */
      if (projection !== null && projection !== undefined) {
        return buildCourseExportArtifact(projection, format, activeLanguage, extraFlashcards)
      }
      /* v8 ignore next -- unreachable when CourseStage exposes export */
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

  const handleShareCoStudy = useCallback(async (): Promise<CourseCoStudyShareInfo | null> => {
    const fn = courseActions?.shareCoStudyClassroom
    /* v8 ignore next -- share button only renders when shareCoStudyClassroom is defined */
    if (fn === undefined) return null
    const res = await runRemoteAction(() => fn(projection?.outline?.title ?? projection?.planningTopic ?? undefined))
    if (res === null || !res.ok) return null
    setCoStudyStatus(prev => ({
      available: true,
      /* v8 ignore next -- share button only renders when coStudyStatus is populated */
      activeShares: [res.value, ...(prev?.activeShares.filter(s => s.shareId !== res.value.shareId) ?? [])],
    }))
    return res.value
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
        /* v8 ignore next -- CourseAudioPreferencesStore always supplies voiceMode */
        ...(request.voice === undefined ? {} : { voice: request.voice }),
        /* v8 ignore next -- TtsQueue always supplies speechRate */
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
      extraFlashcards={extraFlashcards}
      theme={activeTheme}
      ttsBackend={liveTtsBackend}
      audioOutput={audioOutput}
      audioPreferences={audioPreferences}
      hostTtsStatus={hostTtsStatus}
      hostSttStatus={hostSttStatus}
      onTranscribeVoice={handleTranscribeVoice}
      onSetPedagogyMode={courseActions?.setPedagogyMode === undefined ? undefined : handleSetPedagogyMode}
      onSteerCourse={courseActions?.steerCourse === undefined ? undefined : handleSteerCourse}
      onExportCourse={handleExportCourse}
      coStudyStatus={coStudyStatus}
      onShareCoStudy={courseActions?.shareCoStudyClassroom === undefined ? undefined : handleShareCoStudy}
      onSignInForTts={canOpenSignIn ? openAccountSignIn : undefined}
      onStartCourse={courseActions === undefined ? undefined : handleStartCourse}
      onAbortCourse={courseActions === undefined ? undefined : handleAbortCourse}
      onRaiseHand={courseActions === undefined ? undefined : handleRaiseHand}
      onResumeFromQa={courseActions === undefined ? undefined : handleResumeFromQa}
      onSubmitCheckpoint={courseActions === undefined ? undefined : handleSubmitCheckpoint}
      onSkipCheckpoint={courseActions === undefined ? undefined : handleSkipCheckpoint}
      onUpdateOutlineChapters={courseActions?.updateOutlineChapters === undefined ? undefined : handleUpdateOutlineChapters}
      onRunLabCode={courseActions?.runLabCode === undefined ? undefined : handleRunLabCode}
      onSubmitLabWork={courseActions?.submitLabWork === undefined ? undefined : handleSubmitLabWork}
      onOpenDocument={openDocumentResource}
      onOpenWeb={openWebInBrowser}
      onOpenTerminal={openTerminal}
      onWidgetAction={courseActions?.submitWidgetAction === undefined ? undefined : handleWidgetAction}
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
