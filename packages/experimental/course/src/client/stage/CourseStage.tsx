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
import type { KeyboardEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconChevronUpOutlineRegular,
  IconChecklistOutlineRegular,
  IconCloseOutlineRegular,
  IconCodeOutlineRegular,
  IconDeliverDocRegular,
  IconDownloadOutlineRegular,
  IconEllipsisOutlineRegular,
  IconFullscreenOutlineRegular,
  IconGaugeOutlineRegular,
  IconLayersOutlineRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconQuestionOutlineRegular,
  IconRefreshOutlineRegular,
  IconShareOutlineRegular,
  IconSparkleRegular,
  IconSpeakerOutlineRegular,
  IconUserOutlineRegular,
  IconWindowOutlineRegular,
  Menu,
  type MenuEntry,
  SegmentedControl,
  StateDot,
  type StateDotState,
  Tag,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  CourseCoStudyShareInfo,
  CourseCoStudyStatus,
  CourseExportFormat,
  CourseExportValue,
  CourseHistoricalSnapshot,
  CourseLibraryEntry,
  CourseNudgeStalledValue,
  CourseOutlineChapter,
  CoursePane,
  CourseStageViewMode,
  CourseState,
  CourseSteeringSignal,
  CourseSttStatus,
  CourseTtsStatus,
  MathStep,
  PedagogyMode,
  QaAnchor,
  SimParamValue,
  SimStageState,
  StageLayout,
} from '../../types.ts'
import { buildCourseExportArtifact, type CourseStudyCard } from '../../export.ts'
import { createInitialCourseState } from '../../state-machine.ts'
import {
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
  type TtsPlaybackEngine,
} from '../audio/tts-backends.ts'
import {
  CourseAudioOutput,
  type CourseAudioOutputSnapshot,
} from '../audio/pcm-stream-player.ts'
import {
  CourseAudioPreferencesStore,
  type CourseAudioPreferences,
} from '../audio/audio-preferences.ts'
import { COURSE_PLAYBACK_RATES, type CoursePlaybackRate } from '../audio/wsola.ts'
import { TtsQueue } from '../audio/tts-queue.ts'
import type { TtsQueueSnapshot } from '../audio/tts-queue.ts'
import type { TtsBackend } from '../../tts-types.ts'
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
import type { CourseStageTabParams } from '../course-tab-definition.ts'
import type { NS } from '../locales.ts'
import type { LiveQaHost } from '../qa-live-session.ts'
import { MathBoard } from './MathBoard.tsx'
import { CodeStage } from './CodeStage.tsx'
import { CourseMultiView } from './CourseMultiView.tsx'
import type { CourseVoiceTranscriber } from './CourseVoiceButton.tsx'
import { DynamicStageSurface, resolveDynamicStageLayout } from './DynamicStageSurface.tsx'
import { SimStage, type SimHostTheme } from './SimStage.tsx'
import { QaOverlay } from './QaOverlay.tsx'
import {
  CourseCheckpointCard,
  CourseCoStudySharePopover,
  CourseIdleHero,
  CoursePlanningCard,
  CourseRaiseHandPopover,
  CourseStalledCard,
  CourseTranscriptDrawer,
  type CourseCoStudyShareOptions,
  type CourseStartPreferences,
  type TranscriptBeatItem,
} from './CoursePanels.tsx'
import { formatSimAskExcerpt, type CourseStageSurfaceCallbacks } from './stage-shared.ts'
import {
  audioBackendLocaleKey,
  isEditableShortcutTarget,
  PEDAGOGY_MODES,
  pedagogyModeLabelKey,
  phaseDotState,
  resolveDisplayedTtsBackend,
  STAGE_VIEW_TABS,
  STEERING_SIGNALS,
  triggerBrowserDownload,
} from './stage-helpers.ts'
export { resolveDisplayedTtsBackend } from './stage-helpers.ts'
import css from './CourseStage.module.css'

/** Container width breakpoint (px) below which the stage defaults to single-pane Focus mode. */
const NARROW_STAGE_BREAKPOINT_PX = 640

/** Default idle grace window (ms) before a `TEACHING` course with 0 beats shows the stalled recovery card. */
const DEFAULT_STALLED_GRACE_MS = 6_000

const HISTORICAL_VIEW_TABS: readonly { readonly id: Exclude<CourseStageViewMode, 'theater'>; readonly labelKey: (typeof STAGE_VIEW_TABS)[number]['labelKey'] }[] = [
  { id: 'notes', labelKey: 'view.notes' },
  { id: 'mindmap', labelKey: 'view.mindmap' },
  { id: 'audio', labelKey: 'view.audio' },
  { id: 'flashcards', labelKey: 'view.flashcards' },
]

function buildFallbackHistoricalState(entry: CourseLibraryEntry): CourseState {
  return {
    ...createInitialCourseState(),
    phase: entry.phase,
    pedagogyMode: entry.pedagogyMode,
    planningTopic: entry.topic,
    outline: {
      courseId: entry.courseId,
      title: entry.title,
      topic: entry.topic,
      beatsCount: entry.totalBeats,
      verifiedArtifacts: [],
    },
    lastSummary: entry.summary ?? null,
  }
}

/** Standalone props for {@link CourseStageView}. */
export interface CourseStageViewProps extends PropsLocale<typeof NS>, CourseStageSurfaceCallbacks {
  /** Live backend projection from `useProjection('course')`; absent/null shows the Idle landing view. */
  readonly projection?: CourseState | null | undefined
  /** Whether the active Session's Host agent is currently running (drives stalled-lesson recovery). */
  readonly sessionRunning?: boolean | undefined
  /** Indexed courses in the same Session from `course-brain`, used as fallback when viewing a historical course. */
  readonly sessionLibraryEntries?: readonly CourseLibraryEntry[] | undefined
  /** Optional session-scoped flashcards stored in `course-brain` (e.g. `learner_memory`). */
  readonly extraFlashcards?: readonly CourseStudyCard[] | undefined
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
  /** Optional Host STT availability mirrored from `course.followSttStatus`. */
  readonly hostSttStatus?: CourseSttStatus | undefined
  /** Optional Host STT voice transcription callback (`course.transcribeVoice`). */
  readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined
  /** Optional shared audio preferences store (voice mode, WSOLA speed, silent mode). */
  readonly audioPreferences?: CourseAudioPreferencesStore | undefined
  /** Optional callback switching the active pedagogy mode on the Host. */
  readonly onSetPedagogyMode?: ((mode: PedagogyMode) => void | Promise<void>) | undefined
  /** Optional callback sending a mid-lesson ambient learner steering cue to the Host. */
  readonly onSteerCourse?: ((signal: CourseSteeringSignal, note?: string) => void | Promise<void>) | undefined
  /** Optional callback exporting the course via Host `course.exportCourse`. */
  readonly onExportCourse?: ((format: CourseExportFormat, courseId?: string) => Promise<CourseExportValue>) | undefined
  /** Optional callback loading a historical course snapshot from Host `course.getCourseSnapshot`. */
  readonly onLoadCourseSnapshot?: ((courseId: string) => Promise<CourseHistoricalSnapshot | null>) | undefined
  /** Optional callback nudging an idle tutor that has not started beat 1 (`course.nudgeStalledCourse`). */
  readonly onNudgeStalledCourse?: (() => Promise<CourseNudgeStalledValue | null> | void) | undefined
  /** Optional override for the idle stalled-lesson grace window in ms (defaults to 6000ms). */
  readonly stalledGraceMs?: number | undefined
  /** Optional LiveShare Co-Study availability & active classroom share links. */
  readonly coStudyStatus?: CourseCoStudyStatus | undefined
  /** Optional callback publishing a LiveShare Co-Study classroom link after user confirmation. */
  readonly onShareCoStudy?: ((options?: CourseCoStudyShareOptions) => Promise<CourseCoStudyShareInfo | null>) | undefined
  /** Optional callback opening the account sign-in / settings dialog on `sign-in-required`. */
  readonly onSignInForTts?: (() => void) | undefined
  /**
   * Skip auto-playing historical beats already present in the first Live projection
   * observed on mount (prevents spurious audio replay on page refresh). Defaults to `true`.
   */
  readonly skipHistoricalOnAttach?: boolean | undefined
  /** Optional external hook invoked when the learner submits a topic from the idle hero. */
  readonly onStartCourse?: ((
    topic: string,
    preferences?: CourseStartPreferences,
  ) => void | Promise<void>) | undefined
  /** Optional external hook invoked when the learner ends/cancels an active course in Live mode. */
  readonly onAbortCourse?: (() => void | Promise<void>) | undefined
  /** Optional external hook invoked whenever the learner raises a hand on a math step, code line, sim, or dock. */
  readonly onRaiseHand?: ((
    anchor: QaAnchor,
    detail?: {
      readonly beatId?: string | undefined
      readonly question?: string | undefined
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
  /** Optional external hook persisting or confirming learner-edited outline chapters during `PLANNING`. */
  readonly onUpdateOutlineChapters?: ((
    chapters: readonly CourseOutlineChapter[],
    confirm: boolean,
  ) => void | Promise<void>) | undefined
  /** Optional live Q&A embedded conversation host (`SessionProvider` + `retainSession` + slot renderer). */
  readonly liveQaHost?: LiveQaHost | undefined
  /** Optional remote action error message displayed above the stage. */
  readonly remoteError?: string | null | undefined
  /** Optional callback to clear `remoteError`. */
  readonly onDismissRemoteError?: (() => void) | undefined
  /** Whether the hosting right Sidebar is currently presenting in fullscreen mode. */
  readonly isFullscreen?: boolean | undefined
  /** Optional callback toggling fullscreen stage presentation. */
  readonly onToggleFullscreen?: (() => void) | undefined
  /** Whether the hosting tab is currently detached in a floating panel. */
  readonly isFloating?: boolean | undefined
  /** Optional callback toggling floating vs. docked placement for the stage tab. */
  readonly onToggleFloat?: (() => void) | undefined
  /** Optional navigation request delivered when jumping from chat tool cards or text selections. */
  readonly navigationRequest?: {
    readonly revision: number
    readonly params: CourseStageTabParams
  } | undefined
}

interface PendingRaiseHand {
  readonly anchor: QaAnchor
  readonly label: string
  readonly mockWasPlaying: boolean
}

function ViewTabButton({
  id,
  label,
  active,
  onSelect,
}: {
  readonly id: CourseStageViewMode
  readonly label: string
  readonly active: boolean
  readonly onSelect: (mode: CourseStageViewMode) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelect(id)
  }, [id, onSelect])
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      data-testid={`course-view-tab-${id}`}
      className={clsx(css.viewTab, active && css.viewTabActive)}
      onClick={handleClick}
    >
      {label}
    </button>
  )
}

function SteeringChipButton({
  id,
  label,
  active,
  onSteer,
}: {
  readonly id: CourseSteeringSignal
  readonly label: string
  readonly active: boolean
  readonly onSteer: (signal: CourseSteeringSignal) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onSteer(id)
  }, [id, onSteer])
  return (
    <button
      type="button"
      data-testid={`course-steer-${id}`}
      className={clsx(css.steeringChip, active && css.steeringChipActive)}
      onClick={handleClick}
    >
      {label}
    </button>
  )
}

/**
 * Render the three-in-one course stage from either the live Host Session
 * Projection, the clean Idle landing screen, or the optional Pendulum Mock Demo.
 * @param props - optional backend projection, mock script, host theme, localized translator, and callbacks.
 * @returns interactive classroom stage shell.
 */
export function CourseStageView({
  projection = null,
  sessionRunning,
  sessionLibraryEntries,
  extraFlashcards,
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
  hostSttStatus,
  onTranscribeVoice,
  audioPreferences,
  onSetPedagogyMode,
  onSteerCourse,
  onExportCourse,
  onLoadCourseSnapshot,
  onNudgeStalledCourse,
  stalledGraceMs = DEFAULT_STALLED_GRACE_MS,
  coStudyStatus,
  onShareCoStudy,
  onSignInForTts,
  skipHistoricalOnAttach = true,
  onStartCourse,
  onAbortCourse,
  onRaiseHand,
  onResumeFromQa,
  onSubmitCheckpoint,
  onSkipCheckpoint,
  onUpdateOutlineChapters,
  onRunLabCode,
  onSubmitLabWork,
  onOpenDocument,
  onOpenWeb,
  onOpenTerminal,
  onWidgetAction,
  liveQaHost,
  remoteError = null,
  onDismissRemoteError,
  isFullscreen = false,
  onToggleFullscreen,
  isFloating = false,
  onToggleFloat,
  navigationRequest,
  t,
}: CourseStageViewProps): ReactNode {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [containerNarrow, setContainerNarrow] = useState(false)
  const [layoutOverride, setLayoutOverride] = useState<StageLayoutMode | null>(null)
  const [dynamicLayoutOverride, setDynamicLayoutOverride] = useState<StageLayout | null>(null)
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<CourseStageViewMode>('theater')
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [modeMenuOpen, setModeMenuOpen] = useState(false)
  const [localPedagogyMode, setLocalPedagogyMode] = useState<PedagogyMode>('lecture')
  const [lastSteeredSignal, setLastSteeredSignal] = useState<CourseSteeringSignal | null>(null)
  const [activeCoStudyLink, setActiveCoStudyLink] = useState<string | null>(null)
  const [coStudyPopoverOpen, setCoStudyPopoverOpen] = useState(false)
  const [sharingCoStudy, setSharingCoStudy] = useState(false)
  const [captionExpanded, setCaptionExpanded] = useState(false)
  const [transcriptOpen, setTranscriptOpen] = useState(false)
  const [idleLaunchRequested, setIdleLaunchRequested] = useState(false)
  const [pendingRaiseHand, setPendingRaiseHand] = useState<PendingRaiseHand | null>(null)
  const [idlePrefill, setIdlePrefill] = useState<{
    readonly topic: string
    readonly revision: number
    readonly predatesCourse?: boolean | undefined
  } | null>(null)
  const [historicalCourseId, setHistoricalCourseId] = useState<string | null>(null)
  const [historicalSnapshot, setHistoricalSnapshot] = useState<CourseHistoricalSnapshot | null>(null)
  const [historicalLoading, setHistoricalLoading] = useState(false)
  const [historicalViewMode, setHistoricalViewMode] = useState<Exclude<CourseStageViewMode, 'theater'>>('notes')
  const [historicalBeatIndex, setHistoricalBeatIndex] = useState(0)
  const [nudgingStalled, setNudgingStalled] = useState(false)
  const [waitNowMs, setWaitNowMs] = useState(() => Date.now())
  const waitStartRef = useRef<number | null>(null)
  const idleSinceRef = useRef<number | null>(null)
  const lastHandledNavRevRef = useRef(0)

  const [player, setPlayer] = useState(() => createBeatPlayerState(script, true))
  const [liveUi, setLiveUi] = useState(() => createLiveStageUiState(initialSourcePreference))
  const [uncontrolledVoiceEnabled, setUncontrolledVoiceEnabled] = useState(initialVoiceEnabled)
  const [liveSimReadouts, setLiveSimReadouts] = useState<Readonly<Record<string, number | string>>>({})

  // Track container width so narrow right-sidebar panes (< 640px) default automatically
  // to single-pane Focus mode while wide panes default to smart asymmetric Split mode.
  useEffect(() => {
    const el = rootRef.current
    if (el === null) return
    if (el.clientWidth > 0) {
      setContainerNarrow(el.clientWidth < NARROW_STAGE_BREAKPOINT_PX)
    }
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const first = entries[0]
      if (first !== undefined && first.contentRect.width > 0) {
        setContainerNarrow(first.contentRect.width < NARROW_STAGE_BREAKPOINT_PX)
      }
    })
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [])

  const ownedAudioOutput = useMemo(
    () => (audioOutput === undefined ? new CourseAudioOutput() : null),
    [audioOutput],
  )
  useEffect(() => () => {
    ownedAudioOutput?.dispose()
  }, [ownedAudioOutput])
  /* v8 ignore next -- ownedAudioOutput is created whenever audioOutput is undefined */
  const resolvedAudioOutput = audioOutput ?? ownedAudioOutput ?? new CourseAudioOutput()
  const resolvedPlayer = useMemo<TtsPlaybackEngine>(
    () => ttsPlayer ?? createBrowserAudioPlayer({ audioOutput: resolvedAudioOutput }),
    [ttsPlayer, resolvedAudioOutput],
  )
  const resolvedAudioPrefs = useMemo(
    () => audioPreferences ?? new CourseAudioPreferencesStore(),
    [audioPreferences],
  )
  const [audioPrefsSnapshot, setAudioPrefsSnapshot] = useState<CourseAudioPreferences>(
    () => resolvedAudioPrefs.getSnapshot(),
  )

  useEffect(() => {
    setAudioPrefsSnapshot(resolvedAudioPrefs.getSnapshot())
    return resolvedAudioPrefs.subscribe(() => {
      setAudioPrefsSnapshot(resolvedAudioPrefs.getSnapshot())
    })
  }, [resolvedAudioPrefs])

  const [audioOutputSnapshot, setAudioOutputSnapshot] = useState<CourseAudioOutputSnapshot>(
    () => resolvedAudioOutput.getSnapshot(),
  )

  useEffect(() => {
    setAudioOutputSnapshot(resolvedAudioOutput.getSnapshot())
    return resolvedAudioOutput.subscribe(() => {
      setAudioOutputSnapshot(resolvedAudioOutput.getSnapshot())
    })
  }, [resolvedAudioOutput])

  const resolvedDefaultVoiceEnabled = audioPreferences !== undefined
    ? !audioPrefsSnapshot.silentMode
    : uncontrolledVoiceEnabled
  const voiceEnabled = controlledVoiceEnabled ?? resolvedDefaultVoiceEnabled
  const handleToggleVoice = useCallback(() => {
    const next = !voiceEnabled
    if (next) {
      void resolvedAudioOutput.unlock()
    }
    if (controlledVoiceEnabled === undefined) {
      if (audioPreferences !== undefined) {
        resolvedAudioPrefs.update({ silentMode: !next })
      } else {
        setUncontrolledVoiceEnabled(next)
      }
    }
    onVoiceEnabledChange?.(next)
  }, [voiceEnabled, resolvedAudioOutput, controlledVoiceEnabled, audioPreferences, resolvedAudioPrefs, onVoiceEnabledChange])

  const handleCyclePlaybackRate = useCallback(() => {
    const idx = COURSE_PLAYBACK_RATES.indexOf(audioPrefsSnapshot.playbackRate)
    /* v8 ignore next -- modulo over non-empty tuple is always in bounds */
    const nextRate: CoursePlaybackRate = COURSE_PLAYBACK_RATES[(idx + 1) % COURSE_PLAYBACK_RATES.length] ?? 1
    resolvedAudioPrefs.update({ playbackRate: nextRate })
  }, [audioPrefsSnapshot.playbackRate, resolvedAudioPrefs])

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
      cacheEnabled: false,
      callbacks: {
        onBeatStart(index) {
          setPlayer((prev) => {
            const aligned = seekBeat(prev, index)
            /* v8 ignore next -- onBeatStart fires during queue playback */
            return aligned.isPlaying ? aligned : { ...aligned, isPlaying: true }
          })
        },
        onQueueComplete() {
          /* v8 ignore next -- onQueueComplete fires while playing */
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
      /* v8 ignore next -- cleanup matches the queue created by this effect */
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
      /* v8 ignore next -- cleanup matches the controller created by this effect */
      if (liveBufferRef.current === controller) liveBufferRef.current = null
      /* v8 ignore next -- cleanup matches the queue created by this effect */
      if (liveTtsQueueRef.current === liveQueue) liveTtsQueueRef.current = null
    }
  }, [ttsBackend, resolvedPlayer, skipHistoricalOnAttach])

  useEffect(() => {
    ttsQueueRef.current?.setVoiceEnabled(voiceEnabled)
    liveTtsQueueRef.current?.setVoiceEnabled(voiceEnabled)
  }, [voiceEnabled])

  useEffect(() => {
    ttsQueueRef.current?.setPlaybackRate(audioPrefsSnapshot.playbackRate)
    liveTtsQueueRef.current?.setPlaybackRate(audioPrefsSnapshot.playbackRate)
  }, [audioPrefsSnapshot.playbackRate])

  useEffect(() => {
    ttsQueueRef.current?.setDefaultVoice(audioPrefsSnapshot.voiceMode)
    liveTtsQueueRef.current?.setDefaultVoice(audioPrefsSnapshot.voiceMode)
  }, [audioPrefsSnapshot.voiceMode])

  useEffect(() => {
    if (audioPrefsSnapshot.maxCacheBytes !== undefined) {
      liveTtsQueueRef.current?.setMaxCacheBytes(audioPrefsSnapshot.maxCacheBytes)
    }
  }, [audioPrefsSnapshot.maxCacheBytes])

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

  // Clear manual "start new course" idle override as soon as a live course becomes actively running.
  useEffect(() => {
    if (projection !== null && projection.phase !== 'IDLE' && projection.phase !== 'COMPLETED') {
      setIdleLaunchRequested(false)
    }
  }, [projection?.phase])

  useEffect(() => {
    const controller = liveBufferRef.current
    /* v8 ignore next -- sibling effect initializes liveBufferRef before this runs */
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
    setSelectedModuleId(null)
  }, [
    isLive,
    effectiveLiveProjection?.activePane,
    effectiveLiveProjection?.math.highlightedStepId,
    effectiveLiveProjection?.stage?.activeModuleIds[0],
    effectiveLiveProjection?.stage?.moduleOrder.length,
    effectiveLiveProjection?.beats.length,
  ])

  useEffect(() => {
    if (!isLive || effectiveLiveProjection?.stage === undefined) return
    setDynamicLayoutOverride(null)
  }, [
    isLive,
    effectiveLiveProjection?.stage?.layout,
    effectiveLiveProjection?.stage?.activeModuleIds[0],
    effectiveLiveProjection?.stage?.moduleOrder.length,
    effectiveLiveProjection?.beats.length,
  ])

  const courseKey = isLive
    ? (projection.outline?.courseId ?? projection.planningTopic ?? '')
    : script.courseId
  const prevCourseKeyRef = useRef(courseKey)
  useEffect(() => {
    if (prevCourseKeyRef.current === courseKey) return
    prevCourseKeyRef.current = courseKey
    setSelectedModuleId(null)
    setDynamicLayoutOverride(null)
    setLayoutOverride(null)
    setLastSteeredSignal(null)
  }, [courseKey])

  useEffect(() => {
    if (!isMock) {
      ttsQueueRef.current?.stop()
      return
    }
    const queue = ttsQueueRef.current
    /* v8 ignore next -- sibling effect initializes ttsQueueRef before this runs */
    if (queue === null) return
    const snap = queue.getSnapshot()
    if (player.isPlaying) {
      const targetIndex = Math.max(0, player.currentBeatIndex)
      if (snap.status === 'paused' && snap.currentIndex === targetIndex) {
        queue.resume()
      } else {
        /* v8 ignore next -- remaining playing branch when not resuming paused target */
        if (snap.status !== 'playing' || snap.currentIndex !== targetIndex) {
          queue.playFrom(targetIndex)
        }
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

  const commitRaiseHand = useCallback(
    (anchor: QaAnchor, label: string, question?: string) => {
      ttsQueueRef.current?.pause({ abortPrefetch: true })
      if (isLive) {
        liveBufferRef.current?.pauseForQa()
        setLiveUi(prev => ({
          ...prev,
          raisedQuestion: { anchor, beatId: projectedView?.latestBeat?.beatId ?? null, label },
        }))
      } else {
        setPlayer((prev) => {
          const paused = raiseStageQuestion(prev, anchor, label, question)
          /* v8 ignore next -- raiseStageQuestion always populates activeQa in mock mode */
          if (paused.activeQa !== null) {
            startMockQaStream(paused.activeQa.serialized, paused.activeQa.question)
          }
          return paused
        })
      }
      const simSnapshot = isLive && projectedView !== null ? projectedView.simParams : undefined
      if (isLive && onRaiseHand !== undefined) {
        const trimmedQuestion = question?.trim()
        const displayedBeatId = projectedView?.latestBeat?.beatId
        const detail = {
          ...(displayedBeatId !== undefined ? { beatId: displayedBeatId } : {}),
          /* v8 ignore next -- CourseRaiseHandPopover always submits a non-empty question */
          ...(trimmedQuestion !== undefined && trimmedQuestion.length > 0 ? { question: trimmedQuestion } : {}),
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

  const openRaiseHandPopover = useCallback(
    (anchor: QaAnchor, label: string) => {
      ttsQueueRef.current?.pause({ abortPrefetch: true })
      let mockWasPlaying = false
      if (isLive) {
        liveBufferRef.current?.pauseForQa()
      } else {
        mockWasPlaying = player.isPlaying
        if (player.isPlaying) {
          /* v8 ignore next -- nested inside if (player.isPlaying) */
          setPlayer(prev => (prev.isPlaying ? { ...prev, isPlaying: false } : prev))
        }
      }
      setPendingRaiseHand({ anchor, label, mockWasPlaying })
    },
    [isLive, player.isPlaying],
  )

  const handleSubmitRaiseHandPopover = useCallback(
    (question: string) => {
      /* v8 ignore next -- popover only renders when pendingRaiseHand is non-null */
      if (pendingRaiseHand === null) return
      const target = pendingRaiseHand
      setPendingRaiseHand(null)
      commitRaiseHand(target.anchor, target.label, question)
    },
    [pendingRaiseHand, commitRaiseHand],
  )

  const handleCancelRaiseHandPopover = useCallback(() => {
    /* v8 ignore next -- popover only renders when pendingRaiseHand is non-null */
    if (pendingRaiseHand === null) return
    const target = pendingRaiseHand
    setPendingRaiseHand(null)
    if (isLive) {
      liveBufferRef.current?.resumeFromQa()
    } else if (target.mockWasPlaying) {
      setPlayer(prev => ({ ...prev, isPlaying: true }))
    }
  }, [pendingRaiseHand, isLive])

  const handleAskStep = useCallback(
    (step: MathStep) => {
      const anchor: QaAnchor = {
        pane: 'math',
        refId: step.stepId,
        excerpt: step.label ?? step.latex,
      }
      openRaiseHandPopover(anchor, `${step.stepId} · ${step.label ?? step.latex}`)
    },
    [openRaiseHandPopover],
  )

  const handleAskLine = useCallback(
    (filePath: string, lineNumber: number, lineText: string) => {
      const anchor: QaAnchor = {
        pane: 'code',
        refId: filePath,
        lines: [lineNumber],
        excerpt: lineText.trim(),
      }
      openRaiseHandPopover(anchor, `${filePath}:L${lineNumber} · ${lineText.trim()}`)
    },
    [openRaiseHandPopover],
  )

  const handleAskSim = useCallback(
    (simState: SimStageState, readouts: Readonly<Record<string, number | string>>) => {
      const excerpt = formatSimAskExcerpt(simState, readouts)
      const anchor: QaAnchor = {
        pane: 'sim',
        refId: simState.simId,
        excerpt,
      }
      openRaiseHandPopover(anchor, excerpt)
    },
    [openRaiseHandPopover],
  )

  const handleSubmitMockQaFollowup = useCallback(
    (nextQuestion: string) => {
      /* v8 ignore next -- mock follow-up only mounts when activeQa is non-null */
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
        /* v8 ignore next -- SimStage only fires onParamsChange when sim is non-null */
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
    raiseHandSeqRef.current += 1
    setLiveUi(prev => ({ ...prev, raisedQuestion: null }))
    liveBufferRef.current?.resumeFromQa()
  }, [])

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
    async (topic: string, preferences?: CourseStartPreferences) => {
      /* v8 ignore next -- CourseIdleHero only receives this handler when onStartCourse exists */
      if (onStartCourse === undefined) return
      setIdleLaunchRequested(false)
      await (preferences === undefined ? onStartCourse(topic) : onStartCourse(topic, preferences))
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
  const dynamicStage = isLive && projectedView !== null ? projectedView.stage : null
  const hasDynamicStage = dynamicStage !== null && dynamicStage.moduleOrder.length > 0

  const codeFileCount = Object.keys(codeFiles).length
  const hasMath = mathSteps.length > 0
  const hasCode = codeFileCount > 0
  const hasSim = sim !== null
  const populatedCount = hasDynamicStage
    ? dynamicStage.moduleOrder.length
    : (Number(hasMath) + Number(hasCode) + Number(hasSim))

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
  /* v8 ignore next -- liveDisplayedBackend is always a non-null TtsBackendKind */
  const liveBackendLabelKey = audioBackendLocaleKey(liveDisplayedBackend) ?? 'stage.audioBackendSilent'
  const activeEngineLabel = isLive
    ? t(liveBackendLabelKey)
    : t(audioBackendLocaleKey(ttsSnapshot.activeBackend) ?? (voiceEnabled ? 'stage.audioBackendSpeech' : 'stage.audioBackendSilent'))

  const handleReplayCurrentBeat = useCallback(() => {
    void resolvedAudioOutput.unlock()
    liveBufferRef.current?.replayCurrentBeat()
  }, [resolvedAudioOutput])

  const handleDockRaiseHand = useCallback(() => {
    if (hasDynamicStage) {
      const targetId = (selectedModuleId !== null && dynamicStage.modules[selectedModuleId] !== undefined
        ? selectedModuleId
        : dynamicStage.activeModuleIds[0])
        ?? dynamicStage.moduleOrder[0]
      const activeMod = targetId === undefined ? undefined : dynamicStage.modules[targetId]
      if (activeMod !== undefined) {
        const excerpt = captionScript ?? activeMod.title
        const pane: CoursePane = activeMod.kind === 'lab'
          ? 'code'
          : activeMod.kind === 'studio'
            ? 'sim'
            : 'math'
        openRaiseHandPopover(
          {
            pane,
            moduleId: activeMod.moduleId,
            moduleKind: activeMod.kind,
            excerpt,
          },
          activeMod.title,
        )
        return
      }
    }
    if (activePane === 'math' && mathSteps.length > 0) {
      const target = mathSteps.find(step => step.stepId === highlightedMathStepId)
        ?? mathSteps[mathSteps.length - 1]
      /* v8 ignore next -- mathSteps.length > 0 above */
      if (target !== undefined) {
        handleAskStep(target)
        return
      }
    }
    if (activePane === 'code' && activeCodeFile !== null) {
      const file = codeFiles[activeCodeFile]
      /* v8 ignore next -- activeCodeFile references a key in codeFiles */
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
    openRaiseHandPopover({ pane: activePane, excerpt: fallbackExcerpt }, fallbackExcerpt)
  }, [
    hasDynamicStage,
    dynamicStage,
    selectedModuleId,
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
    openRaiseHandPopover,
  ])

  const isPlanning = isLive && projectedView !== null && projectedView.phase === 'PLANNING'
  const isCompleted = isLive && projectedView !== null && projectedView.phase === 'COMPLETED'
  const showLayoutToggle = !isPlanning && populatedCount >= 2

  // Clear pending raise-hand popover when entering Q&A, planning, or idle hero.
  useEffect(() => {
    if (activeQaOpen || isPlanning || isIdleHero) {
      setPendingRaiseHand(null)
    }
  }, [activeQaOpen, isPlanning, isIdleHero])

  // Load historical after-class snapshot whenever `historicalCourseId` targets a non-active course.
  useEffect(() => {
    if (historicalCourseId === null) {
      setHistoricalSnapshot(null)
      setHistoricalLoading(false)
      return
    }
    if (projection?.outline?.courseId === historicalCourseId) {
      setHistoricalCourseId(null)
      setHistoricalSnapshot(null)
      setHistoricalLoading(false)
      return
    }
    if (onLoadCourseSnapshot === undefined) {
      setHistoricalSnapshot(null)
      setHistoricalLoading(false)
      return
    }
    let cancelled = false
    setHistoricalLoading(true)
    void onLoadCourseSnapshot(historicalCourseId).then((snap) => {
      if (cancelled) return
      setHistoricalSnapshot(snap)
      setHistoricalLoading(false)
    }, (_snapshotErr: unknown) => {
      // Snapshot fetch failed; fall back to brain library entry metadata.
      if (!cancelled) {
        setHistoricalSnapshot(null)
        setHistoricalLoading(false)
      }
    })
    return () => { cancelled = true }
  }, [historicalCourseId, projection?.outline?.courseId, onLoadCourseSnapshot])

  const activeCourseId = projection?.outline?.courseId ?? null
  const isViewingHistorical = historicalCourseId !== null && historicalCourseId !== activeCourseId
  const fallbackHistoricalEntry = useMemo(
    () => (historicalCourseId === null
      ? undefined
      : sessionLibraryEntries?.find(entry => entry.courseId === historicalCourseId)),
    [historicalCourseId, sessionLibraryEntries],
  )
  const historicalState = useMemo<CourseState | null>(() => {
    if (!isViewingHistorical) return null
    if (historicalSnapshot?.found === true && historicalSnapshot.state !== undefined) {
      return historicalSnapshot.state
    }
    if (historicalSnapshot?.entry !== undefined) {
      return buildFallbackHistoricalState(historicalSnapshot.entry)
    }
    if (fallbackHistoricalEntry !== undefined) {
      return buildFallbackHistoricalState(fallbackHistoricalEntry)
    }
    return {
      ...createInitialCourseState(),
      phase: 'COMPLETED',
      outline: {
        courseId: historicalCourseId,
        title: historicalCourseId,
        topic: historicalCourseId,
        beatsCount: 0,
        verifiedArtifacts: [],
      },
    }
  }, [isViewingHistorical, historicalSnapshot, fallbackHistoricalEntry, historicalCourseId])
  const historicalUsingFallback = isViewingHistorical
    && !historicalLoading
    && !(historicalSnapshot?.found === true && historicalSnapshot.state !== undefined)
  const historicalFlashcards = useMemo<readonly CourseStudyCard[]>(() => {
    if (!isViewingHistorical) return []
    if (historicalSnapshot !== null && historicalSnapshot.flashcards.length > 0) {
      return historicalSnapshot.flashcards
    }
    return extraFlashcards ?? []
  }, [isViewingHistorical, historicalSnapshot, extraFlashcards])

  // Track elapsed time & idle stall state when `phase === 'TEACHING' && populatedCount === 0`.
  const isWaitingForBeat1 = isLive && !isCompleted && populatedCount === 0 && projection.phase === 'TEACHING'
  useEffect(() => {
    if (!isWaitingForBeat1) {
      waitStartRef.current = null
      idleSinceRef.current = null
      setNudgingStalled(false)
      return
    }
    if (waitStartRef.current === null) {
      waitStartRef.current = projection.teachingStartedAt ?? Date.now()
    }
    setWaitNowMs(Date.now())
    const interval = globalThis.setInterval(() => {
      setWaitNowMs(Date.now())
    }, 1000)
    return () => { globalThis.clearInterval(interval) }
  }, [isWaitingForBeat1, projection?.teachingStartedAt, courseKey])

  useEffect(() => {
    if (!isWaitingForBeat1) {
      idleSinceRef.current = null
      return
    }
    if (sessionRunning === false && !nudgingStalled) {
      if (idleSinceRef.current === null) {
        idleSinceRef.current = Date.now()
      }
    } else {
      idleSinceRef.current = null
    }
  }, [isWaitingForBeat1, sessionRunning, nudgingStalled])

  const preparingElapsedSeconds = isWaitingForBeat1 && waitStartRef.current !== null
    ? Math.max(0, Math.floor((waitNowMs - waitStartRef.current) / 1000))
    : 0
  const isStalledBeforeBeat1 =
    isWaitingForBeat1
    && sessionRunning === false
    && idleSinceRef.current !== null
    && (waitNowMs - idleSinceRef.current) >= stalledGraceMs

  const handleContinueStalled = useCallback(async () => {
    if (onNudgeStalledCourse === undefined || nudgingStalled) return
    setNudgingStalled(true)
    try {
      await onNudgeStalledCourse()
      idleSinceRef.current = null
      waitStartRef.current = Date.now()
      setWaitNowMs(Date.now())
    } finally {
      setNudgingStalled(false)
    }
  }, [onNudgeStalledCourse, nudgingStalled])

  // Apply explicit navigation intents from Chat tool cards (`beatId`/`pane`), Learning Hub (`courseId`),
  // or text selection (`pendingSelectionExcerpt`).
  useEffect(() => {
    if (navigationRequest === undefined || navigationRequest.revision <= lastHandledNavRevRef.current) {
      return
    }
    lastHandledNavRevRef.current = navigationRequest.revision
    const {
      courseId: requestedCourseId,
      beatId,
      pane,
      moduleId,
      pendingSelectionExcerpt,
      selectionPredatesCourse,
    } = navigationRequest.params
    if (requestedCourseId !== undefined && requestedCourseId.length > 0) {
      if (projection?.outline?.courseId === requestedCourseId) {
        setHistoricalCourseId(null)
      } else {
        setHistoricalCourseId(requestedCourseId)
        setHistoricalViewMode('notes')
      }
    }
    if (beatId !== undefined && isLive) {
      const frames = liveBufferRef.current?.getSnapshot().state.frames ?? []
      const frameIndex = frames.findIndex(frame => frame.beatId === beatId)
      if (frameIndex >= 0) {
        liveBufferRef.current?.seekToBeat(frameIndex)
      }
    }
    if (moduleId !== undefined) {
      setSelectedModuleId(moduleId)
    }
    if (pane !== undefined) {
      handleSelectPane(pane)
    }
    const excerpt = pendingSelectionExcerpt?.trim()
    if (excerpt !== undefined && excerpt.length > 0) {
      const liveHasBeats = isLive && projection.beats.length > 0
      const canAttachRaiseHand =
        !isIdleHero
        && !isPlanning
        && !activeQaOpen
        && !isCompleted
        && selectionPredatesCourse !== true
        && (isLive ? liveHasBeats : totalMockBeats > 0)
      if (canAttachRaiseHand) {
        openRaiseHandPopover(
          { pane: pane ?? activePane, excerpt: excerpt.slice(0, 600) },
          excerpt.slice(0, 120),
        )
      } else {
        setIdlePrefill({
          topic: excerpt.slice(0, 280),
          revision: navigationRequest.revision,
          ...(selectionPredatesCourse === true ? { predatesCourse: true } : {}),
        })
        if (!isIdleHero) {
          setIdleLaunchRequested(true)
        }
      }
    }
  }, [
    navigationRequest,
    projection,
    isLive,
    isIdleHero,
    isPlanning,
    activeQaOpen,
    isCompleted,
    totalMockBeats,
    activePane,
    handleSelectPane,
    openRaiseHandPopover,
  ])

  const activePedagogyMode: PedagogyMode = (isLive ? projection.pedagogyMode : undefined) ?? localPedagogyMode

  const currentExportState = useMemo<CourseState>(() => {
    if (isLive) return projection
    return {
      phase: 'TEACHING',
      pedagogyMode: activePedagogyMode,
      planningTopic: player.script.title,
      planningGoal: player.script.subtitle,
      planningTargetLevel: null,
      planningBeatsCount: player.script.beats.length,
      outline: {
        courseId: player.script.courseId,
        title: player.script.title,
        topic: player.script.title,
        beatsCount: player.script.beats.length,
        verifiedArtifacts: [],
      },
      activePane: player.activePane,
      math: { steps: player.mathSteps, highlightedStepId: player.highlightedMathStepId },
      code: { activeFilePath: player.activeCodeFile, files: player.codeFiles },
      sim: player.sim,
      beats: player.script.beats.map((b, idx) => ({
        beatId: b.beatId,
        beatSeq: idx + 1,
        spokenScript: b.spokenScript,
        speechRate: 1,
        pauseAfterMs: 300,
      })),
      beatFrames: [],
      activeCheckpoint: null,
      settledCheckpoints: [],
      activeQa: null,
      lastSummary: null,
    }
  }, [isLive, projection, activePedagogyMode, player])

  const activeLanguage = t('settings.sampleLanguage')
  const handleExportFormat = useCallback(async (format: CourseExportFormat) => {
    if (isViewingHistorical && historicalState !== null) {
      if (onExportCourse !== undefined) {
        let artifact: CourseExportValue | null = null
        try {
          artifact = await onExportCourse(format, historicalCourseId)
        } catch (_exportErr: unknown) {
          // Host errors are already surfaced via `remoteError` from CourseStageTab.
        }
        if (artifact !== null) triggerBrowserDownload(artifact)
        return
      }
      if (format === 'latex_pdf') return
      triggerBrowserDownload(buildCourseExportArtifact(historicalState, format, activeLanguage, historicalFlashcards))
      return
    }
    if (isLive && onExportCourse !== undefined) {
      let artifact: CourseExportValue | null = null
      try {
        artifact = await onExportCourse(format)
      } catch (_exportErr: unknown) {
        // Host errors are already surfaced via `remoteError` from CourseStageTab.
      }
      if (artifact !== null) triggerBrowserDownload(artifact)
      return
    }
    if (format === 'latex_pdf') return
    triggerBrowserDownload(buildCourseExportArtifact(currentExportState, format, activeLanguage, extraFlashcards))
  }, [
    isViewingHistorical,
    historicalState,
    historicalCourseId,
    historicalFlashcards,
    isLive,
    onExportCourse,
    currentExportState,
    activeLanguage,
    extraFlashcards,
  ])

  const handleSelectPedagogyMode = useCallback((modeId: string) => {
    setModeMenuOpen(false)
    const matched = PEDAGOGY_MODES.find(item => item.id === modeId)
    /* v8 ignore next -- menu items come directly from PEDAGOGY_MODES */
    if (matched === undefined) return
    setLocalPedagogyMode(matched.id)
    if (isLive && onSetPedagogyMode !== undefined) {
      void onSetPedagogyMode(matched.id)
    }
  }, [isLive, onSetPedagogyMode])

  const handleCloseModeMenu = useCallback(() => {
    setModeMenuOpen(false)
  }, [])

  const handleToggleModeMenu = useCallback(() => {
    setModeMenuOpen(prev => !prev)
  }, [])

  const handleSteerSignal = useCallback((signal: CourseSteeringSignal) => {
    setLastSteeredSignal(signal)
    if (isLive && onSteerCourse !== undefined) {
      void onSteerCourse(signal)
    }
  }, [isLive, onSteerCourse])

  const displayedCoStudyLink = activeCoStudyLink ?? coStudyStatus?.activeShares[0]?.link ?? null
  const handleOpenCoStudyPopover = useCallback(() => {
    if (onShareCoStudy === undefined || sharingCoStudy) return
    setCoStudyPopoverOpen(prev => !prev)
  }, [onShareCoStudy, sharingCoStudy])

  const handleConfirmCoStudyShare = useCallback((options: CourseCoStudyShareOptions) => {
    if (onShareCoStudy === undefined || sharingCoStudy) return
    setSharingCoStudy(true)
    void onShareCoStudy(options).then((info) => {
      if (info !== null) {
        setActiveCoStudyLink(info.link)
        setCoStudyPopoverOpen(false)
      }
    }, (_shareErr: unknown) => {
      // Failure message is already surfaced via `remoteError` from CourseStageTab.
    }).finally(() => {
      setSharingCoStudy(false)
    })
  }, [onShareCoStudy, sharingCoStudy])

  const handleCancelCoStudyShare = useCallback(() => {
    setCoStudyPopoverOpen(false)
  }, [])

  const handleCopyCoStudyLink = useCallback(() => {
    if (displayedCoStudyLink === null || typeof globalThis.navigator === 'undefined') return
    const nav: { readonly clipboard?: Partial<Clipboard> } = globalThis.navigator
    const clip = nav.clipboard
    if (clip !== undefined && typeof clip.writeText === 'function') {
      void clip.writeText(displayedCoStudyLink).catch((_copyErr: unknown) => {
        // Clipboard write may be blocked in unfocused or non-secure browser contexts.
      })
    }
  }, [displayedCoStudyLink])

  const pedagogyMenuItems = useMemo<readonly MenuEntry[]>(() => PEDAGOGY_MODES.map(item => ({
    id: item.id,
    label: t(item.labelKey),
    checked: item.id === activePedagogyMode,
  })), [t, activePedagogyMode])

  const headerDotState: StateDotState = isLive && projectedView !== null
    ? phaseDotState(projectedView.phase)
    : 'done'

  const displayedDynamicLayout: 'focus' | 'split-horizontal' | 'gallery' = useMemo(() => {
    if (dynamicStage === null) return 'focus'
    const resolved = resolveDynamicStageLayout(
      dynamicStage.layout,
      containerNarrow,
      dynamicLayoutOverride,
    )
    return resolved === 'split-vertical' ? 'split-horizontal' : resolved
  }, [dynamicStage, containerNarrow, dynamicLayoutOverride])

  const moreMenuItems = useMemo<readonly MenuEntry[]>(() => {
    const entries: MenuEntry[] = [
      {
        type: 'label',
        id: 'engine-status',
        text: t('stage.audioEngineLabel', { engine: activeEngineLabel }),
      },
    ]
    if (showLayoutToggle && !isViewingHistorical) {
      entries.push({ type: 'separator', id: 'sep-layout' })
      entries.push({
        type: 'label',
        id: 'layout-label',
        text: t('stage.layoutMenuLabel'),
      })
      if (hasDynamicStage) {
        entries.push(
          {
            id: 'layout-dynamic-focus',
            label: t('stage.layoutTabs'),
            ...(displayedDynamicLayout === 'focus' ? { icon: <IconCheckOutlineRegular size={14} /> } : {}),
          },
          {
            id: 'layout-dynamic-split',
            label: t('stage.layoutSplit'),
            ...(displayedDynamicLayout === 'split-horizontal' ? { icon: <IconCheckOutlineRegular size={14} /> } : {}),
          },
          {
            id: 'layout-dynamic-gallery',
            label: t('stage.layoutGallery'),
            ...(displayedDynamicLayout === 'gallery' ? { icon: <IconCheckOutlineRegular size={14} /> } : {}),
          },
        )
      } else {
        entries.push(
          {
            id: 'layout-legacy-tabs',
            label: t('stage.layoutTabs'),
            ...(activeLayoutMode === 'tabs' ? { icon: <IconCheckOutlineRegular size={14} /> } : {}),
          },
          {
            id: 'layout-legacy-split',
            label: t('stage.layoutSplit'),
            ...(activeLayoutMode === 'split' ? { icon: <IconCheckOutlineRegular size={14} /> } : {}),
          },
        )
      }
    }
    entries.push(
      { type: 'separator', id: 'sep-export' },
      {
        id: 'export-markdown',
        label: t('export.markdown'),
        icon: <IconDeliverDocRegular size={16} />,
      },
      {
        id: 'export-anki',
        label: t('export.ankiCsv'),
        icon: <IconLayersOutlineRegular size={16} />,
      },
      {
        id: 'export-html',
        label: t('export.offlineHtml'),
        icon: <IconDownloadOutlineRegular size={16} />,
      },
      {
        id: 'export-latex-tex',
        label: t('export.latexTex'),
        icon: <IconCodeOutlineRegular size={16} />,
      },
    )
    if (isLive && onExportCourse !== undefined) {
      entries.push({
        id: 'export-latex-pdf',
        label: t('export.latexPdf'),
        icon: <IconDownloadOutlineRegular size={16} />,
      })
    }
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
      if ((projectedView?.phase === 'IDLE' || projectedView?.phase === 'COMPLETED') && onStartCourse !== undefined) {
        entries.push({
          id: 'new-course',
          label: t('stage.newCourse'),
          icon: <IconSparkleRegular size={16} />,
        })
      }
      if (
        projectedView !== null
        && projectedView.phase !== 'IDLE'
        && projectedView.phase !== 'COMPLETED'
        && onAbortCourse !== undefined
      ) {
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
    showLayoutToggle,
    isViewingHistorical,
    hasDynamicStage,
    displayedDynamicLayout,
    activeLayoutMode,
    isLive,
    onExportCourse,
    hostTtsStatus?.state,
    onSignInForTts,
    projectedView,
    onStartCourse,
    onAbortCourse,
    backendActive,
  ])

  const handleMoreMenuSelect = useCallback((id: string) => {
    setMoreMenuOpen(false)
    if (id === 'layout-dynamic-focus') {
      setDynamicLayoutOverride('focus')
    } else if (id === 'layout-dynamic-split') {
      setDynamicLayoutOverride('split-horizontal')
    } else if (id === 'layout-dynamic-gallery') {
      setDynamicLayoutOverride('gallery')
    } else if (id === 'layout-legacy-tabs') {
      handleSetLayoutMode('tabs')
    } else if (id === 'layout-legacy-split') {
      handleSetLayoutMode('split')
    } else if (id === 'tts-signin') {
      onSignInForTts?.()
    } else if (id === 'export-markdown') {
      void handleExportFormat('markdown')
    } else if (id === 'export-anki') {
      void handleExportFormat('anki_csv')
    } else if (id === 'export-html') {
      void handleExportFormat('offline_html')
    } else if (id === 'export-latex-tex') {
      void handleExportFormat('latex_tex')
    } else if (id === 'export-latex-pdf') {
      void handleExportFormat('latex_pdf')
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
  }, [
    handleSetLayoutMode,
    onSignInForTts,
    handleExportFormat,
    handleEnterDemo,
    handleReturnToLive,
    handleExitDemo,
    onAbortCourse,
  ])

  const handleCloseMoreMenu = useCallback(() => {
    setMoreMenuOpen(false)
  }, [])

  const handleRequestIdleLaunch = useCallback(() => {
    setIdleLaunchRequested(true)
  }, [])

  const handleSelectDynamicModule = useCallback((moduleId: string) => {
    setSelectedModuleId(moduleId)
  }, [])

  const handleSetDynamicLayout = useCallback((next: StageLayout) => {
    setDynamicLayoutOverride(next)
  }, [])

  const dynamicLayoutOptions = useMemo(
    () => [
      { value: 'focus' as const, label: t('stage.layoutTabs') },
      { value: 'split-horizontal' as const, label: t('stage.layoutSplit') },
      { value: 'gallery' as const, label: t('stage.layoutGallery') },
    ],
    [t],
  )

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
    ? (isCompleted ? liveDeliveredTotal : Math.max(projectedView.plannedBeatsCount ?? 0, liveDeliveredTotal))
    : 0

  const segmentTotal = isLive ? livePlannedTotal : totalMockBeats
  const segmentActiveIndex = isLive ? liveCurrentCount - 1 : player.currentBeatIndex
  const segmentDeliveredCount = isLive ? liveDeliveredTotal : totalMockBeats

  const isLiveQaPaused =
    liveBufferSnapshot.pauseReason === 'qa' || liveBufferSnapshot.pauseReason === 'qa-pending'
  const canLiveStepPrev = isLive && !isLiveQaPaused && liveBufferSnapshot.displayIndex > 0
  const canLiveStepNext =
    isLive
    && !isLiveQaPaused
    && liveBufferSnapshot.displayIndex >= 0
    && liveBufferSnapshot.displayIndex < liveBufferSnapshot.totalFrames - 1

  const transcriptBeats = useMemo<readonly TranscriptBeatItem[]>(() => {
    if (isLive) {
      if (liveBufferSnapshot.state.frames.length > 0) {
        return liveBufferSnapshot.state.frames.map((frame, index) => ({
          index,
          beatId: frame.beatId,
          spokenScript: frame.spokenScript,
        }))
      }
      return projection.beats.map((beat, index) => ({
        index,
        beatId: beat.beatId,
        spokenScript: beat.spokenScript,
      }))
    }
    return player.script.beats.map((beat, index) => ({
      index,
      beatId: beat.beatId,
      spokenScript: beat.spokenScript,
    }))
  }, [isLive, liveBufferSnapshot.state.frames, projection, player.script.beats])

  const handleSelectTranscriptBeat = useCallback(
    (index: number) => {
      if (isLive) {
        liveBufferRef.current?.seekToBeat(index)
      } else {
        ttsQueueRef.current?.stop()
        setPlayer(prev => ({ ...seekBeat(prev, index), isPlaying: false }))
      }
    },
    [isLive],
  )

  const liveAtTailIdle = isLive
    && liveBufferSnapshot.totalFrames > 0
    && liveBufferSnapshot.displayIndex >= liveBufferSnapshot.totalFrames - 1
    && (liveTtsSnapshot.status === 'idle' || liveTtsSnapshot.status === 'stopped')

  const multiViewIsPlaying = isLive
    ? (!liveBufferSnapshot.paused && liveTtsSnapshot.status === 'playing')
    : player.isPlaying

  const handleToggleMultiViewPlay = useCallback(() => {
    if (isLive) {
      if (liveAtTailIdle) {
        void resolvedAudioOutput.unlock()
        liveBufferRef.current?.seekToBeat(0, { play: true })
        return
      }
      liveBufferRef.current?.toggleManualPause()
    } else {
      if (!player.isPlaying) void resolvedAudioOutput.unlock()
      setPlayer(prev => toggleBeatPlayback(prev))
    }
  }, [isLive, liveAtTailIdle, player.isPlaying, resolvedAudioOutput])

  const handleCloseTranscript = useCallback(() => {
    setTranscriptOpen(false)
  }, [])

  const handleStageKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (isIdleHero || isPlanning || activeQaOpen || pendingRaiseHand !== null) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (isEditableShortcutTarget(event.target)) return

    if (event.key === ' ' || event.code === 'Space') {
      event.preventDefault()
      if (isLive) {
        if (!isLiveQaPaused && liveBufferSnapshot.totalFrames > 0) {
          liveBufferRef.current?.toggleManualPause()
        }
      } else if (totalMockBeats > 0) {
        if (!player.isPlaying) void resolvedAudioOutput.unlock()
        setPlayer(prev => toggleBeatPlayback(prev))
      }
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      if (isLive) {
        if (canLiveStepPrev) liveBufferRef.current?.stepPrevious()
      } else if (canStepPrev) {
        ttsQueueRef.current?.stop()
        setPlayer(prev => stepBeatBackward(prev))
      }
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      if (isLive) {
        if (canLiveStepNext) liveBufferRef.current?.stepNext()
      } else if (canStepNext) {
        ttsQueueRef.current?.stop()
        setPlayer(prev => stepBeatForward(prev))
      }
      return
    }
    const lower = event.key.toLowerCase()
    if (lower === 'h') {
      event.preventDefault()
      handleDockRaiseHand()
    } else if (lower === 't') {
      if (transcriptBeats.length > 0) {
        event.preventDefault()
        setTranscriptOpen(prev => !prev)
      }
    } else if (lower === 'm') {
      event.preventDefault()
      handleToggleVoice()
    } else if (lower === 'f' && onToggleFullscreen !== undefined) {
      event.preventDefault()
      onToggleFullscreen()
    }
  }, [
    isIdleHero,
    isPlanning,
    activeQaOpen,
    pendingRaiseHand,
    isLive,
    isLiveQaPaused,
    liveBufferSnapshot.totalFrames,
    totalMockBeats,
    player.isPlaying,
    resolvedAudioOutput,
    canLiveStepPrev,
    canStepPrev,
    canLiveStepNext,
    canStepNext,
    handleDockRaiseHand,
    transcriptBeats.length,
    handleToggleVoice,
    onToggleFullscreen,
  ])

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

  const handleExitHistorical = useCallback(() => {
    setHistoricalCourseId(null)
  }, [])

  const handleSelectHistoricalView = useCallback((mode: CourseStageViewMode) => {
    if (mode !== 'theater') setHistoricalViewMode(mode)
  }, [])

  const handleHistoricalTogglePlay = useCallback(() => {}, [])

  if (isViewingHistorical && historicalState !== null) {
    const historicalTitle = historicalState.outline?.title ?? historicalState.planningTopic ?? historicalCourseId
    const currentTitle = projection?.outline?.title ?? projection?.planningTopic ?? ''
    return (
      <div
        ref={rootRef}
        className={css.root}
        data-testid="course-stage-root"
        data-stage-source="historical"
        data-course-phase={historicalState.phase}
        data-historical-course-id={historicalCourseId}
      >
        <header className={css.topBar}>
          <div className={css.topLeft}>
            <StateDot state="done" size={8} />
            <h2 className={css.courseTitle}>{historicalTitle}</h2>
          </div>
          <div className={css.topRight}>
            <div className={css.topIcons}>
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
          </div>
        </header>

        <div className={css.historicalBanner} role="status" data-testid="course-historical-banner">
          <div className={css.infoBannerMain}>
            <Tag tone="info">{t('hub.reviewCourse')}</Tag>
            <span className={css.bannerText}>
              {currentTitle.length > 0
                ? t('stage.historicalBanner', { title: historicalTitle, current: currentTitle })
                : t('stage.historicalBannerSolo', { title: historicalTitle })}
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            data-testid="course-historical-return"
            onClick={handleExitHistorical}
          >
            {t('stage.historicalReturnCurrent')}
          </Button>
        </div>

        {historicalUsingFallback && (
          <div className={css.historicalFallbackNote} role="status" data-testid="course-historical-fallback">
            {t('stage.historicalFallbackNote')}
          </div>
        )}

        <div className={css.subBar} data-testid="course-stage-subbar">
          <div className={css.viewSwitcher} role="tablist" aria-label={t('view.switcherLabel')}>
            {HISTORICAL_VIEW_TABS.map(tab => (
              <ViewTabButton
                key={tab.id}
                id={tab.id}
                label={t(tab.labelKey)}
                active={historicalViewMode === tab.id}
                onSelect={handleSelectHistoricalView}
              />
            ))}
          </div>
        </div>

        <div className={css.stageWorkspace}>
          {historicalLoading ? (
            <div className={css.planningWrap} role="status" data-testid="course-historical-loading">
              <span>{t('stage.historicalLoading')}</span>
            </div>
          ) : (
            <CourseMultiView
              viewMode={historicalViewMode}
              courseState={historicalState}
              extraFlashcards={historicalFlashcards}
              activeBeatIndex={historicalBeatIndex}
              isPlaying={false}
              playbackRate={audioPrefsSnapshot.playbackRate}
              onSelectBeat={setHistoricalBeatIndex}
              onTogglePlay={handleHistoricalTogglePlay}
              onAskAnchor={openRaiseHandPopover}
              onExport={handleExportFormat}
              canExportPdf={isLive && onExportCourse !== undefined}
              t={t}
            />
          )}
        </div>
      </div>
    )
  }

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
          prefillTopic={idlePrefill}
          onReturnToCurrentLesson={backendActive && idleLaunchRequested ? handleReturnToLive : undefined}
          t={t}
        />
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className={css.root}
      data-testid="course-stage-root"
      data-stage-source={isLive ? 'live' : 'mock'}
      data-course-phase={isLive && projectedView !== null ? projectedView.phase : 'TEACHING'}
      onKeyDown={handleStageKeyDown}
    >
      <header className={css.topBar}>
        <div className={css.topLeft}>
          <StateDot state={headerDotState} size={headerDotState === 'ongoing' ? 14 : 8} />
          <Tooltip
            label={titleTooltip}
            side="bottom"
            delayMs={250}
            portal
            onlyWhenClipped={headerSubtitle.length === 0}
          >
            <h2 className={css.courseTitle}>{headerTitle}</h2>
          </Tooltip>
          {isMock && <Tag tone="info">{t('stage.mockBadge')}</Tag>}
        </div>

        <div className={css.topRight}>
          {showLayoutToggle && (hasDynamicStage ? (
            <SegmentedControl
              id="course-stage-dynamic-layout"
              value={displayedDynamicLayout}
              options={dynamicLayoutOptions}
              onChange={handleSetDynamicLayout}
              label={t('stage.layoutSwitcher')}
              className={css.layoutControl}
            />
          ) : (
            <SegmentedControl
              id="course-stage-layout"
              value={activeLayoutMode}
              options={layoutOptions}
              onChange={handleSetLayoutMode}
              label={t('stage.layoutSwitcher')}
              className={css.layoutControl}
            />
          ))}

          <div className={css.topIcons}>
            {coStudyStatus?.available === true && onShareCoStudy !== undefined && (
              <Tooltip label={t('costudy.shareButton')} side="bottom" portal disabled={coStudyPopoverOpen}>
                <button
                  type="button"
                  className={clsx(css.iconBtn, (displayedCoStudyLink !== null || coStudyPopoverOpen) && css.iconBtnActive)}
                  aria-label={t('costudy.shareButton')}
                  aria-expanded={coStudyPopoverOpen}
                  disabled={sharingCoStudy}
                  data-testid="course-costudy-share-btn"
                  onClick={handleOpenCoStudyPopover}
                >
                  <IconShareOutlineRegular size={15} />
                </button>
              </Tooltip>
            )}

            {onToggleFloat !== undefined && (
              <Tooltip
                label={isFloating ? t('stage.floatDock') : t('stage.floatOpen')}
                side="bottom"
                portal
              >
                <button
                  type="button"
                  className={clsx(css.iconBtn, isFloating && css.iconBtnActive)}
                  aria-label={isFloating ? t('stage.floatDock') : t('stage.floatOpen')}
                  aria-pressed={isFloating}
                  data-testid="course-float-toggle"
                  onClick={onToggleFloat}
                >
                  <IconWindowOutlineRegular size={15} />
                </button>
              </Tooltip>
            )}

            {onToggleFullscreen !== undefined && (
              <Tooltip
                label={isFullscreen ? t('stage.fullscreenExit') : t('stage.fullscreenEnter')}
                side="bottom"
                portal
              >
                <button
                  type="button"
                  className={clsx(css.iconBtn, isFullscreen && css.iconBtnActive)}
                  aria-label={isFullscreen ? t('stage.fullscreenExit') : t('stage.fullscreenEnter')}
                  aria-pressed={isFullscreen}
                  data-testid="course-fullscreen-toggle"
                  onClick={onToggleFullscreen}
                >
                  <IconFullscreenOutlineRegular size={15} />
                </button>
              </Tooltip>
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

      {coStudyPopoverOpen && onShareCoStudy !== undefined && (
        <CourseCoStudySharePopover
          sharing={sharingCoStudy}
          onConfirm={handleConfirmCoStudyShare}
          onCancel={handleCancelCoStudyShare}
          t={t}
        />
      )}

      {displayedCoStudyLink !== null && (
        <div className={css.infoBanner} role="status" data-testid="course-costudy-banner">
          <div className={css.infoBannerMain}>
            <StateDot state="done" size={8} />
            <Tag tone="info">{t('costudy.liveBadge')}</Tag>
            <span className={css.bannerText}>{t('costudy.isolationNote')}</span>
          </div>
          <Button variant="outline" size="sm" data-testid="course-costudy-copy" onClick={handleCopyCoStudyLink}>
            {t('costudy.copyLink')}
          </Button>
        </div>
      )}

      {isLive && projectedView !== null && (
        projectedView.phase === 'COMPLETED'
        || (projectedView.phase === 'IDLE' && projectedView.lastSummary !== null)
      ) && (
        <div className={css.infoBanner} role="status" data-testid="course-completed-banner">
          <div className={css.infoBannerMain}>
            <StateDot state="done" size={8} />
            <Tag tone="success">{t('stage.phaseCompleted')}</Tag>
            <span className={css.bannerText}>
              {projectedView.lastSummary !== null && projectedView.lastSummary.length > 0
                ? t('stage.completedNotice', { summary: projectedView.lastSummary })
                : t('stage.completedReviewHint')}
            </span>
          </div>
          {onStartCourse !== undefined && (
            <Button
              variant="outline"
              size="sm"
              data-testid="course-new-lesson-button"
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

      {!isPlanning && (
        <div className={css.subBar} data-testid="course-stage-subbar">
          <div className={css.viewSwitcher} role="tablist" aria-label={t('view.switcherLabel')}>
            {STAGE_VIEW_TABS.map(tab => (
              <ViewTabButton
                key={tab.id}
                id={tab.id}
                label={t(tab.labelKey)}
                active={viewMode === tab.id}
                onSelect={setViewMode}
              />
            ))}
          </div>
          <div className={css.subBarRight}>
            <Menu
              open={modeMenuOpen}
              onClose={handleCloseModeMenu}
              align="end"
              side="bottom"
              portal
              items={pedagogyMenuItems}
              onSelect={handleSelectPedagogyMode}
              anchor={(
                <Tooltip
                  label={t(pedagogyModeLabelKey(activePedagogyMode))}
                  side="bottom"
                  portal
                  disabled={modeMenuOpen}
                >
                  <button
                    type="button"
                    className={css.modeTriggerBtn}
                    aria-label={t(pedagogyModeLabelKey(activePedagogyMode))}
                    aria-haspopup="menu"
                    aria-expanded={modeMenuOpen}
                    data-testid="course-pedagogy-mode-button"
                    data-pedagogy-mode={activePedagogyMode}
                    onClick={handleToggleModeMenu}
                  >
                    <IconSparkleRegular size={12} />
                    <span className={css.modeTriggerLabel}>{t(pedagogyModeLabelKey(activePedagogyMode))}</span>
                    <IconChevronDownOutlineRegular size={11} />
                  </button>
                </Tooltip>
              )}
            />
          </div>
        </div>
      )}

      <div className={css.stageWorkspace}>
        {isPlanning ? (
          <CoursePlanningCard
            topic={projectedView.title.length > 0 ? projectedView.title : t('tab.title')}
            goal={projection.planningGoal}
            targetLevel={projection.outline?.targetLevel ?? projection.planningTargetLevel}
            plannedBeatsCount={projection.planningBeatsCount ?? null}
            verifiedArtifacts={projection.planningArtifacts ?? projection.outline?.verifiedArtifacts ?? []}
            chapters={projection.planningChapters}
            onUpdateOutlineChapters={onUpdateOutlineChapters}
            onAbortCourse={onAbortCourse}
            t={t}
          />
        ) : (
          <>
            {viewMode !== 'theater' ? (
              <CourseMultiView
                viewMode={viewMode}
                courseState={currentExportState}
                extraFlashcards={extraFlashcards}
                activeBeatIndex={segmentActiveIndex}
                isPlaying={multiViewIsPlaying}
                playbackRate={audioPrefsSnapshot.playbackRate}
                onSelectBeat={handleSelectTranscriptBeat}
                onTogglePlay={handleToggleMultiViewPlay}
                onAskAnchor={openRaiseHandPopover}
                onWidgetAction={onWidgetAction}
                onExport={handleExportFormat}
                canExportPdf={isLive && onExportCourse !== undefined}
                t={t}
              />
            ) : hasDynamicStage ? (
              <DynamicStageSurface
                scene={dynamicStage}
                containerNarrow={containerNarrow}
                layoutOverride={dynamicLayoutOverride}
                activeModuleOverride={selectedModuleId}
                theme={theme}
                onSelectModule={handleSelectDynamicModule}
                onAskAnchor={openRaiseHandPopover}
                onRunLabCode={onRunLabCode}
                onSubmitLabWork={onSubmitLabWork}
                onOpenDocument={onOpenDocument}
                onOpenWeb={onOpenWeb}
                onOpenTerminal={onOpenTerminal}
                onWidgetAction={onWidgetAction}
                onTranscribeVoice={onTranscribeVoice}
                hostSttAvailable={hostSttStatus?.available ?? false}
                isCompleted={isCompleted}
                t={t}
              />
            ) : isStalledBeforeBeat1 ? (
              <CourseStalledCard
                topic={projectedView?.title.length ? projectedView.title : t('tab.title')}
                elapsedSeconds={preparingElapsedSeconds}
                resuming={nudgingStalled}
                onContinue={onNudgeStalledCourse === undefined ? undefined : handleContinueStalled}
                onAbortCourse={onAbortCourse}
                t={t}
              />
            ) : isWaitingForBeat1 ? (
              <CoursePlanningCard
                topic={projectedView?.title.length ? projectedView.title : t('tab.title')}
                goal={projection.planningGoal}
                targetLevel={projection.outline?.targetLevel ?? projection.planningTargetLevel}
                plannedBeatsCount={projection.outline?.beatsCount ?? projection.planningBeatsCount ?? null}
                elapsedSeconds={preparingElapsedSeconds}
                verifiedArtifacts={projection.outline?.verifiedArtifacts ?? projection.planningArtifacts ?? []}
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
                      onRunCode={onRunLabCode}
                      onSubmitCode={onSubmitLabWork}
                      onOpenLocalFile={onOpenDocument}
                      onOpenTerminal={onOpenTerminal}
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
              </>
            )}

            {viewMode === 'theater' && activeCheckpoint !== null && (
              <CourseCheckpointCard
                checkpoint={activeCheckpoint}
                simSnapshotSummary={simSnapshotSummary}
                onSubmitCheckpoint={onSubmitCheckpoint}
                onSkipCheckpoint={onSkipCheckpoint}
                onTranscribeVoice={onTranscribeVoice}
                hostSttAvailable={hostSttStatus?.available ?? false}
                t={t}
              />
            )}

            {pendingRaiseHand !== null && !activeQaOpen && (
              <CourseRaiseHandPopover
                anchorLabel={pendingRaiseHand.label}
                onSubmit={handleSubmitRaiseHandPopover}
                onCancel={handleCancelRaiseHandPopover}
                onTranscribeVoice={onTranscribeVoice}
                hostSttAvailable={hostSttStatus?.available ?? false}
                t={t}
              />
            )}

            {isLive && projectedView?.qa !== null && projectedView?.qa !== undefined && (() => {
              const qaAnchor = projectedView.qa.anchor
              const qaMod = qaAnchor.moduleId !== undefined
                ? projection.stage?.modules[qaAnchor.moduleId]
                : undefined
              const qaContextTitle = qaMod !== undefined
                ? qaMod.title
                : (qaAnchor.pane === 'code'
                  ? t('stage.paneCode')
                  : qaAnchor.pane === 'sim'
                    ? t('stage.paneSim')
                    : (hasDynamicStage ? headerTitle : t('stage.paneMath')))
              const targetBeatId = projectedView.qa.resumeCursor.beatId
              const beatIdx = targetBeatId !== null
                ? projection.beats.findIndex(b => b.beatId === targetBeatId)
                : -1
              const qaResumeBeatLabel = beatIdx >= 0
                ? t('stage.beatSegment', { index: String(beatIdx + 1) })
                : (liveCurrentCount > 0
                  ? t('stage.beatSegment', { index: String(liveCurrentCount) })
                  : t('stage.phaseTeaching'))
              return (
                <QaOverlay
                  qaSessionId={projectedView.qa.qaSessionId}
                  contextTitle={qaContextTitle}
                  serializedContext={projectedView.qa.serializedContext ?? qaAnchor.excerpt ?? ''}
                  question={projectedView.qa.question}
                  answerStatus={projectedView.qa.answerStatus}
                  answerText={projectedView.qa.answerText}
                  resumeBeatLabel={qaResumeBeatLabel}
                  liveSession={liveQaHost}
                  onBackToClass={handleBackToClass}
                  t={t}
                />
              )
            })()}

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

          {transcriptOpen && transcriptBeats.length > 0 && (
            <CourseTranscriptDrawer
              beats={transcriptBeats}
              activeIndex={segmentActiveIndex}
              onSelectBeat={handleSelectTranscriptBeat}
              onClose={handleCloseTranscript}
              t={t}
            />
          )}

          {captionScript !== null && (() => {
            const latestBeatModuleId = isLive ? projectedView?.latestBeat?.syncTarget?.moduleId : undefined
            const activeStageModuleId = hasDynamicStage
              ? ((selectedModuleId !== null && dynamicStage.modules[selectedModuleId] !== undefined
                ? selectedModuleId
                : dynamicStage.activeModuleIds[0]) ?? null)
              : null
            const isCaptionStale =
              isLive
              && !isCompleted
              && hasDynamicStage
              && latestBeatModuleId !== undefined
              && dynamicStage.modules[latestBeatModuleId] !== undefined
              && activeStageModuleId !== null
              && latestBeatModuleId !== activeStageModuleId
              && !dynamicStage.activeModuleIds.includes(latestBeatModuleId)
            return (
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
                  {isCaptionStale && (
                    <span className={css.captionStaleBadge} data-testid="course-caption-stale-badge">
                      {t('stage.staleCaptionBadge')}
                    </span>
                  )}
                  <span
                    className={clsx(
                      css.captionText,
                      !captionExpanded && css.captionClamped,
                      isCaptionStale && css.captionStale,
                    )}
                  >
                    {captionScript}
                  </span>
                  {captionExpanded
                    ? <IconChevronDownOutlineRegular size={14} className={css.captionChevron} />
                    : <IconChevronUpOutlineRegular size={14} className={css.captionChevron} />}
                </button>
              </div>
            )
          })()}

          <div className={css.dockControls}>
            <div className={css.dockLeft}>
              {isLive ? (
                <>
                  {liveBufferSnapshot.totalFrames > 0 && !isLiveQaPaused && (
                    <>
                      <Tooltip label={t('stage.prevBeat')} side="bottom" delayMs={250} portal>
                        <button
                          type="button"
                          className={css.iconBtn}
                          aria-label={t('stage.prevBeat')}
                          data-testid="course-live-prev-beat"
                          disabled={!canLiveStepPrev}
                          onClick={() => liveBufferRef.current?.stepPrevious()}
                        >
                          <IconChevronLeftOutlineRegular size={15} />
                        </button>
                      </Tooltip>

                      <Tooltip
                        label={multiViewIsPlaying ? t('stage.pause') : t('stage.play')}
                        side="bottom"
                        delayMs={250}
                        portal
                      >
                        <button
                          type="button"
                          className={clsx(css.iconBtn, css.playBtn)}
                          aria-label={multiViewIsPlaying ? t('stage.pause') : t('stage.play')}
                          data-testid="course-live-pause-toggle"
                          onClick={handleToggleMultiViewPlay}
                        >
                          {multiViewIsPlaying
                            ? <IconPauseOutlineRegular size={15} />
                            : <IconPlayOutlineRegular size={15} />}
                        </button>
                      </Tooltip>

                      <Tooltip label={t('stage.nextBeat')} side="bottom" delayMs={250} portal>
                        <button
                          type="button"
                          className={css.iconBtn}
                          aria-label={t('stage.nextBeat')}
                          data-testid="course-live-next-beat"
                          disabled={!canLiveStepNext}
                          onClick={() => liveBufferRef.current?.stepNext()}
                        >
                          <IconChevronRightOutlineRegular size={15} />
                        </button>
                      </Tooltip>

                      <Tooltip label={t('stage.replayBeat')} side="bottom" delayMs={250} portal>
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
                <div className={css.progressTrack}>
                  {Array.from({ length: segmentTotal }, (_, idx) => {
                    let segState: 'played' | 'active' | 'buffered' | 'upcoming' = 'upcoming'
                    if (idx < segmentActiveIndex) {
                      segState = 'played'
                    } else if (idx === segmentActiveIndex) {
                      segState = 'active'
                    } else if (idx < segmentDeliveredCount) {
                      segState = 'buffered'
                    }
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
                    const canScrubLiveSegment =
                      !isLiveQaPaused
                      && liveBufferSnapshot.totalFrames > 0
                      && idx < liveBufferSnapshot.totalFrames
                    if (canScrubLiveSegment) {
                      return (
                        <Tooltip key={idx} label={t('stage.beatSegment', { index: String(idx + 1) })} side="top" portal>
                          <button
                            type="button"
                            className={css.progressSegmentBtn}
                            data-segment-state={segState}
                            data-testid={`course-live-beat-segment-${idx + 1}`}
                            aria-label={t('stage.beatSegment', { index: String(idx + 1) })}
                            onClick={() => liveBufferRef.current?.seekToBeat(idx)}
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
                  {livePlannedTotal > 0 && projectedView.plannedBeatsCount !== null
                    ? t('stage.liveBeatProgress', {
                      count: String(liveCurrentCount),
                      total: String(livePlannedTotal),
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

              {isLive && !isCompleted && liveBufferSnapshot.isBehindLatest && (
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
              {transcriptBeats.length > 0 && (
                <Tooltip label={t('stage.transcriptToggle')} side="top" portal>
                  <button
                    type="button"
                    className={clsx(css.iconBtn, transcriptOpen && css.iconBtnActive)}
                    aria-pressed={transcriptOpen}
                    aria-label={t('stage.transcriptToggle')}
                    data-testid="course-transcript-toggle"
                    onClick={() => { setTranscriptOpen(prev => !prev) }}
                  >
                    <IconChecklistOutlineRegular size={15} />
                  </button>
                </Tooltip>
              )}

              <Tooltip label={t('stage.playbackSpeed')} side="bottom" delayMs={250} portal>
                <button
                  type="button"
                  className={css.speedBtn}
                  aria-label={t('stage.playbackSpeed')}
                  data-testid="course-speed-button"
                  data-speed={String(audioPrefsSnapshot.playbackRate)}
                  onClick={handleCyclePlaybackRate}
                >
                  {t('stage.speedBadge', { rate: String(audioPrefsSnapshot.playbackRate) })}
                </button>
              </Tooltip>

              <Tooltip label={voiceTooltip} side="bottom" delayMs={250} portal>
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

              <Tooltip label={t('stage.raiseHand')} side="bottom" delayMs={250} portal>
                <button
                  type="button"
                  className={css.raiseHandBtn}
                  aria-label={t('stage.raiseHand')}
                  data-testid="course-raise-hand-button"
                  disabled={activeQaOpen || isCompleted}
                  onClick={handleDockRaiseHand}
                >
                  <IconQuestionOutlineRegular size={14} />
                  <span className={css.raiseHandLabel}>{t('stage.raiseHand')}</span>
                </button>
              </Tooltip>
            </div>
          </div>

          {!isCompleted && (
            <div className={css.steeringRow} data-testid="course-steering-bar">
              <div className={css.steeringChips} role="group" aria-label={t('steer.groupLabel')}>
                {STEERING_SIGNALS.map(item => (
                  <SteeringChipButton
                    key={item.id}
                    id={item.id}
                    label={t(item.labelKey)}
                    active={lastSteeredSignal === item.id}
                    onSteer={handleSteerSignal}
                  />
                ))}
              </div>
              {lastSteeredSignal !== null && (
                <span className={css.steeringFeedback} data-testid="course-steering-feedback">
                  {t('steer.sent')}
                </span>
              )}
            </div>
          )}
        </footer>
      )}
    </div>
  )
}
