/**
 * Host Typert Remote controller (`course` namespace) bridging browser Clients
 * to `ctx.course` lifecycle mutations, isolated Q&A session forks, TTS status
 * observation, and 200ms streamed 16-bit mono PCM beat synthesis.
 * @module @deepseek-ai/dsh-course/remote
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
import type { SynthesisProviderView, SynthesisSnapshot } from '@deepseek-ai/dsh-text-to-speech/types'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { CourseError } from './errors.ts'
import type {} from './index.ts'
import { checkPureSpokenScript } from './tts-types.ts'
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

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host Typert Remote controller bound to the `course` wire namespace. */
    courseRemote: CourseRemoteController
  }
}

/** Audio duration per streamed PCM frame sent to browser Clients, in milliseconds. */
const FRAME_MS = 200
/** Bytes per sample for 16-bit signed little-endian mono PCM (`pcm-s16le`). */
const SAMPLE_BYTES = 2

/**
 * Re-cut a 16-bit mono PCM byte stream whose chunks split arbitrarily into
 * whole-sample frames of `frameBytes` bytes (plus one final shorter frame of
 * whole samples; any trailing odd byte is dropped).
 * @param audio - 16-bit PCM byte chunks in playback order.
 * @param frameBytes - positive even byte size for each full frame.
 * @returns async generator of whole-sample PCM frames.
 */
export async function* pcmFrames(
  audio: AsyncIterable<Uint8Array>,
  frameBytes: number,
): AsyncGenerator<Uint8Array> {
  let pending: Uint8Array = new Uint8Array(0)
  for await (const chunk of audio) {
    pending = pending.byteLength === 0 ? chunk : Buffer.concat([pending, chunk])
    let offset = 0
    for (; pending.byteLength - offset >= frameBytes; offset += frameBytes) {
      yield pending.subarray(offset, offset + frameBytes)
    }
    pending = pending.subarray(offset)
  }
  const whole = pending.byteLength - (pending.byteLength % SAMPLE_BYTES)
  if (whole > 0) {
    yield pending.subarray(0, whole)
  }
}

function selectedProvider(snapshot: SynthesisSnapshot): SynthesisProviderView | undefined {
  return snapshot.providers.find(provider => provider.id === snapshot.selected)
}

function ttsStateOf(provider: SynthesisProviderView): CourseTtsStatus['state'] {
  if (provider.availability.phase === 'ready') return 'ready'
  return provider.availability.phase === 'unavailable' ? 'sign-in-required' : 'unavailable'
}

function ttsStatusOf(snapshot: SynthesisSnapshot): CourseTtsStatus {
  const provider = selectedProvider(snapshot)
  if (provider === undefined) {
    return { state: 'unavailable' }
  }
  return {
    state: ttsStateOf(provider),
    synthesis: {
      voices: [...provider.voices],
      voice: provider.voice,
      sampleRate: provider.audio.sampleRate,
    },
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

  /** @param ctx - Host Cordis context carrying `course` and `sessions`. */
  constructor(ctx: Context) {
    super(ctx, 'courseRemote', { namespace: 'course' })
  }

  /**
   * Enter `PLANNING` from `IDLE` for a live Session.
   * @param request - target Session and course topic metadata.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async startCourse(request: CourseStartRequest): Promise<CourseRemoteTransitionValue> {
    const session = this.requireSession(request.sessionId)
    try {
      const result = this.requireCourse().startPlanning(session, {
        topic: request.topic,
        ...(request.outlineGoal === undefined ? {} : { outlineGoal: request.outlineGoal }),
        ...(request.targetLevel === undefined ? {} : { targetLevel: request.targetLevel }),
      })
      return transitionSummary(result)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Abort an active course from `PLANNING`, `TEACHING`, `CHECKPOINT`, or `PAUSED_QA` back to `IDLE`.
   * @param request - target Session and abort reason.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async abortCourse(request: CourseAbortRequest): Promise<CourseRemoteTransitionValue> {
    const session = this.requireSession(request.sessionId)
    try {
      return transitionSummary(this.requireCourse().abortCourse(session, request.reason))
    } catch (error) {
      mapCourseFailure(error)
    }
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
    signal.throwIfAborted()
    const tts = this.ctx.get('textToSpeech')
    if (tts === undefined) {
      yield { state: 'unavailable' }
      return
    }
    let lastKey: string | undefined
    for await (const snapshot of tts.follow(signal)) {
      const status = ttsStatusOf(snapshot)
      const key = JSON.stringify(status)
      if (key === lastKey) continue
      lastKey = key
      yield status
    }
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

    const scriptCheck = checkPureSpokenScript(beat.spokenScript)
    if (!scriptCheck.ok) {
      throw new RemoteError('course/invalid-argument', scriptCheck.reason, {
        code: 'COURSE_INVALID_SPOKEN_SCRIPT',
        reason: scriptCheck.reason,
      })
    }

    const tts = this.ctx.get('textToSpeech')
    if (tts === undefined) {
      throw synthesisFailure(new SpeechSynthesisError('service-unavailable', 'Host ctx.textToSpeech service is not mounted'))
    }

    const snapshot = tts.snapshot()
    const provider = selectedProvider(snapshot)
    if (provider === undefined) {
      throw synthesisFailure(new SpeechSynthesisError('service-unavailable', `Speech synthesis provider is unavailable: ${snapshot.selected}`))
    }

    if (request.voice !== undefined && !provider.voices.includes(request.voice)) {
      throw new RemoteError(
        'course/invalid-argument',
        `Speech synthesis provider "${provider.id}" does not offer voice "${request.voice}"`,
        { code: 'COURSE_INVALID_INPUT', reason: 'voice-not-offered' },
      )
    }

    const sampleRate = provider.audio.sampleRate
    const frameBytes = Math.max(SAMPLE_BYTES, Math.round((sampleRate * FRAME_MS) / 1000) * SAMPLE_BYTES)
    try {
      const spec = tts.resolve(
        request.voice === undefined
          ? { text: scriptCheck.text }
          : { text: scriptCheck.text, voice: request.voice },
      )
      for await (const frame of pcmFrames(tts.synthesize(spec, signal), frameBytes)) {
        signal.throwIfAborted()
        yield {
          pcm: Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength).toString('base64'),
          sampleRate,
        }
      }
    } catch (error) {
      signal.throwIfAborted()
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
