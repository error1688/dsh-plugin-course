import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentFactory, AgentHandle, Inbox, Model } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { checkSessionLog, SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { CheckSessionLogResult, Session, SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import { ArraySessionData, buildForkCreation, SessionDataService } from '@deepseek-ai/dsh-session-data'
import type { SessionData, SessionDataCreateOptions, SessionForkOptions } from '@deepseek-ai/dsh-session-data'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import CourseService, {
  buildCourseQaForkSeed,
  CourseError,
  createInitialCourseState,
  selectCourseForkBoundary,
  serializeQaAnchorContext,
  transitionCourseState,
} from '../src/index.ts'
import type { CourseState } from '../src/index.ts'

/** Array-backed SessionData wired to {@link MemoryTestSessionDataService} so `readonlyView().fork()` runs real `buildForkCreation`. */
class ForkableArraySessionData extends ArraySessionData {
  constructor(
    log: CheckSessionLogResult,
    private readonly service: MemoryTestSessionDataService,
  ) {
    super(log)
  }

  override async fork(childId: SessionId, options: SessionForkOptions): Promise<SessionData> {
    const created = buildForkCreation(this, childId, options)
    return this.service.create(created.header, created.options)
  }
}

/** Minimal in-memory `SessionDataService` enabling real `ReadonlySessionData.fork(...)` in tests. */
class MemoryTestSessionDataService extends SessionDataService {
  private readonly records = new Map<SessionId, SessionData>()

  protected override async createData(
    header: SessionHeader,
    options: SessionDataCreateOptions,
  ): Promise<SessionData> {
    const log = checkSessionLog(
      header.id,
      header,
      options.seed,
      options.inheritedEventCount,
      'snapshot',
    )
    const data = new ForkableArraySessionData(log, this)
    this.records.set(header.id, data)
    return data
  }

  override async open(): Promise<never> {
    throw new Error('open not used in fork test')
  }
}

function makeStubAgent(
  ctx: Context,
  session: Session,
  status: 'idle' | 'running' = 'idle',
) {
  const cancel = vi.fn<Agent['cancel']>()
  const followup = vi.fn<Agent['followup']>()
  const inject = vi.fn<Agent['inject']>()
  const inboxClear = vi.fn<Inbox['clear']>()
  const model: Model = { current: () => undefined, select: () => {} }
  const inbox: Inbox = {
    nextTurn: [],
    nextStep: [],
    clear: inboxClear,
    append: () => {},
    prepend: () => {},
    replace: () => false,
    remove: () => false,
    splice: () => [],
  }
  const agent: Agent = {
    id: session.id,
    options: {},
    session,
    model,
    inbox,
    status,
    ctx,
    cancel,
    whenIdle: () => Promise.resolve(),
    followup,
    steer: () => {},
    inject,
    send: () => {},
    runMaintenance: task => task(new AbortController().signal),
  }
  return { agent, cancel, followup, inject, inboxClear }
}

describe('Phase 3 Step 2: Raise-hand -> Session Fork Q&A -> Resume main course', () => {
  it('enforces QA state transitions, rejects illegal transitions, and restores full resumeCursor', () => {
    const idle = createInitialCourseState()
    const qaId = SessionId('qa-child-1')

    // Illegal transitions fail loud
    expect(() => transitionCourseState(idle, {
      type: 'RAISE_HAND',
      qaSessionId: qaId,
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    })).toThrow(CourseError)

    const planning = transitionCourseState(idle, { type: 'START_PLANNING', topic: '单摆' }).state
    expect(() => transitionCourseState(planning, {
      type: 'RAISE_HAND',
      qaSessionId: qaId,
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    })).toThrow(CourseError)

    let state: CourseState = transitionCourseState(planning, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c-pendulum',
      title: '单摆与简谐振动',
      beatsCount: 3,
    }).state

    // Illegal RESUME_FROM_QA and UPDATE_QA_STATUS while in TEACHING
    expect(() => transitionCourseState(state, { type: 'RESUME_FROM_QA', qaSessionId: qaId })).toThrow(CourseError)
    expect(() => transitionCourseState(state, {
      type: 'UPDATE_QA_STATUS',
      qaSessionId: qaId,
      answerStatus: 'completed',
    })).toThrow(CourseError)

    // Populate math, code, sim, and beat before raising hand
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: '\\omega_0=\\sqrt{g/L}', label: '角频率' },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: { beatId: 'b1', filePath: 'p.py', language: 'python', mode: 'replace', fullContent: 'L = 1.0\ng = 9.81' },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_mount_sim',
      payload: {
        beatId: 'b1',
        simId: 'pendulum-sim',
        title: '单摆仿真',
        renderer: 'canvas',
        htmlBundle: '<canvas></canvas>',
        controls: [{ kind: 'slider', name: 'length', label: '摆长', min: 0.5, max: 3, step: 0.1, default_value: 1.0 }],
      },
    }).state
    state = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '我们通过角频率公式读出单摆周期。',
      syncTarget: { pane: 'sim', simId: 'pendulum-sim' },
    }).state

    // Raise hand with live client slider snapshot { length: 2.6 }
    const paused = transitionCourseState(state, {
      type: 'RAISE_HAND',
      qaSessionId: qaId,
      anchor: { pane: 'math', refId: 's1' },
      question: '为什么和质量无关？',
      serializedContext: 'context-block',
      simParamsSnapshot: { length: 2.6 },
      audioOffsetMs: 1200,
    }).state
    expect(paused.phase).toBe('PAUSED_QA')
    expect(paused.activeQa?.answerStatus).toBe('streaming')
    expect(paused.activeQa?.resumeCursor).toEqual({
      returnState: 'TEACHING',
      beatId: 'b1',
      activePane: 'sim',
      mathStepId: 's1',
      codeFilePath: 'p.py',
      codeRevision: 1,
      simParams: { length: 2.6 },
      audioOffsetMs: 1200,
    })

    // Nested RAISE_HAND while already PAUSED_QA must be rejected
    expect(() => transitionCourseState(paused, {
      type: 'RAISE_HAND',
      qaSessionId: SessionId('qa-child-2'),
      anchor: { pane: 'code' },
      audioOffsetMs: 0,
    })).toThrow(CourseError)

    // Update QA stream status -> completed
    const answered = transitionCourseState(paused, {
      type: 'UPDATE_QA_STATUS',
      qaSessionId: qaId,
      answerStatus: 'completed',
      answerText: '重力与惯性质量在方程两边消去。',
    }).state
    expect(answered.phase).toBe('PAUSED_QA')
    expect(answered.activeQa?.answerStatus).toBe('completed')
    expect(answered.activeQa?.answerText).toContain('惯性质量')

    // Resume from QA restores TEACHING + cursor (activePane, mathStepId, codeFilePath, simParams)
    const resumed = transitionCourseState(answered, { type: 'RESUME_FROM_QA', qaSessionId: qaId }).state
    expect(resumed.phase).toBe('TEACHING')
    expect(resumed.activeQa).toBeNull()
    expect(resumed.activePane).toBe('sim')
    expect(resumed.math.highlightedStepId).toBe('s1')
    expect(resumed.code.activeFilePath).toBe('p.py')
    expect(resumed.sim?.params).toEqual({ length: 2.6 })
  })

  it('serializes all three circled anchor types (math step, code line range, sim parameter snapshot)', () => {
    const stage = {
      mathSteps: [
        { stepId: 'step-1', beatId: 'b1', latex: '\\ddot{\\theta}+\\frac{g}{L}\\sin\\theta=0', label: '原始方程', displayMode: true, derivedFrom: [] },
        { stepId: 'step-2', beatId: 'b1', latex: '\\ddot{\\theta}+\\frac{g}{L}\\theta=0', label: '小角近似', displayMode: true, derivedFrom: ['step-1'] },
      ],
      highlightedMathStepId: 'step-2',
      codeFiles: {
        'pendulum.py': {
          filePath: 'pendulum.py',
          language: 'python',
          content: ['G = 9.81', 'L = 1.0', 'alpha = -(G / L) * math.sin(th)', 'om += alpha * dt', 'th += om * dt'].join('\n'),
          revision: 2,
          highlightLines: [3, 4],
          lastAnnotations: [],
          runOutput: { command: 'python3 pendulum.py', stdout: 'T=2.015s\n', stderr: '', exit_code: 0 },
        },
      },
      activeCodeFile: 'pendulum.py',
      sim: {
        simId: 'pendulum-sim',
        beatId: 'b2',
        title: '单摆动力学仿真',
        renderer: 'canvas' as const,
        htmlBundle: '<canvas></canvas>',
        controls: [
          { kind: 'slider' as const, name: 'length', label: '摆长 L', unit: 'm', min: 0.5, max: 3, step: 0.1, default_value: 1.0 },
          { kind: 'toggle' as const, name: 'showVectors', label: '显示矢量', default_value: true },
        ],
        params: { length: 1.0, showVectors: true },
        autoPlay: true,
        aspectRatio: '16:9' as const,
        mountRevision: 1,
      },
      simParams: { length: 2.4, showVectors: false },
      beatId: 'b2',
      spokenScript: '拖动摆长观察周期变化。',
    }

    // 1. Math Board anchor
    const mathCtx = serializeQaAnchorContext(stage, { pane: 'math', refId: 'step-2' })
    expect(mathCtx.pane).toBe('math')
    expect(mathCtx.promptBlock).toContain('step-2')
    expect(mathCtx.promptBlock).toContain('小角近似')
    expect(mathCtx.promptBlock).toContain('\\ddot{\\theta}+\\frac{g}{L}\\theta=0')
    expect(mathCtx.promptBlock).toContain('推导来源：step-1')

    // 2. Code Stage anchor
    const codeCtx = serializeQaAnchorContext(stage, { pane: 'code', refId: 'pendulum.py', lines: [3, 4] }, '为什么先更新 om？')
    expect(codeCtx.pane).toBe('code')
    expect(codeCtx.promptBlock).toContain('pendulum.py')
    expect(codeCtx.promptBlock).toContain('L3-L4')
    expect(codeCtx.promptBlock).toContain('> 3 | alpha = -(G / L) * math.sin(th)')
    expect(codeCtx.promptBlock).toContain('> 4 | om += alpha * dt')
    expect(codeCtx.promptBlock).toContain('T=2.015s')
    expect(codeCtx.promptBlock).toContain('为什么先更新 om？')

    // 3. Sim Stage anchor
    const simCtx = serializeQaAnchorContext(stage, { pane: 'sim', refId: 'pendulum-sim', excerpt: 'periodS=3.108' })
    expect(simCtx.pane).toBe('sim')
    expect(simCtx.promptBlock).toContain('pendulum-sim')
    expect(simCtx.promptBlock).toContain('摆长 L(length)=2.4m')
    expect(simCtx.promptBlock).toContain('显示矢量(showVectors)=false')
    expect(simCtx.promptBlock).toContain('periodS=3.108')
  })

  it('constructs a real buildForkSeed with inherited cut + forked open-turn closers and runs full CourseService raiseHand -> fork -> resumeFromQa without polluting main timeline', async () => {
    // 1. Verify buildCourseQaForkSeed directly on an open turn
    const sampleEvents: SessionEvent[] = [
      { type: 'turn/start', seq: SessionSeq(0), time: 100, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: SessionSeq(1),
        time: 101,
        data: createUserMessage({ content: [{ type: 'text', text: '讲一下单摆' }], source: { kind: 'user' } }),
        surfaceOp: 'append',
      },
    ]
    const boundary = selectCourseForkBoundary(sampleEvents)
    expect(boundary).toBe(SessionSeq(1))
    const seed = buildCourseQaForkSeed(sampleEvents, boundary!)
    expect(seed[2]).toMatchObject({ type: 'session/end-seed', data: { inherited: true } })
    expect(seed.some(ev => ev.type === 'turn/end' && ev.data.reason.kind === 'forked')).toBe(true)

    // 2. Full Host Cordis integration using real ReadonlySessionData.fork + ctx.agents.createFromData
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CourseService)

    // Wire a test AgentFactory whose createFromData constructs a live child Session + runs setup()
    const createdChildren: {
      readonly session: Session
      readonly followup: ReturnType<typeof vi.fn>
      readonly inboxClear: ReturnType<typeof vi.fn>
    }[] = []
    const testFactory: AgentFactory = {
      async createAgent() { throw new Error('unexpected createAgent') },
      async resume() { throw new Error('unexpected resume') },
      async createFromData(ownerCtx, data, options): Promise<AgentHandle> {
        const childSession = (ctx.sessions as SessionStore).prepare(data, { mode: options.mode })
        const leaveSession = ctx.sessions.enter(childSession)
        ctx.sessions.announce(childSession)
        const child = makeStubAgent(ownerCtx, childSession, 'idle')
        await options.setup?.(ownerCtx, child.agent)
        const leaveAgent = ctx.agents.enter(child.agent)
        createdChildren.push({ session: childSession, followup: child.followup, inboxClear: child.inboxClear })
        return {
          agent: child.agent,
          async dispose() {
            leaveAgent()
            leaveSession()
          },
        }
      },
    }
    ctx.agents.setFactory(testFactory)

    // Create a main course Session backed by MemoryTestSessionDataService so readonlyView().fork() uses real buildForkCreation
    const mainId = SessionId('course-main-fork-test')
    const mainData = await ctx.sessionData.create(mainId)

    const mainSession = (ctx.sessions as SessionStore).prepare(mainData, { mode: 'create' })
    ctx.sessions.enter(mainSession)
    ctx.sessions.announce(mainSession)

    const mainAgent = makeStubAgent(ctx, mainSession, 'running')
    ctx.agents.enter(mainAgent.agent)

    ctx.course.startPlanning(mainSession, { topic: '简谐振动与单摆' })
    ctx.course.commitOutline(mainSession, { courseId: 'c-1', title: '单摆动力学', beatsCount: 3 })
    ctx.course.applyCodePatch(mainSession, {
      beatId: 'b1',
      filePath: 'pendulum.py',
      language: 'python',
      mode: 'replace',
      fullContent: 'G = 9.81\nL = 1.0\nomega = 0.0',
    })
    ctx.course.mountSim(mainSession, {
      beatId: 'b1',
      simId: 'pendulum-sim',
      title: '单摆仿真',
      renderer: 'canvas',
      htmlBundle: '<canvas></canvas>',
      controls: [{ kind: 'slider', name: 'length', label: '摆长', unit: 'm', min: 0.5, max: 3.0, step: 0.1, default_value: 1.0 }],
    })
    ctx.course.speakBeat(mainSession, {
      beatId: 'b1',
      spokenScript: '我们先建立单摆数值积分的初始变量。',
      syncTarget: { pane: 'code', codeLines: [1, 2] },
    })

    // Raise hand WITHOUT explicit qaSessionId -> triggers real forkCourseQaSession
    const raised = await ctx.course.raiseHand(mainSession, {
      anchor: { pane: 'code', refId: 'pendulum.py', lines: [2, 3] },
      question: '为什么要单独保存角速度 omega？',
      simParamsSnapshot: { length: 2.2 },
      audioOffsetMs: 850,
    })

    expect(raised.nextPhase).toBe('PAUSED_QA')
    expect(mainAgent.cancel).toHaveBeenCalledWith({ kind: 'hook', reason: 'course-paused-qa' }, { keepInbox: true })
    expect(createdChildren).toHaveLength(1)

    const child = createdChildren[0]!
    expect(child.session.header.origin).toBe('side')
    expect(child.session.header.isSeeded).toBe(true)
    expect(child.session.header.parentSession).toBe(mainId)
    expect(child.inboxClear).toHaveBeenCalledTimes(1)
    expect(child.followup).toHaveBeenCalledTimes(1)

    // Verify child session received circled code context as its first question
    const injectedMsg = child.followup.mock.calls[0]?.[0] as { content: readonly { type: string; text?: string }[] }
    const promptText = injectedMsg.content[0]?.text ?? ''
    expect(promptText).toContain('pendulum.py')
    expect(promptText).toContain('L2-L3')
    expect(promptText).toContain('为什么要单独保存角速度 omega？')

    // Verify forked child session clears parent PAUSED_QA lock in its own course projection
    expect(ctx.course.getState(child.session).phase).toBe('IDLE')
    expect(ctx.course.getState(child.session).activeQa).toBeNull()

    // Verify main session projection exposes activeQa (qaSessionId, question, answerStatus, resumeCursor)
    const qaId = raised.state.activeQa!.qaSessionId
    const projectedPaused = ctx.sessionProjections.snapshot(mainSession).values.course
    expect(projectedPaused?.phase).toBe('PAUSED_QA')
    expect(projectedPaused?.activeQa?.qaSessionId).toBe(qaId)
    expect(projectedPaused?.activeQa?.question).toBe('为什么要单独保存角速度 omega？')
    expect(projectedPaused?.activeQa?.answerStatus).toBe('streaming')

    // Stream answer completion into QA status, and write an isolated QA message ONLY inside childSession
    await ctx.course.updateQaAnswerStatus(mainSession, {
      qaSessionId: qaId,
      answerStatus: 'completed',
      answerText: '二阶常微分方程需要拆成角度和角速度两个一阶状态量。',
    })
    child.session.append(
      'user/message',
      createUserMessage({ content: [{ type: 'text', text: '子会话专属追问内容-ISOLATED_QA_ONLY' }], source: { kind: 'user' } }),
      { surfaceOp: 'append' },
    )

    // Return to main class -> PAUSED_QA -> TEACHING, cursor restored, child QA dialogue never enters main timeline
    const resumed = await ctx.course.resumeFromQa(mainSession, { qaSessionId: qaId })
    expect(resumed.nextPhase).toBe('TEACHING')
    expect(resumed.state.activeQa).toBeNull()
    expect(resumed.state.sim?.params).toEqual({ length: 2.2 })
    expect(resumed.state.activePane).toBe('code')

    const mainEvents = await mainSession.readEvents()
    expect(JSON.stringify(mainEvents)).not.toContain('ISOLATED_QA_ONLY')
  })
})
