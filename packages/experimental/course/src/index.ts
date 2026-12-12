/**
 * Interactive course service (`ctx.course`): owns the per-Session explicit
 * teaching state machine (`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT`),
 * durable `plugin:course/state` records, Session projection, and five teaching tools.
 * @module @deepseek-ai/dsh-course
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-data'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import type {} from '@deepseek-ai/dsh-tools'
import {
  compactCourseStateForRecord,
  COURSE_STATE_RECORD,
  createCourseProjection,
} from './projection.ts'
import {
  canTransition,
  createInitialCourseState,
  DEFAULT_COURSE_CONFIG,
  transitionCourseState,
} from './state-machine.ts'
import { CourseError } from './errors.ts'
import { registerCoursePrompts, registerCourseSkill } from './prompts.ts'
import { forkCourseQaSession, serializeHostQaContext } from './qa-fork.ts'
import { CourseRemoteController } from './remote.ts'
import { registerCourseTools } from './tools.ts'
import { createHostTextToSpeechBackend } from './tts-host.ts'
import type { TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from './tts-types.ts'
import type {
  BeatSyncTarget,
  CheckpointAnchor,
  CheckpointKind,
  CheckpointOption,
  CodeApplyPatchPayload,
  CourseConfig,
  CourseEvent,
  CourseState,
  CourseTransitionResult,
  MathAppendStepPayload,
  QaAnchor,
  QaAnswerStatus,
  SimParamValue,
  StageMountSimPayload,
  VerifiedArtifact,
} from './types.ts'

export type * from './types.ts'
export { CourseError } from './errors.ts'
export type { CourseErrorCode } from './errors.ts'
export {
  COURSE_TRANSITIONS,
  canTransition,
  createInitialCourseState,
  DEFAULT_COURSE_CONFIG,
  transitionCourseState,
} from './state-machine.ts'
export {
  COURSE_STATE_RECORD,
  courseRecordSchema,
  courseStateSchema,
  createCourseProjection,
} from './projection.ts'
export {
  COURSE_LIFECYCLE_TOOL_NAMES,
  COURSE_TEACHING_TOOL_NAMES,
  COURSE_TOOL_NAMES,
  registerCourseTools,
} from './tools.ts'
export {
  buildCourseQaTutorPrompt,
  COURSE_PROMPT_SECTION_NAME,
  COURSE_QA_TUTOR_SECTION_NAME,
  COURSE_SKILL_NAME,
  loadCourseSkillMarkdown,
  parseCourseSkillMarkdown,
  registerCoursePrompts,
  registerCourseQaTutorPrompt,
  registerCourseSkill,
  renderCoursePhasePrompt,
  resolveCourseSkillPath,
} from './prompts.ts'
export type { ParsedCourseSkill } from './prompts.ts'
export {
  SIM_HTML_REQUIRED_KEYWORDS,
  validateSimHtmlBundleProtocol,
} from './sim-protocol.ts'
export type { SimHtmlProtocolCheckResult } from './sim-protocol.ts'
export {
  applyCodeHunks,
  collectConsecutiveVisualAdvisories,
  collectSimBundleAdvisories,
  collectSpokenScriptAdvisories,
  CONSECUTIVE_VISUAL_ADVISORY_THRESHOLD,
  requireNonEmptyString,
  SIM_BUNDLE_ADVISORY_MAX_BYTES,
  splitCodeLines,
  SPOKEN_SCRIPT_ADVISORY_MAX_CHARS,
  utf8ByteLength,
  validateSimControls,
  validateSpokenScript,
} from './validators.ts'
export type { CodePatchApplication, ValidatedSimControls } from './validators.ts'
export {
  checkPureSpokenScript,
  clampSpeechRate,
  estimateSpokenDurationMs,
} from './tts-types.ts'
export type {
  SpokenScriptCheckResult,
  TtsBackend,
  TtsBackendKind,
  TtsPreparedAudio,
  TtsSynthesizeRequest,
} from './tts-types.ts'
export {
  buildMockQaAnswerChunks,
  serializeQaAnchorContext,
} from './qa-context.ts'
export type {
  QaContextStageSnapshot,
  SerializedQaContext,
} from './qa-context.ts'
export {
  buildCourseQaForkSeed,
  forkCourseQaSession,
  selectCourseForkBoundary,
  serializeHostQaContext,
} from './qa-fork.ts'
export type {
  ForkCourseQaOptions,
  ForkCourseQaResult,
} from './qa-fork.ts'
export { CourseRemoteController, pcmFrames } from './remote.ts'
export {
  createHostTextToSpeechBackend,
  followHostTtsStatus,
  PCM_FRAME_MS,
  PCM_SAMPLE_BYTES,
  pcmFrameByteLength,
  pcmS16LeDurationMs,
  streamHostBeatPcmFrames,
  ttsStatusOfSnapshot,
} from './tts-host.ts'
export type { StreamHostBeatPcmOptions } from './tts-host.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Course state machine and teaching tool coordinator. */
    course: CourseService
  }
}

/** Input for {@link CourseService.startPlanning}. */
export interface StartPlanningInput {
  readonly topic: string
  readonly outlineGoal?: string
  readonly targetLevel?: string
  readonly plannedBeatsCount?: number
}

/** Input for {@link CourseService.commitOutline}. */
export interface CommitOutlineInput {
  readonly courseId: string
  readonly title: string
  readonly beatsCount: number
  readonly verifiedArtifacts?: readonly VerifiedArtifact[]
}

/** Input for {@link CourseService.speakBeat}. */
export interface SpeakBeatInput {
  readonly beatId: string
  readonly spokenScript: string
  readonly syncTarget?: BeatSyncTarget
  readonly speechRate?: number
  readonly pauseAfterMs?: number
  readonly prefetchHint?: string
}

/** Input for {@link CourseService.enterCheckpoint}. */
export interface EnterCheckpointInput {
  readonly checkpointId: string
  readonly beatId: string
  readonly kind: CheckpointKind
  readonly question: string
  readonly spokenPrompt?: string
  readonly options?: readonly CheckpointOption[]
  readonly anchor?: CheckpointAnchor
  readonly allowSkip?: boolean
}

/** Input for {@link CourseService.submitCheckpoint}. */
export interface SubmitCheckpointInput {
  readonly checkpointId: string
  readonly answer: string
  readonly elapsedMs: number
}

/** Input for {@link CourseService.skipCheckpoint}. */
export interface SkipCheckpointInput {
  readonly checkpointId: string
  readonly reason?: string
}

/** Input for {@link CourseService.raiseHand}. */
export interface RaiseHandInput {
  /**
   * Optional explicit Q&A child SessionId. When omitted (or when `forkSession: true`),
   * `raiseHand` forks a real side child Session via `ReadonlySessionData.fork` +
   * `ctx.agents.createFromData` and injects the circled stage context as its first question.
   */
  readonly qaSessionId?: SessionId
  readonly anchor: QaAnchor
  readonly question?: string
  readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>
  readonly audioOffsetMs: number
  /** Force a real Session Fork even when an explicit `qaSessionId` is supplied. */
  readonly forkSession?: boolean
  readonly signal?: AbortSignal
}

/** Input for {@link CourseService.updateQaAnswerStatus}. */
export interface UpdateQaAnswerStatusInput {
  readonly qaSessionId: SessionId
  readonly answerStatus: QaAnswerStatus
  readonly answerText?: string
}

/** Input for {@link CourseService.resumeFromQa}. */
export interface ResumeFromQaInput {
  readonly qaSessionId: SessionId
  readonly summaryNote?: string
}

/**
 * Cordis service (`ctx.course`) coordinating per-Session course state machines,
 * durable `plugin:course/state` records, Session projections, and the five teaching tools.
 */
export class CourseService extends Service {
  static inject = ['sessions', 'sessionProjections', 'tools']
  static Config = z.object({
    maxLatexBytes: z.number().step(1).min(256).default(DEFAULT_COURSE_CONFIG.maxLatexBytes)
      .description('Maximum UTF-8 byte length of a single Math Board LaTeX step.'),
    maxCodeBytes: z.number().step(1).min(1024).default(DEFAULT_COURSE_CONFIG.maxCodeBytes)
      .description('Maximum UTF-8 byte length of a single Code Stage file buffer.'),
    maxSimBundleBytes: z.number().step(1).min(1024).default(DEFAULT_COURSE_CONFIG.maxSimBundleBytes)
      .description('Maximum UTF-8 byte length of an Interactive Sim HTML bundle.'),
    maxSpokenScriptChars: z.number().step(1).min(32).default(DEFAULT_COURSE_CONFIG.maxSpokenScriptChars)
      .description('Maximum character count of a single spoken beat narration.'),
  })

  private projectionHandle: ProjectionHandle<CourseState | null> | undefined
  private readonly ownerCtx: Context
  private readonly sessionLocks = new WeakMap<Session, Promise<void>>()
  private readonly qaInterruptedSessions = new WeakSet<Session>()
  private readonly config: CourseConfig
  /** Host TTS backend backed by optional `ctx.textToSpeech`. */
  readonly ttsBackend: TtsBackend

  /**
   * @param ctx - owning Cordis context.
   * @param config - validated plugin limits; defaults to {@link DEFAULT_COURSE_CONFIG}.
   */
  constructor(ctx: Context, config: Partial<CourseConfig> = {}) {
    super(ctx, 'course')
    this.ownerCtx = ctx
    this.config = {
      maxLatexBytes: config.maxLatexBytes ?? DEFAULT_COURSE_CONFIG.maxLatexBytes,
      maxCodeBytes: config.maxCodeBytes ?? DEFAULT_COURSE_CONFIG.maxCodeBytes,
      maxSimBundleBytes: config.maxSimBundleBytes ?? DEFAULT_COURSE_CONFIG.maxSimBundleBytes,
      maxSpokenScriptChars: config.maxSpokenScriptChars ?? DEFAULT_COURSE_CONFIG.maxSpokenScriptChars,
    }
    this.ttsBackend = createHostTextToSpeechBackend(ctx, this.config.maxSpokenScriptChars)
  }

  protected async [Service.init](): Promise<void> {
    this.projectionHandle = await this.ctx.sessionProjections.register(createCourseProjection())
    this.ctx.fiber.assertActive()
    registerCourseTools(this.ctx, this)
    this.ctx.inject(['systemPrompt'], (scope) => {
      registerCoursePrompts(scope, this)
    })
    this.ctx.inject(['skills'], (scope) => {
      registerCourseSkill(scope)
    })
    new CourseRemoteController(this.ownerCtx)
  }

  /**
   * Read the current projected course state of one Session.
   * Returns a fresh `IDLE` state before the Session has any course records.
   * @param session - live Session whose log is projected.
   * @returns immutable current {@link CourseState}.
   */
  getState(session: Session): CourseState {
    const projected = this.projectionHandle?.stateOf(session)
    return projected ?? createInitialCourseState()
  }

  /**
   * Execute one explicit state-machine transition and commit the resulting state
   * to the Session log as a `plugin:course/state` record.
   * @param session - target Session.
   * @param event - state-machine event to apply.
   * @returns transition result with previous/next phases and committed state.
   */
  dispatch(session: Session, event: CourseEvent): CourseTransitionResult {
    const projected = this.projectionHandle?.stateOf(session) ?? null
    const current = projected ?? createInitialCourseState()
    const result = transitionCourseState(current, event, this.config)
    appendPluginRecord(session, COURSE_STATE_RECORD, {
      version: 2,
      eventType: event.type,
      state: compactCourseStateForRecord(projected, result.state),
    })
    return result
  }

  /**
   * Enter `PLANNING` from `IDLE` for a new course topic.
   * @param session - target Session.
   * @param input - topic and optional planning goal/target level.
   * @returns committed transition result.
   */
  startPlanning(session: Session, input: StartPlanningInput): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'START_PLANNING',
      topic: input.topic,
      ...(input.outlineGoal === undefined ? {} : { outlineGoal: input.outlineGoal }),
      ...(input.targetLevel === undefined ? {} : { targetLevel: input.targetLevel }),
      ...(input.plannedBeatsCount === undefined ? {} : { plannedBeatsCount: input.plannedBeatsCount }),
    })
  }

  /**
   * Commit a verified outline and transition `PLANNING -> TEACHING`.
   * @param session - target Session.
   * @param input - verified course outline metadata.
   * @returns committed transition result.
   */
  commitOutline(session: Session, input: CommitOutlineInput): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'COMMIT_OUTLINE',
      courseId: input.courseId,
      title: input.title,
      beatsCount: input.beatsCount,
      ...(input.verifiedArtifacts === undefined ? {} : { verifiedArtifacts: input.verifiedArtifacts }),
    })
  }

  /**
   * Append a KaTeX derivation step during `TEACHING`.
   * @param session - target Session.
   * @param payload - step parameters.
   * @returns committed transition result.
   */
  applyMathStep(session: Session, payload: MathAppendStepPayload): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload,
    })
  }

  /**
   * Apply a full replace or incremental hunk patch to the Code Stage during `TEACHING`.
   * @param session - target Session.
   * @param payload - code patch parameters.
   * @returns committed transition result including affected line numbers.
   */
  applyCodePatch(session: Session, payload: CodeApplyPatchPayload): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload,
    })
  }

  /**
   * Mount a sandboxed Canvas/SVG simulation on the Interactive Sim pane during `TEACHING`.
   * @param session - target Session.
   * @param payload - simulation bundle and control definitions.
   * @returns committed transition result including UTF-8 bundle size.
   */
  mountSim(session: Session, payload: StageMountSimPayload): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'stage_mount_sim',
      payload,
    })
  }

  /**
   * Queue one pure spoken Chinese narration beat during `TEACHING`.
   * @param session - target Session.
   * @param input - beat text, sync target, and pacing fields.
   * @returns committed transition result.
   */
  speakBeat(session: Session, input: SpeakBeatInput): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'SPEAK_BEAT',
      beatId: input.beatId,
      spokenScript: input.spokenScript,
      ...(input.syncTarget === undefined ? {} : { syncTarget: input.syncTarget }),
      ...(input.speechRate === undefined ? {} : { speechRate: input.speechRate }),
      ...(input.pauseAfterMs === undefined ? {} : { pauseAfterMs: input.pauseAfterMs }),
      ...(input.prefetchHint === undefined ? {} : { prefetchHint: input.prefetchHint }),
    })
  }

  /**
   * Open an interactive checkpoint and transition `TEACHING -> CHECKPOINT`.
   * @param session - target Session.
   * @param input - checkpoint question and metadata.
   * @returns committed transition result.
   */
  enterCheckpoint(session: Session, input: EnterCheckpointInput): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: input.checkpointId,
      beatId: input.beatId,
      kind: input.kind,
      question: input.question,
      ...(input.spokenPrompt === undefined ? {} : { spokenPrompt: input.spokenPrompt }),
      ...(input.options === undefined ? {} : { options: input.options }),
      ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
      ...(input.allowSkip === undefined ? {} : { allowSkip: input.allowSkip }),
    })
  }

  /**
   * Record a student's checkpoint answer, return to `TEACHING`, and wake the live Agent if present.
   * Serialized per Session to prevent duplicate submissions.
   * @param session - target Session.
   * @param input - checkpoint id, student answer, and elapsed time.
   * @returns committed transition result.
   */
  submitCheckpoint(session: Session, input: SubmitCheckpointInput): Promise<CourseTransitionResult> {
    return this.runSerialized(session, () => {
      const result = this.dispatch(session, {
        type: 'SUBMIT_CHECKPOINT',
        checkpointId: input.checkpointId,
        answer: input.answer,
        elapsedMs: input.elapsedMs,
      })
      const agent = this.ctx.get('agents')?.get(session.id)
      if (agent !== undefined) {
        agent.followup(createUserMessage({
          content: [{
            type: 'text',
            text: `[Course Checkpoint "${input.checkpointId}" submitted] Student answer: ${input.answer.trim()}`,
          }],
          source: { kind: 'course', reason: 'checkpoint-answer' },
        }))
      }
      return result
    })
  }

  /**
   * Skip an active checkpoint (when `allowSkip` is true), return to `TEACHING`, and wake the live Agent if present.
   * @param session - target Session.
   * @param input - checkpoint id and optional skip reason.
   * @returns committed transition result.
   */
  skipCheckpoint(session: Session, input: SkipCheckpointInput): Promise<CourseTransitionResult> {
    return this.runSerialized(session, () => {
      const result = this.dispatch(session, {
        type: 'SKIP_CHECKPOINT',
        checkpointId: input.checkpointId,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      })
      const agent = this.ctx.get('agents')?.get(session.id)
      if (agent !== undefined) {
        const suffix = input.reason === undefined ? '' : ` (${input.reason})`
        agent.followup(createUserMessage({
          content: [{
            type: 'text',
            text: `[Course Checkpoint "${input.checkpointId}" skipped]${suffix} Continue to the next teaching beat.`,
          }],
          source: { kind: 'course', reason: 'checkpoint-skip' },
        }))
      }
      return result
    })
  }

  /**
   * Pause teaching (`TEACHING | CHECKPOINT -> PAUSED_QA`), freeze a running main Agent while preserving
   * its inbox, optionally fork a side Q&A child Session via `ReadonlySessionData.fork` +
   * `ctx.agents.createFromData` seeded with the circled stage context, and persist the immutable resume cursor.
   * @param session - main course Session.
   * @param input - stage anchor, playback offset, optional question, and optional explicit child id.
   * @returns committed transition result (with `state.activeQa.qaSessionId` naming the forked child).
   */
  raiseHand(session: Session, input: RaiseHandInput): Promise<CourseTransitionResult> {
    return this.runSerialized(session, async () => {
      const current = this.getState(session)
      if (!canTransition(current.phase, 'RAISE_HAND')) {
        throw new CourseError(
          `illegal course state transition: phase "${current.phase}" does not accept event "RAISE_HAND"`,
          'COURSE_INVALID_TRANSITION',
        )
      }

      const serialized = serializeHostQaContext(
        current,
        input.anchor,
        input.question,
        input.simParamsSnapshot,
      )

      const shouldFork = input.forkSession === true || input.qaSessionId === undefined
      let forkedHandle: { dispose(): Promise<void> } | undefined
      let resolvedQaSessionId: SessionId
      if (shouldFork) {
        const forked = await forkCourseQaSession(this.ctx, session, {
          ...(input.qaSessionId === undefined ? {} : { qaSessionId: input.qaSessionId }),
          state: current,
          anchor: input.anchor,
          question: input.question ?? serialized.defaultQuestion,
          ...(input.simParamsSnapshot === undefined ? {} : { simParamsSnapshot: input.simParamsSnapshot }),
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        })
        forkedHandle = forked.handle
        resolvedQaSessionId = forked.qaSessionId
      } else {
        resolvedQaSessionId = input.qaSessionId
      }

      try {
        if (input.signal?.aborted) {
          if (input.signal.reason instanceof Error) {
            throw input.signal.reason
          }
          throw new Error('raiseHand aborted')
        }
        const result = this.dispatch(session, {
          type: 'RAISE_HAND',
          qaSessionId: resolvedQaSessionId,
          anchor: input.anchor,
          question: input.question ?? serialized.defaultQuestion,
          serializedContext: serialized.promptBlock,
          answerStatus: 'streaming',
          ...(input.simParamsSnapshot === undefined ? {} : { simParamsSnapshot: input.simParamsSnapshot }),
          audioOffsetMs: input.audioOffsetMs,
        })
        const agent = this.ctx.get('agents')?.get(session.id)
        if (agent !== undefined && agent.status === 'running') {
          agent.cancel({ kind: 'hook', reason: 'course-paused-qa' }, { keepInbox: true })
          this.qaInterruptedSessions.add(session)
        }
        return result
      } catch (error) {
        if (forkedHandle !== undefined) {
          try {
            await forkedHandle.dispose()
          } catch (disposeError) {
            this.ctx.logger.warn(`course: failed to dispose orphaned Q&A handle "${resolvedQaSessionId}": ${String(disposeError)}`)
          }
        }
        throw error
      }
    })
  }

  /**
   * Update the projected answer-stream status (`idle | streaming | completed | error`) of an active
   * Q&A side session without writing Q&A dialogue into the main course timeline.
   * @param session - main course Session currently in `PAUSED_QA`.
   * @param input - active Q&A session id, new stream status, and optional answer preview text.
   * @returns committed transition result.
   */
  updateQaAnswerStatus(session: Session, input: UpdateQaAnswerStatusInput): Promise<CourseTransitionResult> {
    return this.runSerialized(session, () =>
      this.dispatch(session, {
        type: 'UPDATE_QA_STATUS',
        qaSessionId: input.qaSessionId,
        answerStatus: input.answerStatus,
        ...(input.answerText === undefined ? {} : { answerText: input.answerText }),
      }),
    )
  }

  /**
   * Return from `PAUSED_QA` to the captured `returnState` (`TEACHING` or `CHECKPOINT`).
   * Optionally injects a brief Q&A summary into the main Agent without abruptly interrupting playback.
   * @param session - main course Session.
   * @param input - active Q&A session id and optional summary note.
   * @returns committed transition result.
   */
  resumeFromQa(session: Session, input: ResumeFromQaInput): Promise<CourseTransitionResult> {
    return this.runSerialized(session, () => {
      const result = this.dispatch(session, {
        type: 'RESUME_FROM_QA',
        qaSessionId: input.qaSessionId,
        ...(input.summaryNote === undefined ? {} : { summaryNote: input.summaryNote }),
      })
      const wasInterrupted = this.qaInterruptedSessions.delete(session)
      const note = input.summaryNote?.trim()
      const agent = this.ctx.get('agents')?.get(session.id)
      if (agent !== undefined && result.nextPhase === 'TEACHING') {
        if (wasInterrupted) {
          let text = '[Course QA resolved] Learner returned to class. Continue teaching from the paused beat.'
          if (note !== undefined && note.length > 0) {
            text = `[Course QA resolved] ${note} Continue teaching from the paused beat.`
          }
          agent.followup(createUserMessage({
            content: [{ type: 'text', text }],
            source: { kind: 'course', reason: 'qa-resume' },
          }))
        } else if (note !== undefined && note.length > 0) {
          agent.inject(createUserMessage({
            content: [{ type: 'text', text: `[Course QA resolved] ${note}` }],
            source: { kind: 'course', reason: 'qa-resume' },
          }))
        }
      }
      return result
    })
  }

  /**
   * Complete the active course and transition `TEACHING -> IDLE`.
   * @param session - target Session.
   * @param summary - optional final course summary.
   * @returns committed transition result.
   */
  completeCourse(session: Session, summary?: string): CourseTransitionResult {
    const result = this.dispatch(session, {
      type: 'COMPLETE_COURSE',
      ...(summary === undefined ? {} : { summary }),
    })
    this.qaInterruptedSessions.delete(session)
    return result
  }

  /**
   * Abort the active course from `PLANNING`, `TEACHING`, `CHECKPOINT`, or `PAUSED_QA` back to `IDLE`.
   * @param session - target Session.
   * @param reason - non-empty reason for aborting.
   * @returns committed transition result.
   */
  abortCourse(session: Session, reason: string): CourseTransitionResult {
    const result = this.dispatch(session, {
      type: 'ABORT_COURSE',
      reason,
    })
    this.qaInterruptedSessions.delete(session)
    return result
  }

  /**
   * Synthesize one pure spoken beat through Host `ctx.textToSpeech`.
   * @param request - beat id, pure spoken text, rate, and optional voice.
   * @param signal - cancellation signal.
   * @returns prepared PCM audio artifact from `ctx.textToSpeech`.
   */
  synthesizeBeatAudio(
    request: TtsSynthesizeRequest,
    signal: AbortSignal,
  ): Promise<TtsPreparedAudio> {
    return this.ttsBackend.synthesize(request, signal)
  }

  /** Serialize asynchronous Session mutations so concurrent UI clicks cannot race. */
  private async runSerialized<T>(session: Session, operation: () => Promise<T> | T): Promise<T> {
    const previous = this.sessionLocks.get(session) ?? Promise.resolve()
    const gate = Promise.withResolvers<void>()
    const tail = previous.then(() => gate.promise)
    this.sessionLocks.set(session, tail)
    await previous
    try {
      return await operation()
    } finally {
      gate.resolve()
      if (this.sessionLocks.get(session) === tail) {
        this.sessionLocks.delete(session)
      }
    }
  }
}

export default CourseService
