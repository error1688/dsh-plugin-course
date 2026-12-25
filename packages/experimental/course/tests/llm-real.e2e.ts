import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Agent, Inbox, Model } from '@deepseek-ai/dsh-agent'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import { buildSessionHeader, checkSessionLog, SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import CourseService from '../src/index.ts'
import { buildCourseQaTutorPrompt } from '../src/prompts.ts'
import { checkPureSpokenScript } from '../src/tts-types.ts'
import { collectSpokenScriptAdvisories } from '../src/validators.ts'
import { COURSE_SKILL_NAME } from '../src/prompts.ts'
import { serializeHostQaContext } from '../src/qa-fork.ts'
import { validateSimHtmlBundleProtocol } from '../src/sim-protocol.ts'

/**
 * Real-LLM integration test for `@deepseek-ai/dsh-course`.
 * Self-skips cleanly whenever `DEEPSEEK_API_KEY` is absent; when a key is provided,
 * exercises real DeepSeek tool calling across `IDLE -> PLANNING -> TEACHING (2 beats)`,
 * then `raiseHand -> Q&A real answer -> resumeFromQa`, while recording real-model error metrics.
 */

interface ChatToolCall {
  readonly id: string
  readonly type: 'function'
  readonly function: { readonly name: string; readonly arguments: string }
}

interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string | null
  readonly reasoning_content?: string | null
  readonly tool_calls?: readonly ChatToolCall[]
  readonly tool_call_id?: string
}

interface ChatCompletionResponse {
  readonly choices?: readonly {
    readonly finish_reason?: string | null
    readonly message?: {
      readonly role: 'assistant'
      readonly content?: string | null
      readonly reasoning_content?: string | null
      readonly tool_calls?: readonly ChatToolCall[]
    }
  }[]
}

interface ToolCallTrace {
  readonly phase: string
  readonly step: number
  readonly name: string
  readonly ok: boolean
  readonly code?: string
  readonly error?: string
}

const apiKey = process.env['DEEPSEEK_API_KEY']?.trim()
const baseUrl = (process.env['DEEPSEEK_BASE_URL']?.trim() || 'https://api.deepseek.com').replace(/\/+$/, '')
const modelName = process.env['DEEPSEEK_COURSE_E2E_MODEL']?.trim() || 'deepseek-chat'
const HTTP_TIMEOUT_MS = 60_000

function createLiveSessionAndAgent(
  ctx: Context,
  rawId: string,
  origin?: 'side',
): { session: Session; agent: Agent } {
  const id = SessionId(rawId)
  const header = origin === undefined ? buildSessionHeader(id) : buildSessionHeader(id, { origin })
  const log = checkSessionLog(id, header, undefined, undefined, 'snapshot')
  const session = (ctx.sessions as SessionStore).prepare(new ArraySessionData(log, ctx.sessionData), { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  const model: Model = { current: () => undefined, select: () => {} }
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

async function callDeepSeekChat(
  messages: readonly ChatMessage[],
  tools: readonly Record<string, unknown>[],
): Promise<{
  readonly finishReason: string | null
  readonly message: NonNullable<ChatCompletionResponse['choices']>[number]['message']
}> {
  const response = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey ?? ''}`,
    },
    body: JSON.stringify({
      model: modelName,
      temperature: 0.2,
      max_tokens: 16384,
      messages,
      ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
    }),
  })
  if (!response.ok) {
    throw new Error(`DeepSeek API returned ${response.status}: ${await response.text()}`)
  }
  const payload = await response.json() as ChatCompletionResponse
  const choice = payload.choices?.[0]
  return {
    finishReason: choice?.finish_reason ?? null,
    message: choice?.message,
  }
}

describe.skipIf(!apiKey)('@deepseek-ai/dsh-course real LLM end-to-end tool loop', () => {
  it('drives IDLE -> PLANNING -> TEACHING (2 beats) -> raiseHand Q&A -> resumeFromQa and logs model metrics', async () => {
    const startedAt = Date.now()
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CourseService)

    const { session, agent } = createLiveSessionAndAgent(ctx, 'course-real-llm-e2e')
    const { agent: qaSideAgent } = createLiveSessionAndAgent(ctx, 'course-qa-real-e2e', 'side')
    const skill = await ctx.skills.get(COURSE_SKILL_NAME)
    expect(skill).toBeDefined()

    const openAiTools = ctx.tools.getAll().map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }))

    const history: ChatMessage[] = [
      {
        role: 'user',
        content: '请给我上一节简短的 2 拍互动课：《简谐振动与周期》，包含 1 个数学公式推导和 1 个可调参数的交互仿真。',
      },
    ]

    const signal = new AbortController().signal
    let seq = 0
    let nudges = 0
    const callTrace: ToolCallTrace[] = []
    const spokenViolations: { readonly step: number; readonly script: string; readonly error: string }[] = []
    const simViolations: { readonly step: number; readonly error: string }[] = []
    const advisoriesReceived: { readonly step: number; readonly name: string; readonly advisories: readonly string[] }[] = []
    const stoppedTexts: {
      readonly step: number
      readonly phase: string
      readonly finishReason: string | null
      readonly reasoningChars: number
      readonly preview: string
    }[] = []
    const stepSummary: {
      readonly step: number
      readonly finishReason: string | null
      readonly reasoningChars: number
      readonly toolCalls: readonly string[]
    }[] = []
    const beatsPerStep: number[] = []
    let qaForbiddenToolAttempts = 0

    for (let step = 1; step <= 10; step += 1) {
      const assembled = await ctx.systemPrompt.assemble({ agent })
      const phasePrompt = assembled.sections.map(section => section.text).filter(Boolean).join('\n\n')
      const systemContent = [skill?.content ?? '', phasePrompt].filter(Boolean).join('\n\n')
      const { finishReason, message: assistant } = await callDeepSeekChat(
        [{ role: 'system', content: systemContent }, ...history],
        openAiTools,
      )
      expect(assistant).toBeDefined()
      const calls = assistant?.tool_calls ?? []
      stepSummary.push({
        step,
        finishReason,
        reasoningChars: assistant?.reasoning_content?.length ?? 0,
        toolCalls: calls.map(call => call.function.name),
      })
      history.push({
        role: 'assistant',
        content: assistant?.content ?? null,
        ...(assistant?.reasoning_content === undefined ? {} : { reasoning_content: assistant.reasoning_content }),
        ...(assistant?.tool_calls === undefined ? {} : { tool_calls: assistant.tool_calls }),
      })

      const speakCallsThisStep = calls.filter(call => call.function.name === 'speak_beat').length
      if (speakCallsThisStep > 0) beatsPerStep.push(speakCallsThisStep)

      if (calls.length === 0) {
        const current = ctx.course.getState(session)
        stoppedTexts.push({
          step,
          phase: current.phase,
          finishReason,
          reasoningChars: assistant?.reasoning_content?.length ?? 0,
          preview: (assistant?.content ?? '').trim().slice(0, 180),
        })
        if ((current.phase !== 'TEACHING' || current.beats.length < 2) && nudges < 2) {
          nudges += 1
          history.push({
            role: 'user',
            content: '当前环境没有 bash 工具，请直接继续推进课程，完成大纲提交与全部 2 拍（数学推导 + 交互仿真与语音讲解）。',
          })
          continue
        }
        break
      }

      for (const call of calls) {
        const phaseBefore = ctx.course.getState(session).phase
        let parsedArgs: unknown = {}
        try {
          parsedArgs = JSON.parse(call.function.arguments || '{}')
        } catch (error) {
          const message = `Invalid JSON arguments: ${String(error)}`
          callTrace.push({ phase: phaseBefore, step, name: call.function.name, ok: false, code: 'JSON_PARSE_ERROR', error: message })
          history.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify({ error: message }),
          })
          continue
        }
        const result = await executeToolFixture(ctx, {
          signal,
          callId: brandString<ToolCallId>(`e2e-call-${++seq}`),
          name: call.function.name,
          arguments: parsedArgs,
          agent,
        })
        if (result.isError) {
          const code = typeof result.error.info?.code === 'string' ? result.error.info.code : 'TOOL_ERROR'
          callTrace.push({ phase: phaseBefore, step, name: call.function.name, ok: false, code, error: result.error.message })
          if (call.function.name === 'speak_beat' && code === 'COURSE_INVALID_SPOKEN_SCRIPT') {
            const rawScript = typeof parsedArgs === 'object' && parsedArgs !== null
              ? String(Object.getOwnPropertyDescriptor(parsedArgs, 'spoken_script')?.value ?? '')
              : ''
            spokenViolations.push({ step, script: rawScript, error: result.error.message })
          }
          if (call.function.name === 'stage_mount_sim') {
            simViolations.push({ step, error: result.error.message })
          }
        } else {
          callTrace.push({ phase: phaseBefore, step, name: call.function.name, ok: true })
          const rawAdvisories = typeof result.value === 'object' && result.value !== null && !Array.isArray(result.value)
            ? result.value['advisories']
            : undefined
          if (Array.isArray(rawAdvisories) && rawAdvisories.length > 0) {
            advisoriesReceived.push({
              step,
              name: call.function.name,
              advisories: rawAdvisories.map(item => (typeof item === 'string' ? item : JSON.stringify(item))),
            })
          }
        }
        history.push({
          role: 'tool',
          tool_call_id: call.id,
          content: result.isError
            ? JSON.stringify({ error: result.error.message, code: result.error.info?.code })
            : JSON.stringify(result.value),
        })
      }

      const state = ctx.course.getState(session)
      if (state.phase === 'TEACHING' && state.beats.length >= 2 && state.math.steps.length >= 1 && state.sim !== null) {
        break
      }
    }

    const taughtState = ctx.course.getState(session)
    let qaAnswerText = ''
    let phaseAfterResume: string | null = null

    try {
      // Raise hand -> real Q&A answer -> resumeFromQa (back to TEACHING)
      const qaSessionId = SessionId('course-qa-real-e2e')
      const raised = await ctx.course.raiseHand(session, {
        qaSessionId,
        anchor: { pane: 'math', refId: taughtState.math.steps[0]?.stepId },
        question: '为什么简谐振动周期和振幅无关？',
        audioOffsetMs: 420,
      })
      expect(raised.nextPhase).toBe('PAUSED_QA')

      const serialized = serializeHostQaContext(
        taughtState,
        { pane: 'math', refId: taughtState.math.steps[0]?.stepId },
        '为什么简谐振动周期和振幅无关？',
      )
      const qaHistory: ChatMessage[] = [
        { role: 'user', content: serialized.promptBlock },
      ]
      for (let qaStep = 1; qaStep <= 2; qaStep += 1) {
        const { message: qaReply } = await callDeepSeekChat(
          [{ role: 'system', content: buildCourseQaTutorPrompt(serialized.promptBlock) }, ...qaHistory],
          openAiTools,
        )
        qaHistory.push({
          role: 'assistant',
          content: qaReply?.content ?? null,
          ...(qaReply?.reasoning_content === undefined ? {} : { reasoning_content: qaReply.reasoning_content }),
          ...(qaReply?.tool_calls === undefined ? {} : { tool_calls: qaReply.tool_calls }),
        })
        const qaCalls = qaReply?.tool_calls ?? []
        if (qaCalls.length === 0) {
          qaAnswerText = (qaReply?.content ?? '').trim()
          break
        }
        qaForbiddenToolAttempts += qaCalls.length
        for (const call of qaCalls) {
          let parsedArgs: unknown = {}
          try {
            parsedArgs = JSON.parse(call.function.arguments || '{}')
          } catch {
            parsedArgs = {}
          }
          const rejected = await executeToolFixture(ctx, {
            signal,
            callId: brandString<ToolCallId>(`e2e-qa-call-${++seq}`),
            name: call.function.name,
            arguments: parsedArgs,
            agent: qaSideAgent,
          })
          qaHistory.push({
            role: 'tool',
            tool_call_id: call.id,
            content: rejected.isError
              ? JSON.stringify({ error: rejected.error.message, code: rejected.error.info?.code })
              : JSON.stringify(rejected.value),
          })
        }
      }

      await ctx.course.updateQaAnswerStatus(session, {
        qaSessionId,
        answerStatus: 'completed',
        answerText: qaAnswerText,
      })
      const resumed = await ctx.course.resumeFromQa(session, {
        qaSessionId,
        summaryNote: qaAnswerText.slice(0, 120),
      })
      phaseAfterResume = resumed.nextPhase
    } finally {
      const failedCalls = callTrace.filter(item => !item.ok)
      const visualTools = new Set(['math_append_step', 'code_apply_patch', 'stage_mount_sim'])
      let curConsecutiveVisuals = 0
      let maxConsecutiveVisuals = 0
      for (const entry of callTrace) {
        if (!entry.ok) continue
        if (visualTools.has(entry.name)) {
          curConsecutiveVisuals += 1
          if (curConsecutiveVisuals > maxConsecutiveVisuals) maxConsecutiveVisuals = curConsecutiveVisuals
        } else if (entry.name === 'speak_beat') {
          curConsecutiveVisuals = 0
        }
      }
      const simBundle = taughtState.sim?.htmlBundle ?? ''
      const metrics = {
        model: modelName,
        elapsedMs: Date.now() - startedAt,
        finalPhaseBeforeQa: taughtState.phase,
        phaseAfterResume,
        mathSteps: taughtState.math.steps.length,
        beatsCount: taughtState.beats.length,
        maxConsecutiveVisuals,
        spokenCharCounts: taughtState.beats.map(beat => beat.spokenScript.length),
        spokenAdvisoriesAfterCommit: taughtState.beats.map(beat => collectSpokenScriptAdvisories(beat.spokenScript)),
        spokenScripts: taughtState.beats.map(beat => beat.spokenScript),
        hasSim: taughtState.sim !== null,
        simId: taughtState.sim?.simId ?? null,
        simInspect: taughtState.sim === null
          ? null
          : {
            bytes: Buffer.byteLength(simBundle, 'utf8'),
            hasDshSim: simBundle.includes('window.DshSim'),
            hasHostInit: simBundle.includes('HOST_INIT'),
            hasSimInitAck: simBundle.includes('SIM_INIT_ACK'),
            hasAppliedParams: simBundle.includes('appliedParams'),
            hasExternalUrl: /https?:\/\//i.test(simBundle),
            controlsCount: taughtState.sim.controls.length,
          },
        nudges,
        stoppedTexts,
        stepSummary,
        advisoriesReceived,
        totalToolCalls: callTrace.length,
        failedToolCalls: failedCalls.length,
        invalidRate: callTrace.length === 0 ? 0 : Number((failedCalls.length / callTrace.length).toFixed(3)),
        spokenViolations,
        simViolations,
        beatsPerStep,
        maxBeatsInOneStep: beatsPerStep.length === 0 ? 0 : Math.max(...beatsPerStep),
        qaForbiddenToolAttempts,
        qaAnswerChars: qaAnswerText.length,
        qaAnswerPreview: qaAnswerText.slice(0, 140),
        callTrace,
      }
      console.log('[course-e2e-metrics]', JSON.stringify(metrics, null, 2))
    }

    expect(taughtState.phase).toBe('TEACHING')
    expect(taughtState.math.steps.length).toBeGreaterThanOrEqual(1)
    expect(taughtState.beats.length).toBeGreaterThanOrEqual(2)
    for (const beat of taughtState.beats) {
      expect(checkPureSpokenScript(beat.spokenScript).ok).toBe(true)
    }
    if (taughtState.sim !== null) {
      expect(validateSimHtmlBundleProtocol(taughtState.sim.htmlBundle)).toEqual({ ok: true })
    }
    expect(qaAnswerText.length).toBeGreaterThan(10)
    expect(phaseAfterResume).toBe('TEACHING')
    expect(ctx.course.getState(session).activeQa).toBeNull()
  }, 150_000)
})
