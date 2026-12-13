/**
 * Pure projection-to-stage reduction logic: converts Host-committed
 * `CourseState` Session Projections (`useProjection('course')`) into the
 * three-in-one stage view model (Math Board, Code Stage with minimal incremental
 * CodeMirror diffs, Interactive Sim with mount-scoped local slider overrides,
 * latest spoken beat caption, and active Checkpoint card), plus clean fallback
 * selection between live backend projection and Mock demo mode.
 * @module @deepseek-ai/dsh-course/client/projection-stage
 */

import type {
  ActiveCheckpoint,
  ActiveQaState,
  BeatEntry,
  CodeFileState,
  CoursePane,
  CoursePhase,
  CourseState,
  MathStep,
  QaAnchor,
  QaAnswerStatus,
  ResumeCursor,
  SimParamValue,
  SimStageState,
  StageSceneState,
} from '../types.ts'
import type { LatestCodePatchEffect, RaisedStageQuestion, StageLayoutMode } from './beat-player.ts'
import type { CodeMirrorChangeSpec } from './code-patch.ts'

/** User-selectable stage data source preference. */
export type StageSourcePreference = 'auto' | 'live' | 'mock'

/** Effective data source driving the stage. */
export type EffectiveStageSource = 'live' | 'mock'

/** Ephemeral client-local UI choices layered on top of a live backend projection. */
export interface LiveStageUiState {
  readonly sourcePreference: StageSourcePreference
  readonly layoutMode: StageLayoutMode
  readonly paneOverride: CoursePane | null
  readonly selectedCodeFile: string | null
  readonly selectedMathStepId: string | null
  readonly simParamOverrides: {
    readonly simKey: string
    readonly params: Readonly<Record<string, SimParamValue>>
  } | null
  readonly raisedQuestion: RaisedStageQuestion | null
}

/** Projected Q&A side-session view exposed to the client overlay. */
export interface ProjectedQaView {
  readonly qaSessionId: string
  readonly anchor: QaAnchor
  readonly question: string
  readonly serializedContext?: string | undefined
  readonly answerStatus: QaAnswerStatus
  readonly answerText: string
  readonly resumeCursor: ResumeCursor
}

/** Complete three-in-one stage view model derived purely from a Host `CourseState` projection. */
export interface ProjectedCourseStageView {
  readonly phase: CoursePhase
  readonly title: string
  readonly subtitle: string
  readonly activePane: CoursePane
  readonly mathSteps: readonly MathStep[]
  readonly highlightedMathStepId: string | null
  readonly codeFiles: Readonly<Record<string, CodeFileState>>
  readonly activeCodeFile: string | null
  readonly latestCodePatch: LatestCodePatchEffect | null
  readonly sim: SimStageState | null
  readonly simParams: Readonly<Record<string, SimParamValue>>
  readonly stage: StageSceneState | null
  readonly beats: readonly BeatEntry[]
  readonly latestBeat: BeatEntry | null
  readonly plannedBeatsCount: number | null
  readonly activeCheckpoint: ActiveCheckpoint | null
  readonly settledCheckpointsCount: number
  readonly activeQa: ActiveQaState | null
  /** Flattened Q&A view (child session id, question, answer stream status/text, cursor). */
  readonly qa: ProjectedQaView | null
  readonly lastSummary: string | null
}

/** Create default ephemeral client UI state for the live projection stage. */
export function createLiveStageUiState(
  sourcePreference: StageSourcePreference = 'auto',
): LiveStageUiState {
  return {
    sourcePreference,
    layoutMode: 'split',
    paneOverride: null,
    selectedCodeFile: null,
    selectedMathStepId: null,
    simParamOverrides: null,
    raisedQuestion: null,
  }
}

/**
 * Compute the mount identity key of a simulation state so local slider overrides
 * automatically reset whenever `stage_mount_sim` mounts a new `simId` or bumps `mountRevision`.
 * @param sim - current simulation state.
 * @returns stable mount key string.
 */
export function simMountKeyOf(sim: SimStageState): string {
  return `${sim.simId}:${sim.mountRevision}`
}

/**
 * Determine whether a Session's `'course'` projection carries an active or
 * populated backend course (as opposed to absent / untouched `IDLE`).
 * @param projection - raw value returned by `useProjection('course')`.
 * @returns `true` when the stage should prefer live backend state in `'auto'` mode.
 */
export function hasActiveCourseProjection(
  projection: CourseState | null | undefined,
): projection is CourseState {
  if (projection === null || projection === undefined) return false
  return (
    projection.phase !== 'IDLE' ||
    projection.outline !== null ||
    projection.math.steps.length > 0 ||
    Object.keys(projection.code.files).length > 0 ||
    projection.sim !== null ||
    (projection.stage !== undefined && projection.stage.moduleOrder.length > 0) ||
    projection.beats.length > 0 ||
    projection.activeCheckpoint !== null ||
    projection.lastSummary !== null
  )
}

/**
 * Resolve whether the stage renders live backend projection data or falls back to Mock mode.
 * @param projection - latest value from `useProjection('course')`.
 * @param preference - user/default mode preference (`'auto' | 'live' | 'mock'`).
 * @returns `'live'` when a live projection is selected and available, otherwise `'mock'`.
 */
export function resolveEffectiveStageSource(
  projection: CourseState | null | undefined,
  preference: StageSourcePreference,
): EffectiveStageSource {
  if (preference === 'mock') return 'mock'
  if (preference === 'live') {
    return projection !== null && projection !== undefined ? 'live' : 'mock'
  }
  return hasActiveCourseProjection(projection) ? 'live' : 'mock'
}

/**
 * Compute a single minimal UTF-16 `ChangeSpec` between `prevText` and `nextText`
 * by trimming matching prefix and suffix spans. Keeps CodeMirror 6 updates
 * incremental when Host `CourseState` projections deliver whole file snapshots.
 * @param prevText - document string at revision `r`.
 * @param nextText - document string at revision `r + 1`.
 * @returns one minimal `ChangeSpec`, or an empty list when strings are identical.
 */
export function computeMinimalTextChange(
  prevText: string,
  nextText: string,
): readonly CodeMirrorChangeSpec[] {
  if (prevText === nextText) return []

  let prefix = 0
  const minLen = Math.min(prevText.length, nextText.length)
  while (prefix < minLen && prevText.charCodeAt(prefix) === nextText.charCodeAt(prefix)) {
    prefix += 1
  }

  let prevEnd = prevText.length
  let nextEnd = nextText.length
  while (
    prevEnd > prefix &&
    nextEnd > prefix &&
    prevText.charCodeAt(prevEnd - 1) === nextText.charCodeAt(nextEnd - 1)
  ) {
    prevEnd -= 1
    nextEnd -= 1
  }

  return [{
    from: prefix,
    to: prevEnd,
    insert: nextText.slice(prefix, nextEnd),
  }]
}

/**
 * Derive a CodeMirror 6 incremental `LatestCodePatchEffect` when a new backend
 * projection advances the active code file's revision by `+1`.
 * @param prevProjection - previously observed backend projection, if any.
 * @param nextProjection - current backend projection.
 * @returns incremental patch bundle, or `null` when no `+1` revision step occurred.
 */
export function computeIncrementalCodePatchFromProjections(
  prevProjection: CourseState | null | undefined,
  nextProjection: CourseState,
): LatestCodePatchEffect | null {
  const activePath = nextProjection.code.activeFilePath
  if (activePath === null) return null

  const nextFile = nextProjection.code.files[activePath]
  if (nextFile === undefined) return null

  const prevFile = prevProjection?.code.files[activePath]
  if (prevFile === undefined || prevFile.revision + 1 !== nextFile.revision) {
    return null
  }

  const changes = computeMinimalTextChange(prevFile.content, nextFile.content)
  if (changes.length === 0) return null

  return {
    filePath: activePath,
    revision: nextFile.revision,
    changes,
  }
}

/**
 * Pure reducer mapping a Host `CourseState` projection plus ephemeral client UI
 * choices into the complete three-in-one stage view model.
 * @param projection - latest `CourseState` from `useProjection('course')`.
 * @param ui - ephemeral client-local UI choices.
 * @param prevProjection - optional previous `CourseState` for incremental CodeMirror diffing.
 * @returns immutable stage view model driving Math Board, Code Stage, Sim Stage, captions, and checkpoint card.
 */
export function projectCourseStateToStage(
  projection: CourseState,
  ui: LiveStageUiState,
  prevProjection?: CourseState | null,
): ProjectedCourseStageView {
  const latestBeat = projection.beats.length > 0
    ? projection.beats[projection.beats.length - 1] ?? null
    : null

  const title =
    projection.outline?.title ??
    projection.planningTopic ??
    ''

  const subtitleParts: string[] = []
  if (projection.outline !== null) {
    if (projection.outline.topic.length > 0 && projection.outline.topic !== title) {
      subtitleParts.push(projection.outline.topic)
    }
    if (projection.outline.targetLevel !== undefined && projection.outline.targetLevel.length > 0) {
      subtitleParts.push(projection.outline.targetLevel)
    }
  } else if (projection.planningGoal !== null && projection.planningGoal.length > 0) {
    subtitleParts.push(projection.planningGoal)
  }

  // Active pane respects an explicit user tab override; otherwise follows backend activePane.
  const activePane: CoursePane = ui.paneOverride ?? projection.activePane

  // Highlighted math step respects an explicit user selection if that step still exists,
  // otherwise falls back to projection state (updated by math_append_step and speak_beat syncTarget).
  const userStepExists =
    ui.selectedMathStepId !== null &&
    projection.math.steps.some(step => step.stepId === ui.selectedMathStepId)
  const highlightedMathStepId = userStepExists
    ? ui.selectedMathStepId
    : projection.math.highlightedStepId

  // Active code file respects an explicit file tab selection if present in projection.code.files.
  const userFileExists =
    ui.selectedCodeFile !== null &&
    projection.code.files[ui.selectedCodeFile] !== undefined
  const activeCodeFile = userFileExists
    ? ui.selectedCodeFile
    : projection.code.activeFilePath

  const latestCodePatch = computeIncrementalCodePatchFromProjections(prevProjection, projection)

  // Merge local slider/canvas overrides only when they match the current sim mount identity.
  let simParams: Readonly<Record<string, SimParamValue>> = {}
  if (projection.sim !== null) {
    const key = simMountKeyOf(projection.sim)
    if (ui.simParamOverrides !== null && ui.simParamOverrides.simKey === key) {
      simParams = { ...projection.sim.params, ...ui.simParamOverrides.params }
    } else {
      simParams = projection.sim.params
    }
  }

  return {
    phase: projection.phase,
    title,
    subtitle: subtitleParts.join(' · '),
    activePane,
    mathSteps: projection.math.steps,
    highlightedMathStepId,
    codeFiles: projection.code.files,
    activeCodeFile,
    latestCodePatch,
    sim: projection.sim,
    simParams,
    stage: projection.stage !== undefined && projection.stage.moduleOrder.length > 0 ? projection.stage : null,
    beats: projection.beats,
    latestBeat,
    plannedBeatsCount: projection.outline?.beatsCount ?? null,
    activeCheckpoint: projection.activeCheckpoint,
    settledCheckpointsCount: projection.settledCheckpoints.length,
    activeQa: projection.activeQa,
    qa: projection.activeQa === null
      ? null
      : {
        qaSessionId: projection.activeQa.qaSessionId,
        anchor: projection.activeQa.anchor,
        question: projection.activeQa.question ?? '',
        ...(projection.activeQa.serializedContext === undefined
          ? {}
          : { serializedContext: projection.activeQa.serializedContext }),
        answerStatus: projection.activeQa.answerStatus,
        answerText: projection.activeQa.answerText ?? '',
        resumeCursor: projection.activeQa.resumeCursor,
      },
    lastSummary: projection.lastSummary,
  }
}

/**
 * Record local simulation parameter overrides (from user slider drags or iframe
 * `PARAM_CHANGE`) scoped to the active simulation mount key.
 * @param ui - current client UI state.
 * @param sim - currently mounted simulation, or `null`.
 * @param patch - partial parameter overrides.
 * @returns updated UI state.
 */
export function mergeLiveSimParamOverrides(
  ui: LiveStageUiState,
  sim: SimStageState | null,
  patch: Readonly<Record<string, SimParamValue>>,
): LiveStageUiState {
  if (sim === null) return ui
  const simKey = simMountKeyOf(sim)
  const base = ui.simParamOverrides?.simKey === simKey ? ui.simParamOverrides.params : {}
  return {
    ...ui,
    simParamOverrides: {
      simKey,
      params: { ...base, ...patch },
    },
  }
}
