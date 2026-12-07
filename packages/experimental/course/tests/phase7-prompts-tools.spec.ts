import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentFactory, AgentHandle, CreateAgentFromDataOptions, Inbox, Model, ModelSelection } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import { buildSessionHeader, checkSessionLog, SessionId } from '@deepseek-ai/dsh-session'
import type { CheckSessionLogResult, Session, SessionHeader } from '@deepseek-ai/dsh-session'
import { ArraySessionData, buildForkCreation, SessionDataService } from '@deepseek-ai/dsh-session-data'
import type { SessionData, SessionDataCreateOptions, SessionForkOptions } from '@deepseek-ai/dsh-session-data'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import CourseService, {
  collectConsecutiveVisualAdvisories,
  collectSimBundleAdvisories,
  collectSpokenScriptAdvisories,
  COURSE_LIFECYCLE_TOOL_NAMES,
  COURSE_PROMPT_SECTION_NAME,
  COURSE_QA_TUTOR_SECTION_NAME,
  COURSE_SKILL_NAME,
  COURSE_TEACHING_TOOL_NAMES,
  COURSE_TOOL_NAMES,
  loadCourseSkillMarkdown,
  renderCoursePhasePrompt,
  validateSimHtmlBundleProtocol,
} from '../src/index.ts'

const testSignal = new AbortController().signal
let callSeq = 0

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

class MemoryTestSessionDataService extends SessionDataService {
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
    return new ForkableArraySessionData(log, this)
  }

  override async open(): Promise<never> {
    throw new Error('open not used in phase7 tests')
  }
}

function makeStubAgent(ctx: Context, session: Session, initialSelection?: ModelSelection) {
  let selected: ModelSelection | undefined = initialSelection
  const select = vi.fn<Model['select']>((next) => {
    selected = next
  })
  const model: Model = {
    current: () => selected,
    select,
  }
  const inbox: Inbox = {
    nextTurn: [],
    nextStep: [],
    clear: vi.fn(),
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
    status: 'idle',
    ctx,
    cancel: vi.fn(),
    whenIdle: () => Promise.resolve(),
    followup: vi.fn(),
    steer: () => {},
    inject: vi.fn(),
    send: () => {},
    runMaintenance: task => task(new AbortController().signal),
  }
  return { agent, select }
}

async function setupContext() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(MemoryTestSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(SkillRegistry)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  const courseFiber = await ctx.plugin(CourseService)
  return { ctx, courseFiber }
}

async function createSessionAndAgent(ctx: Context, rawId: string, origin?: SessionHeader['origin']) {
  const id = SessionId(rawId)
  const header = origin === undefined ? buildSessionHeader(id) : buildSessionHeader(id, { origin })
  const data = await ctx.sessionData.create(id, {
    ...(header.origin === undefined ? {} : { origin: header.origin }),
  })
  const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  const { agent } = makeStubAgent(ctx, session)
  return { session, agent }
}

function invokeTool(ctx: Context, name: string, args: unknown, agent?: Agent) {
  return executeToolFixture(ctx, {
    signal: testSignal,
    callId: brandString<ToolCallId>(`phase7-call-${++callSeq}`),
    name,
    arguments: args,
    ...(agent === undefined ? {} : { agent }),
  })
}

async function assemblePrompt(ctx: Context, agent: Agent) {
  const sp = ctx.get('systemPrompt')
  if (sp === undefined) throw new Error('systemPrompt service unavailable')
  const assembled = await sp.assemble({ agent })
  return {
    sections: assembled.sections,
    updates: assembled.systemUpdates(false),
    text: assembled.sections.map(section => section.text).filter(Boolean).join('\n\n'),
  }
}

describe('Phase 7 Round 1: lifecycle tools, phase prompts, skill, sim check, and Q&A fork wiring', () => {
  it('gates course_start_planning, course_commit_outline, and course_complete strictly by CoursePhase', async () => {
    const { ctx } = await setupContext()
    const { session, agent } = await createSessionAndAgent(ctx, 'phase7-lifecycle')

    expect(COURSE_TOOL_NAMES).toEqual([
      ...COURSE_LIFECYCLE_TOOL_NAMES,
      ...COURSE_TEACHING_TOOL_NAMES,
    ])
    expect(ctx.tools.getAll().map(tool => tool.name).sort()).toEqual([...COURSE_TOOL_NAMES].sort())

    // IDLE rejects course_commit_outline and course_complete
    const commitInIdle = await invokeTool(ctx, 'course_commit_outline', {
      title: '牛顿第二定律',
      beats_count: 3,
    }, agent)
    expect(commitInIdle.isError).toBe(true)
    if (commitInIdle.isError) expect(commitInIdle.error.info?.code).toBe('COURSE_TOOL_FORBIDDEN_IN_STATE')

    const completeInIdle = await invokeTool(ctx, 'course_complete', { summary: '完结' }, agent)
    expect(completeInIdle.isError).toBe(true)
    if (completeInIdle.isError) expect(completeInIdle.error.info?.code).toBe('COURSE_TOOL_FORBIDDEN_IN_STATE')

    // Invalid planned_beats_count rejected before transition
    const badStart = await invokeTool(ctx, 'course_start_planning', {
      topic: '简谐振动',
      planned_beats_count: 0,
    }, agent)
    expect(badStart.isError).toBe(true)
    if (badStart.isError) expect(badStart.error.info?.code).toBe('COURSE_INVALID_INPUT')
    expect(ctx.course.getState(session).phase).toBe('IDLE')

    // IDLE -> PLANNING via course_start_planning
    const started = await invokeTool(ctx, 'course_start_planning', {
      topic: '简谐振动',
      outline_goal: '掌握胡克定律、相位图和周期公式',
      target_level: 'high-school',
      planned_beats_count: 4,
    }, agent)
    expect(started.isError).toBe(false)
    if (!started.isError) {
      expect(started.value).toEqual({
        ok: true,
        state: 'PLANNING',
        topic: '简谐振动',
        planned_beats_count: 4,
      })
    }
    expect(ctx.course.getState(session)).toMatchObject({
      phase: 'PLANNING',
      planningTopic: '简谐振动',
      planningGoal: '掌握胡克定律、相位图和周期公式',
      planningTargetLevel: 'high-school',
      planningBeatsCount: 4,
    })

    // PLANNING rejects duplicate course_start_planning, course_complete, and teaching tools
    const startAgain = await invokeTool(ctx, 'course_start_planning', { topic: '重复开始' }, agent)
    expect(startAgain.isError).toBe(true)
    if (startAgain.isError) expect(startAgain.error.info?.code).toBe('COURSE_TOOL_FORBIDDEN_IN_STATE')

    const completeInPlanning = await invokeTool(ctx, 'course_complete', { summary: '过早结课' }, agent)
    expect(completeInPlanning.isError).toBe(true)
    if (completeInPlanning.isError) expect(completeInPlanning.error.info?.code).toBe('COURSE_TOOL_FORBIDDEN_IN_STATE')

    // PLANNING -> TEACHING via course_commit_outline
    const committed = await invokeTool(ctx, 'course_commit_outline', {
      title: '弹簧振子的简谐振动',
      beats_count: 4,
      verified_artifacts: [
        { kind: 'math', label: 'omega-formula', summary: 'verified with sympy' },
        { kind: 'code', label: 'shm.py', summary: 'ran python3 shm.py exit=0' },
        { kind: 'sim', label: 'shm-canvas', summary: 'verified dsh-course-sim/v1 handshake' },
      ],
    }, agent)
    expect(committed.isError).toBe(false)
    if (!committed.isError) {
      expect(committed.value).toMatchObject({
        ok: true,
        state: 'TEACHING',
        title: '弹簧振子的简谐振动',
        beats_count: 4,
        verified_artifacts_count: 3,
      })
      const val = committed.value
      const courseId = typeof val === 'object' && val !== null && !Array.isArray(val) ? val['course_id'] : undefined
      expect(typeof courseId === 'string' ? courseId : '').toMatch(/^course-/)
    }

    // TEACHING unlocks teaching tools and rejects start_planning / commit_outline
    const commitAgain = await invokeTool(ctx, 'course_commit_outline', {
      title: '重复提交',
      beats_count: 2,
    }, agent)
    expect(commitAgain.isError).toBe(true)
    if (commitAgain.isError) expect(commitAgain.error.info?.code).toBe('COURSE_TOOL_FORBIDDEN_IN_STATE')

    const mathOk = await invokeTool(ctx, 'math_append_step', {
      beat_id: 'b1',
      step_id: 's1',
      latex: 'T = 2\\pi\\sqrt{\\frac{m}{k}}',
    }, agent)
    expect(mathOk.isError).toBe(false)

    // TEACHING -> CHECKPOINT blocks course_complete until settled
    const cp = await invokeTool(ctx, 'checkpoint_prompt', {
      beat_id: 'b1',
      checkpoint_id: 'cp-1',
      kind: 'short_answer',
      question: '周期与质量 m 成什么关系？',
      allow_skip: true,
    }, agent)
    expect(cp.isError).toBe(false)

    const completeInCheckpoint = await invokeTool(ctx, 'course_complete', { summary: '卡在检查点' }, agent)
    expect(completeInCheckpoint.isError).toBe(true)
    if (completeInCheckpoint.isError) expect(completeInCheckpoint.error.info?.code).toBe('COURSE_TOOL_FORBIDDEN_IN_STATE')

    await ctx.course.skipCheckpoint(session, { checkpointId: 'cp-1' })

    // Empty summary rejected; valid summary transitions TEACHING -> IDLE
    const blankComplete = await invokeTool(ctx, 'course_complete', { summary: '   ' }, agent)
    expect(blankComplete.isError).toBe(true)
    if (blankComplete.isError) expect(blankComplete.error.info?.code).toBe('COURSE_INVALID_INPUT')

    const completed = await invokeTool(ctx, 'course_complete', {
      summary: '完成了弹簧振子周期公式、欧拉-克罗默积分与相位仿真。',
    }, agent)
    expect(completed.isError).toBe(false)
    if (!completed.isError) {
      expect(completed.value).toEqual({
        ok: true,
        state: 'IDLE',
        summary: '完成了弹簧振子周期公式、欧拉-克罗默积分与相位仿真。',
      })
    }
    expect(ctx.course.getState(session).phase).toBe('IDLE')
    expect(ctx.course.getState(session).lastSummary).toContain('相位仿真')

    // Side sessions are strictly forbidden from calling even course_start_planning
    const side = await createSessionAndAgent(ctx, 'phase7-side-session', 'side')
    const sideStart = await invokeTool(ctx, 'course_start_planning', { topic: '非法开启' }, side.agent)
    expect(sideStart.isError).toBe(true)
    if (sideStart.isError) expect(sideStart.error.info?.code).toBe('COURSE_TOOL_FORBIDDEN_IN_STATE')
  })

  it('validates dsh-course-sim/v1 and INIT_ACK in stage_mount_sim with actionable self-correction errors', async () => {
    const { ctx } = await setupContext()
    const { session, agent } = await createSessionAndAgent(ctx, 'phase7-sim-check')
    ctx.course.startPlanning(session, { topic: '波的叠加' })
    ctx.course.commitOutline(session, { courseId: 'c-wave', title: '波的叠加', beatsCount: 2 })

    // Missing both keywords
    const missingBoth = await invokeTool(ctx, 'stage_mount_sim', {
      beat_id: 'b1',
      sim_id: 'wave-sim',
      title: '波动仿真',
      renderer: 'canvas',
      html_bundle: '<canvas id="stage"></canvas><script>console.log(1)</script>',
      controls: [{ kind: 'slider', name: 'freq', label: '频率', min: 1, max: 5, step: 0.5, default_value: 2 }],
    }, agent)
    expect(missingBoth.isError).toBe(true)
    if (missingBoth.isError) {
      expect(missingBoth.error.info?.code).toBe('COURSE_INVALID_INPUT')
      expect(missingBoth.error.message).toContain('dsh-course-sim/v1')
      expect(missingBoth.error.message).toContain('INIT_ACK')
      expect(missingBoth.error.message).toContain('HOST_INIT')
      expect(missingBoth.error.message).toContain('SIM_INIT_ACK')
    }

    // Missing only INIT_ACK
    const missingAck = validateSimHtmlBundleProtocol('<script>const P = "dsh-course-sim/v1"</script>')
    expect(missingAck.ok).toBe(false)
    if (!missingAck.ok) expect(missingAck.missing).toEqual(['INIT_ACK'])

    // Missing only protocol
    const missingProtocol = validateSimHtmlBundleProtocol('<script>send("SIM_INIT_ACK")</script>')
    expect(missingProtocol.ok).toBe(false)
    if (!missingProtocol.ok) expect(missingProtocol.missing).toEqual(['dsh-course-sim/v1'])

    // Extract HTML template from bundled skill and mount it through stage_mount_sim
    const { skill } = loadCourseSkillMarkdown()
    const htmlMatch = /```html\n([\s\S]*?)\n```/.exec(skill.content)
    expect(htmlMatch).not.toBeNull()
    const templateHtml = htmlMatch![1]!
    expect(validateSimHtmlBundleProtocol(templateHtml)).toEqual({ ok: true })

    const mounted = await invokeTool(ctx, 'stage_mount_sim', {
      beat_id: 'b1',
      sim_id: 'wave-sim',
      title: '波动仿真',
      renderer: 'canvas',
      html_bundle: templateHtml,
      controls: [
        { kind: 'slider', name: 'amplitude', label: '振幅', min: 0.2, max: 2, step: 0.1, default_value: 1 },
        { kind: 'slider', name: 'frequency', label: '频率', min: 0.5, max: 5, step: 0.5, default_value: 1 },
      ],
    }, agent)
    expect(mounted.isError).toBe(false)
    if (!mounted.isError) {
      expect(mounted.value).toMatchObject({ ok: true, sim_id: 'wave-sim' })
    }
  })

  it('injects zero prompt text in IDLE and phase-specific guidance in PLANNING/TEACHING/CHECKPOINT/PAUSED_QA', async () => {
    const { ctx } = await setupContext()
    const { session, agent } = await createSessionAndAgent(ctx, 'phase7-prompts')

    // IDLE -> zero course prompt injection (zero KV Cache overhead)
    const idleAssembled = await assemblePrompt(ctx, agent)
    expect(idleAssembled.sections.find(s => s.name === COURSE_PROMPT_SECTION_NAME)?.text ?? '').toBe('')
    expect(idleAssembled.text).not.toContain('Course Phase')
    expect(idleAssembled.text).not.toContain('course_')

    // PLANNING
    ctx.course.startPlanning(session, {
      topic: '傅里叶级数',
      outlineGoal: '方波谐波逼近',
      plannedBeatsCount: 5,
    })
    const planningPrompt = (await assemblePrompt(ctx, agent)).text
    expect(planningPrompt).toContain('[Course Phase: PLANNING')
    expect(planningPrompt).toContain('傅里叶级数')
    expect(planningPrompt).toContain('Python')
    expect(planningPrompt).toContain('dsh-course-sim/v1')
    expect(planningPrompt).toContain('course_commit_outline')

    // TEACHING
    ctx.course.commitOutline(session, {
      courseId: 'c-fourier',
      title: '傅里叶级数直观课',
      beatsCount: 5,
    })
    const teachingPrompt = (await assemblePrompt(ctx, agent)).text
    expect(teachingPrompt).toContain('[Course Phase: TEACHING')
    expect(teachingPrompt).toContain('60-150')
    expect(teachingPrompt).toContain('1 to 3 beats per turn')
    expect(teachingPrompt).toContain('speak_beat')
    expect(teachingPrompt).toContain('checkpoint_prompt')
    expect(teachingPrompt).toContain('LaTeX')
    expect(teachingPrompt).toContain('4 KB')
    expect(teachingPrompt).toContain('course_complete')

    // CHECKPOINT
    ctx.course.enterCheckpoint(session, {
      checkpointId: 'cp-f1',
      beatId: 'b1',
      kind: 'short_answer',
      question: '方波包含偶次谐波吗？',
    })
    const checkpointPrompt = (await assemblePrompt(ctx, agent)).text
    expect(checkpointPrompt).toContain('[Course Phase: CHECKPOINT]')
    expect(checkpointPrompt).toContain('cp-f1')

    // PAUSED_QA
    await ctx.course.raiseHand(session, {
      qaSessionId: SessionId('qa-phase-test'),
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    })
    const qaPrompt = (await assemblePrompt(ctx, agent)).text
    expect(qaPrompt).toContain('[Course Phase: PAUSED_QA]')

    // Pure renderer also suppresses main-course guidance on side/subagent sessions
    expect(renderCoursePhasePrompt(ctx.course.getState(session), 'side')).toBe('')
    expect(renderCoursePhasePrompt(ctx.course.getState(session), 'subagent')).toBe('')
  })

  it('registers the bundled interactive-course skill on ctx.skills and cleans it up on fiber disposal', async () => {
    const { ctx, courseFiber } = await setupContext()

    const listed = await ctx.skills.list()
    const summary = listed.find(item => item.name === COURSE_SKILL_NAME)
    expect(summary).toBeDefined()
    expect(summary?.source).toBe('bundled')
    expect(summary?.invocation).toEqual({ modelInvocable: true, userInvocable: true })

    const loaded = await ctx.skills.get(COURSE_SKILL_NAME)
    expect(loaded).toBeDefined()
    expect(loaded?.content).toContain('course_start_planning')
    expect(loaded?.content).toContain('dsh-course-sim/v1')
    expect(loaded?.content).toContain('SIM_INIT_ACK')

    await courseFiber.dispose()
    const afterDispose = await ctx.skills.list()
    expect(afterDispose.find(item => item.name === COURSE_SKILL_NAME)).toBeUndefined()
  })

  it('wires installModelSelection and a scoped Teaching Assistant tutor prompt inside forkCourseQaSession', async () => {
    const { ctx } = await setupContext()

    const createdChildren: {
      readonly agent: Agent
      readonly childCtx: Context
      readonly options: CreateAgentFromDataOptions
    }[] = []

    const testFactory: AgentFactory = {
      async createAgent() { throw new Error('unexpected createAgent') },
      async resume() { throw new Error('unexpected resume') },
      async createFromData(ownerCtx, data, options): Promise<AgentHandle> {
        const childSession = (ctx.sessions as SessionStore).prepare(data, { mode: options.mode })
        const leaveSession = ctx.sessions.enter(childSession)
        ctx.sessions.announce(childSession)
        const childCtx = ownerCtx.extend()
        const child = makeStubAgent(childCtx, childSession)
        await options.setup?.(childCtx, child.agent)
        const leaveAgent = ctx.agents.enter(child.agent)
        createdChildren.push({ agent: child.agent, childCtx, options })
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

    const { session: mainSession, agent: mainAgent } = await createSessionAndAgent(ctx, 'phase7-qa-main')
    const mainRoute: ModelSelection = { provider: 'deepseek-official', model: 'deepseek-chat' }
    mainAgent.model.select(mainRoute)
    mainSession.append('request/header', {
      header: { config: { provider: mainRoute.provider, model: mainRoute.model } },
      reason: 'initial',
    })
    ctx.agents.enter(mainAgent)
    ctx.course.startPlanning(mainSession, { topic: '欧拉公式' })
    ctx.course.commitOutline(mainSession, { courseId: 'c-euler', title: '欧拉公式', beatsCount: 2 })
    ctx.course.applyMathStep(mainSession, {
      beatId: 'b1',
      stepId: 's1',
      latex: 'e^{i\\theta} = \\cos\\theta + i\\sin\\theta',
      label: '欧拉恒等式',
    })

    const raised = await ctx.course.raiseHand(mainSession, {
      anchor: { pane: 'math', refId: 's1' },
      question: '为什么虚指数对应单位圆上的旋转？',
      audioOffsetMs: 500,
    })

    expect(raised.nextPhase).toBe('PAUSED_QA')
    expect(createdChildren).toHaveLength(1)
    const child = createdChildren[0]!

    // 1. Verify parent model selection inherited via agentOptions AND installModelSelection registered on childCtx
    expect(child.options.agentOptions).toEqual({
      provider: 'deepseek-official',
      model: 'deepseek-chat',
    })
    const switchedRoute: ModelSelection = { provider: 'deepseek-official', model: 'deepseek-reasoner' }
    const openingMsg = createUserMessage({
      content: [{ type: 'text', text: '学生提问' }],
      source: { kind: 'course', reason: 'qa-question' },
    })
    const decision = await child.childCtx.waterfall(
      'agent/pre-step',
      {
        agent: child.agent,
        turn: 1,
        step: 1,
        messages: [],
        signal: testSignal,
        modelSelection: switchedRoute,
      },
      async () => ({ kind: 'enter' as const, messages: [openingMsg] }),
    )
    expect(decision.kind).toBe('enter')
    if (decision.kind === 'enter') {
      expect(decision.messages.some(msg => msg.source.kind === 'model-selection')).toBe(true)
    }

    // 2. Verify Teaching Assistant tutor prompt is assembled for the forked child session ONLY
    const childAssembled = await assemblePrompt(child.childCtx, child.agent)
    expect(childAssembled.sections.find(s => s.name === COURSE_QA_TUTOR_SECTION_NAME)?.text).toContain('[Course Q&A Teaching Assistant]')
    expect(childAssembled.sections.find(s => s.name === COURSE_PROMPT_SECTION_NAME)?.text ?? '').toBe('')
    expect(childAssembled.text).toContain('[Course Q&A Teaching Assistant]')
    expect(childAssembled.text).toContain('150-300')
    expect(childAssembled.text).toContain('e^{i\\theta} = \\cos\\theta + i\\sin\\theta')
    expect(childAssembled.text).toContain('NEVER call main-course lifecycle or stage tools')

    // 3. Verify main session does NOT receive the child Q&A tutor prompt
    const mainAssembled = await assemblePrompt(ctx, mainAgent)
    expect(mainAssembled.sections.find(s => s.name === COURSE_QA_TUTOR_SECTION_NAME)?.text ?? '').toBe('')
    expect(mainAssembled.text).not.toContain('[Course Q&A Teaching Assistant]')
  })

  it('emits non-blocking Host advisories for long/bare-ASCII speak_beat, >=2 consecutive visual actions, and >4KB sims', async () => {
    const { ctx } = await setupContext()
    const { session, agent } = await createSessionAndAgent(ctx, 'phase7-soft-advisories')
    ctx.course.startPlanning(session, { topic: '简谐振动' })
    ctx.course.commitOutline(session, { courseId: 'c-adv', title: '简谐振动', beatsCount: 3 })

    // Pure helper checks
    expect(collectSpokenScriptAdvisories('弹簧越硬振动越快，周期只由质量和劲度系数决定，和振幅无关。')).toEqual([])
    expect(collectSimBundleAdvisories(2048)).toEqual([])
    expect(collectSimBundleAdvisories(4097)).toHaveLength(1)
    expect(collectConsecutiveVisualAdvisories(1)).toEqual([])
    expect(collectConsecutiveVisualAdvisories(2)).toHaveLength(1)

    // 1st visual action -> no consecutive-visual advisory
    const math1 = await invokeTool(ctx, 'math_append_step', {
      beat_id: 'b1',
      step_id: 's1',
      latex: 'F = -kx',
    }, agent)
    expect(math1.isError).toBe(false)
    if (!math1.isError) {
      expect(Object.getOwnPropertyDescriptor(math1.value, 'advisories')).toBeUndefined()
    }

    // 2nd consecutive visual action without speak_beat -> succeeds with soft pacing advisory
    const math2 = await invokeTool(ctx, 'math_append_step', {
      beat_id: 'b1',
      step_id: 's2',
      latex: 'm\\ddot{x} = -kx',
    }, agent)
    expect(math2.isError).toBe(false)
    if (!math2.isError) {
      const advisories = typeof math2.value === 'object' && math2.value !== null && !Array.isArray(math2.value)
        ? math2.value['advisories']
        : undefined
      expect(Array.isArray(advisories)).toBe(true)
      const joinedAdvisories = Array.isArray(advisories)
        ? advisories.map(item => (typeof item === 'string' ? item : '')).join('\n')
        : ''
      expect(joinedAdvisories).toContain('2 consecutive visual stage actions')
      const rendered = math2.content.map(block => (block.type === 'text' ? block.text : '')).join('\n')
      expect(rendered).toContain('[Advisory]')
    }

    // speak_beat > 250 chars + bare ASCII variables -> succeeds (non-blocking) with BOTH advisories, and resets visual counter
    const longWithVars = '我们看到角频率 omega 等于根号下 k 除以 m，与振幅 A 无关。'.repeat(9)
    expect(longWithVars.length).toBeGreaterThan(250)
    const speakWarn = await invokeTool(ctx, 'speak_beat', {
      beat_id: 'b1',
      spoken_script: longWithVars,
    }, agent)
    expect(speakWarn.isError).toBe(false)
    if (!speakWarn.isError) {
      const advisories = Object.getOwnPropertyDescriptor(speakWarn.value, 'advisories')?.value as string[]
      expect(advisories).toHaveLength(2)
      expect(advisories[0]).toContain('> 250')
      expect(advisories[1]).toContain('omega')
      expect(advisories[1]).toContain('k')
      expect(advisories[1]).toContain('m')
      expect(advisories[1]).toContain('A')
    }

    // After speak_beat reset, next visual action (<= 4KB sim) has NO advisory
    const smallSim = await invokeTool(ctx, 'stage_mount_sim', {
      beat_id: 'b2',
      sim_id: 'sim-small',
      title: '紧凑仿真',
      renderer: 'canvas',
      html_bundle: '<canvas id="stage"></canvas><script>/* dsh-course-sim/v1 HOST_INIT -> SIM_INIT_ACK */</script>',
      controls: [{ kind: 'slider', name: 'k', label: '劲度系数', min: 1, max: 10, step: 1, default_value: 4 }],
    }, agent)
    expect(smallSim.isError).toBe(false)
    if (!smallSim.isError) {
      expect(Object.getOwnPropertyDescriptor(smallSim.value, 'advisories')).toBeUndefined()
    }

    // Clean concise pure Chinese speak_beat -> NO advisory, resets visual counter
    const speakClean = await invokeTool(ctx, 'speak_beat', {
      beat_id: 'b2',
      spoken_script: '拖动劲度系数滑块，可以直观看到弹簧越硬，振子来回摆动得越快，周期随之缩短。',
    }, agent)
    expect(speakClean.isError).toBe(false)
    if (!speakClean.isError) {
      expect(Object.getOwnPropertyDescriptor(speakClean.value, 'advisories')).toBeUndefined()
    }

    // Oversized > 4KB sim -> succeeds (non-blocking) with 4 KB size advisory
    const bigHtml = `<canvas id="stage"></canvas><script>/* dsh-course-sim/v1 SIM_INIT_ACK ${'a'.repeat(4200)} */</script>`
    const bigSim = await invokeTool(ctx, 'stage_mount_sim', {
      beat_id: 'b3',
      sim_id: 'sim-big',
      title: '大体积仿真',
      renderer: 'canvas',
      html_bundle: bigHtml,
      controls: [{ kind: 'slider', name: 'k', label: '劲度系数', min: 1, max: 10, step: 1, default_value: 4 }],
    }, agent)
    expect(bigSim.isError).toBe(false)
    if (!bigSim.isError) {
      const advisories = Object.getOwnPropertyDescriptor(bigSim.value, 'advisories')?.value as string[]
      expect(advisories).toHaveLength(1)
      expect(advisories[0]).toContain('> 4096 bytes')
    }
  })
})
