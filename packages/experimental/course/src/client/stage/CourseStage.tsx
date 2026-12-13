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
  CodeRunOutput,
  CourseCoStudyShareInfo,
  CourseCoStudyStatus,
  CourseExportFormat,
  CourseExportValue,
  CourseOutlineChapter,
  CoursePane,
  CoursePhase,
  CourseRemoteQaAnchor,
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
import { buildCourseExportArtifact } from '../../export.ts'
import type { WidgetActionEvent } from '../../widget-protocol.ts'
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
import {
  getSharedCourseAudioPreferences,
  type CourseAudioPreferences,
  type CourseAudioPreferencesStore,
} from '../audio/audio-preferences.ts'
import { COURSE_PLAYBACK_RATES, type CoursePlaybackRate } from '../audio/wsola.ts'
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
import type { CourseStageTabParams } from '../course-tab-definition.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import {
  COURSE_QA_CONVERSATION_SLOT,
  type CourseStageTabInjected,
  type LiveQaHost,
} from '../qa-live-session.ts'
import { MathBoard } from './MathBoard.tsx'
import { CodeStage } from './CodeStage.tsx'
import { CourseMultiView } from './CourseMultiView.tsx'
import type { CourseVoiceTranscriber } from './CourseVoiceButton.tsx'
import { DynamicStageSurface, resolveDynamicStageLayout } from './DynamicStageSurface.tsx'
import { SimStage, type SimHostTheme } from './SimStage.tsx'
import { QaOverlay } from './QaOverlay.tsx'
import {
  CourseCheckpointCard,
  CourseIdleHero,
  CoursePlanningCard,
  CourseRaiseHandPopover,
  CourseTranscriptDrawer,
  type CourseStartPreferences,
  type TranscriptBeatItem,
} from './CoursePanels.tsx'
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
  readonly onExportCourse?: ((format: CourseExportFormat) => Promise<CourseExportValue>) | undefined
  /** Optional LiveShare Co-Study availability & active classroom share links. */
  readonly coStudyStatus?: CourseCoStudyStatus | undefined
  /** Optional callback publishing a LiveShare Co-Study classroom link. */
  readonly onShareCoStudy?: (() => Promise<CourseCoStudyShareInfo | null>) | undefined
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
  /** Optional external hook running learner code in an editable Lab module via Host `ctx.shell`. */
  readonly onRunLabCode?: ((request: {
    readonly moduleId?: string | undefined
    readonly filePath: string
    readonly language: string
    readonly content: string
  }) => Promise<CodeRunOutput>) | undefined
  /** Optional external hook submitting learner lab code and output back to the live tutor. */
  readonly onSubmitLabWork?: ((request: {
    readonly moduleId?: string | undefined
    readonly filePath: string
    readonly language: string
    readonly content: string
    readonly runOutput?: CodeRunOutput | undefined
  }) => void | Promise<void>) | undefined
  /** Optional callback opening a workspace document/file inside right-Sidebar Document Preview. */
  readonly onOpenDocument?: ((uri: string, page?: number) => void) | undefined
  /** Optional callback opening a web URL inside right-Sidebar Browser. */
  readonly onOpenWeb?: ((url: string) => void) | undefined
  /** Optional callback opening a right-Sidebar Terminal tab beside the Lab. */
  readonly onOpenTerminal?: (() => void) | undefined
  /** Optional external hook sending interactive micro-widget events (and optional visual snapshots) to Host. */
  readonly onWidgetAction?: ((event: WidgetActionEvent) => void | Promise<void>) | undefined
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
    ...(anchor.moduleId === undefined ? {} : { moduleId: anchor.moduleId }),
    ...(anchor.moduleKind === undefined ? {} : { moduleKind: anchor.moduleKind }),
  }
}

function phaseDotState(phase: CoursePhase | null): StateDotState {
  switch (phase) {
    case 'PLANNING': return 'ongoing'
    case 'TEACHING':
    case 'COMPLETED': return 'done'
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

function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  if (target.closest('[contenteditable="true"], .cm-editor') !== null) return true
  return false
}

function isCourseStageTabParams(value: unknown): value is CourseStageTabParams {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.beatId !== undefined && typeof record.beatId !== 'string') return false
  if (
    record.pane !== undefined
    && record.pane !== 'math'
    && record.pane !== 'code'
    && record.pane !== 'sim'
  ) {
    return false
  }
  if (record.moduleId !== undefined && typeof record.moduleId !== 'string') return false
  if (record.pendingSelectionExcerpt !== undefined && typeof record.pendingSelectionExcerpt !== 'string') {
    return false
  }
  return (
    record.beatId !== undefined
    || record.pane !== undefined
    || record.moduleId !== undefined
    || record.pendingSelectionExcerpt !== undefined
  )
}

interface PendingRaiseHand {
  readonly anchor: QaAnchor
  readonly label: string
  readonly mockWasPlaying: boolean
}

const PEDAGOGY_MODES: readonly { readonly id: PedagogyMode; readonly labelKey: CourseLocaleKey }[] = [
  { id: 'lecture', labelKey: 'mode.lecture' },
  { id: 'socratic', labelKey: 'mode.socratic' },
  { id: 'workshop', labelKey: 'mode.workshop' },
  { id: 'feynman', labelKey: 'mode.feynman' },
  { id: 'roleplay', labelKey: 'mode.roleplay' },
  { id: 'podcast', labelKey: 'mode.podcast' },
  { id: 'deep_read', labelKey: 'mode.deepRead' },
  { id: 'drill', labelKey: 'mode.drill' },
]

const STEERING_SIGNALS: readonly {
  readonly id: CourseSteeringSignal
  readonly labelKey: CourseLocaleKey
}[] = [
  { id: 'slower', labelKey: 'steer.slower' },
  { id: 'faster', labelKey: 'steer.faster' },
  { id: 'analogy', labelKey: 'steer.analogy' },
  { id: 'hands_on', labelKey: 'steer.handsOn' },
]

const STAGE_VIEW_TABS: readonly {
  readonly id: CourseStageViewMode
  readonly labelKey: CourseLocaleKey
}[] = [
  { id: 'theater', labelKey: 'view.theater' },
  { id: 'notes', labelKey: 'view.notes' },
  { id: 'mindmap', labelKey: 'view.mindmap' },
  { id: 'audio', labelKey: 'view.audio' },
  { id: 'flashcards', labelKey: 'view.flashcards' },
]

function pedagogyModeLabelKey(mode: PedagogyMode): CourseLocaleKey {
  return PEDAGOGY_MODES.find(item => item.id === mode)?.labelKey ?? 'mode.lecture'
}

function triggerBrowserDownload(artifact: CourseExportValue): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return
  }
  const blob = new Blob([artifact.content], { type: artifact.mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = artifact.filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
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
  const [sharingCoStudy, setSharingCoStudy] = useState(false)
  const [captionExpanded, setCaptionExpanded] = useState(false)
  const [transcriptOpen, setTranscriptOpen] = useState(false)
  const [idleLaunchRequested, setIdleLaunchRequested] = useState(false)
  const [pendingRaiseHand, setPendingRaiseHand] = useState<PendingRaiseHand | null>(null)
  const [idlePrefill, setIdlePrefill] = useState<{ readonly topic: string; readonly revision: number } | null>(null)
  const lastHandledNavRevRef = useRef(0)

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
  const resolvedAudioPrefs = useMemo(
    () => audioPreferences ?? getSharedCourseAudioPreferences(),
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

  useEffect(() => {
    ttsQueueRef.current?.setPlaybackRate(audioPrefsSnapshot.playbackRate)
    liveTtsQueueRef.current?.setPlaybackRate(audioPrefsSnapshot.playbackRate)
  }, [audioPrefsSnapshot.playbackRate])

  useEffect(() => {
    ttsQueueRef.current?.setDefaultVoice(audioPrefsSnapshot.voiceMode)
    liveTtsQueueRef.current?.setDefaultVoice(audioPrefsSnapshot.voiceMode)
  }, [audioPrefsSnapshot.voiceMode])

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
          if (paused.activeQa !== null) {
            startMockQaStream(paused.activeQa.serialized, paused.activeQa.question)
          }
          return paused
        })
      }
      const simSnapshot = isLive && projectedView !== null ? projectedView.simParams : undefined
      if (isLive && onRaiseHand !== undefined) {
        const trimmedQuestion = question?.trim()
        const detail = {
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
          setPlayer(prev => (prev.isPlaying ? { ...prev, isPlaying: false } : prev))
        }
      }
      setPendingRaiseHand({ anchor, label, mockWasPlaying })
    },
    [isLive, player.isPlaying],
  )

  const handleSubmitRaiseHandPopover = useCallback(
    (question: string) => {
      if (pendingRaiseHand === null) return
      const target = pendingRaiseHand
      setPendingRaiseHand(null)
      commitRaiseHand(target.anchor, target.label, question)
    },
    [pendingRaiseHand, commitRaiseHand],
  )

  const handleCancelRaiseHandPopover = useCallback(() => {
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
      const summary = Object.entries(readouts)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(', ')
      const anchor: QaAnchor = {
        pane: 'sim',
        refId: simState.simId,
        excerpt: summary.length > 0 ? `${simState.title} (${summary})` : simState.title,
      }
      openRaiseHandPopover(anchor, anchor.excerpt ?? simState.title)
    },
    [openRaiseHandPopover],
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
    async (topic: string, preferences?: CourseStartPreferences) => {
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
    openRaiseHandPopover({ pane: activePane, excerpt: fallbackExcerpt }, fallbackExcerpt)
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
    openRaiseHandPopover,
  ])

  const isPlanning = isLive && projectedView !== null && projectedView.phase === 'PLANNING'
  const showLayoutToggle = !isPlanning && populatedCount >= 2

  // Clear pending raise-hand popover when entering Q&A, planning, or idle hero.
  useEffect(() => {
    if (activeQaOpen || isPlanning || isIdleHero) {
      setPendingRaiseHand(null)
    }
  }, [activeQaOpen, isPlanning, isIdleHero])

  // Apply explicit navigation intents from Chat tool cards (`beatId`/`pane`) or text selection (`pendingSelectionExcerpt`).
  useEffect(() => {
    if (navigationRequest === undefined || navigationRequest.revision <= lastHandledNavRevRef.current) {
      return
    }
    lastHandledNavRevRef.current = navigationRequest.revision
    const { beatId, pane, moduleId, pendingSelectionExcerpt } = navigationRequest.params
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
      if (isIdleHero) {
        setIdlePrefill({ topic: excerpt.slice(0, 280), revision: navigationRequest.revision })
      } else if (!isPlanning && !activeQaOpen) {
        openRaiseHandPopover(
          { pane: pane ?? activePane, excerpt: excerpt.slice(0, 600) },
          excerpt.slice(0, 120),
        )
      }
    }
  }, [
    navigationRequest,
    isLive,
    isIdleHero,
    isPlanning,
    activeQaOpen,
    activePane,
    handleSelectPane,
    openRaiseHandPopover,
  ])

  const activePedagogyMode: PedagogyMode = (isLive ? projection.pedagogyMode : undefined) ?? localPedagogyMode

  const currentExportState = useMemo<CourseState>(() => {
    if (isLive && effectiveLiveProjection !== null) return effectiveLiveProjection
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
  }, [isLive, effectiveLiveProjection, activePedagogyMode, player])

  const handleExportFormat = useCallback(async (format: CourseExportFormat) => {
    if (isLive && onExportCourse !== undefined) {
      const artifact = await onExportCourse(format)
      triggerBrowserDownload(artifact)
      return
    }
    triggerBrowserDownload(buildCourseExportArtifact(currentExportState, format))
  }, [isLive, onExportCourse, currentExportState])

  const handleSelectPedagogyMode = useCallback((modeId: string) => {
    setModeMenuOpen(false)
    const matched = PEDAGOGY_MODES.find(item => item.id === modeId)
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
  const handleShareCoStudyClick = useCallback(() => {
    if (onShareCoStudy === undefined || sharingCoStudy) return
    setSharingCoStudy(true)
    void onShareCoStudy().then((info) => {
      if (info !== null) setActiveCoStudyLink(info.link)
    }, () => {}).finally(() => {
      setSharingCoStudy(false)
    })
  }, [onShareCoStudy, sharingCoStudy])

  const handleCopyCoStudyLink = useCallback(() => {
    if (displayedCoStudyLink === null || typeof globalThis.navigator === 'undefined') return
    const nav: { readonly clipboard?: Partial<Clipboard> } = globalThis.navigator
    const clip = nav.clipboard
    if (clip !== undefined && typeof clip.writeText === 'function') {
      void clip.writeText(displayedCoStudyLink).catch(() => {})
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

  const moreMenuItems = useMemo<readonly MenuEntry[]>(() => {
    const entries: MenuEntry[] = [
      {
        type: 'label',
        id: 'engine-status',
        text: t('stage.audioEngineLabel', { engine: activeEngineLabel }),
      },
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
    } else if (id === 'export-markdown') {
      void handleExportFormat('markdown')
    } else if (id === 'export-anki') {
      void handleExportFormat('anki_csv')
    } else if (id === 'export-html') {
      void handleExportFormat('offline_html')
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
  }, [onSignInForTts, handleExportFormat, handleEnterDemo, handleReturnToLive, handleExitDemo, onAbortCourse])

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

  const displayedDynamicLayout: 'focus' | 'split-horizontal' | 'gallery' = useMemo(() => {
    if (dynamicStage === null) return 'focus'
    const resolved = resolveDynamicStageLayout(
      dynamicStage.layout,
      containerNarrow,
      dynamicLayoutOverride,
    )
    return resolved === 'split-vertical' ? 'split-horizontal' : resolved
  }, [dynamicStage, containerNarrow, dynamicLayoutOverride])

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

  const handleToggleMultiViewPlay = useCallback(() => {
    if (isLive) {
      liveBufferRef.current?.toggleManualPause()
    } else {
      if (!player.isPlaying) void resolvedAudioOutput.unlock()
      setPlayer(prev => toggleBeatPlayback(prev))
    }
  }, [isLive, player.isPlaying, resolvedAudioOutput])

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

          {coStudyStatus?.available === true && onShareCoStudy !== undefined && (
            <Tooltip label={t('costudy.shareButton')} side="bottom" portal>
              <button
                type="button"
                className={clsx(css.iconBtn, displayedCoStudyLink !== null && css.iconBtnActive)}
                aria-label={t('costudy.shareButton')}
                disabled={sharingCoStudy}
                data-testid="course-costudy-share-btn"
                onClick={handleShareCoStudyClick}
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
                <button
                  type="button"
                  className={css.modeTriggerBtn}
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
                activeBeatIndex={segmentActiveIndex}
                isPlaying={isLive ? !liveBufferSnapshot.paused && liveTtsSnapshot.status === 'playing' : player.isPlaying}
                playbackRate={audioPrefsSnapshot.playbackRate}
                onSelectBeat={handleSelectTranscriptBeat}
                onTogglePlay={handleToggleMultiViewPlay}
                onAskAnchor={openRaiseHandPopover}
                onWidgetAction={onWidgetAction}
                onExport={handleExportFormat}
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

          {transcriptOpen && transcriptBeats.length > 0 && (
            <CourseTranscriptDrawer
              beats={transcriptBeats}
              activeIndex={segmentActiveIndex}
              onSelectBeat={handleSelectTranscriptBeat}
              onClose={handleCloseTranscript}
              t={t}
            />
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
                  {liveBufferSnapshot.totalFrames > 0 && !isLiveQaPaused && (
                    <>
                      <Tooltip label={t('stage.prevBeat')} side="top" portal>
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
                        label={liveBufferSnapshot.paused ? t('stage.play') : t('stage.pause')}
                        side="top"
                        portal
                      >
                        <button
                          type="button"
                          className={clsx(css.iconBtn, css.playBtn)}
                          aria-label={liveBufferSnapshot.paused ? t('stage.play') : t('stage.pause')}
                          data-testid="course-live-pause-toggle"
                          onClick={() => liveBufferRef.current?.toggleManualPause()}
                        >
                          {liveBufferSnapshot.paused
                            ? <IconPlayOutlineRegular size={15} />
                            : <IconPauseOutlineRegular size={15} />}
                        </button>
                      </Tooltip>

                      <Tooltip label={t('stage.nextBeat')} side="top" portal>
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

              <Tooltip label={t('stage.playbackSpeed')} side="top" portal>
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

              <Tooltip label={t('stage.raiseHand')} side="top" portal>
                <button
                  type="button"
                  className={css.raiseHandBtn}
                  aria-label={t('stage.raiseHand')}
                  data-testid="course-raise-hand-button"
                  disabled={activeQaOpen}
                  onClick={handleDockRaiseHand}
                >
                  <IconQuestionOutlineRegular size={14} />
                  <span className={css.raiseHandLabel}>{t('stage.raiseHand')}</span>
                </button>
              </Tooltip>
            </div>
          </div>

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
  useTabInfo,
  SessionProvider,
  renderSlot,
  courseActions,
  retainQaSession,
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
  const [hostTtsStatus, setHostTtsStatus] = useState<CourseTtsStatus | undefined>(
    () => ttsStatus?.getSnapshot(),
  )
  const [hostSttStatus, setHostSttStatus] = useState<CourseSttStatus | undefined>(
    () => sttStatus?.getSnapshot(),
  )
  const [coStudyStatus, setCoStudyStatus] = useState<CourseCoStudyStatus | undefined>(undefined)

  useEffect(() => {
    const fetchCoStudy = courseActions?.getCoStudyStatus
    if (fetchCoStudy === undefined) {
      setCoStudyStatus(undefined)
      return
    }
    let cancelled = false
    void fetchCoStudy().then((res) => {
      if (!cancelled && res.ok) setCoStudyStatus(res.value)
    }, () => {})
    return () => { cancelled = true }
  }, [courseActions?.getCoStudyStatus])
  const [canOpenSignIn, setCanOpenSignIn] = useState<boolean>(
    () => accountSignInAvailable?.getSnapshot() ?? false,
  )
  const raiseHandAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (onStageVisibilityChange === undefined) return
    onStageVisibilityChange(tabInfo?.tab.visible ?? false)
    return () => {
      onStageVisibilityChange(false)
    }
  }, [onStageVisibilityChange, tabInfo?.tab.visible])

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
    if (sttStatus === undefined) {
      setHostSttStatus(undefined)
      return
    }
    setHostSttStatus(sttStatus.getSnapshot())
    return sttStatus.subscribe(() => {
      setHostSttStatus(sttStatus.getSnapshot())
    })
  }, [sttStatus])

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
    async (topic: string, preferences?: CourseStartPreferences) => {
      if (courseActions === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.startCourse({
          topic,
          ...(preferences?.targetLevel === undefined ? {} : { targetLevel: preferences.targetLevel }),
          ...(preferences?.outlineGoal === undefined ? {} : { outlineGoal: preferences.outlineGoal }),
          ...(preferences?.startMode === undefined ? {} : { startMode: preferences.startMode }),
          ...(preferences?.pedagogyMode === undefined ? {} : { pedagogyMode: preferences.pedagogyMode }),
        })
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions],
  )

  const handleUpdateOutlineChapters = useCallback(
    async (chapters: readonly CourseOutlineChapter[], confirm: boolean) => {
      if (courseActions?.updateOutlineChapters === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.updateOutlineChapters(chapters, confirm)
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions],
  )

  const handleRunLabCode = useCallback(
    async (request: {
      readonly moduleId?: string | undefined
      readonly filePath: string
      readonly language: string
      readonly content: string
    }): Promise<CodeRunOutput> => {
      if (courseActions?.runLabCode === undefined) {
        return {
          stdout: '',
          stderr: t('code.runnerUnavailable'),
          exit_code: 1,
        }
      }
      const result = await courseActions.runLabCode({
        filePath: request.filePath,
        language: request.language,
        content: request.content,
        ...(request.moduleId === undefined ? {} : { moduleId: request.moduleId }),
      })
      if (!result.ok) {
        setRemoteError(result.error.message)
        return {
          stdout: '',
          stderr: result.error.message,
          exit_code: 1,
        }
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
      if (courseActions?.submitLabWork === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.submitLabWork({
          filePath: request.filePath,
          language: request.language,
          content: request.content,
          ...(request.moduleId === undefined ? {} : { moduleId: request.moduleId }),
          ...(request.runOutput === undefined ? {} : { runOutput: request.runOutput }),
        })
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions],
  )

  const handleWidgetAction = useCallback(
    async (event: WidgetActionEvent) => {
      if (courseActions?.submitWidgetAction === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.submitWidgetAction({
          moduleId: event.moduleId,
          widgetType: event.widgetType,
          actionType: event.actionType,
          summary: event.summary,
          ...(event.payload === undefined ? {} : { payload: event.payload }),
          ...(event.snapshotImage === undefined ? {} : { snapshotImage: event.snapshotImage }),
        })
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
        readonly question?: string | undefined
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

  const handleSetPedagogyMode = useCallback(
    async (mode: PedagogyMode) => {
      if (courseActions?.setPedagogyMode === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.setPedagogyMode(mode)
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions],
  )

  const handleSteerCourse = useCallback(
    async (signal: CourseSteeringSignal, note?: string) => {
      if (courseActions?.steerCourse === undefined) return
      setRemoteError(null)
      try {
        const result = await courseActions.steerCourse(signal, note)
        if (!result.ok) setRemoteError(result.error.message)
      } catch (error: unknown) {
        setRemoteError(error instanceof Error ? error.message : String(error))
      }
    },
    [courseActions],
  )

  const handleExportCourse = useCallback(
    async (format: CourseExportFormat): Promise<CourseExportValue> => {
      if (courseActions?.exportCourse !== undefined) {
        const result = await courseActions.exportCourse(format)
        if (result.ok) return result.value
        setRemoteError(result.error.message)
      }
      if (projection !== null && projection !== undefined) {
        return buildCourseExportArtifact(projection, format)
      }
      throw new Error('No active course to export')
    },
    [courseActions, projection],
  )

  const handleTranscribeVoice = useMemo<CourseVoiceTranscriber | undefined>(() => {
    const fn = courseActions?.transcribeVoice
    if (fn === undefined) return undefined
    return async (request, signal) => {
      const result = await fn(request, signal)
      if (!result.ok) throw new Error(result.error.message)
      return result.value
    }
  }, [courseActions?.transcribeVoice])

  const handleShareCoStudy = useCallback(async (): Promise<CourseCoStudyShareInfo | null> => {
    const fn = courseActions?.shareCoStudyClassroom
    if (fn === undefined) return null
    setRemoteError(null)
    try {
      const res = await fn(projection?.outline?.title ?? projection?.planningTopic ?? undefined)
      if (!res.ok) {
        setRemoteError(res.error.message)
        return null
      }
      setCoStudyStatus(prev => ({
        available: true,
        activeShares: [res.value, ...(prev?.activeShares.filter(s => s.shareId !== res.value.shareId) ?? [])],
      }))
      return res.value
    } catch (error: unknown) {
      setRemoteError(error instanceof Error ? error.message : String(error))
      return null
    }
  }, [courseActions?.shareCoStudyClassroom, projection?.outline?.title, projection?.planningTopic])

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
