import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { AgentFactory, AgentHandle } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import TextToSpeech from '@deepseek-ai/dsh-text-to-speech'
import type { SynthesisAvailability, SynthesisProvider, SynthesisProviderId } from '@deepseek-ai/dsh-text-to-speech/types'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { PeerId, Principal, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    'course-test-viewer': { readonly kind: 'course-test-viewer'; readonly viewer: string }
  }
}
import CourseService from '../src/index.ts'
import { CourseRemoteController } from '../src/remote.ts'
import { courseStateSchema } from '../src/projection.ts'
import { createInitialCourseState } from '../src/state-machine.ts'
import { pcmFrames } from '../src/remote.ts'
import { makeStubAgent, MemoryTestSessionDataService } from './helpers.ts'

async function setupRemoteHost(options: { withTts?: boolean } = {}) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())

  await ctx.plugin(MemoryTestSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  if (options.withTts === true) {
    await ctx.plugin(TextToSpeech, { defaultProvider: 'test-tts' })
  }
  await ctx.plugin(CourseService)

  const createdChildren: { readonly session: Session; readonly followup: ReturnType<typeof vi.fn> }[] = []
  const factory: AgentFactory = {
    async start(ownerCtx, request): Promise<AgentHandle> {
      if (request.kind !== 'data') {
        throw new Error(`unexpected AgentFactory.start kind: ${request.kind}`)
      }
      const childSession = (ctx.sessions as SessionStore).prepare(request.data, { mode: 'create' })
      const leaveSession = ctx.sessions.enter(childSession)
      ctx.sessions.announce(childSession)
      const child = makeStubAgent(ownerCtx, childSession, 'idle')
      await request.setup?.(ownerCtx, child.agent)
      const leaveAgent = ctx.agents.enter(child.agent)
      createdChildren.push({ session: childSession, followup: child.followup })
      return {
        agent: child.agent,
        async dispose() {
          leaveAgent()
          leaveSession()
        },
      }
    },
  }
  ctx.agents.setFactory(factory)

  const mainId = SessionId('course-remote-main-1')
  const mainData = await ctx.sessionData.create(mainId)
  const mainSession = (ctx.sessions as SessionStore).prepare(mainData, { mode: 'create' })
  ctx.sessions.enter(mainSession)
  ctx.sessions.announce(mainSession)

  const mainAgent = makeStubAgent(ctx, mainSession, 'idle')
  ctx.agents.enter(mainAgent.agent)

  return { ctx, mainId, mainSession, mainAgent, createdChildren }
}

async function expectRemoteError(
  promise: Promise<unknown>,
  expectedCode: string,
): Promise<RemoteError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(RemoteError)
    const remote = error as RemoteError
    expect(remote.code).toBe(expectedCode)
    return remote
  }
  throw new Error(`expected RemoteError("${expectedCode}") but promise resolved`)
}

describe('Phase 5 Round 1: CourseRemoteController & ordered beatFrames projection', () => {
  it('mounts CourseRemoteController under namespace "course" and handles startCourse, abortCourse, submitCheckpoint, and skipCheckpoint success/refusal paths', async () => {
    const { ctx, mainId, mainSession } = await setupRemoteHost()
    expect(ctx.courseRemote).toBeInstanceOf(CourseRemoteController)
    expect(ctx.courseRemote.typertRemote.namespace).toBe('course')
    expect(ctx.courseRemote.typertRemote.serviceKey).toBe('courseRemote')

    const missingId = SessionId('missing-session-id')
    await expectRemoteError(
      ctx.courseRemote.startCourse({ sessionId: missingId, topic: '微积分' }),
      'session/not-found',
    )

    // startCourse: IDLE -> PLANNING
    const started = await ctx.courseRemote.startCourse({
      sessionId: mainId,
      topic: '单摆动力学',
      outlineGoal: '推导周期公式并仿真验证',
      targetLevel: '大学物理',
    })
    expect(started).toEqual({
      previousPhase: 'IDLE',
      nextPhase: 'PLANNING',
      eventType: 'START_PLANNING',
    })

    // Duplicate startCourse while in PLANNING -> course/invalid-transition
    await expectRemoteError(
      ctx.courseRemote.startCourse({ sessionId: mainId, topic: '重复开课' }),
      'course/invalid-transition',
    )

    // abortCourse with blank reason -> course/invalid-argument
    await expectRemoteError(
      ctx.courseRemote.abortCourse({ sessionId: mainId, reason: '   ' }),
      'course/invalid-argument',
    )

    // abortCourse: PLANNING -> IDLE
    const aborted = await ctx.courseRemote.abortCourse({ sessionId: mainId, reason: '用户取消备课' })
    expect(aborted).toEqual({
      previousPhase: 'PLANNING',
      nextPhase: 'IDLE',
      eventType: 'ABORT_COURSE',
    })

    // abortCourse while IDLE -> course/invalid-transition
    await expectRemoteError(
      ctx.courseRemote.abortCourse({ sessionId: mainId, reason: '再次中止' }),
      'course/invalid-transition',
    )

    // Re-enter TEACHING and verify checkpoint RPCs
    await ctx.courseRemote.startCourse({ sessionId: mainId, topic: '简谐振动' })
    ctx.course.commitOutline(mainSession, { courseId: 'c-shm', title: '简谐振动', beatsCount: 2 })

    // submitCheckpoint / skipCheckpoint outside CHECKPOINT -> course/invalid-transition
    await expectRemoteError(
      ctx.courseRemote.submitCheckpoint({ sessionId: mainId, checkpointId: 'cp-1', answer: 'A', elapsedMs: 1200 }),
      'course/invalid-transition',
    )
    await expectRemoteError(
      ctx.courseRemote.skipCheckpoint({ sessionId: mainId, checkpointId: 'cp-1' }),
      'course/invalid-transition',
    )

    // Non-skippable checkpoint -> skip rejected, wrong id rejected, valid submit succeeds
    ctx.course.enterCheckpoint(mainSession, {
      checkpointId: 'cp-1',
      beatId: 'b1',
      kind: 'single_choice',
      question: '小角近似下周期与质量的关系是？',
      options: [
        { id: 'A', label: '无关' },
        { id: 'B', label: '成正比' },
      ],
      allowSkip: false,
    })
    await expectRemoteError(
      ctx.courseRemote.skipCheckpoint({ sessionId: mainId, checkpointId: 'cp-1' }),
      'course/invalid-transition',
    )
    await expectRemoteError(
      ctx.courseRemote.submitCheckpoint({ sessionId: mainId, checkpointId: 'cp-wrong', answer: 'A', elapsedMs: 500 }),
      'course/invalid-transition',
    )
    await expectRemoteError(
      ctx.courseRemote.submitCheckpoint({ sessionId: mainId, checkpointId: 'cp-1', answer: 'Z', elapsedMs: 500 }),
      'course/invalid-argument',
    )
    const submitted = await ctx.courseRemote.submitCheckpoint({
      sessionId: mainId,
      checkpointId: 'cp-1',
      answer: 'A',
      elapsedMs: 1400,
    })
    expect(submitted).toEqual({
      previousPhase: 'CHECKPOINT',
      nextPhase: 'TEACHING',
      eventType: 'SUBMIT_CHECKPOINT',
    })

    // Skippable checkpoint -> skip succeeds
    ctx.course.enterCheckpoint(mainSession, {
      checkpointId: 'cp-2',
      beatId: 'b2',
      kind: 'short_answer',
      question: '阻尼系数增大后振幅如何变化？',
      allowSkip: true,
    })
    const skipped = await ctx.courseRemote.skipCheckpoint({
      sessionId: mainId,
      checkpointId: 'cp-2',
      reason: '稍后再答',
    })
    expect(skipped).toEqual({
      previousPhase: 'CHECKPOINT',
      nextPhase: 'TEACHING',
      eventType: 'SKIP_CHECKPOINT',
    })
  })

  it('handles raiseHand (with real Session Fork) and resumeFromQa success and refusal paths', async () => {
    const { ctx, mainId, mainSession, createdChildren } = await setupRemoteHost()
    const controller = new AbortController()

    // Illegal raiseHand in IDLE
    await expectRemoteError(
      ctx.courseRemote.raiseHand({
        sessionId: mainId,
        anchor: { pane: 'math', refId: 'step-1' },
        audioOffsetMs: 0,
      }, controller.signal),
      'course/invalid-transition',
    )

    // Move to TEACHING with math + sim + beat
    await ctx.courseRemote.startCourse({ sessionId: mainId, topic: '单摆' })
    ctx.course.commitOutline(mainSession, { courseId: 'c-pend', title: '单摆', beatsCount: 2 })
    ctx.course.applyMathStep(mainSession, {
      beatId: 'b1',
      stepId: 'step-1',
      latex: '\\omega_0=\\sqrt{g/L}',
      label: '角频率',
    })
    ctx.course.speakBeat(mainSession, {
      beatId: 'b1',
      spokenScript: '角频率由重力加速度和摆长共同决定。',
    })

    // Illegal resumeFromQa while in TEACHING
    await expectRemoteError(
      ctx.courseRemote.resumeFromQa({ sessionId: mainId, qaSessionId: SessionId('nonexistent') }),
      'course/invalid-transition',
    )

    // Valid raiseHand forks real child session and injects circled context
    const raised = await ctx.courseRemote.raiseHand({
      sessionId: mainId,
      anchor: { pane: 'math', refId: 'step-1' },
      question: '如果换到月球上周期怎么变？',
      audioOffsetMs: 650,
    }, controller.signal)
    expect(raised.phase).toBe('PAUSED_QA')
    expect(raised.serializedContext).toContain('step-1')
    expect(raised.serializedContext).toContain('如果换到月球上周期怎么变？')
    expect(createdChildren).toHaveLength(1)
    expect(createdChildren[0]?.session.header.origin).toBe('side')
    expect(createdChildren[0]?.session.header.parentSession).toBe(mainId)

    // Wrong qaSessionId on resumeFromQa -> course/invalid-transition
    await expectRemoteError(
      ctx.courseRemote.resumeFromQa({ sessionId: mainId, qaSessionId: SessionId('wrong-qa-id') }),
      'course/invalid-transition',
    )

    // Valid resumeFromQa restores TEACHING
    const resumed = await ctx.courseRemote.resumeFromQa({
      sessionId: mainId,
      qaSessionId: raised.qaSessionId,
      summaryNote: '月球重力加速度约为地球六分之一，周期变长。',
    })
    expect(resumed).toEqual({
      previousPhase: 'PAUSED_QA',
      nextPhase: 'TEACHING',
      eventType: 'RESUME_FROM_QA',
    })
  })

  it('streams followTtsStatus and synthesizeBeat 200ms PCM frames, validating beatId ownership, voice, availability, and cancellation', async () => {
    // 1. Without TTS mounted -> unavailable status & synthesis-failed
    const noTts = await setupRemoteHost({ withTts: false })
    noTts.ctx.course.startPlanning(noTts.mainSession, { topic: '单摆' })
    noTts.ctx.course.commitOutline(noTts.mainSession, { courseId: 'c-no-tts', title: '单摆', beatsCount: 1 })
    noTts.ctx.course.speakBeat(noTts.mainSession, {
      beatId: 'b1',
      spokenScript: '这是一段纯口语测试讲稿。',
    })

    const noTtsStatuses: unknown[] = []
    const noTtsAc = new AbortController()
    for await (const status of noTts.ctx.courseRemote.followTtsStatus(noTtsAc.signal)) {
      noTtsStatuses.push(status)
      noTtsAc.abort()
    }
    expect(noTtsStatuses).toEqual([{ state: 'unavailable' }])

    const consumeNoTts = async () => {
      for await (const _frame of noTts.ctx.courseRemote.synthesizeBeat(
        { sessionId: noTts.mainId, beatId: 'b1' },
        new AbortController().signal,
      )) {
        // should reject before yielding
      }
    }
    const noTtsErr = await expectRemoteError(consumeNoTts(), 'course/synthesis-failed')
    expect(noTtsErr.details).toMatchObject({ code: 'service-unavailable' })

    // 2. With TTS mounted + fake 24kHz provider (200ms = 4800 samples = 9600 bytes per frame)
    const withTts = await setupRemoteHost({ withTts: true })
    let availability: SynthesisAvailability = { phase: 'unavailable', reason: 'sign-in-required' }
    const listeners = new Set<() => void>()
    const receivedTexts: string[] = []
    const provider: SynthesisProvider = {
      info: {
        id: brandString<SynthesisProviderId>('test-tts'),
        name: 'Test TTS',
        location: 'cloud',
        audio: { encoding: 'pcm-s16le', sampleRate: 24_000 },
        maxCharacters: 1000,
        voices: ['stella', 'tide'],
      },
      availability: {
        snapshot: () => availability,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      },
      async *synthesize(input, signal) {
        receivedTexts.push(input.text)
        // Intentionally split into uneven chunks totaling 12,000 bytes (9,600 + 2,400 -> 2 frames)
        const payload = Buffer.alloc(12_000)
        for (let i = 0; i < payload.length; i += 2) {
          payload.writeInt16LE((i / 2) % 1000, i)
        }
        yield payload.subarray(0, 3001)
        signal.throwIfAborted()
        yield payload.subarray(3001, 10_001)
        signal.throwIfAborted()
        yield payload.subarray(10_001, 12_000)
      },
    }
    const disposeProvider = withTts.ctx.textToSpeech.register(provider)
    onTestFinished(() => disposeProvider())

    // followTtsStatus streams transitions (sign-in-required -> ready)
    const statusAbort = new AbortController()
    const observedStatuses: unknown[] = []
    const statusTask = (async () => {
      for await (const status of withTts.ctx.courseRemote.followTtsStatus(statusAbort.signal)) {
        observedStatuses.push(status)
        if (observedStatuses.length === 1) {
          availability = { phase: 'ready' }
          for (const listener of listeners) listener()
        } else if (observedStatuses.length === 2) {
          statusAbort.abort()
        }
      }
    })()
    await statusTask
    expect(observedStatuses).toEqual([
      { state: 'sign-in-required', synthesis: { voices: ['stella', 'tide'], voice: 'stella', sampleRate: 24_000 } },
      { state: 'ready', synthesis: { voices: ['stella', 'tide'], voice: 'stella', sampleRate: 24_000 } },
    ])

    // Commit one beat on mainSession
    withTts.ctx.course.startPlanning(withTts.mainSession, { topic: '单摆' })
    withTts.ctx.course.commitOutline(withTts.mainSession, { courseId: 'c-tts', title: '单摆', beatsCount: 2 })
    withTts.ctx.course.speakBeat(withTts.mainSession, {
      beatId: 'beat-committed-1',
      spokenScript: '欢迎来到今天的单摆物理互动课堂。',
    })

    // Reject unknown sessionId
    await expectRemoteError(
      (async () => {
        for await (const _f of withTts.ctx.courseRemote.synthesizeBeat(
          { sessionId: SessionId('unknown-session'), beatId: 'beat-committed-1' },
          new AbortController().signal,
        )) {}
      })(),
      'session/not-found',
    )

    // Reject unknown beatId (cannot synthesize arbitrary unlogged beat)
    await expectRemoteError(
      (async () => {
        for await (const _f of withTts.ctx.courseRemote.synthesizeBeat(
          { sessionId: withTts.mainId, beatId: 'beat-not-in-session' },
          new AbortController().signal,
        )) {}
      })(),
      'course/beat-not-found',
    )

    // Reject unoffered voice
    await expectRemoteError(
      (async () => {
        for await (const _f of withTts.ctx.courseRemote.synthesizeBeat(
          { sessionId: withTts.mainId, beatId: 'beat-committed-1', voice: 'unknown-voice' },
          new AbortController().signal,
        )) {}
      })(),
      'course/invalid-argument',
    )

    // Valid beatId streams exact 200ms whole-sample PCM frames (9600 bytes + 2400 bytes)
    const frames: { pcm: string; sampleRate: number }[] = []
    for await (const frame of withTts.ctx.courseRemote.synthesizeBeat(
      { sessionId: withTts.mainId, beatId: 'beat-committed-1', voice: 'tide' },
      new AbortController().signal,
    )) {
      frames.push(frame)
    }
    expect(receivedTexts).toEqual(['欢迎来到今天的单摆物理互动课堂。'])
    expect(frames.map(f => Buffer.from(f.pcm, 'base64').byteLength)).toEqual([9600, 2400])
    expect(frames.every(f => f.sampleRate === 24_000)).toBe(true)

    // Verify pcmFrames drops any trailing odd byte cleanly
    async function* oddStream(): AsyncGenerator<Uint8Array> {
      yield new Uint8Array([1, 2, 3, 4, 5])
    }
    const cut: number[] = []
    for await (const f of pcmFrames(oddStream(), 4)) cut.push(f.byteLength)
    expect(cut).toEqual([4])
  })

  it('records ordered beatFrames in Session projection (Decision 5-A) while staying backward-compatible with legacy records lacking beatFrames', async () => {
    const { ctx, mainSession } = await setupRemoteHost()

    ctx.course.startPlanning(mainSession, { topic: '简谐振动' })
    ctx.course.commitOutline(mainSession, { courseId: 'c-frames', title: '简谐振动', beatsCount: 2 })

    // Beat 1: Math step + speak_beat
    ctx.course.applyMathStep(mainSession, {
      beatId: 'b1',
      stepId: 's1',
      latex: 'F = -kx',
      label: '胡克定律',
    })
    ctx.course.speakBeat(mainSession, {
      beatId: 'b1',
      spokenScript: '第一步我们写出胡克定律。',
      syncTarget: { pane: 'math', mathStepId: 's1' },
    })

    // Beat 2: Second math step + code patch + sim mount + speak_beat (same turn)
    ctx.course.applyMathStep(mainSession, {
      beatId: 'b2',
      stepId: 's2',
      latex: '\\omega = \\sqrt{k/m}',
      derivedFrom: ['s1'],
    })
    ctx.course.applyCodePatch(mainSession, {
      beatId: 'b2',
      filePath: 'shm.py',
      language: 'python',
      mode: 'replace',
      fullContent: 'k = 4.0\nm = 1.0\nomega = (k / m) ** 0.5',
      highlightLines: [3],
    })
    ctx.course.mountSim(mainSession, {
      beatId: 'b2',
      simId: 'shm-sim',
      title: '弹簧振子',
      renderer: 'canvas',
      htmlBundle: '<canvas></canvas>',
      controls: [{ kind: 'slider', name: 'k', label: '劲度系数', min: 1, max: 10, step: 0.5, default_value: 4.0 }],
    })
    ctx.course.speakBeat(mainSession, {
      beatId: 'b2',
      spokenScript: '第二步我们结合代码和仿真观察角频率。',
      syncTarget: { pane: 'code', codeLines: [3] },
    })

    const projected = ctx.sessionProjections.getProjections(mainSession).values.course
    expect(projected?.beatFrames).toHaveLength(2)
    expect(projected?.beatFrames[0]).toMatchObject({
      beatSeq: 1,
      beatId: 'b1',
      activePane: 'math',
      mathStepIds: ['s1'],
      highlightedMathStepId: 's1',
      codeActiveFilePath: null,
      simId: null,
    })
    expect(projected?.beatFrames[1]).toMatchObject({
      beatSeq: 2,
      beatId: 'b2',
      activePane: 'code',
      mathStepIds: ['s1', 's2'],
      highlightedMathStepId: 's2',
      codeActiveFilePath: 'shm.py',
      codeFileRevisions: { 'shm.py': 1 },
      codeHighlightLines: [3],
      simId: 'shm-sim',
      simMountRevision: 1,
      simParams: { k: 4.0 },
    })

    // Backward-compatibility: legacy persisted state without beatFrames parses cleanly with beatFrames = []
    const legacyState = { ...createInitialCourseState() } as Record<string, unknown>
    delete legacyState.beatFrames
    const parsed = courseStateSchema.parse(legacyState)
    expect(parsed.beatFrames).toEqual([])
  })

  it('resolves isolated textToSpeech via ownerCtx when courseRemote is invoked from the root context', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)

    // Mirrors `course-bundle/cordis.patch.yml` (`isolate: { textToSpeech: true }`).
    const isolated = ctx.isolate('textToSpeech')
    await isolated.plugin(TextToSpeech, { defaultProvider: 'isolated-tts' })
    const provider: SynthesisProvider = {
      info: {
        id: brandString<SynthesisProviderId>('isolated-tts'),
        name: 'Isolated TTS',
        location: 'cloud',
        audio: { encoding: 'pcm-s16le', sampleRate: 24_000 },
        maxCharacters: 1000,
        voices: ['stella'],
      },
      availability: {
        snapshot: () => ({ phase: 'ready' }),
        subscribe: () => () => {},
      },
      async *synthesize() {
        yield Buffer.alloc(9_600)
      },
    }
    const disposeProvider = isolated.textToSpeech.register(provider)
    onTestFinished(() => disposeProvider())
    await isolated.plugin(CourseService)

    expect(ctx.get('textToSpeech')).toBeUndefined()

    const mainId = SessionId('course-isolated-tts-1')
    const mainData = await ctx.sessionData.create(mainId)
    const mainSession = (ctx.sessions as SessionStore).prepare(mainData, { mode: 'create' })
    ctx.sessions.enter(mainSession)
    ctx.sessions.announce(mainSession)

    ctx.course.startPlanning(mainSession, { topic: '孤立语音测试' })
    ctx.course.commitOutline(mainSession, { courseId: 'c-iso', title: '孤立语音测试', beatsCount: 1 })
    ctx.course.speakBeat(mainSession, { beatId: 'b1', spokenScript: '这是一段通过隔离语音服务合成的讲稿。' })

    // Invoking via root `ctx.courseRemote` rebinds `this.ctx` to root (as Gateway does).
    const statusAbort = new AbortController()
    const statuses: unknown[] = []
    for await (const status of ctx.courseRemote.followTtsStatus(statusAbort.signal)) {
      statuses.push(status)
      statusAbort.abort()
      break
    }
    expect(statuses).toEqual([{
      state: 'ready',
      synthesis: { voices: ['stella'], voice: 'stella', sampleRate: 24_000 },
    }])

    const frames: { pcm: string; sampleRate: number }[] = []
    for await (const frame of ctx.courseRemote.synthesizeBeat(
      { sessionId: mainId, beatId: 'b1' },
      new AbortController().signal,
    )) {
      frames.push(frame)
    }
    expect(frames).toHaveLength(1)
    expect(frames[0]?.sampleRate).toBe(24_000)
    expect(Buffer.from(frames[0]?.pcm ?? '', 'base64').byteLength).toBe(9_600)
  })

  it('rejects non-owner principals on privileged course Remote methods', async () => {
    const { ctx, mainId } = await setupRemoteHost()
    const signal = new AbortController().signal
    const asPrincipal = (principal: Principal) => ctx.extend({
      invocation: {
        request: { namespace: 'course', method: 'runLabCode', args: {} },
        service: 'courseRemote',
        peer: {
          id: 'course-viewer-peer' as PeerId,
          ctx,
          principal,
          interactions: 'answer',
          signal,
          dispose: async () => {},
        },
        signal,
        uplink: <In>(): AsyncIterable<In> => ({
          [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }),
        }),
      } satisfies RemoteInvocation,
    }).courseRemote
    const ownerRemote = asPrincipal({ kind: 'owner' })
    expect(await ownerRemote.getBrainSnapshot()).toBeDefined()
    const viewerRemote = asPrincipal({ kind: 'course-test-viewer', viewer: 'student-2' })
    await expectRemoteError(
      viewerRemote.runLabCode(
        { sessionId: mainId, filePath: 'a.py', language: 'python', content: 'print(1)' },
        signal,
      ),
      'course/owner-only',
    )
    await expectRemoteError(
      viewerRemote.scheduleReview({ dailyTime: '20:00' }, signal),
      'course/owner-only',
    )
    await expectRemoteError(
      viewerRemote.getBrainSnapshot(),
      'course/owner-only',
    )
    await expectRemoteError(
      viewerRemote.startCourse({ sessionId: mainId, topic: 'Bypass' }),
      'course/owner-only',
    )
  })
})
