/**
 * Interactive course service (`ctx.course`): owns the per-Session explicit
 * teaching state machine (`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT | COMPLETED`),
 * durable `plugin:course/state` records, Session projection, Personal Learning Brain,
 * and progressively disclosed lifecycle, universal stage, and learner-memory tools.
 * @module @deepseek-ai/dsh-course
 */
import { Context, Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
import type { Session, SessionId } from '@deepseek-ai/dsh-session';
import { CourseBrainStore } from './brain-store.ts';
import { CourseLatexCompiler } from './latex-compiler.ts';
import type { TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from './tts-types.ts';
import type { WidgetActionType, WidgetSnapshotImage } from './widget-protocol.ts';
import type { BeatSpeaker, BeatSyncTarget, CheckpointAnchor, CheckpointKind, CheckpointOption, CodeApplyPatchPayload, CodeRunOutput, CourseBrainSnapshot, CourseCancelReviewScheduleValue, CourseClearBrainValue, CourseConfig, CourseCoStudyShareInfo, CourseCoStudyStatus, CourseDeleteBrainEntryRequest, CourseDeleteBrainEntryValue, CourseEvent, CourseExportFormat, CourseExportValue, CourseHistoricalSnapshot, CourseLatexStatus, CourseListReviewSchedulesValue, CourseNudgeStalledValue, CourseOutlineChapter, CourseReviewCardRequest, CourseReviewCardValue, CourseRunLabValue, CourseScheduleReviewRequest, CourseScheduleReviewValue, CourseShareCoStudyRequest, CourseState, CourseSteeringSignal, CourseSubmitWidgetActionValue, CourseTranscribeVoiceRequest, CourseTranscribeVoiceValue, CourseTransitionResult, CourseUpdateProfileRequest, CourseUpsertMasteryRequest, LearnerProfile, MasteryNode, MathAppendStepPayload, PedagogyMode, QaAnchor, QaAnswerStatus, SimParamValue, StageLayoutPayload, StageMountSimPayload, StagePatchPayload, StagePresentPayload, VerifiedArtifact } from './types.ts';
export type * from './types.ts';
export { CourseError } from './errors.ts';
export type { CourseErrorCode } from './errors.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Course state machine and teaching tool coordinator. */
        course: CourseService;
    }
}
/** Default time-to-live (minutes) applied to newly created co-study LiveShare links. */
export declare const DEFAULT_CO_STUDY_TTL_MINUTES = 120;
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
    /** Optional currently displayed beat id so resume cursor anchors to what the learner sees. */
    readonly beatId?: string;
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
 * durable `plugin:course/state` records, Session projections, Personal Learning Brain,
 * and progressively disclosed lifecycle, universal stage, and learner-memory tools.
 */
export declare class CourseService extends Service {
    static inject: string[];
    static Config: z<CourseConfig>;
    private projectionHandle;
    private readonly ownerCtx;
    private readonly sessionLocks;
    private readonly qaInterruptedSessions;
    private readonly inFlightPresentModules;
    private readonly activeQaHandles;
    private readonly pendingCleanups;
    private readonly config;
    private readonly sttRateLimiter;
    /** Host TTS backend backed by optional `ctx.textToSpeech`. */
    readonly ttsBackend: TtsBackend;
    /** Cross-session Personal Learning Brain store backed by optional `ctx.storageDomain`. */
    readonly brain: CourseBrainStore;
    /** Instance-scoped sandboxed LuaLaTeX/TikZ compiler and toolchain probe. */
    readonly latexCompiler: CourseLatexCompiler;
    /**
     * @param ctx - owning Cordis context.
     * @param config - validated plugin limits; defaults to {@link DEFAULT_COURSE_CONFIG}.
     */
    constructor(ctx: Context, config?: CourseConfig);
    /**
     * Read resolved validated plugin configuration.
     * @returns immutable {@link CourseConfig}.
     */
    getConfig(): CourseConfig;
    private active;
    private assertActive;
    protected [Service.init](): Promise<void>;
    /**
     * Read the current projected course state of one Session.
     * Returns a fresh `IDLE` state before the Session has any course records.
     * @param session - live Session whose log is projected.
     * @returns immutable current {@link CourseState}.
     */
    getState(session: Session): CourseState;
    /**
     * Check whether a tool `callId` has already committed a transition on `session`.
     * @param session - target Session.
     * @param callId - tool execution call identifier.
     * @returns true if `callId` is present in the Session's projected recovery window.
     */
    hasHandledCall(session: Session, callId: string | undefined): boolean;
    /**
     * Execute one explicit state-machine transition and commit the resulting state
     * to the Session log as a `plugin:course/state` record. When `callId` was already
     * committed on `session`, returns the existing state idempotently without re-writing.
     * @param session - target Session.
     * @param event - state-machine event to apply.
     * @param callId - optional tool execution call id for retry idempotency.
     * @returns transition result with previous/next phases and committed state.
     */
    dispatch(session: Session, event: CourseEvent, callId?: string): CourseTransitionResult;
    private tryRenameSessionTitle;
    /**
     * Enter `PLANNING` from `IDLE` or `COMPLETED` for a new course topic.
     * @param session - target Session.
     * @param input - topic and optional planning goal/target level.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    startPlanning(session: Session, input: StartPlanningInput, callId?: string): CourseTransitionResult;
    /**
     * Fast-launch directly into `TEACHING` from `IDLE` or `COMPLETED` without blocking on `PLANNING`.
     * @param session - target Session.
     * @param input - topic and optional title, goal, target level, or beat estimate.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    startInstantTeaching(session: Session, input: StartInstantTeachingInput, callId?: string): CourseTransitionResult;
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
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    commitOutline(session: Session, input: CommitOutlineInput, callId?: string): CourseTransitionResult;
    /**
     * Append a KaTeX derivation step during `TEACHING`.
     * @param session - target Session.
     * @param payload - step parameters.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    applyMathStep(session: Session, payload: MathAppendStepPayload, callId?: string): CourseTransitionResult;
    /**
     * Apply a full replace or incremental hunk patch to the Code Stage during `TEACHING`.
     * @param session - target Session.
     * @param payload - code patch parameters.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result including affected line numbers.
     */
    applyCodePatch(session: Session, payload: CodeApplyPatchPayload, callId?: string): CourseTransitionResult;
    /**
     * Mount a sandboxed Canvas/SVG simulation on the Interactive Sim pane during `TEACHING`.
     * @param session - target Session.
     * @param payload - simulation bundle and control definitions.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result including UTF-8 bundle size.
     */
    mountSim(session: Session, payload: StageMountSimPayload, callId?: string): CourseTransitionResult;
    /**
     * Present or replace a polymorphic universal stage module (`canvas`, `lab`, `studio`, `source`, or `widget`) during `TEACHING`.
     * @param session - target Session.
     * @param payload - module payload and layout intent.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    presentStage(session: Session, payload: StagePresentPayload, callId?: string): CourseTransitionResult;
    /**
     * Apply a surgical incremental update to an already-mounted stage module during `TEACHING`.
     * @param session - target Session.
     * @param payload - incremental patch fields matching the target module kind.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    patchStage(session: Session, payload: StagePatchPayload, callId?: string): CourseTransitionResult;
    /**
     * Arrange active modules across `focus`, `split-horizontal`, `split-vertical`, or `gallery` during `TEACHING`.
     * @param session - target Session.
     * @param payload - layout mode and optional ordered visible module ids.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    setStageLayout(session: Session, payload: StageLayoutPayload, callId?: string): CourseTransitionResult;
    /**
     * Execute a learner's edited hands-on lab buffer through Host `ctx.shell` when available.
     * Verifies that the Session is in an active lab-runnable phase (`TEACHING`, `CHECKPOINT`,
     * or `COMPLETED`), that the target file belongs to a mounted runnable lab (or legacy code
     * buffer), and that the requested language matches the mounted file's canonical language.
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
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    speakBeat(session: Session, input: SpeakBeatInput, callId?: string): CourseTransitionResult;
    /**
     * Open an interactive checkpoint and transition `TEACHING -> CHECKPOINT`.
     * @param session - target Session.
     * @param input - checkpoint question and metadata.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    enterCheckpoint(session: Session, input: EnterCheckpointInput, callId?: string): CourseTransitionResult;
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
     * Probe local LuaLaTeX, TikZ, PGFPlots, `ctex`, `txfonts`, and SVG converter availability.
     * @param signal - optional cancellation signal.
     * @returns detected Host LaTeX toolchain snapshot.
     */
    getLatexStatus(signal?: AbortSignal): Promise<CourseLatexStatus>;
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
    prepareTikzDiagramSpec(rawSpec: Readonly<Record<string, JsonValue>>, existingSpec?: Readonly<Record<string, JsonValue>>, signal?: AbortSignal): Promise<{
        readonly spec: Record<string, JsonValue>;
        readonly advisory?: string;
    }>;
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
    exportCourse(session: Session, format: CourseExportFormat, language?: string, courseId?: string, signal?: AbortSignal): Promise<CourseExportValue>;
    /**
     * Resolve a historical or active after-class course snapshot for `(sessionId, courseId)`
     * so reopening an older course in a multi-course Session shows that exact course's
     * outline, beats, notes, mindmap, and flashcards instead of the Session's newest course.
     * @param sessionId - Session that hosted the course.
     * @param courseId - target course identifier.
     * @returns snapshot payload with `found: true` when recovered from live projection, persisted snapshot, session log, or library metadata.
     */
    getCourseSnapshot(sessionId: SessionId, courseId: string): Promise<CourseHistoricalSnapshot>;
    /**
     * Prompt an idle tutor agent when a course entered `TEACHING` (or `PLANNING`) without
     * presenting beat 1, enabling stalled-course recovery from the Course Stage UI.
     * @param session - target course Session.
     * @returns whether a recovery follow-up was queued on the Agent.
     */
    nudgeStalledCourse(session: Session): Promise<CourseNudgeStalledValue>;
    /**
     * Transcribe recorded learner speech via Host `ctx.speechToText`, subject to
     * sliding-window rate limiting and WAV container validation.
     * @param request - base64-encoded WAV audio and optional language hint.
     * @param signal - cancellation signal.
     * @returns transcribed text and timing metadata.
     */
    transcribeVoice(request: CourseTranscribeVoiceRequest, signal: AbortSignal): Promise<CourseTranscribeVoiceValue>;
    /**
     * Delete one learner memory item (`analogy`, `errorNote`, `flashcard`, `masteryNode`, or `course`)
     * from Personal Learning Brain.
     * @param request - discriminated entry target.
     * @returns whether a matching entry was removed.
     */
    deleteBrainEntry(request: CourseDeleteBrainEntryRequest): Promise<CourseDeleteBrainEntryValue>;
    /**
     * Erase all Personal Learning Brain data and cancel any plugin-managed scheduled review
     * reminders in `ctx.schedule`.
     * @returns cleared confirmation and count of cancelled review schedules.
     */
    clearBrain(): Promise<CourseClearBrainValue>;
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
     * Schedule or update a spaced-repetition micro-review reminder via Host `ctx.schedule`.
     * Uses a stable, data-free prompt directing the agent to fetch currently due FSRS cards
     * at runtime (never embedding card contents or error notes), and matches/edits an existing
     * daily reminder strictly by the `reviewScheduleId` persisted in `course_brain` global state.
     * @param request - schedule timing (explicit `scheduledAt`, `dailyTime`+`timeZone`, or next due card).
     * @param signal - optional cancellation signal.
     * @returns schedule receipt (`updated: true` when edited in place) or `schedule-unavailable`.
     */
    scheduleReview(request: CourseScheduleReviewRequest, signal?: AbortSignal): Promise<CourseScheduleReviewValue>;
    /**
     * List active spaced-repetition review schedules managed by this plugin.
     * Only returns schedules whose IDs are persisted in `course-brain` (never user-owned tasks).
     * @returns schedule availability and active plugin-managed schedules.
     */
    listReviewSchedules(): Promise<CourseListReviewSchedulesValue>;
    /**
     * Cancel one plugin-managed spaced-repetition review schedule by its persisted ID.
     * Refuses IDs not tracked in `course-brain` so user-owned Host schedules cannot be deleted.
     * @param scheduleId - schedule identifier to delete.
     * @param signal - optional cancellation signal.
     * @returns cancellation receipt or reason (`schedule-unavailable` / `not-found`).
     */
    cancelReviewSchedule(scheduleId: string, signal?: AbortSignal): Promise<CourseCancelReviewScheduleValue>;
    /**
     * Query optional Host `ctx.liveshareShares` availability and active co-study classroom links
     * for one course Session. Returns `{ available: false, activeShares: [] }` when LiveShare is unmounted.
     * @param session - active course Session.
     * @returns co-study share status.
     */
    getCoStudyStatus(session: Session): Promise<CourseCoStudyStatus>;
    /**
     * Publish a live Co-Study classroom link via optional `ctx.liveshareShares` with
     * `sessionMode: 'view'`, explicit opt-in `allowsFork` (default `false`), and bounded
     * TTL (default `120` minutes, never infinite by default).
     * @param session - active course Session.
     * @param request - optional display title, TTL minutes, and explicit `allowsFork` opt-in.
     * @returns created share link metadata.
     */
    shareCoStudyClassroom(session: Session, request?: Omit<CourseShareCoStudyRequest, 'sessionId'>): Promise<CourseCoStudyShareInfo>;
    /**
     * Complete the active course and transition `TEACHING -> COMPLETED`, preserving the full stage for review.
     * @param session - target Session.
     * @param summary - optional final course summary.
     * @param callId - optional tool call id for idempotent retries.
     * @returns committed transition result.
     */
    completeCourse(session: Session, summary?: string, callId?: string): CourseTransitionResult;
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
    private scheduleHandleDispose;
    private detachMatchingQaHandles;
    private detachAndDisposeActiveQaHandle;
    private disposeActiveQaHandle;
    /** Serialize asynchronous Session mutations so concurrent UI clicks cannot race and unload drains them. */
    private runSerialized;
}
export default CourseService;
