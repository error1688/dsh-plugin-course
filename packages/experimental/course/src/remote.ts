/**
 * Host Typert Remote controller (`course` namespace) bridging browser Clients
 * to `ctx.course` lifecycle mutations, isolated Q&A session forks, TTS status
 * observation, and 200ms streamed 16-bit mono PCM beat synthesis.
 * @module @deepseek-ai/dsh-course/remote
 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { CourseError } from './errors.ts'
import type {} from './index.ts'
import {
  followHostTtsStatus,
  pcmFrames,
  streamHostBeatPcmFrames,
} from './tts-host.ts'
import type {
  CourseAbortRequest,
  CourseBeatAudioFrame,
  CourseRaiseHandRequest,
  CourseRaiseHandValue,
  CourseRemoteTransitionValue,
  CourseResumeFromQaRequest,
  CourseSkipCheckpointRequest,
  CourseStartRequest,
  CourseSubmitCheckpointRequest,
  CourseSynthesizeBeatRequest,
  CourseTransitionResult,
  CourseTtsStatus,
} from './types.ts'

export { pcmFrames }

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host Typert Remote controller bound to the `course` wire namespace. */
    courseRemote: CourseRemoteController
  }
}

function transitionSummary(result: CourseTransitionResult): CourseRemoteTransitionValue {
  return {
    previousPhase: result.previousPhase,
    nextPhase: result.nextPhase,
    eventType: result.eventType,
  }
}

function synthesisFailure(error: unknown): RemoteError<'course/synthesis-failed'> {
  const reason = error instanceof Error ? error.message : String(error)
  const details = error instanceof SpeechSynthesisError ? { reason, code: error.code } : { reason }
  return new RemoteError('course/synthesis-failed', reason, details)
}

function mapCourseFailure(error: unknown): never {
  if (error instanceof RemoteError) throw error
  if (error instanceof CourseError) {
    switch (error.code) {
      case 'COURSE_INVALID_TRANSITION':
      case 'COURSE_TOOL_FORBIDDEN_IN_STATE':
        throw new RemoteError('course/invalid-transition', error.message, {
          code: error.code,
          reason: error.message,
        })
      case 'COURSE_FORK_FAILED':
        throw new RemoteError('course/fork-failed', error.message, {
          reason: error.message,
        })
      default:
        throw new RemoteError('course/invalid-argument', error.message, {
          code: error.code,
          reason: error.message,
        })
    }
  }
  if (error instanceof SpeechSynthesisError) {
    throw synthesisFailure(error)
  }
  throw error
}

/**
 * Host Typert Remote controller for the `course` wire namespace.
 * Exposes session-scoped course lifecycle controls, isolated Q&A raising/resuming,
 * TTS status observation, and session-verified beat PCM streaming without allowing
 * browser Clients to synthesize arbitrary unlogged text.
 */
export class CourseRemoteController extends TypertRemoteService {
  static inject = ['course', 'sessions']
  private readonly ownerCtx: Context

  /** @param ctx - Host Cordis context carrying `course` and `sessions`. */
  constructor(ctx: Context) {
    super(ctx, 'courseRemote', { namespace: 'course' })
    this.ownerCtx = ctx
  }

  /**
   * Enter `PLANNING` from `IDLE` for a live Session.
   * @param request - target Session and course topic metadata.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  startCourse(request: CourseStartRequest): Promise<CourseRemoteTransitionValue> {
    return Promise.resolve().then(() => {
      const session = this.requireSession(request.sessionId)
      try {
        const result = this.requireCourse().startPlanning(session, {
          topic: request.topic,
          ...(request.outlineGoal === undefined ? {} : { outlineGoal: request.outlineGoal }),
          ...(request.targetLevel === undefined ? {} : { targetLevel: request.targetLevel }),
        })
        const agent = this.ctx.get('agents')?.get(session.id)
        if (agent !== undefined && agent.status === 'idle') {
          agent.followup(createUserMessage({
            content: [{
              type: 'text',
              text: `[Course requested] Prepare and teach an interactive course on: ${request.topic.trim()}`,
            }],
            source: { kind: 'course', reason: 'course-start' },
          }))
        }
        return transitionSummary(result)
      } catch (error) {
        mapCourseFailure(error)
      }
    })
  }

  /**
   * Abort an active course from `PLANNING`, `TEACHING`, `CHECKPOINT`, or `PAUSED_QA` back to `IDLE`.
   * @param request - target Session and abort reason.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  abortCourse(request: CourseAbortRequest): Promise<CourseRemoteTransitionValue> {
    return Promise.resolve().then(() => {
      const session = this.requireSession(request.sessionId)
      try {
        return transitionSummary(this.requireCourse().abortCourse(session, request.reason))
      } catch (error) {
        mapCourseFailure(error)
      }
    })
  }

  /**
   * Submit a learner's answer to the active checkpoint and resume `TEACHING`.
   * @param request - target Session, checkpoint id, answer text, and elapsed time.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async submitCheckpoint(request: CourseSubmitCheckpointRequest): Promise<CourseRemoteTransitionValue> {
    const session = this.requireSession(request.sessionId)
    try {
      const result = await this.requireCourse().submitCheckpoint(session, {
        checkpointId: request.checkpointId,
        answer: request.answer,
        elapsedMs: request.elapsedMs,
      })
      return transitionSummary(result)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Skip the active checkpoint (when `allowSkip` is true) and resume `TEACHING`.
   * @param request - target Session, checkpoint id, and optional skip reason.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async skipCheckpoint(request: CourseSkipCheckpointRequest): Promise<CourseRemoteTransitionValue> {
    const session = this.requireSession(request.sessionId)
    try {
      const result = await this.requireCourse().skipCheckpoint(session, {
        checkpointId: request.checkpointId,
        ...(request.reason === undefined ? {} : { reason: request.reason }),
      })
      return transitionSummary(result)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Pause the main course into `PAUSED_QA`, fork an isolated Q&A side Session, and
   * enqueue the circled stage context as the child Session's opening question.
   * @param request - target Session, circled anchor, optional question, live sim params, and audio offset.
   * @param signal - Client cancellation signal.
   * @returns forked Q&A child Session id, committed phase, and serialized context.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async raiseHand(request: CourseRaiseHandRequest, signal: AbortSignal): Promise<CourseRaiseHandValue> {
    signal.throwIfAborted()
    const session = this.requireSession(request.sessionId)
    try {
      const result = await this.requireCourse().raiseHand(session, {
        anchor: request.anchor,
        ...(request.question === undefined ? {} : { question: request.question }),
        ...(request.simParamsSnapshot === undefined ? {} : { simParamsSnapshot: request.simParamsSnapshot }),
        audioOffsetMs: request.audioOffsetMs,
        signal,
      })
      const activeQa = result.state.activeQa
      if (activeQa === null) {
        throw new RemoteError('course/fork-failed', 'raiseHand completed without active Q&A state', {
          reason: 'missing-active-qa',
        })
      }
      return {
        qaSessionId: activeQa.qaSessionId,
        phase: result.nextPhase,
        serializedContext: activeQa.serializedContext ?? '',
      }
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Return from `PAUSED_QA` to the captured return phase (`TEACHING` or `CHECKPOINT`)
   * without writing Q&A child dialogue into the main course timeline.
   * @param request - target Session, active Q&A child Session id, and optional brief summary note.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async resumeFromQa(request: CourseResumeFromQaRequest): Promise<CourseRemoteTransitionValue> {
    const session = this.requireSession(request.sessionId)
    try {
      const result = await this.requireCourse().resumeFromQa(session, {
        qaSessionId: request.qaSessionId,
        ...(request.summaryNote === undefined ? {} : { summaryNote: request.summaryNote }),
      })
      return transitionSummary(result)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Stream Host speech-synthesis availability and voice metadata so the Client can
   * indicate cloud readiness, missing DeepSeek credentials, or local fallback mode.
   * @param signal - Client observation lifetime.
   * @returns current status followed by each distinct change.
   */
  @Remote({ mode: 'stream' })
  async *followTtsStatus(signal: AbortSignal): AsyncIterable<CourseTtsStatus> {
    yield* followHostTtsStatus(this.ownerCtx, signal)
  }

  /**
   * Synthesize one committed course beat into 200ms frames of 16-bit mono PCM.
   * The Host verifies that `beatId` belongs to the target Session's committed course
   * beats so browser Clients cannot synthesize arbitrary unlogged text.
   * @param request - target Session id, committed `beatId`, and optional voice override.
   * @param signal - Client cancellation signal aborting upstream synthesis immediately.
   * @returns whole-sample PCM frames in playback order.
   */
  @Remote({ mode: 'stream', resources: { session: request => request.sessionId } })
  async *synthesizeBeat(
    request: CourseSynthesizeBeatRequest,
    signal: AbortSignal,
  ): AsyncIterable<CourseBeatAudioFrame> {
    signal.throwIfAborted()
    const session = this.requireSession(request.sessionId)
    const state = this.requireCourse().getState(session)
    const beat = state.beats.findLast(entry => entry.beatId === request.beatId)
    if (beat === undefined) {
      throw new RemoteError(
        'course/beat-not-found',
        `Session "${request.sessionId}" has no committed course beat "${request.beatId}"`,
        { beatId: request.beatId, reason: 'beat-not-found' },
      )
    }

    try {
      yield* streamHostBeatPcmFrames(
        this.ownerCtx,
        {
          text: beat.spokenScript,
          ...(request.voice === undefined ? {} : { voice: request.voice }),
        },
        signal,
      )
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof CourseError) {
        mapCourseFailure(error)
      }
      throw synthesisFailure(error)
    }
  }

  private requireCourse() {
    const course = this.ctx.get('course')
    if (course === undefined) {
      throw new RemoteError('course/invalid-transition', 'course service is unavailable', {
        code: 'COURSE_INVALID_TRANSITION',
        reason: 'course-service-unavailable',
      })
    }
    return course
  }

  private requireSession(sessionId: SessionId): Session {
    const session = this.ctx.sessions.get(sessionId)
    if (session === undefined) {
      throw new RemoteError('session/not-found', `session "${sessionId}" not found`, { sessionId })
    }
    return session
  }
}
