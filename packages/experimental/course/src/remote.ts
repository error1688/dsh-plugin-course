/**
 * Host Typert Remote controller (`course` namespace) bridging browser Clients
 * to `ctx.course` lifecycle mutations, isolated Q&A session forks, TTS status
 * observation, and 200ms streamed 16-bit mono PCM beat synthesis.
 * @module @deepseek-ai/dsh-course/remote
 */

import { addAbortListener } from 'node:events'
import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-text-to-speech'
import type { SynthesisFailureCode } from '@deepseek-ai/dsh-text-to-speech/types'
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { CourseError } from './errors.ts'
import type {} from './index.ts'
import {
  followHostSttStatus,
  followHostTtsStatus,
  pcmFrames,
  resolveVoiceForBeatSpeaker,
  streamHostBeatPcmFrames,
  streamHostSamplePcmFrames,
  SttRateLimitError,
} from './tts-host.ts'
import type {
  CourseAbortRequest,
  CourseBeatAudioFrame,
  CourseBrainSnapshot,
  CourseCancelReviewScheduleRequest,
  CourseCancelReviewScheduleValue,
  CourseClearBrainValue,
  CourseConfigureVoiceRequest,
  CourseCoStudyShareInfo,
  CourseCoStudyStatus,
  CourseDeleteBrainEntryRequest,
  CourseDeleteBrainEntryValue,
  CourseExportRequest,
  CourseExportValue,
  CourseGetCoStudyStatusRequest,
  CourseGetSnapshotRequest,
  CourseHistoricalSnapshot,
  CourseLatexStatus,
  CourseListReviewSchedulesValue,
  CourseNudgeStalledRequest,
  CourseNudgeStalledValue,
  CourseRaiseHandRequest,
  CourseRaiseHandValue,
  CourseRemoteTransitionValue,
  CourseResumeFromQaRequest,
  CourseReviewCardRequest,
  CourseReviewCardValue,
  CourseRunLabRequest,
  CourseRunLabValue,
  CourseScheduleReviewRequest,
  CourseScheduleReviewValue,
  CourseSetPedagogyModeRequest,
  CourseShareCoStudyRequest,
  CourseSkipCheckpointRequest,
  CourseStartRequest,
  CourseSteerRequest,
  CourseSttStatus,
  CourseSubmitCheckpointRequest,
  CourseSubmitLabRequest,
  CourseSubmitWidgetActionRequest,
  CourseSubmitWidgetActionValue,
  CourseSynthesizeBeatRequest,
  CourseSynthesizeSampleRequest,
  CourseTranscribeVoiceRequest,
  CourseTranscribeVoiceValue,
  CourseTransitionResult,
  CourseTtsStatus,
  CourseUpdateOutlineChaptersRequest,
  CourseUpdateProfileRequest,
  CourseUpsertMasteryRequest,
  LearnerProfile,
  MasteryNode,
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

function speechSynthesisCodeOf(error: unknown): SynthesisFailureCode | undefined {
  if (error instanceof CourseError && error.code === 'COURSE_TTS_UNAVAILABLE') {
    return 'service-unavailable'
  }
  if (
    error instanceof Error
    && error.name === 'SpeechSynthesisError'
    && 'code' in error
    && typeof error.code === 'string'
  ) {
    return error.code as SynthesisFailureCode
  }
  return undefined
}

function synthesisFailure(error: unknown): RemoteError<'course/synthesis-failed'> {
  const reason = error instanceof Error ? error.message : String(error)
  const code = speechSynthesisCodeOf(error)
  const details = code === undefined ? { reason } : { reason, code }
  return new RemoteError('course/synthesis-failed', reason, details)
}

function mapCourseFailure(error: unknown): never {
  if (error instanceof RemoteError) throw error
  if (error instanceof SttRateLimitError) {
    throw new RemoteError('course/rate-limited', error.message, {
      retryAfterMs: error.retryAfterMs,
      reason: error.message,
    })
  }
  if (error instanceof CourseError) {
    if (error.code === 'COURSE_TTS_UNAVAILABLE') {
      throw synthesisFailure(error)
    }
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
      case 'COURSE_LATEX_COMPILE_ERROR':
      case 'COURSE_LATEX_UNAVAILABLE':
        throw new RemoteError('course/latex-failed', error.message, {
          code: error.code,
          reason: error.message,
        })
      default:
        throw new RemoteError('course/invalid-argument', error.message, {
          code: error.code,
          reason: error.message,
        })
    }
  }
  if (speechSynthesisCodeOf(error) !== undefined) {
    throw synthesisFailure(error)
  }
  throw error
}

/**
 * Host Typert Remote controller for the `course` wire namespace.
 * Exposes session-scoped course lifecycle controls, isolated Q&A raising/resuming,
 * TTS/STT status observation, voice preference configuration, and session-verified
 * beat PCM streaming without allowing browser Clients to synthesize arbitrary unlogged text.
 */
export class CourseRemoteController extends TypertRemoteService {
  static inject = ['course', 'sessions']
  private readonly ownerCtx: Context
  /** Aborts every open Remote stream immediately when the controller unloads. */
  private readonly lifetime = new AbortController()

  /** @param ctx - Host Cordis context carrying `course` and `sessions`. */
  constructor(ctx: Context) {
    super(ctx, 'courseRemote', { namespace: 'course' })
    this.ownerCtx = ctx
    ctx.effect(
      () => () => {
        this.lifetime.abort(new CourseError('course remote withdrawn', 'COURSE_SERVICE_UNLOADING'))
      },
      'course: remote streams',
    )
  }

  /**
   * Start a new course from `IDLE` or `COMPLETED` in either `PLANNING` or instant `TEACHING` mode.
   * @param request - target Session and course topic metadata.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  startCourse(request: CourseStartRequest): Promise<CourseRemoteTransitionValue> {
    return Promise.resolve().then(() => {
      this.requireOwner('startCourse')
      const session = this.requireSession(request.sessionId)
      try {
        const course = this.requireCourse()
        const isInstant = request.startMode === 'instant'
        const startInput = {
          topic: request.topic,
          ...(request.outlineGoal === undefined ? {} : { outlineGoal: request.outlineGoal }),
          ...(request.targetLevel === undefined ? {} : { targetLevel: request.targetLevel }),
          ...(request.pedagogyMode === undefined ? {} : { pedagogyMode: request.pedagogyMode }),
        }
        const result = isInstant
          ? course.startInstantTeaching(session, startInput)
          : course.startPlanning(session, startInput)
        const agent = this.ctx.get('agents')?.get(session.id)
        if (agent !== undefined && agent.status === 'idle') {
          const modeCue = isInstant
            ? ' (instant fast-launch: already in TEACHING; present the opening visual and speak beat 1 immediately)'
            : ''
          const detailParts = [
            request.targetLevel ? `Target level: ${request.targetLevel}` : '',
            request.outlineGoal ? `Goal / preferences: ${request.outlineGoal}` : '',
          ].filter(part => part.length > 0)
          const suffix = detailParts.length > 0 ? `\n${detailParts.join('\n')}` : ''
          agent.followup(createUserMessage({
            content: [{
              type: 'text',
              text: `[Course requested${modeCue}] Prepare and teach an interactive course on: ${request.topic.trim()}${suffix}`,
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
   * Update learner-selected syllabus chapters during `PLANNING` and optionally confirm them to start teaching.
   * @param request - target Session, edited chapters, and optional confirm flag.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async updateOutlineChapters(
    request: CourseUpdateOutlineChaptersRequest,
  ): Promise<CourseRemoteTransitionValue> {
    this.requireOwner('updateOutlineChapters')
    const session = this.requireSession(request.sessionId)
    try {
      const result = await this.requireCourse().updateOutlineChapters(
        session,
        request.chapters,
        request.confirm ?? false,
      )
      return transitionSummary(result)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Execute learner code from an editable Lab module through Host `ctx.shell` sandbox when available.
   * @param request - target Session, file path, language, and code content.
   * @param signal - Client cancellation signal.
   * @returns captured stdout/stderr/exit code and runner kind.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async runLabCode(request: CourseRunLabRequest, signal: AbortSignal): Promise<CourseRunLabValue> {
    signal.throwIfAborted()
    this.requireOwner('runLabCode')
    const session = this.requireSession(request.sessionId)
    try {
      return await this.requireCourse().runLabCode(session, {
        filePath: request.filePath,
        language: request.language,
        content: request.content,
        ...(request.moduleId === undefined ? {} : { moduleId: request.moduleId }),
        signal,
      })
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Submit learner lab code and optional run output back to the live Agent tutor for review.
   * @param request - target Session, edited buffer, language, and optional run output/note.
   * @returns transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async submitLabWork(request: CourseSubmitLabRequest): Promise<CourseRemoteTransitionValue> {
    this.requireOwner('submitLabWork')
    const session = this.requireSession(request.sessionId)
    try {
      const result = await this.requireCourse().submitLabWork(session, {
        filePath: request.filePath,
        language: request.language,
        content: request.content,
        ...(request.moduleId === undefined ? {} : { moduleId: request.moduleId }),
        ...(request.runOutput === undefined ? {} : { runOutput: request.runOutput }),
        ...(request.note === undefined ? {} : { note: request.note }),
      })
      return transitionSummary(result)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Submit a learner's interactive Micro-Widget action (and optional whiteboard visual snapshot)
   * back to the Host course state machine and live Agent tutor.
   * @param request - target Session, module id, widget type, action type, summary, payload, and optional snapshot image.
   * @returns transition summary and whether the snapshot was attached to the tutor vision channel.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async submitWidgetAction(
    request: CourseSubmitWidgetActionRequest,
  ): Promise<CourseSubmitWidgetActionValue> {
    this.requireOwner('submitWidgetAction')
    const session = this.requireSession(request.sessionId)
    try {
      return await this.requireCourse().submitWidgetAction(session, {
        moduleId: request.moduleId,
        widgetType: request.widgetType,
        actionType: request.actionType,
        summary: request.summary,
        ...(request.payload === undefined ? {} : { payload: request.payload }),
        ...(request.snapshotImage === undefined ? {} : { snapshotImage: request.snapshotImage }),
      })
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
  abortCourse(request: CourseAbortRequest): Promise<CourseRemoteTransitionValue> {
    return Promise.resolve().then(() => {
      this.requireOwner('abortCourse')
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
    this.requireOwner('submitCheckpoint')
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
    this.requireOwner('skipCheckpoint')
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
    this.requireOwner('raiseHand')
    const session = this.requireSession(request.sessionId)
    try {
      const result = await this.requireCourse().raiseHand(session, {
        anchor: request.anchor,
        ...(request.beatId === undefined ? {} : { beatId: request.beatId }),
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
    this.requireOwner('resumeFromQa')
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
   * Switch the active teaching pedagogy mode (`lecture | socratic | workshop | feynman | roleplay | podcast | deep_read | drill`).
   * @param request - target Session and desired pedagogy mode.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async setPedagogyMode(request: CourseSetPedagogyModeRequest): Promise<CourseRemoteTransitionValue> {
    this.requireOwner('setPedagogyMode')
    const session = this.requireSession(request.sessionId)
    try {
      const result = await this.requireCourse().setPedagogyMode(session, request.mode)
      return transitionSummary(result)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Send a mid-lesson ambient learner steering cue (`slower | faster | analogy | hands_on`).
   * @param request - target Session, steering signal, and optional note.
   * @returns committed transition summary.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async steerCourse(request: CourseSteerRequest): Promise<CourseRemoteTransitionValue> {
    this.requireOwner('steerCourse')
    const session = this.requireSession(request.sessionId)
    try {
      const result = await this.requireCourse().steerCourse(session, request.signal, request.note)
      return transitionSummary(result)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Export the Session's projected course content (or a historical `courseId` snapshot)
   * as Markdown notes, Anki CSV, self-contained offline HTML, LuaLaTeX source (`.tex`),
   * or Host-compiled PDF (`latex_pdf`, owner-only).
   * @param request - target Session, export format, optional language, and optional historical courseId.
   * @param signal - Client cancellation signal.
   * @returns filename, MIME type, content, and encoding.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async exportCourse(request: CourseExportRequest, signal: AbortSignal): Promise<CourseExportValue> {
    signal.throwIfAborted()
    if (request.format === 'latex_pdf') {
      this.requireOwner('exportCourse:latex_pdf')
    }
    const session = this.requireSession(request.sessionId)
    try {
      return await this.requireCourse().exportCourse(
        session,
        request.format,
        request.language,
        request.courseId,
        signal,
      )
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Query viewer-safe Host LuaLaTeX, TikZ, PGFPlots, `ctex`, `txfonts`, and SVG converter availability.
   * @param signal - Client cancellation signal.
   * @returns Host LaTeX toolchain status snapshot.
   */
  @Remote('getLatexStatus')
  async getLatexStatus(signal: AbortSignal): Promise<CourseLatexStatus> {
    signal.throwIfAborted()
    try {
      return await this.requireCourse().getLatexStatus(signal)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Fetch a historical or active after-class course snapshot for `(sessionId, courseId)`
   * so reopening an older course in a multi-course Session displays that exact course.
   * @param request - target Session id and course id.
   * @returns compact after-class CourseState, flashcards, and library metadata.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async getCourseSnapshot(request: CourseGetSnapshotRequest): Promise<CourseHistoricalSnapshot> {
    this.requireOwner('getCourseSnapshot')
    try {
      return await this.requireCourse().getCourseSnapshot(request.sessionId, request.courseId)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Prompt an idle tutor agent to deliver beat 1 when a course stalled in `TEACHING` or `PLANNING`.
   * @param request - target Session id.
   * @returns whether a recovery follow-up was sent.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async nudgeStalledCourse(request: CourseNudgeStalledRequest): Promise<CourseNudgeStalledValue> {
    this.requireOwner('nudgeStalledCourse')
    const session = this.requireSession(request.sessionId)
    try {
      return await this.requireCourse().nudgeStalledCourse(session)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Stream Host speech-to-text availability so the Course Client can enable voice input.
   * @param signal - Client observation lifetime.
   * @returns current STT availability followed by distinct changes.
   */
  @Remote({ mode: 'stream' })
  async *followSttStatus(signal: AbortSignal): AsyncIterable<CourseSttStatus> {
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    yield* followHostSttStatus(this.ownerCtx, combined)
  }

  /**
   * Persist the preferred Host TTS voice via `ctx.textToSpeech.configure` when available.
   * @param request - chosen provider voice identifier.
   * @returns resolves once persisted.
   */
  @Remote('configureVoice')
  async configureVoice(request: CourseConfigureVoiceRequest): Promise<void> {
    this.requireOwner('configureVoice')
    const tts = this.ownerCtx.get('textToSpeech')
    if (tts === undefined) {
      throw synthesisFailure(new CourseError('Host ctx.textToSpeech service is not mounted', 'COURSE_TTS_UNAVAILABLE'))
    }
    try {
      await tts.configure({ voice: request.voice })
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Transcribe learner-recorded WAV audio through Host `ctx.speechToText`.
   * @param request - base64 WAV audio payload and optional language hint.
   * @param signal - Client cancellation signal.
   * @returns transcribed text and timing metadata.
   */
  @Remote('transcribeVoice')
  async transcribeVoice(
    request: CourseTranscribeVoiceRequest,
    signal: AbortSignal,
  ): Promise<CourseTranscribeVoiceValue> {
    signal.throwIfAborted()
    this.requireOwner('transcribeVoice')
    try {
      return await this.requireCourse().transcribeVoice(request, signal)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Stream a short Host-owned voice sample via `ctx.textToSpeech` for plugin settings auditioning.
   * The Host owns all sample sentences so Clients cannot submit arbitrary text to billable TTS.
   * @param request - requested voice id and optional language tag.
   * @param signal - Client cancellation signal.
   * @returns streamed 16-bit mono PCM audio frames.
   */
  @Remote({ mode: 'stream' })
  async *synthesizeSample(
    request: CourseSynthesizeSampleRequest,
    signal: AbortSignal,
  ): AsyncIterable<CourseBeatAudioFrame> {
    this.requireOwner('synthesizeSample')
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    combined.throwIfAborted()
    try {
      yield* streamHostSamplePcmFrames(this.ownerCtx, request, combined)
    } catch (error) {
      combined.throwIfAborted()
      if (error instanceof CourseError) {
        mapCourseFailure(error)
      }
      throw synthesisFailure(error)
    }
  }

  /**
   * Read the cross-session Personal Learning Brain snapshot (profile, mastery graph, course library, FSRS cards).
   * @returns complete {@link CourseBrainSnapshot}.
   */
  @Remote('getBrainSnapshot')
  getBrainSnapshot(): Promise<CourseBrainSnapshot> {
    return Promise.resolve().then(() => {
      this.requireOwner('getBrainSnapshot')
      try {
        return this.requireCourse().getBrainSnapshot()
      } catch (error) {
        mapCourseFailure(error)
      }
    })
  }

  /**
   * Stream live Personal Learning Brain snapshots whenever courses, mastery nodes, profile,
   * or FSRS reviews update so the left-sidebar badge and Learning Hub stay synchronized.
   * @param signal - Client observation lifetime.
   * @returns initial snapshot followed by every mutation snapshot.
   */
  @Remote({ mode: 'stream' })
  async *followBrain(signal: AbortSignal): AsyncIterable<CourseBrainSnapshot> {
    this.requireOwner('followBrain')
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    combined.throwIfAborted()
    const course = this.requireCourse()
    let wake = Promise.withResolvers<void>()
    let dirty = true
    let lastVersion = -1
    const notify = (): void => {
      dirty = true
      wake.resolve()
    }
    const unsub = course.brain.subscribe(notify)
    using _abortListener = addAbortListener(combined, notify)
    try {
      while (!combined.aborted) {
        if (!dirty) {
          await wake.promise
          continue
        }
        dirty = false
        wake = Promise.withResolvers<void>()
        const snapshot = course.getBrainSnapshot()
        if (snapshot.version === lastVersion) continue
        lastVersion = snapshot.version
        yield snapshot
      }
    } finally {
      unsub()
    }
  }

  /**
   * Delete one learner memory entry (`analogy`, `errorNote`, `flashcard`, `masteryNode`, or `course`)
   * from Personal Learning Brain (`course-brain`).
   * @param request - discriminated entry target.
   * @returns whether a matching entry was removed.
   */
  @Remote('deleteBrainEntry')
  async deleteBrainEntry(request: CourseDeleteBrainEntryRequest): Promise<CourseDeleteBrainEntryValue> {
    this.requireOwner('deleteBrainEntry')
    try {
      return await this.requireCourse().deleteBrainEntry(request)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Erase all Personal Learning Brain records and cancel plugin-managed review schedules.
   * @returns confirmation and cancelled schedule count.
   */
  @Remote('clearBrain')
  async clearBrain(): Promise<CourseClearBrainValue> {
    this.requireOwner('clearBrain')
    try {
      return await this.requireCourse().clearBrain()
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Update persistent learner profile and personal analogy preferences in `course-brain`.
   * @param request - partial profile fields.
   * @returns saved {@link LearnerProfile}.
   */
  @Remote('updateLearnerProfile')
  async updateLearnerProfile(request: CourseUpdateProfileRequest): Promise<LearnerProfile> {
    this.requireOwner('updateLearnerProfile')
    try {
      return await this.requireCourse().updateLearnerProfile(request)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Upsert a concept node (and optional prerequisite edges) in the cross-session Knowledge Star Map.
   * @param request - concept details and mastery score.
   * @returns saved {@link MasteryNode}.
   */
  @Remote('upsertMasteryNode')
  async upsertMasteryNode(request: CourseUpsertMasteryRequest): Promise<MasteryNode> {
    this.requireOwner('upsertMasteryNode')
    try {
      return await this.requireCourse().upsertMasteryNode(request)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Grade one FSRS v4.5 flashcard review (`1=Again..4=Easy`) and persist its next due timestamp.
   * @param request - flashcard id and self-rating.
   * @returns updated card, interval, retrievability, and remaining due count.
   */
  @Remote('reviewFlashcard')
  async reviewFlashcard(request: CourseReviewCardRequest): Promise<CourseReviewCardValue> {
    this.requireOwner('reviewFlashcard')
    try {
      return await this.requireCourse().reviewFlashcard(request)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Create or update a spaced-repetition review reminder via optional Host `ctx.schedule`.
   * Scopes session resource authorization when `sourceSessionId` is provided and stays owner-only.
   * @param request - timing (`scheduledAt` or `dailyTime` + `timeZone`) and optional source session.
   * @param signal - cancellation signal.
   * @returns schedule receipt or `schedule-unavailable`.
   */
  @Remote({ resources: { session: request => request.sourceSessionId } })
  async scheduleReview(
    request: CourseScheduleReviewRequest,
    signal: AbortSignal,
  ): Promise<CourseScheduleReviewValue> {
    signal.throwIfAborted()
    this.requireOwner('scheduleReview')
    try {
      return await this.requireCourse().scheduleReview(request, signal)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * List active plugin-managed spaced-repetition review schedules tracked in `course-brain`.
   * @returns schedule availability and active plugin-managed review schedules.
   */
  @Remote('listReviewSchedules')
  async listReviewSchedules(): Promise<CourseListReviewSchedulesValue> {
    this.requireOwner('listReviewSchedules')
    try {
      return await this.requireCourse().listReviewSchedules()
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Cancel one plugin-managed spaced-repetition review schedule by persisted ID.
   * @param request - target schedule id.
   * @param signal - cancellation signal.
   * @returns cancellation receipt.
   */
  @Remote('cancelReviewSchedule')
  async cancelReviewSchedule(
    request: CourseCancelReviewScheduleRequest,
    signal: AbortSignal,
  ): Promise<CourseCancelReviewScheduleValue> {
    signal.throwIfAborted()
    this.requireOwner('cancelReviewSchedule')
    try {
      return await this.requireCourse().cancelReviewSchedule(request.scheduleId, signal)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Query optional LiveShare co-study availability and active classroom share links for one Session.
   * @param request - target course Session id.
   * @returns co-study availability and active shares.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async getCoStudyStatus(request: CourseGetCoStudyStatusRequest): Promise<CourseCoStudyStatus> {
    const session = this.requireSession(request.sessionId)
    try {
      return await this.requireCourse().getCoStudyStatus(session)
    } catch (error) {
      mapCourseFailure(error)
    }
  }

  /**
   * Publish a LiveShare co-study classroom link (`sessionMode: 'view'`, `allowsFork: false` by default,
   * bounded default TTL of 120 minutes).
   * @param request - target course Session id and optional title / TTL / explicit `allowsFork` opt-in.
   * @returns created classroom share link metadata.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async shareCoStudyClassroom(request: CourseShareCoStudyRequest): Promise<CourseCoStudyShareInfo> {
    this.requireOwner('shareCoStudyClassroom')
    const session = this.requireSession(request.sessionId)
    try {
      return await this.requireCourse().shareCoStudyClassroom(session, {
        ...(request.title === undefined ? {} : { title: request.title }),
        ...(request.ttlMinutes === undefined ? {} : { ttlMinutes: request.ttlMinutes }),
        ...(request.allowsFork === undefined ? {} : { allowsFork: request.allowsFork }),
      })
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
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    yield* followHostTtsStatus(this.ownerCtx, combined)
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
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    combined.throwIfAborted()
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
      const tts = this.ownerCtx.get('textToSpeech')
      const snapshot = tts?.snapshot()
      const selectedProvider = snapshot?.providers.find(provider => provider.id === snapshot.selected)
      const resolvedVoice = resolveVoiceForBeatSpeaker(
        beat.speaker,
        request.voice,
        selectedProvider?.voices,
      )
      yield* streamHostBeatPcmFrames(
        this.ownerCtx,
        {
          text: beat.spokenScript,
          ...(resolvedVoice === undefined ? {} : { voice: resolvedVoice }),
        },
        combined,
      )
    } catch (error) {
      combined.throwIfAborted()
      if (error instanceof CourseError) {
        mapCourseFailure(error)
      }
      throw synthesisFailure(error)
    }
  }

  private requireOwner(method: string): void {
    if (principalOf(this.ctx.invocation) !== undefined) {
      throw new RemoteError(
        'course/owner-only',
        `only the host owner may call course.${method}`,
        { method },
      )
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
