/**
 * Explicit deterministic state machine for `CourseService`.
 * @module @deepseek-ai/dsh-course/state-machine
 */

import { assertNever } from './assert-never.ts'
import { CourseError } from './errors.ts'
import type {
  ActiveCheckpoint,
  BeatEntry,
  CodeFileState,
  CourseBeatFrame,
  CourseConfig,
  CourseEvent,
  CoursePhase,
  CourseState,
  CourseTransitionResult,
  MathStep,
  ResumeCursor,
  SimStageState,
  StageMutationEvent,
} from './types.ts'
import {
  applyCodeHunks,
  requireNonEmptyString,
  splitCodeLines,
  utf8ByteLength,
  validateSimControls,
  validateSpokenScript,
} from './validators.ts'

/** Default configuration ceilings for course payloads when no override is configured. */
export const DEFAULT_COURSE_CONFIG: CourseConfig = {
  maxLatexBytes: 8 * 1024,
  maxCodeBytes: 256 * 1024,
  maxSimBundleBytes: 256 * 1024,
  maxSpokenScriptChars: 600,
}

/**
 * Authoritative transition table mapping `(currentPhase, eventType)` to allowed target phase(s).
 * Any pair absent from this table is an illegal transition and fails loud with `COURSE_INVALID_TRANSITION`.
 */
export const COURSE_TRANSITIONS: Readonly<
  Record<CoursePhase, Readonly<Partial<Record<CourseEvent['type'], readonly CoursePhase[]>>>>
> = {
  IDLE: {
    START_PLANNING: ['PLANNING'],
  },
  PLANNING: {
    COMMIT_OUTLINE: ['TEACHING'],
    ABORT_COURSE: ['IDLE'],
  },
  TEACHING: {
    STAGE_MUTATION: ['TEACHING'],
    SPEAK_BEAT: ['TEACHING'],
    ENTER_CHECKPOINT: ['CHECKPOINT'],
    RAISE_HAND: ['PAUSED_QA'],
    COMPLETE_COURSE: ['IDLE'],
    ABORT_COURSE: ['IDLE'],
  },
  CHECKPOINT: {
    SUBMIT_CHECKPOINT: ['TEACHING'],
    SKIP_CHECKPOINT: ['TEACHING'],
    RAISE_HAND: ['PAUSED_QA'],
    ABORT_COURSE: ['IDLE'],
  },
  PAUSED_QA: {
    UPDATE_QA_STATUS: ['PAUSED_QA'],
    RESUME_FROM_QA: ['TEACHING', 'CHECKPOINT'],
    ABORT_COURSE: ['IDLE'],
  },
}

/**
 * Check whether an event type is admitted from the given course phase.
 * @param phase - current course phase.
 * @param eventType - incoming state-machine event discriminant.
 * @returns whether `(phase, eventType)` appears in {@link COURSE_TRANSITIONS}.
 */
export function canTransition(phase: CoursePhase, eventType: CourseEvent['type']): boolean {
  const targets = COURSE_TRANSITIONS[phase][eventType]
  return targets !== undefined && targets.length > 0
}

/**
 * Construct the initial empty `IDLE` course state.
 * @param lastSummary - optional summary preserved after a completed course.
 * @returns fresh immutable `CourseState` in `IDLE`.
 */
export function createInitialCourseState(lastSummary: string | null = null): CourseState {
  return {
    phase: 'IDLE',
    planningTopic: null,
    planningGoal: null,
    planningTargetLevel: null,
    planningBeatsCount: null,
    outline: null,
    activePane: 'math',
    math: { steps: [], highlightedStepId: null },
    code: { activeFilePath: null, files: {} },
    sim: null,
    beats: [],
    beatFrames: [],
    activeCheckpoint: null,
    settledCheckpoints: [],
    activeQa: null,
    lastSummary,
  }
}

/** Throw a diagnostic `COURSE_INVALID_TRANSITION` error listing allowed events for the current phase. */
function rejectTransition(phase: CoursePhase, eventType: CourseEvent['type']): never {
  const allowed = Object.keys(COURSE_TRANSITIONS[phase]).join(', ') || '(none)'
  throw new CourseError(
    `illegal course transition: event "${eventType}" is not allowed in phase "${phase}" (allowed: ${allowed})`,
    'COURSE_INVALID_TRANSITION',
  )
}

/** Normalize finite numbers so negative zero never enters durable JSON logs. */
function normalizeZero(value: number): number {
  return value === 0 ? 0 : value
}

/** Validate 1-based positive integer line arrays (optional upper bound). */
function normalizePositiveLines(
  lines: readonly number[] | undefined,
  field: string,
  maxLine?: number,
): readonly number[] {
  if (lines === undefined) return []
  const normalized: number[] = []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (line === undefined || !Number.isInteger(line) || line < 1) {
      throw new CourseError(`${field}[${index}] must be an integer >= 1`, 'COURSE_INVALID_INPUT')
    }
    if (maxLine !== undefined && line > maxLine) {
      throw new CourseError(
        `${field}[${index}] (${line}) exceeds file line count (${maxLine})`,
        'COURSE_INVALID_INPUT',
      )
    }
    normalized.push(line)
  }
  return [...new Set(normalized)].sort((left, right) => left - right)
}

/** Apply one visual stage mutation inside `TEACHING`. */
function applyStageMutation(
  state: CourseState,
  event: StageMutationEvent,
  config: CourseConfig,
): { state: CourseState; changedLines?: readonly number[]; bundleBytes?: number } {
  switch (event.tool) {
    case 'math_append_step': {
      const payload = event.payload
      const beatId = requireNonEmptyString(payload.beatId, 'beat_id')
      const stepId = requireNonEmptyString(payload.stepId, 'step_id')
      const latex = requireNonEmptyString(payload.latex, 'latex', config.maxLatexBytes)
      const baseSteps = payload.clearBoard === true ? [] : state.math.steps

      if (baseSteps.some(step => step.stepId === stepId)) {
        throw new CourseError(
          `math step "${stepId}" already exists on the current Math Board`,
          'COURSE_INVALID_INPUT',
        )
      }
      const existingIds = new Set(baseSteps.map(step => step.stepId))
      const derivedFrom: string[] = []
      for (const ref of payload.derivedFrom ?? []) {
        const normalizedRef = requireNonEmptyString(ref, 'derived_from[]')
        if (!existingIds.has(normalizedRef)) {
          throw new CourseError(
            `derived_from references unknown math step "${normalizedRef}"`,
            'COURSE_INVALID_INPUT',
          )
        }
        derivedFrom.push(normalizedRef)
      }
      const step: MathStep = {
        stepId,
        beatId,
        latex,
        ...(payload.label === undefined ? {} : { label: payload.label.trim() }),
        displayMode: payload.displayMode ?? true,
        derivedFrom,
      }
      const nextSteps = [...baseSteps, step]
      const shouldHighlight = payload.highlight ?? true
      const highlightedStepId = shouldHighlight
        ? stepId
        : payload.clearBoard === true
          ? null
          : state.math.highlightedStepId

      return {
        state: {
          ...state,
          activePane: 'math',
          math: {
            steps: nextSteps,
            highlightedStepId,
          },
        },
      }
    }

    case 'code_apply_patch': {
      const payload = event.payload
      requireNonEmptyString(payload.beatId, 'beat_id')
      const filePath = requireNonEmptyString(payload.filePath, 'file_path')
      const language = requireNonEmptyString(payload.language, 'language')
      const existing = state.code.files[filePath]
      const currentRevision = existing?.revision ?? 0

      if (payload.baseRevision !== undefined && payload.baseRevision !== currentRevision) {
        throw new CourseError(
          `code patch revision conflict on "${filePath}": expected base_revision ${currentRevision}, got ${payload.baseRevision}`,
          'COURSE_PATCH_CONFLICT',
        )
      }

      let nextContent: string
      let changedLines: readonly number[]
      let lastAnnotations: readonly { readonly line: number; readonly text: string }[]

      if (payload.mode === 'replace') {
        if (payload.fullContent === undefined) {
          throw new CourseError('full_content is required when mode is "replace"', 'COURSE_INVALID_INPUT')
        }
        nextContent = payload.fullContent
        const lines = splitCodeLines(nextContent)
        changedLines = lines.map((_, index) => index + 1)
        lastAnnotations = []
      } else {
        if (payload.hunks === undefined) {
          throw new CourseError('hunks is required when mode is "hunks"', 'COURSE_INVALID_INPUT')
        }
        const applied = applyCodeHunks(existing?.content ?? '', payload.hunks)
        nextContent = applied.content
        changedLines = applied.changedLines
        lastAnnotations = applied.annotations
      }

      if (utf8ByteLength(nextContent) > config.maxCodeBytes) {
        throw new CourseError(
          `code buffer "${filePath}" exceeds maximum size of ${config.maxCodeBytes} bytes`,
          'COURSE_INVALID_INPUT',
        )
      }

      const lineCount = splitCodeLines(nextContent).length
      const highlightLines = normalizePositiveLines(payload.highlightLines, 'highlight_lines', lineCount)
      const nextFile: CodeFileState = {
        filePath,
        language,
        content: nextContent,
        revision: currentRevision + 1,
        highlightLines,
        lastAnnotations,
        runOutput: payload.runOutput ?? existing?.runOutput ?? null,
      }

      return {
        state: {
          ...state,
          activePane: 'code',
          code: {
            activeFilePath: filePath,
            files: {
              ...state.code.files,
              [filePath]: nextFile,
            },
          },
        },
        changedLines,
      }
    }

    case 'stage_mount_sim': {
      const payload = event.payload
      const beatId = requireNonEmptyString(payload.beatId, 'beat_id')
      const simId = requireNonEmptyString(payload.simId, 'sim_id')
      const title = requireNonEmptyString(payload.title, 'title')
      requireNonEmptyString(payload.htmlBundle, 'html_bundle', config.maxSimBundleBytes, 'COURSE_SIM_LIMIT_EXCEEDED')
      const bundleBytes = utf8ByteLength(payload.htmlBundle)
      const { initialParams } = validateSimControls(payload.controls)

      const nextSim: SimStageState = {
        simId,
        beatId,
        title,
        renderer: payload.renderer,
        htmlBundle: payload.htmlBundle,
        controls: payload.controls,
        params: initialParams,
        autoPlay: payload.autoPlay ?? true,
        aspectRatio: payload.aspectRatio ?? '16:9',
        mountRevision: (state.sim?.mountRevision ?? 0) + 1,
      }

      return {
        state: {
          ...state,
          activePane: 'sim',
          sim: nextSim,
        },
        bundleBytes,
      }
    }

    /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all StageMutationEvent tools */
    default:
      return assertNever(event, 'StageMutationEvent')
  }
}

/**
 * Execute one deterministic transition on the course state machine.
 * Enforces {@link COURSE_TRANSITIONS} and every domain guard before returning the next state.
 * @param state - current immutable course state.
 * @param event - triggering event.
 * @param config - configured size and script limits.
 * @returns next immutable state and transition metadata.
 * @throws {CourseError} on illegal transitions or guard violations.
 */
export function transitionCourseState(
  state: CourseState,
  event: CourseEvent,
  config: CourseConfig = DEFAULT_COURSE_CONFIG,
): CourseTransitionResult {
  if (!canTransition(state.phase, event.type)) {
    rejectTransition(state.phase, event.type)
  }

  const previousPhase = state.phase

  switch (event.type) {
    case 'START_PLANNING': {
      const topic = requireNonEmptyString(event.topic, 'topic')
      if (
        event.plannedBeatsCount !== undefined
        && (!Number.isInteger(event.plannedBeatsCount) || event.plannedBeatsCount < 1)
      ) {
        throw new CourseError('planned_beats_count must be an integer >= 1', 'COURSE_INVALID_INPUT')
      }
      const next: CourseState = {
        ...createInitialCourseState(state.lastSummary),
        phase: 'PLANNING',
        planningTopic: topic,
        planningGoal: event.outlineGoal?.trim() || null,
        planningTargetLevel: event.targetLevel?.trim() || null,
        planningBeatsCount: event.plannedBeatsCount ?? null,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'COMMIT_OUTLINE': {
      const courseId = requireNonEmptyString(event.courseId, 'courseId')
      const title = requireNonEmptyString(event.title, 'title')
      if (!Number.isInteger(event.beatsCount) || event.beatsCount < 1) {
        throw new CourseError('beatsCount must be an integer >= 1', 'COURSE_INVALID_INPUT')
      }
      const next: CourseState = {
        ...createInitialCourseState(state.lastSummary),
        phase: 'TEACHING',
        outline: {
          courseId,
          title,
          topic: state.planningTopic ?? title,
          ...(state.planningTargetLevel === null ? {} : { targetLevel: state.planningTargetLevel }),
          beatsCount: event.beatsCount,
          verifiedArtifacts: event.verifiedArtifacts ?? [],
        },
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'STAGE_MUTATION': {
      const applied = applyStageMutation(state, event, config)
      const nextState: CourseState = {
        ...applied.state,
        unspokenVisualCount: (state.unspokenVisualCount ?? 0) + 1,
      }
      return {
        state: nextState,
        previousPhase,
        nextPhase: nextState.phase,
        eventType: event.type,
        ...(applied.changedLines === undefined ? {} : { changedLines: applied.changedLines }),
        ...(applied.bundleBytes === undefined ? {} : { bundleBytes: applied.bundleBytes }),
      }
    }

    case 'SPEAK_BEAT': {
      const beatId = requireNonEmptyString(event.beatId, 'beat_id')
      const spokenScript = validateSpokenScript(event.spokenScript, config.maxSpokenScriptChars)
      const speechRate = event.speechRate ?? 1
      if (!Number.isFinite(speechRate) || speechRate < 0.7 || speechRate > 1.5) {
        throw new CourseError('speech_rate must be a finite number in [0.7, 1.5]', 'COURSE_INVALID_INPUT')
      }
      const pauseAfterMs = normalizeZero(event.pauseAfterMs ?? 300)
      if (!Number.isInteger(pauseAfterMs) || pauseAfterMs < 0 || pauseAfterMs > 3000) {
        throw new CourseError('pause_after_ms must be an integer in [0, 3000]', 'COURSE_INVALID_INPUT')
      }
      const normalizedSyncTarget = event.syncTarget === undefined
        ? undefined
        : {
          pane: event.syncTarget.pane,
          ...(event.syncTarget.mathStepId === undefined ? {} : { mathStepId: event.syncTarget.mathStepId }),
          ...(event.syncTarget.codeLines === undefined
            ? {}
            : { codeLines: normalizePositiveLines(event.syncTarget.codeLines, 'sync_target.code_lines') }),
          ...(event.syncTarget.simId === undefined ? {} : { simId: event.syncTarget.simId }),
        }
      const nextBeat: BeatEntry = {
        beatId,
        beatSeq: state.beats.length + 1,
        spokenScript,
        ...(normalizedSyncTarget === undefined ? {} : { syncTarget: normalizedSyncTarget }),
        speechRate: normalizeZero(speechRate),
        pauseAfterMs,
        ...(event.prefetchHint === undefined ? {} : { prefetchHint: event.prefetchHint }),
      }
      const activePane = event.syncTarget?.pane ?? state.activePane
      const codeFileRevisions: Record<string, number> = {}
      for (const [path, file] of Object.entries(state.code.files)) {
        codeFileRevisions[path] = file.revision
      }
      const activeCodeFile = state.code.activeFilePath === null
        ? undefined
        : state.code.files[state.code.activeFilePath]
      const nextFrame: CourseBeatFrame = {
        beatSeq: nextBeat.beatSeq,
        beatId: nextBeat.beatId,
        spokenScript: nextBeat.spokenScript,
        speechRate: nextBeat.speechRate,
        pauseAfterMs: nextBeat.pauseAfterMs,
        activePane,
        mathStepIds: state.math.steps.map(step => step.stepId),
        highlightedMathStepId: normalizedSyncTarget?.mathStepId ?? state.math.highlightedStepId,
        codeActiveFilePath: state.code.activeFilePath,
        codeFileRevisions,
        codeHighlightLines: normalizedSyncTarget?.codeLines ?? activeCodeFile?.highlightLines ?? [],
        simId: state.sim?.simId ?? null,
        simMountRevision: state.sim?.mountRevision ?? null,
        simParams: state.sim === null ? {} : { ...state.sim.params },
        ...(normalizedSyncTarget === undefined ? {} : { syncTarget: normalizedSyncTarget }),
      }
      const next: CourseState = {
        ...state,
        activePane,
        beats: [...state.beats, nextBeat],
        beatFrames: [...state.beatFrames, nextFrame],
        unspokenVisualCount: 0,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'ENTER_CHECKPOINT': {
      if (state.activeCheckpoint !== null) {
        throw new CourseError(
          `cannot open checkpoint "${event.checkpointId}" while checkpoint "${state.activeCheckpoint.checkpointId}" is still active`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const checkpointId = requireNonEmptyString(event.checkpointId, 'checkpoint_id')
      const beatId = requireNonEmptyString(event.beatId, 'beat_id')
      const question = requireNonEmptyString(event.question, 'question')
      const spokenPrompt = event.spokenPrompt === undefined
        ? undefined
        : validateSpokenScript(event.spokenPrompt, config.maxSpokenScriptChars, 'spoken_prompt')

      let validatedOptions: ActiveCheckpoint['options']
      if (event.kind === 'single_choice') {
        if (event.options === undefined || event.options.length < 2) {
          throw new CourseError(
            'single_choice checkpoint requires at least 2 options',
            'COURSE_INVALID_INPUT',
          )
        }
        const seenOptionIds = new Set<string>()
        validatedOptions = event.options.map((option, index) => {
          const id = requireNonEmptyString(option.id, `options[${index}].id`)
          const label = requireNonEmptyString(option.label, `options[${index}].label`)
          if (seenOptionIds.has(id)) {
            throw new CourseError(`duplicate checkpoint option id "${id}"`, 'COURSE_INVALID_INPUT')
          }
          seenOptionIds.add(id)
          return { id, label }
        })
      }

      const activeCheckpoint: ActiveCheckpoint = {
        checkpointId,
        beatId,
        kind: event.kind,
        question,
        ...(spokenPrompt === undefined ? {} : { spokenPrompt }),
        ...(validatedOptions === undefined ? {} : { options: validatedOptions }),
        ...(event.anchor === undefined ? {} : { anchor: event.anchor }),
        allowSkip: event.allowSkip ?? true,
      }
      const next: CourseState = {
        ...state,
        phase: 'CHECKPOINT',
        activeCheckpoint,
        unspokenVisualCount: 0,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'SUBMIT_CHECKPOINT': {
      const current = state.activeCheckpoint
      if (current === null || current.checkpointId !== event.checkpointId) {
        throw new CourseError(
          `checkpoint "${event.checkpointId}" does not match active checkpoint "${current?.checkpointId ?? 'none'}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const answer = requireNonEmptyString(event.answer, 'answer')
      const elapsedMs = normalizeZero(event.elapsedMs)
      if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
        throw new CourseError('elapsedMs must be a non-negative finite number', 'COURSE_INVALID_INPUT')
      }
      if (current.kind === 'single_choice' && current.options !== undefined) {
        if (!current.options.some(option => option.id === answer)) {
          throw new CourseError(
            `answer "${answer}" is not a declared option of checkpoint "${current.checkpointId}"`,
            'COURSE_INVALID_INPUT',
          )
        }
      }
      const next: CourseState = {
        ...state,
        phase: 'TEACHING',
        activeCheckpoint: null,
        settledCheckpoints: [
          ...state.settledCheckpoints,
          {
            checkpointId: current.checkpointId,
            beatId: current.beatId,
            status: 'submitted',
            answer,
            elapsedMs,
          },
        ],
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'SKIP_CHECKPOINT': {
      const current = state.activeCheckpoint
      if (current === null || current.checkpointId !== event.checkpointId) {
        throw new CourseError(
          `checkpoint "${event.checkpointId}" does not match active checkpoint "${current?.checkpointId ?? 'none'}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      if (!current.allowSkip) {
        throw new CourseError(
          `checkpoint "${current.checkpointId}" does not allow skipping`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const next: CourseState = {
        ...state,
        phase: 'TEACHING',
        activeCheckpoint: null,
        settledCheckpoints: [
          ...state.settledCheckpoints,
          {
            checkpointId: current.checkpointId,
            beatId: current.beatId,
            status: 'skipped',
            ...(event.reason === undefined ? {} : { skipReason: event.reason }),
          },
        ],
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'RAISE_HAND': {
      if (state.phase !== 'TEACHING' && state.phase !== 'CHECKPOINT') {
        rejectTransition(state.phase, event.type)
      }
      const audioOffsetMs = normalizeZero(event.audioOffsetMs)
      if (!Number.isFinite(audioOffsetMs) || audioOffsetMs < 0) {
        throw new CourseError('audioOffsetMs must be a non-negative finite number', 'COURSE_INVALID_INPUT')
      }
      const normalizedAnchor = {
        pane: event.anchor.pane,
        ...(event.anchor.refId === undefined ? {} : { refId: event.anchor.refId }),
        ...(event.anchor.excerpt === undefined ? {} : { excerpt: event.anchor.excerpt }),
        ...(event.anchor.lines === undefined
          ? {}
          : { lines: normalizePositiveLines(event.anchor.lines, 'anchor.lines') }),
      }
      const activeFile = state.code.activeFilePath === null
        ? undefined
        : state.code.files[state.code.activeFilePath]
      const resumeCursor: ResumeCursor = {
        returnState: state.phase,
        beatId: state.beats.at(-1)?.beatId ?? null,
        activePane: state.activePane,
        mathStepId: state.math.highlightedStepId,
        codeFilePath: state.code.activeFilePath,
        codeRevision: activeFile?.revision ?? null,
        simParams: event.simParamsSnapshot !== undefined
          ? { ...event.simParamsSnapshot }
          : (state.sim === null ? {} : { ...state.sim.params }),
        audioOffsetMs,
      }
      const next: CourseState = {
        ...state,
        phase: 'PAUSED_QA',
        activeQa: {
          qaSessionId: event.qaSessionId,
          anchor: normalizedAnchor,
          ...(event.question === undefined ? {} : { question: event.question }),
          ...(event.serializedContext === undefined ? {} : { serializedContext: event.serializedContext }),
          answerStatus: event.answerStatus ?? 'streaming',
          resumeCursor,
        },
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'UPDATE_QA_STATUS': {
      const currentQa = state.activeQa
      if (currentQa === null || currentQa.qaSessionId !== event.qaSessionId) {
        throw new CourseError(
          `qaSessionId "${event.qaSessionId}" does not match active QA session "${currentQa?.qaSessionId ?? 'none'}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const next: CourseState = {
        ...state,
        activeQa: {
          ...currentQa,
          answerStatus: event.answerStatus,
          ...(event.answerText === undefined ? {} : { answerText: event.answerText }),
        },
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'RESUME_FROM_QA': {
      const currentQa = state.activeQa
      if (currentQa === null || currentQa.qaSessionId !== event.qaSessionId) {
        throw new CourseError(
          `qaSessionId "${event.qaSessionId}" does not match active QA session "${currentQa?.qaSessionId ?? 'none'}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const cursor = currentQa.resumeCursor
      const targetPhase = cursor.returnState
      const next: CourseState = {
        ...state,
        phase: targetPhase,
        activePane: cursor.activePane,
        math: {
          ...state.math,
          highlightedStepId: cursor.mathStepId,
        },
        code: {
          ...state.code,
          activeFilePath: cursor.codeFilePath,
        },
        sim: state.sim === null
          ? null
          : {
            ...state.sim,
            params: { ...cursor.simParams },
          },
        activeQa: null,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'COMPLETE_COURSE': {
      if (state.activeCheckpoint !== null) {
        throw new CourseError(
          `cannot complete course while checkpoint "${state.activeCheckpoint.checkpointId}" is unsettled`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const summary = event.summary?.trim() || null
      const next = createInitialCourseState(summary)
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'ABORT_COURSE': {
      requireNonEmptyString(event.reason, 'reason')
      const next = createInitialCourseState(state.lastSummary)
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all CourseEvent variants */
    default:
      return assertNever(event, 'CourseEvent')
  }
}
