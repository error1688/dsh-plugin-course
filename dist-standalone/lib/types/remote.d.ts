/**
 * Host Typert Remote controller (`course` namespace) bridging browser Clients
 * to `ctx.course` lifecycle mutations, isolated Q&A session forks, TTS status
 * observation, and 200ms streamed 16-bit mono PCM beat synthesis.
 * @module @deepseek-ai/dsh-course/remote
 */
import type { Context } from '@deepseek-ai/cordis';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { pcmFrames } from './tts-host.ts';
import type { CourseAbortRequest, CourseBeatAudioFrame, CourseBrainSnapshot, CourseCancelReviewScheduleRequest, CourseCancelReviewScheduleValue, CourseClearBrainValue, CourseConfigureVoiceRequest, CourseCoStudyShareInfo, CourseCoStudyStatus, CourseDeleteBrainEntryRequest, CourseDeleteBrainEntryValue, CourseExportRequest, CourseExportValue, CourseGetCoStudyStatusRequest, CourseGetSnapshotRequest, CourseHistoricalSnapshot, CourseLatexStatus, CourseListReviewSchedulesValue, CourseNudgeStalledRequest, CourseNudgeStalledValue, CourseRaiseHandRequest, CourseRaiseHandValue, CourseRemoteTransitionValue, CourseResumeFromQaRequest, CourseReviewCardRequest, CourseReviewCardValue, CourseRunLabRequest, CourseRunLabValue, CourseScheduleReviewRequest, CourseScheduleReviewValue, CourseSetPedagogyModeRequest, CourseShareCoStudyRequest, CourseSkipCheckpointRequest, CourseStartRequest, CourseSteerRequest, CourseSttStatus, CourseSubmitCheckpointRequest, CourseSubmitLabRequest, CourseSubmitWidgetActionRequest, CourseSubmitWidgetActionValue, CourseSynthesizeBeatRequest, CourseSynthesizeSampleRequest, CourseTranscribeVoiceRequest, CourseTranscribeVoiceValue, CourseTtsStatus, CourseUpdateOutlineChaptersRequest, CourseUpdateProfileRequest, CourseUpsertMasteryRequest, LearnerProfile, MasteryNode } from './types.ts';
export { pcmFrames };
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Host Typert Remote controller bound to the `course` wire namespace. */
        courseRemote: CourseRemoteController;
    }
}
/**
 * Host Typert Remote controller for the `course` wire namespace.
 * Exposes session-scoped course lifecycle controls, isolated Q&A raising/resuming,
 * TTS/STT status observation, voice preference configuration, and session-verified
 * beat PCM streaming without allowing browser Clients to synthesize arbitrary unlogged text.
 */
export declare class CourseRemoteController extends TypertRemoteService {
    static inject: string[];
    private readonly ownerCtx;
    /** Aborts every open Remote stream immediately when the controller unloads. */
    private readonly lifetime;
    /** @param ctx - Host Cordis context carrying `course` and `sessions`. */
    constructor(ctx: Context);
    /**
     * Start a new course from `IDLE` or `COMPLETED` in either `PLANNING` or instant `TEACHING` mode.
     * @param request - target Session and course topic metadata.
     * @returns committed transition summary.
     */
    startCourse(request: CourseStartRequest): Promise<CourseRemoteTransitionValue>;
    /**
     * Update learner-selected syllabus chapters during `PLANNING` and optionally confirm them to start teaching.
     * @param request - target Session, edited chapters, and optional confirm flag.
     * @returns committed transition summary.
     */
    updateOutlineChapters(request: CourseUpdateOutlineChaptersRequest): Promise<CourseRemoteTransitionValue>;
    /**
     * Execute learner code from an editable Lab module through Host `ctx.shell` sandbox when available.
     * @param request - target Session, file path, language, and code content.
     * @param signal - Client cancellation signal.
     * @returns captured stdout/stderr/exit code and runner kind.
     */
    runLabCode(request: CourseRunLabRequest, signal: AbortSignal): Promise<CourseRunLabValue>;
    /**
     * Submit learner lab code and optional run output back to the live Agent tutor for review.
     * @param request - target Session, edited buffer, language, and optional run output/note.
     * @returns transition summary.
     */
    submitLabWork(request: CourseSubmitLabRequest): Promise<CourseRemoteTransitionValue>;
    /**
     * Submit a learner's interactive Micro-Widget action (and optional whiteboard visual snapshot)
     * back to the Host course state machine and live Agent tutor.
     * @param request - target Session, module id, widget type, action type, summary, payload, and optional snapshot image.
     * @returns transition summary and whether the snapshot was attached to the tutor vision channel.
     */
    submitWidgetAction(request: CourseSubmitWidgetActionRequest): Promise<CourseSubmitWidgetActionValue>;
    /**
     * Abort an active course from `PLANNING`, `TEACHING`, `CHECKPOINT`, or `PAUSED_QA` back to `IDLE`.
     * @param request - target Session and abort reason.
     * @returns committed transition summary.
     */
    abortCourse(request: CourseAbortRequest): Promise<CourseRemoteTransitionValue>;
    /**
     * Submit a learner's answer to the active checkpoint and resume `TEACHING`.
     * @param request - target Session, checkpoint id, answer text, and elapsed time.
     * @returns committed transition summary.
     */
    submitCheckpoint(request: CourseSubmitCheckpointRequest): Promise<CourseRemoteTransitionValue>;
    /**
     * Skip the active checkpoint (when `allowSkip` is true) and resume `TEACHING`.
     * @param request - target Session, checkpoint id, and optional skip reason.
     * @returns committed transition summary.
     */
    skipCheckpoint(request: CourseSkipCheckpointRequest): Promise<CourseRemoteTransitionValue>;
    /**
     * Pause the main course into `PAUSED_QA`, fork an isolated Q&A side Session, and
     * enqueue the circled stage context as the child Session's opening question.
     * @param request - target Session, circled anchor, optional question, live sim params, and audio offset.
     * @param signal - Client cancellation signal.
     * @returns forked Q&A child Session id, committed phase, and serialized context.
     */
    raiseHand(request: CourseRaiseHandRequest, signal: AbortSignal): Promise<CourseRaiseHandValue>;
    /**
     * Return from `PAUSED_QA` to the captured return phase (`TEACHING` or `CHECKPOINT`)
     * without writing Q&A child dialogue into the main course timeline.
     * @param request - target Session, active Q&A child Session id, and optional brief summary note.
     * @returns committed transition summary.
     */
    resumeFromQa(request: CourseResumeFromQaRequest): Promise<CourseRemoteTransitionValue>;
    /**
     * Switch the active teaching pedagogy mode (`lecture | socratic | workshop | feynman | roleplay | podcast | deep_read | drill`).
     * @param request - target Session and desired pedagogy mode.
     * @returns committed transition summary.
     */
    setPedagogyMode(request: CourseSetPedagogyModeRequest): Promise<CourseRemoteTransitionValue>;
    /**
     * Send a mid-lesson ambient learner steering cue (`slower | faster | analogy | hands_on`).
     * @param request - target Session, steering signal, and optional note.
     * @returns committed transition summary.
     */
    steerCourse(request: CourseSteerRequest): Promise<CourseRemoteTransitionValue>;
    /**
     * Export the Session's projected course content (or a historical `courseId` snapshot)
     * as Markdown notes, Anki CSV, self-contained offline HTML, LuaLaTeX source (`.tex`),
     * or Host-compiled PDF (`latex_pdf`, owner-only).
     * @param request - target Session, export format, optional language, and optional historical courseId.
     * @param signal - Client cancellation signal.
     * @returns filename, MIME type, content, and encoding.
     */
    exportCourse(request: CourseExportRequest, signal: AbortSignal): Promise<CourseExportValue>;
    /**
     * Query viewer-safe Host LuaLaTeX, TikZ, PGFPlots, `ctex`, `txfonts`, and SVG converter availability.
     * @param signal - Client cancellation signal.
     * @returns Host LaTeX toolchain status snapshot.
     */
    getLatexStatus(signal: AbortSignal): Promise<CourseLatexStatus>;
    /**
     * Fetch a historical or active after-class course snapshot for `(sessionId, courseId)`
     * so reopening an older course in a multi-course Session displays that exact course.
     * @param request - target Session id and course id.
     * @returns compact after-class CourseState, flashcards, and library metadata.
     */
    getCourseSnapshot(request: CourseGetSnapshotRequest): Promise<CourseHistoricalSnapshot>;
    /**
     * Prompt an idle tutor agent to deliver beat 1 when a course stalled in `TEACHING` or `PLANNING`.
     * @param request - target Session id.
     * @returns whether a recovery follow-up was sent.
     */
    nudgeStalledCourse(request: CourseNudgeStalledRequest): Promise<CourseNudgeStalledValue>;
    /**
     * Stream Host speech-to-text availability so the Course Client can enable voice input.
     * @param signal - Client observation lifetime.
     * @returns current STT availability followed by distinct changes.
     */
    followSttStatus(signal: AbortSignal): AsyncIterable<CourseSttStatus>;
    /**
     * Persist the preferred Host TTS voice via `ctx.textToSpeech.configure` when available.
     * @param request - chosen provider voice identifier.
     * @returns resolves once persisted.
     */
    configureVoice(request: CourseConfigureVoiceRequest): Promise<void>;
    /**
     * Transcribe learner-recorded WAV audio through Host `ctx.speechToText`.
     * @param request - base64 WAV audio payload and optional language hint.
     * @param signal - Client cancellation signal.
     * @returns transcribed text and timing metadata.
     */
    transcribeVoice(request: CourseTranscribeVoiceRequest, signal: AbortSignal): Promise<CourseTranscribeVoiceValue>;
    /**
     * Stream a short Host-owned voice sample via `ctx.textToSpeech` for plugin settings auditioning.
     * The Host owns all sample sentences so Clients cannot submit arbitrary text to billable TTS.
     * @param request - requested voice id and optional language tag.
     * @param signal - Client cancellation signal.
     * @returns streamed 16-bit mono PCM audio frames.
     */
    synthesizeSample(request: CourseSynthesizeSampleRequest, signal: AbortSignal): AsyncIterable<CourseBeatAudioFrame>;
    /**
     * Read the cross-session Personal Learning Brain snapshot (profile, mastery graph, course library, FSRS cards).
     * @returns complete {@link CourseBrainSnapshot}.
     */
    getBrainSnapshot(): Promise<CourseBrainSnapshot>;
    /**
     * Stream live Personal Learning Brain snapshots whenever courses, mastery nodes, profile,
     * or FSRS reviews update so the left-sidebar badge and Learning Hub stay synchronized.
     * @param signal - Client observation lifetime.
     * @returns initial snapshot followed by every mutation snapshot.
     */
    followBrain(signal: AbortSignal): AsyncIterable<CourseBrainSnapshot>;
    /**
     * Delete one learner memory entry (`analogy`, `errorNote`, `flashcard`, `masteryNode`, or `course`)
     * from Personal Learning Brain (`course-brain`).
     * @param request - discriminated entry target.
     * @returns whether a matching entry was removed.
     */
    deleteBrainEntry(request: CourseDeleteBrainEntryRequest): Promise<CourseDeleteBrainEntryValue>;
    /**
     * Erase all Personal Learning Brain records and cancel plugin-managed review schedules.
     * @returns confirmation and cancelled schedule count.
     */
    clearBrain(): Promise<CourseClearBrainValue>;
    /**
     * Update persistent learner profile and personal analogy preferences in `course-brain`.
     * @param request - partial profile fields.
     * @returns saved {@link LearnerProfile}.
     */
    updateLearnerProfile(request: CourseUpdateProfileRequest): Promise<LearnerProfile>;
    /**
     * Upsert a concept node (and optional prerequisite edges) in the cross-session Knowledge Star Map.
     * @param request - concept details and mastery score.
     * @returns saved {@link MasteryNode}.
     */
    upsertMasteryNode(request: CourseUpsertMasteryRequest): Promise<MasteryNode>;
    /**
     * Grade one FSRS v4.5 flashcard review (`1=Again..4=Easy`) and persist its next due timestamp.
     * @param request - flashcard id and self-rating.
     * @returns updated card, interval, retrievability, and remaining due count.
     */
    reviewFlashcard(request: CourseReviewCardRequest): Promise<CourseReviewCardValue>;
    /**
     * Create or update a spaced-repetition review reminder via optional Host `ctx.schedule`.
     * Scopes session resource authorization when `sourceSessionId` is provided and stays owner-only.
     * @param request - timing (`scheduledAt` or `dailyTime` + `timeZone`) and optional source session.
     * @param signal - cancellation signal.
     * @returns schedule receipt or `schedule-unavailable`.
     */
    scheduleReview(request: CourseScheduleReviewRequest, signal: AbortSignal): Promise<CourseScheduleReviewValue>;
    /**
     * List active plugin-managed spaced-repetition review schedules tracked in `course-brain`.
     * @returns schedule availability and active plugin-managed review schedules.
     */
    listReviewSchedules(): Promise<CourseListReviewSchedulesValue>;
    /**
     * Cancel one plugin-managed spaced-repetition review schedule by persisted ID.
     * @param request - target schedule id.
     * @param signal - cancellation signal.
     * @returns cancellation receipt.
     */
    cancelReviewSchedule(request: CourseCancelReviewScheduleRequest, signal: AbortSignal): Promise<CourseCancelReviewScheduleValue>;
    /**
     * Query optional LiveShare co-study availability and active classroom share links for one Session.
     * @param request - target course Session id.
     * @returns co-study availability and active shares.
     */
    getCoStudyStatus(request: CourseGetCoStudyStatusRequest): Promise<CourseCoStudyStatus>;
    /**
     * Publish a LiveShare co-study classroom link (`sessionMode: 'view'`, `allowsFork: false` by default,
     * bounded default TTL of 120 minutes).
     * @param request - target course Session id and optional title / TTL / explicit `allowsFork` opt-in.
     * @returns created classroom share link metadata.
     */
    shareCoStudyClassroom(request: CourseShareCoStudyRequest): Promise<CourseCoStudyShareInfo>;
    /**
     * Stream Host speech-synthesis availability and voice metadata so the Client can
     * indicate cloud readiness, missing DeepSeek credentials, or local fallback mode.
     * @param signal - Client observation lifetime.
     * @returns current status followed by each distinct change.
     */
    followTtsStatus(signal: AbortSignal): AsyncIterable<CourseTtsStatus>;
    /**
     * Synthesize one committed course beat into 200ms frames of 16-bit mono PCM.
     * The Host verifies that `beatId` belongs to the target Session's committed course
     * beats so browser Clients cannot synthesize arbitrary unlogged text.
     * @param request - target Session id, committed `beatId`, and optional voice override.
     * @param signal - Client cancellation signal aborting upstream synthesis immediately.
     * @returns whole-sample PCM frames in playback order.
     */
    synthesizeBeat(request: CourseSynthesizeBeatRequest, signal: AbortSignal): AsyncIterable<CourseBeatAudioFrame>;
    private requireOwner;
    private requireCourse;
    private requireSession;
}
