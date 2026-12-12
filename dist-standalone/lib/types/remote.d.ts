/**
 * Host Typert Remote controller (`course` namespace) bridging browser Clients
 * to `ctx.course` lifecycle mutations, isolated Q&A session forks, TTS status
 * observation, and 200ms streamed 16-bit mono PCM beat synthesis.
 * @module @deepseek-ai/dsh-course/remote
 */
import type { Context } from '@deepseek-ai/cordis';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { pcmFrames } from './tts-host.ts';
import type { CourseAbortRequest, CourseBeatAudioFrame, CourseRaiseHandRequest, CourseRaiseHandValue, CourseRemoteTransitionValue, CourseResumeFromQaRequest, CourseSkipCheckpointRequest, CourseStartRequest, CourseSubmitCheckpointRequest, CourseSynthesizeBeatRequest, CourseTtsStatus } from './types.ts';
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
 * TTS status observation, and session-verified beat PCM streaming without allowing
 * browser Clients to synthesize arbitrary unlogged text.
 */
export declare class CourseRemoteController extends TypertRemoteService {
    static inject: string[];
    private readonly ownerCtx;
    /** @param ctx - Host Cordis context carrying `course` and `sessions`. */
    constructor(ctx: Context);
    /**
     * Enter `PLANNING` from `IDLE` for a live Session.
     * @param request - target Session and course topic metadata.
     * @returns committed transition summary.
     */
    startCourse(request: CourseStartRequest): Promise<CourseRemoteTransitionValue>;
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
    private requireCourse;
    private requireSession;
}
