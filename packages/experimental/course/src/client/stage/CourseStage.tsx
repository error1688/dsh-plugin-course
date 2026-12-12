/**
 * Three-in-one Interactive Course Stage shell: subscribes to Host `CourseService`
 * Session Projections (`useProjection('course')`) and DSH's active theme
 * (`useTheme(s => s.active)`), presenting an app-like three-tier Classroom Canvas
 * (minimal 44px header, adaptive Focus / Smart Asymmetric Split main canvas, and
 * docked bottom caption + playback bar) with distinct Idle, Planning, Teaching,
 * Checkpoint, and Q&A visual states.
 * @module @deepseek-ai/dsh-course/client/stage/CourseStage
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconChevronUpOutlineRegular,
  IconCloseOutlineRegular,
  IconCodeOutlineRegular,
  IconEllipsisOutlineRegular,
  IconGaugeOutlineRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconQuestionOutlineRegular,
  IconRefreshOutlineRegular,
  IconSparkleRegular,
  IconSpeakerOutlineRegular,
  IconUserOutlineRegular,
  Menu,
  type MenuEntry,
  SegmentedControl,
  StateDot,
  type StateDotState,
  Tag,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {
  InjectFace,
  PropsLocale,
  PropsRenderSlots,
  PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  CoursePane,
  CoursePhase,
  CourseRemoteQaAnchor,
  CourseState,
  CourseTtsStatus,
  MathStep,
  QaAnchor,
  SimParamValue,
  SimStageState,
} from '../../types.ts'
import {
  clearStageQuestion,
  createBeatPlayerState,
  highlightMathStep,
  raiseStageQuestion,
  resetBeatPlayer,
  resumeFromMockQa,
  seekBeat,
  selectCodeFile,
  setStageActivePane,
  setStageLayoutMode,
  stepBeatBackward,
  stepBeatForward,
  toggleBeatPlayback,
  updateMockQaSession,
  updateStageSimParams,
} from '../beat-player.ts'
import type { MockCourseScript, StageLayoutMode } from '../beat-player.ts'
import { buildMockQaAnswerChunks } from '../../qa-context.ts'
import type { SerializedQaContext } from '../../qa-context.ts'
import {
  createBrowserAudioPlayer,
  createHostStreamTtsBackend,
  type TtsPlaybackEngine,
} from '../audio/tts-backends.ts'
import {
  getSharedCourseAudioOutput,
  type CourseAudioOutput,
  type CourseAudioOutputSnapshot,
} from '../audio/pcm-stream-player.ts'
import { TtsQueue } from '../audio/tts-queue.ts'
import type { TtsQueueSnapshot } from '../audio/tts-queue.ts'
import type { TtsBackend, TtsBackendKind } from '../../tts-types.ts'
import {
  createLiveBeatBufferState,
  LiveBeatBufferController,
  type LiveBeatBufferSnapshot,
} from '../live-beat-buffer.ts'
import {
  createLiveStageUiState,
  hasActiveCourseProjection,
  mergeLiveSimParamOverrides,
  projectCourseStateToStage,
  resolveEffectiveStageSource,
} from '../projection-stage.ts'
import type { StageSourcePreference } from '../projection-stage.ts'
import { MOCK_PENDULUM_COURSE_SCRIPT } from '../mock-course.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import {
  COURSE_QA_CONVERSATION_SLOT,
  type CourseStageTabInjected,
  type LiveQaHost,
} from '../qa-live-session.ts'
import { MathBoard } from './MathBoard.tsx'
import { CodeStage } from './CodeStage.tsx'
import { SimStage, type SimHostTheme } from './SimStage.tsx'
import { QaOverlay } from './QaOverlay.tsx'
import { CourseCheckpointCard, CourseIdleHero, CoursePlanningCard } from './CoursePanels.tsx'
import css from './CourseStage.module.css'

/** Container width breakpoint (px) below which the stage defaults to single-pane Focus mode. */
const NARROW_STAGE_BREAKPOINT_PX = 780

/** Standalone props for {@link CourseStageView}. */
export interface CourseStageViewProps extends PropsLocale<typeof NS> {
  /** Live backend projection from `useProjection('course')`; absent/null shows the Idle landing view. */
  readonly projection?: CourseState | null | undefined
  /** Initial data source preference (`'auto'` uses live projection when active, else Idle hero). */
  readonly initialSourcePreference?: StageSourcePreference | undefined
  /** Mock course script played in Mock demo mode; defaults to {@link MOCK_PENDULUM_COURSE_SCRIPT}. */
  readonly script?: MockCourseScript | undefined
  /** Resolved host theme slice forwarded from `useTheme(s => s.active)` for Sim iframe syncing. */
  readonly theme?: SimHostTheme | undefined
  /** Optional controlled voice toggle; omit to manage voice state internally. */
  readonly voiceEnabled?: boolean | undefined
  /** Initial internal voice toggle when `voiceEnabled` is uncontrolled (defaults to `true`). */
  readonly initialVoiceEnabled?: boolean | undefined
  /** Optional callback when the user toggles voice inside the stage dock. */
  readonly onVoiceEnabledChange?: ((enabled: boolean) => void) | undefined
  /** Optional primary TTS backend (e.g. Host `ctx.textToSpeech` transport); falls back to browser `speechSynthesis`. */
  readonly ttsBackend?: TtsBackend | undefined
  /** Optional audio playback engine override for deterministic testing of beat queues. */
  readonly ttsPlayer?: TtsPlaybackEngine | undefined
  /** Optional shared singleton `CourseAudioOutput` for Autoplay unlock and PCM streaming. */
  readonly audioOutput?: CourseAudioOutput | undefined
  /** Optional Host TTS availability status mirrored from `course.followTtsStatus`. */
  readonly hostTtsStatus?: CourseTtsStatus | undefined
  /** Optional callback opening the account sign-in / settings dialog on `sign-in-required`. */
  readonly onSignInForTts?: (() => void) | undefined
  /**
   * Skip auto-playing historical beats already present in the first Live projection
   * observed on mount (prevents spurious audio replay on page refresh). Defaults to `true`.
   */
  readonly skipHistoricalOnAttach?: boolean | undefined
  /** Optional external hook invoked when the learner submits a topic from the idle hero. */
  readonly onStartCourse?: ((topic: string) => void | Promise<void>) | undefined
  /** Optional external hook invoked when the learner ends/cancels an active course in Live mode. */
  readonly onAbortCourse?: (() => void | Promise<void>) | undefined
  /** Optional external hook invoked whenever the learner raises a hand on a math step, code line, sim, or dock. */
  readonly onRaiseHand?: ((
    anchor: QaAnchor,
    detail?: {
      readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>
      readonly audioOffsetMs: number
    },
  ) => void | boolean | Promise<void | boolean>) | undefined
  /** Optional external hook invoked when the learner clicks Back to class in Live mode. */
  readonly onResumeFromQa?: ((qaSessionId: string, summaryNote?: string) => void | Promise<void>) | undefined
  /** Optional external hook invoked when the learner submits an answer on an active checkpoint. */
  readonly onSubmitCheckpoint?: ((
    checkpointId: string,
    answer: string,
    elapsedMs: number,
  ) => void | Promise<void>) | undefined
  /** Optional external hook invoked when the learner skips an active skippable checkpoint. */
  readonly onSkipCheckpoint?: ((checkpointId: string) => void | Promise<void>) | undefined
  /** Optional live Q&A embedded conversation host (`SessionProvider` + `retainSession` + slot renderer). */
  readonly liveQaHost?: LiveQaHost | undefined
  /** Optional remote action error message displayed above the stage. */
  readonly remoteError?: string | null | undefined
  /** Optional callback to clear `remoteError`. */
  readonly onDismissRemoteError?: (() => void) | undefined
}

/** Composed right-Sidebar tab props for {@link CourseStageTab}. */
export type CourseStageTabProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsRenderSlots<'course.qa.conversation'>
  & Partial<InjectFace<CourseStageTabInjected>>
  & PropsLocale<typeof NS>

function toRemoteQaAnchor(anchor: QaAnchor): CourseRemoteQaAnchor {
  return {
    pane: anchor.pane,
    ...(anchor.refId === undefined ? {} : { refId: anchor.refId }),
    ...(anchor.lines === undefined ? {} : { lines: anchor.lines }),
    ...(anchor.excerpt === undefined ? {} : { excerpt: anchor.excerpt }),
  }
}

function phaseDotState(phase: CoursePhase | null): StateDotState {
  switch (phase) {
    case 'PLANNING': return 'ongoing'
    case 'TEACHING': return 'done'
    case 'CHECKPOINT':
    case 'PAUSED_QA': return 'warning'
    case 'IDLE':
    case null: return 'idle'
  }
}

function audioBackendLocaleKey(kind: TtsBackendKind | null): CourseLocaleKey | null {
  switch (kind) {
    case 'host-text-to-speech': return 'stage.audioBackendHost'
    case 'browser-speech-synthesis': return 'stage.audioBackendSpeech'
    case 'silent-timer': return 'stage.audioBackendSilent'
    case null: return null
  }
}

/**
 * Resolve which TTS backend is active for status reporting
 * (`'host-text-to-speech' | 'browser-speech-synthesis' | 'silent-timer'`).
 * @param params - voice toggle, autoplay state, active queue backend, Host status, and local capabilities.
 * @returns resolved backend kind for status presentation.
 */
export function resolveDisplayedTtsBackend(params: {
  readonly voiceEnabled: boolean
  readonly autoplaySilentFallback: boolean
  readonly activeBackend: TtsBackendKind | null
  readonly hostTtsStatus: CourseTtsStatus | undefined
  readonly primaryBackendAvailable: boolean
  readonly browserSpeechAvailable: boolean
}): TtsBackendKind {
  if (!params.voiceEnabled || params.autoplaySilentFallback) {
    return 'silent-timer'
  }
  if (params.activeBackend !== null) {
    return params.activeBackend
  }
  if (params.hostTtsStatus !== undefined) {
    if (params.hostTtsStatus.state === 'ready') return 'host-text-to-speech'
    return params.browserSpeechAvailable ? 'browser-speech-synthesis' : 'silent-timer'
  }
  if (params.primaryBackendAvailable) {
    return 'host-text-to-speech'
  }
  return params.browserSpeechAvailable ? 'browser-speech-synthesis' : 'silent-timer'
}

/**
 * Render the three-in-one course stage from either the live Host Session
 * Projection, the clean Idle landing screen, or the optional Pendulum Mock Demo.
 * @param props - optional backend projection, mock script, host theme, localized translator, and callbacks.
 * @returns interactive classroom stage shell.
 */
export function CourseStageView({
  projection = null,
  initialSourcePreference = 'auto',
  script = MOCK_PENDULUM_COURSE_SCRIPT,
  theme,
  voiceEnabled: controlledVoiceEnabled,
  initialVoiceEnabled = true,
  onVoiceEnabledChange,
  ttsBackend,
  ttsPlayer,
  audioOutput,
  hostTtsStatus,
  onSignInForTts,
  skipHistoricalOnAttach = true,
  onStartCourse,
  onAbortCourse,
  onRaiseHand,
  onResumeFromQa,
  onSubmitCheckpoint,
  onSkipCheckpoint,
  liveQaHost,
  remoteError = null,
  onDismissRemoteError,
  t,
}: CourseStageViewProps): ReactNode {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [containerNarrow, setContainerNarrow] = useState(false)
  const [layoutOverride, setLayoutOverride] = useState<StageLayoutMode | null>(null)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [captionExpanded, setCaptionExpanded] = useState(false)
  const [idleLaunchRequested, setIdleLaunchRequested] = useState(false)

  const [player, setPlayer] = useState(() => createBeatPlayerState(script, true))
  const [liveUi, setLiveUi] = useState(() => createLiveStageUiState(initialSourcePreference))
  const [uncontrolledVoiceEnabled, setUncontrolledVoiceEnabled] = useState(initialVoiceEnabled)
  const [liveSimReadouts, setLiveSimReadouts] = useState<Readonly<Record<string, number | string>>>({})

  // Track container width so narrow right-sidebar panes (< 780px) default automatically
  // to single-pane Focus mode while wide panes default to smart asymmetric Split mode.
  useEffect(() => {
    const el = rootRef.current
    if (el === null) return
    if (el.clientWidth > 0) {
      setContainerNarrow(el.clientWidth < NARROW_STAGE_BREAKPOINT_PX)
    }
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width > 0) {
        setContainerNarrow(width < NARROW_STAGE_BREAKPOINT_PX)
      }
    })
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [])

  const resolvedAudioOutput = useMemo(
    () => audioOutput ?? getSharedCourseAudioOutput(),
    [audioOutput],
  )
  const resolvedPlayer = useMemo<TtsPlaybackEngine>(
    () => ttsPlayer ?? createBrowserAudioPlayer({ audioOutput: resolvedAudioOutput }),
    [ttsPlayer, resolvedAudioOutput],
  )
  const [audioOutputSnapshot, setAudioOutputSnapshot] = useState<CourseAudioOutputSnapshot>(
    () => resolvedAudioOutput.getSnapshot(),
  )

  useEffect(() => {
    setAudioOutputSnapshot(resolvedAudioOutput.getSnapshot())
    return resolvedAudioOutput.subscribe(() => {
      setAudioOutputSnapshot(resolvedAudioOutput.getSnapshot())
    })
  }, [resolvedAudioOutput])

  const voiceEnabled = controlledVoiceEnabled ?? uncontrolledVoiceEnabled
  const handleToggleVoice = useCallback(() => {
    const next = !voiceEnabled
    if (next) {
      void resolvedAudioOutput.unlock()
    }
    if (controlledVoiceEnabled === undefined) {
      setUncontrolledVoiceEnabled(next)
    }
    onVoiceEnabledChange?.(next)
  }, [voiceEnabled, resolvedAudioOutput, controlledVoiceEnabled, onVoiceEnabledChange])

  const handleUnlockAutoplay = useCallback(() => {
    void resolvedAudioOutput.unlock()
  }, [resolvedAudioOutput])

  const handleChooseSilentAutoplay = useCallback(() => {
    resolvedAudioOutput.chooseSilentFallback()
    if (voiceEnabled) {
      if (controlledVoiceEnabled === undefined) {
        setUncontrolledVoiceEnabled(false)
      }
      onVoiceEnabledChange?.(false)
    }
  }, [resolvedAudioOutput, voiceEnabled, controlledVoiceEnabled, onVoiceEnabledChange])

  const prevProjectionRef = useRef<CourseState | null | undefined>(null)
  const raiseHandSeqRef = useRef(0)

  const ttsQueueRef = useRef<TtsQueue | null>(null)
  const liveTtsQueueRef = useRef<TtsQueue | null>(null)
  const liveBufferRef = useRef<LiveBeatBufferController | null>(null)
  const initialVoiceRef = useRef(voiceEnabled)
  initialVoiceRef.current = voiceEnabled
  const [ttsSnapshot, setTtsSnapshot] = useState<TtsQueueSnapshot>({
    status: 'idle',
    voiceEnabled,
    currentIndex: -1,
    prefetchedIndex: null,
    prefetchStatus: 'idle',
    activeBackend: null,
    degraded: false,
    lastWarning: null,
  })
  const [liveTtsSnapshot, setLiveTtsSnapshot] = useState<TtsQueueSnapshot>({
    status: 'idle',
    voiceEnabled,
    currentIndex: -1,
    prefetchedIndex: null,
    prefetchStatus: 'idle',
    activeBackend: null,
    degraded: false,
    lastWarning: null,
  })
  const [liveBufferSnapshot, setLiveBufferSnapshot] = useState<LiveBeatBufferSnapshot>(() => ({
    state: createLiveBeatBufferState(),
    activeFrame: null,
    committedBeatSeq: 0,
    totalFrames: 0,
    displayIndex: -1,
    bufferedBehindCount: 0,
    isBehindLatest: false,
    paused: false,
    pauseReason: null,
    effectiveProjection: null,
  }))

  useEffect(() => {
    const queue = new TtsQueue({
      primaryBackend: ttsBackend,
      player: resolvedPlayer,
      voiceEnabled: initialVoiceRef.current,
      callbacks: {
        onBeatStart(index) {
          setPlayer((prev) => {
            const aligned = seekBeat(prev, index)
            return aligned.isPlaying ? aligned : { ...aligned, isPlaying: true }
          })
        },
        onQueueComplete() {
          setPlayer(prev => (prev.isPlaying ? { ...prev, isPlaying: false } : prev))
        },
      },
    })
    ttsQueueRef.current = queue
    setTtsSnapshot(queue.getSnapshot())
    const unsub = queue.subscribe(() => {
      setTtsSnapshot(queue.getSnapshot())
    })
    return () => {
      unsub()
      queue.dispose()
      if (ttsQueueRef.current === queue) ttsQueueRef.current = null
    }
  }, [ttsBackend, resolvedPlayer])

  useEffect(() => {
    let controller: LiveBeatBufferController | null = null
    const liveQueue = new TtsQueue({
      primaryBackend: ttsBackend,
      player: resolvedPlayer,
      voiceEnabled: initialVoiceRef.current,
      callbacks: {
        onBeatStart(index) {
          controller?.handleQueueBeatStart(index)
        },
        onQueueComplete() {
          controller?.handleQueueComplete()
        },
      },
    })
    controller = new LiveBeatBufferController(liveQueue, { skipHistoricalOnAttach })
    liveTtsQueueRef.current = liveQueue
    liveBufferRef.current = controller
    setLiveTtsSnapshot(liveQueue.getSnapshot())
    setLiveBufferSnapshot(controller.getSnapshot())
    const unsubQueue = liveQueue.subscribe(() => {
      setLiveTtsSnapshot(liveQueue.getSnapshot())
    })
    const unsubBuffer = controller.subscribe(() => {
      setLiveBufferSnapshot(controller.getSnapshot())
    })
    return () => {
      unsubQueue()
      unsubBuffer()
      controller.dispose()
      liveQueue.dispose()
      if (liveBufferRef.current === controller) liveBufferRef.current = null
      if (liveTtsQueueRef.current === liveQueue) liveTtsQueueRef.current = null
    }
  }, [ttsBackend, resolvedPlayer, skipHistoricalOnAttach])

  useEffect(() => {
    ttsQueueRef.current?.setVoiceEnabled(voiceEnabled)
    liveTtsQueueRef.current?.setVoiceEnabled(voiceEnabled)
  }, [voiceEnabled])

  const [prevScript, setPrevScript] = useState(script)
  if (prevScript !== script) {
    setPrevScript(script)
    setPlayer(createBeatPlayerState(script, true))
  }

  useEffect(() => {
    ttsQueueRef.current?.setBeats(
      script.beats.map(beat => ({
        beatId: beat.beatId,
        spokenScript: beat.spokenScript,
        speechRate: 1,
        pauseAfterMs: 300,
      })),
    )
  }, [script, ttsBackend, resolvedPlayer])

  const backendActive = hasActiveCourseProjection(projection)
  const effectiveSource = resolveEffectiveStageSource(projection, liveUi.sourcePreference)
  const isLive = effectiveSource === 'live' && projection !== null && !idleLaunchRequested
  const isMock = !isLive && liveUi.sourcePreference === 'mock'
  const isIdleHero = !isLive && !isMock

  // Clear manual "start new course" idle override as soon as a live course becomes non-IDLE.
  useEffect(() => {
    if (projection !== null && projection.phase !== 'IDLE') {
      setIdleLaunchRequested(false)
    }
  }, [projection?.phase])

  useEffect(() => {
    const controller = liveBufferRef.current
    if (controller === null) return
    if (isLive) {
      ttsQueueRef.current?.stop()
      controller.ingestProjection(projection)
    } else {
      controller.suspend()
    }
  }, [isLive, projection, ttsBackend, resolvedPlayer, skipHistoricalOnAttach])

  const effectiveLiveProjection: CourseState | null = useMemo(() => {
    if (!isLive) return null
    if (liveBufferSnapshot.effectiveProjection !== null) {
      return liveBufferSnapshot.effectiveProjection
    }
    return projection
  }, [isLive, projection, liveBufferSnapshot.effectiveProjection])

  const projectedView = useMemo(() => {
    if (!isLive || effectiveLiveProjection === null) return null
    return projectCourseStateToStage(effectiveLiveProjection, liveUi, prevProjectionRef.current)
  }, [isLive, effectiveLiveProjection, liveUi])

  useEffect(() => {
    prevProjectionRef.current = effectiveLiveProjection
  }, [effectiveLiveProjection])

  useEffect(() => {
    if (!isLive || effectiveLiveProjection === null) return
    setLiveUi(prev => ({
      ...prev,
      paneOverride: null,
      selectedMathStepId: null,
    }))
  }, [
    isLive,
    effectiveLiveProjection?.activePane,
    effectiveLiveProjection?.math.highlightedStepId,
    effectiveLiveProjection?.beats.length,
  ])

  useEffect(() => {
    if (!isMock) {
      ttsQueueRef.current?.stop()
      return
    }
    const queue = ttsQueueRef.current
    if (queue === null) return
    const snap = queue.getSnapshot()
    if (player.isPlaying) {
      const targetIndex = Math.max(0, player.currentBeatIndex)
      if (snap.status === 'paused' && snap.currentIndex === targetIndex) {
        queue.resume()
      } else if (snap.status !== 'playing' || snap.currentIndex !== targetIndex) {
        queue.playFrom(targetIndex)
      }
    } else if (snap.status === 'playing') {
      queue.pause()
    }
  }, [isMock, player.isPlaying, player.currentBeatIndex])

  const mockQaTimersRef = useRef<number[]>([])
  const cancelMockQaStream = useCallback(() => {
    for (const id of mockQaTimersRef.current) {
      window.clearTimeout(id)
    }
    mockQaTimersRef.current = []
  }, [])

  useEffect(() => () => { cancelMockQaStream() }, [cancelMockQaStream])

  const startMockQaStream = useCallback(
    (serialized: SerializedQaContext, questionText: string) => {
      cancelMockQaStream()
      const chunks = buildMockQaAnswerChunks(serialized, questionText)
      let accumulated = ''
      chunks.forEach((chunk, index) => {
        const timerId = window.setTimeout(() => {
          accumulated += chunk
          const done = index === chunks.length - 1
          setPlayer(prev => updateMockQaSession(prev, {
            question: questionText,
            answerStatus: done ? 'completed' : 'streaming',
            answerText: accumulated,
          }))
        }, (index + 1) * 180)
        mockQaTimersRef.current.push(timerId)
      })
    },
    [cancelMockQaStream],
  )

  const activeLayoutMode: StageLayoutMode = layoutOverride ?? (containerNarrow ? 'tabs' : 'split')
  const activePane = isLive && projectedView !== null ? projectedView.activePane : player.activePane
  const raisedQuestion = isLive ? liveUi.raisedQuestion : player.raisedQuestion

  const triggerRaiseHand = useCallback(
    (anchor: QaAnchor, label: string) => {
      ttsQueueRef.current?.pause({ abortPrefetch: true })
      if (isLive) {
        liveBufferRef.current?.pauseForQa()
        setLiveUi(prev => ({
          ...prev,
          raisedQuestion: { anchor, beatId: projectedView?.latestBeat?.beatId ?? null, label },
        }))
      } else {
        setPlayer((prev) => {
          const paused = raiseStageQuestion(prev, anchor, label)
          if (paused.activeQa !== null) {
            startMockQaStream(paused.activeQa.serialized, paused.activeQa.question)
          }
          return paused
        })
      }
      const simSnapshot = isLive && projectedView !== null ? projectedView.simParams : undefined
      if (isLive && onRaiseHand !== undefined) {
        const detail = {
          ...(simSnapshot !== undefined && Object.keys(simSnapshot).length > 0 ? { simParamsSnapshot: simSnapshot } : {}),
          audioOffsetMs: 0,
        }
        const seq = raiseHandSeqRef.current + 1
        raiseHandSeqRef.current = seq
        void Promise.resolve(onRaiseHand(anchor, detail)).then(
          (accepted) => {
            if (accepted === false && raiseHandSeqRef.current === seq) {
              setLiveUi(prev => ({ ...prev, raisedQuestion: null }))
              liveBufferRef.current?.resumeFromQa()
            }
          },
          () => {
            if (raiseHandSeqRef.current === seq) {
              setLiveUi(prev => ({ ...prev, raisedQuestion: null }))
              liveBufferRef.current?.resumeFromQa()
            }
          },
        )
      }
    },
    [isLive, projectedView, startMockQaStream, onRaiseHand],
  )

  const handleAskStep = useCallback(
    (step: MathStep) => {
      const anchor: QaAnchor = {
        pane: 'math',
        refId: step.stepId,
        excerpt: step.label ?? step.latex,
      }
      triggerRaiseHand(anchor, `${step.stepId} · ${step.label ?? step.latex}`)
    },
    [triggerRaiseHand],
  )

  const handleAskLine = useCallback(
    (filePath: string, lineNumber: number, lineText: string) => {
      const anchor: QaAnchor = {
        pane: 'code',
        refId: filePath,
        lines: [lineNumber],
        excerpt: lineText.trim(),
      }
      triggerRaiseHand(anchor, `${filePath}:L${lineNumber} · ${lineText.trim()}`)
    },
    [triggerRaiseHand],
  )

  const handleAskSim = useCallback(
    (simState: SimStageState, readouts: Readonly<Record<string, number | string>>) => {
      const summary = Object.entries(readouts)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(', ')
      const anchor: QaAnchor = {
        pane: 'sim',
        refId: simState.simId,
        excerpt: summary.length > 0 ? `${simState.title} (${summary})` : simState.title,
      }
      triggerRaiseHand(anchor, anchor.excerpt ?? simState.title)
    },
    [triggerRaiseHand],
  )

  const handleSubmitMockQaFollowup = useCallback(
    (nextQuestion: string) => {
      if (player.activeQa === null) return
      const serialized = player.activeQa.serialized
      setPlayer(prev => updateMockQaSession(prev, {
        question: nextQuestion,
        answerStatus: 'streaming',
        answerText: '',
      }))
      startMockQaStream(serialized, nextQuestion)
    },
    [player.activeQa, startMockQaStream],
  )

  const handleBackToClass = useCallback(
    (summaryNote?: string) => {
      void resolvedAudioOutput.unlock()
      cancelMockQaStream()
      if (isLive) {
        const qaId = projectedView?.qa?.qaSessionId
        setLiveUi(prev => ({ ...prev, raisedQuestion: null }))
        if (qaId !== undefined) {
          void onResumeFromQa?.(qaId, summaryNote)
        } else {
          liveBufferRef.current?.resumeFromQa()
        }
      } else {
        setPlayer(prev => resumeFromMockQa(prev))
      }
    },
    [resolvedAudioOutput, cancelMockQaStream, isLive, projectedView?.qa?.qaSessionId, onResumeFromQa],
  )

  const handleSimParamsChange = useCallback(
    (patch: Readonly<Record<string, SimParamValue>>) => {
      if (isLive) {
        setLiveUi(prev => mergeLiveSimParamOverrides(prev, projectedView?.sim ?? null, patch))
      } else {
        setPlayer(prev => updateStageSimParams(prev, patch))
      }
    },
    [isLive, projectedView?.sim],
  )

  const handleSetLayoutMode = useCallback((mode: StageLayoutMode) => {
    setLayoutOverride(mode)
    setLiveUi(prev => ({ ...prev, layoutMode: mode }))
    setPlayer(prev => setStageLayoutMode(prev, mode))
  }, [])

  const handleSelectPane = useCallback(
    (pane: CoursePane) => {
      if (isLive) {
        setLiveUi(prev => ({ ...prev, paneOverride: pane }))
      } else {
        setPlayer(prev => setStageActivePane(prev, pane))
      }
    },
    [isLive],
  )

  const handleSelectMathStep = useCallback(
    (stepId: string) => {
      if (isLive) {
        setLiveUi(prev => ({ ...prev, selectedMathStepId: stepId }))
      } else {
        setPlayer(prev => highlightMathStep(prev, stepId))
      }
    },
    [isLive],
  )

  const handleSelectCodeFile = useCallback(
    (filePath: string) => {
      if (isLive) {
        setLiveUi(prev => ({ ...prev, selectedCodeFile: filePath }))
      } else {
        setPlayer(prev => selectCodeFile(prev, filePath))
      }
    },
    [isLive],
  )

  const handleDismissQa = useCallback(() => {
    if (isLive) {
      raiseHandSeqRef.current += 1
      setLiveUi(prev => ({ ...prev, raisedQuestion: null }))
      liveBufferRef.current?.resumeFromQa()
    } else {
      setPlayer(prev => clearStageQuestion(prev))
    }
  }, [isLive])

  const handleEnterDemo = useCallback(() => {
    setIdleLaunchRequested(false)
    setLiveUi(prev => ({ ...prev, sourcePreference: 'mock' }))
  }, [])

  const handleReturnToLive = useCallback(() => {
    setIdleLaunchRequested(false)
    setLiveUi(prev => ({ ...prev, sourcePreference: 'auto' }))
  }, [])

  const handleExitDemo = useCallback(() => {
    ttsQueueRef.current?.stop()
    setPlayer(prev => (prev.isPlaying ? { ...prev, isPlaying: false } : prev))
    setLiveUi(prev => ({ ...prev, sourcePreference: 'auto' }))
  }, [])

  const handleStartFromIdle = useCallback(
    async (topic: string) => {
      if (onStartCourse === undefined) return
      setIdleLaunchRequested(false)
      await onStartCourse(topic)
    },
    [onStartCourse],
  )

  const totalMockBeats = player.script.beats.length
  const displayMockIndex = player.currentBeatIndex >= 0 ? player.currentBeatIndex + 1 : 0
  const canStepPrev = player.currentBeatIndex > 0
  const canStepNext = player.currentBeatIndex < totalMockBeats - 1

  const headerTitle = isLive && projectedView !== null
    ? (projectedView.title.length > 0 ? projectedView.title : t('tab.title'))
    : player.script.title
  const headerSubtitle = isLive && projectedView !== null
    ? projectedView.subtitle
    : player.script.subtitle
  const titleTooltip = headerSubtitle.length > 0
    ? `${headerTitle} · ${headerSubtitle}`
    : headerTitle

  const mathSteps = isLive && projectedView !== null ? projectedView.mathSteps : player.mathSteps
  const highlightedMathStepId = isLive && projectedView !== null
    ? projectedView.highlightedMathStepId
    : player.highlightedMathStepId
  const codeFiles = isLive && projectedView !== null ? projectedView.codeFiles : player.codeFiles
  const activeCodeFile = isLive && projectedView !== null
    ? projectedView.activeCodeFile
    : player.activeCodeFile
  const latestCodePatch = isLive && projectedView !== null
    ? projectedView.latestCodePatch
    : player.latestCodePatch
  const sim = isLive && projectedView !== null ? projectedView.sim : player.sim
  const simParams = isLive && projectedView !== null ? projectedView.simParams : player.simParams

  const codeFileCount = Object.keys(codeFiles).length
  const hasMath = mathSteps.length > 0
  const hasCode = codeFileCount > 0
  const hasSim = sim !== null
  const populatedCount = Number(hasMath) + Number(hasCode) + Number(hasSim)

  // Primary visual anchor for asymmetric 3-pane Split layout (Sim gets the 56% left stage by default).
  const primarySplitPane: CoursePane = hasSim ? 'sim' : activePane

  const simSnapshotSummary = useMemo(() => {
    const entries: string[] = []
    for (const [key, value] of Object.entries(simParams)) {
      entries.push(`${key}=${String(value)}`)
    }
    for (const [key, value] of Object.entries(liveSimReadouts)) {
      if (!(key in simParams)) entries.push(`${key}=${String(value)}`)
    }
    return entries.join(', ')
  }, [simParams, liveSimReadouts])

  const activeCheckpoint = isLive ? (projectedView?.activeCheckpoint ?? null) : null
  const activeQaOpen = (isLive && projectedView?.qa !== null && projectedView?.qa !== undefined)
    || (isMock && player.activeQa !== null)

  const captionScript = isLive && projectedView !== null
    ? (projectedView.latestBeat?.spokenScript ?? null)
    : (player.currentBeat?.spokenScript ?? null)

  // Reset expanded caption when beat changes so the dock stays compact.
  useEffect(() => {
    setCaptionExpanded(false)
  }, [captionScript])

  const browserSpeechAvailable = typeof globalThis.window !== 'undefined'
    && (globalThis.window as { speechSynthesis?: SpeechSynthesis }).speechSynthesis !== undefined
    && typeof globalThis.SpeechSynthesisUtterance !== 'undefined'

  const liveDisplayedBackend = resolveDisplayedTtsBackend({
    voiceEnabled,
    autoplaySilentFallback: audioOutputSnapshot.autoplayState === 'silent-fallback',
    activeBackend: liveTtsSnapshot.activeBackend,
    hostTtsStatus,
    primaryBackendAvailable: ttsBackend?.kind === 'host-text-to-speech' && ttsBackend.isAvailable(),
    browserSpeechAvailable,
  })
  const liveBackendLabelKey = audioBackendLocaleKey(liveDisplayedBackend) ?? 'stage.audioBackendSilent'
  const activeEngineLabel = isLive
    ? t(liveBackendLabelKey)
    : t(audioBackendLocaleKey(ttsSnapshot.activeBackend) ?? (voiceEnabled ? 'stage.audioBackendSpeech' : 'stage.audioBackendSilent'))

  const handleReplayCurrentBeat = useCallback(() => {
    void resolvedAudioOutput.unlock()
    liveBufferRef.current?.replayCurrentBeat()
  }, [resolvedAudioOutput])

  const handleDockRaiseHand = useCallback(() => {
    if (activePane === 'math' && mathSteps.length > 0) {
      const target = mathSteps.find(step => step.stepId === highlightedMathStepId)
        ?? mathSteps[mathSteps.length - 1]
      if (target !== undefined) {
        handleAskStep(target)
        return
      }
    }
    if (activePane === 'code' && activeCodeFile !== null) {
      const file = codeFiles[activeCodeFile]
      if (file !== undefined) {
        const lineNo = file.highlightLines[0] ?? 1
        const lineText = file.content.split('\n')[lineNo - 1] ?? ''
        handleAskLine(file.filePath, lineNo, lineText)
        return
      }
    }
    if (activePane === 'sim' && sim !== null) {
      handleAskSim(sim, liveSimReadouts)
      return
    }
    const fallbackExcerpt = captionScript ?? headerTitle
    triggerRaiseHand({ pane: activePane, excerpt: fallbackExcerpt }, fallbackExcerpt)
  }, [
    activePane,
    mathSteps,
    highlightedMathStepId,
    handleAskStep,
    activeCodeFile,
    codeFiles,
    handleAskLine,
    sim,
    liveSimReadouts,
    handleAskSim,
    captionScript,
    headerTitle,
    triggerRaiseHand,
  ])

  const isPlanning = isLive && projectedView !== null && projectedView.phase === 'PLANNING'
  const showLayoutToggle = !isPlanning && populatedCount >= 2

  const headerDotState: StateDotState = isLive && projectedView !== null
    ? phaseDotState(projectedView.phase)
    : 'done'

  const moreMenuItems = useMemo<readonly MenuEntry[]>(() => {
    const entries: MenuEntry[] = [
      {
        type: 'label',
        id: 'engine-status',
        text: t('stage.audioEngineLabel', { engine: activeEngineLabel }),
      },
    ]
    if (isLive && hostTtsStatus?.state === 'sign-in-required' && onSignInForTts !== undefined) {
      entries.push({
        id: 'tts-signin',
        label: t('stage.ttsSignInRequired'),
        icon: <IconUserOutlineRegular size={16} />,
      })
    }
    entries.push({ type: 'separator', id: 'sep-mode' })
    if (isLive) {
      entries.push({
        id: 'switch-mock',
        label: t('stage.switchToMock'),
        icon: <IconPlayOutlineRegular size={16} />,
      })
      if (projectedView?.phase === 'IDLE' && onStartCourse !== undefined) {
        entries.push({
          id: 'new-course',
          label: t('stage.newCourse'),
          icon: <IconSparkleRegular size={16} />,
        })
      }
      if (projectedView !== null && projectedView.phase !== 'IDLE' && onAbortCourse !== undefined) {
        entries.push({ type: 'separator', id: 'sep-danger' })
        entries.push({
          id: 'abort-course',
          label: t('stage.abortCourse'),
          icon: <IconCloseOutlineRegular size={16} />,
          danger: true,
        })
      }
    } else {
      if (backendActive) {
        entries.push({
          id: 'switch-live',
          label: t('stage.switchToLive'),
          icon: <IconSparkleRegular size={16} />,
        })
      } else {
        entries.push({
          id: 'exit-demo',
          label: t('stage.exitDemo'),
          icon: <IconChevronLeftOutlineRegular size={16} />,
        })
      }
    }
    return entries
  }, [
    t,
    activeEngineLabel,
    isLive,
    hostTtsStatus?.state,
    onSignInForTts,
    projectedView,
    onStartCourse,
    onAbortCourse,
    backendActive,
  ])

  const handleMoreMenuSelect = useCallback((id: string) => {
    setMoreMenuOpen(false)
    if (id === 'tts-signin') {
      onSignInForTts?.()
    } else if (id === 'switch-mock') {
      handleEnterDemo()
    } else if (id === 'switch-live') {
      handleReturnToLive()
    } else if (id === 'exit-demo') {
      handleExitDemo()
    } else if (id === 'new-course') {
      setIdleLaunchRequested(true)
    } else if (id === 'abort-course') {
      void onAbortCourse?.()
    }
  }, [onSignInForTts, handleEnterDemo, handleReturnToLive, handleExitDemo, onAbortCourse])

  const handleCloseMoreMenu = useCallback(() => {
    setMoreMenuOpen(false)
  }, [])

  const handleRequestIdleLaunch = useCallback(() => {
    setIdleLaunchRequested(true)
  }, [])

  const layoutOptions = useMemo(
    () => [
      { value: 'tabs' as const, label: t('stage.layoutTabs') },
      { value: 'split' as const, label: t('stage.layoutSplit') },
    ],
    [t],
  )

  const paneTabs = useMemo(
    () => [
      {
        id: 'math' as const,
        label: t('stage.paneMath'),
        count: mathSteps.length,
        populated: hasMath,
        icon: <IconSparkleRegular size={14} />,
      },
      {
        id: 'code' as const,
        label: t('stage.paneCode'),
        count: codeFileCount,
        populated: hasCode,
        icon: <IconCodeOutlineRegular size={14} />,
      },
      {
        id: 'sim' as const,
        label: t('stage.paneSim'),
        count: 0,
        populated: hasSim,
        icon: <IconGaugeOutlineRegular size={14} />,
      },
    ],
    [t, mathSteps.length, hasMath, codeFileCount, hasCode, hasSim],
  )

  // Live vs Mock progress metrics for the segmented beat progress track.
  const liveCurrentCount = isLive && projectedView !== null
    ? (liveBufferSnapshot.totalFrames > 0 ? liveBufferSnapshot.displayIndex + 1 : projectedView.beats.length)
    : 0
  const liveDeliveredTotal = isLive && projectedView !== null
    ? Math.max(liveBufferSnapshot.totalFrames, projectedView.beats.length)
    : 0
  const livePlannedTotal = isLive && projectedView !== null
    ? Math.max(projectedView.plannedBeatsCount ?? 0, liveDeliveredTotal)
    : 0

  const segmentTotal = isLive ? livePlannedTotal : totalMockBeats
  const segmentActiveIndex = isLive ? liveCurrentCount - 1 : player.currentBeatIndex
  const segmentDeliveredCount = isLive ? liveDeliveredTotal : totalMockBeats

  // Decide pane visibility while preserving mounted DOM identity for CodeMirror & Sim iframe.
  const showMath = activeLayoutMode === 'split'
    ? (populatedCount === 0 ? activePane === 'math' : hasMath)
    : activePane === 'math'
  const showCode = activeLayoutMode === 'split'
    ? (populatedCount === 0 ? activePane === 'code' : hasCode)
    : activePane === 'code'
  const showSim = activeLayoutMode === 'split'
    ? (populatedCount === 0 ? activePane === 'sim' : hasSim)
    : activePane === 'sim'

  const voiceTooltip = t('stage.voiceToggleTooltip', {
    state: voiceEnabled ? t('stage.voiceOn') : t('stage.voiceOff'),
    engine: activeEngineLabel,
  })

  if (isIdleHero) {
    return (
      <div
        ref={rootRef}
        className={css.root}
        data-testid="course-stage-root"
        data-stage-source="idle"
        data-course-phase="IDLE"
      >
        {remoteError !== null && remoteError.length > 0 && (
          <div className={css.errorBanner} role="alert" data-testid="course-remote-error">
            <span>{t('stage.remoteActionError', { message: remoteError })}</span>
            {onDismissRemoteError !== undefined && (
              <button
                type="button"
                className={css.iconBtn}
                aria-label={t('stage.qaDismiss')}
                onClick={onDismissRemoteError}
              >
                <IconCloseOutlineRegular size={14} />
              </button>
            )}
          </div>
        )}
        <CourseIdleHero
          onStartCourse={onStartCourse === undefined ? undefined : handleStartFromIdle}
          onOpenDemo={handleEnterDemo}
          completedSummary={projection?.lastSummary ?? null}
          t={t}
        />
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      className={css.root}
      data-testid="course-stage-root"
      data-stage-source={isLive ? 'live' : 'mock'}
      data-course-phase={isLive && projectedView !== null ? projectedView.phase : 'TEACHING'}
    >
      <header className={css.topBar}>
        <div className={css.topLeft}>
          <StateDot state={headerDotState} size={headerDotState === 'ongoing' ? 14 : 8} />
          <Tooltip
            label={titleTooltip}
            side="bottom"
            portal
            onlyWhenClipped={headerSubtitle.length === 0}
          >
            <h2 className={css.courseTitle}>{headerTitle}</h2>
          </Tooltip>
          {isMock && <Tag tone="info">{t('stage.mockBadge')}</Tag>}
        </div>

        <div className={css.topRight}>
          {showLayoutToggle && (
            <SegmentedControl
              id="course-stage-layout"
              value={activeLayoutMode}
              options={layoutOptions}
              onChange={handleSetLayoutMode}
              label={t('stage.layoutSwitcher')}
              className={css.layoutControl}
            />
          )}

          <Menu
            open={moreMenuOpen}
            onClose={handleCloseMoreMenu}
            align="end"
            side="bottom"
            portal
            items={moreMenuItems}
            onSelect={handleMoreMenuSelect}
            anchor={(
              <Tooltip label={t('stage.moreActions')} side="bottom" portal disabled={moreMenuOpen}>
                <button
                  type="button"
                  className={css.iconBtn}
                  aria-label={t('stage.moreActions')}
                  aria-haspopup="menu"
                  aria-expanded={moreMenuOpen}
                  data-testid="course-more-menu-button"
                  onClick={() => { setMoreMenuOpen(prev => !prev) }}
                >
                  <IconEllipsisOutlineRegular size={16} />
                </button>
              </Tooltip>
            )}
          />
        </div>
      </header>

      {remoteError !== null && remoteError.length > 0 && (
        <div className={css.errorBanner} role="alert" data-testid="course-remote-error">
          <span className={css.bannerText}>{t('stage.remoteActionError', { message: remoteError })}</span>
          {onDismissRemoteError !== undefined && (
            <button
              type="button"
              className={css.iconBtn}
              aria-label={t('stage.qaDismiss')}
              onClick={onDismissRemoteError}
            >
              <IconCloseOutlineRegular size={14} />
            </button>
          )}
        </div>
      )}

      {isLive && projectedView !== null && projectedView.phase === 'IDLE' && projectedView.lastSummary !== null && (
        <div className={css.infoBanner} role="status">
          <div className={css.infoBannerMain}>
            <StateDot state="done" size={8} />
            <span>{t('stage.completedNotice', { summary: projectedView.lastSummary })}</span>
          </div>
          {onStartCourse !== undefined && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleRequestIdleLaunch}
            >
              {t('stage.newCourse')}
            </Button>
          )}
        </div>
      )}

      {isLive && projectedView?.qa === null && raisedQuestion !== null && (
        <div className={css.qaNoticeBanner} role="status">
          <span className={css.bannerText}>
            {t('stage.qaBannerTitle')} · {raisedQuestion.label}
          </span>
          <button
            type="button"
            className={css.iconBtn}
            aria-label={t('stage.qaDismiss')}
            onClick={handleDismissQa}
          >
            <IconCloseOutlineRegular size={14} />
          </button>
        </div>
      )}

      {isMock && player.lastError !== null && (
        <div className={css.errorBanner} role="alert">
          <span className={css.bannerText}>{t('stage.errorPrefix', { message: player.lastError })}</span>
        </div>
      )}

      <div className={css.stageWorkspace}>
        {isPlanning ? (
          <CoursePlanningCard
            topic={projectedView.title.length > 0 ? projectedView.title : t('tab.title')}
            goal={projection.planningGoal}
            targetLevel={projection.outline?.targetLevel ?? projection.planningTargetLevel}
            verifiedArtifacts={projection.outline?.verifiedArtifacts ?? []}
            onAbortCourse={onAbortCourse}
            t={t}
          />
        ) : (
          <>
            {activeLayoutMode === 'tabs' && (
              <div className={css.focusTabBar} role="tablist" aria-label={t('stage.paneSwitcher')}>
                {paneTabs.map((pane) => {
                  const selected = activePane === pane.id
                  return (
                    <button
                      key={pane.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      data-populated={pane.populated ? 'true' : 'false'}
                      className={clsx(
                        css.focusTab,
                        selected && css.focusTabActive,
                        !pane.populated && css.focusTabDimmed,
                      )}
                      onClick={() => { handleSelectPane(pane.id) }}
                    >
                      {pane.icon}
                      <span>{pane.label}</span>
                      {pane.count > 0 && <span className={css.focusTabCount}>{pane.count}</span>}
                    </button>
                  )
                })}
              </div>
            )}

            <div
              className={clsx(
                css.stageGrid,
                activeLayoutMode === 'split' ? css.stageSplit : css.stageFocus,
              )}
              data-populated-count={String(populatedCount)}
              data-has-sim={hasSim ? 'true' : 'false'}
            >
              <div
                className={clsx(
                  css.paneSlot,
                  !showMath && css.paneHidden,
                  activeLayoutMode === 'split' && populatedCount === 1 && hasMath && css.paneCentered,
                  activeLayoutMode === 'split' && populatedCount === 3 && primarySplitPane === 'math' && css.panePrimary,
                )}
                data-pane="math"
                hidden={!showMath}
              >
                <MathBoard
                  steps={mathSteps}
                  highlightedStepId={highlightedMathStepId}
                  onSelectStep={handleSelectMathStep}
                  onAskStep={handleAskStep}
                  t={t}
                />
              </div>

              <div
                className={clsx(
                  css.paneSlot,
                  !showCode && css.paneHidden,
                  activeLayoutMode === 'split' && populatedCount === 3 && primarySplitPane === 'code' && css.panePrimary,
                )}
                data-pane="code"
                hidden={!showCode}
              >
                <CodeStage
                  files={codeFiles}
                  activeFilePath={activeCodeFile}
                  latestPatch={latestCodePatch}
                  onSelectFile={handleSelectCodeFile}
                  onAskLine={handleAskLine}
                  t={t}
                />
              </div>

              <div
                className={clsx(
                  css.paneSlot,
                  !showSim && css.paneHidden,
                  activeLayoutMode === 'split' && populatedCount === 3 && primarySplitPane === 'sim' && css.panePrimary,
                )}
                data-pane="sim"
                hidden={!showSim}
              >
                <SimStage
                  sim={sim}
                  params={simParams}
                  theme={theme}
                  onParamsChange={handleSimParamsChange}
                  onAskSim={handleAskSim}
                  onReadoutsChange={setLiveSimReadouts}
                  t={t}
                />
              </div>
            </div>

            {activeCheckpoint !== null && (
              <CourseCheckpointCard
                checkpoint={activeCheckpoint}
                simSnapshotSummary={simSnapshotSummary}
                onSubmitCheckpoint={onSubmitCheckpoint}
                onSkipCheckpoint={onSkipCheckpoint}
                t={t}
              />
            )}

            {isLive && projectedView?.qa !== null && projectedView?.qa !== undefined && (
              <QaOverlay
                qaSessionId={projectedView.qa.qaSessionId}
                contextTitle={projectedView.qa.anchor.refId ?? projectedView.qa.anchor.pane}
                serializedContext={projectedView.qa.serializedContext ?? projectedView.qa.anchor.excerpt ?? ''}
                question={projectedView.qa.question}
                answerStatus={projectedView.qa.answerStatus}
                answerText={projectedView.qa.answerText}
                resumeBeatLabel={projectedView.qa.resumeCursor.beatId ?? t('stage.phaseTeaching')}
                liveSession={liveQaHost}
                onBackToClass={handleBackToClass}
                t={t}
              />
            )}

            {isMock && player.activeQa !== null && (
              <QaOverlay
                qaSessionId={player.activeQa.qaSessionId}
                contextTitle={player.activeQa.serialized.title}
                serializedContext={player.activeQa.serialized.promptBlock}
                question={player.activeQa.question}
                answerStatus={player.activeQa.answerStatus}
                answerText={player.activeQa.answerText}
                resumeBeatLabel={player.activeQa.resumeCursor.beatId ?? t('stage.beatProgress', {
                  current: String(player.activeQa.resumeCursor.beatIndex + 1),
                  total: String(totalMockBeats),
                })}
                onSubmitQuestion={handleSubmitMockQaFollowup}
                onBackToClass={handleBackToClass}
                t={t}
              />
            )}
          </>
        )}
      </div>

      {!isPlanning && (
        <footer className={css.stageDock}>
          {audioOutputSnapshot.autoplayState === 'blocked' && (
            <div className={css.dockNotice} role="alert" data-testid="course-autoplay-banner">
              <span className={css.dockNoticeText}>{t('stage.autoplayBlocked')}</span>
              <div className={css.dockNoticeActions}>
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="course-autoplay-unlock"
                  onClick={handleUnlockAutoplay}
                >
                  {t('stage.autoplayUnlock')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="course-autoplay-silent"
                  onClick={handleChooseSilentAutoplay}
                >
                  {t('stage.autoplayUseSilent')}
                </Button>
              </div>
            </div>
          )}

          {isLive && voiceEnabled && hostTtsStatus?.state === 'sign-in-required' && (
            <div className={css.dockNotice} role="status">
              <span className={css.dockNoticeText} data-testid="course-tts-signin-notice">
                {t('stage.ttsSignInRequired')}
              </span>
              {onSignInForTts !== undefined && (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="course-tts-signin-button"
                  onClick={onSignInForTts}
                >
                  {t('stage.ttsSignInAction')}
                </Button>
              )}
            </div>
          )}

          {isLive && voiceEnabled && hostTtsStatus?.state === 'unavailable' && (
            <div className={css.dockNotice} role="status">
              <span className={css.dockNoticeText} data-testid="course-tts-unavailable-notice">
                {t('stage.ttsUnavailableFallback')}
              </span>
            </div>
          )}

          {captionScript !== null && (
            <div className={css.captionRow}>
              <button
                type="button"
                className={css.captionToggle}
                aria-expanded={captionExpanded}
                aria-label={captionExpanded ? t('stage.captionCollapse') : t('stage.captionExpand')}
                onClick={() => { setCaptionExpanded(prev => !prev) }}
              >
                <StateDot
                  state={
                    (isLive ? liveTtsSnapshot.status === 'playing' : player.isPlaying)
                      ? 'done'
                      : 'idle'
                  }
                  size={7}
                  className={css.captionDot}
                />
                <span className={clsx(css.captionText, !captionExpanded && css.captionClamped)}>
                  {captionScript}
                </span>
                {captionExpanded
                  ? <IconChevronDownOutlineRegular size={14} className={css.captionChevron} />
                  : <IconChevronUpOutlineRegular size={14} className={css.captionChevron} />}
              </button>
            </div>
          )}

          <div className={css.dockControls}>
            <div className={css.dockLeft}>
              {isLive ? (
                <>
                  {liveBufferSnapshot.totalFrames > 0
                    && liveBufferSnapshot.pauseReason !== 'qa'
                    && liveBufferSnapshot.pauseReason !== 'qa-pending' && (
                    <>
                      <Tooltip
                        label={liveBufferSnapshot.paused ? t('stage.play') : t('stage.pause')}
                        side="top"
                        portal
                      >
                        <button
                          type="button"
                          className={css.iconBtn}
                          aria-label={liveBufferSnapshot.paused ? t('stage.play') : t('stage.pause')}
                          data-testid="course-live-pause-toggle"
                          onClick={() => liveBufferRef.current?.toggleManualPause()}
                        >
                          {liveBufferSnapshot.paused
                            ? <IconPlayOutlineRegular size={15} />
                            : <IconPauseOutlineRegular size={15} />}
                        </button>
                      </Tooltip>

                      <Tooltip label={t('stage.replayBeat')} side="top" portal>
                        <button
                          type="button"
                          className={css.iconBtn}
                          aria-label={t('stage.replayBeat')}
                          data-testid="course-replay-beat"
                          onClick={handleReplayCurrentBeat}
                        >
                          <IconRefreshOutlineRegular size={14} />
                        </button>
                      </Tooltip>
                    </>
                  )}
                </>
              ) : (
                <>
                  <Tooltip label={t('stage.prevBeat')} side="top" portal>
                    <button
                      type="button"
                      className={css.iconBtn}
                      aria-label={t('stage.prevBeat')}
                      disabled={!canStepPrev}
                      onClick={() => {
                        ttsQueueRef.current?.stop()
                        setPlayer(prev => stepBeatBackward(prev))
                      }}
                    >
                      <IconChevronLeftOutlineRegular size={15} />
                    </button>
                  </Tooltip>

                  <Tooltip label={player.isPlaying ? t('stage.pause') : t('stage.play')} side="top" portal>
                    <button
                      type="button"
                      className={clsx(css.iconBtn, css.playBtn)}
                      aria-label={player.isPlaying ? t('stage.pause') : t('stage.play')}
                      disabled={totalMockBeats === 0}
                      onClick={() => {
                        if (!player.isPlaying) void resolvedAudioOutput.unlock()
                        setPlayer(prev => toggleBeatPlayback(prev))
                      }}
                    >
                      {player.isPlaying
                        ? <IconPauseOutlineRegular size={15} />
                        : <IconPlayOutlineRegular size={15} />}
                    </button>
                  </Tooltip>

                  <Tooltip label={t('stage.nextBeat')} side="top" portal>
                    <button
                      type="button"
                      className={css.iconBtn}
                      aria-label={t('stage.nextBeat')}
                      disabled={!canStepNext}
                      onClick={() => {
                        ttsQueueRef.current?.stop()
                        setPlayer(prev => stepBeatForward(prev))
                      }}
                    >
                      <IconChevronRightOutlineRegular size={15} />
                    </button>
                  </Tooltip>

                  <Tooltip label={t('stage.reset')} side="top" portal>
                    <button
                      type="button"
                      className={css.iconBtn}
                      aria-label={t('stage.reset')}
                      onClick={() => {
                        ttsQueueRef.current?.stop()
                        setPlayer(prev => resetBeatPlayer(prev))
                      }}
                    >
                      <IconRefreshOutlineRegular size={14} />
                    </button>
                  </Tooltip>
                </>
              )}
            </div>

            <div className={css.dockCenter}>
              {segmentTotal > 0 && (
                <div className={css.progressTrack} aria-hidden={isLive}>
                  {Array.from({ length: segmentTotal }, (_, idx) => {
                    const segState = idx < segmentActiveIndex
                      ? 'played'
                      : idx === segmentActiveIndex
                        ? 'active'
                        : idx < segmentDeliveredCount
                          ? 'buffered'
                          : 'upcoming'
                    if (isMock) {
                      return (
                        <Tooltip key={idx} label={t('stage.beatSegment', { index: String(idx + 1) })} side="top" portal>
                          <button
                            type="button"
                            className={css.progressSegmentBtn}
                            data-segment-state={segState}
                            aria-label={t('stage.beatSegment', { index: String(idx + 1) })}
                            onClick={() => {
                              ttsQueueRef.current?.stop()
                              setPlayer(prev => ({ ...seekBeat(prev, idx), isPlaying: false }))
                            }}
                          />
                        </Tooltip>
                      )
                    }
                    return (
                      <span
                        key={idx}
                        className={css.progressSegment}
                        data-segment-state={segState}
                      />
                    )
                  })}
                </div>
              )}

              {isLive && projectedView !== null ? (
                <span className={css.progressLabel} data-testid="course-live-beat-progress">
                  {projectedView.plannedBeatsCount !== null
                    ? t('stage.liveBeatProgress', {
                      count: String(liveCurrentCount),
                      total: String(projectedView.plannedBeatsCount),
                    })
                    : t('stage.liveBeatCount', {
                      count: String(liveCurrentCount),
                    })}
                </span>
              ) : (
                <span className={css.progressLabel}>
                  {t('stage.beatProgress', {
                    current: String(displayMockIndex),
                    total: String(totalMockBeats),
                  })}
                </span>
              )}

              {isLive && liveBufferSnapshot.isBehindLatest && (
                <div className={css.behindGroup}>
                  <span className={css.behindCount} data-testid="course-live-buffered-badge">
                    {t('stage.liveBufferedBehind', { count: String(liveBufferSnapshot.bufferedBehindCount) })}
                  </span>
                  <button
                    type="button"
                    className={css.jumpLatestButton}
                    data-testid="course-jump-to-latest"
                    onClick={() => liveBufferRef.current?.jumpToLatest()}
                  >
                    {t('stage.jumpToLatest')}
                  </button>
                </div>
              )}
            </div>

            <div className={css.dockRight}>
              <Tooltip label={voiceTooltip} side="top" portal>
                <button
                  type="button"
                  className={clsx(css.iconBtn, !voiceEnabled && css.voiceMuted)}
                  aria-pressed={voiceEnabled}
                  aria-label={voiceEnabled ? t('stage.voiceOn') : t('stage.voiceOff')}
                  onClick={handleToggleVoice}
                >
                  <IconSpeakerOutlineRegular size={15} />
                  {isLive && (
                    <span
                      className={css.srOnly}
                      data-testid="course-tts-backend-badge"
                      data-tts-backend={liveDisplayedBackend}
                    >
                      {t(liveBackendLabelKey)}
                    </span>
                  )}
                </button>
              </Tooltip>

              <button
                type="button"
                className={css.raiseHandBtn}
                disabled={activeQaOpen}
                onClick={handleDockRaiseHand}
              >
                <IconQuestionOutlineRegular size={14} />
                <span>{t('stage.raiseHand')}</span>
              </button>
            </div>
          </div>
        </footer>
      )}
    </div>
  )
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
  SessionProvider,
  renderSlot,
  courseActions,
  retainQaSession,
  audioOutput,
  ttsStatus,
  accountSignInAvailable,
  openAccountSignIn,
  t,
}: CourseStageTabProps): ReactNode {
  const projection = useProjection('course')
  const activeTheme = typeof useTheme === 'function' ? useTheme(s => s.active) : undefined
  const [remoteError, setRemoteError] = useState<string | null>(null)
  const [hostTtsStatus, setHostTtsStatus] = useState<CourseTtsStatus | undefined>(
    () => ttsStatus?.getSnapshot(),
  )
  const [canOpenSignIn, setCanOpenSignIn] = useState<boolean>(
    () => accountSignInAvailable?.getSnapshot() ?? false,
  )
  const raiseHandAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (ttsStatus === undefined) {
      setHostTtsStatus(undefined)
      return
    }
    setHostTtsStatus(ttsStatus.getSnapshot())
    return ttsStatus.subscribe(() => {
      setHostTtsStatus(ttsStatus.getSnapshot())
    })
  }, [ttsStatus])

  useEffect(() => {
    if (accountSignInAvailable === undefined) {
      setCanOpenSignIn(false)
      return
    }
    setCanOpenSignIn(accountSignInAvailable.getSnapshot())
    return accountSignInAvailable.subscribe(() => {
      setCanOpenSignIn(accountSignInAvailable.getSnapshot())
    })
  }, [accountSignInAvailable])

  useEffect(() => () => {
    raiseHandAbortRef.current?.abort()
    raiseHandAbortRef.current = null
  }, [])

  const handleStartCourse = useCallback(
    async (topic: string) => {
      if (courseActions === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.startCourse({ topic })
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions],
  )

  const handleAbortCourse = useCallback(
    async () => {
      if (courseActions === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.abortCourse(t('stage.abortConfirm'))
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions, t],
  )

  const handleRaiseHand = useCallback(
    async (
      anchor: QaAnchor,
      detail?: {
        readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>
        readonly audioOffsetMs: number
      },
    ): Promise<boolean> => {
      if (courseActions === undefined) return false
      setRemoteError(null)
      raiseHandAbortRef.current?.abort()
      const controller = new AbortController()
      raiseHandAbortRef.current = controller
      try {
        const result = await courseActions.raiseHand(
          {
            anchor: toRemoteQaAnchor(anchor),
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
    },
    [courseActions],
  )

  const handleResumeFromQa = useCallback(
    async (qaSessionId: string, summaryNote?: string) => {
      if (courseActions === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.resumeFromQa(qaSessionId as SessionId, summaryNote)
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions],
  )

  const handleSubmitCheckpoint = useCallback(
    async (checkpointId: string, answer: string, elapsedMs: number) => {
      if (courseActions === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.submitCheckpoint(checkpointId, answer, elapsedMs)
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions],
  )

  const handleSkipCheckpoint = useCallback(
    async (checkpointId: string) => {
      if (courseActions === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.skipCheckpoint(checkpointId)
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions],
  )

  const liveQaHost = useMemo<LiveQaHost | undefined>(() => {
    if (retainQaSession === undefined) {
      return undefined
    }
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

  return (
    <CourseStageView
      projection={projection}
      theme={activeTheme}
      ttsBackend={liveTtsBackend}
      audioOutput={audioOutput}
      hostTtsStatus={hostTtsStatus}
      onSignInForTts={canOpenSignIn ? openAccountSignIn : undefined}
      onStartCourse={courseActions === undefined ? undefined : handleStartCourse}
      onAbortCourse={courseActions === undefined ? undefined : handleAbortCourse}
      onRaiseHand={courseActions === undefined ? undefined : handleRaiseHand}
      onResumeFromQa={courseActions === undefined ? undefined : handleResumeFromQa}
      onSubmitCheckpoint={courseActions === undefined ? undefined : handleSubmitCheckpoint}
      onSkipCheckpoint={courseActions === undefined ? undefined : handleSkipCheckpoint}
      liveQaHost={liveQaHost}
      remoteError={remoteError}
      onDismissRemoteError={handleDismissRemoteError}
      t={t}
    />
  )
}
