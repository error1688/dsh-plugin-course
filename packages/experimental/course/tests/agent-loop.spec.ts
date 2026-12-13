import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import CourseService from '../src/index.ts'
import { MemoryTestSessionDataService } from './helpers.ts'

async function* toolCallChunks(id: string, name: string, args: Record<string, unknown>): AsyncIterable<StreamChunk> {
  const argumentsJson = JSON.stringify(args)
  const callId = brandString<ToolCallId>(id)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id: callId, name, argumentsDelta: argumentsJson }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name, arguments: argumentsJson } }
  yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 15 } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

async function* textChunks(text: string): AsyncIterable<StreamChunk> {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 12 } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

describe('Real AgentLoop integration for @deepseek-ai/dsh-course', () => {
  it('runs IDLE -> PLANNING -> TEACHING -> mid-turn raiseHand (real forked side Agent) -> resumeFromQa auto-wakeup -> course_complete', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(CourseService)
    const loop = await mountAgentLoopTestHarness(ctx)

    const mainSessionId = SessionId('course-real-loop-main')
    const reachedPausePoint = Promise.withResolvers<boolean>()
    let mainStep = 0
    const childSessionIds: SessionId[] = []

    class CourseScenarioAdapter extends LlmAdapter {
      async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const sid = options.sessionId
        if (sid !== mainSessionId) {
          if (sid !== undefined) childSessionIds.push(sid)
          yield* textChunks('ISOLATED_QA_REPLY: Period depends only on mass and spring stiffness.')
          return
        }

        mainStep += 1
        if (mainStep === 1) {
          yield* toolCallChunks('tc-1', 'course_start_planning', {
            topic: 'Simple harmonic motion',
            planned_beats_count: 1,
          })
          return
        }
        if (mainStep === 2) {
          yield* toolCallChunks('tc-2', 'course_commit_outline', {
            course_id: 'shm-real-loop',
            title: 'Simple Harmonic Motion',
            beats_count: 1,
            verified_artifacts: [{ kind: 'math', label: 'eq-1' }],
          })
          return
        }
        if (mainStep === 3) {
          yield* toolCallChunks('tc-3', 'math_append_step', {
            beat_id: 'b1',
            step_id: 'eq-1',
            latex: 'T = 2\\pi\\sqrt{\\frac{m}{k}}',
          })
          return
        }
        if (mainStep === 4) {
          yield* toolCallChunks('tc-4', 'speak_beat', {
            beat_id: 'b1',
            spoken_script: 'Period equals two pi times the square root of mass over stiffness.',
          })
          return
        }
        if (mainStep === 5) {
          // Hold mid-turn while Agent is running so raiseHand interrupts a real active turn
          reachedPausePoint.resolve(true)
          await new Promise<void>((resolve) => {
            if (options.signal?.aborted) {
              resolve()
              return
            }
            options.signal?.addEventListener('abort', () => { resolve() }, { once: true })
          })
          return
        }
        if (mainStep === 6) {
          yield* toolCallChunks('tc-5', 'course_complete', {
            summary: 'Completed simple harmonic motion lesson after answering Q&A.',
          })
          return
        }
        yield* textChunks('Lesson finished cleanly.')
      }
    }

    ctx.llm.registerAdapter(['mock'], new CourseScenarioAdapter())

    const mainAgent = await loop.create(mainSessionId, { provider: 'mock', model: 'mock-course' })
    mainAgent.followup(createUserMessage({
      content: [{ type: 'text', text: 'Teach me simple harmonic motion as an interactive course.' }],
      source: { kind: 'user' },
    }))

    // Wait until the real AgentLoop has executed planning, outline, math step, and beat 1, and is running step 5
    await reachedPausePoint.promise
    expect(mainAgent.status).toBe('running')
    expect(ctx.course.getState(mainAgent.session).phase).toBe('TEACHING')

    // Raise hand mid-turn -> cancels running main Agent and forks a real side Q&A Agent
    const raised = await ctx.course.raiseHand(mainAgent.session, {
      anchor: { pane: 'math', refId: 'eq-1' },
      question: 'Why is amplitude absent from the period formula?',
      audioOffsetMs: 320,
    })
    expect(raised.nextPhase).toBe('PAUSED_QA')
    await mainAgent.whenIdle()

    const qaSessionId = raised.state.activeQa!.qaSessionId
    const qaAgent = ctx.agents.get(qaSessionId)
    expect(qaAgent).toBeDefined()
    await qaAgent!.whenIdle()
    expect(childSessionIds).toContain(qaSessionId)

    // Resume from Q&A -> automatically wakes the cancelled main Agent via followup and completes the course
    const resumed = await ctx.course.resumeFromQa(mainAgent.session, {
      qaSessionId,
      summaryNote: 'Learner understood why amplitude cancels.',
    })
    expect(resumed.nextPhase).toBe('TEACHING')
    await mainAgent.whenIdle()

    const finalState = ctx.course.getState(mainAgent.session)
    expect(finalState.phase).toBe('COMPLETED')
    expect(finalState.lastSummary).toContain('Completed simple harmonic motion lesson')
    expect(finalState.math.steps).toHaveLength(1)
    expect(finalState.beats).toHaveLength(1)

    // Main timeline must never contain isolated child Q&A dialogue
    const mainEvents = await mainAgent.session.readEvents()
    expect(JSON.stringify(mainEvents)).not.toContain('ISOLATED_QA_REPLY')
  })
})
