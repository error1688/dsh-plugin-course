import { spawnSync } from 'node:child_process'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import SandboxPolicyService, { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { buildSessionHeader, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import ShellExecutor from '@deepseek-ai/dsh-shell'
import type { ShellExecRequest, ShellExecSpec, ShellExecution, ShellRunResult } from '@deepseek-ai/dsh-shell'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import type WorkingDirectoryService from '@deepseek-ai/dsh-working-directory'
import CourseService from '../src/index.ts'
import { COURSE_TOOL_NAMES } from '../src/tools.ts'
import { createCourseProjection } from '../src/projection.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import { executeCourseLabCode, resolveLabCommand } from '../src/lab-runner.ts'
import { serializeHostQaContext } from '../src/qa-fork.ts'
import { validateSafeMediaUrl, validateSafeSourceUri, validateSimControls } from '../src/validators.ts'
import { compactCourseStateForRecord, COURSE_STATE_RECORD } from '../src/projection.ts'
import {
  buildSandboxedSimDocument,
  SIM_CSP_POLICY,
  SIM_SANDBOX_FLAGS,
  validateSimParamMap,
} from '../src/sim-protocol.ts'
import type { SimControl } from '../src/types.ts'
import { makeStubAgent, MemoryTestSessionDataService } from './helpers.ts'

const testSignal = new AbortController().signal
let callSeq = 0

class StubShellExecutor extends ShellExecutor {
  readonly calls: ShellExecSpec[] = []
  private readonly responder: (spec: ShellExecSpec) => ShellRunResult

  constructor(ctx: Context, responder: (spec: ShellExecSpec) => ShellRunResult) {
    super(ctx)
    this.responder = responder
  }

  resolve(request: ShellExecRequest): ShellExecSpec {
    return {
      command: request.command,
      workdir: request.workdir ?? '/tmp',
      timeoutMs: request.timeoutMs ?? 5000,
      onExpiry: request.onExpiry ?? 'kill',
      stdoutMaxBytes: request.stdoutMaxBytes ?? 32_768,
      ...(request.stdin === undefined ? {} : { stdin: request.stdin }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      sandboxPolicy: request.sandboxPolicy,
    }
  }

  execute(spec: ShellExecSpec): Promise<ShellExecution> {
    this.calls.push(spec)
    const runResult = this.responder(spec)
    const emptyReader = {
      read: () => ({ text: '', nextOffset: 0, truncated: false }),
      size: () => 0,
    }
    const execution: ShellExecution = {
      status: 'completed',
      exitCode: runResult.exitCode,
      signal: runResult.signal,
      done: Promise.resolve(),
      observed: { stdout: emptyReader as never, stderr: emptyReader as never },
      readOutput: () => ({ delta: '', lossy: false }),
      kill: () => false,
      result: () => Promise.resolve(runResult),
    }
    return Promise.resolve(execution)
  }
}

async function setupContext(options?: {
  readonly withShell?: (spec: ShellExecSpec) => ShellRunResult
  readonly withUserQuestions?: boolean
}) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(MemoryTestSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  let shellStub: StubShellExecutor | undefined
  if (options?.withShell !== undefined) {
    shellStub = new StubShellExecutor(ctx, options.withShell)
  }
  if (options?.withUserQuestions) {
    await ctx.plugin(UserQuestionService)
  }
  await ctx.plugin(CourseService)
  return { ctx, shellStub }
}

async function createSessionAndAgent(ctx: Context, rawId: string) {
  const id = SessionId(rawId)
  const header = buildSessionHeader(id)
  const data = await ctx.sessionData.create(id, {
    ...(header.origin === undefined ? {} : { origin: header.origin }),
  })
  const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  const stub = makeStubAgent(ctx, session)
  return { session, agent: stub.agent, followup: stub.followup }
}

function invokeTool(ctx: Context, name: string, args: unknown, agent: Agent) {
  return executeToolFixture(ctx, {
    signal: testSignal,
    callId: brandString<ToolCallId>(`phaseB-call-${++callSeq}`),
    name,
    arguments: args,
    agent,
  })
}

const STUDIO_HTML_BUNDLE = '<div id="app">Studio</div><script>window.DshSim.onInit(()=>{})</script>'

describe('Phase B Host: Universal Stage, Open Studio, Sandboxed Lab Runner, Source & Tiered Launch', () => {
  it('registers the 3 new polymorphic stage tools alongside the 8 legacy tools', async () => {
    const { ctx } = await setupContext()
    expect(COURSE_TOOL_NAMES).toContain('stage_present')
    expect(COURSE_TOOL_NAMES).toContain('stage_patch')
    expect(COURSE_TOOL_NAMES).toContain('stage_layout')
    expect(ctx.tools.getAll().map(tool => tool.name).sort()).toEqual([...COURSE_TOOL_NAMES].sort())
  })

  it('Scenario 1 (B1 + B2 + B6): instant fast-launch and annotated poetry/foreign-language close reading', async () => {
    const { ctx } = await setupContext()
    const { session, agent } = await createSessionAndAgent(ctx, 'phaseB-poetry')

    // Fast-launch skips PLANNING directly into TEACHING
    const instant = await invokeTool(ctx, 'course_start_planning', {
      topic: 'Japanese Haiku Close Reading',
      title: 'Basho Frog Haiku',
      start_mode: 'instant',
      planned_beats_count: 3,
    }, agent)
    expect(instant.isError).toBe(false)
    expect(ctx.course.getState(session).phase).toBe('TEACHING')
    expect(ctx.course.getState(session).startMode).toBe('instant')

    // Present an Annotated Canvas with bilingual comparison + furigana term notes
    const presented = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'haiku-canvas',
      kind: 'canvas',
      title: 'Furuike ya — Close Reading',
      subtitle: 'Matsuo Basho (1686)',
      markdown: 'Listen for the sudden break between stillness and motion.',
      blocks: [
        {
          block_id: 'verse-1',
          kind: 'comparison',
          title: 'Opening Verse',
          content: '古池や 蛙飛びこむ 水の音',
          parallel_content: 'An old silent pond — a frog jumps into the pond, splash! Silence again.',
          parallel_label: 'English Translation',
          badge: '5-7-5',
          annotations: [
            { term: '古池', reading: 'ふるいけ (furuike)', tag: 'noun', note: 'Old pond symbolizing stillness.' },
            { term: 'や', reading: 'ya', tag: 'kireji', note: 'Cutting word creating a contemplative pause.' },
          ],
        },
      ],
    }, agent)
    expect(presented.isError).toBe(false)

    // Append a commentary block incrementally with stage_patch
    const patched = await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'haiku-canvas',
      append_blocks: [
        {
          block_id: 'kireji-note',
          kind: 'callout',
          title: 'Role of the Cutting Word',
          content: 'The syllable **ya** splits the poem into setting and action.',
        },
      ],
      highlighted_block_id: 'kireji-note',
    }, agent)
    expect(patched.isError).toBe(false)

    // speak_beat can sync directly by module_id + block_id without manually specifying pane
    const beat = await invokeTool(ctx, 'speak_beat', {
      beat_id: 'b2',
      spoken_script: 'Notice how the cutting word ya creates a quiet pause right before the frog leaps into the pond.',
      sync_target: { module_id: 'haiku-canvas', block_id: 'verse-1' },
    }, agent)
    expect(beat.isError).toBe(false)

    const state = ctx.course.getState(session)
    const mod = state.stage?.modules['haiku-canvas']
    expect(mod?.kind).toBe('canvas')
    if (mod?.kind === 'canvas') {
      expect(mod.blocks).toHaveLength(2)
      expect(mod.highlightedBlockId).toBe('verse-1')
    }
    expect(state.beatFrames[0]?.highlightedBlocks).toEqual({ 'haiku-canvas': 'verse-1' })

    // Q&A serialization works cleanly on the canvas module
    const qa = serializeHostQaContext(state, {
      pane: 'math',
      moduleId: 'haiku-canvas',
      moduleKind: 'canvas',
      refId: 'verse-1',
    })
    expect(qa.promptBlock).toContain('Annotated Canvas')
    expect(qa.promptBlock).toContain('古池や')
  })

  it('Scenario 2 (B3): editable SQL/Rust/TS lab with sandboxed ctx.shell runner and tutor submission', async () => {
    const { ctx, shellStub } = await setupContext({
      withShell: spec => ({
        exitCode: 0,
        signal: null,
        timedOut: false,
        aborted: false,
        timeoutMs: spec.timeoutMs,
        stdout: { text: 'dept | avg_salary\n-----+-----------\nEng  | 140000\n', truncated: false },
        stderr: { text: '', truncated: false },
      }),
    })
    const { session, agent, followup } = await createSessionAndAgent(ctx, 'phaseB-sql-lab')
    vi.spyOn(ctx.agents, 'get').mockReturnValue(agent)
    ctx.course.startInstantTeaching(session, { topic: 'SQL Window Functions' })

    // Present editable SQL lab
    const labRes = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'sql-lab',
      kind: 'lab',
      title: 'Window Function Practice',
      file_path: 'query.sql',
      language: 'sql',
      lab_mode: 'editable',
      runnable: true,
      content: 'SELECT dept, AVG(salary) FROM staff GROUP BY dept;',
      local_path: 'exercises/query.sql',
    }, agent)
    expect(labRes.isError).toBe(false)

    // Patch lab with hunk to test previousContent capture + diff support
    const patchRes = await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'sql-lab',
      patch_mode: 'replace',
      full_content: 'SELECT dept, AVG(salary) OVER (PARTITION BY dept) AS avg_salary FROM staff;',
      lab_mode: 'diff',
    }, agent)
    expect(patchRes.isError).toBe(false)
    const labMod = ctx.course.getState(session).stage?.modules['sql-lab']
    expect(labMod?.kind).toBe('lab')
    if (labMod?.kind === 'lab') {
      expect(labMod.files['query.sql']?.previousContent).toContain('GROUP BY dept')
      expect(labMod.files['query.sql']?.mode).toBe('diff')
      expect(labMod.files['query.sql']?.localPath).toBe('exercises/query.sql')
    }

    // Run learner SQL through sandboxed Host shell (stdin isolated)
    const runVal = await ctx.course.runLabCode(session, {
      filePath: 'query.sql',
      language: 'sql',
      content: 'CREATE TABLE staff(dept TEXT, salary INT); SELECT 1;',
      moduleId: 'sql-lab',
    })
    expect(runVal.runner).toBe('host-shell')
    expect(runVal.runOutput.exit_code).toBe(0)
    expect(runVal.runOutput.stdout).toContain('140000')
    expect(shellStub?.calls[0]?.stdin).toContain('CREATE TABLE staff')

    // Language mapping checks for non-Python/JS languages
    expect(resolveLabCommand('rust')?.displayCommand).toContain('rustc')
    expect(resolveLabCommand('typescript')?.displayCommand).toContain('strip-types')
    expect(resolveLabCommand('go')?.displayCommand).toContain('go run')
    expect(resolveLabCommand('unknown-lang')).toBeNull()

    // Submit learner attempt back to the tutor
    await ctx.course.submitLabWork(session, {
      filePath: 'query.sql',
      language: 'sql',
      content: 'SELECT dept, AVG(salary) OVER (PARTITION BY dept) FROM staff;',
      moduleId: 'sql-lab',
      runOutput: runVal.runOutput,
      note: 'Used PARTITION BY dept',
    })
    expect(followup).toHaveBeenCalledTimes(1)
    expect(followup.mock.calls[0]?.[0].source).toEqual({ kind: 'course', reason: 'lab-submission' })

    // Unavailable shell returns structured fallback without throwing
    const bareCtx = new Context()
    onTestFinished(() => bareCtx.fiber.dispose())
    const unavailable = await executeCourseLabCode(bareCtx, {
      language: 'python',
      content: 'print(1)',
      maxCodeBytes: 4096,
    })
    expect(unavailable.runner).toBe('unavailable')
    expect(unavailable.runOutput.exit_code).toBe(1)
  })

  it('Scenario 3 (B5): source-grounded PDF/image stage paired side-by-side with Annotated Canvas', async () => {
    const { ctx } = await setupContext()
    const { session, agent } = await createSessionAndAgent(ctx, 'phaseB-source')
    ctx.course.startInstantTeaching(session, { topic: 'Attention Is All You Need Walkthrough' })

    const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    const srcRes = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'paper-pdf',
      kind: 'source',
      title: 'Attention Paper (Figure 2)',
      source_kind: 'document',
      uri: 'papers/attention.pdf',
      preview_image_url: samplePng,
      page: 4,
      total_pages: 15,
      excerpt: 'Scaled Dot-Product Attention computes weights via softmax(QK^T / sqrt(d_k)).',
      caption: 'Page 4 diagram comparing single-head vs multi-head attention.',
    }, agent)
    expect(srcRes.isError).toBe(false)

    // Keep source visible while presenting an Annotated Canvas -> auto split-horizontal!
    const canvasRes = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'notes-canvas',
      kind: 'canvas',
      title: 'Key Equations',
      keep_existing: true,
      markdown: 'Why divide by $\\sqrt{d_k}$? To keep dot-product variance at 1.',
    }, agent)
    expect(canvasRes.isError).toBe(false)
    const scene = ctx.course.getState(session).stage
    expect(scene?.layout).toBe('split-horizontal')
    expect(scene?.activeModuleIds).toEqual(['paper-pdf', 'notes-canvas'])

    // Flip PDF page via stage_patch
    const pageFlip = await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'paper-pdf',
      page: 5,
      excerpt: 'Multi-Head Attention concatenates h parallel projections.',
    }, agent)
    expect(pageFlip.isError).toBe(false)
    const srcMod = ctx.course.getState(session).stage?.modules['paper-pdf']
    expect(srcMod?.kind).toBe('source')
    if (srcMod?.kind === 'source') {
      expect(srcMod.page).toBe(5)
    }

    // Security invariants: reject javascript: URIs and non-image media URLs
    expect(() => validateSafeSourceUri('javascript:alert(1)', 'web')).toThrow()
    expect(() => validateSafeMediaUrl('https://evil.example/a.png', 'preview_image_url')).toThrow()
    expect(validateSafeMediaUrl(samplePng, 'preview_image_url')).toBe(samplePng)
  })

  it('Scenario 4 (B4): Open Creative Studio supports HTML/WebGL/Audio, all 8 controls, CSP media-src, and hot param patch', async () => {
    const { ctx } = await setupContext()
    const { session, agent } = await createSessionAndAgent(ctx, 'phaseB-studio')
    ctx.course.startInstantTeaching(session, { topic: 'Interactive Color & Synth Studio' })

    expect(SIM_SANDBOX_FLAGS).toBe('allow-scripts')
    expect(SIM_CSP_POLICY).toContain('media-src data: blob:')
    expect(SIM_CSP_POLICY).toContain("connect-src 'none'")

    const controls: readonly SimControl[] = [
      { kind: 'slider', name: 'freq', label: 'Frequency', unit: 'Hz', min: 100, max: 1000, step: 10, default_value: 440 },
      { kind: 'toggle', name: 'muted', label: 'Muted', default_value: false },
      { kind: 'select', name: 'wave', label: 'Waveform', options: ['sine', 'square'], default_value: 'sine' },
      { kind: 'button', name: 'trigger', label: 'Play note', default_value: 0 },
      {
        kind: 'preset',
        name: 'mood',
        label: 'Mood preset',
        presets: [
          { id: 'warm', label: 'Warm', values: { freq: 330, wave: 'sine' } },
          { id: 'bright', label: 'Bright', values: { freq: 660, wave: 'square' } },
        ],
        default_value: 'warm',
      },
      { kind: 'xy_pad', name: 'filter', label: 'Filter XY', min_x: 0, max_x: 1, min_y: 0, max_y: 1, default_value: '0.5,0.5' },
      { kind: 'text', name: 'label', label: 'Chord name', max_length: 24, default_value: 'Cmaj7' },
      { kind: 'color', name: 'tint', label: 'Tint', default_value: '#38bdf8' },
    ]
    const validated = validateSimControls(controls)
    expect(validated.controlNames).toHaveLength(8)

    expect(validateSimParamMap({ filter: '0.8,0.2', tint: '#FF00AA', trigger: 2 }, controls).ok).toBe(true)
    expect(validateSimParamMap({ filter: '2.5,0.5' }, controls).ok).toBe(false)
    expect(validateSimParamMap({ tint: 'not-a-color' }, controls).ok).toBe(false)

    // Scrollable HTML document emits overflow: auto, whereas default canvas stays overflow: hidden
    const htmlDoc = buildSandboxedSimDocument({
      simId: 'html-demo',
      nonce: 'abc123',
      renderer: 'html',
      htmlBundle: '<main>Scrollable interactive essay</main>',
    })
    expect(htmlDoc).toContain('overflow: auto;')
    expect(htmlDoc).toContain('media-src data: blob:')
    const canvasDoc = buildSandboxedSimDocument({
      simId: 'canvas-demo',
      nonce: 'abc123',
      renderer: 'canvas',
      htmlBundle: '<canvas></canvas>',
    })
    expect(canvasDoc).toContain('overflow: hidden;')

    // Mount studio module and hot-patch params without bumping mountRevision!
    const mounted = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'synth-studio',
      kind: 'studio',
      title: 'Web Audio Synth',
      renderer: 'audio',
      aspect_ratio: 'auto',
      scrollable: true,
      html_bundle: STUDIO_HTML_BUNDLE,
      controls,
    }, agent)
    expect(mounted.isError).toBe(false)

    const beforeMod = ctx.course.getState(session).stage?.modules['synth-studio']
    const beforeMountRev = beforeMod?.kind === 'studio' ? beforeMod.sim.mountRevision : -1

    const hotPatched = await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'synth-studio',
      params: { freq: 660, tint: '#f59e0b' },
    }, agent)
    expect(hotPatched.isError).toBe(false)

    const afterMod = ctx.course.getState(session).stage?.modules['synth-studio']
    expect(afterMod?.kind).toBe('studio')
    if (afterMod?.kind === 'studio') {
      expect(afterMod.sim.mountRevision).toBe(beforeMountRev)
      expect(afterMod.sim.params.freq).toBe(660)
      expect(afterMod.sim.params.tint).toBe('#f59e0b')
    }

    // stage_layout switches to gallery and rejects unknown module ids
    const galleryRes = await invokeTool(ctx, 'stage_layout', { layout: 'gallery' }, agent)
    expect(galleryRes.isError).toBe(false)
    expect(ctx.course.getState(session).stage?.layout).toBe('gallery')

    const badLayout = await invokeTool(ctx, 'stage_layout', {
      layout: 'focus',
      active_module_ids: ['nonexistent'],
    }, agent)
    expect(badLayout.isError).toBe(true)
  })

  it('B6: collaborative outline chapters via plan-review userQuestions, stage update, and /course --quick', async () => {
    const { ctx } = await setupContext({ withUserQuestions: true })
    const { session, agent, followup } = await createSessionAndAgent(ctx, 'phaseB-outline')
    vi.spyOn(ctx.agents, 'get').mockReturnValue(agent)

    // Answer plan-review waterfall approving the outline
    const spy = vi.fn()
    ctx.on('user-questions/request', (req) => {
      spy(req.questions[0]?.intent)
      return Promise.resolve({
        answers: [{ id: 'course-outline-review', selected: ['Start teaching this outline'] }],
      })
    }, { global: true })

    const planned = await invokeTool(ctx, 'course_start_planning', {
      topic: 'Systems Design Fundamentals',
      chapters: [
        { chapter_id: 'c1', title: 'Caching Basics', estimated_beats: 2, included: true },
        { chapter_id: 'c2', title: 'Consistent Hashing', estimated_beats: 3, included: true },
      ],
      request_outline_review: true,
    }, agent)
    expect(planned.isError).toBe(false)
    if (!planned.isError) {
      expect(planned.value).toMatchObject({
        state: 'PLANNING',
        chapters_count: 2,
        outline_review: 'approved',
      })
    }
    expect(spy).toHaveBeenCalledWith({ kind: 'plan-review', approve: 'Start teaching this outline' })

    // Learner toggles off chapter 1 and confirms on stage
    await ctx.course.updateOutlineChapters(
      session,
      [
        { chapterId: 'c1', title: 'Caching Basics', estimatedBeats: 2, included: false },
        { chapterId: 'c2', title: 'Consistent Hashing', estimatedBeats: 3, included: true },
      ],
      true,
    )
    expect(ctx.course.getState(session).planningBeatsCount).toBe(3)
    expect(followup.mock.calls.at(-1)?.[0].source).toEqual({ kind: 'course', reason: 'outline-confirmed' })

    // /course --quick jumps directly to TEACHING
    const { session: quickSession, agent: quickAgent } = await createSessionAndAgent(ctx, 'phaseB-quick-cmd')
    const courseCmd = ctx.commands.find(quickAgent, 'course')
    expect(courseCmd).toBeDefined()
    const cmdRes = await courseCmd!.handler({
      agent: quickAgent,
      rawInput: '--quick Fourier Intuition',
      attachments: [],
      signal: testSignal,
    } as never)
    expect(cmdRes.kind).toBe('success')
    expect(ctx.course.getState(quickSession).phase).toBe('TEACHING')
    expect(ctx.course.getState(quickSession).startMode).toBe('instant')
  })

  it('compacts and re-hydrates v2 stage modules without losing data and stays compatible with legacy v1 records', async () => {
    const { ctx } = await setupContext()
    const { session } = await createSessionAndAgent(ctx, 'phaseB-compact-replay')

    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Compaction Check',
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'c1',
        kind: 'canvas',
        title: 'Notes',
        markdown: 'Repeated long markdown paragraph.',
        blocks: [{ blockId: 'blk1', kind: 'prose', content: 'Hello' }],
      },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 's1',
        kind: 'studio',
        title: 'Studio',
        keepExisting: true,
        renderer: 'html',
        htmlBundle: STUDIO_HTML_BUNDLE,
        controls: [],
      },
    }).state

    const nextBeat = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: 'Let us inspect both boards together.',
    }).state

    const compact = compactCourseStateForRecord(state, nextBeat)
    expect(compact.stage?.modules['c1']?.kind).toBe('canvas')
    if (compact.stage?.modules['c1']?.kind === 'canvas') {
      expect(compact.stage.modules['c1'].markdown).toBeNull()
    }
    if (compact.stage?.modules['s1']?.kind === 'studio') {
      expect(compact.stage.modules['s1'].sim.htmlBundle).toBeNull()
    }

    // Write real v2 compacted records and fold through createCourseProjection
    appendPluginRecord(session, COURSE_STATE_RECORD, {
      version: 2,
      eventType: 'STAGE_MUTATION',
      state: compactCourseStateForRecord(null, state),
    })
    appendPluginRecord(session, COURSE_STATE_RECORD, {
      version: 2,
      eventType: 'SPEAK_BEAT',
      state: compact,
    })

    const projection = createCourseProjection()
    let folded = projection.init(session.header, SessionLogOffset(0))
    for (const ev of await session.readEvents()) {
      folded = projection.apply(folded, ev)
    }
    const hydrated = folded.state
    expect(hydrated?.stage?.modules['c1']?.kind).toBe('canvas')
    if (hydrated?.stage?.modules['c1']?.kind === 'canvas') {
      expect(hydrated.stage.modules['c1'].markdown).toBe('Repeated long markdown paragraph.')
    }
    if (hydrated?.stage?.modules['s1']?.kind === 'studio') {
      expect(hydrated.stage.modules['s1'].sim.htmlBundle).toBe(STUDIO_HTML_BUNDLE)
    }

    // Verify legacy v1 math/code/sim snapshot without `stage` field still folds losslessly
    let legacy = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Legacy Pendulum',
    }).state
    legacy = transitionCourseState(legacy, {
      type: 'COMMIT_OUTLINE',
      courseId: 'legacy-1',
      title: 'Pendulum',
      beatsCount: 1,
    }).state
    legacy = transitionCourseState(legacy, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: 'T = 2\\pi\\sqrt{L/g}' },
    }).state
    appendPluginRecord(session, COURSE_STATE_RECORD, {
      version: 1,
      eventType: 'STAGE_MUTATION',
      state: legacy,
    })
    let legacyFolded = projection.init(session.header, SessionLogOffset(0))
    for (const ev of await session.readEvents()) {
      legacyFolded = projection.apply(legacyFolded, ev)
    }
    expect(legacyFolded.state?.math.steps[0]?.latex).toBe('T = 2\\pi\\sqrt{L/g}')
    expect(legacyFolded.state?.stage).toBeUndefined()
  })

  it('executes real SQL (single-quoted python3 driver) and TypeScript (--input-type=module-typescript) via stdin and forwards session sandboxPolicy + workingDirectory', async () => {
    // Bug A: SQL driver uses POSIX single-quoting so newlines survive bash -c verbatim.
    const sqlSpec = resolveLabCommand('sql')
    expect(sqlSpec).not.toBeNull()
    const sqlRun = spawnSync('bash', ['-c', sqlSpec!.command], {
      input: [
        'CREATE TABLE orders (customer TEXT, total INTEGER);',
        "INSERT INTO orders VALUES ('Ada', 120), ('Grace', 340);",
        'SELECT customer, total FROM orders ORDER BY total DESC;',
        'SELECT COUNT(*) AS big_orders FROM orders WHERE total > 100;',
      ].join('\n'),
      encoding: 'utf8',
    })
    expect(sqlRun.status, `SQL stderr: ${sqlRun.stderr}`).toBe(0)
    expect(sqlRun.stdout).toContain('Grace | 340')
    expect(sqlRun.stdout).toMatch(/big_orders\n-+\n2\b/)

    // Bug B: TypeScript stdin uses --input-type=module-typescript on Node 24+.
    const tsSpec = resolveLabCommand('typescript')
    expect(tsSpec?.command).toContain('--input-type=module-typescript')
    const tsRun = spawnSync('bash', ['-c', tsSpec!.command], {
      input: 'interface Pair { x: number }\nconst p: Pair = { x: 42 }\nconsole.log(p.x)\n',
      encoding: 'utf8',
    })
    expect(tsRun.status, `TS stderr: ${tsRun.stderr}`).toBe(0)
    expect(tsRun.stdout.trim()).toBe('42')

    // Bug C: runLabCode forwards the session's resolved sandboxPolicy (/permission override) and workingDirectory.
    const { ctx, shellStub } = await setupContext({
      withShell: spec => ({
        exitCode: 0,
        signal: null,
        timedOut: false,
        aborted: false,
        timeoutMs: spec.timeoutMs,
        stdout: { text: 'ok\n', truncated: false },
        stderr: { text: '', truncated: false },
      }),
    })
    ctx.provide('workingDirectory')
    ctx.set('workingDirectory', {
      get: () => '/tmp/course-session-cwd',
    } as Partial<WorkingDirectoryService> as WorkingDirectoryService)
    await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: '/tmp' })

    const { session, agent } = await createSessionAndAgent(ctx, 'phaseB-sandbox-policy')
    // Refuse lab execution while IDLE
    expect(() => ctx.course.runLabCode(session, {
      filePath: 'query.sql',
      language: 'sql',
      content: 'SELECT 1;',
    })).toThrow(/not allowed in phase "IDLE"/)

    ctx.course.startInstantTeaching(session, { topic: 'SQL Sandbox Security' })
    const labPresent = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b-sec-1',
      module_id: 'sec-sql-lab',
      kind: 'lab',
      title: 'SQL Lab',
      file_path: 'query.sql',
      language: 'sql',
      lab_mode: 'editable',
      runnable: true,
      content: 'SELECT 1;',
    }, agent)
    expect(labPresent.isError).toBe(false)

    // Refuse raw shell language, unmounted file, and language mismatch
    expect(() => ctx.course.runLabCode(session, {
      filePath: 'query.sql',
      language: 'bash',
      content: 'id',
      moduleId: 'sec-sql-lab',
    })).toThrow(/not permitted for language "bash"/)
    expect(() => ctx.course.runLabCode(session, {
      filePath: 'other.sql',
      language: 'sql',
      content: 'SELECT 1;',
      moduleId: 'sec-sql-lab',
    })).toThrow(/not mounted in lab module/)
    expect(() => ctx.course.runLabCode(session, {
      filePath: 'query.sql',
      language: 'python',
      content: 'print(1)',
      moduleId: 'sec-sql-lab',
    })).toThrow(/does not match mounted file language/)

    // Under default workspace-write, lab execution clamps sandboxPolicy to read-only
    const roRes = await ctx.course.runLabCode(session, {
      filePath: 'query.sql',
      language: 'sql',
      content: 'SELECT 1;',
      moduleId: 'sec-sql-lab',
    })
    expect(roRes.runner).toBe('host-shell')
    expect(shellStub?.calls[0]?.workdir).toBe('/tmp/course-session-cwd')
    expect(shellStub?.calls[0]?.sandboxPolicy?.mode).toBe('read-only')
    expect(shellStub?.calls[0]?.sandboxPolicy?.workspaceRoot).toBe('/tmp/course-session-cwd')

    // Explicit session-level danger-full-access (/permission override) is honored
    setSandboxMode(session, 'danger-full-access')
    const res = await ctx.course.runLabCode(session, {
      filePath: 'query.sql',
      language: 'sql',
      content: 'SELECT 1;',
    })
    expect(res.runner).toBe('host-shell')
    expect(shellStub?.calls[1]?.workdir).toBe('/tmp/course-session-cwd')
    expect(shellStub?.calls[1]?.sandboxPolicy?.mode).toBe('danger-full-access')
    expect(shellStub?.calls[1]?.sandboxPolicy?.workspaceRoot).toBe('/tmp/course-session-cwd')
  })
})
