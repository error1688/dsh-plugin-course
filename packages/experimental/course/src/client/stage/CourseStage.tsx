/**
 * Three-in-one Interactive Course Stage shell: subscribes to Host `CourseService`
 * Session Projections (`useProjection('course')`) so backend tool calls
 * (`math_append_step`, `code_apply_patch`, `stage_mount_sim`, `speak_beat`,
 * `checkpoint_prompt`) drive Math Board, Code Stage, and Interactive Sim live,
 * with the local Mock Course Beat Player retained as an automatic fallback and
 * explicit demo switch when no backend course is active.
 * @module @deepseek-ai/dsh-course/client/stage/CourseStage
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {
  InjectFace,
  PropsLocale,
  PropsRenderSlots,
  PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  CheckpointKind,
  CoursePane,
  CoursePhase,
  CourseRemoteQaAnchor,
  CourseState,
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
import type { MockCourseScript } from '../beat-player.ts'
import { buildMockQaAnswerChunks } from '../../qa-context.ts'
import type { SerializedQaContext } from '../../qa-context.ts'
import { createHostRpcTtsBackend, type TtsPlaybackEngine } from '../audio/tts-backends.ts'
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
import { SimStage } from './SimStage.tsx'
import { QaOverlay } from './QaOverlay.tsx'
import css from './CourseStage.module.css'

/** Standalone props for {@link CourseStageView}. */
export interface CourseStageViewProps extends PropsLocale<typeof NS> {
  /** Live backend projection from `useProjection('course')`; absent/null falls back to Mock mode. */
  readonly projection?: CourseState | null | undefined
  /** Initial data source preference (`'auto'` uses live projection when active, else Mock). */
  readonly initialSourcePreference?: StageSourcePreference | undefined
  /** Mock course script played in Mock mode; defaults to {@link MOCK_PENDULUM_COURSE_SCRIPT}. */
  readonly script?: MockCourseScript | undefined
  /** Optional controlled voice toggle; omit to manage voice state internally. */
  readonly voiceEnabled?: boolean | undefined
  /** Initial internal voice toggle when `voiceEnabled` is uncontrolled (defaults to `true`). */
  readonly initialVoiceEnabled?: boolean | undefined
  /** Optional callback when the user toggles voice inside the stage toolbar. */
  readonly onVoiceEnabledChange?: ((enabled: boolean) => void) | undefined
  /** Optional primary TTS backend (e.g. Host `ctx.textToSpeech` transport); falls back to browser `speechSynthesis`. */
  readonly ttsBackend?: TtsBackend | undefined
  /** Optional audio playback engine override for deterministic testing of beat queues. */
  readonly ttsPlayer?: TtsPlaybackEngine | undefined
  /** Optional external hook invoked whenever the learner clicks a math step, code line, or sim question button. */
  readonly onRaiseHand?: ((
    anchor: QaAnchor,
    detail?: {
      readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>
      readonly audioOffsetMs: number
    },
  ) => void | Promise<void>) | undefined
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

function phaseLocaleKey(phase: CoursePhase): CourseLocaleKey {
  switch (phase) {
    case 'IDLE': return 'stage.phaseIdle'
    case 'PLANNING': return 'stage.phasePlanning'
    case 'TEACHING': return 'stage.phaseTeaching'
    case 'PAUSED_QA': return 'stage.phasePausedQa'
    case 'CHECKPOINT': return 'stage.phaseCheckpoint'
  }
}

function checkpointKindLocaleKey(kind: CheckpointKind): CourseLocaleKey {
  switch (kind) {
    case 'single_choice': return 'stage.checkpointKindSingleChoice'
    case 'short_answer': return 'stage.checkpointKindShortAnswer'
    case 'predict_sim': return 'stage.checkpointKindPredictSim'
  }
}

function audioBackendLocaleKey(kind: TtsBackendKind | null): CourseLocaleKey | null {
  switch (kind) {
    case 'host-text-to-speech': return 'stage.audioBackendHost'
    case 'browser-speech-synthesis': return 'stage.audioBackendSpeech'
    case 'silent-timer': return 'stage.audioBackendSilent'
    case 'edge-tts-stub': return 'stage.audioDegraded'
    case null: return null
  }
}

/**
 * Render the three-in-one course stage from either the live Host Session
 * Projection or the local Mock Course Beat Player fallback.
 * @param props - optional backend projection, mock script, localized translator, and ask callback.
 * @returns tri-pane course stage shell.
 */
export function CourseStageView({
  projection = null,
  initialSourcePreference = 'auto',
  script = MOCK_PENDULUM_COURSE_SCRIPT,
  voiceEnabled: controlledVoiceEnabled,
  initialVoiceEnabled = true,
  onVoiceEnabledChange,
  ttsBackend,
  ttsPlayer,
  onRaiseHand,
  onResumeFromQa,
  onSubmitCheckpoint,
  onSkipCheckpoint,
  liveQaHost,
  remoteError = null,
  onDismissRemoteError,
  t,
}: CourseStageViewProps): ReactNode {
  const [player, setPlayer] = useState(() => createBeatPlayerState(script, true))
  const [liveUi, setLiveUi] = useState(() => createLiveStageUiState(initialSourcePreference))
  const [uncontrolledVoiceEnabled, setUncontrolledVoiceEnabled] = useState(initialVoiceEnabled)
  const [liveSimReadouts, setLiveSimReadouts] = useState<Readonly<Record<string, number | string>>>({})
  const [selectedCheckpointOption, setSelectedCheckpointOption] = useState<string | null>(null)
  const [checkpointDraft, setCheckpointDraft] = useState('')
  const [checkpointSubmitting, setCheckpointSubmitting] = useState(false)
  const checkpointOpenedAtRef = useRef<number>(Date.now())

  const voiceEnabled = controlledVoiceEnabled ?? uncontrolledVoiceEnabled
  const handleToggleVoice = useCallback(() => {
    const next = !voiceEnabled
    if (controlledVoiceEnabled === undefined) {
      setUncontrolledVoiceEnabled(next)
    }
    onVoiceEnabledChange?.(next)
  }, [voiceEnabled, controlledVoiceEnabled, onVoiceEnabledChange])

  const prevProjectionRef = useRef<CourseState | null | undefined>(null)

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
  const [liveBufferSnapshot, setLiveBufferSnapshot] = useState<LiveBeatBufferSnapshot>(() => ({
    state: createLiveBeatBufferState(),
    activeFrame: null,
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
      primaryBackend: ttsBackend ?? createHostRpcTtsBackend(),
      ...(ttsPlayer === undefined ? {} : { player: ttsPlayer }),
      voiceEnabled: initialVoiceRef.current,
      callbacks: {
        onBeatStart(index) {
          setPlayer(prev => {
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
  }, [ttsBackend, ttsPlayer])

  // Dedicated Live-mode ordered beat visual buffer (Decision 5-A) backed by its own TtsQueue.
  useEffect(() => {
    let controller: LiveBeatBufferController | null = null
    const liveQueue = new TtsQueue({
      primaryBackend: ttsBackend ?? createHostRpcTtsBackend(),
      ...(ttsPlayer === undefined ? {} : { player: ttsPlayer }),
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
    controller = new LiveBeatBufferController(liveQueue)
    liveTtsQueueRef.current = liveQueue
    liveBufferRef.current = controller
    setLiveBufferSnapshot(controller.getSnapshot())
    const unsub = controller.subscribe(() => {
      if (controller !== null) setLiveBufferSnapshot(controller.getSnapshot())
    })
    return () => {
      unsub()
      controller?.dispose()
      liveQueue.dispose()
      if (liveBufferRef.current === controller) liveBufferRef.current = null
      if (liveTtsQueueRef.current === liveQueue) liveTtsQueueRef.current = null
    }
  }, [ttsBackend, ttsPlayer])

  // Sync voice toggle into both Mock and Live TtsQueues.
  useEffect(() => {
    ttsQueueRef.current?.setVoiceEnabled(voiceEnabled)
    liveTtsQueueRef.current?.setVoiceEnabled(voiceEnabled)
  }, [voiceEnabled])

  // Sync Mock script playlist into TtsQueue and reset player on script change.
  useEffect(() => {
    setPlayer(createBeatPlayerState(script, true))
  }, [script])

  useEffect(() => {
    ttsQueueRef.current?.setBeats(
      script.beats.map(beat => ({
        beatId: beat.beatId,
        spokenScript: beat.spokenScript,
        speechRate: 1,
        pauseAfterMs: 300,
      })),
    )
  }, [script, ttsBackend])

  const backendActive = hasActiveCourseProjection(projection)
  const effectiveSource = resolveEffectiveStageSource(projection, liveUi.sourcePreference)
  const isLive = effectiveSource === 'live' && projection !== null && projection !== undefined

  // Feed incoming live Host projections into the ordered per-beat visual buffer (Decision 5-A).
  useEffect(() => {
    const controller = liveBufferRef.current
    if (controller === null) return
    if (!isLive) {
      controller.suspend()
      return
    }
    controller.ingestProjection(projection)
  }, [isLive, projection, ttsBackend, ttsPlayer])

  const effectiveLiveProjection: CourseState | null = useMemo(() => {
    if (!isLive || projection === null || projection === undefined) return null
    if (liveBufferSnapshot.effectiveProjection !== null) {
      return liveBufferSnapshot.effectiveProjection
    }
    return projection
  }, [isLive, projection, liveBufferSnapshot.effectiveProjection])

  // Track previous effective projection for +1 revision incremental CodeMirror diffing.
  const projectedView = useMemo(() => {
    if (!isLive || effectiveLiveProjection === null) return null
    return projectCourseStateToStage(effectiveLiveProjection, liveUi, prevProjectionRef.current)
  }, [isLive, effectiveLiveProjection, liveUi])

  useEffect(() => {
    prevProjectionRef.current = effectiveLiveProjection
  }, [effectiveLiveProjection])

  const activeCheckpointId = projectedView?.activeCheckpoint?.checkpointId ?? null
  useEffect(() => {
    setSelectedCheckpointOption(null)
    setCheckpointDraft('')
    setCheckpointSubmitting(false)
    checkpointOpenedAtRef.current = Date.now()
  }, [activeCheckpointId])

  // Clear ephemeral pane/step overrides when buffered live stage advances to a new pane or math step.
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

  // Align Mock playback with TtsQueue (plays beat N, prefetches N+1, advances only after N completes).
  useEffect(() => {
    const queue = ttsQueueRef.current
    if (queue === null) return
    if (isLive) {
      queue.stop()
      return
    }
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
  }, [isLive, player.isPlaying, player.currentBeatIndex])

  const mockQaTimersRef = useRef<number[]>([])
  const cancelMockQaStream = useCallback(() => {
    for (const id of mockQaTimersRef.current) {
      window.clearTimeout(id)
    }
    mockQaTimersRef.current = []
  }, [])

  useEffect(() => () => cancelMockQaStream(), [cancelMockQaStream])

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

  const activeLayoutMode = isLive ? liveUi.layoutMode : player.layoutMode
  const activePane = isLive && projectedView !== null ? projectedView.activePane : player.activePane
  const raisedQuestion = isLive ? liveUi.raisedQuestion : player.raisedQuestion

  const triggerRaiseHand = useCallback(
    (anchor: QaAnchor, label: string) => {
      // Immediately pause active voice playback AND abort any in-flight N+1 prefetch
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
      void onRaiseHand?.(anchor, {
        ...(simSnapshot !== undefined && Object.keys(simSnapshot).length > 0 ? { simParamsSnapshot: simSnapshot } : {}),
        audioOffsetMs: 0,
      })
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
    (sim: SimStageState, readouts: Readonly<Record<string, number | string>>) => {
      const summary = Object.entries(readouts)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(', ')
      const anchor: QaAnchor = {
        pane: 'sim',
        refId: sim.simId,
        excerpt: summary.length > 0 ? `${sim.title} (${summary})` : sim.title,
      }
      triggerRaiseHand(anchor, anchor.excerpt ?? sim.title)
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
    [cancelMockQaStream, isLive, projectedView?.qa?.qaSessionId, onResumeFromQa],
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

  const handleSetLayoutMode = useCallback(
    (mode: 'split' | 'tabs') => {
      setLiveUi(prev => ({ ...prev, layoutMode: mode }))
      setPlayer(prev => setStageLayoutMode(prev, mode))
    },
    [],
  )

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
      setLiveUi(prev => ({ ...prev, raisedQuestion: null }))
    } else {
      setPlayer(prev => clearStageQuestion(prev))
    }
  }, [isLive])

  const totalMockBeats = player.script.beats.length
  const displayMockIndex = player.currentBeatIndex >= 0 ? player.currentBeatIndex + 1 : 0
  const canStepPrev = player.currentBeatIndex > 0
  const canStepNext = player.currentBeatIndex < totalMockBeats - 1

  const panes: readonly { readonly id: CoursePane; readonly label: string }[] = [
    { id: 'math', label: t('stage.paneMath') },
    { id: 'code', label: t('stage.paneCode') },
    { id: 'sim', label: t('stage.paneSim') },
  ]

  const headerTitle = isLive && projectedView !== null
    ? (projectedView.title.length > 0 ? projectedView.title : t('tab.title'))
    : player.script.title
  const headerSubtitle = isLive && projectedView !== null
    ? projectedView.subtitle
    : player.script.subtitle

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
  const checkpointCanSubmit = activeCheckpoint !== null && onSubmitCheckpoint !== undefined && !checkpointSubmitting && (
    activeCheckpoint.kind === 'single_choice'
      ? selectedCheckpointOption !== null
      : checkpointDraft.trim().length > 0
  )

  const handleCheckpointSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      if (activeCheckpoint === null || onSubmitCheckpoint === undefined || checkpointSubmitting) return
      const rawAnswer = activeCheckpoint.kind === 'single_choice'
        ? (selectedCheckpointOption ?? '')
        : checkpointDraft.trim()
      if (rawAnswer.length === 0) return
      const elapsedMs = Math.max(0, Date.now() - checkpointOpenedAtRef.current)
      setCheckpointSubmitting(true)
      try {
        await onSubmitCheckpoint(activeCheckpoint.checkpointId, rawAnswer, elapsedMs)
      } finally {
        setCheckpointSubmitting(false)
      }
    },
    [activeCheckpoint, onSubmitCheckpoint, checkpointSubmitting, selectedCheckpointOption, checkpointDraft],
  )

  const handleCheckpointSkip = useCallback(async () => {
    if (activeCheckpoint === null || !activeCheckpoint.allowSkip || onSkipCheckpoint === undefined || checkpointSubmitting) {
      return
    }
    setCheckpointSubmitting(true)
    try {
      await onSkipCheckpoint(activeCheckpoint.checkpointId)
    } finally {
      setCheckpointSubmitting(false)
    }
  }, [activeCheckpoint, onSkipCheckpoint, checkpointSubmitting])

  const handleAttachSimSnapshot = useCallback(() => {
    if (simSnapshotSummary.length === 0) return
    setCheckpointDraft(prev => (prev.trim().length > 0 ? `${prev.trim()} (${simSnapshotSummary})` : simSnapshotSummary))
  }, [simSnapshotSummary])

  const captionTitle = isLive && projectedView !== null
    ? (projectedView.latestBeat?.prefetchHint ?? projectedView.latestBeat?.beatId ?? '')
    : (player.currentBeat?.title ?? '')
  const captionScript = isLive && projectedView !== null
    ? (projectedView.latestBeat?.spokenScript ?? null)
    : (player.currentBeat?.spokenScript ?? null)

  return (
    <div
      className={css.root}
      data-testid="course-stage-root"
      data-stage-source={isLive ? 'live' : 'mock'}
    >
      <header className={css.topBar}>
        <div className={css.titleRow}>
          <div>
            <h2 className={css.courseTitle}>{headerTitle}</h2>
            {headerSubtitle.length > 0 && <p className={css.courseSubtitle}>{headerSubtitle}</p>}
          </div>
          <div className={css.badgeGroup}>
            {isLive && projectedView !== null ? (
              <>
                <span className={css.liveBadge}>{t('stage.liveBadge')}</span>
                <span className={css.phaseBadge}>{t(phaseLocaleKey(projectedView.phase))}</span>
                <button
                  type="button"
                  className={css.btn}
                  onClick={() => setLiveUi(prev => ({ ...prev, sourcePreference: 'mock' }))}
                >
                  {t('stage.switchToMock')}
                </button>
              </>
            ) : (
              <>
                <span className={css.mockBadge}>{t('stage.mockBadge')}</span>
                {backendActive && (
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnPrimary}`}
                    onClick={() => setLiveUi(prev => ({ ...prev, sourcePreference: 'auto' }))}
                  >
                    {t('stage.switchToLive')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className={css.playerRow}>
          {isLive && projectedView !== null ? (
            <div className={css.playerControls}>
              <span className={css.progressPill} data-testid="course-live-beat-progress">
                {projectedView.plannedBeatsCount !== null
                  ? t('stage.liveBeatProgress', {
                      count: String(
                        liveBufferSnapshot.totalFrames > 0
                          ? liveBufferSnapshot.displayIndex + 1
                          : projectedView.beats.length,
                      ),
                      total: String(projectedView.plannedBeatsCount),
                    })
                  : t('stage.liveBeatCount', {
                      count: String(
                        liveBufferSnapshot.totalFrames > 0
                          ? liveBufferSnapshot.displayIndex + 1
                          : projectedView.beats.length,
                      ),
                    })}
              </span>
              {liveBufferSnapshot.totalFrames > 0 && liveBufferSnapshot.pauseReason !== 'qa' && liveBufferSnapshot.pauseReason !== 'qa-pending' && (
                <button
                  type="button"
                  className={css.btn}
                  data-testid="course-live-pause-toggle"
                  onClick={() => liveBufferRef.current?.toggleManualPause()}
                >
                  {liveBufferSnapshot.paused ? t('stage.play') : t('stage.pause')}
                </button>
              )}
              {liveBufferSnapshot.isBehindLatest && (
                <>
                  <span className={css.phaseBadge} data-testid="course-live-buffered-badge">
                    {t('stage.liveBufferedBehind', { count: String(liveBufferSnapshot.bufferedBehindCount) })}
                  </span>
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnPrimary}`}
                    data-testid="course-jump-to-latest"
                    onClick={() => liveBufferRef.current?.jumpToLatest()}
                  >
                    {t('stage.jumpToLatest')}
                  </button>
                </>
              )}
              <button
                type="button"
                className={voiceEnabled ? `${css.btn} ${css.btnPrimary}` : css.btn}
                aria-pressed={voiceEnabled}
                onClick={handleToggleVoice}
              >
                {voiceEnabled ? t('stage.voiceOn') : t('stage.voiceOff')}
              </button>
            </div>
          ) : (
            <div className={css.playerControls}>
              <button
                type="button"
                className={css.btn}
                disabled={!canStepPrev}
                onClick={() => {
                  ttsQueueRef.current?.stop()
                  setPlayer(prev => stepBeatBackward(prev))
                }}
              >
                {t('stage.prevBeat')}
              </button>
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                disabled={totalMockBeats === 0}
                onClick={() => setPlayer(prev => toggleBeatPlayback(prev))}
              >
                {player.isPlaying ? t('stage.pause') : t('stage.play')}
              </button>
              <button
                type="button"
                className={css.btn}
                disabled={!canStepNext}
                onClick={() => {
                  ttsQueueRef.current?.stop()
                  setPlayer(prev => stepBeatForward(prev))
                }}
              >
                {t('stage.nextBeat')}
              </button>
              <button
                type="button"
                className={css.btn}
                onClick={() => {
                  ttsQueueRef.current?.stop()
                  setPlayer(prev => resetBeatPlayer(prev))
                }}
              >
                {t('stage.reset')}
              </button>
              <button
                type="button"
                className={voiceEnabled ? `${css.btn} ${css.btnPrimary}` : css.btn}
                aria-pressed={voiceEnabled}
                onClick={handleToggleVoice}
              >
                {voiceEnabled ? t('stage.voiceOn') : t('stage.voiceOff')}
              </button>
              <span className={css.progressPill}>
                {t('stage.beatProgress', {
                  current: String(displayMockIndex),
                  total: String(totalMockBeats),
                })}
              </span>
              {ttsSnapshot.status === 'playing' && audioBackendLocaleKey(ttsSnapshot.activeBackend) !== null && (
                <span className={css.phaseBadge}>
                  {t(audioBackendLocaleKey(ttsSnapshot.activeBackend)!)}
                </span>
              )}
              {ttsSnapshot.status === 'playing' && ttsSnapshot.prefetchedIndex !== null && (
                <span className={css.phaseBadge}>
                  {ttsSnapshot.prefetchStatus === 'fetching'
                    ? t('stage.audioPrefetching', { next: String(ttsSnapshot.prefetchedIndex + 1) })
                    : t('stage.audioPrefetchReady', { next: String(ttsSnapshot.prefetchedIndex + 1) })}
                </span>
              )}
              {ttsSnapshot.degraded && (
                <span className={css.phaseBadge}>{t('stage.audioDegraded')}</span>
              )}
            </div>
          )}

          <div className={css.paneSwitcher}>
            <button
              type="button"
              className={activeLayoutMode === 'split' ? `${css.btn} ${css.btnPrimary}` : css.btn}
              onClick={() => handleSetLayoutMode('split')}
            >
              {t('stage.layoutSplit')}
            </button>
            <button
              type="button"
              className={activeLayoutMode === 'tabs' ? `${css.btn} ${css.btnPrimary}` : css.btn}
              onClick={() => handleSetLayoutMode('tabs')}
            >
              {t('stage.layoutTabs')}
            </button>
          </div>
        </div>

        {activeLayoutMode === 'tabs' && (
          <div className={css.paneSwitcher} role="tablist">
            {panes.map(pane => (
              <button
                key={pane.id}
                type="button"
                role="tab"
                aria-selected={activePane === pane.id}
                className={activePane === pane.id ? `${css.btn} ${css.btnPrimary}` : css.btn}
                onClick={() => handleSelectPane(pane.id)}
              >
                {pane.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {isLive && projectedView !== null && projectedView.phase === 'PLANNING' && (
        <div className={css.infoBanner} role="status">
          {t('stage.planningNotice', { topic: projectedView.title })}
        </div>
      )}

      {isLive && projectedView !== null && projectedView.phase === 'IDLE' && projectedView.lastSummary !== null && (
        <div className={css.infoBanner} role="status">
          {t('stage.completedNotice', { summary: projectedView.lastSummary })}
        </div>
      )}

      {captionScript !== null && (
        <div className={css.captionCard}>
          <div className={css.captionHeader}>
            <span>{t('stage.captionLabel')}</span>
            {captionTitle.length > 0 && <span>{captionTitle}</span>}
          </div>
          <p className={css.captionText}>{captionScript}</p>
        </div>
      )}

      {remoteError !== null && remoteError.length > 0 && (
        <div className={css.errorBanner} role="alert" data-testid="course-remote-error">
          <span>{t('stage.remoteActionError', { message: remoteError })}</span>
          {onDismissRemoteError !== undefined && (
            <button type="button" className={css.btn} onClick={onDismissRemoteError}>
              {t('stage.qaDismiss')}
            </button>
          )}
        </div>
      )}

      {activeCheckpoint !== null && (
        <section
          className={css.checkpointCard}
          aria-label={t('stage.phaseCheckpoint')}
          data-testid="course-checkpoint-card"
          data-checkpoint-kind={activeCheckpoint.kind}
        >
          <div className={css.checkpointHeader}>
            <span>
              {t('stage.checkpointTitle', {
                kind: t(checkpointKindLocaleKey(activeCheckpoint.kind)),
              })}
            </span>
            <span>
              {activeCheckpoint.allowSkip
                ? t('stage.checkpointAllowSkip')
                : t('stage.checkpointNoSkip')}
            </span>
          </div>
          <p className={css.checkpointQuestion}>{activeCheckpoint.question}</p>
          <form onSubmit={event => { void handleCheckpointSubmit(event) }}>
            {activeCheckpoint.kind === 'single_choice' && activeCheckpoint.options !== undefined && activeCheckpoint.options.length > 0 && (
              <div className={css.checkpointOptions} role="radiogroup" aria-label={t('stage.checkpointAnswerLabel')}>
                {activeCheckpoint.options.map((option) => {
                  const selected = selectedCheckpointOption === option.id
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={checkpointSubmitting || onSubmitCheckpoint === undefined}
                      className={selected ? `${css.checkpointOption} ${css.checkpointOptionSelected}` : css.checkpointOption}
                      onClick={() => setSelectedCheckpointOption(option.id)}
                    >
                      <span className={css.checkpointOptionId}>{option.id}.</span>
                      <span>{option.label}</span>
                    </button>
                  )
                })}
              </div>
            )}

            {activeCheckpoint.kind === 'predict_sim' && simSnapshotSummary.length > 0 && (
              <div className={css.checkpointSimBar}>
                <span>{t('stage.checkpointSimSnapshot', { snapshot: simSnapshotSummary })}</span>
                <button
                  type="button"
                  className={css.btn}
                  disabled={checkpointSubmitting}
                  onClick={handleAttachSimSnapshot}
                >
                  {t('stage.checkpointAttachSimSnapshot')}
                </button>
              </div>
            )}

            {(activeCheckpoint.kind === 'short_answer' || activeCheckpoint.kind === 'predict_sim') && (
              <textarea
                className={css.checkpointInput}
                rows={2}
                aria-label={t('stage.checkpointAnswerLabel')}
                placeholder={activeCheckpoint.kind === 'predict_sim'
                  ? t('stage.checkpointPredictPlaceholder')
                  : t('stage.checkpointShortAnswerPlaceholder')}
                value={checkpointDraft}
                disabled={checkpointSubmitting || onSubmitCheckpoint === undefined}
                onChange={event => setCheckpointDraft(event.target.value)}
              />
            )}

            <div className={css.checkpointActions}>
              <span className={css.checkpointFooter}>{t('stage.checkpointWaiting')}</span>
              {(onSubmitCheckpoint !== undefined || (activeCheckpoint.allowSkip && onSkipCheckpoint !== undefined)) && (
                <div className={css.checkpointButtons}>
                  {activeCheckpoint.allowSkip && onSkipCheckpoint !== undefined && (
                    <button
                      type="button"
                      className={css.btn}
                      disabled={checkpointSubmitting}
                      onClick={() => { void handleCheckpointSkip() }}
                    >
                      {t('stage.checkpointSkip')}
                    </button>
                  )}
                  {onSubmitCheckpoint !== undefined && (
                    <button
                      type="submit"
                      className={`${css.btn} ${css.btnPrimary}`}
                      disabled={!checkpointCanSubmit}
                    >
                      {checkpointSubmitting ? t('stage.checkpointSubmitting') : t('stage.checkpointSubmit')}
                    </button>
                  )}
                </div>
              )}
            </div>
          </form>
        </section>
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

      {!isLive && player.activeQa !== null && (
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

      {isLive && projectedView?.qa === null && raisedQuestion !== null && (
        <div className={css.qaBanner} role="status">
          <div className={css.qaBannerBody}>
            <span className={css.qaBannerTitle}>{t('stage.qaBannerTitle')}</span>
            <span className={css.qaBannerDetail}>
              [{raisedQuestion.anchor.pane}] {raisedQuestion.label}
            </span>
          </div>
          <button
            type="button"
            className={css.btn}
            onClick={handleDismissQa}
          >
            {t('stage.qaDismiss')}
          </button>
        </div>
      )}

      {!isLive && player.lastError !== null && (
        <div className={css.errorBanner} role="alert">
          {t('stage.errorPrefix', { message: player.lastError })}
        </div>
      )}

      <div className={activeLayoutMode === 'split' ? css.stageSplit : css.stageFocused}>
        {(activeLayoutMode === 'split' || activePane === 'math') && (
          <MathBoard
            steps={mathSteps}
            highlightedStepId={highlightedMathStepId}
            onSelectStep={handleSelectMathStep}
            onAskStep={handleAskStep}
            t={t}
          />
        )}

        {(activeLayoutMode === 'split' || activePane === 'code') && (
          <CodeStage
            files={codeFiles}
            activeFilePath={activeCodeFile}
            latestPatch={latestCodePatch}
            onSelectFile={handleSelectCodeFile}
            onAskLine={handleAskLine}
            t={t}
          />
        )}

        {(activeLayoutMode === 'split' || activePane === 'sim') && (
          <SimStage
            sim={sim}
            params={simParams}
            onParamsChange={handleSimParamsChange}
            onAskSim={handleAskSim}
            onReadoutsChange={setLiveSimReadouts}
            t={t}
          />
        )}
      </div>
    </div>
  )
}

/**
 * Right-Sidebar tab body registered under `sidebar.right.pane.tab` with key
 * `@deepseek-ai/dsh-course`. Subscribes to the Session's `'course'` projection
 * via `useProjection('course')`, wires live `course` Remote actions and the
 * embedded native Q&A child-session host when mounted inside DSH, and falls
 * back to the local Mock Beat Player whenever no backend course is active.
 * @param props - composed slot runtime, Session projection hook, injected remote actions, and locale props.
 * @returns three-in-one course stage tab body.
 */
export function CourseStageTab({
  useProjection,
  SessionProvider,
  renderSlot,
  courseActions,
  retainQaSession,
  t,
}: CourseStageTabProps): ReactNode {
  const projection = useProjection('course')
  const [remoteError, setRemoteError] = useState<string | null>(null)
  const raiseHandAbortRef = useRef<AbortController | null>(null)

  useEffect(() => () => {
    raiseHandAbortRef.current?.abort()
    raiseHandAbortRef.current = null
  }, [])

  const handleRaiseHand = useCallback(
    async (
      anchor: QaAnchor,
      detail?: {
        readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>
        readonly audioOffsetMs: number
      },
    ) => {
      if (courseActions === undefined) return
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
        if (!controller.signal.aborted && !result.ok) {
          setRemoteError(result.error.message)
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setRemoteError(error instanceof Error ? error.message : String(error))
        }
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
    if (retainQaSession === undefined || SessionProvider === undefined || renderSlot === undefined) {
      return undefined
    }
    return {
      retainSession: retainQaSession,
      SessionProvider,
      renderConversation: () => renderSlot(COURSE_QA_CONVERSATION_SLOT, {}),
    }
  }, [retainQaSession, SessionProvider, renderSlot])

  return (
    <CourseStageView
      projection={projection}
      onRaiseHand={courseActions === undefined ? undefined : handleRaiseHand}
      onResumeFromQa={courseActions === undefined ? undefined : handleResumeFromQa}
      onSubmitCheckpoint={courseActions === undefined ? undefined : handleSubmitCheckpoint}
      onSkipCheckpoint={courseActions === undefined ? undefined : handleSkipCheckpoint}
      liveQaHost={liveQaHost}
      remoteError={remoteError}
      onDismissRemoteError={() => setRemoteError(null)}
      t={t}
    />
  )
}
