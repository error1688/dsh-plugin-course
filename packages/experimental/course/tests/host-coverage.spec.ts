import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { AgentFactory, AgentHandle } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { CommandRuntime } from '@deepseek-ai/dsh-commands'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import { SessionId, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import TextToSpeech, { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
import type {
  SynthesisAvailability, SynthesisProvider, SynthesisProviderId, SynthesisSnapshot } from '@deepseek-ai/dsh-text-to-speech/types'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import CourseService from '../src/index.ts'
import { applyCodeHunks } from '../src/validators.ts'
import { followHostTtsStatus, streamHostBeatPcmFrames } from '../src/tts-host.ts'
import { buildCourseQaForkSeed, forkCourseQaSession, selectCourseForkBoundary } from '../src/qa-fork.ts'
import { buildCourseQaTutorPrompt, parseCourseSkillMarkdown, registerCourseQaTutorPrompt, registerCourseSkill, renderCoursePhasePrompt } from '../src/prompts.ts'
import { buildMockQaAnswerChunks, serializeQaAnchorContext } from '../src/qa-context.ts'
import { checkPureSpokenScript, estimateSpokenDurationMs } from '../src/tts-types.ts'
import { collectSpokenScriptAdvisories, splitCodeLines, validateSimControls, validateSpokenScript } from '../src/validators.ts'
import { COURSE_COMMAND_DEFINITION_ID } from '../src/command.ts'
import { COURSE_STATE_RECORD, createCourseProjection } from '../src/projection.ts'
import { CourseError } from '../src/errors.ts'
import { createHostTextToSpeechBackend, pcmS16LeDurationMs, ttsStatusOfSnapshot } from '../src/tts-host.ts'
import { createInitialCourseState, DEFAULT_COURSE_CONFIG, transitionCourseState } from '../src/state-machine.ts'
import {
  generateSimMountNonce,
  SIM_PROTOCOL,
  validateIncomingSimMessage,
  validateSimHtmlBundleProtocol,
} from '../src/sim-protocol.ts'
import type { CourseConfig, CourseRecordPayload, CourseState, SimControl } from '../src/types.ts'
import { makeStubAgent, MemoryTestSessionDataService } from './helpers.ts'

const VALID_SIM_HTML = [
  '<!doctype html><html><body><canvas id="c"></canvas><script>',
  'window.addEventListener("message", e => {',
  '  if (e.data && e.data.type === "HOST_INIT" && e.ports[0]) {',
  '    e.ports[0].postMessage({ protocol: "dsh-course-sim/v1", type: "SIM_INIT_ACK" });',
  '  }',
  '});',
  '</script></body></html>',
].join('\n')

function makeTestFactory(ctx: Context, withSystemPrompt = true): AgentFactory {
  return {
    async start(ownerCtx, request): Promise<AgentHandle> {
      if (request.kind !== 'data') {
        throw new Error(`unexpected AgentFactory.start kind: ${request.kind}`)
      }
      const childSession = (ctx.sessions as SessionStore).prepare(request.data, { mode: 'create' })
      const leaveSession = ctx.sessions.enter(childSession)
      ctx.sessions.announce(childSession)
      const childCtx = withSystemPrompt ? ownerCtx : new Context()
      const child = makeStubAgent(childCtx, childSession, 'idle')
      await request.setup?.(childCtx, child.agent)
      const leaveAgent = ctx.agents.enter(child.agent)
      return {
        agent: child.agent,
        dispose() {
          leaveAgent()
          leaveSession()
          return Promise.resolve()
        },
      }
    },
  }
}

describe('Host pure-logic coverage (validators, tts-types, sim-protocol, projection)', () => {
  it('covers validators error and edge branches', () => {
    expect(() => validateSpokenScript('   ', 100)).toThrow(CourseError)
    expect(() => validateSpokenScript('一'.repeat(12), 5)).toThrow(/exceeds limit/)
    expect(collectSpokenScriptAdvisories('Pure English narration without CJK.')).toEqual([])
    expect(splitCodeLines('')).toEqual([])

    expect(() => applyCodeHunks('a\nb', [])).toThrow(/non-empty array/)
    expect(() => applyCodeHunks('a\nb', [{ start_line: 0, delete_count: 0, insert_lines: ['x'] }]))
      .toThrow(/start_line/)
    expect(() => applyCodeHunks('a\nb', [{ start_line: 1, delete_count: -1, insert_lines: [] }]))
      .toThrow(/delete_count/)
    expect(() => applyCodeHunks('a\nb', [{ start_line: 4, delete_count: 0, insert_lines: ['x'] }]))
      .toThrow(/exceeds file length/)
    expect(() => applyCodeHunks('a\nb', [{ start_line: 2, delete_count: 2, insert_lines: [] }]))
      .toThrow(/past end of file/)
    expect(() => applyCodeHunks('a\nb\nc', [
      { start_line: 2, delete_count: 0, insert_lines: ['x'] },
      { start_line: 2, delete_count: 0, insert_lines: ['y'] },
    ])).toThrow(/duplicates start_line/)

    const deleted = applyCodeHunks('line1\nline2\nline3', [
      { start_line: 2, delete_count: 1, insert_lines: [] },
    ])
    expect(deleted.content).toBe('line1\nline3')
    expect(deleted.changedLines).toEqual([1])

    expect(() => validateSimControls([
      { kind: 'toggle', name: 'dup', label: 'A', default_value: true },
      { kind: 'toggle', name: 'dup', label: 'B', default_value: false },
    ])).toThrow(/duplicate simulation control name/)
    expect(() => validateSimControls([
      { kind: 'slider', name: 's1', label: 'S1', min: Number.NaN, max: 10, step: 1, default_value: 5 },
    ])).toThrow(/must be finite/)
    expect(() => validateSimControls([
      { kind: 'slider', name: 's1', label: 'S1', min: 10, max: 5, step: 1, default_value: 5 },
    ])).toThrow(/min < max/)
    expect(() => validateSimControls([
      { kind: 'slider', name: 's1', label: 'S1', min: 0, max: 10, step: 0, default_value: 5 },
    ])).toThrow(/step > 0/)
    expect(() => validateSimControls([
      { kind: 'slider', name: 's1', label: 'S1', min: 0, max: 10, step: 1, default_value: 11 },
    ])).toThrow(/must fall within/)
    expect(() => validateSimControls([
      { kind: 'select', name: 'm1', label: 'M1', options: [], default_value: 'a' },
    ])).toThrow(/at least one option/)
    expect(() => validateSimControls([
      { kind: 'select', name: 'm1', label: 'M1', options: ['a', 'b'], default_value: 'c' },
    ])).toThrow(/must appear in options/)
  })

  it('covers tts-types guards, duration estimation, CJK non-false-positives, and DshSim validation', () => {
    expect(checkPureSpokenScript('   ')).toMatchObject({ ok: false })
    expect(checkPureSpokenScript('字'.repeat(15), 10)).toMatchObject({ ok: false })
    expect(estimateSpokenDurationMs('   ')).toBe(800)
    // Includes CJK Extension A (\u3400), Latin chars, and spaces
    expect(estimateSpokenDurationMs('\u3400 hello   世界', 1)).toBeGreaterThanOrEqual(800)

    // Natural multilingual, music, chemistry, and domain-letter narration must not trigger false-positive advisories
    expect(collectSpokenScriptAdvisories('请选择选项 A，并用 C 语言观察第 N 项变化。')).toEqual([])
    expect(collectSpokenScriptAdvisories('欢迎在 B 站观看演示，查看图 A 对比。')).toEqual([])
    expect(collectSpokenScriptAdvisories('钢琴上按住 C、E、G 三个音，水分子包含 H 和 O，英语不定冠词区分 a 与 an。')).toEqual([])
    // Raw URLs, Markdown links, and raw ASCII formula operators are flagged for better TTS clarity
    expect(collectSpokenScriptAdvisories('请访问 https://example.com 查看示例。')).toHaveLength(1)
    expect(collectSpokenScriptAdvisories('参考 [文档](https://example.com) 的说明。')).toHaveLength(2)
    expect(collectSpokenScriptAdvisories('当 x^2 <= 4 时观察序列 a_n 的收敛。')).toHaveLength(1)

    // window.DshSim bundles pass protocol validation without redundant raw MessageChannel boilerplate
    expect(validateSimHtmlBundleProtocol('<canvas></canvas><script>window.DshSim.onInit(()=>{})</script>')).toEqual({ ok: true })
  })

  it('covers sim-protocol non-JSON, undefined, and SIM_INIT_ACK param rejection', () => {
    const controls: readonly SimControl[] = [
      { kind: 'slider', name: 'k', label: 'K', min: 1, max: 10, step: 1, default_value: 5 },
    ]
    const nonce = generateSimMountNonce()
    expect(nonce).toMatch(/^[0-9a-f]{32}$/)
    const ctx = {
      channel: 'port' as const,
      activeSimId: 'sim-1',
      mountNonce: nonce,
      lastReceivedSeq: 0,
      controls,
    }
    const circular: Record<string, unknown> = {}
    circular['self'] = circular
    expect(validateIncomingSimMessage({ data: circular }, ctx)).toMatchObject({
      ok: false,
      reason: 'INVALID_SCHEMA',
    })
    expect(validateIncomingSimMessage({ data: undefined }, ctx)).toMatchObject({
      ok: false,
      reason: 'INVALID_SCHEMA',
    })
    expect(validateIncomingSimMessage({
      data: {
        protocol: SIM_PROTOCOL,
        type: 'SIM_INIT_ACK',
        simId: 'sim-1',
        nonce,
        seq: 1,
        appliedParams: { k: 999 },
      },
    }, ctx)).toMatchObject({
      ok: false,
      reason: 'INVALID_PARAM',
    })
  })

  it('covers projection end-seed on null state and malformed plugin record', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    const handle = await ctx.sessionProjections.register(createCourseProjection())

    const parentId = SessionId('non-course-parent')
    const parentData = await ctx.sessionData.create(parentId, {})
    const parentSession = (ctx.sessions as SessionStore).prepare(parentData, { mode: 'create' })
    ctx.sessions.enter(parentSession)
    ctx.sessions.announce(parentSession)
    parentSession.append(
      'user/message',
      createUserMessage({ content: [{ type: 'text', text: 'hello without course' }], source: { kind: 'user' } }),
      { surfaceOp: 'append' },
    )
    const forkedData = await parentSession.readonlyView().fork(SessionId('end-seed-null-proj'), {
      at: SessionSeq(0),
      meta: { origin: 'side', parentSession: parentId },
    })
    const seededSession = (ctx.sessions as SessionStore).prepare(forkedData, { mode: 'create' })
    ctx.sessions.enter(seededSession)
    ctx.sessions.announce(seededSession)
    expect(handle.stateOf(seededSession).state).toBeNull()

    const data = await ctx.sessionData.create(SessionId('malformed-proj'), {})
    const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)
    appendPluginRecord(session, COURSE_STATE_RECORD, { bad: true } as never)
    expect(handle.stateOf(session).state).toBeNull()
  })
})

describe('Host state-machine, prompts, qa-context, and qa-fork edge coverage', () => {
  it('covers all remaining state-machine guard branches', () => {
    const idle = createInitialCourseState()
    const planning = transitionCourseState(idle, { type: 'START_PLANNING', topic: 'Oscillations' }).state
    expect(() => transitionCourseState(planning, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c1',
      title: 'Title',
      beatsCount: 0,
    })).toThrow(/beatsCount/)

    const planningNoTopic: CourseState = { ...planning, planningTopic: null }
    const teachingNoTopic = transitionCourseState(planningNoTopic, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c1',
      title: 'Fallback Title',
      beatsCount: 2,
    }).state
    expect(teachingNoTopic.outline?.topic).toBe('Fallback Title')

    // math_append_step highlight: false with & without clearBoard
    const m1 = transitionCourseState(teachingNoTopic, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: 'x = 1', highlight: true },
    }).state
    const m2 = transitionCourseState(m1, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's2', latex: 'x = 2', highlight: false },
    }).state
    expect(m2.math.highlightedStepId).toBe('s1')
    const m3 = transitionCourseState(m2, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b2', stepId: 's3', latex: 'x = 3', highlight: false, clearBoard: true },
    }).state
    expect(m3.math.highlightedStepId).toBeNull()

    // code_apply_patch error guards + hunks on new file + line bounds
    expect(() => transitionCourseState(m3, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: { beatId: 'b2', filePath: 'a.py', language: 'python', mode: 'replace' },
    })).toThrow(/full_content/)
    expect(() => transitionCourseState(m3, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: { beatId: 'b2', filePath: 'a.py', language: 'python', mode: 'hunks' },
    })).toThrow(/hunks is required/)
    const fromEmptyHunk = transitionCourseState(m3, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: {
        beatId: 'b2',
        filePath: 'new.py',
        language: 'python',
        mode: 'hunks',
        hunks: [{ start_line: 1, delete_count: 0, insert_lines: ['print(1)'] }],
      },
    }).state
    expect(fromEmptyHunk.code.files['new.py']?.content).toBe('print(1)')
    expect(() => transitionCourseState(fromEmptyHunk, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: {
        beatId: 'b2',
        filePath: 'big.py',
        language: 'python',
        mode: 'replace',
        fullContent: 'x'.repeat(20),
      },
    }, { ...DEFAULT_COURSE_CONFIG, maxCodeBytes: 10 })).toThrow(/exceeds maximum size/)
    expect(() => transitionCourseState(fromEmptyHunk, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: {
        beatId: 'b2',
        filePath: 'new.py',
        language: 'python',
        mode: 'replace',
        fullContent: 'a\nb',
        highlightLines: [0],
      },
    })).toThrow(/integer >= 1/)
    expect(() => transitionCourseState(fromEmptyHunk, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: {
        beatId: 'b2',
        filePath: 'new.py',
        language: 'python',
        mode: 'replace',
        fullContent: 'a\nb',
        highlightLines: [5],
      },
    })).toThrow(/exceeds file line count/)

    // SPEAK_BEAT speechRate and pauseAfterMs guards
    expect(() => transitionCourseState(fromEmptyHunk, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '测试语速边界。',
      speechRate: 2.0,
    })).toThrow(/speech_rate/)
    expect(() => transitionCourseState(fromEmptyHunk, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '测试停顿边界。',
      pauseAfterMs: 5000,
    })).toThrow(/pause_after_ms/)

    // ENTER_CHECKPOINT / SUBMIT_CHECKPOINT / SKIP_CHECKPOINT / COMPLETE_COURSE guards
    expect(() => transitionCourseState(fromEmptyHunk, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-bad-1',
      beatId: 'b1',
      kind: 'single_choice',
      question: 'Pick one?',
      options: [{ id: 'A', label: 'Only one' }],
    })).toThrow(/at least 2 options/)
    expect(() => transitionCourseState(fromEmptyHunk, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-bad-2',
      beatId: 'b1',
      kind: 'single_choice',
      question: 'Pick one?',
      options: [{ id: 'A', label: 'One' }, { id: 'A', label: 'Dup' }],
    })).toThrow(/duplicate checkpoint option id/)

    const cpState = transitionCourseState(fromEmptyHunk, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-1',
      beatId: 'b1',
      kind: 'short_answer',
      question: 'Why?',
      allowSkip: true,
    }).state

    const corruptedTeachingWithCp: CourseState = { ...cpState, phase: 'TEACHING' }
    expect(() => transitionCourseState(corruptedTeachingWithCp, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-2',
      beatId: 'b2',
      kind: 'short_answer',
      question: 'Another?',
    })).toThrow(/is still active/)
    expect(() => transitionCourseState(corruptedTeachingWithCp, {
      type: 'COMPLETE_COURSE',
      summary: 'done',
    })).toThrow(/is unsettled/)

    expect(() => transitionCourseState(cpState, {
      type: 'SUBMIT_CHECKPOINT',
      checkpointId: 'cp-1',
      answer: 'ok',
      elapsedMs: -5,
    })).toThrow(/elapsedMs/)
    const cpNullState: CourseState = { ...cpState, activeCheckpoint: null }
    expect(() => transitionCourseState(cpNullState, {
      type: 'SUBMIT_CHECKPOINT',
      checkpointId: 'cp-1',
      answer: 'ok',
      elapsedMs: 10,
    })).toThrow(/active checkpoint "none"/)
    expect(() => transitionCourseState(cpState, {
      type: 'SKIP_CHECKPOINT',
      checkpointId: 'wrong-id',
    })).toThrow(/does not match active checkpoint/)
    expect(() => transitionCourseState(cpNullState, {
      type: 'SKIP_CHECKPOINT',
      checkpointId: 'cp-1',
    })).toThrow(/active checkpoint "none"/)

    // RAISE_HAND / UPDATE_QA_STATUS / RESUME_FROM_QA guards
    expect(() => transitionCourseState(fromEmptyHunk, {
      type: 'RAISE_HAND',
      qaSessionId: SessionId('qa-1'),
      anchor: { pane: 'math' },
      audioOffsetMs: -1,
    })).toThrow(/audioOffsetMs/)
    const qaState = transitionCourseState(fromEmptyHunk, {
      type: 'RAISE_HAND',
      qaSessionId: SessionId('qa-1'),
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    }).state
    expect(() => transitionCourseState(qaState, {
      type: 'UPDATE_QA_STATUS',
      qaSessionId: SessionId('qa-other'),
      answerStatus: 'completed',
    })).toThrow(/does not match active QA/)
    const qaNullState: CourseState = { ...qaState, activeQa: null }
    expect(() => transitionCourseState(qaNullState, {
      type: 'UPDATE_QA_STATUS',
      qaSessionId: SessionId('qa-1'),
      answerStatus: 'completed',
    })).toThrow(/active QA session "none"/)
    expect(() => transitionCourseState(qaNullState, {
      type: 'RESUME_FROM_QA',
      qaSessionId: SessionId('qa-1'),
    })).toThrow(/active QA session "none"/)
    const qaWithText = transitionCourseState(qaState, {
      type: 'UPDATE_QA_STATUS',
      qaSessionId: SessionId('qa-1'),
      answerStatus: 'completed',
      answerText: 'Brief answer',
    }).state
    expect(qaWithText.activeQa?.answerText).toBe('Brief answer')

    // COMPLETE_COURSE without summary -> COMPLETED with lastSummary: null and stage preserved
    const completed = transitionCourseState(fromEmptyHunk, { type: 'COMPLETE_COURSE' }).state
    expect(completed.phase).toBe('COMPLETED')
    expect(completed.lastSummary).toBeNull()
    expect(completed.outline).not.toBeNull()
    expect(renderCoursePhasePrompt(completed)).toBe('')
  })

  it('covers prompts parsing, rendering, and registration fallbacks', async () => {
    expect(() => parseCourseSkillMarkdown('no frontmatter')).toThrow(/missing YAML frontmatter/)
    expect(() => parseCourseSkillMarkdown('---\nname: only-name\n---\nbody')).toThrow(/requires non-empty/)
    const parsedNoWhen = parseCourseSkillMarkdown([
      '---',
      '# comment line',
      '',
      'malformed-no-colon',
      'name: custom-course',
      'description: "Short desc"',
      '---',
      'Skill body content.',
    ].join('\n'))
    expect(parsedNoWhen.whenToUse).toBeUndefined()

    const planningEmpty: CourseState = { ...createInitialCourseState(), phase: 'PLANNING' }
    expect(renderCoursePhasePrompt(planningEmpty)).toContain('[Course Phase: PLANNING]')
    const planningWithLevel: CourseState = {
      ...planningEmpty,
      planningTopic: 'Mechanics',
      planningTargetLevel: 'undergrad',
    }
    expect(renderCoursePhasePrompt(planningWithLevel)).toContain('Level: undergrad')

    const teachingNoOutline: CourseState = { ...createInitialCourseState(), phase: 'TEACHING' }
    expect(renderCoursePhasePrompt(teachingNoOutline)).toContain('[Course Phase: TEACHING]')

    const checkpointNull: CourseState = { ...createInitialCourseState(), phase: 'CHECKPOINT' }
    expect(renderCoursePhasePrompt(checkpointNull)).toContain('active checkpoint')

    expect(buildCourseQaTutorPrompt('   ')).not.toContain('Captured stage context:')

    const bareCtx = new Context()
    onTestFinished(() => bareCtx.fiber.dispose())
    const noopDispose = registerCourseQaTutorPrompt(bareCtx, SessionId('qa-x'), 'ctx')
    expect(() => { noopDispose() }).not.toThrow()

    await bareCtx.plugin(SystemPrompt)
    await bareCtx.plugin(SkillRegistry)
    const dir = mkdtempSync(join(tmpdir(), 'course-skill-'))
    onTestFinished(() => { rmSync(dir, { recursive: true, force: true }) })
    const customSkillFile = join(dir, 'skill.md')
    writeFileSync(customSkillFile, '---\nname: temp-skill\ndescription: Temp desc\n---\nTemp body\n', 'utf8')
    const disposeSkill = registerCourseSkill(bareCtx, customSkillFile)
    expect((await bareCtx.skills.get('temp-skill'))?.whenToUse).toBeUndefined()
    disposeSkill()

    // CourseService registers course prompt section; assembling without agent returns empty
    await bareCtx.plugin(MemoryTestSessionDataService)
    await bareCtx.plugin(SessionStore)
    await bareCtx.plugin(SessionProjectionRegistry)
    await bareCtx.plugin(ToolRuntime)
    await bareCtx.plugin(NativeToolRegistry)
    await bareCtx.plugin(CourseService)
    const assembled = bareCtx.systemPrompt.assemble({})
    expect(assembled).not.toContain('[Course Phase:')
  })

  it('covers qa-context fallback branches and mock QA chunks for code and sim', () => {
    const codeCtx = serializeQaAnchorContext(
      {
        mathSteps: [],
        highlightedMathStepId: null,
        codeFiles: {
          'demo.py': {
            filePath: 'demo.py',
            language: 'python',
            content: 'a = 1\nb = 2\nc = 3',
            revision: 2,
            highlightLines: [2],
            lastAnnotations: [],
            runOutput: { stdout: '  ', stderr: 'warn: check', exit_code: 1 },
          },
        },
        activeCodeFile: 'demo.py',
        sim: null,
        simParams: {},
        beatId: null,
      },
      { pane: 'code' },
    )
    expect(codeCtx.title).toContain('demo.py · L2')
    expect(codeCtx.promptBlock).toContain('warn: check')

    const codeExcerptCtx = serializeQaAnchorContext(
      {
        mathSteps: [],
        highlightedMathStepId: null,
        codeFiles: {},
        activeCodeFile: null,
        sim: null,
        simParams: {},
        beatId: null,
      },
      { pane: 'code', excerpt: 'def f(): pass' },
    )
    expect(codeExcerptCtx.title).toContain('unknown-file · entire file')
    expect(codeExcerptCtx.summary).toContain('def f(): pass')
    expect(buildMockQaAnswerChunks(codeExcerptCtx, '   ').join('')).toContain('欧拉-克罗默')

    const simFallbackCtx = serializeQaAnchorContext(
      {
        mathSteps: [],
        highlightedMathStepId: null,
        codeFiles: {},
        activeCodeFile: null,
        sim: null,
        simParams: { customKey: true },
        beatId: null,
      },
      { pane: 'sim' },
    )
    expect(simFallbackCtx.title).toContain('unknown-sim')
    expect(simFallbackCtx.promptBlock).toContain('customKey(customKey)=true')
    expect(buildMockQaAnswerChunks(simFallbackCtx, '为什么').join('')).toContain('参数影响')

    const simEmptyParamsCtx = serializeQaAnchorContext(
      {
        mathSteps: [],
        highlightedMathStepId: null,
        codeFiles: {},
        activeCodeFile: null,
        sim: {
          simId: 'pendulum',
          beatId: 'b1',
          title: 'Pendulum',
          renderer: 'svg',
          htmlBundle: VALID_SIM_HTML,
          controls: [{ kind: 'slider', name: 'k', label: 'Stiffness', min: 1, max: 10, step: 1, default_value: 2 }],
          params: { k: 2 },
          autoPlay: true,
          aspectRatio: '16:9',
          mountRevision: 1,
        },
        simParams: {},
        beatId: 'b1',
      },
      { pane: 'sim' },
    )
    expect(simEmptyParamsCtx.promptBlock).toContain('default parameters')
  })

  it('covers qa-fork error paths and boundary clamping', async () => {
    expect(selectCourseForkBoundary([])).toBeUndefined()
    const sampleEvents: SessionEvent[] = [
      { seq: SessionSeq(0), time: 1, type: 'session/end-seed', data: {} },
      { seq: SessionSeq(1), time: 2, type: 'session/end-seed', data: {} },
    ]
    expect(selectCourseForkBoundary(sampleEvents, 1)).toBe(SessionSeq(0))
    const gapEvents: SessionEvent[] = [
      { seq: SessionSeq(5), time: 1, type: 'session/end-seed', data: {} },
    ]
    expect(selectCourseForkBoundary(gapEvents)).toBeUndefined()
    expect(() => buildCourseQaForkSeed(sampleEvents, SessionSeq(5))).toThrow(CourseError)

    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)

    // 1. Origin side/subagent rejected
    const sideId = SessionId('side-main')
    const sideData = await ctx.sessionData.create(sideId, { origin: 'side' })
    const sideSession = (ctx.sessions as SessionStore).prepare(sideData, { mode: 'create' })
    await expect(forkCourseQaSession(ctx, sideSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })).rejects.toThrow(/cannot fork a course Q&A session from a side/)

    // 2. Missing ctx.agents rejected
    const mainId = SessionId('fork-err-main')
    const mainData = await ctx.sessionData.create(mainId, { cwd: '/workspace/demo' })
    const mainSession = (ctx.sessions as SessionStore).prepare(mainData, { mode: 'create' })
    ctx.sessions.enter(mainSession)
    ctx.sessions.announce(mainSession)
    await expect(forkCourseQaSession(ctx, mainSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })).rejects.toThrow(/ctx.agents service is unavailable/)

    // 3. Empty main session events rejected
    await ctx.plugin(AgentRegistry)
    ctx.agents.setFactory(makeTestFactory(ctx, false))
    await expect(forkCourseQaSession(ctx, mainSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })).rejects.toThrow(/no committed events/)

    // 4. sourceView.fork failure (Error and non-Error) + cwd propagation + child without systemPrompt
    appendPluginRecord(mainSession, COURSE_STATE_RECORD, {
      version: 1,
      eventType: 'ABORT_COURSE',
      state: createInitialCourseState(),
    })
    const originalReadonlyView = mainSession.readonlyView.bind(mainSession)
    vi.spyOn(mainSession, 'readonlyView').mockImplementationOnce(() => ({
      ...originalReadonlyView(),
      fork: () => Promise.reject(new Error('disk full')),
    }))
    await expect(forkCourseQaSession(ctx, mainSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })).rejects.toThrow(/disk full/)

    vi.spyOn(mainSession, 'readonlyView').mockImplementationOnce(() => ({
      ...originalReadonlyView(),
      fork: vi.fn().mockRejectedValueOnce('raw-fork-fail'),
    }))
    await expect(forkCourseQaSession(ctx, mainSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })).rejects.toThrow(/raw-fork-fail/)

    // 5. Successful fork with cwd and child agentCtx lacking systemPrompt
    const okFork = await forkCourseQaSession(ctx, mainSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })
    expect(okFork.handle.agent.session.header.cwd).toBe('/workspace/demo')
    await okFork.handle.dispose()

    // 6. agents.createFromData failure (Error and non-Error)
    vi.spyOn(ctx.agents, 'createFromData').mockRejectedValueOnce(new Error('spawn crash'))
    await expect(forkCourseQaSession(ctx, mainSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })).rejects.toThrow(/spawn crash/)

    vi.spyOn(ctx.agents, 'createFromData').mockRejectedValueOnce('raw-spawn-fail')
    await expect(forkCourseQaSession(ctx, mainSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })).rejects.toThrow(/raw-spawn-fail/)
  })
})

describe('Host tts-host, index, remote, and tools coverage', () => {
  it('covers tts-host unavailable, deduplication, duration, and Edge-TTS provider stub', async () => {
    const emptySnapshot: SynthesisSnapshot = {
      selected: brandString<SynthesisProviderId>('missing'),
      providers: [],
    }
    expect(ttsStatusOfSnapshot(emptySnapshot)).toEqual({ state: 'unavailable' })

    const failedSnapshot: SynthesisSnapshot = {
      selected: brandString<SynthesisProviderId>('p1'),
      providers: [{
        id: brandString<SynthesisProviderId>('p1'),
        name: 'P1',
        location: 'cloud',
        audio: { encoding: 'pcm-s16le', sampleRate: 24_000 },
        maxCharacters: 600,
        voices: ['v1'],
        voice: 'v1',
        availability: { phase: 'failed', message: 'offline' },
      }],
    }
    expect(ttsStatusOfSnapshot(failedSnapshot).state).toBe('unavailable')
    expect(pcmS16LeDurationMs(0, 24_000)).toBe(0)
    expect(pcmS16LeDurationMs(100, 0)).toBe(0)

    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    const ac = new AbortController()

    // Backend without ctx.textToSpeech mounted
    const backend = createHostTextToSpeechBackend(ctx)
    expect(backend.isAvailable()).toBe(false)
    await expect(backend.synthesize({ beatId: 'b1', text: '正常文本。', speechRate: 1 }, ac.signal))
      .rejects.toThrow(/not mounted/)

    // streamHostBeatPcmFrames invalid script & missing selected provider
    const invalidGen = streamHostBeatPcmFrames(ctx, { text: '$x^2$' }, ac.signal)
    await expect(invalidGen.next()).rejects.toThrow(CourseError)

    await ctx.plugin(TextToSpeech, { defaultProvider: brandString<SynthesisProviderId>('dup-tts') })
    const missingProvGen = streamHostBeatPcmFrames(ctx, { text: '没有提供者。' }, ac.signal)
    await expect(missingProvGen.next()).rejects.toThrow(CourseError)

    // Duplicate status emission in followHostTtsStatus + explicit voice in streamHostBeatPcmFrames
    const listeners = new Set<() => void>()
    const availability: SynthesisAvailability = { phase: 'ready' }
    const provider: SynthesisProvider = {
      info: {
        id: brandString<SynthesisProviderId>('dup-tts'),
        name: 'Dup TTS',
        location: 'cloud',
        audio: { encoding: 'pcm-s16le', sampleRate: 16_000 },
        maxCharacters: 600,
        voices: ['v1', 'v2'],
      },
      availability: {
        snapshot: () => availability,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
      },
      synthesize() {
        let sent = false
        return {
          [Symbol.asyncIterator]() {
            return {
              next() {
                if (sent) return Promise.resolve({ value: undefined, done: true })
                sent = true
                return Promise.resolve({ value: new Uint8Array(640), done: false })
              },
            }
          },
        }
      },
    }
    ctx.textToSpeech.register(provider)

    const followAc = new AbortController()
    const followStream = followHostTtsStatus(ctx, followAc.signal)
    const first = await followStream.next()
    expect(first.done).toBe(false)
    if (!first.done) {
      expect(first.value.state).toBe('ready')
    }
    // Emit identical snapshot -> deduplicated, then abort to exit cleanly
    for (const fn of listeners) fn()
    followAc.abort()
    await followStream.next().catch(() => {})

    const frames = []
    for await (const frame of streamHostBeatPcmFrames(ctx, { text: '你好世界。', voice: 'v2' }, ac.signal)) {
      frames.push(frame)
    }
    expect(frames.length).toBeGreaterThan(0)
  })

  it('covers CourseService config overrides, synthesizeBeatAudio, serialization, and CourseRemoteController edges', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CourseService, {
      maxLatexBytes: 4096,
      maxCodeBytes: 8192,
      maxSimBundleBytes: 16_384,
      maxSpokenScriptChars: 400,
    } as CourseConfig)
    ctx.agents.setFactory(makeTestFactory(ctx, true))

    const sessionId = SessionId('host-cov-main')
    const data = await ctx.sessionData.create(sessionId, {})
    const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)
    const mainAgent = makeStubAgent(ctx, session, 'idle')
    ctx.agents.enter(mainAgent.agent)

    // Invoke every @Remote resources.session extractor via remoteMethods()
    const controller = ctx.courseRemote
    const markers = remoteMethods(controller)
    const sessionScoped = markers.filter(m => m.resources?.['session'] !== undefined)
    expect(sessionScoped.length).toBeGreaterThanOrEqual(7)
    for (const marker of sessionScoped) {
      const reader = marker.resources?.['session']
      if (marker.method === 'scheduleReview') {
        expect(reader?.({ sourceSessionId: sessionId })).toBe(sessionId)
        expect(reader?.({})).toBeUndefined()
      } else {
        expect(reader?.({ sessionId })).toBe(sessionId)
      }
    }

    // CourseService.synthesizeBeatAudio without TTS mounted rejects with CourseError
    await expect(ctx.course.synthesizeBeatAudio(
      { beatId: 'b1', text: '测试音频合成。', speechRate: 1 },
      new AbortController().signal,
    )).rejects.toThrow(CourseError)

    // skipCheckpoint with reason, raiseHand with explicit qaSessionId + forkSession + no question,
    // concurrent runSerialized queue, completeCourse without summary
    ctx.course.startPlanning(session, { topic: 'Coverage' })
    ctx.course.commitOutline(session, { courseId: 'c-cov', title: 'Cov', beatsCount: 1 })
    ctx.course.enterCheckpoint(session, {
      checkpointId: 'cp-r',
      beatId: 'b1',
      kind: 'short_answer',
      question: 'Q?',
      allowSkip: true,
    })
    await ctx.course.skipCheckpoint(session, { checkpointId: 'cp-r', reason: 'already mastered' })
    const skipMsg = mainAgent.followup.mock.calls[0]?.[0]
    const skipBlock = skipMsg?.content[0]
    expect(skipBlock?.type === 'text' ? skipBlock.text : '').toContain('already mastered')

    const explicitQaId = SessionId('explicit-qa-child')
    const raised = await ctx.course.raiseHand(session, {
      anchor: { pane: 'math' },
      qaSessionId: explicitQaId,
      forkSession: true,
      audioOffsetMs: 0,
    })
    expect(raised.state.activeQa?.qaSessionId).toBe(explicitQaId)

    // Two concurrent serialized updates exercise sessionLocks contention branch
    await Promise.all([
      ctx.course.updateQaAnswerStatus(session, { qaSessionId: explicitQaId, answerStatus: 'streaming', answerText: 'a' }),
      ctx.course.updateQaAnswerStatus(session, { qaSessionId: explicitQaId, answerStatus: 'completed' }),
    ])
    await ctx.course.resumeFromQa(session, { qaSessionId: explicitQaId, summaryNote: 'Resolved' })
    ctx.course.completeCourse(session)
    expect(ctx.course.getState(session).lastSummary).toBeNull()

    // CourseRemoteController failure mapping branches:
    // - COURSE_FORK_FAILED -> course/fork-failed
    // - activeQa === null -> course/fork-failed (RemoteError passthrough)
    // - generic non-CourseError / SpeechSynthesisError passthrough
    // - missing course service -> course/invalid-transition
    ctx.course.startPlanning(session, { topic: 'Remote Err' })
    ctx.course.commitOutline(session, { courseId: 'c-err', title: 'Err', beatsCount: 1 })
    ctx.course.speakBeat(session, { beatId: 'b1', spokenScript: '正常口播。' })

    vi.spyOn(ctx.course, 'raiseHand').mockRejectedValueOnce(new CourseError('fork broke', 'COURSE_FORK_FAILED'))
    await expect(controller.raiseHand({
      sessionId,
      anchor: { pane: 'math' },
      simParamsSnapshot: { k: 2 },
      audioOffsetMs: 0,
    }, new AbortController().signal)).rejects.toMatchObject({ code: 'course/fork-failed' })

    vi.spyOn(ctx.course, 'raiseHand').mockResolvedValueOnce({
      state: { ...ctx.course.getState(session), activeQa: null },
      previousPhase: 'TEACHING',
      nextPhase: 'PAUSED_QA',
      eventType: 'RAISE_HAND',
    })
    await expect(controller.raiseHand({
      sessionId,
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    }, new AbortController().signal)).rejects.toMatchObject({ code: 'course/fork-failed' })

    vi.spyOn(ctx.course, 'abortCourse').mockImplementationOnce(() => {
      throw new SpeechSynthesisError('service-unavailable', 'tts down')
    })
    await expect(controller.abortCourse({ sessionId, reason: 'stop' }))
      .rejects.toMatchObject({ code: 'course/synthesis-failed' })

    vi.spyOn(ctx.course, 'abortCourse').mockImplementationOnce(() => {
      throw new Error('unexpected boom')
    })
    await expect(controller.abortCourse({ sessionId, reason: 'stop' }))
      .rejects.toThrow('unexpected boom')

    // Non-Error rejection during synthesizeBeat stream -> synthesisFailure(String(error))
    vi.spyOn(ctx, 'get').mockImplementation((key: string) => {
      if (key === 'course') return undefined
      return undefined
    })
    await expect(controller.abortCourse({ sessionId, reason: 'stop' }))
      .rejects.toMatchObject({ code: 'course/invalid-transition' })
    vi.restoreAllMocks()
  })

  it('covers all 8 tools isConcurrencySafe, presentCall, and optional parameter branches', async () => {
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

    const sessionId = SessionId('tools-cov-session')
    const data = await ctx.sessionData.create(sessionId, {})
    const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)
    const { agent } = makeStubAgent(ctx, session, 'idle')

    const callTool = (name: string, args: unknown) => executeToolFixture(ctx, {
      signal: new AbortController().signal,
      callId: brandString<ToolCallId>(`cov-${name}-${Math.random()}`),
      name,
      arguments: args,
      agent,
    })

    // Exercise isConcurrencySafe + presentCall on every registered course tool
    const sampleInputs: readonly [string, Record<string, unknown>][] = [
      ['course_start_planning', { topic: 'T' }],
      ['course_commit_outline', { title: 'Title', beats_count: 2 }],
      ['course_complete', { summary: 'Done' }],
      ['math_append_step', { beat_id: 'b1', step_id: 's1', latex: 'x=1', label: 'Labeled' }],
      ['math_append_step', { beat_id: 'b1', step_id: 's2', latex: 'x=2' }],
      ['code_apply_patch', { beat_id: 'b1', file_path: 'a.py', language: 'python', mode: 'replace', full_content: '' }],
      ['stage_mount_sim', { beat_id: 'b1', sim_id: 'sim1', title: 'Sim', renderer: 'svg', html_bundle: VALID_SIM_HTML, controls: [] }],
      ['speak_beat', { beat_id: 'b1', spoken_script: '你好世界。' }],
      ['checkpoint_prompt', { beat_id: 'b1', checkpoint_id: 'cp1', kind: 'short_answer', question: 'Why?' }],
    ]
    for (const [name, args] of sampleInputs) {
      const tool = ctx.tools.get(name)
      expect(tool).toBeDefined()
      expect(tool?.isConcurrencySafe?.(args)).toBe(false)
      const presented = tool?.presentCall?.(args)
      expect(presented?.card).toBe('generic')
    }

    // Exercise optional parameter branches during execution
    const rStart = await callTool('course_start_planning', { topic: 'Minimal Topic' })
    expect(rStart.isError).toBe(false)
    ctx.course.reportPlanningProgress(session, { kind: 'math', label: 'formula-precheck' })
    expect(ctx.course.getState(session).planningArtifacts).toEqual([
      { kind: 'math', label: 'formula-precheck' },
    ])

    const rCommit = await callTool('course_commit_outline', {
      course_id: 'explicit-course-id',
      title: 'Explicit Course',
      beats_count: 2,
      verified_artifacts: [{ kind: 'math', label: 'formula-1' }],
    })
    expect(rCommit.isError).toBe(false)

    const rMath = await callTool('math_append_step', {
      beat_id: 'b1',
      step_id: 's1',
      latex: 'F = ma',
      display_mode: false,
      highlight: false,
      derived_from: [],
      clear_board: true,
    })
    expect(rMath.isError).toBe(false)

    const rCodeEmpty = await callTool('code_apply_patch', {
      beat_id: 'b1',
      file_path: 'empty.py',
      language: 'python',
      mode: 'replace',
      full_content: '',
      run_output: { command: 'python empty.py', stdout: '', stderr: '', exit_code: 0 },
    })
    expect(rCodeEmpty.isError).toBe(false)

    const rCodeHunk = await callTool('code_apply_patch', {
      beat_id: 'b1',
      file_path: 'empty.py',
      language: 'python',
      mode: 'hunks',
      hunks: [{ start_line: 1, delete_count: 0, insert_lines: ['x = 1'], annotation: 'init' }],
      highlight_lines: [1],
    })
    expect(rCodeHunk.isError).toBe(false)

    const rSimNoControls = await callTool('stage_mount_sim', {
      beat_id: 'b1',
      sim_id: 'sim-empty',
      title: 'Empty Sim',
      renderer: 'canvas',
      html_bundle: VALID_SIM_HTML,
      controls: [],
    })
    expect(rSimNoControls.isError).toBe(false)

    const rSpeakSim = await callTool('speak_beat', {
      beat_id: 'b1',
      spoken_script: '这是一段纯中文的正常口播内容。',
      sync_target: { pane: 'sim', sim_id: 'sim-empty' },
    })
    expect(rSpeakSim.isError).toBe(false)

    const rSpeakCode = await callTool('speak_beat', {
      beat_id: 'b2',
      spoken_script: '接着我们来看第一行代码。',
      sync_target: { pane: 'code', code_lines: [1] },
    })
    expect(rSpeakCode.isError).toBe(false)

    const rCp = await callTool('checkpoint_prompt', {
      beat_id: 'b2',
      checkpoint_id: 'cp-opt',
      kind: 'short_answer',
      question: 'Explain why?',
      anchor: { pane: 'math' },
      allow_skip: false,
    })
    expect(rCp.isError).toBe(false)

    // Submit checkpoint then complete
    await ctx.course.submitCheckpoint(session, { checkpointId: 'cp-opt', answer: 'Because.', elapsedMs: 100 })
    const rComplete = await callTool('course_complete', { summary: 'All done.' })
    expect(rComplete.isError).toBe(false)
  })

  it('deduplicates unchanged sim.htmlBundle and code content in v2 plugin:course/state records and hydrates faithfully', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CourseService)

    const id = SessionId('course-v2-compact')
    const data = await ctx.sessionData.create(id)
    const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)

    ctx.course.startPlanning(session, { topic: 'Compact log test' })
    ctx.course.commitOutline(session, { courseId: 'c-v2', title: 'Compact', beatsCount: 2 })
    ctx.course.applyCodePatch(session, {
      beatId: 'b1',
      filePath: 'demo.py',
      language: 'python',
      mode: 'replace',
      fullContent: 'x = 1\nprint(x)',
    })
    const bigHtml = `<canvas></canvas><script>window.DshSim.onInit(()=>{});/*${'a'.repeat(500)}*/</script>`
    ctx.course.mountSim(session, {
      beatId: 'b1',
      simId: 'sim-v2',
      title: 'Sim V2',
      renderer: 'canvas',
      htmlBundle: bigHtml,
      controls: [],
    })
    // Subsequent transitions do not modify code content or sim htmlBundle -> stored as null in v2
    ctx.course.speakBeat(session, { beatId: 'b1', spokenScript: '这是第一拍口播。' })
    ctx.course.applyMathStep(session, { beatId: 'b2', stepId: 's1', latex: 'E = mc^2' })

    const events = await session.readEvents()
    const records = events
      .map(ev => pluginRecordOf(ev))
      .filter(rec => rec?.type === COURSE_STATE_RECORD)
      .map(rec => rec!.data as CourseRecordPayload)

    const lastRecord = records.at(-1)!
    expect(lastRecord.version).toBe(2)
    if (lastRecord.version === 2) {
      expect(lastRecord.state.sim?.htmlBundle).toBeNull()
      expect(lastRecord.state.code.files['demo.py']?.content).toBeNull()
    }

    // Replaying all records through a fresh projection recovers the complete htmlBundle & code content
    const proj = createCourseProjection()
    let folded = proj.init(session.header, SessionLogOffset(0))
    for (const ev of events) {
      folded = proj.apply(folded, ev)
    }
    const hydrated = proj.wire.view(folded)
    expect(hydrated?.sim?.htmlBundle).toBe(bigHtml)
    expect(hydrated?.code.files['demo.py']?.content).toBe('x = 1\nprint(x)')
    expect(hydrated?.unspokenVisualCount).toBe(1)
  })

  it('registers Host /course [topic] command with attachment support and phase guards', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CommandRuntime)
    await ctx.plugin(CourseService)

    const data = await ctx.sessionData.create(SessionId('course-cmd-test'), {})
    const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)
    const stub = makeStubAgent(ctx, session, 'idle')

    const courseCmd = ctx.commands.find(stub.agent, 'course')
    expect(courseCmd).toBeDefined()
    expect(courseCmd!.definitionId).toBe(COURSE_COMMAND_DEFINITION_ID)
    expect(courseCmd!.name).toBe('course')
    expect(courseCmd!.input).toEqual({ hint: '[topic]', attachments: true })

    // 1. Bare `/course` without topic or attachments leaves state IDLE
    const bare = await courseCmd!.handler({
      agent: stub.agent,
      rawInput: '   ',
      attachments: [],
      signal: new AbortController().signal,
    } as never)
    expect(bare.kind).toBe('success')
    expect(ctx.course.getState(session).phase).toBe('IDLE')
    expect(stub.followup).not.toHaveBeenCalled()

    // 2. `/course Fourier transforms` enters PLANNING and enqueues a course-start followup
    const started = await courseCmd!.handler({
      agent: stub.agent,
      rawInput: ' Fourier transforms ',
      attachments: [],
      signal: new AbortController().signal,
    } as never)
    expect(started.kind).toBe('success')
    expect(started.text).toContain('Fourier transforms')
    expect(ctx.course.getState(session).phase).toBe('PLANNING')
    expect(ctx.course.getState(session).planningTopic).toBe('Fourier transforms')
    expect(stub.followup).toHaveBeenCalledTimes(1)

    // 3. Re-invoking `/course` with a topic while already PLANNING fails cleanly
    const rejected = await courseCmd!.handler({
      agent: stub.agent,
      rawInput: 'Another topic',
      attachments: [],
      signal: new AbortController().signal,
    } as never)
    expect(rejected.kind).toBe('success')
    expect(rejected.text).toContain('planning')
    expect(rejected.text).not.toContain('PLANNING')

    // 4. After completing a lesson to COMPLETED, `/course` with attachments launches a new lesson cleanly
    ctx.course.commitOutline(session, { courseId: 'c-cmd', title: 'Fourier', beatsCount: 1 })
    ctx.course.completeCourse(session, 'Done.')
    expect(ctx.course.getState(session).phase).toBe('COMPLETED')

    const attachmentBlock = {
      type: 'image' as const,
      data: 'AA==',
      mimeType: 'image/png',
    }
    const withAttachment = await courseCmd!.handler({
      agent: stub.agent,
      rawInput: '',
      attachments: [attachmentBlock as never],
      signal: new AbortController().signal,
    } as never)
    expect(withAttachment.kind).toBe('success')
    expect(ctx.course.getState(session).phase).toBe('PLANNING')
    expect(ctx.course.getState(session).planningTopic).toBe('Attached study material')
    expect(ctx.course.getState(session).planningGoal).toContain('1 attached study item')
    expect(stub.followup).toHaveBeenCalledTimes(2)
    const secondFollowup = stub.followup.mock.calls[1]?.[0] as { content: readonly unknown[] }
    expect(secondFollowup.content[0]).toEqual(attachmentBlock)
  })
})
