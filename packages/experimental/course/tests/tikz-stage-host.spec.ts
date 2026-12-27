/**
 * Host integration tests for `tikz_diagram` stage tools, LuaLaTeX PDF export,
 * `getLatexStatus`, v2 projection SVG deduplication, config bounds, and prompts/skills.
 */

import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { PeerId, Principal, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import CourseService from '../src/index.ts'
import {
  compactCourseStateForRecord,
  COURSE_STATE_RECORD,
  createCourseProjection,
} from '../src/projection.ts'
import { loadAllCourseSkills, renderCoursePhasePrompt } from '../src/prompts.ts'
import { DEFAULT_COURSE_CONFIG, transitionCourseState } from '../src/state-machine.ts'
import type { CourseConfig } from '../src/types.ts'
import { makeStubAgent, MemoryTestSessionDataService } from './helpers.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    'course-tikz-viewer': { readonly kind: 'course-tikz-viewer'; readonly viewer: string }
  }
}

const SAMPLE_TIKZ_RECIPE = {
  tikzCode: [
    '\\begin{tikzpicture}[scale=1.1]',
    '  \\draw[->] (-0.5,0) -- (3.5,0) node[right] {$x$};',
    '  \\draw[->] (0,-0.5) -- (0,3.2) node[above] {$y$};',
    '  \\draw[thick,blue,domain=0:1.7,smooth] plot (\\x,{\\x*\\x}) node[right] {$y=x^2$};',
    '  \\coordinate (P) at (1,1);',
    '  \\fill (P) circle (2pt) node[above left] {$P(1,1)$};',
    '  \\draw[dashed,red] (0.2,-0.6) -- (2,3) node[right] {$y=2x-1$};',
    '\\end{tikzpicture}',
  ].join('\n'),
  libraries: ['arrows.meta', 'calc', 'angles', 'quotes'],
  caption: 'Tangent line to $y=x^2$ at $P(1,1)$',
  equations: ['y = x^2', "y' = 2x \\implies y = 2x - 1"],
  annotations: [
    { id: 'p', label: 'Tangent point P', coordinate: '(1,1)', equation: "y'(1)=2" },
  ],
}

const SAMPLE_CJK_TIKZ_RECIPE = {
  tikzCode: [
    '\\begin{tikzpicture}[scale=1.1]',
    '  \\draw[->] (-0.5,0) -- (3.5,0) node[right] {$x$};',
    '  \\draw[->] (0,-0.5) -- (0,3.2) node[above] {$y$};',
    '  \\draw[thick,blue,domain=0:1.7,smooth] plot (\\x,{\\x*\\x}) node[right] {抛物线 $y=x^2$};',
    '  \\fill[red] (1,1) circle (2pt) node[above left] {切点 $(1,1)$};',
    '\\end{tikzpicture}',
  ].join('\n'),
  libraries: ['arrows.meta', 'calc'],
  caption: '抛物线 $y=x^2$ 在切点 $(1,1)$ 处的切线',
}

let callSeq = 0
function nextCallId(): ToolCallId {
  callSeq += 1
  return brandString<ToolCallId>(`tikz-call-${callSeq}`)
}

async function setupHost(configOverrides: Partial<CourseConfig> = {}) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())

  await ctx.plugin(MemoryTestSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(CourseService, { ...DEFAULT_COURSE_CONFIG, latexCompileTimeoutMs: 30_000, ...configOverrides })

  const sessionId = SessionId(`tikz-main-${callSeq + 1}`)
  const data = await ctx.sessionData.create(sessionId)
  const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  const stub = makeStubAgent(ctx, session, 'idle')
  ctx.agents.enter(stub.agent)

  return { ctx, sessionId, session, stub }
}

function asPrincipal(ctx: Context, principal: Principal, method: string) {
  const signal = new AbortController().signal
  return ctx.extend({
    invocation: {
      request: { namespace: 'course', method, args: {} },
      service: 'courseRemote',
      peer: {
        id: 'course-tikz-peer' as PeerId,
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
}

async function expectRemoteCode(promise: Promise<unknown>, code: string): Promise<RemoteError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(RemoteError)
    const remote = error as RemoteError
    expect(remote.code).toBe(code)
    return remote
  }
  throw new Error(`expected RemoteError("${code}") but promise resolved`)
}

function invokeTool(ctx: Context, name: string, args: unknown, agent: ReturnType<typeof makeStubAgent>['agent']) {
  return executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: nextCallId(),
    name,
    arguments: args,
    agent,
  })
}

const parseCourseConfig = (input: Record<string, unknown>): CourseConfig => {
  return CourseService.Config(input as Partial<CourseConfig> as CourseConfig)
}

describe('tikz_diagram Host wiring, LaTeX export, and projection compaction', () => {
  it('validates the 4 new LaTeX configuration bounds on CourseService.Config', () => {
    const resolved = parseCourseConfig({})
    expect(resolved.latexCompileTimeoutMs).toBe(15_000)
    expect(resolved.maxTikzBytes).toBe(32_768)
    expect(resolved.maxLatexOutputBytes).toBe(5_242_880)
    expect(resolved.enableLatexCompiler).toBe(true)

    expect(() => parseCourseConfig({ latexCompileTimeoutMs: 500 })).toThrow()
    expect(() => parseCourseConfig({ maxTikzBytes: 512 })).toThrow()
    expect(() => parseCourseConfig({ maxLatexOutputBytes: 4096 })).toThrow()
    expect(() => parseCourseConfig({ enableLatexCompiler: 'yes' })).toThrow()
  })

  it('compiles tikz_diagram via stage_present, omits SVG bytes from advisory check, reuses unchanged SVGs, and rethrows compile errors', async () => {
    const { ctx, stub, session } = await setupHost()
    ctx.course.startInstantTeaching(session, {
      courseId: 'course-tikz-calc',
      topic: '切线与导数',
      title: '导数的几何意义',
    })

    const presentOutcome = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'tangent-fig',
      kind: 'widget',
      widget_type: 'tikz_diagram',
      title: '抛物线切线图',
      spec: SAMPLE_TIKZ_RECIPE,
    }, stub.agent)

    expect(presentOutcome.isError).toBe(false)
    if (presentOutcome.isError) throw new Error(presentOutcome.error.message)
    const presentAdvisories = (presentOutcome.value as { readonly advisories?: readonly string[] }).advisories ?? []
    expect(presentAdvisories.join('\n')).not.toContain('bytes (advisory <=')

    const mountedAfterPresent = ctx.course.getState(session).stage?.modules['tangent-fig']
    expect(mountedAfterPresent?.kind).toBe('widget')
    if (mountedAfterPresent?.kind !== 'widget') throw new Error('expected widget module')
    const originalSvg = mountedAfterPresent.spec['compiledSvgDataUrl']
    expect(typeof originalSvg).toBe('string')
    if (typeof originalSvg !== 'string') throw new Error('expected compiledSvgDataUrl string')
    expect(originalSvg.startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(originalSvg.length).toBeGreaterThan(2048)
    const status = await ctx.course.getLatexStatus()
    expect(mountedAfterPresent.spec['renderStatus']).toBe('compiled')
    expect(mountedAfterPresent.spec['usedCtex']).toBe(status.ctex)

    const cjkOutcome = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1b',
      module_id: 'tangent-fig-cjk',
      kind: 'widget',
      widget_type: 'tikz_diagram',
      title: '抛物线切点图',
      spec: SAMPLE_CJK_TIKZ_RECIPE,
    }, stub.agent)
    expect(cjkOutcome.isError).toBe(false)
    const cjkMod = ctx.course.getState(session).stage?.modules['tangent-fig-cjk']
    expect(cjkMod?.kind).toBe('widget')
    if (cjkMod?.kind === 'widget') {
      if (status.ctex) {
        expect(cjkMod.spec['renderStatus']).toBe('compiled')
        expect(cjkMod.spec['usedCtex']).toBe(true)
        const cjkSvg = cjkMod.spec['compiledSvgDataUrl']
        expect(typeof cjkSvg).toBe('string')
        if (typeof cjkSvg !== 'string') throw new Error('expected Chinese compiledSvgDataUrl string')
        expect(cjkSvg.startsWith('data:image/svg+xml;base64,')).toBe(true)
        const decoded = Buffer.from(cjkSvg.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8')
        expect(decoded).toContain('<svg')
      } else {
        expect(cjkMod.spec['renderStatus']).toBe('source-only')
        const renderNotice = cjkMod.spec['renderNotice']
        expect(typeof renderNotice).toBe('string')
        if (typeof renderNotice === 'string') {
          expect(renderNotice).toContain('texlive-lang-chinese')
        }
      }
    }

    const compileSpy = vi.spyOn(ctx.course.latexCompiler, 'compileTikzToSvg')

    // Patching only caption, highlightAnnotationId, and upsertAnnotations reuses the compiled SVG.
    const metaPatchOutcome = await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'tangent-fig',
      spec_patch: {
        caption: "导数 $f'(1)=2$ 决定切线斜率",
        highlightAnnotationId: 'p',
        upsertAnnotations: [
          { id: 'q', label: '斜率 k=2', equation: 'k = 2' },
        ],
      },
    }, stub.agent)
    expect(metaPatchOutcome.isError).toBe(false)
    expect(compileSpy).toHaveBeenCalledTimes(0)

    const afterMetaPatch = ctx.course.getState(session).stage?.modules['tangent-fig']
    expect(afterMetaPatch?.kind === 'widget' && afterMetaPatch.spec['compiledSvgDataUrl']).toBe(originalSvg)
    expect(afterMetaPatch?.kind === 'widget' && afterMetaPatch.spec['caption']).toBe("导数 $f'(1)=2$ 决定切线斜率")

    // Re-sending identical tikzCode also reuses the compiled SVG without invoking lualatex.
    const sameCodeOutcome = await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'tangent-fig',
      spec_patch: {
        tikzCode: SAMPLE_TIKZ_RECIPE.tikzCode,
      },
    }, stub.agent)
    expect(sameCodeOutcome.isError).toBe(false)
    expect(compileSpy).toHaveBeenCalledTimes(0)

    // Changing tikzCode triggers recompilation and replaces compiledSvgDataUrl.
    const changedOutcome = await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b3',
      module_id: 'tangent-fig',
      spec_patch: {
        tikzCode: '\\begin{tikzpicture}\\draw[thick,green!60!black,->] (0,0) -- (2,1);\\end{tikzpicture}',
      },
    }, stub.agent)
    expect(changedOutcome.isError).toBe(false)
    expect(compileSpy).toHaveBeenCalledTimes(1)
    const afterRecompile = ctx.course.getState(session).stage?.modules['tangent-fig']
    expect(afterRecompile?.kind === 'widget' && afterRecompile.spec['compiledSvgDataUrl']).not.toBe(originalSvg)

    // Syntax errors surface as actionable COURSE_LATEX_COMPILE_ERROR so the tutor can self-correct.
    try {
      await ctx.course.prepareTikzDiagramSpec({
        tikzCode: '\\begin{tikzpicture}\\undefinedcontrolsequence\\end{tikzpicture}',
      })
      throw new Error('expected COURSE_LATEX_COMPILE_ERROR')
    } catch (error) {
      expect(error).toMatchObject({ code: 'COURSE_LATEX_COMPILE_ERROR' })
      expect(error instanceof Error ? error.message : '').toContain('Undefined control sequence')
    }
  }, 60_000)

  it('degrades to source-only when enableLatexCompiler is false and clears stale renderNotice once compiled', async () => {
    const { ctx, stub, session } = await setupHost({ enableLatexCompiler: false })
    ctx.course.startInstantTeaching(session, {
      courseId: 'course-tikz-disabled',
      topic: 'Vectors',
      title: 'Vector Basics',
    })

    const outcome = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'vec-fig',
      kind: 'widget',
      widget_type: 'tikz_diagram',
      title: 'Unit Vector',
      spec: {
        tikzCode: '\\draw[->] (0,0) -- (1,1);',
        caption: 'Unit diagonal',
      },
    }, stub.agent)

    expect(outcome.isError).toBe(false)
    if (outcome.isError) throw new Error(outcome.error.message)
    const advisories = (outcome.value as { readonly advisories?: readonly string[] }).advisories ?? []
    expect(advisories.join('\n')).toContain('source-only')

    const mod = ctx.course.getState(session).stage?.modules['vec-fig']
    expect(mod?.kind).toBe('widget')
    if (mod?.kind !== 'widget') throw new Error('expected widget module')
    expect(mod.spec['renderStatus']).toBe('source-only')
    expect(typeof mod.spec['renderNotice']).toBe('string')
    expect(mod.spec['compiledSvgDataUrl']).toBeUndefined()

    // Patching back to compiled removes stale renderNotice via the state machine.
    const fakeSvg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')}`
    const updated = ctx.course.patchStage(session, {
      beatId: 'b2',
      moduleId: 'vec-fig',
      specPatch: {
        compiledSvgDataUrl: fakeSvg,
        renderStatus: 'compiled',
        usedCtex: false,
      },
    })
    const compiledMod = updated.state.stage?.modules['vec-fig']
    expect(compiledMod?.kind === 'widget' && compiledMod.spec['renderStatus']).toBe('compiled')
    expect(compiledMod?.kind === 'widget' && compiledMod.spec['renderNotice']).toBeUndefined()
  })

  it('falls back to source-only for Chinese tikz_diagram when ctex is unavailable regardless of host packages', async () => {
    const { ctx, stub, session } = await setupHost()
    ctx.course.startInstantTeaching(session, {
      courseId: 'course-tikz-no-ctex',
      topic: '抛物线',
      title: '切线',
    })
    vi.spyOn(ctx.course.latexCompiler, 'probe').mockResolvedValue({
      enabled: true,
      available: true,
      lualatex: true,
      ctex: false,
      txfonts: true,
      tikz: true,
      pgfplots: true,
      svgConverter: 'pdftocairo',
      missingComponents: ['ctex'],
    })

    const outcome = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'zh-no-ctex',
      kind: 'widget',
      widget_type: 'tikz_diagram',
      title: '抛物线切点图',
      spec: SAMPLE_CJK_TIKZ_RECIPE,
    }, stub.agent)

    expect(outcome.isError).toBe(false)
    const mod = ctx.course.getState(session).stage?.modules['zh-no-ctex']
    expect(mod?.kind).toBe('widget')
    if (mod?.kind !== 'widget') throw new Error('expected widget module')
    expect(mod.spec['renderStatus']).toBe('source-only')
    expect(mod.spec['renderNotice']).toEqual(expect.stringContaining('texlive-lang-chinese'))
  })

  it('deduplicates unchanged compiledSvgDataUrl across v2 records and hydrates losslessly', async () => {
    const { session } = await setupHost()
    const svgUrl = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L10 10"/></svg>').toString('base64')}`
    const started = transitionCourseState(
      {
        phase: 'IDLE',
        planningTopic: null,
        planningGoal: null,
        planningTargetLevel: null,
        planningBeatsCount: null,
        outline: null,
        activePane: 'math',
        math: { steps: [], highlightedStepId: null },
        code: { activeFilePath: null, files: {} },
        sim: null,
        beats: [],
        beatFrames: [],
        activeCheckpoint: null,
        settledCheckpoints: [],
        activeQa: null,
        lastSummary: null,
      },
      { type: 'START_INSTANT_TEACHING', topic: 'Geometry', title: 'Geometry' },
    ).state

    const withTikz = transitionCourseState(started, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'geo-1',
        kind: 'widget',
        widgetType: 'tikz_diagram',
        title: 'Triangle',
        spec: {
          tikzCode: '\\draw (0,0) -- (1,0) -- (0,1) -- cycle;',
          compiledSvgDataUrl: svgUrl,
          renderStatus: 'compiled',
          usedCtex: false,
        },
      },
    }).state

    const afterBeat = transitionCourseState(withTikz, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: 'Look at the right triangle on the coordinate plane.',
    }).state

    const firstCompact = compactCourseStateForRecord(null, withTikz)
    const secondCompact = compactCourseStateForRecord(withTikz, afterBeat)
    expect(firstCompact.stage?.modules['geo-1']?.kind === 'widget' && firstCompact.stage.modules['geo-1'].spec['compiledSvgDataUrl']).toBe(svgUrl)
    expect(secondCompact.stage?.modules['geo-1']?.kind === 'widget' && secondCompact.stage.modules['geo-1'].spec['compiledSvgDataUrl']).toBeNull()

    appendPluginRecord(session, COURSE_STATE_RECORD, {
      version: 2,
      eventType: 'STAGE_MUTATION',
      state: firstCompact,
    })
    appendPluginRecord(session, COURSE_STATE_RECORD, {
      version: 2,
      eventType: 'SPEAK_BEAT',
      state: secondCompact,
    })

    const events = await session.readEvents()
    const projection = createCourseProjection()
    const baseUnit = projection.init(session.header, SessionLogOffset(0))
    let folded = baseUnit
    for (const ev of events) {
      folded = projection.apply(folded, ev)
    }
    const hydratedMod = folded.state?.stage?.modules['geo-1']
    expect(hydratedMod?.kind).toBe('widget')
    expect(hydratedMod?.kind === 'widget' && hydratedMod.spec['compiledSvgDataUrl']).toBe(svgUrl)

    // Missing predecessor SVG safely rejects hydration instead of storing null.
    const secondEvent = events.at(-1)!
    const orphanUnit = projection.apply(baseUnit, secondEvent)
    expect(orphanUnit).toBe(baseUnit)
  })

  it('enforces viewer-safe getLatexStatus/latex_tex and owner-only latex_pdf export returning real %PDF- bytes', async () => {
    const { ctx, sessionId, session } = await setupHost()
    ctx.course.startInstantTeaching(session, {
      courseId: 'course-export-pdf',
      topic: 'Linear Algebra',
      title: 'Eigenvalues Overview',
    })
    ctx.course.applyMathStep(session, {
      beatId: 'b1',
      stepId: 's1',
      latex: 'A v = \\lambda v',
      label: 'Eigenvalue equation',
    })
    ctx.course.speakBeat(session, {
      beatId: 'b1',
      spokenScript: 'An eigenvector keeps its direction when transformed by the matrix.',
    })

    const viewer = asPrincipal(ctx, { kind: 'course-tikz-viewer', viewer: 'v-1' }, 'getLatexStatus')
    const status = await viewer.getLatexStatus(new AbortController().signal)
    expect(status.enabled).toBe(true)
    expect(status.available).toBe(true)
    expect(status.lualatex).toBe(true)
    expect(status.txfonts).toBe(true)
    expect(status.tikz).toBe(true)
    expect(status.svgConverter === 'pdftocairo' || status.svgConverter === 'dvisvgm').toBe(true)

    const viewerTex = await viewer.exportCourse({
      sessionId,
      format: 'latex_tex',
      language: 'en',
    }, new AbortController().signal)
    expect(viewerTex.filename).toMatch(/-handout\.tex$/)
    expect(viewerTex.content).toContain('\\documentclass')
    expect(viewerTex.content).toContain('\\usepackage{txfonts}')

    await expectRemoteCode(
      viewer.exportCourse({
        sessionId,
        format: 'latex_pdf',
        language: 'en',
      }, new AbortController().signal),
      'course/owner-only',
    )

    const pdf = await ctx.courseRemote.exportCourse({
      sessionId,
      format: 'latex_pdf',
      language: 'en',
    }, new AbortController().signal)
    expect(pdf.filename).toMatch(/-handout\.pdf$/)
    expect(pdf.mimeType).toBe('application/pdf')
    expect(pdf.encoding).toBe('base64')
    const pdfBytes = Buffer.from(pdf.content, 'base64')
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-')

    // Missing ctex on Chinese PDF export maps to course/latex-failed with COURSE_LATEX_UNAVAILABLE.
    vi.spyOn(ctx.course.latexCompiler, 'probe').mockResolvedValueOnce({
      enabled: true,
      available: true,
      lualatex: true,
      ctex: false,
      txfonts: true,
      tikz: true,
      pgfplots: true,
      svgConverter: 'pdftocairo',
      missingComponents: ['ctex'],
    })
    const zhErr = await expectRemoteCode(
      ctx.courseRemote.exportCourse({
        sessionId,
        format: 'latex_pdf',
        language: 'zh',
      }, new AbortController().signal),
      'course/latex-failed',
    )
    expect(zhErr.details).toMatchObject({ code: 'COURSE_LATEX_UNAVAILABLE' })
    expect(zhErr.message).toContain('texlive-lang-chinese')
  }, 60_000)

  it('exports a real Chinese course with tikz_diagram, MathBoard, canvas, and lab to PDF', async () => {
    const { ctx, sessionId, session, stub } = await setupHost()
    const status = await ctx.course.getLatexStatus()
    if (!status.available || !status.ctex) return

    ctx.course.startInstantTeaching(session, {
      courseId: 'course-zh-export-pdf',
      topic: '抛物线与导数',
      title: '切线方程讲解',
    })

    const tikzOutcome = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'zh-fig',
      kind: 'widget',
      widget_type: 'tikz_diagram',
      title: '抛物线切线示意图',
      spec: SAMPLE_CJK_TIKZ_RECIPE,
    }, stub.agent)
    expect(tikzOutcome.isError).toBe(false)

    ctx.course.applyMathStep(session, {
      beatId: 'b1',
      stepId: 's1',
      latex: "f'(x) = 2x, \\quad f'(1) = 2",
      label: '求切点处导数',
    })

    ctx.course.presentStage(session, {
      beatId: 'b2',
      moduleId: 'zh-canvas',
      kind: 'canvas',
      title: '核心推导板书',
      keepExisting: true,
      markdown: '抛物线 $y = x^2$ 在切点 $(1,1)$ 处的切线斜率为 $k = 2$。',
      blocks: [
        {
          blockId: 'blk-1',
          kind: 'callout',
          title: '几何意义',
          content: '导数等于曲线在该点切线的斜率。',
        },
      ],
    })

    ctx.course.presentStage(session, {
      beatId: 'b3',
      moduleId: 'zh-lab',
      kind: 'lab',
      title: '切线斜率验证实验',
      keepExisting: true,
      filePath: 'tangent.py',
      language: 'python',
      content: 'def slope(x):\n    return 2 * x\n\nprint(slope(1))  # 切点 (1,1)\n',
      runOutput: {
        stdout: '2\n',
        stderr: '',
        exit_code: 0,
      },
    })

    ctx.course.speakBeat(session, {
      beatId: 'b3',
      spokenScript: '我们在切点 (1,1) 处得到抛物线的切线斜率为 2。',
    })

    const pdf = await ctx.courseRemote.exportCourse({
      sessionId,
      format: 'latex_pdf',
      language: 'zh',
    }, new AbortController().signal)
    expect(pdf.filename).toMatch(/-handout\.pdf$/)
    expect(pdf.mimeType).toBe('application/pdf')
    expect(pdf.encoding).toBe('base64')
    const pdfBytes = Buffer.from(pdf.content, 'base64')
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-')
    expect(pdfBytes.byteLength).toBeGreaterThan(2000)
  }, 60_000)

  it('documents tikz_diagram in TEACHING prompt and bundled pedagogy skills', async () => {
    const { ctx, session } = await setupHost()
    ctx.course.startInstantTeaching(session, { topic: 'Optics', title: 'Ray Diagrams' })
    const prompt = renderCoursePhasePrompt(ctx.course.getState(session))
    expect(prompt).toContain('tikz_diagram')

    const skills = loadAllCourseSkills()
    const byName = new Map(skills.map(entry => [entry.skill.name, entry.skill.content]))
    expect(byName.get('interactive-course')).toContain('tikz_diagram')
    expect(byName.get('pedagogy-stem')).toContain('tikz_diagram')
    expect(byName.get('pedagogy-exam-coach')).toContain('tikz_diagram')
  })
})
