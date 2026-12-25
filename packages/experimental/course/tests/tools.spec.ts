import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, Inbox, Model } from '@deepseek-ai/dsh-agent'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import { buildSessionHeader, checkSessionLog, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { Session } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import CourseService from '../src/index.ts'
import { COURSE_STATE_RECORD } from '../src/projection.ts'
import { COURSE_TOOL_NAMES } from '../src/tools.ts'
import { CourseError } from '../src/errors.ts'
import { MemoryTestSessionDataService } from './helpers.ts'

const testSignal = new AbortController().signal
let nextCallSeq = 0

async function setupCourseContext() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  const courseFiber = await ctx.plugin(CourseService)
  return { ctx, courseFiber }
}

function createStubAgent(
  ctx: Context,
  session: Session,
  status: 'idle' | 'running' = 'idle',
) {
  const cancel = vi.fn<Agent['cancel']>()
  const followup = vi.fn<Agent['followup']>()
  const inject = vi.fn<Agent['inject']>()
  const model: Model = {
    current: () => undefined,
    select: () => {},
  }
  const inbox: Inbox = {
    nextTurn: [],
    nextStep: [],
    clear: () => {},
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
    wake: () => {},
    whenIdle: () => Promise.resolve(),
    followup,
    steer: () => {},
    inject,
    send: () => {},
    runMaintenance: task => task(new AbortController().signal),
  }
  return { agent, cancel, followup, inject }
}

function createLiveSession(ctx: Context, rawId: string): { session: Session; agent: Agent; dispose: () => void } {
  const id = SessionId(rawId)
  const log = checkSessionLog(id, buildSessionHeader(id), undefined, undefined, 'snapshot')
  const data = new ArraySessionData(log, ctx.sessionData)
  const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
  const dispose = ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  const { agent } = createStubAgent(ctx, session, 'idle')
  return { session, agent, dispose }
}

function invokeTool(ctx: Context, name: string, args: unknown, agent?: Agent) {
  return executeToolFixture(ctx, {
    signal: testSignal,
    callId: brandString<ToolCallId>(`course-call-${++nextCallSeq}`),
    name,
    arguments: args,
    ...(agent === undefined ? {} : { agent }),
  })
}

describe('@deepseek-ai/dsh-course Cordis plugin & 5 teaching tools', () => {
  it('registers CourseService (ctx.course) and all 5 teaching tools, and cleans up on fiber disposal', async () => {
    const { ctx, courseFiber } = await setupCourseContext()
    expect(ctx.course).toBeInstanceOf(CourseService)

    const registeredNames = ctx.tools.getAll().map(tool => tool.name).sort()
    expect(registeredNames).toEqual([...COURSE_TOOL_NAMES].sort())

    // Verify HMR / unload discipline: disposing the plugin fiber removes all 5 tools
    await courseFiber.dispose()
    expect(ctx.tools.getAll().map(tool => tool.name)).toEqual([])
    expect(ctx.get('course')).toBeUndefined()
  })

  it('rejects all 5 teaching tools outside TEACHING and rejects calls without an Agent', async () => {
    const { ctx } = await setupCourseContext()
    const { session, agent } = createLiveSession(ctx, 'course-guard-session')

    // Missing Agent -> TOOL_CONTEXT_UNAVAILABLE
    const noAgent = await invokeTool(ctx, 'speak_beat', {
      beat_id: 'b1',
      spoken_script: '欢迎来到今天的课程。',
    })
    expect(noAgent.isError).toBe(true)
    if (noAgent.isError) expect(noAgent.error.info?.code).toBe('TOOL_CONTEXT_UNAVAILABLE')

    // In IDLE -> teaching tools are not disclosed yet (progressive disclosure -> UNKNOWN_TOOL)
    const inIdle = await invokeTool(ctx, 'math_append_step', {
      beat_id: 'b1',
      step_id: 's1',
      latex: 'x^2 + 1',
    }, agent)
    expect(inIdle.isError).toBe(true)
    if (inIdle.isError) expect(inIdle.error.info?.code).toBe('UNKNOWN_TOOL')

    // In PLANNING -> COURSE_TOOL_FORBIDDEN_IN_STATE
    ctx.course.startPlanning(session, { topic: '二次函数' })
    const inPlanning = await invokeTool(ctx, 'speak_beat', {
      beat_id: 'b1',
      spoken_script: '欢迎来到二次函数课堂。',
    }, agent)
    expect(inPlanning.isError).toBe(true)
    if (inPlanning.isError) expect(inPlanning.error.info?.code).toBe('COURSE_TOOL_FORBIDDEN_IN_STATE')
  })

  it('executes all 5 tools in TEACHING, persists plugin:course/state records, and concludes turn at checkpoint_prompt', async () => {
    const { ctx } = await setupCourseContext()
    const { session, agent } = createLiveSession(ctx, 'course-teaching-session')

    ctx.course.startPlanning(session, { topic: '简谐振动与数值积分' })
    ctx.course.commitOutline(session, {
      courseId: 'course-shm-1',
      title: '简谐振动可视化',
      beatsCount: 3,
    })

    // 1. math_append_step
    const mathRes = await invokeTool(ctx, 'math_append_step', {
      beat_id: 'beat-1',
      step_id: 'eq-1',
      latex: 'm\\ddot{x} + kx = 0',
      label: '胡克定律与牛顿第二定律',
      display_mode: true,
      highlight: true,
    }, agent)
    expect(mathRes.isError).toBe(false)
    if (!mathRes.isError) {
      expect(mathRes.value).toEqual({ ok: true, step_id: 'eq-1', step_index: 0, total_steps: 1 })
    }

    // 2. code_apply_patch (replace then hunks)
    const codeInit = await invokeTool(ctx, 'code_apply_patch', {
      beat_id: 'beat-1',
      file_path: 'shm.py',
      language: 'python',
      mode: 'replace',
      full_content: 'x = 1.0\nv = 0.0\ndt = 0.01',
      highlight_lines: [1, 2],
    }, agent)
    expect(codeInit.isError).toBe(false)
    if (!codeInit.isError) {
      expect(codeInit.value).toMatchObject({
        ok: true,
        file_path: 'shm.py',
        revision: 1,
        line_count: 3,
        changed_lines: [1, 2, 3],
      })
    }

    const codePatch = await invokeTool(ctx, 'code_apply_patch', {
      beat_id: 'beat-2',
      file_path: 'shm.py',
      language: 'python',
      mode: 'hunks',
      base_revision: 1,
      hunks: [
        {
          start_line: 4,
          delete_count: 0,
          insert_lines: ['a = -k * x / m', 'v += a * dt', 'x += v * dt'],
          annotation: '欧拉-克罗默更新步',
        },
      ],
      highlight_lines: [4, 5, 6],
      run_output: {
        command: 'python shm.py',
        stdout: 'T = 6.283',
        stderr: '',
        exit_code: 0,
      },
    }, agent)
    expect(codePatch.isError).toBe(false)
    if (!codePatch.isError) {
      expect(codePatch.value).toMatchObject({
        ok: true,
        file_path: 'shm.py',
        revision: 2,
        line_count: 6,
        changed_lines: [4, 5, 6],
      })
    }

    // 3. stage_mount_sim
    const simRes = await invokeTool(ctx, 'stage_mount_sim', {
      beat_id: 'beat-2',
      sim_id: 'shm-canvas',
      title: '弹簧振子相位仿真',
      renderer: 'canvas',
      html_bundle: '<canvas id="stage"></canvas><script>/* dsh-course-sim/v1 HOST_INIT -> SIM_INIT_ACK */</script>',
      controls: [
        { kind: 'slider', name: 'k', label: '劲度系数', unit: 'N/m', min: 1, max: 50, step: 1, default_value: 10 },
        { kind: 'toggle', name: 'showVelocity', label: '显示速度矢量', default_value: true },
        { kind: 'select', name: 'integrator', label: '积分器', options: ['euler', 'rk4'], default_value: 'rk4' },
      ],
      auto_play: true,
      aspect_ratio: '16:9',
    }, agent)
    expect(simRes.isError).toBe(false)
    if (!simRes.isError) {
      expect(simRes.value).toMatchObject({
        ok: true,
        sim_id: 'shm-canvas',
        control_names: ['k', 'showVelocity', 'integrator'],
      })
    }

    // 4. speak_beat (valid pure spoken narration)
    const speakRes = await invokeTool(ctx, 'speak_beat', {
      beat_id: 'beat-2',
      spoken_script: '现在拖动劲度系数滑块，观察弹簧振子的振动频率如何随刚度增大而变快。',
      sync_target: { pane: 'sim', sim_id: 'shm-canvas' },
      speech_rate: 1.05,
      pause_after_ms: 400,
      prefetch_hint: '能量守恒检查点',
    }, agent)
    expect(speakRes.isError).toBe(false)
    if (!speakRes.isError) {
      expect(speakRes.value).toMatchObject({ ok: true, beat_id: 'beat-2', beat_seq: 1 })
    }

    // speak_beat rejects raw LaTeX
    const badSpeak = await invokeTool(ctx, 'speak_beat', {
      beat_id: 'beat-2b',
      spoken_script: '公式是 $m\\ddot{x} + kx = 0$',
    }, agent)
    expect(badSpeak.isError).toBe(true)
    if (badSpeak.isError) expect(badSpeak.error.info?.code).toBe('COURSE_INVALID_SPOKEN_SCRIPT')

    // 5. checkpoint_prompt -> enters CHECKPOINT and concludes turn
    const cpRes = await invokeTool(ctx, 'checkpoint_prompt', {
      beat_id: 'beat-3',
      checkpoint_id: 'cp-shm-1',
      kind: 'single_choice',
      question: '将劲度系数 k 增大为原来的 4 倍，固有周期 T 变为原来的多少倍？',
      spoken_prompt: '考考你，如果把劲度系数增大到原来的四倍，振动周期会变成原来的几倍？',
      options: [
        { id: 'A', label: '2 倍' },
        { id: 'B', label: '1/2 倍' },
        { id: 'C', label: '1/4 倍' },
      ],
      anchor: { pane: 'sim', ref_id: 'shm-canvas' },
      allow_skip: true,
    }, agent)
    expect(cpRes.isError).toBe(false)
    if (!cpRes.isError) {
      expect(cpRes.concludesTurn).toBe(true)
      expect(cpRes.value).toEqual({ ok: true, checkpoint_id: 'cp-shm-1', state: 'CHECKPOINT' })
    }

    // Verify durable log records and projected state match
    const state = ctx.course.getState(session)
    expect(state.phase).toBe('CHECKPOINT')
    expect(state.math.steps).toHaveLength(1)
    expect(state.code.files['shm.py']?.revision).toBe(2)
    expect(state.sim?.simId).toBe('shm-canvas')
    expect(state.beats).toHaveLength(1)
    expect(state.activeCheckpoint?.checkpointId).toBe('cp-shm-1')

    // Verify the Session Projection read by client useProjection('course') carries all 5 tools' state
    const projected = ctx.sessionProjections.getProjections(session).values.course
    expect(projected).toEqual(state)

    const events = await session.readEvents()
    const courseRecords = events
      .map(event => pluginRecordOf(event))
      .filter(record => record?.type === COURSE_STATE_RECORD)
    expect(courseRecords.length).toBeGreaterThanOrEqual(7)

    // Subsequent teaching tool call while in CHECKPOINT must be blocked
    const blockedInCp = await invokeTool(ctx, 'speak_beat', {
      beat_id: 'beat-4',
      spoken_script: '这一拍不应该在检查点期间执行。',
    }, agent)
    expect(blockedInCp.isError).toBe(true)
    if (blockedInCp.isError) expect(blockedInCp.error.info?.code).toBe('COURSE_TOOL_FORBIDDEN_IN_STATE')

    // Submit checkpoint -> returns to TEACHING
    const submitted = await ctx.course.submitCheckpoint(session, {
      checkpointId: 'cp-shm-1',
      answer: 'B',
      elapsedMs: 3500,
    })
    expect(submitted.nextPhase).toBe('TEACHING')
    expect(ctx.course.getState(session).phase).toBe('TEACHING')
  })

  it('clears parent pause/checkpoint locks at inherited fork boundary in Session projection', async () => {
    const { ctx } = await setupCourseContext()
    const { session } = createLiveSession(ctx, 'course-parent-session')

    ctx.course.startPlanning(session, { topic: '傅里叶级数' })
    ctx.course.commitOutline(session, { courseId: 'c-fourier', title: '傅里叶展开', beatsCount: 2 })
    ctx.course.applyMathStep(session, { beatId: 'b1', stepId: 'f1', latex: 'a_0 = \\frac{1}{\\pi}\\int_{-\\pi}^{\\pi} f(x)dx' })
    await ctx.course.raiseHand(session, {
      qaSessionId: SessionId('course-child-qa'),
      anchor: { pane: 'math', refId: 'f1' },
      audioOffsetMs: 500,
    })
    expect(ctx.course.getState(session).phase).toBe('PAUSED_QA')

    // Build a seeded fork child carrying the parent's events + inherited marker
    const parentEvents = await session.readEvents()
    const childId = SessionId('course-child-qa')
    const childHeader = buildSessionHeader(childId, {
      isSeeded: true,
      origin: 'side',
      parentSession: session.id,
    })
    const childLog = checkSessionLog(
      childId,
      childHeader,
      parentEvents,
      SessionLogOffset(parentEvents.length),
      'snapshot',
    )
    const childSession = (ctx.sessions as SessionStore).prepare(new ArraySessionData(childLog, ctx.sessionData), { mode: 'create' })
    ctx.sessions.enter(childSession)
    ctx.sessions.announce(childSession)

    // Forked QA child keeps the blackboard math step snapshot but clears live QA lock and enters IDLE
    const childState = ctx.course.getState(childSession)
    expect(childState.phase).toBe('IDLE')
    expect(childState.activeQa).toBeNull()
    expect(childState.activeCheckpoint).toBeNull()
    expect(childState.math.steps).toHaveLength(1)
    expect(childState.math.steps[0]?.stepId).toBe('f1')
  })

  it('cancels a running main Agent on raiseHand, wakes it via followup on resumeFromQa, and wakes Agent on submitCheckpoint', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CourseService)

    const id = SessionId('course-agent-hooks')
    const log = checkSessionLog(id, buildSessionHeader(id), undefined, undefined, 'snapshot')
    const session = (ctx.sessions as SessionStore).prepare(new ArraySessionData(log, ctx.sessionData), { mode: 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)

    const { agent: mockAgent, cancel, followup, inject } = createStubAgent(ctx, session, 'running')
    ctx.agents.enter(mockAgent)

    ctx.course.startPlanning(session, { topic: '牛顿法求根' })
    ctx.course.commitOutline(session, { courseId: 'c-newton', title: '牛顿迭代法', beatsCount: 2 })

    const qaId = SessionId('course-agent-qa')
    await ctx.course.raiseHand(session, {
      qaSessionId: qaId,
      anchor: { pane: 'math', excerpt: '切线交点' },
      audioOffsetMs: 900,
    })
    expect(cancel).toHaveBeenCalledWith({ kind: 'hook', reason: 'course-paused-qa' }, { keepInbox: true })

    await ctx.course.resumeFromQa(session, {
      qaSessionId: qaId,
      summaryNote: '学生已理解二阶收敛条件。',
    })
    expect(followup).toHaveBeenCalledTimes(1)
    expect(inject).toHaveBeenCalledTimes(0)

    ctx.course.enterCheckpoint(session, {
      checkpointId: 'cp-newton',
      beatId: 'b2',
      kind: 'short_answer',
      question: '当导数为零时牛顿法会发生什么？',
    })
    await ctx.course.submitCheckpoint(session, {
      checkpointId: 'cp-newton',
      answer: '切线水平，无法求得下一个交点',
      elapsedMs: 2500,
    })
    expect(followup).toHaveBeenCalledTimes(2)
  })

  it('keeps idle Agent quiet via inject on resumeFromQa, avoids waking when returning to CHECKPOINT, and disposes forked handle if aborted mid-fork', async () => {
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

    const id = SessionId('course-qa-lifecycle-edges')
    const data = await ctx.sessionData.create(id)
    const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)

    const { agent: idleAgent, followup, inject } = createStubAgent(ctx, session, 'idle')
    ctx.agents.enter(idleAgent)

    ctx.course.startPlanning(session, { topic: '微积分' })
    ctx.course.commitOutline(session, { courseId: 'c-calc', title: '导数', beatsCount: 2 })

    // 1. Idle agent on raiseHand -> resumeFromQa with summaryNote uses inject (does not trigger spurious turn)
    const qaIdleId = SessionId('qa-idle-1')
    await ctx.course.raiseHand(session, {
      qaSessionId: qaIdleId,
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    })
    await ctx.course.resumeFromQa(session, { qaSessionId: qaIdleId, summaryNote: '记住链式法则' })
    expect(inject).toHaveBeenCalledTimes(1)
    expect(followup).toHaveBeenCalledTimes(0)

    // 2. Raising hand during CHECKPOINT never wakes main Agent when returning to CHECKPOINT
    ctx.course.enterCheckpoint(session, {
      checkpointId: 'cp-1',
      beatId: 'b1',
      kind: 'short_answer',
      question: '求导数',
    })
    const qaCpId = SessionId('qa-cp-1')
    await ctx.course.raiseHand(session, {
      qaSessionId: qaCpId,
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    })
    await ctx.course.resumeFromQa(session, { qaSessionId: qaCpId, summaryNote: '提示已看懂' })
    expect(followup).toHaveBeenCalledTimes(0)
    expect(ctx.course.getState(session).phase).toBe('CHECKPOINT')

    // 3. Concurrent abortCourse during async fork disposes the orphaned child AgentHandle
    const disposed = vi.fn(async () => {})
    ctx.agents.setFactory({
      async start(ownerCtx, request) {
        if (request.kind !== 'data') {
          throw new Error(`unexpected AgentFactory.start kind: ${request.kind}`)
        }
        const childSession = (ctx.sessions as SessionStore).prepare(request.data, { mode: 'create' })
        ctx.sessions.enter(childSession)
        const child = createStubAgent(ownerCtx, childSession, 'idle')
        // Simulate concurrent abortCourse landing before raiseHand resumes after fork
        ctx.course.abortCourse(session, 'aborted while forking')
        return { agent: child.agent, dispose: disposed }
      },
    })
    await expect(ctx.course.raiseHand(session, {
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    })).rejects.toThrow(CourseError)
    expect(disposed).toHaveBeenCalledTimes(1)
  })
})
