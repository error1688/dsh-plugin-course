/**
 * Deterministic Mock Course Beat Player driving the three-in-one stage
 * (Math Board, Code Stage, Interactive Sim) without requiring a backend stream.
 * @module @deepseek-ai/dsh-course/client/beat-player
 */

import { assertNever } from '../assert-never.ts'
import type {
  BeatSyncTarget,
  CodeApplyPatchPayload,
  CodeFileState,
  CoursePane,
  MathAppendStepPayload,
  MathStep,
  QaAnchor,
  QaAnswerStatus,
  SimControl,
  SimParamValue,
  SimStageState,
  StageMountSimPayload,
} from '../types.ts'
import { serializeQaAnchorContext } from '../qa-context.ts'
import type { SerializedQaContext } from '../qa-context.ts'
import { applyCodeStagePatch } from './code-patch.ts'
import type { CodeMirrorChangeSpec } from './code-patch.ts'

/** One visual stage mutation executed within a mock teaching beat. */
export type MockCourseStageAction =
  | { readonly tool: 'math_append_step'; readonly payload: MathAppendStepPayload }
  | { readonly tool: 'code_apply_patch'; readonly payload: CodeApplyPatchPayload }
  | { readonly tool: 'stage_mount_sim'; readonly payload: StageMountSimPayload }

/** One beat in a mock course script: visual mutations paired with pure spoken narration. */
export interface MockCourseBeat {
  readonly beatId: string
  readonly title: string
  readonly spokenScript: string
  /** Auto-advance dwell duration in milliseconds while playing. */
  readonly durationMs: number
  readonly syncTarget?: BeatSyncTarget | undefined
  readonly actions: readonly MockCourseStageAction[]
}

/** Complete self-contained mock course script played in Phase 2 Step 1. */
export interface MockCourseScript {
  readonly courseId: string
  readonly title: string
  readonly subtitle: string
  readonly beats: readonly MockCourseBeat[]
}

/** Incremental CodeMirror change bundle produced by the most recent code patch. */
export interface LatestCodePatchEffect {
  readonly filePath: string
  readonly revision: number
  readonly changes: readonly CodeMirrorChangeSpec[]
}

/** Stage layout density mode: all three panes together or one focused pane at a time. */
export type StageLayoutMode = 'split' | 'tabs'

/** Mock raised-hand question payload produced when clicking a math step, code line, or sim control. */
export interface RaisedStageQuestion {
  readonly anchor: QaAnchor
  readonly beatId: string | null
  readonly label: string
}

/** Saved playback & stage cursor captured when raising a hand in Mock mode. */
export interface MockQaResumeCursor {
  readonly beatIndex: number
  readonly beatId: string | null
  readonly wasPlaying: boolean
  readonly activePane: CoursePane
  readonly mathStepId: string | null
  readonly codeFilePath: string | null
  readonly simParams: Readonly<Record<string, SimParamValue>>
}

/** Active Mock Q&A side-session overlay state (kept outside the main beat timeline). */
export interface MockQaSessionState {
  readonly qaSessionId: string
  readonly anchor: QaAnchor
  readonly serialized: SerializedQaContext
  readonly question: string
  readonly answerStatus: QaAnswerStatus
  readonly answerText: string
  readonly resumeCursor: MockQaResumeCursor
}

/** Shared three-pane stage snapshot fields common to mock playback and live projections. */
export interface StagePaneSnapshotFields {
  readonly activePane: CoursePane
  readonly mathSteps: readonly MathStep[]
  readonly highlightedMathStepId: string | null
  readonly codeFiles: Readonly<Record<string, CodeFileState>>
  readonly activeCodeFile: string | null
  readonly latestCodePatch: LatestCodePatchEffect | null
  readonly sim: SimStageState | null
  readonly simParams: Readonly<Record<string, SimParamValue>>
}

/** Complete immutable state of the Mock Beat Player and three-in-one stage. */
export interface BeatPlayerState extends StagePaneSnapshotFields {
  readonly script: MockCourseScript
  /** Current beat index (`-1` before beat 0 starts; `0..beats.length-1` during playback). */
  readonly currentBeatIndex: number
  readonly isPlaying: boolean
  readonly layoutMode: StageLayoutMode
  readonly currentBeat: MockCourseBeat | null
  readonly raisedQuestion: RaisedStageQuestion | null
  readonly activeQa: MockQaSessionState | null
  readonly qaSeq: number
  readonly lastError: string | null
}

function defaultSimParams(controls: readonly SimControl[]): Record<string, SimParamValue> {
  const params: Record<string, SimParamValue> = {}
  for (const control of controls) {
    params[control.name] = control.default_value
  }
  return params
}

/**
 * Create an initial Beat Player state positioned on beat 0 (ready to inspect)
 * or at `-1` (empty stage) when `startAtFirstBeat` is false.
 * @param script - mock course script to play.
 * @param startAtFirstBeat - whether to immediately apply beat 0 (default `true`).
 * @returns initial immutable {@link BeatPlayerState}.
 */
export function createBeatPlayerState(
  script: MockCourseScript,
  startAtFirstBeat = true,
): BeatPlayerState {
  const empty: BeatPlayerState = {
    script,
    currentBeatIndex: -1,
    isPlaying: false,
    layoutMode: 'split',
    activePane: 'math',
    mathSteps: [],
    highlightedMathStepId: null,
    codeFiles: {},
    activeCodeFile: null,
    latestCodePatch: null,
    sim: null,
    simParams: {},
    currentBeat: null,
    raisedQuestion: null,
    activeQa: null,
    qaSeq: 0,
    lastError: null,
  }
  if (!startAtFirstBeat || script.beats.length === 0) return empty
  return seekBeat(empty, 0)
}

/** Apply one beat incrementally onto an existing state without recomputing prior beats. */
function applyOneBeat(state: BeatPlayerState, beat: MockCourseBeat, beatIndex: number): BeatPlayerState {
  let mathSteps: MathStep[] = [...state.mathSteps]
  let highlightedMathStepId = state.highlightedMathStepId
  const codeFiles: Record<string, CodeFileState> = { ...state.codeFiles }
  let activeCodeFile = state.activeCodeFile
  let latestCodePatch: LatestCodePatchEffect | null = null
  let sim = state.sim
  let simParams: Record<string, SimParamValue> = { ...state.simParams }
  let activePane = state.activePane
  let lastError: string | null = null

  for (const action of beat.actions) {
    switch (action.tool) {
      case 'math_append_step': {
        const p = action.payload
        if (p.clearBoard === true) {
          mathSteps = []
          highlightedMathStepId = null
        }
        const step: MathStep = {
          stepId: p.stepId,
          beatId: p.beatId,
          latex: p.latex,
          ...(p.label === undefined ? {} : { label: p.label }),
          displayMode: p.displayMode ?? true,
          derivedFrom: p.derivedFrom ? [...p.derivedFrom] : [],
        }
        mathSteps.push(step)
        if (p.highlight !== false) {
          highlightedMathStepId = step.stepId
        }
        activePane = 'math'
        break
      }
      case 'code_apply_patch': {
        const p = action.payload
        const outcome = applyCodeStagePatch(codeFiles[p.filePath], p)
        if (!outcome.ok) {
          lastError = outcome.message
          break
        }
        codeFiles[p.filePath] = outcome.file
        activeCodeFile = p.filePath
        latestCodePatch = {
          filePath: p.filePath,
          revision: outcome.file.revision,
          changes: outcome.changes,
        }
        activePane = 'code'
        break
      }
      case 'stage_mount_sim': {
        const p = action.payload
        const defaults = defaultSimParams(p.controls)
        const nextMountRevision = (sim?.mountRevision ?? 0) + 1
        sim = {
          simId: p.simId,
          beatId: p.beatId,
          title: p.title,
          renderer: p.renderer,
          htmlBundle: p.htmlBundle,
          controls: p.controls,
          params: defaults,
          autoPlay: p.autoPlay ?? true,
          aspectRatio: p.aspectRatio ?? '16:9',
          mountRevision: nextMountRevision,
        }
        simParams = defaults
        activePane = 'sim'
        break
      }
      /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all MockCourseAction tools */
      default:
        assertNever(action)
    }
  }

  if (beat.syncTarget !== undefined) {
    activePane = beat.syncTarget.pane
    if (beat.syncTarget.mathStepId !== undefined) {
      highlightedMathStepId = beat.syncTarget.mathStepId
    }
  }

  return {
    ...state,
    currentBeatIndex: beatIndex,
    activePane,
    mathSteps,
    highlightedMathStepId,
    codeFiles,
    activeCodeFile,
    latestCodePatch,
    sim,
    simParams,
    currentBeat: beat,
    lastError,
  }
}

/**
 * Deterministically seek to any beat index (`-1` for empty stage, or `0..beats.length-1`).
 * Stepping forward by exactly 1 beat applies incrementally so CodeMirror 6 receives
 * minimal `ChangeSpec` deltas; seeking backward or jumping replays cleanly from `-1`.
 * @param state - current player state.
 * @param targetIndex - desired beat index (clamped to `[-1, beats.length - 1]`).
 * @returns updated immutable state.
 */
export function seekBeat(state: BeatPlayerState, targetIndex: number): BeatPlayerState {
  const maxIndex = state.script.beats.length - 1
  const clamped = Math.max(-1, Math.min(maxIndex, Math.trunc(targetIndex)))

  if (clamped === state.currentBeatIndex) return state

  // Fast incremental path when advancing by exactly one beat
  if (clamped === state.currentBeatIndex + 1) {
    const nextBeat = state.script.beats[clamped]
    /* v8 ignore next -- clamped is strictly within [0, beats.length - 1] */
    if (nextBeat === undefined) return state
    return applyOneBeat(state, nextBeat, clamped)
  }

  // Deterministic full replay for jumps, seeks, or stepping backward
  let acc: BeatPlayerState = {
    ...state,
    currentBeatIndex: -1,
    activePane: 'math',
    mathSteps: [],
    highlightedMathStepId: null,
    codeFiles: {},
    activeCodeFile: null,
    latestCodePatch: null,
    sim: null,
    simParams: {},
    currentBeat: null,
    lastError: null,
  }
  for (const [i, beat] of state.script.beats.slice(0, clamped + 1).entries()) {
    acc = applyOneBeat(acc, beat, i)
  }
  return acc
}

/**
 * Advance by one beat; pauses playback automatically after reaching the final beat.
 * @param state - current player state.
 * @returns updated state.
 */
export function stepBeatForward(state: BeatPlayerState): BeatPlayerState {
  const maxIndex = state.script.beats.length - 1
  if (state.currentBeatIndex >= maxIndex) {
    return state.isPlaying ? { ...state, isPlaying: false } : state
  }
  const next = seekBeat(state, state.currentBeatIndex + 1)
  if (next.currentBeatIndex >= maxIndex && next.isPlaying) {
    return { ...next, isPlaying: false }
  }
  return next
}

/**
 * Step backward by one beat (stops auto-playback).
 * @param state - current player state.
 * @returns updated state.
 */
export function stepBeatBackward(state: BeatPlayerState): BeatPlayerState {
  if (state.currentBeatIndex <= 0) {
    return { ...state, isPlaying: false }
  }
  return { ...seekBeat(state, state.currentBeatIndex - 1), isPlaying: false }
}

/**
 * Reset the player back to beat 0 and clear any raised-hand prompt.
 * @param state - current player state.
 * @returns reset state.
 */
export function resetBeatPlayer(state: BeatPlayerState): BeatPlayerState {
  const base = createBeatPlayerState(state.script, state.script.beats.length > 0)
  return {
    ...base,
    layoutMode: state.layoutMode,
  }
}

/**
 * Toggle auto-play. If already at the final beat, restarts from beat 0 while playing.
 * @param state - current player state.
 * @returns updated state.
 */
export function toggleBeatPlayback(state: BeatPlayerState): BeatPlayerState {
  if (state.script.beats.length === 0) return state
  if (state.isPlaying) return { ...state, isPlaying: false }
  const atEnd = state.currentBeatIndex >= state.script.beats.length - 1
  const restarted = atEnd ? seekBeat(state, 0) : state
  return { ...restarted, isPlaying: true }
}

/**
 * Switch the focused pane in tab layout mode.
 * @param state - current beat player state.
 * @param pane - target course pane to focus.
 * @returns updated beat player state (unchanged when already focused).
 */
export function setStageActivePane(state: BeatPlayerState, pane: CoursePane): BeatPlayerState {
  return state.activePane === pane ? state : { ...state, activePane: pane }
}

/**
 * Switch between tri-pane split view and single-pane focused tabs.
 * @param state - current beat player state.
 * @param layoutMode - target stage layout mode.
 * @returns updated beat player state (unchanged when already active).
 */
export function setStageLayoutMode(state: BeatPlayerState, layoutMode: StageLayoutMode): BeatPlayerState {
  return state.layoutMode === layoutMode ? state : { ...state, layoutMode }
}

/**
 * Select a different open file tab on the Code Stage.
 * @param state - current beat player state.
 * @param filePath - path of the open file tab to activate.
 * @returns updated beat player state (unchanged if missing or already active).
 */
export function selectCodeFile(state: BeatPlayerState, filePath: string): BeatPlayerState {
  if (state.codeFiles[filePath] === undefined || state.activeCodeFile === filePath) return state
  return { ...state, activeCodeFile: filePath }
}

/**
 * Highlight a specific step on the Math Board.
 * @param state - current beat player state.
 * @param stepId - math step identifier to highlight.
 * @returns updated beat player state (unchanged when `stepId` is absent).
 */
export function highlightMathStep(state: BeatPlayerState, stepId: string): BeatPlayerState {
  if (!state.mathSteps.some(step => step.stepId === stepId)) return state
  return { ...state, highlightedMathStepId: stepId }
}

/**
 * Merge updated simulation parameters (from host slider or iframe `PARAM_CHANGE`) without replacing `state.sim`.
 * @param state - current beat player state.
 * @param patch - simulation parameter updates to merge.
 * @returns updated beat player state (unchanged when no simulation is mounted).
 */
export function updateStageSimParams(
  state: BeatPlayerState,
  patch: Readonly<Record<string, SimParamValue>>,
): BeatPlayerState {
  if (state.sim === null) return state
  const nextParams = { ...state.simParams, ...patch }
  return {
    ...state,
    simParams: nextParams,
  }
}

/**
 * Pause the Mock Beat Player, snapshot the immutable {@link MockQaResumeCursor},
 * serialize the circled anchor context, and open an isolated Mock Q&A side session.
 * @param state - current beat player state.
 * @param anchor - circled stage anchor (`math`, `code`, or `sim`).
 * @param label - concise display label (or explicit question override).
 * @param customQuestion - optional explicit initial question text.
 * @returns paused state with `activeQa` populated.
 */
export function raiseStageQuestion(
  state: BeatPlayerState,
  anchor: QaAnchor,
  label: string,
  customQuestion?: string,
): BeatPlayerState {
  const serialized = serializeQaAnchorContext(
    {
      mathSteps: state.mathSteps,
      highlightedMathStepId: state.highlightedMathStepId,
      codeFiles: state.codeFiles,
      activeCodeFile: state.activeCodeFile,
      sim: state.sim,
      simParams: state.simParams,
      beatId: state.currentBeat?.beatId ?? null,
      spokenScript: state.currentBeat?.spokenScript,
    },
    anchor,
    customQuestion,
  )
  const nextQaSeq = state.qaSeq + 1
  const qaSessionId = `mock-qa-${state.script.courseId}-${nextQaSeq}`
  const resumeCursor: MockQaResumeCursor = state.activeQa !== null
    ? state.activeQa.resumeCursor
    : {
      beatIndex: state.currentBeatIndex,
      beatId: state.currentBeat?.beatId ?? null,
      wasPlaying: state.isPlaying,
      activePane: state.activePane,
      mathStepId: state.highlightedMathStepId,
      codeFilePath: state.activeCodeFile,
      simParams: { ...state.simParams },
    }
  return {
    ...state,
    isPlaying: false,
    qaSeq: nextQaSeq,
    raisedQuestion: {
      anchor,
      beatId: state.currentBeat?.beatId ?? null,
      label,
    },
    activeQa: {
      qaSessionId,
      anchor,
      serialized,
      question: customQuestion?.trim() || serialized.defaultQuestion,
      answerStatus: 'streaming',
      answerText: '',
      resumeCursor,
    },
  }
}

/**
 * Update the streaming answer text/status of the active Mock Q&A session without altering main-course beats.
 * @param state - current beat player state.
 * @param patch - updated Q&A status, text, and optional question.
 * @returns updated beat player state (unchanged when no Mock Q&A session is active).
 */
export function updateMockQaSession(
  state: BeatPlayerState,
  patch: {
    readonly question?: string | undefined
    readonly answerStatus: QaAnswerStatus
    readonly answerText: string
  },
): BeatPlayerState {
  if (state.activeQa === null) return state
  return {
    ...state,
    activeQa: {
      ...state.activeQa,
      ...(patch.question === undefined ? {} : { question: patch.question }),
      answerStatus: patch.answerStatus,
      answerText: patch.answerText,
    },
  }
}

/**
 * Exit the active Mock Q&A overlay and return to the exact captured beat cursor
 * (restoring `activePane`, `highlightedMathStepId`, `activeCodeFile`, `simParams`,
 * and prior `isPlaying` state) without appending Q&A dialogue to the main timeline.
 * @param state - paused state with `activeQa`.
 * @returns resumed main-course state.
 */
export function resumeFromMockQa(state: BeatPlayerState): BeatPlayerState {
  const qa = state.activeQa
  if (qa === null) {
    return state.raisedQuestion === null ? state : { ...state, raisedQuestion: null }
  }
  const cursor = qa.resumeCursor
  return {
    ...state,
    currentBeatIndex: cursor.beatIndex,
    isPlaying: cursor.wasPlaying,
    activePane: cursor.activePane,
    highlightedMathStepId: cursor.mathStepId,
    activeCodeFile: cursor.codeFilePath,
    simParams: { ...cursor.simParams },
    raisedQuestion: null,
    activeQa: null,
  }
}

/**
 * Dismiss the current mock raised-hand question banner and QA overlay without changing play state.
 * @param state - current beat player state.
 * @returns updated beat player state with question and Q&A overlay cleared.
 */
export function clearStageQuestion(state: BeatPlayerState): BeatPlayerState {
  if (state.raisedQuestion === null && state.activeQa === null) return state
  return { ...state, raisedQuestion: null, activeQa: null }
}
