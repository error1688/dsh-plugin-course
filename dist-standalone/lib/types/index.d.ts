/**
 * Interactive course service (`ctx.course`): owns the per-Session explicit
 * teaching state machine (`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT | COMPLETED`),
 * durable `plugin:course/state` records, Session projection, and five teaching tools.
 * @module @deepseek-ai/dsh-course
 */
import { Context, Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
import type { Session, SessionId } from '@deepseek-ai/dsh-session';
import { CourseBrainStore } from './brain-store.ts';
import type { TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from './tts-types.ts';
import type { WidgetActionType, WidgetSnapshotImage } from './widget-protocol.ts';
import type { BeatSpeaker, BeatSyncTarget, CheckpointAnchor, CheckpointKind, CheckpointOption, CodeApplyPatchPayload, CodeRunOutput, CourseBrainSnapshot, CourseConfig, CourseCoStudyShareInfo, CourseCoStudyStatus, CourseEvent, CourseExportFormat, CourseExportValue, CourseOutlineChapter, CourseReviewCardRequest, CourseReviewCardValue, CourseRunLabValue, CourseScheduleReviewRequest, CourseScheduleReviewValue, CourseShareCoStudyRequest, CourseState, CourseSteeringSignal, CourseSubmitWidgetActionValue, CourseTranscribeVoiceRequest, CourseTranscribeVoiceValue, CourseTransitionResult, CourseUpdateProfileRequest, CourseUpsertMasteryRequest, LearnerProfile, MasteryNode, MathAppendStepPayload, PedagogyMode, QaAnchor, QaAnswerStatus, SimParamValue, StageLayoutPayload, StageMountSimPayload, StagePatchPayload, StagePresentPayload, VerifiedArtifact } from './types.ts';
export type * from './types.ts';
export { CourseError } from './errors.ts';
export type { CourseErrorCode } from './errors.ts';
export { executeCourseLabCode, LAB_RUN_MAX_OUTPUT_BYTES, LAB_RUN_TIMEOUT_MS, resolveLabCommand, } from './lab-runner.ts';
export { COURSE_COMMAND_DEFINITION_ID, registerCourseCommand } from './command.ts';
export { COURSE_TRANSITIONS, canTransition, createInitialCourseState, DEFAULT_COURSE_CONFIG, transitionCourseState, } from './state-machine.ts';
export { COURSE_STATE_RECORD, courseRecordSchema, courseStateSchema, createCourseProjection, } from './projection.ts';
export { COURSE_LIFECYCLE_TOOL_NAMES, COURSE_MEMORY_TOOL_NAMES, COURSE_TEACHING_TOOL_NAMES, COURSE_TOOL_NAMES, registerCourseTools, } from './tools.ts';
export { buildCourseQaTutorPrompt, COURSE_BUNDLED_SKILL_NAMES, COURSE_PEDAGOGY_SKILL_NAMES, COURSE_PROMPT_SECTION_NAME, COURSE_QA_TUTOR_SECTION_NAME, COURSE_SKILL_NAME, loadAllCourseSkills, loadCourseSkillMarkdown, parseCourseSkillMarkdown, registerCoursePrompts, registerCourseQaTutorPrompt, registerCourseSkill, registerCourseSkills, renderCoursePhasePrompt, resolveCourseSkillPath, resolveCourseSkillsDir, } from './prompts.ts';
export type { LoadedCourseSkill, ParsedCourseSkill, RegisterCourseSkillsOptions, } from './prompts.ts';
export { SIM_HTML_REQUIRED_KEYWORDS, validateSimHtmlBundleProtocol, } from './sim-protocol.ts';
export type { SimHtmlProtocolCheckResult } from './sim-protocol.ts';
export { COURSE_WAVE1_WIDGET_TYPES, isCourseWave1WidgetType, mergeWidgetSpecPatch, parseMindmapSpec, parsePracticeCardsSpec, parseRoleplaySpec, parseTimelineSpec, parseWhiteboardSpec, summarizeWidgetForQa, WIDGET_SNAPSHOT_MAX_BYTES, } from './widget-protocol.ts';
export type { CategorizePracticeCard, ClozeBlankSpec, ClozeMatrixPracticeCard, CourseWidgetType, DragSortPracticeCard, FlashcardPracticeCard, MatchingPracticeCard, MatrixRowSpec, MindmapEdge, MindmapLayout, MindmapNode, MindmapWidgetSpec, PracticeCard, PracticeCardsWidgetSpec, RoleplayBackdropStyle, RoleplayObjective, RoleplayPhrase, RoleplayRole, RoleplayTurn, RoleplayWidgetSpec, TimelineCausalLink, TimelineEra, TimelineEvent, TimelineTrack, TimelineWidgetSpec, WhiteboardBackground, WhiteboardGridKind, WhiteboardStroke, WhiteboardStrokeKind, WhiteboardWidgetSpec, WidgetActionEvent, WidgetActionType, WidgetSnapshotImage, WidgetSnapshotMediaType, WidgetSnapshotRegion, } from './widget-protocol.ts';
export { applyAndValidateWidgetPatch, mindmapSpecSchema, practiceCardsSpecSchema, roleplaySpecSchema, timelineSpecSchema, validateWidgetSpec, whiteboardSpecSchema, WIDGET_SPEC_ADVISORY_MAX_BYTES, } from './widget-schemas.ts';
export { decodeWidgetSnapshotImage, persistWidgetSnapshotAttachment, } from './widget-vision.ts';
export type { DecodedWidgetSnapshot } from './widget-vision.ts';
export { applyCodeHunks, collectConsecutiveVisualAdvisories, collectSimBundleAdvisories, collectSpokenScriptAdvisories, CONSECUTIVE_VISUAL_ADVISORY_THRESHOLD, isValidHexColor, parseXyPadValue, requireNonEmptyString, SIM_BUNDLE_ADVISORY_MAX_BYTES, splitCodeLines, SPOKEN_SCRIPT_ADVISORY_MAX_CHARS, utf8ByteLength, validateAnnotatedBlocks, validateOutlineChapters, validateReferenceImages, validateSafeMediaUrl, validateSafeSourceUri, validateSimControls, validateSpokenScript, } from './validators.ts';
export type { CodePatchApplication, ValidatedSimControls } from './validators.ts';
export { checkPureSpokenScript, clampSpeechRate, estimateSpokenDurationMs, } from './tts-types.ts';
export type { SpokenScriptCheckResult, TtsBackend, TtsBackendKind, TtsPreparedAudio, TtsSynthesizeRequest, } from './tts-types.ts';
export { buildMockQaAnswerChunks, serializeQaAnchorContext, } from './qa-context.ts';
export type { QaContextStageSnapshot, SerializedQaContext, } from './qa-context.ts';
export { buildCourseQaForkSeed, forkCourseQaSession, selectCourseForkBoundary, serializeHostQaContext, } from './qa-fork.ts';
export type { ForkCourseQaOptions, ForkCourseQaResult, } from './qa-fork.ts';
export { buildCourseExportArtifact, buildCourseFlashcardsWidgetSpec, exportCourseAnkiCsv, exportCourseMarkdown, exportCourseOfflineHtml, extractCourseFlashcards, synthesizeCourseMindmapSpec, } from './export.ts';
export type { CourseStudyCard } from './export.ts';
export { computeFsrsIntervalDays, computeFsrsRetrievability, createFsrsCard, isFsrsCardDue, masteryTierOfScore, scheduleFsrsReview, } from './fsrs.ts';
export type { CreateFsrsCardInput, FsrsCard, FsrsCardState, FsrsRating, FsrsReviewOutcome, } from './fsrs.ts';
export { COURSE_BRAIN_DOMAIN_SPEC, CourseBrainStore, createDefaultLearnerProfile, } from './brain-store.ts';
export { CourseRemoteController, pcmFrames } from './remote.ts';
export { createHostTextToSpeechBackend, followHostSttStatus, followHostTtsStatus, PCM_FRAME_MS, PCM_SAMPLE_BYTES, pcmFrameByteLength, pcmS16LeDurationMs, resolveVoiceForBeatSpeaker, STT_MAX_WAV_BYTES, streamHostBeatPcmFrames, streamHostSamplePcmFrames, sttStatusOfSnapshot, transcribeHostVoice, ttsStatusOfSnapshot, VOICE_SAMPLE_DEFAULT_TEXT, } from './tts-host.ts';
export type { StreamHostBeatPcmOptions } from './tts-host.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Course state machine and teaching tool coordinator. */
        course: CourseService;
    }
}
/** Input for {@link CourseService.startPlanning}. */
export interface StartPlanningInput {
    readonly topic: string;
    readonly outlineGoal?: string;
    readonly targetLevel?: string;
    readonly plannedBeatsCount?: number;
    readonly chapters?: readonly CourseOutlineChapter[];
    readonly pedagogyMode?: PedagogyMode;
}
/** Input for {@link CourseService.startInstantTeaching}. */
export interface StartInstantTeachingInput {
    readonly topic: string;
    readonly courseId?: string;
    readonly title?: string;
    readonly outlineGoal?: string;
    readonly targetLevel?: string;
    readonly plannedBeatsCount?: number;
    readonly pedagogyMode?: PedagogyMode;
}
/** Input for {@link CourseService.commitOutline}. */
export interface CommitOutlineInput {
    readonly courseId: string;
    readonly title: string;
    readonly beatsCount: number;
    readonly verifiedArtifacts?: readonly VerifiedArtifact[];
    readonly chapters?: readonly CourseOutlineChapter[];
    readonly pedagogyMode?: PedagogyMode;
}
/** Input for {@link CourseService.runLabCode}. */
export interface RunLabCodeInput {
    readonly filePath: string;
    readonly language: string;
    readonly content: string;
    readonly moduleId?: string;
    readonly signal?: AbortSignal;
}
/** Input for {@link CourseService.submitLabWork}. */
export interface SubmitLabWorkInput {
    readonly filePath: string;
    readonly language: string;
    readonly content: string;
    readonly moduleId?: string;
    readonly runOutput?: CodeRunOutput;
    readonly note?: string;
}
/** Input for {@link CourseService.submitWidgetAction}. */
export interface SubmitWidgetActionInput {
    readonly moduleId: string;
    readonly widgetType: string;
    readonly actionType: WidgetActionType;
    readonly summary: string;
    readonly payload?: Readonly<Record<string, JsonValue>>;
    readonly snapshotImage?: WidgetSnapshotImage;
}
/** Input for {@link CourseService.speakBeat}. */
export interface SpeakBeatInput {
    readonly beatId: string;
    readonly spokenScript: string;
    readonly syncTarget?: BeatSyncTarget;
    readonly speechRate?: number;
    readonly pauseAfterMs?: number;
    readonly prefetchHint?: string;
    readonly speaker?: BeatSpeaker;
}
/** Input for {@link CourseService.enterCheckpoint}. */
export interface EnterCheckpointInput {
    readonly checkpointId: string;
    readonly beatId: string;
    readonly kind: CheckpointKind;
    readonly question: string;
    readonly spokenPrompt?: string;
    readonly options?: readonly CheckpointOption[];
    readonly anchor?: CheckpointAnchor;
    readonly allowSkip?: boolean;
    readonly hints?: readonly string[];
}
/** Input for {@link CourseService.submitCheckpoint}. */
export interface SubmitCheckpointInput {
    readonly checkpointId: string;
    readonly answer: string;
    readonly elapsedMs: number;
}
/** Input for {@link CourseService.skipCheckpoint}. */
export interface SkipCheckpointInput {
    readonly checkpointId: string;
    readonly reason?: string;
}
/** Input for {@link CourseService.raiseHand}. */
export interface RaiseHandInput {
    /**
     * Optional explicit Q&A child SessionId. When omitted (or when `forkSession: true`),
     * `raiseHand` forks a real side child Session via `ReadonlySessionData.fork` +
     * `ctx.agents.createFromData` and injects the circled stage context as its first question.
     */
    readonly qaSessionId?: SessionId;
    readonly anchor: QaAnchor;
    readonly question?: string;
    readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>;
    readonly audioOffsetMs: number;
    /** Force a real Session Fork even when an explicit `qaSessionId` is supplied. */
    readonly forkSession?: boolean;
    readonly signal?: AbortSignal;
}
/** Input for {@link CourseService.updateQaAnswerStatus}. */
export interface UpdateQaAnswerStatusInput {
    readonly qaSessionId: SessionId;
    readonly answerStatus: QaAnswerStatus;
    readonly answerText?: string;
}
/** Input for {@link CourseService.resumeFromQa}. */
export interface ResumeFromQaInput {
    readonly qaSessionId: SessionId;
    readonly summaryNote?: string;
}
/**
 * Cordis service (`ctx.course`) coordinating per-Session course state machines,
 * durable `plugin:course/state` records, Session projections, and the five teaching tools.
 */
export declare class CourseService extends Service {
    static inject: string[];
    static Config: z<Schemastery.ObjectS<NoInfer<{
        maxLatexBytes: z<number, number, "defined">;
        maxCodeBytes: z<number, number, "defined">;
        maxSimBundleBytes: z<number, number, "defined">;
        maxSpokenScriptChars: z<number, number, "defined">;
        customSkillsDir: z<string, string, "plain">;
    }>>, Schemastery.ObjectT<NoInfer<{
        maxLatexBytes: z<number, number, "defined">;
        maxCodeBytes: z<number, number, "defined">;
        maxSimBundleBytes: z<number, number, "defined">;
        maxSpokenScriptChars: z<number, number, "defined">;
        customSkillsDir: z<string, string, "plain">;
    }>>, "plain">;
    private projectionHandle;
    private readonly ownerCtx;
    private readonly sessionLocks;
    private readonly qaInterruptedSessions;
    private readonly config;
    /** Host TTS backend backed by optional `ctx.textToSpeech`. */
    readonly ttsBackend: TtsBackend;
    /** Cross-session Personal Learning Brain store backed by optional `ctx.storageDomain`. */
    readonly brain: CourseBrainStore;
    /**
     * @param ctx - owning Cordis context.
     * @param config - validated plugin limits; defaults to {@link DEFAULT_COURSE_CONFIG}.
     */
    constructor(ctx: Context, config?: Partial<CourseConfig>);
    protected [Service.init](): Promise<void>;
    /**
     * Read the current projected course state of one Session.
     * Returns a fresh `IDLE` state before the Session has any course records.
     * @param session - live Session whose log is projected.
     * @returns immutable current {@link CourseState}.
     */
    getState(session: Session): CourseState;
    /**
     * Execute one explicit state-machine transition and commit the resulting state
     * to the Session log as a `plugin:course/state` record.
     * @param session - target Session.
     * @param event - state-machine event to apply.
     * @returns transition result with previous/next phases and committed state.
     */
    dispatch(session: Session, event: CourseEvent): CourseTransitionResult;
    /**
     * Enter `PLANNING` from `IDLE` or `COMPLETED` for a new course topic.
     * @param session - target Session.
     * @param input - topic and optional planning goal/target level.
     * @returns committed transition result.
     */
    startPlanning(session: Session, input: StartPlanningInput): CourseTransitionResult;
    /**
     * Fast-launch directly into `TEACHING` from `IDLE` or `COMPLETED` without blocking on `PLANNING`.
     * @param session - target Session.
     * @param input - topic and optional title, goal, target level, or beat estimate.
     * @returns committed transition result.
     */
    startInstantTeaching(session: Session, input: StartInstantTeachingInput): CourseTransitionResult;
    /**
     * Publish editable syllabus chapters during `PLANNING` for collaborative learner review.
     * @param session - target Session currently in `PLANNING`.
     * @param chapters - proposed course chapters.
     * @returns committed transition result.
     */
    proposeOutlineChapters(session: Session, chapters: readonly CourseOutlineChapter[]): CourseTransitionResult;
    /**
     * Persist learner-edited outline chapters during `PLANNING` and optionally confirm them to the live Agent.
     * @param session - target Session currently in `PLANNING`.
     * @param chapters - updated chapters with learner `included` toggles.
     * @param confirm - when true, notifies the live Agent with the learner's finalized chapter selection.
     * @returns committed transition result.
     */
    updateOutlineChapters(session: Session, chapters: readonly CourseOutlineChapter[], confirm?: boolean): Promise<CourseTransitionResult>;
    /**
     * Record an incrementally verified artifact during `PLANNING` so the Stage checklist updates live.
     * @param session - target Session currently in `PLANNING`.
     * @param artifact - verified artifact metadata (`kind`, `label`, optional `summary`).
     * @returns committed transition result.
     */
    reportPlanningProgress(session: Session, artifact: VerifiedArtifact): CourseTransitionResult;
    /**
     * Commit a verified outline and transition `PLANNING -> TEACHING`.
     * @param session - target Session.
     * @param input - verified course outline metadata.
     * @returns committed transition result.
     */
    commitOutline(session: Session, input: CommitOutlineInput): CourseTransitionResult;
    /**
     * Append a KaTeX derivation step during `TEACHING`.
     * @param session - target Session.
     * @param payload - step parameters.
     * @returns committed transition result.
     */
    applyMathStep(session: Session, payload: MathAppendStepPayload): CourseTransitionResult;
    /**
     * Apply a full replace or incremental hunk patch to the Code Stage during `TEACHING`.
     * @param session - target Session.
     * @param payload - code patch parameters.
     * @returns committed transition result including affected line numbers.
     */
    applyCodePatch(session: Session, payload: CodeApplyPatchPayload): CourseTransitionResult;
    /**
     * Mount a sandboxed Canvas/SVG simulation on the Interactive Sim pane during `TEACHING`.
     * @param session - target Session.
     * @param payload - simulation bundle and control definitions.
     * @returns committed transition result including UTF-8 bundle size.
     */
    mountSim(session: Session, payload: StageMountSimPayload): CourseTransitionResult;
    /**
     * Present or replace a polymorphic universal stage module (`canvas`, `lab`, `studio`, `source`, or `widget`) during `TEACHING`.
     * @param session - target Session.
     * @param payload - module payload and layout intent.
     * @returns committed transition result.
     */
    presentStage(session: Session, payload: StagePresentPayload): CourseTransitionResult;
    /**
     * Apply a surgical incremental update to an already-mounted stage module during `TEACHING`.
     * @param session - target Session.
     * @param payload - incremental patch fields matching the target module kind.
     * @returns committed transition result.
     */
    patchStage(session: Session, payload: StagePatchPayload): CourseTransitionResult;
    /**
     * Arrange active modules across `focus`, `split-horizontal`, `split-vertical`, or `gallery` during `TEACHING`.
     * @param session - target Session.
     * @param payload - layout mode and optional ordered visible module ids.
     * @returns committed transition result.
     */
    setStageLayout(session: Session, payload: StageLayoutPayload): CourseTransitionResult;
    /**
     * Execute a learner's edited hands-on lab buffer through Host `ctx.shell` when available.
     * @param session - active course Session.
     * @param input - file path, language, code buffer, optional module id, and abort signal.
     * @returns captured stdout/stderr/exit code and runner classification.
     */
    runLabCode(session: Session, input: RunLabCodeInput): Promise<CourseRunLabValue>;
    /**
     * Submit a learner's hands-on lab code (and optional execution output) back to the live Agent tutor.
     * @param session - target Session.
     * @param input - edited file path, language, buffer text, optional run output, and learner note.
     * @returns committed transition summary (keeping the current course phase).
     */
    submitLabWork(session: Session, input: SubmitLabWorkInput): Promise<CourseTransitionResult>;
    /**
     * Handle a learner's interactive micro-widget submission (whiteboard cropped PNG snapshot,
     * mindmap node fill-in, timeline sort attempt, practice card mastery summary, or roleplay reply).
     * Persists optional visual snapshots via `ctx.attachments` as real `ImageBlock`s when available,
     * updates durable widget state for direct learner inputs, and wakes the live Agent tutor.
     * @param session - target Session.
     * @param input - widget action metadata, optional JSON payload, and optional encoded snapshot image.
     * @returns transition summary and whether a raster image was attached to the tutor message.
     */
    submitWidgetAction(session: Session, input: SubmitWidgetActionInput): Promise<CourseSubmitWidgetActionValue>;
    /**
     * Queue one pure spoken Chinese narration beat during `TEACHING`.
     * @param session - target Session.
     * @param input - beat text, sync target, and pacing fields.
     * @returns committed transition result.
     */
    speakBeat(session: Session, input: SpeakBeatInput): CourseTransitionResult;
    /**
     * Open an interactive checkpoint and transition `TEACHING -> CHECKPOINT`.
     * @param session - target Session.
     * @param input - checkpoint question and metadata.
     * @returns committed transition result.
     */
    enterCheckpoint(session: Session, input: EnterCheckpointInput): CourseTransitionResult;
    /**
     * Record a student's checkpoint answer, return to `TEACHING`, and wake the live Agent if present.
     * Serialized per Session to prevent duplicate submissions.
     * @param session - target Session.
     * @param input - checkpoint id, student answer, and elapsed time.
     * @returns committed transition result.
     */
    submitCheckpoint(session: Session, input: SubmitCheckpointInput): Promise<CourseTransitionResult>;
    /**
     * Skip an active checkpoint (when `allowSkip` is true), return to `TEACHING`, and wake the live Agent if present.
     * @param session - target Session.
     * @param input - checkpoint id and optional skip reason.
     * @returns committed transition result.
     */
    skipCheckpoint(session: Session, input: SkipCheckpointInput): Promise<CourseTransitionResult>;
    /**
     * Pause teaching (`TEACHING | CHECKPOINT -> PAUSED_QA`), freeze a running main Agent while preserving
     * its inbox, optionally fork a side Q&A child Session via `ReadonlySessionData.fork` +
     * `ctx.agents.createFromData` seeded with the circled stage context, and persist the immutable resume cursor.
     * @param session - main course Session.
     * @param input - stage anchor, playback offset, optional question, and optional explicit child id.
     * @returns committed transition result (with `state.activeQa.qaSessionId` naming the forked child).
     */
    raiseHand(session: Session, input: RaiseHandInput): Promise<CourseTransitionResult>;
    /**
     * Update the projected answer-stream status (`idle | streaming | completed | error`) of an active
     * Q&A side session without writing Q&A dialogue into the main course timeline.
     * @param session - main course Session currently in `PAUSED_QA`.
     * @param input - active Q&A session id, new stream status, and optional answer preview text.
     * @returns committed transition result.
     */
    updateQaAnswerStatus(session: Session, input: UpdateQaAnswerStatusInput): Promise<CourseTransitionResult>;
    /**
     * Return from `PAUSED_QA` to the captured `returnState` (`TEACHING` or `CHECKPOINT`).
     * Optionally injects a brief Q&A summary into the main Agent without abruptly interrupting playback.
     * @param session - main course Session.
     * @param input - active Q&A session id and optional summary note.
     * @returns committed transition result.
     */
    resumeFromQa(session: Session, input: ResumeFromQaInput): Promise<CourseTransitionResult>;
    /**
     * Switch the active teaching pedagogy mode (`lecture | socratic | workshop | feynman | roleplay | podcast | deep_read | drill`)
     * and notify the live Agent so subsequent beats immediately adapt.
     * @param session - target Session.
     * @param mode - desired pedagogy mode.
     * @returns committed transition result.
     */
    setPedagogyMode(session: Session, mode: PedagogyMode): Promise<CourseTransitionResult>;
    /**
     * Apply a lightweight mid-lesson ambient learner steering cue (`slower | faster | analogy | hands_on`)
     * without interrupting the current beat playback.
     * @param session - target Session.
     * @param signal - learner pacing/style steering cue.
     * @param note - optional learner remark.
     * @returns committed transition result.
     */
    steerCourse(session: Session, signal: CourseSteeringSignal, note?: string): Promise<CourseTransitionResult>;
    /**
     * Generate a take-away export artifact (`markdown`, `anki_csv`, or `offline_html`) from the Session's course state.
     * @param session - target Session.
     * @param format - desired export format.
     * @returns downloadable filename, MIME type, and file content.
     */
    exportCourse(session: Session, format: CourseExportFormat): CourseExportValue;
    /**
     * Transcribe recorded learner speech via Host `ctx.speechToText`.
     * @param request - base64-encoded WAV audio and optional language hint.
     * @param signal - cancellation signal.
     * @returns transcribed text and timing metadata.
     */
    transcribeVoice(request: CourseTranscribeVoiceRequest, signal: AbortSignal): Promise<CourseTranscribeVoiceValue>;
    /**
     * Read the current cross-session Personal Learning Brain snapshot (profile, mastery graph,
     * course library, and FSRS review cards).
     * @returns JSON-safe {@link CourseBrainSnapshot}.
     */
    getBrainSnapshot(): CourseBrainSnapshot;
    /**
     * Update persistent learner profile and personal analogy preferences in `course-brain`.
     * @param request - partial learner profile updates.
     * @returns updated {@link LearnerProfile}.
     */
    updateLearnerProfile(request: CourseUpdateProfileRequest): Promise<LearnerProfile>;
    /**
     * Upsert a concept node (and optional prerequisite edges) in the cross-session Knowledge Star Map.
     * @param request - concept label, score, domain, and optional prerequisite ids.
     * @returns committed {@link MasteryNode}.
     */
    upsertMasteryNode(request: CourseUpsertMasteryRequest): Promise<MasteryNode>;
    /**
     * Record one FSRS v4.5 spaced-repetition review rating (`1=Again..4=Easy`) for a flashcard.
     * @param request - card id and learner rating.
     * @returns updated card, interval, retrievability, and remaining due count.
     */
    reviewFlashcard(request: CourseReviewCardRequest): Promise<CourseReviewCardValue>;
    /**
     * Schedule a spaced-repetition micro-review reminder via Host `ctx.schedule`, embedding
     * top due FSRS cards and prior misconception notes from `course-brain` so the fired
     * reminder launches a focused 3-minute review session with original context.
     * @param request - schedule timing (explicit `scheduledAt`, `dailyTime`+`timeZone`, or next due card).
     * @param signal - optional cancellation signal.
     * @returns schedule receipt or graceful `schedule-unavailable` status when `ctx.schedule` is unmounted.
     */
    scheduleReview(request: CourseScheduleReviewRequest, signal?: AbortSignal): Promise<CourseScheduleReviewValue>;
    /**
     * Query optional Host `ctx.liveshareShares` availability and active co-study classroom links
     * for one course Session. Returns `{ available: false, activeShares: [] }` when LiveShare is unmounted.
     * @param session - active course Session.
     * @returns co-study share status.
     */
    getCoStudyStatus(session: Session): Promise<CourseCoStudyStatus>;
    /**
     * Publish a live Co-Study classroom link via optional `ctx.liveshareShares` with
     * `sessionMode: 'view'` and `allowsFork: true` so co-learners follow the teacher's live
     * stage in sync while every participant's Raise-Hand Q&A fork stays strictly isolated.
     * @param session - active course Session.
     * @param request - optional display title and TTL minutes.
     * @returns created share link metadata.
     */
    shareCoStudyClassroom(session: Session, request?: Omit<CourseShareCoStudyRequest, 'sessionId'>): Promise<CourseCoStudyShareInfo>;
    /**
     * Complete the active course and transition `TEACHING -> COMPLETED`, preserving the full stage for review.
     * @param session - target Session.
     * @param summary - optional final course summary.
     * @returns committed transition result.
     */
    completeCourse(session: Session, summary?: string): CourseTransitionResult;
    /**
     * Abort the active course from `PLANNING`, `TEACHING`, `CHECKPOINT`, or `PAUSED_QA` back to `IDLE`.
     * @param session - target Session.
     * @param reason - non-empty reason for aborting.
     * @returns committed transition result.
     */
    abortCourse(session: Session, reason: string): CourseTransitionResult;
    /**
     * Synthesize one pure spoken beat through Host `ctx.textToSpeech`.
     * @param request - beat id, pure spoken text, rate, and optional voice.
     * @param signal - cancellation signal.
     * @returns prepared PCM audio artifact from `ctx.textToSpeech`.
     */
    synthesizeBeatAudio(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio>;
    /** Serialize asynchronous Session mutations so concurrent UI clicks cannot race. */
    private runSerialized;
}
export default CourseService;
