/**
 * Interactive course service (`ctx.course`): owns the per-Session explicit
 * teaching state machine (`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT | COMPLETED`),
 * durable `plugin:course/state` records, Session projection, and five teaching tools.
 * @module @deepseek-ai/dsh-course
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-experimental-liveshare'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ImageBlock, TextBlock } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-schedule'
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
} from './projection.ts'
import {
  canTransition,
  createInitialCourseState,
  DEFAULT_COURSE_CONFIG,
  transitionCourseState,
} from './state-machine.ts'
import { CourseError } from './errors.ts'
import { registerCourseCommand } from './command.ts'
import { executeCourseLabCode } from './lab-runner.ts'
import { registerCoursePrompts, registerCourseSkills } from './prompts.ts'
import { forkCourseQaSession, serializeHostQaContext } from './qa-fork.ts'
import { CourseRemoteController } from './remote.ts'
import { registerCourseTools } from './tools.ts'
import { createHostTextToSpeechBackend, transcribeHostVoice } from './tts-host.ts'
import { CourseBrainStore } from './brain-store.ts'
import { buildCourseExportArtifact } from './export.ts'
import type { TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from './tts-types.ts'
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
  CourseConfig,
  CourseCoStudyShareInfo,
  CourseCoStudyStatus,
  CourseEvent,
  CourseExportFormat,
  CourseExportValue,
  CourseOutlineChapter,
  CourseReviewCardRequest,
  CourseReviewCardValue,
  CourseRunLabValue,
  CourseScheduleReviewRequest,
  CourseScheduleReviewValue,
  CourseShareCoStudyRequest,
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
export {
  executeCourseLabCode,
  LAB_RUN_MAX_OUTPUT_BYTES,
  LAB_RUN_TIMEOUT_MS,
  resolveLabCommand,
} from './lab-runner.ts'
export { COURSE_COMMAND_DEFINITION_ID, registerCourseCommand } from './command.ts'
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
  COURSE_MEMORY_TOOL_NAMES,
  COURSE_TEACHING_TOOL_NAMES,
  COURSE_TOOL_NAMES,
  registerCourseTools,
} from './tools.ts'
export {
  buildCourseQaTutorPrompt,
  COURSE_BUNDLED_SKILL_NAMES,
  COURSE_PEDAGOGY_SKILL_NAMES,
  COURSE_PROMPT_SECTION_NAME,
  COURSE_QA_TUTOR_SECTION_NAME,
  COURSE_SKILL_NAME,
  loadAllCourseSkills,
  loadCourseSkillMarkdown,
  parseCourseSkillMarkdown,
  registerCoursePrompts,
  registerCourseQaTutorPrompt,
  registerCourseSkill,
  registerCourseSkills,
  renderCoursePhasePrompt,
  resolveCourseSkillPath,
  resolveCourseSkillsDir,
} from './prompts.ts'
export type {
  LoadedCourseSkill,
  ParsedCourseSkill,
  RegisterCourseSkillsOptions,
} from './prompts.ts'
export {
  SIM_HTML_REQUIRED_KEYWORDS,
  validateSimHtmlBundleProtocol,
} from './sim-protocol.ts'
export type { SimHtmlProtocolCheckResult } from './sim-protocol.ts'
export {
  COURSE_WAVE1_WIDGET_TYPES,
  isCourseWave1WidgetType,
  mergeWidgetSpecPatch,
  parseMindmapSpec,
  parsePracticeCardsSpec,
  parseRoleplaySpec,
  parseTimelineSpec,
  parseWhiteboardSpec,
  summarizeWidgetForQa,
  WIDGET_SNAPSHOT_MAX_BYTES,
} from './widget-protocol.ts'
export type {
  CategorizePracticeCard,
  ClozeBlankSpec,
  ClozeMatrixPracticeCard,
  CourseWidgetType,
  DragSortPracticeCard,
  FlashcardPracticeCard,
  MatchingPracticeCard,
  MatrixRowSpec,
  MindmapEdge,
  MindmapLayout,
  MindmapNode,
  MindmapWidgetSpec,
  PracticeCard,
  PracticeCardsWidgetSpec,
  RoleplayBackdropStyle,
  RoleplayObjective,
  RoleplayPhrase,
  RoleplayRole,
  RoleplayTurn,
  RoleplayWidgetSpec,
  TimelineCausalLink,
  TimelineEra,
  TimelineEvent,
  TimelineTrack,
  TimelineWidgetSpec,
  WhiteboardBackground,
  WhiteboardGridKind,
  WhiteboardStroke,
  WhiteboardStrokeKind,
  WhiteboardWidgetSpec,
  WidgetActionEvent,
  WidgetActionType,
  WidgetSnapshotImage,
  WidgetSnapshotMediaType,
  WidgetSnapshotRegion,
} from './widget-protocol.ts'
export {
  applyAndValidateWidgetPatch,
  mindmapSpecSchema,
  practiceCardsSpecSchema,
  roleplaySpecSchema,
  timelineSpecSchema,
  validateWidgetSpec,
  whiteboardSpecSchema,
  WIDGET_SPEC_ADVISORY_MAX_BYTES,
} from './widget-schemas.ts'
export {
  decodeWidgetSnapshotImage,
  persistWidgetSnapshotAttachment,
} from './widget-vision.ts'
export type { DecodedWidgetSnapshot } from './widget-vision.ts'
export {
  applyCodeHunks,
  collectConsecutiveVisualAdvisories,
  collectSimBundleAdvisories,
  collectSpokenScriptAdvisories,
  CONSECUTIVE_VISUAL_ADVISORY_THRESHOLD,
  isValidHexColor,
  parseXyPadValue,
  requireNonEmptyString,
  SIM_BUNDLE_ADVISORY_MAX_BYTES,
  splitCodeLines,
  SPOKEN_SCRIPT_ADVISORY_MAX_CHARS,
  utf8ByteLength,
  validateAnnotatedBlocks,
  validateOutlineChapters,
  validateReferenceImages,
  validateSafeMediaUrl,
  validateSafeSourceUri,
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
export {
  buildCourseExportArtifact,
  buildCourseFlashcardsWidgetSpec,
  exportCourseAnkiCsv,
  exportCourseMarkdown,
  exportCourseOfflineHtml,
  extractCourseFlashcards,
  synthesizeCourseMindmapSpec,
} from './export.ts'
export type { CourseStudyCard } from './export.ts'
export {
  computeFsrsIntervalDays,
  computeFsrsRetrievability,
  createFsrsCard,
  isFsrsCardDue,
  masteryTierOfScore,
  scheduleFsrsReview,
} from './fsrs.ts'
export type {
  CreateFsrsCardInput,
  FsrsCard,
  FsrsCardState,
  FsrsRating,
  FsrsReviewOutcome,
} from './fsrs.ts'
export {
  COURSE_BRAIN_DOMAIN_SPEC,
  CourseBrainStore,
  createDefaultLearnerProfile,
} from './brain-store.ts'
export { CourseRemoteController, pcmFrames } from './remote.ts'
export {
  createHostTextToSpeechBackend,
  followHostSttStatus,
  followHostTtsStatus,
  PCM_FRAME_MS,
  PCM_SAMPLE_BYTES,
  pcmFrameByteLength,
  pcmS16LeDurationMs,
  resolveVoiceForBeatSpeaker,
  STT_MAX_WAV_BYTES,
  streamHostBeatPcmFrames,
  streamHostSamplePcmFrames,
  sttStatusOfSnapshot,
  transcribeHostVoice,
  ttsStatusOfSnapshot,
  VOICE_SAMPLE_DEFAULT_TEXT,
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
    customSkillsDir: z.string()
      .description('Optional filesystem directory containing user-authored Markdown pedagogy skills.'),
  })

  private projectionHandle: ProjectionHandle<CourseState | null> | undefined
  private readonly ownerCtx: Context
  private readonly sessionLocks = new WeakMap<Session, Promise<void>>()
  private readonly qaInterruptedSessions = new WeakSet<Session>()
  private readonly config: CourseConfig
  /** Host TTS backend backed by optional `ctx.textToSpeech`. */
  readonly ttsBackend: TtsBackend
  /** Cross-session Personal Learning Brain store backed by optional `ctx.storageDomain`. */
  readonly brain: CourseBrainStore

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
      ...(config.customSkillsDir === undefined || config.customSkillsDir.trim().length === 0
        ? {}
        : { customSkillsDir: config.customSkillsDir.trim() }),
    }
    this.ttsBackend = createHostTextToSpeechBackend(ctx, this.config.maxSpokenScriptChars)
    this.brain = new CourseBrainStore()
  }

  protected async [Service.init](): Promise<void> {
    this.projectionHandle = await this.ctx.sessionProjections.register(createCourseProjection())
    this.ctx.fiber.assertActive()
    await this.brain.open(this.ownerCtx)
    this.ctx.fiber.assertActive()
    this.ctx.effect(() => async () => {
      await this.brain.close()
    }, 'course: brain store')
    registerCourseTools(this.ctx, this)
    this.ctx.inject(['systemPrompt'], (scope) => {
      registerCoursePrompts(scope, this)
    })
    this.ctx.inject(['skills'], (scope) => {
      registerCourseSkills(scope, { customSkillsDir: this.config.customSkillsDir })
    })
    this.ctx.inject(['commands'], (scope) => {
      registerCourseCommand(scope, this)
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
    this.brain.syncCourseState(session.id, result.state, event.type)
    return result
  }

  /**
   * Enter `PLANNING` from `IDLE` or `COMPLETED` for a new course topic.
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
      ...(input.chapters === undefined ? {} : { chapters: input.chapters }),
      ...(input.pedagogyMode === undefined ? {} : { pedagogyMode: input.pedagogyMode }),
    })
  }

  /**
   * Fast-launch directly into `TEACHING` from `IDLE` or `COMPLETED` without blocking on `PLANNING`.
   * @param session - target Session.
   * @param input - topic and optional title, goal, target level, or beat estimate.
   * @returns committed transition result.
   */
  startInstantTeaching(session: Session, input: StartInstantTeachingInput): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'START_INSTANT_TEACHING',
      topic: input.topic,
      ...(input.courseId === undefined ? {} : { courseId: input.courseId }),
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.outlineGoal === undefined ? {} : { outlineGoal: input.outlineGoal }),
      ...(input.targetLevel === undefined ? {} : { targetLevel: input.targetLevel }),
      ...(input.plannedBeatsCount === undefined ? {} : { plannedBeatsCount: input.plannedBeatsCount }),
      ...(input.pedagogyMode === undefined ? {} : { pedagogyMode: input.pedagogyMode }),
    })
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
          const kept = (result.state.planningChapters ?? []).filter(ch => ch.included)
          const skipped = (result.state.planningChapters ?? []).filter(ch => !ch.included)
          const keptSummary = kept.map(ch => `- ${ch.title}`).join('\n')
          const skippedSummary = skipped.length > 0
            ? `\nSkipped chapters: ${skipped.map(ch => ch.title).join(', ')}`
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
   * @returns committed transition result.
   */
  commitOutline(session: Session, input: CommitOutlineInput): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'COMMIT_OUTLINE',
      courseId: input.courseId,
      title: input.title,
      beatsCount: input.beatsCount,
      ...(input.verifiedArtifacts === undefined ? {} : { verifiedArtifacts: input.verifiedArtifacts }),
      ...(input.chapters === undefined ? {} : { chapters: input.chapters }),
      ...(input.pedagogyMode === undefined ? {} : { pedagogyMode: input.pedagogyMode }),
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
   * Present or replace a polymorphic universal stage module (`canvas`, `lab`, `studio`, `source`, or `widget`) during `TEACHING`.
   * @param session - target Session.
   * @param payload - module payload and layout intent.
   * @returns committed transition result.
   */
  presentStage(session: Session, payload: StagePresentPayload): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload,
    })
  }

  /**
   * Apply a surgical incremental update to an already-mounted stage module during `TEACHING`.
   * @param session - target Session.
   * @param payload - incremental patch fields matching the target module kind.
   * @returns committed transition result.
   */
  patchStage(session: Session, payload: StagePatchPayload): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload,
    })
  }

  /**
   * Arrange active modules across `focus`, `split-horizontal`, `split-vertical`, or `gallery` during `TEACHING`.
   * @param session - target Session.
   * @param payload - layout mode and optional ordered visible module ids.
   * @returns committed transition result.
   */
  setStageLayout(session: Session, payload: StageLayoutPayload): CourseTransitionResult {
    return this.dispatch(session, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload,
    })
  }

  /**
   * Execute a learner's edited hands-on lab buffer through Host `ctx.shell` when available.
   * @param session - active course Session.
   * @param input - file path, language, code buffer, optional module id, and abort signal.
   * @returns captured stdout/stderr/exit code and runner classification.
   */
  runLabCode(session: Session, input: RunLabCodeInput): Promise<CourseRunLabValue> {
    return executeCourseLabCode(this.ownerCtx, {
      session,
      language: input.language,
      content: input.content,
      maxCodeBytes: this.config.maxCodeBytes,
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
        const persisted = await persistWidgetSnapshotAttachment(this.ownerCtx, input.snapshotImage)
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
      ...(input.speaker === undefined ? {} : { speaker: input.speaker }),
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
      ...(input.hints === undefined ? {} : { hints: input.hints }),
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
   * Generate a take-away export artifact (`markdown`, `anki_csv`, or `offline_html`) from the Session's course state.
   * @param session - target Session.
   * @param format - desired export format.
   * @returns downloadable filename, MIME type, and file content.
   */
  exportCourse(session: Session, format: CourseExportFormat): CourseExportValue {
    const state = this.getState(session)
    return buildCourseExportArtifact(state, format)
  }

  /**
   * Transcribe recorded learner speech via Host `ctx.speechToText`.
   * @param request - base64-encoded WAV audio and optional language hint.
   * @param signal - cancellation signal.
   * @returns transcribed text and timing metadata.
   */
  transcribeVoice(
    request: CourseTranscribeVoiceRequest,
    signal: AbortSignal,
  ): Promise<CourseTranscribeVoiceValue> {
    return transcribeHostVoice(this.ownerCtx, request, signal)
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
   * Schedule a spaced-repetition micro-review reminder via Host `ctx.schedule`, embedding
   * top due FSRS cards and prior misconception notes from `course-brain` so the fired
   * reminder launches a focused 3-minute review session with original context.
   * @param request - schedule timing (explicit `scheduledAt`, `dailyTime`+`timeZone`, or next due card).
   * @param signal - optional cancellation signal.
   * @returns schedule receipt or graceful `schedule-unavailable` status when `ctx.schedule` is unmounted.
   */
  async scheduleReview(
    request: CourseScheduleReviewRequest,
    signal?: AbortSignal,
  ): Promise<CourseScheduleReviewValue> {
    const dueCards = this.brain.getDueCards()
    const errorNotes = this.brain.getErrorNotes(request.sourceSessionId)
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

    const cardPreview = dueCards
      .slice(0, 5)
      .map((card, i) => `${i + 1}. ${card.front} -> ${card.back}`)
      .join('\n')
    const errorPreview = errorNotes.length > 0
      ? `\nPrior stuck points to revisit:\n${errorNotes.map(n => `- ${n}`).join('\n')}`
      : ''
    const prompt = [
      `[Course Micro-Review · FSRS Spaced Repetition] Run a focused 3-minute interactive review (${dueCards.length} cards due).`,
      'Start immediately in drill or socratic mode with practice_cards and progressive hints.',
      ...(cardPreview.length > 0 ? ['', 'Due review cards:', cardPreview] : []),
      ...(errorPreview.length > 0 ? [errorPreview] : []),
    ].join('\n')

    const rawDaily = request.dailyTime?.trim() ?? ''
    const normalizedDaily = /^\d{2}:\d{2}$/.test(rawDaily) ? `${rawDaily}:00` : rawDaily
    const timing = normalizedDaily.length > 0
      ? {
        kind: 'daily' as const,
        daily: {
          time: normalizedDaily,
          time_zone: request.timeZone?.trim() || 'UTC',
        },
      }
      : {
        kind: 'at' as const,
        at: request.scheduledAt?.trim()
          || new Date(Math.max(Date.now() + 60_000, Date.parse(dueCards[0]?.dueAt ?? '') || (Date.now() + 86_400_000))).toISOString(),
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
    return {
      scheduled: true,
      scheduleId: created.id,
      scheduledAt: created.scheduledAt,
      title: created.title,
      dueCardCount: dueCards.length,
    }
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
   * `sessionMode: 'view'` and `allowsFork: true` so co-learners follow the teacher's live
   * stage in sync while every participant's Raise-Hand Q&A fork stays strictly isolated.
   * @param session - active course Session.
   * @param request - optional display title and TTL minutes.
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
    const created = await shares.create({
      sessionId: session.id,
      sessionTitle,
      allowsFork: true,
      sessionMode: 'view',
      ...(request.ttlMinutes === undefined ? {} : { ttlMinutes: request.ttlMinutes }),
    })
    return {
      shareId: created.shareId,
      link: created.link,
      sessionId: created.sessionId,
      allowsFork: true,
      sessionMode: created.sessionMode,
      online: true,
    }
  }

  /**
   * Complete the active course and transition `TEACHING -> COMPLETED`, preserving the full stage for review.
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
