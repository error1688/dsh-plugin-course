/**
 * Interactive course service (`ctx.course`): owns the per-Session explicit
 * teaching state machine (`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT | COMPLETED`),
 * durable `plugin:course/state` records, Session projection, Personal Learning Brain,
 * and progressively disclosed lifecycle, universal stage, and learner-memory tools.
 * @module @deepseek-ai/dsh-course
 */

import { Context, FiberState, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-experimental-liveshare'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ImageBlock, TextBlock } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-schedule'
import type { ScheduleCatalogEntry, ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import type {} from '@deepseek-ai/dsh-storage-domain'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-data'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import type {} from '@deepseek-ai/dsh-tools'
import {
  compactCourseStateForRecord,
  COURSE_STATE_RECORD,
  createCourseProjection,
  foldHistoricalCourseFromEvents,
} from './projection.ts'
import {
  canTransition,
  createInitialCourseState,
  DEFAULT_COURSE_CONFIG,
  transitionCourseState,
} from './state-machine.ts'
import { CourseError } from './errors.ts'
import { registerCourseCommand } from './command.ts'
import { canonicalLabLanguage, executeCourseLabCode } from './lab-runner.ts'
import { registerCoursePrompts, registerCourseSkills } from './prompts.ts'
import { forkCourseQaSession, serializeHostQaContext } from './qa-fork.ts'
import { CourseRemoteController } from './remote.ts'
import { registerCourseTools } from './tools.ts'
import {
  createHostTextToSpeechBackend,
  SlidingWindowRateLimiter,
  transcribeHostVoice,
} from './tts-host.ts'
import { CourseBrainStore } from './brain-store.ts'
import { buildCourseExportArtifact, extractCourseFlashcards } from './export.ts'
import { containsCjkText, CourseLatexCompiler } from './latex-compiler.ts'
import { exportCourseLatex } from './latex-export.ts'
import type { TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from './tts-types.ts'
import { validateWidgetSpec } from './widget-schemas.ts'
import { persistWidgetSnapshotAttachment } from './widget-vision.ts'
import type { WidgetActionType, WidgetSnapshotImage } from './widget-protocol.ts'
import type {
  BeatSpeaker,
  BeatSyncTarget,
  CheckpointAnchor,
  CheckpointKind,
  CheckpointOption,
  CodeApplyPatchPayload,
  CodeRunOutput,
  CourseBrainSnapshot,
  CourseCancelReviewScheduleValue,
  CourseClearBrainValue,
  CourseConfig,
  CourseCoStudyShareInfo,
  CourseCoStudyStatus,
  CourseDeleteBrainEntryRequest,
  CourseDeleteBrainEntryValue,
  CourseEvent,
  CourseExportFormat,
  CourseExportValue,
  CourseHistoricalSnapshot,
  CourseLatexStatus,
  CourseListReviewSchedulesValue,
  CourseNudgeStalledValue,
  CourseOutlineChapter,
  CourseProjectionUnitState,
  CourseReviewCardRequest,
  CourseReviewCardValue,
  CourseReviewScheduleItem,
  CourseRunLabValue,
  CourseScheduleReviewRequest,
  CourseScheduleReviewValue,
  CourseShareCoStudyRequest,
  CourseSnapshotFlashcard,
  CourseState,
  CourseSteeringSignal,
  CourseSubmitWidgetActionValue,
  CourseTranscribeVoiceRequest,
  CourseTranscribeVoiceValue,
  CourseTransitionResult,
  CourseUpdateProfileRequest,
  CourseUpsertMasteryRequest,
  LearnerProfile,
  MasteryNode,
  MathAppendStepPayload,
  PedagogyMode,
  QaAnchor,
  QaAnswerStatus,
  SimParamValue,
  StageLayoutPayload,
  StageMountSimPayload,
  StagePatchPayload,
  StagePresentPayload,
  VerifiedArtifact,
} from './types.ts'

export type * from './types.ts'
export { CourseError } from './errors.ts'
export type { CourseErrorCode } from './errors.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Course state machine and teaching tool coordinator. */
    course: CourseService
  }
  interface Events {
    /**
     * Mirrors the Workspace `workspace/session-stop` event so the course can release Q&A handles
     * without a hard dependency on the Workspace package.
     * @param request - the Sessions to stop.
     */
    'workspace/session-stop'(request: { readonly sessionIds: readonly SessionId[] }): Promise<void> | void
  }
}

/** Optional Host `sessionTitle` service surface resolved dynamically without a hard package dependency. */
interface OptionalSessionTitleService {
  rename(session: Session, title: string): unknown
}

function getOptionalSessionTitle(ctx: Context): OptionalSessionTitleService | undefined {
  const key: string = 'sessionTitle'
  const candidate: unknown = ctx.get(key)
  if (typeof candidate !== 'object' || candidate === null || !('rename' in candidate)) return undefined
  if (typeof candidate.rename !== 'function') return undefined
  return candidate as OptionalSessionTitleService
}

/** Default time-to-live (minutes) applied to newly created co-study LiveShare links. */
export const DEFAULT_CO_STUDY_TTL_MINUTES = 120

/** Stable, data-free prompt instructing the scheduled review agent to fetch live due cards at runtime. */
const REVIEW_SCHEDULE_PROMPT = [
  '[Course Micro-Review · FSRS Spaced Repetition] Run a focused 3-minute interactive spaced-repetition review session.',
  'If no course is active in this session yet, call `course_start_planning` with `start_mode="instant"` and `pedagogy_mode="drill"`.',
  'Then call `course_review_due` (or `learner_memory` with `action="list_due_cards"`) to fetch the learner\'s currently due FSRS flashcards and recent review notes at runtime, and guide the review using `practice_cards` with progressive hints.',
].join('\n')

function parseStagePresentModuleId(rawArguments: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(rawArguments)
    if (typeof parsed !== 'object' || parsed === null || !('module_id' in parsed)) return undefined
    const candidate = (parsed as { readonly module_id?: unknown }).module_id
    if (typeof candidate !== 'string') return undefined
    const trimmed = candidate.trim()
    return trimmed.length > 0 ? trimmed : undefined
  } catch (_parseErr) {
    // Malformed or partial tool-call arguments cannot identify a module id.
    return undefined
  }
}

function mapScheduleEntryToReviewItem(entry: ScheduleCatalogEntry): CourseReviewScheduleItem {
  const sourceSessionId = entry.target.kind === 'session' ? entry.target.sessionId : undefined
  if (entry.kind === 'daily') {
    return {
      scheduleId: entry.id,
      title: entry.title,
      kind: 'daily',
      dailyTime: entry.time.slice(0, 5),
      timeZone: entry.timeZone,
      scheduledAt: entry.scheduledAt,
      status: entry.status,
      ...(sourceSessionId === undefined ? {} : { sourceSessionId }),
    }
  }
  return {
    scheduleId: entry.id,
    title: entry.title,
    kind: entry.kind === 'at' ? 'at' : 'other',
    scheduledAt: entry.scheduledAt,
    status: entry.status,
    ...(sourceSessionId === undefined ? {} : { sourceSessionId }),
  }
}

/** Input for {@link CourseService.startPlanning}. */
export interface StartPlanningInput {
  readonly topic: string
  readonly outlineGoal?: string
  readonly targetLevel?: string
  readonly plannedBeatsCount?: number
  readonly chapters?: readonly CourseOutlineChapter[]
  readonly pedagogyMode?: PedagogyMode
}

/** Input for {@link CourseService.startInstantTeaching}. */
export interface StartInstantTeachingInput {
  readonly topic: string
  readonly courseId?: string
  readonly title?: string
  readonly outlineGoal?: string
  readonly targetLevel?: string
  readonly plannedBeatsCount?: number
  readonly pedagogyMode?: PedagogyMode
}

/** Input for {@link CourseService.commitOutline}. */
export interface CommitOutlineInput {
  readonly courseId: string
  readonly title: string
  readonly beatsCount: number
  readonly verifiedArtifacts?: readonly VerifiedArtifact[]
  readonly chapters?: readonly CourseOutlineChapter[]
  readonly pedagogyMode?: PedagogyMode
}

/** Input for {@link CourseService.runLabCode}. */
export interface RunLabCodeInput {
  readonly filePath: string
  readonly language: string
  readonly content: string
  readonly moduleId?: string
  readonly signal?: AbortSignal
}

/** Input for {@link CourseService.submitLabWork}. */
export interface SubmitLabWorkInput {
  readonly filePath: string
  readonly language: string
  readonly content: string
  readonly moduleId?: string
  readonly runOutput?: CodeRunOutput
  readonly note?: string
}

/** Input for {@link CourseService.submitWidgetAction}. */
export interface SubmitWidgetActionInput {
  readonly moduleId: string
  readonly widgetType: string
  readonly actionType: WidgetActionType
  readonly summary: string
  readonly payload?: Readonly<Record<string, JsonValue>>
  readonly snapshotImage?: WidgetSnapshotImage
}

/** Input for {@link CourseService.speakBeat}. */
export interface SpeakBeatInput {
  readonly beatId: string
  readonly spokenScript: string
  readonly syncTarget?: BeatSyncTarget
  readonly speechRate?: number
  readonly pauseAfterMs?: number
  readonly prefetchHint?: string
  readonly speaker?: BeatSpeaker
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
  readonly hints?: readonly string[]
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
  /** Optional currently displayed beat id so resume cursor anchors to what the learner sees. */
  readonly beatId?: string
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
 * durable `plugin:course/state` records, Session projections, Personal Learning Brain,
 * and progressively disclosed lifecycle, universal stage, and learner-memory tools.
 */
export class CourseService extends Service {
  static inject = ['sessions', 'sessionProjections', 'tools']
  static Config: z<CourseConfig> = z.object({
    maxLatexBytes: z.number().step(1).min(256).default(DEFAULT_COURSE_CONFIG.maxLatexBytes)
      .description('Maximum UTF-8 byte length of a single Math Board LaTeX step.'),
    maxCodeBytes: z.number().step(1).min(1024).default(DEFAULT_COURSE_CONFIG.maxCodeBytes)
      .description('Maximum UTF-8 byte length of a single Code Stage or Lab file buffer.'),
    maxSimBundleBytes: z.number().step(1).min(1024).default(DEFAULT_COURSE_CONFIG.maxSimBundleBytes)
      .description('Maximum UTF-8 byte length of an Interactive Sim or Studio HTML bundle.'),
    maxSpokenScriptChars: z.number().step(1).min(32).default(DEFAULT_COURSE_CONFIG.maxSpokenScriptChars)
      .description('Maximum character count of a single spoken beat narration.'),
    sttMaxWavBytes: z.number().step(1).min(1024).default(DEFAULT_COURSE_CONFIG.sttMaxWavBytes)
      .description('Maximum decoded WAV byte length accepted by course.transcribeVoice.'),
    sttMaxDurationSeconds: z.number().min(1).default(DEFAULT_COURSE_CONFIG.sttMaxDurationSeconds)
      .description('Maximum WAV recording duration in seconds accepted by course.transcribeVoice.'),
    sttRateLimitMaxRequests: z.number().step(1).min(1)
      .default(DEFAULT_COURSE_CONFIG.sttRateLimitMaxRequests)
      .description('Maximum course.transcribeVoice requests allowed per sliding rate-limit window.'),
    sttRateLimitWindowMs: z.number().step(1).min(1000)
      .default(DEFAULT_COURSE_CONFIG.sttRateLimitWindowMs)
      .description('Sliding rate-limit window duration in milliseconds for course.transcribeVoice.'),
    labRunTimeoutMs: z.number().step(1).min(500).default(DEFAULT_COURSE_CONFIG.labRunTimeoutMs)
      .description('Execution timeout in milliseconds for Host ctx.shell lab runs.'),
    labRunMaxOutputBytes: z.number().step(1).min(1024).default(DEFAULT_COURSE_CONFIG.labRunMaxOutputBytes)
      .description('Maximum captured stdout/stderr bytes for Host ctx.shell lab runs.'),
    widgetSnapshotMaxBytes: z.number().step(1).min(4096).default(DEFAULT_COURSE_CONFIG.widgetSnapshotMaxBytes)
      .description('Maximum decoded image byte size accepted for widget visual snapshots.'),
    coStudyDefaultTtlMinutes: z.number().step(1).min(1)
      .default(DEFAULT_COURSE_CONFIG.coStudyDefaultTtlMinutes)
      .description('Default time-to-live in minutes for newly created co-study LiveShare links.'),
    enableLegacyStemTools: z.boolean().default(DEFAULT_COURSE_CONFIG.enableLegacyStemTools)
      .description('Whether to disclose legacy STEM stage tools alongside universal stage tools during teaching.'),
    customSkillsDir: z.string().default(DEFAULT_COURSE_CONFIG.customSkillsDir)
      .description('Optional filesystem directory containing user-authored Markdown pedagogy skills (empty string disables).'),
    latexCompileTimeoutMs: z.number().step(1).min(1000).default(DEFAULT_COURSE_CONFIG.latexCompileTimeoutMs)
      .description('Execution timeout in milliseconds for Host LuaLaTeX compilation.'),
    maxTikzBytes: z.number().step(1).min(1024).default(DEFAULT_COURSE_CONFIG.maxTikzBytes)
      .description('Maximum UTF-8 byte length of a single TikZ diagram snippet.'),
    maxLatexOutputBytes: z.number().step(1).min(65536).default(DEFAULT_COURSE_CONFIG.maxLatexOutputBytes)
      .description('Maximum byte size of compiled LuaLaTeX SVG or PDF output.'),
    enableLatexCompiler: z.boolean().default(DEFAULT_COURSE_CONFIG.enableLatexCompiler)
      .description('Whether Host LuaLaTeX/TikZ compilation and PDF export are enabled.'),
  })

  private projectionHandle: ProjectionHandle<CourseProjectionUnitState> | undefined
  private readonly ownerCtx: Context
  private readonly sessionLocks = new Map<SessionId, Promise<void>>()
  private readonly qaInterruptedSessions = new WeakSet<Session>()
  private readonly inFlightPresentModules = new Map<SessionId, { readonly callId: string; readonly moduleId: string }>()
  private readonly activeQaHandles = new Map<
    SessionId,
    { readonly qaSessionId: SessionId; readonly handle: { dispose(): Promise<void> } }
  >()
  private readonly pendingCleanups = new Set<Promise<void>>()
  private readonly config: CourseConfig
  private readonly sttRateLimiter: SlidingWindowRateLimiter
  /** Host TTS backend backed by optional `ctx.textToSpeech`. */
  readonly ttsBackend: TtsBackend
  /** Cross-session Personal Learning Brain store backed by optional `ctx.storageDomain`. */
  readonly brain: CourseBrainStore
  /** Instance-scoped sandboxed LuaLaTeX/TikZ compiler and toolchain probe. */
  readonly latexCompiler: CourseLatexCompiler

  /**
   * @param ctx - owning Cordis context.
   * @param config - validated plugin limits; defaults to {@link DEFAULT_COURSE_CONFIG}.
   */
  constructor(ctx: Context, config: CourseConfig = DEFAULT_COURSE_CONFIG) {
    super(ctx, 'course')
    this.ownerCtx = ctx
    this.config = {
      maxLatexBytes: config.maxLatexBytes,
      maxCodeBytes: config.maxCodeBytes,
      maxSimBundleBytes: config.maxSimBundleBytes,
      maxSpokenScriptChars: config.maxSpokenScriptChars,
      sttMaxWavBytes: config.sttMaxWavBytes,
      sttMaxDurationSeconds: config.sttMaxDurationSeconds,
      sttRateLimitMaxRequests: config.sttRateLimitMaxRequests,
      sttRateLimitWindowMs: config.sttRateLimitWindowMs,
      labRunTimeoutMs: config.labRunTimeoutMs,
      labRunMaxOutputBytes: config.labRunMaxOutputBytes,
      widgetSnapshotMaxBytes: config.widgetSnapshotMaxBytes,
      coStudyDefaultTtlMinutes: config.coStudyDefaultTtlMinutes,
      enableLegacyStemTools: config.enableLegacyStemTools,
      customSkillsDir: config.customSkillsDir.trim(),
      latexCompileTimeoutMs: config.latexCompileTimeoutMs,
      maxTikzBytes: config.maxTikzBytes,
      maxLatexOutputBytes: config.maxLatexOutputBytes,
      enableLatexCompiler: config.enableLatexCompiler,
    }
    this.sttRateLimiter = new SlidingWindowRateLimiter({
      maxRequests: this.config.sttRateLimitMaxRequests,
      windowMs: this.config.sttRateLimitWindowMs,
    })
    this.ttsBackend = createHostTextToSpeechBackend(ctx, this.config.maxSpokenScriptChars)
    this.brain = new CourseBrainStore()
    this.latexCompiler = new CourseLatexCompiler({
      enabled: this.config.enableLatexCompiler,
      timeoutMs: this.config.latexCompileTimeoutMs,
      maxTikzBytes: this.config.maxTikzBytes,
      maxLatexOutputBytes: this.config.maxLatexOutputBytes,
    })
  }

  /**
   * Read resolved validated plugin configuration.
   * @returns immutable {@link CourseConfig}.
   */
  getConfig(): CourseConfig {
    return this.config
  }

  private active(): boolean {
    return this.ctx.fiber.state === FiberState.ACTIVE
  }

  private assertActive(operation: string): void {
    if (!this.active()) {
      throw new CourseError(
        `course service is unloading; refusing "${operation}"`,
        'COURSE_SERVICE_UNLOADING',
      )
    }
  }

  protected async [Service.init](): Promise<void> {
    let handle!: ProjectionHandle<CourseProjectionUnitState>
    const projectionOwner = this.ctx.plugin({
      name: 'course-projection',
      apply: async (scope: Context) => {
        handle = await scope.sessionProjections.register(createCourseProjection())
      },
    })
    await projectionOwner
    this.ctx.fiber.assertActive()
    this.projectionHandle = handle

    if (this.ownerCtx.get('storageDomain') !== undefined) {
      await this.brain.open(this.ownerCtx)
      this.ctx.fiber.assertActive()
    }
    this.ctx.inject(['storageDomain'], (scope) => {
      scope.effect(() => {
        void this.brain.open(scope)
        return () => {
          void this.brain.detachDomain()
        }
      }, 'course: brain domain binding')
    })

    const disposeTools = registerCourseTools(this.ctx, this)
    const offSessionEvent = this.ctx.on('session/event', (session, event) => {
      if (event.type === 'tool/call' && event.data.name === 'stage_present') {
        const moduleId = parseStagePresentModuleId(event.data.arguments)
        if (moduleId !== undefined) {
          this.inFlightPresentModules.set(session.id, {
            callId: String(event.data.callId),
            moduleId,
          })
        }
      } else if (event.type === 'tool/result' && !event.data.message.isError) {
        const tracked = this.inFlightPresentModules.get(session.id)
        if (tracked !== undefined && tracked.callId === String(event.data.message.toolCallId)) {
          this.inFlightPresentModules.delete(session.id)
        }
      }
    })
    const offSessionDisposed = this.ctx.on('session/disposed', (session) => {
      this.inFlightPresentModules.delete(session.id)
      const detached = this.detachMatchingQaHandles(
        (mainSessionId, qaSessionId) => mainSessionId === session.id || qaSessionId === session.id,
      )
      for (const entry of detached) {
        void this.scheduleHandleDispose(entry.qaSessionId, entry.handle)
      }
    })
    const offSessionStop = this.ctx.on('workspace/session-stop', async ({ sessionIds }) => {
      if (sessionIds.length === 0) return
      const stopped = new Set<string>(sessionIds)
      for (const mainSessionId of [...this.inFlightPresentModules.keys()]) {
        if (stopped.has(mainSessionId)) {
          this.inFlightPresentModules.delete(mainSessionId)
        }
      }
      const detached = this.detachMatchingQaHandles(
        (mainSessionId, qaSessionId) => stopped.has(mainSessionId) || stopped.has(qaSessionId),
      )
      if (detached.length === 0) return
      await Promise.allSettled(
        detached.map(entry => this.scheduleHandleDispose(entry.qaSessionId, entry.handle)),
      )
    })
    this.ctx.inject(['systemPrompt'], (scope) => {
      registerCoursePrompts(scope, this)
    })
    this.ctx.inject(['skills'], (scope) => {
      registerCourseSkills(scope, { customSkillsDir: this.config.customSkillsDir })
    })
    this.ctx.inject(['commands'], (scope) => {
      registerCourseCommand(scope, this)
    })

    const remoteOwner = this.ownerCtx.plugin(CourseRemoteController)

    // `ctx.effect` runs generator cleanups in reverse yield order:
    // 1. unregister tools & dispose Remote controller so new calls/streams stop immediately
    // 2. drain in-flight per-session mutations
    // 3. dispose remaining forked Q&A handles & pending cleanups
    // 4. close Personal Learning Brain storage domain
    // 5. release the Session projection last
    this.ctx.effect(function* (this: CourseService) {
      yield () => projectionOwner.dispose()
      yield async () => {
        await this.brain.close()
      }
      yield async () => {
        const entries = [...this.activeQaHandles.entries()]
        this.activeQaHandles.clear()
        await Promise.allSettled(entries.map(([, entry]) => entry.handle.dispose()))
        while (this.pendingCleanups.size > 0) {
          await Promise.allSettled([...this.pendingCleanups])
        }
      }
      yield async () => {
        while (this.sessionLocks.size > 0) {
          await Promise.allSettled([...this.sessionLocks.values()])
        }
      }
      yield () => {
        offSessionStop()
        offSessionDisposed()
        offSessionEvent()
        this.inFlightPresentModules.clear()
      }
      yield () => remoteOwner.dispose()
      yield disposeTools
    }.bind(this), 'course: ordered lifecycle teardown')
  }

  /**
   * Read the current projected course state of one Session.
   * Returns a fresh `IDLE` state before the Session has any course records.
   * @param session - live Session whose log is projected.
   * @returns immutable current {@link CourseState}.
   */
  getState(session: Session): CourseState {
    const projected = this.projectionHandle?.stateOf(session).state
    return projected ?? createInitialCourseState()
  }

  /**
   * Check whether a tool `callId` has already committed a transition on `session`.
   * @param session - target Session.
   * @param callId - tool execution call identifier.
   * @returns true if `callId` is present in the Session's projected recovery window.
   */
  hasHandledCall(session: Session, callId: string | undefined): boolean {
    if (callId === undefined || callId.length === 0) return false
    return this.projectionHandle?.stateOf(session).handledCallIds.includes(callId) === true
  }

  /**
   * Execute one explicit state-machine transition and commit the resulting state
   * to the Session log as a `plugin:course/state` record. When `callId` was already
   * committed on `session`, returns the existing state idempotently without re-writing.
   * @param session - target Session.
   * @param event - state-machine event to apply.
   * @param callId - optional tool execution call id for retry idempotency.
   * @returns transition result with previous/next phases and committed state.
   */
  dispatch(session: Session, event: CourseEvent, callId?: string): CourseTransitionResult {
    const unit = this.projectionHandle?.stateOf(session)
    const projected = unit?.state ?? null
    const current = projected ?? createInitialCourseState()
    if (callId !== undefined && callId.length > 0 && unit?.handledCallIds.includes(callId) === true) {
      return {
        state: current,
        previousPhase: current.phase,
        nextPhase: current.phase,
        eventType: event.type,
      }
    }
    // Preserve a compact historical after-class snapshot before a new course replaces an existing one.
    if (
      (event.type === 'START_PLANNING' || event.type === 'START_INSTANT_TEACHING' || event.type === 'ABORT_COURSE')
      && current.outline !== null
      && current.phase !== 'IDLE'
    ) {
      this.brain.saveCourseSnapshot(session.id, current)
    }

    let enrichedEvent: CourseEvent = event
    if (event.type === 'START_PLANNING') {
      enrichedEvent = {
        ...event,
        startedAtSeq: event.startedAtSeq ?? Number(session.seq),
      }
    } else if (event.type === 'START_INSTANT_TEACHING') {
      enrichedEvent = {
        ...event,
        startedAtSeq: event.startedAtSeq ?? Number(session.seq),
        teachingStartedAt: event.teachingStartedAt ?? Date.now(),
      }
    } else if (event.type === 'COMMIT_OUTLINE') {
      enrichedEvent = {
        ...event,
        teachingStartedAt: event.teachingStartedAt ?? Date.now(),
      }
    }

    const result = transitionCourseState(current, enrichedEvent, this.config)
    const eventSeq = appendPluginRecord(session, COURSE_STATE_RECORD, {
      version: 2,
      eventType: enrichedEvent.type,
      state: compactCourseStateForRecord(projected, result.state),
      ...(callId === undefined || callId.length === 0 ? {} : { callId }),
    })

    if (enrichedEvent.type === 'STAGE_MUTATION' && enrichedEvent.tool === 'stage_present') {
      const tracked = this.inFlightPresentModules.get(session.id)
      if (tracked !== undefined && tracked.moduleId === enrichedEvent.payload.moduleId.trim()) {
        this.inFlightPresentModules.delete(session.id)
      }
    } else if (enrichedEvent.type === 'COMPLETE_COURSE' || enrichedEvent.type === 'ABORT_COURSE') {
      this.inFlightPresentModules.delete(session.id)
    }

    this.brain.syncCourseState(session.id, result.state, enrichedEvent.type)

    if (
      (enrichedEvent.type === 'COMMIT_OUTLINE' || enrichedEvent.type === 'START_INSTANT_TEACHING')
      && result.state.outline !== null
    ) {
      this.tryRenameSessionTitle(session, result.state.outline.title)
    }

    return {
      ...result,
      eventSeq,
    }
  }

  private tryRenameSessionTitle(session: Session, title: string): void {
    const normalized = title.trim()
    if (normalized.length === 0) return
    const sessionTitle = getOptionalSessionTitle(this.ownerCtx)
    if (sessionTitle === undefined) return
    try {
      sessionTitle.rename(session, normalized)
    } catch (error: unknown) {
      this.ctx.logger.warn(`course: failed to rename session "${session.id}" to "${normalized}": ${String(error)}`)
    }
  }

  /**
   * Enter `PLANNING` from `IDLE` or `COMPLETED` for a new course topic.
   * @param session - target Session.
   * @param input - topic and optional planning goal/target level.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  startPlanning(session: Session, input: StartPlanningInput, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'START_PLANNING',
      topic: input.topic,
      ...(input.outlineGoal === undefined ? {} : { outlineGoal: input.outlineGoal }),
      ...(input.targetLevel === undefined ? {} : { targetLevel: input.targetLevel }),
      ...(input.plannedBeatsCount === undefined ? {} : { plannedBeatsCount: input.plannedBeatsCount }),
      ...(input.chapters === undefined ? {} : { chapters: input.chapters }),
      ...(input.pedagogyMode === undefined ? {} : { pedagogyMode: input.pedagogyMode }),
    }, callId)
  }

  /**
   * Fast-launch directly into `TEACHING` from `IDLE` or `COMPLETED` without blocking on `PLANNING`.
   * @param session - target Session.
   * @param input - topic and optional title, goal, target level, or beat estimate.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  startInstantTeaching(session: Session, input: StartInstantTeachingInput, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'START_INSTANT_TEACHING',
      topic: input.topic,
      ...(input.courseId === undefined ? {} : { courseId: input.courseId }),
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.outlineGoal === undefined ? {} : { outlineGoal: input.outlineGoal }),
      ...(input.targetLevel === undefined ? {} : { targetLevel: input.targetLevel }),
      ...(input.plannedBeatsCount === undefined ? {} : { plannedBeatsCount: input.plannedBeatsCount }),
      ...(input.pedagogyMode === undefined ? {} : { pedagogyMode: input.pedagogyMode }),
    }, callId)
  }

  /**
   * Publish editable syllabus chapters during `PLANNING` for collaborative learner review.
   * @param session - target Session currently in `PLANNING`.
   * @param chapters - proposed course chapters.
   * @returns committed transition result.
   */
  proposeOutlineChapters(session: Session, chapters: readonly CourseOutlineChapter[]): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'PROPOSE_OUTLINE_CHAPTERS',
      chapters,
    })
  }

  /**
   * Persist learner-edited outline chapters during `PLANNING` and optionally confirm them to the live Agent.
   * @param session - target Session currently in `PLANNING`.
   * @param chapters - updated chapters with learner `included` toggles.
   * @param confirm - when true, notifies the live Agent with the learner's finalized chapter selection.
   * @returns committed transition result.
   */
  updateOutlineChapters(
    session: Session,
    chapters: readonly CourseOutlineChapter[],
    confirm: boolean = false,
  ): Promise<CourseTransitionResult> {
    return this.runSerialized(session, () => {
      const result = this.dispatch(session, {
        type: 'UPDATE_OUTLINE_CHAPTERS',
        chapters,
      })
      if (confirm) {
        const agent = this.ctx.get('agents')?.get(session.id)
        if (agent !== undefined) {
          const kept = chapters.filter(ch => ch.included).map(ch => ch.title.trim())
          const skipped = chapters.filter(ch => !ch.included).map(ch => ch.title.trim())
          const keptSummary = kept.map(title => `- ${title}`).join('\n')
          const skippedSummary = skipped.length > 0
            ? `\nSkipped chapters: ${skipped.join(', ')}`
            : ''
          agent.followup(createUserMessage({
            content: [{
              type: 'text',
              text: `[Course Outline confirmed]\nIncluded chapters:\n${keptSummary}${skippedSummary}\nProceed with course_commit_outline and begin teaching the included chapters.`,
            }],
            source: { kind: 'course', reason: 'outline-confirmed' },
          }))
        }
      }
      return result
    })
  }

  /**
   * Record an incrementally verified artifact during `PLANNING` so the Stage checklist updates live.
   * @param session - target Session currently in `PLANNING`.
   * @param artifact - verified artifact metadata (`kind`, `label`, optional `summary`).
   * @returns committed transition result.
   */
  reportPlanningProgress(session: Session, artifact: VerifiedArtifact): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'REPORT_PLANNING_PROGRESS',
      artifact,
    })
  }

  /**
   * Commit a verified outline and transition `PLANNING -> TEACHING`.
   * @param session - target Session.
   * @param input - verified course outline metadata.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  commitOutline(session: Session, input: CommitOutlineInput, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'COMMIT_OUTLINE',
      courseId: input.courseId,
      title: input.title,
      beatsCount: input.beatsCount,
      ...(input.verifiedArtifacts === undefined ? {} : { verifiedArtifacts: input.verifiedArtifacts }),
      ...(input.chapters === undefined ? {} : { chapters: input.chapters }),
      ...(input.pedagogyMode === undefined ? {} : { pedagogyMode: input.pedagogyMode }),
    }, callId)
  }

  /**
   * Append a KaTeX derivation step during `TEACHING`.
   * @param session - target Session.
   * @param payload - step parameters.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  applyMathStep(session: Session, payload: MathAppendStepPayload, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload,
    }, callId)
  }

  /**
   * Apply a full replace or incremental hunk patch to the Code Stage during `TEACHING`.
   * @param session - target Session.
   * @param payload - code patch parameters.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result including affected line numbers.
   */
  applyCodePatch(session: Session, payload: CodeApplyPatchPayload, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload,
    }, callId)
  }

  /**
   * Mount a sandboxed Canvas/SVG simulation on the Interactive Sim pane during `TEACHING`.
   * @param session - target Session.
   * @param payload - simulation bundle and control definitions.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result including UTF-8 bundle size.
   */
  mountSim(session: Session, payload: StageMountSimPayload, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'stage_mount_sim',
      payload,
    }, callId)
  }

  /**
   * Present or replace a polymorphic universal stage module (`canvas`, `lab`, `studio`, `source`, or `widget`) during `TEACHING`.
   * @param session - target Session.
   * @param payload - module payload and layout intent.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  presentStage(session: Session, payload: StagePresentPayload, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload,
    }, callId)
  }

  /**
   * Apply a surgical incremental update to an already-mounted stage module during `TEACHING`.
   * @param session - target Session.
   * @param payload - incremental patch fields matching the target module kind.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  patchStage(session: Session, payload: StagePatchPayload, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload,
    }, callId)
  }

  /**
   * Arrange active modules across `focus`, `split-horizontal`, `split-vertical`, or `gallery` during `TEACHING`.
   * @param session - target Session.
   * @param payload - layout mode and optional ordered visible module ids.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  setStageLayout(session: Session, payload: StageLayoutPayload, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload,
    }, callId)
  }

  /**
   * Execute a learner's edited hands-on lab buffer through Host `ctx.shell` when available.
   * Verifies that the Session is in an active lab-runnable phase (`TEACHING`, `CHECKPOINT`,
   * or `COMPLETED`), that the target file belongs to a mounted runnable lab (or legacy code
   * buffer), and that the requested language matches the mounted file's canonical language.
   * @param session - active course Session.
   * @param input - file path, language, code buffer, optional module id, and abort signal.
   * @returns captured stdout/stderr/exit code and runner classification.
   */
  runLabCode(session: Session, input: RunLabCodeInput): Promise<CourseRunLabValue> {
    this.assertActive('runLabCode')
    const current = this.getState(session)
    if (current.phase !== 'TEACHING' && current.phase !== 'CHECKPOINT' && current.phase !== 'COMPLETED') {
      throw new CourseError(
        `lab execution is not allowed in phase "${current.phase}"`,
        'COURSE_INVALID_TRANSITION',
      )
    }
    const requestedLang = canonicalLabLanguage(input.language)
    if (requestedLang === null) {
      throw new CourseError(
        `live host execution is not permitted for language "${input.language}"`,
        'COURSE_INVALID_INPUT',
      )
    }

    let matchedFileLanguage: string | undefined
    if (input.moduleId !== undefined) {
      const mod = current.stage?.modules[input.moduleId]
      if (mod === undefined || mod.kind !== 'lab' || !mod.runnable) {
        throw new CourseError(
          `module "${input.moduleId}" is not a mounted runnable lab on the course stage`,
          'COURSE_INVALID_INPUT',
        )
      }
      const mountedFile = mod.files[input.filePath]
      if (mountedFile === undefined) {
        throw new CourseError(
          `file "${input.filePath}" is not mounted in lab module "${input.moduleId}"`,
          'COURSE_INVALID_INPUT',
        )
      }
      matchedFileLanguage = mountedFile.language
    } else {
      const modules = Object.values(current.stage?.modules ?? {})
      for (const mod of modules) {
        if (mod.kind === 'lab' && mod.runnable && mod.files[input.filePath] !== undefined) {
          matchedFileLanguage = mod.files[input.filePath]?.language
          break
        }
      }
      if (matchedFileLanguage === undefined) {
        matchedFileLanguage = current.code.files[input.filePath]?.language
      }
      if (matchedFileLanguage === undefined) {
        throw new CourseError(
          `file "${input.filePath}" is not mounted in any runnable course lab`,
          'COURSE_INVALID_INPUT',
        )
      }
    }

    if (canonicalLabLanguage(matchedFileLanguage) !== requestedLang) {
      throw new CourseError(
        `requested lab language "${input.language}" does not match mounted file language "${matchedFileLanguage}"`,
        'COURSE_INVALID_INPUT',
      )
    }

    return executeCourseLabCode(this.ownerCtx, {
      session,
      language: requestedLang,
      content: input.content,
      maxCodeBytes: this.config.maxCodeBytes,
      timeoutMs: this.config.labRunTimeoutMs,
      maxOutputBytes: this.config.labRunMaxOutputBytes,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    })
  }

  /**
   * Submit a learner's hands-on lab code (and optional execution output) back to the live Agent tutor.
   * @param session - target Session.
   * @param input - edited file path, language, buffer text, optional run output, and learner note.
   * @returns committed transition summary (keeping the current course phase).
   */
  submitLabWork(session: Session, input: SubmitLabWorkInput): Promise<CourseTransitionResult> {
    return this.runSerialized(session, () => {
      const current = this.getState(session)
      if (current.phase !== 'TEACHING' && current.phase !== 'CHECKPOINT' && current.phase !== 'COMPLETED') {
        throw new CourseError(
          `lab submission is not allowed in phase "${current.phase}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const agent = this.ctx.get('agents')?.get(session.id)
      if (agent !== undefined) {
        const outputSection = input.runOutput === undefined
          ? ''
          : `\nRun output (exit=${input.runOutput.exit_code}):\nstdout:\n${input.runOutput.stdout.trim() || '(empty)'}\nstderr:\n${input.runOutput.stderr.trim() || '(empty)'}`
        const noteSection = input.note !== undefined && input.note.trim().length > 0
          ? `\nLearner note: ${input.note.trim()}`
          : ''
        const modSection = input.moduleId === undefined ? '' : ` (module: ${input.moduleId})`
        agent.followup(createUserMessage({
          content: [{
            type: 'text',
            text: `[Course Lab Submission] File: ${input.filePath} (${input.language})${modSection}\n\`\`\`${input.language}\n${input.content}\n\`\`\`${outputSection}${noteSection}\nReview the learner's hands-on attempt, point out what works or any bug, and guide the next step.`,
          }],
          source: { kind: 'course', reason: 'lab-submission' },
        }))
      }
      return {
        state: current,
        previousPhase: current.phase,
        nextPhase: current.phase,
        eventType: 'STAGE_MUTATION',
      }
    })
  }

  /**
   * Handle a learner's interactive micro-widget submission (whiteboard cropped PNG snapshot,
   * mindmap node fill-in, timeline sort attempt, practice card mastery summary, or roleplay reply).
   * Persists optional visual snapshots via `ctx.attachments` as real `ImageBlock`s when available,
   * updates durable widget state for direct learner inputs, and wakes the live Agent tutor.
   * @param session - target Session.
   * @param input - widget action metadata, optional JSON payload, and optional encoded snapshot image.
   * @returns transition summary and whether a raster image was attached to the tutor message.
   */
  submitWidgetAction(
    session: Session,
    input: SubmitWidgetActionInput,
  ): Promise<CourseSubmitWidgetActionValue> {
    return this.runSerialized(session, async () => {
      const current = this.getState(session)
      if (!canTransition(current.phase, 'WIDGET_USER_ACTION')) {
        throw new CourseError(
          `widget action is not allowed in phase "${current.phase}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }

      const trimmedSummary = input.summary.trim()
      if (trimmedSummary.length === 0) {
        throw new CourseError('widget action summary must be a non-empty string', 'COURSE_INVALID_INPUT')
      }

      let specPatch: Record<string, JsonValue> | undefined
      if (input.actionType === 'roleplay_send_reply' && input.payload !== undefined) {
        const replyText = input.payload['text']
        if (typeof replyText === 'string' && replyText.trim().length > 0) {
          specPatch = {
            appendTurns: [{
              id: `learner-${Date.now()}`,
              speaker: 'learner',
              text: replyText.trim(),
            }],
          }
        }
      } else if (input.actionType === 'mindmap_fill_node' && input.payload !== undefined) {
        const nodeId = input.payload['nodeId']
        const label = input.payload['label']
        if (
          typeof nodeId === 'string' && nodeId.trim().length > 0
          && typeof label === 'string' && label.trim().length > 0
        ) {
          specPatch = {
            upsertNodes: [{
              id: nodeId.trim(),
              label: label.trim(),
              missing: false,
            }],
          }
        }
      }

      let imageAttached = false
      let imageBlock: ImageBlock | null = null
      let imageNote = ''
      if (input.snapshotImage !== undefined) {
        const persisted = await persistWidgetSnapshotAttachment(
          this.ownerCtx,
          input.snapshotImage,
          this.config.widgetSnapshotMaxBytes,
        )
        const region = input.snapshotImage.region
        const regionText = region === undefined
          ? 'full canvas'
          : `cropped region x=${Math.round(region.x)}, y=${Math.round(region.y)}, w=${Math.round(region.width)}, h=${Math.round(region.height)}`
        if (persisted.attachment !== null) {
          imageAttached = true
          imageBlock = { type: 'image', attachment: persisted.attachment }
          imageNote = `\nAttached visual snapshot (${persisted.name}, ${persisted.byteLength} bytes, ${regionText}). Inspect spatial positions and strokes carefully before critiquing.`
        } else {
          imageNote = `\nVisual snapshot metadata (${persisted.name}, ${persisted.byteLength} bytes, ${regionText}; attachment storage unavailable in this runtime).`
        }
      }

      const transition = this.dispatch(session, {
        type: 'WIDGET_USER_ACTION',
        moduleId: input.moduleId,
        actionType: input.actionType,
        summary: trimmedSummary,
        ...(specPatch === undefined ? {} : { specPatch }),
      })

      const agent = this.ctx.get('agents')?.get(session.id)
      const passiveExploration = input.actionType === 'mindmap_select_node'
        || (current.phase === 'COMPLETED' && input.actionType === 'practice_submit_result')
      if (agent !== undefined && !passiveExploration) {
        const payloadSection = input.payload === undefined || Object.keys(input.payload).length === 0
          ? ''
          : `\nPayload: ${JSON.stringify(input.payload)}`
        const textBlock: TextBlock = {
          type: 'text',
          text: `[Course Widget Action · ${input.widgetType} / ${input.actionType}] Module: ${input.moduleId}\nSummary: ${trimmedSummary}${payloadSection}${imageNote}\nRespond concisely to the learner's action and update the widget via stage_patch when appropriate.`,
        }
        agent.followup(createUserMessage({
          content: imageBlock === null ? [textBlock] : [textBlock, imageBlock],
          source: { kind: 'course', reason: 'widget-action' },
        }))
      }

      return {
        previousPhase: transition.previousPhase,
        nextPhase: transition.nextPhase,
        eventType: transition.eventType,
        imageAttached,
      }
    })
  }

  /**
   * Queue one pure spoken Chinese narration beat during `TEACHING`.
   * @param session - target Session.
   * @param input - beat text, sync target, and pacing fields.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  speakBeat(session: Session, input: SpeakBeatInput, callId?: string): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'SPEAK_BEAT',
      beatId: input.beatId,
      spokenScript: input.spokenScript,
      ...(input.syncTarget === undefined ? {} : { syncTarget: input.syncTarget }),
      ...(input.speechRate === undefined ? {} : { speechRate: input.speechRate }),
      ...(input.pauseAfterMs === undefined ? {} : { pauseAfterMs: input.pauseAfterMs }),
      ...(input.prefetchHint === undefined ? {} : { prefetchHint: input.prefetchHint }),
      ...(input.speaker === undefined ? {} : { speaker: input.speaker }),
    }, callId)
  }

  /**
   * Open an interactive checkpoint and transition `TEACHING -> CHECKPOINT`.
   * @param session - target Session.
   * @param input - checkpoint question and metadata.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  enterCheckpoint(session: Session, input: EnterCheckpointInput, callId?: string): CourseTransitionResult {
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
      ...(input.hints === undefined ? {} : { hints: input.hints }),
    }, callId)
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
          throw new CourseError('raiseHand aborted', 'COURSE_FORK_FAILED')
        }
        const trackedPresent = this.inFlightPresentModules.get(session.id)
        const interruptedPresentModuleId = trackedPresent !== undefined
          && current.stage?.modules[trackedPresent.moduleId] === undefined
          ? trackedPresent.moduleId
          : undefined
        const result = this.dispatch(session, {
          type: 'RAISE_HAND',
          qaSessionId: resolvedQaSessionId,
          anchor: input.anchor,
          ...(input.beatId === undefined ? {} : { beatId: input.beatId }),
          question: input.question ?? serialized.defaultQuestion,
          serializedContext: serialized.promptBlock,
          answerStatus: 'streaming',
          ...(input.simParamsSnapshot === undefined ? {} : { simParamsSnapshot: input.simParamsSnapshot }),
          audioOffsetMs: input.audioOffsetMs,
          ...(interruptedPresentModuleId === undefined ? {} : { interruptedPresentModuleId }),
        })
        if (forkedHandle !== undefined) {
          const prior = this.activeQaHandles.get(session.id)
          if (prior !== undefined) {
            void this.scheduleHandleDispose(prior.qaSessionId, prior.handle)
          }
          this.activeQaHandles.set(session.id, { qaSessionId: resolvedQaSessionId, handle: forkedHandle })
        }
        const agent = this.ctx.get('agents')?.get(session.id)
        if (agent !== undefined) {
          if (agent.status === 'running') {
            agent.cancel({ kind: 'hook', reason: 'course-paused-qa' }, { keepInbox: true })
            this.qaInterruptedSessions.add(session)
          }
          // Remove queued course-generated followups while preserving learner-typed messages
          // so DSH 0.4.0's idle "Resume queue" control cannot wake the paused lesson early.
          for (const queued of [...agent.inbox.nextTurn, ...agent.inbox.nextStep]) {
            if (queued.source.kind === 'course') {
              agent.inbox.remove(queued.id)
            }
          }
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
    return this.runSerialized(session, async () => {
      const interruptedModuleId = this.getState(session).activeQa?.interruptedPresentModuleId
      const result = this.dispatch(session, {
        type: 'RESUME_FROM_QA',
        qaSessionId: input.qaSessionId,
        ...(input.summaryNote === undefined ? {} : { summaryNote: input.summaryNote }),
      })
      await this.disposeActiveQaHandle(session.id, input.qaSessionId)
      const wasInterrupted = this.qaInterruptedSessions.delete(session)
      const trackedPresent = this.inFlightPresentModules.get(session.id)
      const resolvedInterruptedModuleId = interruptedModuleId ?? (
        trackedPresent !== undefined && result.state.stage?.modules[trackedPresent.moduleId] === undefined
          ? trackedPresent.moduleId
          : undefined
      )
      this.inFlightPresentModules.delete(session.id)
      const note = input.summaryNote?.trim()
      const agent = this.ctx.get('agents')?.get(session.id)
      if (agent !== undefined && result.nextPhase === 'TEACHING') {
        if (wasInterrupted || resolvedInterruptedModuleId !== undefined) {
          const resumeCue = resolvedInterruptedModuleId !== undefined
            ? `The stage_present call for module "${resolvedInterruptedModuleId}" was interrupted when the learner raised their hand. Re-present module "${resolvedInterruptedModuleId}" via stage_present before calling speak_beat for it.`
            : 'If a stage_present call was interrupted when the learner raised their hand, re-present that module before calling speak_beat for it; otherwise continue teaching from the paused beat.'
          const text = note !== undefined && note.length > 0
            ? `[Course QA resolved] ${note} ${resumeCue}`
            : `[Course QA resolved] Learner returned to class. ${resumeCue}`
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
   * Switch the active teaching pedagogy mode (`lecture | socratic | workshop | feynman | roleplay | podcast | deep_read | drill`)
   * and notify the live Agent so subsequent beats immediately adapt.
   * @param session - target Session.
   * @param mode - desired pedagogy mode.
   * @returns committed transition result.
   */
  setPedagogyMode(session: Session, mode: PedagogyMode): Promise<CourseTransitionResult> {
    return this.runSerialized(session, () => {
      const result = this.dispatch(session, {
        type: 'SET_PEDAGOGY_MODE',
        mode,
      })
      const agent = this.ctx.get('agents')?.get(session.id)
      if (agent !== undefined && result.nextPhase === 'TEACHING') {
        const message = createUserMessage({
          content: [{
            type: 'text',
            text: `[Course Pedagogy Mode switched to "${mode}"] Adapt the next teaching beats immediately to "${mode}" style.`,
          }],
          source: { kind: 'course', reason: 'pedagogy-mode' },
        })
        if (agent.status === 'running') {
          agent.inject(message)
        } else {
          agent.followup(message)
        }
      }
      return result
    })
  }

  /**
   * Apply a lightweight mid-lesson ambient learner steering cue (`slower | faster | analogy | hands_on`)
   * without interrupting the current beat playback.
   * @param session - target Session.
   * @param signal - learner pacing/style steering cue.
   * @param note - optional learner remark.
   * @returns committed transition result.
   */
  steerCourse(
    session: Session,
    signal: CourseSteeringSignal,
    note?: string,
  ): Promise<CourseTransitionResult> {
    return this.runSerialized(session, () => {
      const result = this.dispatch(session, {
        type: 'STEER_COURSE',
        signal,
        ...(note === undefined ? {} : { note }),
      })
      const agent = this.ctx.get('agents')?.get(session.id)
      if (agent !== undefined && result.nextPhase === 'TEACHING') {
        const suffix = note !== undefined && note.trim().length > 0 ? ` Note: ${note.trim()}` : ''
        const message = createUserMessage({
          content: [{
            type: 'text',
            text: `[Course Ambient Steering: ${signal}]${suffix} Adjust the next explanation and interaction accordingly.`,
          }],
          source: { kind: 'course', reason: 'steering' },
        })
        if (agent.status === 'running') {
          agent.inject(message)
        } else {
          agent.followup(message)
        }
      }
      return result
    })
  }

  /**
   * Probe local LuaLaTeX, TikZ, PGFPlots, `ctex`, `txfonts`, and SVG converter availability.
   * @param signal - optional cancellation signal.
   * @returns detected Host LaTeX toolchain snapshot.
   */
  getLatexStatus(signal?: AbortSignal): Promise<CourseLatexStatus> {
    return this.latexCompiler.probe(signal)
  }

  /**
   * Validate a `tikz_diagram` widget spec and compile its TikZ/PGFPlots source to a
   * sanitized vector SVG data URL when missing or changed. Reuses `existingSpec`'s
   * compiled SVG when `(tikzCode, libraries, usePgfplots, borderPt)` are unchanged,
   * rethrows `COURSE_LATEX_COMPILE_ERROR` so the tutor LLM can self-correct syntax errors,
   * and degrades gracefully to `source-only` on `COURSE_LATEX_UNAVAILABLE`.
   * @param rawSpec - incoming validated or merged `tikz_diagram` specification.
   * @param existingSpec - prior committed widget spec when updating an existing module.
   * @param signal - optional cancellation signal forwarded to LuaLaTeX.
   * @returns prepared widget spec and optional degradation advisory.
   */
  async prepareTikzDiagramSpec(
    rawSpec: Readonly<Record<string, JsonValue>>,
    existingSpec?: Readonly<Record<string, JsonValue>>,
    signal?: AbortSignal,
  ): Promise<{ readonly spec: Record<string, JsonValue>; readonly advisory?: string }> {
    const validated = validateWidgetSpec('tikz_diagram', rawSpec)
    if (typeof rawSpec['compiledSvgDataUrl'] === 'string' && rawSpec['compiledSvgDataUrl'].length > 0) {
      return { spec: validated }
    }

    const tikzCode = typeof validated['tikzCode'] === 'string' ? validated['tikzCode'].trim() : ''
    const libraries = Array.isArray(validated['libraries'])
      ? validated['libraries'].filter((item): item is string => typeof item === 'string')
      : undefined
    const usePgfplots = validated['usePgfplots'] === true
    const borderPt = typeof validated['borderPt'] === 'number' && Number.isFinite(validated['borderPt'])
      ? validated['borderPt']
      : undefined

    const existingSvg = existingSpec?.['compiledSvgDataUrl']
    const hasReusableExistingSvg = typeof existingSvg === 'string'
      && existingSvg.startsWith('data:image/svg+xml;base64,')
    if (existingSpec !== undefined && hasReusableExistingSvg) {
      const prevCode = typeof existingSpec['tikzCode'] === 'string' ? existingSpec['tikzCode'].trim() : ''
      const prevLibraries = Array.isArray(existingSpec['libraries'])
        ? existingSpec['libraries'].filter((item): item is string => typeof item === 'string')
        : []
      const prevUsePgfplots = existingSpec['usePgfplots'] === true
      const prevBorderPt = typeof existingSpec['borderPt'] === 'number' && Number.isFinite(existingSpec['borderPt'])
        ? existingSpec['borderPt']
        : 6
      const nextBorderPt = borderPt ?? 6
      const sourceMatches =
        prevCode === tikzCode
        && JSON.stringify(prevLibraries) === JSON.stringify(libraries ?? [])
        && prevUsePgfplots === usePgfplots
        && prevBorderPt === nextBorderPt
      if (sourceMatches) {
        const reused: Record<string, JsonValue> = {
          ...validated,
          compiledSvgDataUrl: existingSvg,
          renderStatus: 'compiled',
        }
        delete reused['renderNotice']
        const prevWidth = existingSpec['svgWidth']
        if (typeof prevWidth === 'number' && Number.isFinite(prevWidth) && prevWidth > 0) {
          reused['svgWidth'] = prevWidth
        } else {
          delete reused['svgWidth']
        }
        const prevHeight = existingSpec['svgHeight']
        if (typeof prevHeight === 'number' && Number.isFinite(prevHeight) && prevHeight > 0) {
          reused['svgHeight'] = prevHeight
        } else {
          delete reused['svgHeight']
        }
        const prevUsedCtex = existingSpec['usedCtex']
        if (typeof prevUsedCtex === 'boolean') {
          reused['usedCtex'] = prevUsedCtex
        }
        return { spec: reused }
      }
    }

    try {
      const compiled = await this.latexCompiler.compileTikzToSvg(
        {
          tikzCode,
          ...(libraries === undefined ? {} : { libraries }),
          usePgfplots,
          ...(borderPt === undefined ? {} : { borderPt }),
        },
        signal,
      )
      const enriched: Record<string, JsonValue> = {
        ...validated,
        compiledSvgDataUrl: compiled.dataUrl,
        renderStatus: 'compiled',
        usedCtex: compiled.usedCtex,
      }
      delete enriched['renderNotice']
      if (compiled.width !== undefined) enriched['svgWidth'] = compiled.width
      else delete enriched['svgWidth']
      if (compiled.height !== undefined) enriched['svgHeight'] = compiled.height
      else delete enriched['svgHeight']
      return { spec: enriched }
    } catch (error) {
      if (error instanceof CourseError && error.code === 'COURSE_LATEX_COMPILE_ERROR') {
        throw error
      }
      if (error instanceof CourseError && error.code === 'COURSE_LATEX_UNAVAILABLE') {
        const degraded: Record<string, JsonValue> = {
          ...validated,
          renderStatus: 'source-only',
          renderNotice: error.message.slice(0, 1000),
        }
        delete degraded['compiledSvgDataUrl']
        delete degraded['svgWidth']
        delete degraded['svgHeight']
        delete degraded['usedCtex']
        return {
          spec: degraded,
          advisory: `${error.message} Stored in source-only mode; install lualatex, txfonts, tikz, and pdftocairo/dvisvgm (plus ctex for CJK and pgfplots for plots) to render vector SVGs.`,
        }
      }
      throw error
    }
  }

  /**
   * Generate a take-away export artifact (`markdown`, `anki_csv`, `offline_html`, `latex_tex`, or `latex_pdf`)
   * from the Session's active course state or a persisted historical `courseId` snapshot.
   * @param session - target Session.
   * @param format - desired export format.
   * @param language - optional BCP-47 language tag for localized headings and chrome.
   * @param courseId - optional historical courseId in a multi-course Session.
   * @param signal - optional cancellation signal forwarded to Host LuaLaTeX PDF compilation.
   * @returns downloadable filename, MIME type, content, and encoding.
   */
  async exportCourse(
    session: Session,
    format: CourseExportFormat,
    language?: string,
    courseId?: string,
    signal?: AbortSignal,
  ): Promise<CourseExportValue> {
    const liveState = this.getState(session)
    const useHistorical = courseId !== undefined
      && courseId.trim().length > 0
      && liveState.outline?.courseId !== courseId
    const targetState = useHistorical
      ? (this.brain.getCourseSnapshot(session.id, courseId) ?? liveState)
      : liveState
    const extraCards = useHistorical
      ? this.brain.getCardsForCourse(session.id, courseId)
      : this.brain.getCardsForSession(session.id)
    if (format !== 'latex_pdf') {
      return buildCourseExportArtifact(targetState, format, language, extraCards)
    }

    const status = await this.latexCompiler.probe(signal)
    const previewTex = exportCourseLatex(targetState, { language, extraCards, preambleMode: 'auto' })
    const hasCjk = language?.trim().toLowerCase().startsWith('zh') === true || containsCjkText(previewTex)
    if (hasCjk && !status.ctex) {
      throw new CourseError(
        'Compiling Chinese PDF handouts requires the LaTeX ctex package (texlive-lang-chinese) on this host. Export LaTeX source (.tex) instead or install texlive-lang-chinese.',
        'COURSE_LATEX_UNAVAILABLE',
      )
    }
    const texSource = status.ctex
      ? previewTex
      : exportCourseLatex(targetState, { language, extraCards, preambleMode: 'article' })
    const compiled = await this.latexCompiler.compileLatexDocumentToPdf(texSource, {
      ...(signal === undefined ? {} : { signal }),
      requireCtex: status.ctex && hasCjk,
    })
    const filename = buildCourseExportArtifact(targetState, 'latex_tex', language, extraCards)
      .filename
      .replace(/-handout\.tex$/, '-handout.pdf')
    return {
      filename,
      mimeType: 'application/pdf',
      content: compiled.pdfBase64,
      encoding: 'base64',
    }
  }

  /**
   * Resolve a historical or active after-class course snapshot for `(sessionId, courseId)`
   * so reopening an older course in a multi-course Session shows that exact course's
   * outline, beats, notes, mindmap, and flashcards instead of the Session's newest course.
   * @param sessionId - Session that hosted the course.
   * @param courseId - target course identifier.
   * @returns snapshot payload with `found: true` when recovered from live projection, persisted snapshot, session log, or library metadata.
   */
  async getCourseSnapshot(sessionId: SessionId, courseId: string): Promise<CourseHistoricalSnapshot> {
    const trimmedCourseId = courseId.trim()
    if (trimmedCourseId.length === 0) {
      throw new CourseError('courseId must be a non-empty string', 'COURSE_INVALID_INPUT')
    }
    const entry = this.brain.getLibraryEntry(sessionId, trimmedCourseId)
    const liveSession = this.ctx.get('sessions')?.get(sessionId)
    const liveState = liveSession === undefined ? undefined : this.getState(liveSession)
    if (liveState !== undefined && liveState.outline?.courseId === trimmedCourseId) {
      const flashcards: readonly CourseSnapshotFlashcard[] = extractCourseFlashcards(
        liveState,
        this.brain.getCardsForCourse(sessionId, trimmedCourseId),
      )
      return {
        found: true,
        sessionId,
        courseId: trimmedCourseId,
        isHistorical: false,
        state: liveState,
        flashcards,
        ...(entry === undefined ? {} : { entry }),
      }
    }

    const persisted = this.brain.getCourseSnapshot(sessionId, trimmedCourseId)
    if (persisted !== undefined) {
      const flashcards: readonly CourseSnapshotFlashcard[] = extractCourseFlashcards(
        persisted,
        this.brain.getCardsForCourse(sessionId, trimmedCourseId),
      )
      return {
        found: true,
        sessionId,
        courseId: trimmedCourseId,
        isHistorical: true,
        state: persisted,
        flashcards,
        ...(entry === undefined ? {} : { entry }),
      }
    }

    if (liveSession !== undefined && typeof liveSession.readEvents === 'function') {
      const events = await liveSession.readEvents()
      const folded = foldHistoricalCourseFromEvents(events, trimmedCourseId)
      if (folded !== null) {
        this.brain.saveCourseSnapshot(sessionId, folded)
        const flashcards: readonly CourseSnapshotFlashcard[] = extractCourseFlashcards(
          folded,
          this.brain.getCardsForCourse(sessionId, trimmedCourseId),
        )
        return {
          found: true,
          sessionId,
          courseId: trimmedCourseId,
          isHistorical: true,
          state: folded,
          flashcards,
          ...(entry === undefined ? {} : { entry }),
        }
      }
    }

    if (entry !== undefined) {
      const minimalState: CourseState = {
        ...createInitialCourseState(entry.summary ?? null),
        phase: entry.phase,
        ...(entry.pedagogyMode === undefined ? {} : { pedagogyMode: entry.pedagogyMode }),
        planningTopic: entry.topic,
        outline: {
          courseId: entry.courseId,
          title: entry.title,
          topic: entry.topic,
          beatsCount: Math.max(1, entry.totalBeats),
          verifiedArtifacts: [],
        },
      }
      const flashcards = this.brain.getCardsForCourse(sessionId, trimmedCourseId)
      return {
        found: true,
        sessionId,
        courseId: trimmedCourseId,
        isHistorical: true,
        state: minimalState,
        flashcards,
        entry,
      }
    }

    return {
      found: false,
      sessionId,
      courseId: trimmedCourseId,
      isHistorical: true,
      flashcards: [],
    }
  }

  /**
   * Prompt an idle tutor agent when a course entered `TEACHING` (or `PLANNING`) without
   * presenting beat 1, enabling stalled-course recovery from the Course Stage UI.
   * @param session - target course Session.
   * @returns whether a recovery follow-up was queued on the Agent.
   */
  nudgeStalledCourse(session: Session): Promise<CourseNudgeStalledValue> {
    return this.runSerialized(session, () => {
      const current = this.getState(session)
      const isStalledTeaching = current.phase === 'TEACHING' && current.beats.length === 0
      const isStalledPlanning = current.phase === 'PLANNING'
      if (!isStalledTeaching && !isStalledPlanning) {
        return { nudged: false, phase: current.phase, reason: 'not-stalled' as const }
      }
      const agent = this.ctx.get('agents')?.get(session.id)
      if (agent === undefined) {
        return { nudged: false, phase: current.phase, reason: 'agent-unavailable' as const }
      }
      if (agent.status === 'running') {
        return { nudged: false, phase: current.phase, reason: 'agent-running' as const }
      }
      const topicLabel = current.outline?.title ?? current.planningTopic ?? 'the active course'
      const text = isStalledTeaching
        ? `[Course] The stage for "${topicLabel}" is waiting for beat 1. Present the opening visual module via stage_present and deliver beat 1 via speak_beat now.`
        : `[Course] The lesson plan for "${topicLabel}" is still waiting. Finish preparing the outline and call course_commit_outline to begin teaching beat 1.`
      agent.followup(createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'course', reason: 'stalled-nudge' },
      }))
      return { nudged: true, phase: current.phase }
    })
  }

  /**
   * Transcribe recorded learner speech via Host `ctx.speechToText`, subject to
   * sliding-window rate limiting and WAV container validation.
   * @param request - base64-encoded WAV audio and optional language hint.
   * @param signal - cancellation signal.
   * @returns transcribed text and timing metadata.
   */
  transcribeVoice(
    request: CourseTranscribeVoiceRequest,
    signal: AbortSignal,
  ): Promise<CourseTranscribeVoiceValue> {
    return transcribeHostVoice(this.ownerCtx, request, signal, {
      maxWavBytes: this.config.sttMaxWavBytes,
      maxDurationSeconds: this.config.sttMaxDurationSeconds,
      rateLimiter: this.sttRateLimiter,
    })
  }

  /**
   * Delete one learner memory item (`analogy`, `errorNote`, `flashcard`, `masteryNode`, or `course`)
   * from Personal Learning Brain.
   * @param request - discriminated entry target.
   * @returns whether a matching entry was removed.
   */
  deleteBrainEntry(request: CourseDeleteBrainEntryRequest): Promise<CourseDeleteBrainEntryValue> {
    return this.brain.deleteEntry(request)
  }

  /**
   * Erase all Personal Learning Brain data and cancel any plugin-managed scheduled review
   * reminders in `ctx.schedule`.
   * @returns cleared confirmation and count of cancelled review schedules.
   */
  async clearBrain(): Promise<CourseClearBrainValue> {
    const { trackedScheduleIds } = await this.brain.clearAll()
    let cancelledSchedules = 0
    const schedule = this.ownerCtx.get('schedule')
    if (schedule !== undefined && typeof schedule.edit === 'function') {
      for (const id of trackedScheduleIds) {
        try {
          const outcome = await schedule.edit({
            id: brandString<ScheduleId>(id),
            action: 'delete',
          })
          if ('deleted' in outcome) {
            cancelledSchedules += 1
          }
        } catch (error: unknown) {
          this.ctx.logger.warn(`course: failed to cancel review schedule "${id}" during clearBrain: ${String(error)}`)
        }
      }
    }
    return { cleared: true, cancelledSchedules }
  }

  /**
   * Read the current cross-session Personal Learning Brain snapshot (profile, mastery graph,
   * course library, and FSRS review cards).
   * @returns JSON-safe {@link CourseBrainSnapshot}.
   */
  getBrainSnapshot(): CourseBrainSnapshot {
    return this.brain.getSnapshot()
  }

  /**
   * Update persistent learner profile and personal analogy preferences in `course-brain`.
   * @param request - partial learner profile updates.
   * @returns updated {@link LearnerProfile}.
   */
  updateLearnerProfile(request: CourseUpdateProfileRequest): Promise<LearnerProfile> {
    return this.brain.updateProfile(request)
  }

  /**
   * Upsert a concept node (and optional prerequisite edges) in the cross-session Knowledge Star Map.
   * @param request - concept label, score, domain, and optional prerequisite ids.
   * @returns committed {@link MasteryNode}.
   */
  upsertMasteryNode(request: CourseUpsertMasteryRequest): Promise<MasteryNode> {
    return this.brain.upsertMasteryNode(request)
  }

  /**
   * Record one FSRS v4.5 spaced-repetition review rating (`1=Again..4=Easy`) for a flashcard.
   * @param request - card id and learner rating.
   * @returns updated card, interval, retrievability, and remaining due count.
   */
  async reviewFlashcard(request: CourseReviewCardRequest): Promise<CourseReviewCardValue> {
    try {
      const outcome = await this.brain.reviewCard(request.cardId, request.rating)
      return {
        card: outcome.card,
        intervalDays: outcome.intervalDays,
        retrievability: outcome.retrievability,
        dueCount: this.brain.getDueCards().length,
      }
    } catch (error) {
      throw new CourseError(
        error instanceof Error ? error.message : String(error),
        'COURSE_INVALID_INPUT',
      )
    }
  }

  /**
   * Schedule or update a spaced-repetition micro-review reminder via Host `ctx.schedule`.
   * Uses a stable, data-free prompt directing the agent to fetch currently due FSRS cards
   * at runtime (never embedding card contents or error notes), and matches/edits an existing
   * daily reminder strictly by the `reviewScheduleId` persisted in `course_brain` global state.
   * @param request - schedule timing (explicit `scheduledAt`, `dailyTime`+`timeZone`, or next due card).
   * @param signal - optional cancellation signal.
   * @returns schedule receipt (`updated: true` when edited in place) or `schedule-unavailable`.
   */
  async scheduleReview(
    request: CourseScheduleReviewRequest,
    signal?: AbortSignal,
  ): Promise<CourseScheduleReviewValue> {
    const dueCards = this.brain.getDueCards()
    const title = request.title?.trim() || 'Course Spaced-Repetition Review'
    const schedule = this.ownerCtx.get('schedule')
    if (schedule === undefined) {
      return {
        scheduled: false,
        title,
        dueCardCount: dueCards.length,
        reason: 'schedule-unavailable',
      }
    }

    const prompt = REVIEW_SCHEDULE_PROMPT
    const rawDaily = request.dailyTime?.trim() ?? ''
    const normalizedDaily = /^\d{2}:\d{2}$/.test(rawDaily) ? `${rawDaily}:00` : rawDaily
    const resolvedTimeZone = request.timeZone?.trim() || 'UTC'
    const isDaily = normalizedDaily.length > 0
    const timing = isDaily
      ? {
        kind: 'daily' as const,
        daily: {
          time: normalizedDaily,
          time_zone: resolvedTimeZone,
        },
      }
      : {
        kind: 'at' as const,
        at: request.scheduledAt?.trim()
          || new Date(Math.max(Date.now() + 60_000, Date.parse(dueCards[0]?.dueAt ?? '') || (Date.now() + 86_400_000))).toISOString(),
      }

    if (isDaily) {
      const savedScheduleId = this.brain.getReviewScheduleId()
      if (savedScheduleId !== undefined) {
        let existing: ScheduleCatalogEntry | undefined
        if (typeof schedule.list === 'function') {
          const activeList = await schedule.list({ active: true })
          existing = activeList.items.find(entry => entry.id === savedScheduleId)
        } else if (typeof schedule.view === 'function') {
          const viewed = await schedule.view({ id: brandString<ScheduleId>(savedScheduleId) })
          if ('scheduledAt' in viewed && viewed.status === 'active') {
            existing = viewed
          }
        }

        if (existing !== undefined && existing.kind === 'daily') {
          if (existing.time.slice(0, 8) === normalizedDaily.slice(0, 8) && existing.timeZone === resolvedTimeZone) {
            return {
              scheduled: true,
              scheduleId: existing.id,
              scheduledAt: existing.scheduledAt,
              title: existing.title,
              dueCardCount: dueCards.length,
              alreadyExists: true,
              updated: false,
            }
          }
          if (typeof schedule.edit !== 'function') {
            throw new CourseError(
              'Host schedule service does not support editing existing daily review schedules',
              'COURSE_INVALID_INPUT',
            )
          }
          const updated = await schedule.edit(
            {
              id: existing.id,
              action: 'update',
              patch: {
                title,
                prompt,
                timing,
                ...(request.sourceSessionId === undefined
                  ? {}
                  : { target: { kind: 'session', sessionId: request.sourceSessionId } }),
              },
            },
            request.sourceSessionId,
            signal,
          )
          if (!('scheduledAt' in updated)) {
            throw new CourseError(
              `failed to update existing daily review schedule "${existing.id}"`,
              'COURSE_INVALID_INPUT',
            )
          }
          return {
            scheduled: true,
            scheduleId: updated.id,
            scheduledAt: updated.scheduledAt,
            title: updated.title,
            dueCardCount: dueCards.length,
            updated: true,
          }
        }
        // Previously saved schedule was removed or ended outside the plugin; clear stale pointer before creating.
        await this.brain.removeReviewScheduleId(savedScheduleId)
      }
    }

    const created = await schedule.create(
      {
        title,
        prompt,
        timing,
        ...(request.sourceSessionId === undefined
          ? {}
          : { target: { kind: 'session', sessionId: request.sourceSessionId } }),
      },
      request.sourceSessionId,
      signal,
    )
    await this.brain.recordReviewScheduleId(created.id, isDaily)
    return {
      scheduled: true,
      scheduleId: created.id,
      scheduledAt: created.scheduledAt,
      title: created.title,
      dueCardCount: dueCards.length,
      updated: false,
    }
  }

  /**
   * List active spaced-repetition review schedules managed by this plugin.
   * Only returns schedules whose IDs are persisted in `course-brain` (never user-owned tasks).
   * @returns schedule availability and active plugin-managed schedules.
   */
  async listReviewSchedules(): Promise<CourseListReviewSchedulesValue> {
    const schedule = this.ownerCtx.get('schedule')
    if (schedule === undefined || typeof schedule.list !== 'function') {
      return { available: false, schedules: [] }
    }
    const trackedIds = new Set(this.brain.getTrackedScheduleIds())
    if (trackedIds.size === 0) {
      return { available: true, schedules: [] }
    }
    const activeList = await schedule.list({ active: true })
    const matched = activeList.items
      .filter(entry => trackedIds.has(entry.id))
      .map(mapScheduleEntryToReviewItem)
    return {
      available: true,
      schedules: matched,
    }
  }

  /**
   * Cancel one plugin-managed spaced-repetition review schedule by its persisted ID.
   * Refuses IDs not tracked in `course-brain` so user-owned Host schedules cannot be deleted.
   * @param scheduleId - schedule identifier to delete.
   * @param signal - optional cancellation signal.
   * @returns cancellation receipt or reason (`schedule-unavailable` / `not-found`).
   */
  async cancelReviewSchedule(
    scheduleId: string,
    signal?: AbortSignal,
  ): Promise<CourseCancelReviewScheduleValue> {
    const trimmedId = scheduleId.trim()
    if (trimmedId.length === 0) {
      throw new CourseError('scheduleId must be a non-empty string', 'COURSE_INVALID_INPUT')
    }
    const schedule = this.ownerCtx.get('schedule')
    if (schedule === undefined || typeof schedule.edit !== 'function') {
      return { cancelled: false, scheduleId: trimmedId, reason: 'schedule-unavailable' }
    }
    if (!this.brain.hasTrackedScheduleId(trimmedId)) {
      return { cancelled: false, scheduleId: trimmedId, reason: 'not-found' }
    }
    const result = await schedule.edit(
      { id: brandString<ScheduleId>(trimmedId), action: 'delete' },
      undefined,
      signal,
    )
    await this.brain.removeReviewScheduleId(trimmedId)
    if ('deleted' in result) {
      return { cancelled: true, scheduleId: trimmedId }
    }
    return { cancelled: false, scheduleId: trimmedId, reason: 'not-found' }
  }

  /**
   * Query optional Host `ctx.liveshareShares` availability and active co-study classroom links
   * for one course Session. Returns `{ available: false, activeShares: [] }` when LiveShare is unmounted.
   * @param session - active course Session.
   * @returns co-study share status.
   */
  async getCoStudyStatus(session: Session): Promise<CourseCoStudyStatus> {
    const shares = this.ownerCtx.get('liveshareShares')
    if (shares === undefined) {
      return { available: false, activeShares: [] }
    }
    const list = await shares.list()
    const matching: CourseCoStudyShareInfo[] = list.shares
      .filter(share => share.sessionIds.includes(session.id) || share.sessionId === session.id)
      .map(share => ({
        shareId: share.shareId,
        link: share.link,
        sessionId: share.sessionId,
        allowsFork: share.allowsFork,
        sessionMode: share.sessionMode,
        online: share.online,
      }))
    return {
      available: true,
      activeShares: matching,
    }
  }

  /**
   * Publish a live Co-Study classroom link via optional `ctx.liveshareShares` with
   * `sessionMode: 'view'`, explicit opt-in `allowsFork` (default `false`), and bounded
   * TTL (default `120` minutes, never infinite by default).
   * @param session - active course Session.
   * @param request - optional display title, TTL minutes, and explicit `allowsFork` opt-in.
   * @returns created share link metadata.
   */
  async shareCoStudyClassroom(
    session: Session,
    request: Omit<CourseShareCoStudyRequest, 'sessionId'> = {},
  ): Promise<CourseCoStudyShareInfo> {
    const shares = this.ownerCtx.get('liveshareShares')
    if (shares === undefined) {
      throw new CourseError('LiveShare service is not mounted on this Host', 'COURSE_INVALID_INPUT')
    }
    const state = this.getState(session)
    const sessionTitle = request.title?.trim()
      || state.outline?.title
      || state.planningTopic
      || 'Interactive Course Classroom'
    const allowsFork = request.allowsFork === true
    const ttlMinutes = request.ttlMinutes ?? this.config.coStudyDefaultTtlMinutes
    if (!Number.isFinite(ttlMinutes) || ttlMinutes <= 0) {
      throw new CourseError('ttlMinutes must be a positive finite number', 'COURSE_INVALID_INPUT')
    }
    const created = await shares.create({
      sessionId: session.id,
      sessionTitle,
      allowsFork,
      sessionMode: 'view',
      ttlMinutes: Math.round(ttlMinutes),
    })
    return {
      shareId: created.shareId,
      link: created.link,
      sessionId: created.sessionId,
      allowsFork,
      sessionMode: created.sessionMode,
      online: true,
    }
  }

  /**
   * Complete the active course and transition `TEACHING -> COMPLETED`, preserving the full stage for review.
   * @param session - target Session.
   * @param summary - optional final course summary.
   * @param callId - optional tool call id for idempotent retries.
   * @returns committed transition result.
   */
  completeCourse(session: Session, summary?: string, callId?: string): CourseTransitionResult {
    const result = this.dispatch(session, {
      type: 'COMPLETE_COURSE',
      ...(summary === undefined ? {} : { summary }),
    }, callId)
    this.qaInterruptedSessions.delete(session)
    this.detachAndDisposeActiveQaHandle(session.id)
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
    this.detachAndDisposeActiveQaHandle(session.id)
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

  private scheduleHandleDispose(qaSessionId: SessionId, handle: { dispose(): Promise<void> }): Promise<void> {
    const task = Promise.resolve()
      .then(() => handle.dispose())
      .catch((error: unknown) => {
        this.ctx.logger.warn(`course: failed to dispose Q&A handle "${qaSessionId}": ${String(error)}`)
      })
      .finally(() => {
        this.pendingCleanups.delete(task)
      })
    this.pendingCleanups.add(task)
    return task
  }

  private detachMatchingQaHandles(
    predicate: (mainSessionId: SessionId, qaSessionId: SessionId) => boolean,
  ): Array<{ readonly qaSessionId: SessionId; readonly handle: { dispose(): Promise<void> } }> {
    const detached: Array<{ readonly qaSessionId: SessionId; readonly handle: { dispose(): Promise<void> } }> = []
    for (const [mainSessionId, entry] of this.activeQaHandles.entries()) {
      if (predicate(mainSessionId, entry.qaSessionId)) {
        this.activeQaHandles.delete(mainSessionId)
        detached.push(entry)
      }
    }
    return detached
  }

  private detachAndDisposeActiveQaHandle(sessionId: SessionId): void {
    const entry = this.activeQaHandles.get(sessionId)
    if (entry === undefined) return
    this.activeQaHandles.delete(sessionId)
    void this.scheduleHandleDispose(entry.qaSessionId, entry.handle)
  }

  private async disposeActiveQaHandle(sessionId: SessionId, qaSessionId?: SessionId): Promise<void> {
    const entry = this.activeQaHandles.get(sessionId)
    if (entry === undefined) return
    if (qaSessionId !== undefined && entry.qaSessionId !== qaSessionId) return
    this.activeQaHandles.delete(sessionId)
    try {
      await entry.handle.dispose()
    } catch (error) {
      this.ctx.logger.warn(`course: failed to dispose Q&A handle "${entry.qaSessionId}": ${String(error)}`)
    }
  }

  /** Serialize asynchronous Session mutations so concurrent UI clicks cannot race and unload drains them. */
  private async runSerialized<T>(session: Session, operation: () => Promise<T> | T): Promise<T> {
    this.assertActive('session-mutation')
    const key = session.id
    const previous = this.sessionLocks.get(key) ?? Promise.resolve()
    const gate = Promise.withResolvers<void>()
    const tail = previous.then(() => gate.promise)
    this.sessionLocks.set(key, tail)
    await previous
    try {
      this.assertActive('session-mutation')
      return await operation()
    } finally {
      gate.resolve()
      if (this.sessionLocks.get(key) === tail) {
        this.sessionLocks.delete(key)
      }
    }
  }
}

export default CourseService
