import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Agent, Inbox, Model } from '@deepseek-ai/dsh-agent'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import type { CourseConfig } from '../src/types.ts'
import { buildSessionHeader, checkSessionLog, SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import CourseService from '../src/index.ts'
import { COURSE_TOOL_NAMES } from '../src/tools.ts'

const testSignal = new AbortController().signal

function createLiveSessionAndAgent(ctx: Context, rawId: string): { session: Session; agent: Agent } {
  const id = SessionId(rawId)
  const log = checkSessionLog(id, buildSessionHeader(id), undefined, undefined, 'snapshot')
  const session = (ctx.sessions as SessionStore).prepare(new ArraySessionData(log, ctx.sessionData), { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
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
    id,
    options: {},
    session,
    model,
    inbox,
    status: 'idle',
    ctx,
    cancel: () => {},
    wake: () => {},
    whenIdle: () => Promise.resolve(),
    followup: () => {},
    steer: () => {},
    inject: () => {},
    send: () => {},
    runMaintenance: task => task(new AbortController().signal),
  }
  return { session, agent }
}

describe('@deepseek-ai/dsh-course Cordis Loader verification', () => {
  it('loads via Cordis Loader, exposes ctx.course and all 5 tools, cleans up on unload, and cleanly reloads', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    await ctx.plugin(Loader)
    ctx.loader.builtins['session-data'] = MemorySessionDataService
    ctx.loader.builtins['session-store'] = SessionStore
    ctx.loader.builtins['session-projection'] = SessionProjectionRegistry
    ctx.loader.builtins['system-prompt'] = SystemPrompt
    ctx.loader.builtins['tools'] = ToolRuntime
    ctx.loader.builtins['tool-registry-native'] = NativeToolRegistry
    ctx.loader.builtins['course'] = CourseService

    await ctx.loader.create({ name: 'cordis:session-data' })
    await ctx.loader.create({ name: 'cordis:session-store' })
    await ctx.loader.create({ name: 'cordis:session-projection' })
    await ctx.loader.create({ name: 'cordis:system-prompt' })
    await ctx.loader.create({ name: 'cordis:tools' })
    await ctx.loader.create({ name: 'cordis:tool-registry-native' })
    const courseEntryId = await ctx.loader.create({
      name: 'cordis:course',
      config: { maxLatexBytes: 256 },
    })
    await ctx.loader.await()
    for (const entry of ctx.loader.entries()) await entry.fiber?.await()

    // 1. Service available on ctx.course
    expect(ctx.get('course')).toBeInstanceOf(CourseService)
    expect(ctx.course).toBeInstanceOf(CourseService)

    // 2. All 5 teaching tools registered with schemas
    const registeredTools = ctx.tools.getAll()
    expect(registeredTools.map(tool => tool.name).sort()).toEqual([...COURSE_TOOL_NAMES].sort())
    for (const tool of registeredTools) {
      expect(tool.description.length).toBeGreaterThan(0)
      expect(tool.parameters.type).toBe('object')
    }

    // 3. ctx.course is operational and honors Loader config
    const { session, agent } = createLiveSessionAndAgent(ctx, 'course-loader-session')
    expect(ctx.course.getState(session).phase).toBe('IDLE')
    ctx.course.startPlanning(session, { topic: '微积分基本定理' })
    ctx.course.commitOutline(session, {
      courseId: 'course-ftc-1',
      title: '牛顿-莱布尼茨公式',
      beatsCount: 2,
    })

    const okResult = await executeToolFixture(ctx, {
      signal: testSignal,
      callId: brandString<ToolCallId>('loader-math-ok'),
      name: 'math_append_step',
      arguments: {
        beat_id: 'b1',
        step_id: 's1',
        latex: '\\int_a^b f(x)\\,dx = F(b) - F(a)',
      },
      agent,
    })
    expect(okResult.isError).toBe(false)
    expect(ctx.course.getState(session).math.steps).toHaveLength(1)
    expect(ctx.sessionProjections.getProjections(session).values.course?.phase).toBe('TEACHING')

    const tooLargeResult = await executeToolFixture(ctx, {
      signal: testSignal,
      callId: brandString<ToolCallId>('loader-math-oversize'),
      name: 'math_append_step',
      arguments: {
        beat_id: 'b1',
        step_id: 's2',
        latex: 'x'.repeat(300),
      },
      agent,
    })
    expect(tooLargeResult.isError).toBe(true)
    if (tooLargeResult.isError) {
      expect(tooLargeResult.error.info?.code).toBe('COURSE_INVALID_INPUT')
      expect(tooLargeResult.error.message).toContain('256')
    }

    // 4. Unload via Loader removes service, all tools, and session projection participation
    const courseFiber = ctx.loader.resolve(courseEntryId).fiber
    ctx.loader.remove(courseEntryId)
    await courseFiber?.dispose()
    await ctx.loader.await()

    expect(ctx.get('course')).toBeUndefined()
    // The service fiber finishes its ordered async teardown after the Loader entry disposes.
    await vi.waitFor(() => { expect(ctx.tools.getAll().map(tool => tool.name)).toEqual([]) })
    expect('course' in ctx.sessionProjections.getProjections(session).values).toBe(false)

    // 5. Reload restores ctx.course, all 5 tools, and recovers persisted Session state
    const reloadedEntryId = await ctx.loader.create({ name: 'cordis:course', config: {} })
    await ctx.loader.await()
    await ctx.loader.resolve(reloadedEntryId).fiber?.await()

    expect(ctx.get('course')).toBeInstanceOf(CourseService)
    expect(ctx.tools.getAll().map(tool => tool.name).sort()).toEqual([...COURSE_TOOL_NAMES].sort())
    const recovered = ctx.course.getState(session)
    expect(recovered.phase).toBe('TEACHING')
    expect(recovered.math.steps).toHaveLength(1)
    expect(recovered.math.steps[0]?.stepId).toBe('s1')
  })

  it('waits for required injections before activating and tears down cleanly when a dependency unloads', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    // Mount CourseService before its dependencies exist
    const courseFiber = ctx.plugin(CourseService)
    expect(ctx.get('course')).toBeUndefined()

    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    expect(ctx.get('course')).toBeUndefined()

    const toolsFiber = await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await courseFiber

    // Automatically activates once sessions, sessionProjections, and tools are all ready
    expect(ctx.get('course')).toBeInstanceOf(CourseService)
    expect(ctx.tools.getAll().map(tool => tool.name).sort()).toEqual([...COURSE_TOOL_NAMES].sort())

    // Disposing a required dependency cascades cleanup of CourseService
    await toolsFiber.dispose()
    expect(ctx.get('course')).toBeUndefined()
  })

  it('rejects invalid plugin config at load without registering ctx.course or tools', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)

    await expect(
      ctx.plugin(CourseService, { maxLatexBytes: 10 } as CourseConfig),
    ).rejects.toThrow()

    expect(ctx.get('course')).toBeUndefined()
    expect(ctx.tools.getAll()).toEqual([])
  })
})
