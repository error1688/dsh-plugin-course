/**
 * Pure ordered per-beat visual buffering queue:
 * when a single model turn emits multiple beats rapidly into `projection.beatFrames`,
 * this module buffers them in commit order and slices Math Board, Code Stage,
 * Interactive Sim, narration captions, and Checkpoint visibility to the currently
 * playing beat, advancing beat-by-beat as `TtsQueue` completes each beat (or by
 * estimated duration when voice is disabled). Supports raise-hand pause / back-to-class
 * resume, explicit jump-to-latest catch-up, and full backward compatibility with
 * legacy projections that carry no `beatFrames`.
 * @module @deepseek-ai/dsh-course/client/live-beat-buffer
 */

import type {
  CodeFileState,
  CourseBeatFrame,
  CourseState,
  MathStep,
  SimStageState,
  StageModule,
} from '../types.ts'
import type { TtsQueue, TtsQueueBeat } from './audio/tts-queue.ts'

/**
 * Default maximum duration (ms) to keep holding the previous beat's stage frame at tail-idle
 * while an unspoken visual update (`unspokenVisualCount > 0`) awaits its matching `speak_beat`.
 */
export const DEFAULT_UNSPOKEN_VISUAL_HOLD_TIMEOUT_MS = 1500

/**
 * Default maximum duration (ms) to remain in `'qa-pending'` waiting for Host `PAUSED_QA`
 * before automatically resuming live playback so a slow/failed raise-hand RPC never freezes the stage.
 */
export const DEFAULT_QA_PENDING_TIMEOUT_MS = 15_000

/**
 * Why automatic live beat advancement is currently paused:
 * - `'qa-pending'`: learner clicked raise-hand locally; waiting for Host projection to enter `PAUSED_QA`.
 * - `'qa'`: Host projection is in `PAUSED_QA`; leaving `PAUSED_QA` automatically resumes.
 * - `'manual'`: learner clicked Pause in the Live toolbar.
 */
export type LiveBeatPauseReason = 'qa-pending' | 'qa' | 'manual' | null

/** Active pause reason discriminant (non-null). */
export type ActiveLiveBeatPauseReason = Exclude<LiveBeatPauseReason, null>

/** Discriminated pause state enforcing that `paused` and `pauseReason` never disagree. */
export type LiveBeatPauseState =
  | { readonly paused: false; readonly pauseReason: null }
  | { readonly paused: true; readonly pauseReason: ActiveLiveBeatPauseReason }

/** Pure immutable state of the ordered per-beat visual buffer. */
export type LiveBeatBufferState = {
  /** Course identity key used to reset the cursor when a brand-new course begins. */
  readonly courseKey: string | null
  /** Whether an initial projection baseline has been observed (distinguishes refresh/attach from live arrival). */
  readonly attached: boolean
  /**
   * Highest `beatSeq` already considered historical or admitted for playback.
   * On first attach to a populated Session (refresh/re-entry), initialized to the
   * latest existing `beatSeq` so historical beats are skipped; only newly pushed
   * beats with `beatSeq > committedBeatSeq` auto-play.
   */
  readonly committedBeatSeq: number
  /** Ordered beat frames observed from the Host `'course'` projection. */
  readonly frames: readonly CourseBeatFrame[]
  /** Index of the beat frame currently presented on screen (`-1` when none / legacy). */
  readonly displayIndex: number
  /** True once playback finished the final known beat and is idle waiting for new beats. */
  readonly atTailIdle: boolean
} & LiveBeatPauseState

/** Configuration options for {@link reconcileLiveBeatBuffer} and {@link LiveBeatBufferController}. */
export interface LiveBeatBufferOptions {
  /**
   * Skip auto-playing historical beats already committed before the stage attached
   * (e.g. browser refresh or switching back to an in-progress session). Defaults to `true`.
   */
  readonly skipHistoricalOnAttach?: boolean | undefined
  /**
   * Maximum hold duration (ms) at tail-idle when `unspokenVisualCount > 0` before releasing
   * pure-visual stage updates. Defaults to {@link DEFAULT_UNSPOKEN_VISUAL_HOLD_TIMEOUT_MS} (`1500` ms).
   * Set to `0` to release immediately at tail-idle.
   */
  readonly unspokenVisualHoldTimeoutMs?: number | undefined
  /**
   * Maximum duration (ms) to stay in `'qa-pending'` waiting for Host `PAUSED_QA` before
   * recovering via `resumeFromQa()`. Defaults to {@link DEFAULT_QA_PENDING_TIMEOUT_MS} (`15_000` ms).
   * Set to `0` to disable automatic timeout fallback.
   */
  readonly qaPendingTimeoutMs?: number | undefined
}

function pauseStateFor(reason: LiveBeatPauseReason): LiveBeatPauseState {
  if (reason === null) {
    return { paused: false, pauseReason: null }
  }
  return { paused: true, pauseReason: reason }
}

/**
 * Derive whether the live beat buffer is paused from its authoritative `pauseReason` field.
 * @param state - immutable buffer state.
 * @returns `true` when `state.pauseReason !== null`.
 */
export function isLiveBeatBufferPaused(state: LiveBeatBufferState): boolean {
  return state.pauseReason !== null
}

function resolveBufferTimeoutMs(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return fallback
  return Math.trunc(value)
}

/** Snapshot cache of historical math steps, code-file revisions, sim mounts, and stage modules observed on the client. */
export interface LiveVisualSnapshotCache {
  readonly mathSteps?: ReadonlyMap<string, MathStep> | undefined
  readonly codeFiles: ReadonlyMap<string, CodeFileState>
  readonly sims: ReadonlyMap<string, SimStageState>
  readonly stageModules?: ReadonlyMap<string, StageModule> | undefined
}

/** Result of reconciling a new Host `CourseState` against {@link LiveBeatBufferState}. */
export interface ReconcileLiveBeatBufferResult {
  readonly state: LiveBeatBufferState
  /** Playback intent the controller should execute on `TtsQueue`. */
  readonly action:
    | { readonly kind: 'none' }
    | { readonly kind: 'stop' }
    | { readonly kind: 'playFrom'; readonly index: number }
    | { readonly kind: 'pauseForQa' }
    | { readonly kind: 'resumeFromQa'; readonly index: number }
}

/** Immutable observable snapshot exposed by {@link LiveBeatBufferController}. */
export interface LiveBeatBufferSnapshot {
  readonly state: LiveBeatBufferState
  readonly activeFrame: CourseBeatFrame | null
  readonly committedBeatSeq: number
  readonly totalFrames: number
  readonly displayIndex: number
  readonly bufferedBehindCount: number
  readonly isBehindLatest: boolean
  readonly paused: boolean
  readonly pauseReason: LiveBeatPauseReason
  /** Projection sliced to `activeFrame` (or original `projection` when at tail or legacy). */
  readonly effectiveProjection: CourseState | null
}

/**
 * Create the initial idle state of {@link LiveBeatBufferState}.
 * @returns initial empty live beat buffer state.
 */
export function createLiveBeatBufferState(): LiveBeatBufferState {
  return {
    courseKey: null,
    attached: false,
    committedBeatSeq: 0,
    frames: [],
    displayIndex: -1,
    paused: false,
    pauseReason: null,
    atTailIdle: true,
  }
}

/**
 * Build a stable cache key for a code file at a specific revision.
 * @param filePath - workspace-relative code file path.
 * @param revision - monotonic code snapshot revision.
 * @returns composite cache key string.
 */
export function codeSnapshotKey(filePath: string, revision: number): string {
  return `${filePath}@r${revision}`
}

/**
 * Build a stable cache key for a mounted simulation revision.
 * @param simId - simulation identifier.
 * @param mountRevision - monotonic simulation mount revision.
 * @returns composite cache key string.
 */
export function simSnapshotKey(simId: string, mountRevision: number): string {
  return `${simId}@m${mountRevision}`
}

/**
 * Build a stable cache key for a dynamic stage module revision.
 * @param moduleId - stage module identifier.
 * @param revision - monotonic module snapshot revision.
 * @returns composite cache key string.
 */
export function stageModuleSnapshotKey(moduleId: string, revision: number): string {
  return `${moduleId}@r${revision}`
}

function courseKeyOf(projection: CourseState): string | null {
  if (projection.outline !== null) return projection.outline.courseId
  if (projection.planningTopic !== null) return `planning:${projection.planningTopic}`
  return null
}

function isFramePrefix(
  prev: readonly CourseBeatFrame[],
  next: readonly CourseBeatFrame[],
): boolean {
  if (next.length < prev.length) return false
  for (let i = 0; i < prev.length; i += 1) {
    const prevFrame = prev[i]
    const nextFrame = next[i]
    if (
      prevFrame === undefined
      || nextFrame === undefined
      || prevFrame.beatSeq !== nextFrame.beatSeq
      || prevFrame.beatId !== nextFrame.beatId
    ) {
      return false
    }
  }
  return true
}

/**
 * Convert ordered {@link CourseBeatFrame} records into {@link TtsQueueBeat} entries.
 * @param frames - ordered committed beat frames.
 * @returns queue beat descriptors matching `frames`.
 */
export function beatFramesToTtsBeats(frames: readonly CourseBeatFrame[]): readonly TtsQueueBeat[] {
  return frames.map(frame => ({
    beatId: frame.beatId,
    spokenScript: frame.spokenScript,
    speechRate: frame.speechRate,
    pauseAfterMs: frame.pauseAfterMs,
  }))
}

/**
 * Pure reducer reconciling an incoming Host `CourseState` projection into the
 * ordered visual buffer state and returning the corresponding `TtsQueue` action.
 * - Legacy projections (`beatFrames.length === 0`) keep `displayIndex = -1` and stop playback.
 * - Multiple beats arriving together start at the first newly arrived beat (never skipping).
 * - Entering `PAUSED_QA` pauses in place; leaving `PAUSED_QA` resumes from `displayIndex`.
 * @param prev - previous buffer state.
 * @param projection - latest Host `'course'` projection (or null/undefined).
 * @param options - optional attachment behavior configuration.
 * @returns next immutable buffer state and queue action.
 */
export function reconcileLiveBeatBuffer(
  prev: LiveBeatBufferState,
  projection: CourseState | null | undefined,
  options: LiveBeatBufferOptions = {},
): ReconcileLiveBeatBufferResult {
  const skipHistoricalOnAttach = options.skipHistoricalOnAttach ?? true

  if (projection === null || projection === undefined) {
    const reset = createLiveBeatBufferState()
    return { state: reset, action: prev.frames.length > 0 ? { kind: 'stop' } : { kind: 'none' } }
  }

  const nextFrames = projection.beatFrames
  const nextCourseKey = courseKeyOf(projection)
  const lastFrame = nextFrames.at(-1)

  // Legacy projection without beatFrames (or active course before first speak_beat):
  // mark `attached: true` with `committedBeatSeq: 0` so future live beats auto-play.
  if (lastFrame === undefined) {
    const reset: LiveBeatBufferState = {
      courseKey: nextCourseKey,
      attached: true,
      committedBeatSeq: 0,
      frames: [],
      displayIndex: -1,
      ...pauseStateFor(null),
      atTailIdle: true,
    }
    return { state: reset, action: prev.frames.length > 0 ? { kind: 'stop' } : { kind: 'none' } }
  }

  const latestBeatSeq = lastFrame.beatSeq
  const sameCourse =
    prev.frames.length > 0 &&
    prev.courseKey === nextCourseKey &&
    isFramePrefix(prev.frames, nextFrames)

  // First attach to a Session that ALREADY has historical beats (page refresh / session re-entry):
  // record `committedBeatSeq` to the latest existing beat and show the latest frame without auto-playing.
  if (!prev.attached && skipHistoricalOnAttach) {
    const startQaReason: LiveBeatPauseReason = projection.phase === 'PAUSED_QA' ? 'qa' : null
    return {
      state: {
        courseKey: nextCourseKey,
        attached: true,
        committedBeatSeq: latestBeatSeq,
        frames: nextFrames,
        displayIndex: nextFrames.length - 1,
        ...pauseStateFor(startQaReason),
        atTailIdle: true,
      },
      action: { kind: 'stop' },
    }
  }

  // Fresh course or diverged frame sequence (stage was already attached live, or skipHistoricalOnAttach=false).
  if (!sameCourse) {
    if (projection.phase === 'IDLE' || projection.phase === 'COMPLETED') {
      return {
        state: {
          courseKey: nextCourseKey,
          attached: true,
          committedBeatSeq: latestBeatSeq,
          frames: nextFrames,
          displayIndex: nextFrames.length - 1,
          ...pauseStateFor(null),
          atTailIdle: true,
        },
        action: { kind: 'stop' },
      }
    }
    const startQaReason: LiveBeatPauseReason = projection.phase === 'PAUSED_QA' ? 'qa' : null
    return {
      state: {
        courseKey: nextCourseKey,
        attached: true,
        committedBeatSeq: latestBeatSeq,
        frames: nextFrames,
        displayIndex: 0,
        ...pauseStateFor(startQaReason),
        atTailIdle: false,
      },
      action: startQaReason === 'qa' ? { kind: 'pauseForQa' } : { kind: 'playFrom', index: 0 },
    }
  }

  const firstNewIndex = nextFrames.findIndex(frame => frame.beatSeq > prev.committedBeatSeq)
  const hasNewBeats = firstNewIndex >= 0
  const nextCommittedBeatSeq = Math.max(prev.committedBeatSeq, latestBeatSeq)

  // Projection entered PAUSED_QA: pause in place at current displayIndex.
  if (projection.phase === 'PAUSED_QA') {
    const nextState: LiveBeatBufferState = {
      ...prev,
      attached: true,
      committedBeatSeq: nextCommittedBeatSeq,
      frames: nextFrames,
      ...pauseStateFor('qa'),
    }
    return {
      state: nextState,
      action: prev.pauseReason === 'qa' ? { kind: 'none' } : { kind: 'pauseForQa' },
    }
  }

  // Projection returned from PAUSED_QA to active class: resume from current displayIndex.
  // (`qa-pending` stays paused while an in-flight beat lands ahead of the Host's PAUSED_QA commit.)
  if (prev.pauseReason === 'qa') {
    const resumeIndex = Math.max(0, Math.min(nextFrames.length - 1, prev.displayIndex))
    const nextState: LiveBeatBufferState = {
      ...prev,
      attached: true,
      committedBeatSeq: nextCommittedBeatSeq,
      frames: nextFrames,
      displayIndex: resumeIndex,
      ...pauseStateFor(null),
      atTailIdle: prev.atTailIdle && !hasNewBeats,
    }
    if (nextState.atTailIdle) {
      return { state: nextState, action: { kind: 'none' } }
    }
    return {
      state: nextState,
      action: { kind: 'resumeFromQa', index: resumeIndex },
    }
  }

  // Course completed to IDLE/COMPLETED while already caught up at the tail.
  if ((projection.phase === 'IDLE' || projection.phase === 'COMPLETED') && !hasNewBeats && prev.atTailIdle) {
    return {
      state: { ...prev, attached: true, committedBeatSeq: nextCommittedBeatSeq, frames: nextFrames },
      action: { kind: 'none' },
    }
  }

  // New beats arrived after previous tail already finished (or after historical skip) -> start at first new beat.
  if (hasNewBeats && prev.atTailIdle) {
    if (isLiveBeatBufferPaused(prev)) {
      return {
        state: {
          ...prev,
          attached: true,
          committedBeatSeq: nextCommittedBeatSeq,
          frames: nextFrames,
          displayIndex: firstNewIndex,
          atTailIdle: false,
        },
        action: { kind: 'none' },
      }
    }
    return {
      state: {
        ...prev,
        attached: true,
        committedBeatSeq: nextCommittedBeatSeq,
        frames: nextFrames,
        displayIndex: firstNewIndex,
        atTailIdle: false,
      },
      action: { kind: 'playFrom', index: firstNewIndex },
    }
  }

  // Still playing or paused mid-queue: keep displayIndex intact; newly appended frames wait in buffer.
  return {
    state: {
      ...prev,
      attached: true,
      committedBeatSeq: nextCommittedBeatSeq,
      frames: nextFrames,
    },
    action: { kind: 'none' },
  }
}

/**
 * Pure transition when `TtsQueue` begins playing beat `index`.
 * @param state - current live beat buffer state.
 * @param index - zero-based beat index now playing.
 * @returns updated live beat buffer state.
 */
export function advanceLiveBeatBufferTo(
  state: LiveBeatBufferState,
  index: number,
): LiveBeatBufferState {
  if (state.frames.length === 0) return state
  const clamped = Math.max(0, Math.min(state.frames.length - 1, Math.trunc(index)))
  if (state.displayIndex === clamped && !state.atTailIdle) return state
  return {
    ...state,
    displayIndex: clamped,
    atTailIdle: false,
  }
}

/**
 * Pure transition when `TtsQueue` completes the last buffered beat.
 * @param state - current live beat buffer state.
 * @returns updated live beat buffer state marked tail-idle.
 */
export function markLiveBeatBufferTailIdle(state: LiveBeatBufferState): LiveBeatBufferState {
  if (state.atTailIdle) return state
  return {
    ...state,
    atTailIdle: true,
  }
}

/**
 * Pure transition pausing the buffer (for Q&A raise-hand or manual pause).
 * @param state - current live beat buffer state.
 * @param reason - active pause reason to record.
 * @returns updated paused live beat buffer state.
 */
export function pauseLiveBeatBuffer(
  state: LiveBeatBufferState,
  reason: ActiveLiveBeatPauseReason,
): LiveBeatBufferState {
  if (state.pauseReason === reason) return state
  return {
    ...state,
    ...pauseStateFor(reason),
  }
}

/**
 * Pure transition resuming the buffer from pause.
 * @param state - current live beat buffer state.
 * @returns updated resumed live beat buffer state.
 */
export function resumeLiveBeatBuffer(state: LiveBeatBufferState): LiveBeatBufferState {
  if (state.pauseReason === null) return state
  return {
    ...state,
    ...pauseStateFor(null),
  }
}

/**
 * Pure transition jumping immediately to the latest committed beat frame.
 * @param state - current live beat buffer state.
 * @returns updated live beat buffer state positioned at the latest frame.
 */
export function jumpLiveBeatBufferToLatest(state: LiveBeatBufferState): LiveBeatBufferState {
  if (state.frames.length === 0) return state
  const latestIndex = state.frames.length - 1
  return {
    ...state,
    displayIndex: latestIndex,
    atTailIdle: isLiveBeatBufferPaused(state),
  }
}

/**
 * Pure transition scrubbing the Live beat buffer to an explicit committed frame index.
 * When playback is active (or `options.play` is `true`), resumes playback from that beat;
 * when paused or already settled at tail idle, keeps the stage paused in review mode at
 * `index` so learners can inspect earlier boards without unexpected audio or auto-snap.
 * @param state - current immutable buffer state.
 * @param index - zero-based target frame index (clamped to `[0, frames.length - 1]`).
 * @param options - optional playback override (`play: true` starts speaking immediately).
 * @returns updated immutable buffer state.
 */
export function seekLiveBeatBufferTo(
  state: LiveBeatBufferState,
  index: number,
  options?: { readonly play?: boolean | undefined },
): LiveBeatBufferState {
  if (state.frames.length === 0) return state
  const clamped = Math.max(0, Math.min(state.frames.length - 1, Math.trunc(index)))
  const shouldPlay = options?.play ?? (!isLiveBeatBufferPaused(state) && !state.atTailIdle)
  if (shouldPlay) {
    return {
      ...state,
      displayIndex: clamped,
      ...pauseStateFor(null),
      atTailIdle: false,
    }
  }
  return {
    ...state,
    displayIndex: clamped,
    ...pauseStateFor('manual'),
    atTailIdle: false,
  }
}

/**
 * Slice a Host `CourseState` projection back to a buffered {@link CourseBeatFrame}
 * when visual playback is still behind the latest beat (`displayIndex < frames.length - 1`).
 * - When `frame === null` (legacy projection without `beatFrames`) or `isLatest === true`,
 *   returns `projection` untouched so latest live state and checkpoints are fully visible.
 * - When strictly behind latest, slices Math steps, Code files/highlights, Sim mount/params,
 *   active pane, beat captions, and holds back future checkpoints until their beat arrives.
 * @param projection - latest Host `CourseState`.
 * @param frame - buffered beat frame currently being presented, or `null`.
 * @param isLatest - whether `frame` is the final frame in `projection.beatFrames`.
 * @param cache - optional historical revision cache collected while projections streamed in.
 * @returns sliced `CourseState` representing the exact stage at `frame`.
 */
export function sliceProjectionToBeatFrame(
  projection: CourseState,
  frame: CourseBeatFrame | null,
  isLatest: boolean,
  cache?: LiveVisualSnapshotCache,
): CourseState {
  if (frame === null || isLatest) {
    return projection
  }

  // 1. Math Board: restore exact step sequence committed at `frame` (surviving later clearBoard).
  const currentStepsById = new Map<string, MathStep>()
  for (const step of projection.math.steps) {
    currentStepsById.set(step.stepId, step)
  }
  const mathSteps: MathStep[] = []
  for (const stepId of frame.mathStepIds) {
    const step = currentStepsById.get(stepId) ?? cache?.mathSteps?.get(stepId)
    if (step !== undefined) {
      mathSteps.push(step)
    }
  }

  // 2. Code Stage: show only files present at `frame`, restoring cached historical
  //    revisions when available and applying `frame.codeHighlightLines` on the active file.
  const slicedFiles: Record<string, CodeFileState> = {}
  for (const [filePath, revision] of Object.entries(frame.codeFileRevisions)) {
    const cached = cache?.codeFiles.get(codeSnapshotKey(filePath, revision))
    const base = cached ?? projection.code.files[filePath]
    if (base === undefined) continue
    const isActiveFile = filePath === frame.codeActiveFilePath
    slicedFiles[filePath] = {
      ...base,
      revision,
      highlightLines: isActiveFile ? frame.codeHighlightLines : base.highlightLines,
    }
  }

  // 3. Interactive Sim: absent until mounted; when mounted, restore cached mount or match params.
  let slicedSim: SimStageState | null = null
  if (frame.simId !== null) {
    const cachedSim = frame.simMountRevision === null
      ? undefined
      : cache?.sims.get(simSnapshotKey(frame.simId, frame.simMountRevision))
    const baseSim = cachedSim ?? (projection.sim?.simId === frame.simId ? projection.sim : null)
    if (baseSim !== null) {
      slicedSim = {
        ...baseSim,
        mountRevision: frame.simMountRevision ?? baseSim.mountRevision,
        params: frame.simParams,
      }
    }
  }

  // 4. Beats: keep beats up to `frame.beatSeq` so `latestBeat` matches the spoken narration.
  const slicedBeats = projection.beats.filter(beat => beat.beatSeq <= frame.beatSeq)

  // 5. Checkpoint: hold back a checkpoint introduced by a later beat until playback reaches it.
  const checkpointVisible =
    projection.activeCheckpoint !== null &&
    projection.activeCheckpoint.beatId === frame.beatId
  const slicedCheckpoint = checkpointVisible ? projection.activeCheckpoint : null
  const slicedPhase =
    projection.phase === 'CHECKPOINT' && !checkpointVisible ? 'TEACHING' : projection.phase

  // 6. Dynamic universal stage modules: restore layout, visible ids, revisions, and highlighted blocks.
  let slicedStage = projection.stage
  if (frame.moduleRevisions !== undefined && projection.stage !== undefined) {
    const restoredModules: Record<string, StageModule> = {}
    const restoredOrder: string[] = []
    for (const [modId, revision] of Object.entries(frame.moduleRevisions)) {
      const cachedMod = cache?.stageModules?.get(stageModuleSnapshotKey(modId, revision))
      const baseMod = cachedMod ?? projection.stage.modules[modId]
      if (baseMod === undefined) continue
      let nextMod: StageModule = baseMod
      if (baseMod.kind === 'canvas' && frame.highlightedBlocks !== undefined && modId in frame.highlightedBlocks) {
        nextMod = {
          ...baseMod,
          highlightedBlockId: frame.highlightedBlocks[modId] ?? null,
        }
      }
      restoredModules[modId] = nextMod
      restoredOrder.push(modId)
    }
    const activeIds = (frame.activeModuleIds ?? restoredOrder).filter(id => restoredModules[id] !== undefined)
    slicedStage = {
      layout: frame.stageLayout ?? projection.stage.layout,
      activeModuleIds: activeIds.length > 0 ? activeIds : restoredOrder.slice(0, 1),
      moduleOrder: restoredOrder,
      modules: restoredModules,
    }
  } else if (projection.stage !== undefined && frame.moduleRevisions === undefined) {
    slicedStage = undefined
  }

  const { stage: _omittedStage, ...projectionWithoutStage } = projection
  return {
    ...projectionWithoutStage,
    phase: slicedPhase,
    activePane: frame.activePane,
    math: {
      steps: mathSteps,
      highlightedStepId: frame.highlightedMathStepId,
    },
    code: {
      activeFilePath: frame.codeActiveFilePath,
      files: slicedFiles,
    },
    sim: slicedSim,
    ...(slicedStage === undefined ? {} : { stage: slicedStage }),
    beats: slicedBeats,
    activeCheckpoint: slicedCheckpoint,
  }
}

/**
 * Stateful, framework-agnostic coordinator coupling {@link reconcileLiveBeatBuffer}
 * and {@link sliceProjectionToBeatFrame} with a {@link TtsQueue}.
 */
export class LiveBeatBufferController {
  private readonly ttsQueue: TtsQueue
  private readonly options: LiveBeatBufferOptions
  private readonly unspokenHoldTimeoutMs: number
  private readonly qaPendingTimeoutMs: number
  private readonly mathCache = new Map<string, MathStep>()
  private readonly codeCache = new Map<string, CodeFileState>()
  private readonly simCache = new Map<string, SimStageState>()
  private readonly stageModuleCache = new Map<string, StageModule>()
  private readonly listeners = new Set<() => void>()

  private state: LiveBeatBufferState = createLiveBeatBufferState()
  private rawProjection: CourseState | null = null
  private snapshotCache: LiveBeatBufferSnapshot | null = null
  private unspokenHoldKey: string | null = null
  private unspokenHoldReleasedKey: string | null = null
  private unspokenHoldTimer: ReturnType<typeof setTimeout> | null = null
  private qaPendingTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  /**
   * @param ttsQueue - beat audio/timer queue whose `onBeatStart`/`onQueueComplete` drive advancement.
   * @param options - optional historical-skip and hold/recovery timeout configuration.
   */
  constructor(ttsQueue: TtsQueue, options: LiveBeatBufferOptions = {}) {
    this.ttsQueue = ttsQueue
    this.options = options
    this.unspokenHoldTimeoutMs = resolveBufferTimeoutMs(
      options.unspokenVisualHoldTimeoutMs,
      DEFAULT_UNSPOKEN_VISUAL_HOLD_TIMEOUT_MS,
    )
    this.qaPendingTimeoutMs = resolveBufferTimeoutMs(
      options.qaPendingTimeoutMs,
      DEFAULT_QA_PENDING_TIMEOUT_MS,
    )
  }

  /**
   * Subscribe to snapshot updates.
   * @param listener - callback invoked when the buffer snapshot changes.
   * @returns unsubscribe disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private resolvePrimaryModuleAhead(activeFrame: CourseBeatFrame | null): {
    readonly ahead: boolean
    readonly holdKey: string | null
  } {
    const rawStage = this.rawProjection?.stage
    const rawPrimaryId = rawStage?.activeModuleIds[0]
    if (
      activeFrame === null
      || activeFrame.moduleRevisions === undefined
      || rawStage === undefined
      || rawPrimaryId === undefined
    ) {
      return { ahead: false, holdKey: null }
    }
    const rawPrimaryModule = rawStage.modules[rawPrimaryId]
    if (rawPrimaryModule === undefined) {
      return { ahead: false, holdKey: null }
    }
    if (rawPrimaryModule.beatId === activeFrame.beatId) {
      return { ahead: false, holdKey: null }
    }
    if (activeFrame.beatId === this.rawProjection?.activeCheckpoint?.beatId) {
      return { ahead: false, holdKey: null }
    }
    const frameRevision = activeFrame.moduleRevisions[rawPrimaryId]
    const ahead = frameRevision === undefined || rawPrimaryModule.revision !== frameRevision
    if (!ahead) {
      return { ahead: false, holdKey: null }
    }
    return {
      ahead: true,
      holdKey: `${activeFrame.beatId}\0${rawPrimaryId}@r${rawPrimaryModule.revision}`,
    }
  }

  private resolveTailUnspokenHoldKey(): string | null {
    if (this.disposed || this.unspokenHoldTimeoutMs <= 0) return null
    const totalFrames = this.state.frames.length
    const isLatest = totalFrames > 0 && this.state.displayIndex === totalFrames - 1
    if (
      !isLatest
      || !this.state.atTailIdle
      || isLiveBeatBufferPaused(this.state)
      || this.rawProjection?.phase !== 'TEACHING'
      || (this.rawProjection.unspokenVisualCount ?? 0) <= 0
    ) {
      return null
    }
    const activeFrame = this.state.frames[this.state.displayIndex] ?? null
    return this.resolvePrimaryModuleAhead(activeFrame).holdKey
  }

  private clearUnspokenHoldTimer(): void {
    if (this.unspokenHoldTimer !== null) {
      clearTimeout(this.unspokenHoldTimer)
      this.unspokenHoldTimer = null
    }
  }

  private syncUnspokenVisualHoldTimer(): void {
    const candidateKey = this.resolveTailUnspokenHoldKey()
    if (candidateKey === null) {
      this.clearUnspokenHoldTimer()
      this.unspokenHoldKey = null
      this.unspokenHoldReleasedKey = null
      return
    }
    if (candidateKey === this.unspokenHoldReleasedKey) {
      this.clearUnspokenHoldTimer()
      this.unspokenHoldKey = null
      return
    }
    if (candidateKey === this.unspokenHoldKey && this.unspokenHoldTimer !== null) {
      return
    }
    this.clearUnspokenHoldTimer()
    this.unspokenHoldKey = candidateKey
    this.unspokenHoldReleasedKey = null
    this.unspokenHoldTimer = setTimeout(() => {
      this.unspokenHoldTimer = null
      if (this.disposed || this.unspokenHoldKey !== candidateKey) return
      this.unspokenHoldKey = null
      this.unspokenHoldReleasedKey = candidateKey
      this.emit()
    }, this.unspokenHoldTimeoutMs)
  }

  private clearQaPendingTimer(): void {
    if (this.qaPendingTimer !== null) {
      clearTimeout(this.qaPendingTimer)
      this.qaPendingTimer = null
    }
  }

  private syncQaPendingTimer(forceRearm: boolean): void {
    if (this.disposed || this.qaPendingTimeoutMs <= 0 || this.state.pauseReason !== 'qa-pending') {
      this.clearQaPendingTimer()
      return
    }
    if (!forceRearm && this.qaPendingTimer !== null) {
      return
    }
    this.clearQaPendingTimer()
    this.qaPendingTimer = setTimeout(() => {
      this.qaPendingTimer = null
      if (this.disposed || this.state.pauseReason !== 'qa-pending') return
      this.resumeFromQa()
    }, this.qaPendingTimeoutMs)
  }

  private pruneStageModuleCache(projection: CourseState): void {
    const referenced = new Set<string>()
    for (const frame of projection.beatFrames) {
      if (frame.moduleRevisions === undefined) continue
      for (const [moduleId, revision] of Object.entries(frame.moduleRevisions)) {
        referenced.add(stageModuleSnapshotKey(moduleId, revision))
      }
    }
    if (projection.stage !== undefined) {
      for (const mod of Object.values(projection.stage.modules)) {
        referenced.add(stageModuleSnapshotKey(mod.moduleId, mod.revision))
      }
    }
    for (const key of this.stageModuleCache.keys()) {
      if (!referenced.has(key)) {
        this.stageModuleCache.delete(key)
      }
    }
  }

  private resumeQueueAt(
    index: number,
    options?: { readonly playIfStopped?: boolean | undefined },
  ): void {
    const snap = this.ttsQueue.getSnapshot()
    if (snap.status === 'paused' && snap.currentIndex === index) {
      this.ttsQueue.resume()
    } else if (options?.playIfStopped !== false) {
      this.ttsQueue.playFrom(index)
    }
  }

  /**
   * Read the current immutable buffer snapshot (cached for React `useSyncExternalStore`).
   * @returns current live beat buffer snapshot.
   */
  getSnapshot(): LiveBeatBufferSnapshot {
    if (this.snapshotCache === null) {
      const totalFrames = this.state.frames.length
      const activeFrame: CourseBeatFrame | null = this.state.displayIndex >= 0
        ? (this.state.frames[this.state.displayIndex] ?? null)
        : null
      const bufferedBehindCount =
        totalFrames > 0 && this.state.displayIndex >= 0
          ? Math.max(0, totalFrames - 1 - this.state.displayIndex)
          : 0
      const isLatest = totalFrames > 0 && this.state.displayIndex === totalFrames - 1
      const paused = isLiveBeatBufferPaused(this.state)
      const { ahead: primaryModuleAhead, holdKey } = this.resolvePrimaryModuleAhead(activeFrame)
      const holdStageForPlayingBeat =
        isLatest
        && !paused
        && primaryModuleAhead
        && (
          !this.state.atTailIdle
          || (holdKey !== null && this.unspokenHoldKey === holdKey)
        )
      const effectiveProjection = this.rawProjection === null
        ? null
        : sliceProjectionToBeatFrame(
          this.rawProjection,
          activeFrame,
          isLatest && !holdStageForPlayingBeat,
          {
            mathSteps: this.mathCache,
            codeFiles: this.codeCache,
            sims: this.simCache,
            stageModules: this.stageModuleCache,
          },
        )
      this.snapshotCache = {
        state: this.state,
        activeFrame,
        committedBeatSeq: this.state.committedBeatSeq,
        totalFrames,
        displayIndex: this.state.displayIndex,
        bufferedBehindCount,
        isBehindLatest: bufferedBehindCount > 0,
        paused,
        pauseReason: this.state.pauseReason,
        effectiveProjection,
      }
    }
    return this.snapshotCache
  }

  /**
   * Feed the latest Host `'course'` projection into the buffer, caching intermediate
   * code/sim revisions and synchronizing `TtsQueue` without disrupting active playback.
   * @param projection - latest Host projection or null/undefined.
   */
  ingestProjection(projection: CourseState | null | undefined): void {
    if (this.disposed) return
    const nextRaw = projection ?? null
    this.rawProjection = nextRaw

    const prevCourseKey = this.state.courseKey
    const { state: nextState, action } = reconcileLiveBeatBuffer(this.state, nextRaw, this.options)
    if (nextState.courseKey !== prevCourseKey) {
      this.mathCache.clear()
      this.codeCache.clear()
      this.simCache.clear()
      this.stageModuleCache.clear()
    }
    if (nextRaw !== null) {
      for (const step of nextRaw.math.steps) {
        this.mathCache.set(step.stepId, step)
      }
      for (const [filePath, file] of Object.entries(nextRaw.code.files)) {
        this.codeCache.set(codeSnapshotKey(filePath, file.revision), file)
      }
      if (nextRaw.sim !== null) {
        this.simCache.set(simSnapshotKey(nextRaw.sim.simId, nextRaw.sim.mountRevision), nextRaw.sim)
      }
      if (nextRaw.stage !== undefined) {
        for (const mod of Object.values(nextRaw.stage.modules)) {
          this.stageModuleCache.set(stageModuleSnapshotKey(mod.moduleId, mod.revision), mod)
        }
      }
      this.pruneStageModuleCache(nextRaw)
    }
    this.state = nextState

    if (nextState.frames.length > 0) {
      this.ttsQueue.syncBeats(beatFramesToTtsBeats(nextState.frames))
    }

    switch (action.kind) {
      case 'stop':
        this.ttsQueue.stop()
        break
      case 'playFrom':
        this.ttsQueue.playFrom(action.index)
        break
      case 'pauseForQa':
        this.ttsQueue.pause({ abortPrefetch: true })
        break
      case 'resumeFromQa':
        this.resumeQueueAt(action.index)
        break
      case 'none':
        break
    }

    this.syncQaPendingTimer(false)
    this.syncUnspokenVisualHoldTimer()
    this.emit()
  }

  /**
   * Called from `TtsQueue` `onBeatStart(index)` to advance displayed visuals in lockstep with audio.
   * @param index - zero-based beat index whose playback started.
   */
  handleQueueBeatStart(index: number): void {
    if (this.disposed) return
    const next = advanceLiveBeatBufferTo(this.state, index)
    if (next !== this.state) {
      this.state = next
      this.syncUnspokenVisualHoldTimer()
      this.emit()
    }
  }

  /** Called from `TtsQueue` `onQueueComplete()` when the final buffered beat finishes playing. */
  handleQueueComplete(): void {
    if (this.disposed) return
    const next = markLiveBeatBufferTailIdle(this.state)
    if (next !== this.state) {
      this.state = next
      this.syncUnspokenVisualHoldTimer()
      this.emit()
    }
  }

  /** Immediately pause live playback and abort `N+1` prefetch when the learner raises a hand. */
  pauseForQa(): void {
    if (this.disposed) return
    const nextReason: ActiveLiveBeatPauseReason = this.state.pauseReason === 'qa' ? 'qa' : 'qa-pending'
    this.state = pauseLiveBeatBuffer(this.state, nextReason)
    this.ttsQueue.pause({ abortPrefetch: true })
    this.syncQaPendingTimer(nextReason === 'qa-pending')
    this.syncUnspokenVisualHoldTimer()
    this.emit()
  }

  /** Resume live playback from the current beat after leaving raised-hand Q&A (or when raise-hand RPC fails). */
  resumeFromQa(): void {
    if (this.disposed || (this.state.pauseReason !== 'qa' && this.state.pauseReason !== 'qa-pending')) return
    this.state = resumeLiveBeatBuffer(this.state)
    this.clearQaPendingTimer()
    const idx = Math.max(0, Math.min(this.state.frames.length - 1, this.state.displayIndex))
    if (this.state.frames.length > 0) {
      this.resumeQueueAt(idx, { playIfStopped: !this.state.atTailIdle })
    }
    this.syncUnspokenVisualHoldTimer()
    this.emit()
  }

  /** Toggle manual pause/resume in the Live stage toolbar. */
  toggleManualPause(): void {
    if (
      this.disposed ||
      this.state.frames.length === 0 ||
      this.state.pauseReason === 'qa' ||
      this.state.pauseReason === 'qa-pending'
    ) {
      return
    }
    if (isLiveBeatBufferPaused(this.state)) {
      this.state = resumeLiveBeatBuffer(this.state)
      const idx = Math.max(0, Math.min(this.state.frames.length - 1, this.state.displayIndex))
      this.resumeQueueAt(idx)
    } else if (this.state.atTailIdle && this.state.displayIndex >= this.state.frames.length - 1) {
      this.seekToBeat(0, { play: true })
      return
    } else {
      this.state = pauseLiveBeatBuffer(this.state, 'manual')
      this.ttsQueue.pause()
    }
    this.syncUnspokenVisualHoldTimer()
    this.emit()
  }

  /** Jump immediately to the latest committed beat frame, skipping intermediate buffered beats. */
  jumpToLatest(): void {
    if (this.disposed || this.state.frames.length === 0) return
    const next = jumpLiveBeatBufferToLatest(this.state)
    this.state = next
    if (isLiveBeatBufferPaused(next)) {
      this.ttsQueue.pause({ abortPrefetch: true })
    } else {
      this.ttsQueue.jumpTo(next.displayIndex)
    }
    this.syncUnspokenVisualHoldTimer()
    this.emit()
  }

  /**
   * Scrub directly to any delivered beat frame (`0 .. frames.length - 1`) for live review.
   * Ignored while paused for Q&A so the active Q&A anchor stays stable.
   * @param index - zero-based beat frame index.
   * @param options - optional `{ play: true }` to start audio from the target beat immediately.
   */
  seekToBeat(index: number, options?: { readonly play?: boolean | undefined }): void {
    if (
      this.disposed
      || this.state.frames.length === 0
      || this.state.pauseReason === 'qa'
      || this.state.pauseReason === 'qa-pending'
    ) {
      return
    }
    const next = seekLiveBeatBufferTo(this.state, index, options)
    this.state = next
    if (isLiveBeatBufferPaused(next)) {
      this.ttsQueue.pause({ abortPrefetch: true })
    } else {
      this.ttsQueue.syncBeats(beatFramesToTtsBeats(next.frames))
      this.ttsQueue.jumpTo(next.displayIndex)
    }
    this.syncUnspokenVisualHoldTimer()
    this.emit()
  }

  /** Step one beat backward in the delivered live beat history. */
  stepPrevious(): void {
    if (this.state.displayIndex <= 0) return
    this.seekToBeat(this.state.displayIndex - 1)
  }

  /** Step one beat forward in the delivered live beat history. */
  stepNext(): void {
    if (this.state.displayIndex < 0 || this.state.displayIndex >= this.state.frames.length - 1) return
    this.seekToBeat(this.state.displayIndex + 1)
  }

  /**
   * Replay the currently displayed beat on explicit user request ("Replay beat"),
   * even when that beat was skipped as historical on attach or already completed.
   */
  replayCurrentBeat(): void {
    if (this.disposed || this.state.frames.length === 0 || this.state.displayIndex < 0) return
    const idx = Math.max(0, Math.min(this.state.frames.length - 1, this.state.displayIndex))
    this.state = {
      ...this.state,
      displayIndex: idx,
      ...pauseStateFor(null),
      atTailIdle: false,
    }
    this.clearQaPendingTimer()
    this.ttsQueue.syncBeats(beatFramesToTtsBeats(this.state.frames))
    this.ttsQueue.jumpTo(idx)
    this.syncUnspokenVisualHoldTimer()
    this.emit()
  }

  /** Stop active playback when leaving live mode (e.g. switching to Mock demo). */
  suspend(): void {
    if (this.disposed) return
    this.clearQaPendingTimer()
    this.clearUnspokenHoldTimer()
    this.unspokenHoldKey = null
    this.unspokenHoldReleasedKey = null
    this.ttsQueue.stop()
  }

  /** Permanently dispose listeners, timers, and all cached snapshots. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.clearQaPendingTimer()
    this.clearUnspokenHoldTimer()
    this.unspokenHoldKey = null
    this.unspokenHoldReleasedKey = null
    this.listeners.clear()
    this.mathCache.clear()
    this.codeCache.clear()
    this.simCache.clear()
    this.stageModuleCache.clear()
  }

  private emit(): void {
    this.snapshotCache = null
    for (const listener of this.listeners) {
      listener()
    }
  }
}
