import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentFactory, AgentHandle } from '@deepseek-ai/dsh-agent'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import { buildSessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolDefinition, ToolRegistry, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import UserQuestionService, { UserQuestionError } from '@deepseek-ai/dsh-user-questions'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import CourseService from '../src/index.ts'
import { CourseError } from '../src/errors.ts'
import {
  buildCourseExportArtifact,
  buildCourseFlashcardsWidgetSpec,
  exportCourseAnkiCsv,
  exportCourseMarkdown,
  exportCourseOfflineHtml,
  extractCourseFlashcards,
  synthesizeCourseMindmapSpec,
} from '../src/export.ts'
import { createInitialCourseState } from '../src/state-machine.ts'
import { COURSE_TOOL_NAMES, registerCourseTools } from '../src/tools.ts'
import type { CourseConfig, CourseState } from '../src/types.ts'
import {
  formatWidgetActionSummary,
  isCourseWave1WidgetType,
  mergeWidgetSpecPatch,
  parseMindmapSpec,
  parsePracticeCardsSpec,
  parseRoleplaySpec,
  parseTimelineSpec,
  parseWhiteboardSpec,
  summarizeWidgetForQa,
} from '../src/widget-protocol.ts'
import { makeStubAgent, MemoryTestSessionDataService } from './helpers.ts'

const testSignal = new AbortController().signal
let nextCallId = 0

const VALID_SIM_HTML = '<canvas></canvas><script>window.DshSim.onInit(()=>{})</script>'

async function setupCourseHarness(options: {
  readonly config?: Partial<CourseConfig>
  readonly withUserQuestions?: boolean
  readonly factory?: AgentFactory
} = {}) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(MemoryTestSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  if (options.withUserQuestions) {
    await ctx.plugin(UserQuestionService)
  }
  if (options.factory !== undefined) {
    ctx.agents.setFactory(options.factory)
  }
  const fiber = await ctx.plugin(CourseService, (options.config ?? {}) as CourseConfig)
  return { ctx, fiber }
}

async function createLiveSession(
  ctx: Context,
  rawId: string,
  origin?: SessionHeader['origin'],
  agentStatus: 'idle' | 'running' = 'idle',
) {
  const id = SessionId(rawId)
  const header = origin === undefined ? buildSessionHeader(id) : buildSessionHeader(id, { origin })
  const data = await ctx.sessionData.create(id, {
    ...(header.origin === undefined ? {} : { origin: header.origin }),
  })
  const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  const stub = makeStubAgent(ctx, session, agentStatus)
  return { session, ...stub }
}

function invokeTool(ctx: Context, name: string, args: Record<string, JsonValue>, agent: Agent, callId?: string) {
  return executeToolFixture(ctx, {
    signal: testSignal,
    callId: brandString<ToolCallId>(callId ?? `het-cov-${++nextCallId}`),
    name,
    arguments: args,
    agent,
  })
}

describe('export.ts full branch coverage', () => {
  it('covers CSV escaping, slug fallback, deduplication, all widget types, and fallbacks', () => {
    const baseState = createInitialCourseState()
    const emptyArtifacts = buildCourseExportArtifact(baseState, 'markdown')
    expect(emptyArtifacts.filename).toBe('interactive-course-notes.md')
    expect(exportCourseMarkdown(baseState)).toContain('# Interactive Course Notes')
    expect(exportCourseOfflineHtml(baseState)).toContain('<html lang="en">')
    expect(exportCourseOfflineHtml(baseState)).toContain('No transcript beats recorded.')
    expect(exportCourseOfflineHtml(baseState, '   ')).toContain('<html lang="en">')
    expect(exportCourseOfflineHtml(baseState, 'zh-CN')).toContain('<html lang="zh">')
    expect(exportCourseOfflineHtml(baseState, 'en-US')).toContain('<html lang="en">')
    expect(exportCourseOfflineHtml(baseState, 'fr-FR')).toContain('<html lang="fr">')

    // Punctuation-only title falls back to 'interactive-course' slug; Chinese planningTopic auto-detects zh
    const chinesePlanning: CourseState = {
      ...baseState,
      phase: 'PLANNING',
      planningTopic: '微积分基础',
      planningChapters: [
        { chapterId: 'c1', title: '极限', summary: '直觉与定义', included: true },
        { chapterId: 'c2', title: '选学章节', included: false },
      ],
      beats: [
        { beatId: 'b1', beatSeq: 1, spokenScript: '先看函数趋近。', speechRate: 1, pauseAfterMs: 300 },
      ],
    }
    expect(exportCourseMarkdown(chinesePlanning)).toContain('# 微积分基础')
    expect(exportCourseMarkdown(chinesePlanning)).toContain('- [ ] **选学章节**')
    expect(exportCourseMarkdown(chinesePlanning)).toContain('1. 先看函数趋近。')
    expect(exportCourseOfflineHtml(chinesePlanning)).toContain('<html lang="zh">')
    expect(extractCourseFlashcards(chinesePlanning)[0]?.front).toContain('微积分基础')
    expect(buildCourseFlashcardsWidgetSpec(chinesePlanning)['deckTitle']).toBe('微积分基础')
    expect(synthesizeCourseMindmapSpec(chinesePlanning)['nodes']).toEqual([
      { id: 'course-root', label: '微积分基础' },
      { id: 'ch-c1', parentId: 'course-root', label: '极限', summary: '直觉与定义' },
    ])

    const punctuationTitle: CourseState = {
      ...baseState,
      outline: {
        courseId: 'c-punct',
        title: '!!! ???',
        topic: 'Misc',
        targetLevel: 'all',
        beatsCount: 1,
        verifiedArtifacts: [],
      },
      beats: [
        { beatId: 'b1', beatSeq: 1, spokenScript: '中文口播触发自动语言检测。', speechRate: 1, pauseAfterMs: 300 },
      ],
    }
    expect(buildCourseExportArtifact(punctuationTitle, 'anki_csv').filename).toBe('interactive-course-anki.csv')
    expect(exportCourseOfflineHtml(punctuationTitle)).toContain('<html lang="zh">')

    // No outline, no planningTopic -> 'Course' / 'Review Deck' / 'Interactive Course'
    const beatOnly: CourseState = {
      ...baseState,
      beats: [
        { beatId: 'b1', beatSeq: 1, spokenScript: 'Only narration here.', speechRate: 1, pauseAfterMs: 300 },
      ],
    }
    expect(extractCourseFlashcards(beatOnly)[0]?.front).toBe('Course · Beat 1')
    expect(buildCourseFlashcardsWidgetSpec(beatOnly)['deckTitle']).toBe('Review Deck')
    expect((synthesizeCourseMindmapSpec(beatOnly)['nodes'] as Record<string, JsonValue>[])[0]?.['label'])
      .toBe('Interactive Course')

    // Rich state covering every module kind, widget subtype, missing moduleId, math without label,
    // checkpoints, lab runOutput, source variants, duplicate/empty flashcards, and CSV quoting.
    const rich: CourseState = {
      ...createInitialCourseState('Full summary'),
      phase: 'TEACHING',
      planningTopic: 'Topic Fallback',
      math: {
        steps: [
          { stepId: 'm1', beatId: 'b1', latex: 'a^2 + b^2 = c^2', label: 'Pythagoras', displayMode: true, derivedFrom: [] },
          { stepId: 'm2', beatId: 'b1', latex: 'x = 1', label: '   ', displayMode: true, derivedFrom: [] },
          { stepId: 'm3', beatId: 'b1', latex: 'y = 2', displayMode: true, derivedFrom: [] },
        ],
        highlightedStepId: 'm1',
      },
      code: {
        activeFilePath: 'a.py',
        files: {
          'a.py': {
            filePath: 'a.py',
            language: 'python',
            content: 'print(1)',
            revision: 1,
            highlightLines: [],
            lastAnnotations: [],
            runOutput: null,
          },
        },
      },
      sim: {
        simId: 'sim-1',
        beatId: 'b1',
        title: 'Wave Sim',
        renderer: 'canvas',
        htmlBundle: VALID_SIM_HTML,
        controls: [],
        params: {},
        autoPlay: true,
        aspectRatio: '16:9',
        mountRevision: 1,
      },
      settledCheckpoints: [
        {
          checkpointId: 'cp-sub',
          beatId: 'b1',
          question: 'CSV escape test?',
          status: 'submitted',
          answer: 'Value, with "quotes"\nand newline',
          elapsedMs: 1200,
        },
        {
          checkpointId: 'cp-empty',
          beatId: 'b1',
          status: 'submitted',
          answer: '   ',
          elapsedMs: 500,
        },
        {
          checkpointId: 'cp-skip',
          beatId: 'b1',
          status: 'skipped',
          elapsedMs: 200,
        },
      ],
      stage: {
        layout: 'gallery',
        activeModuleIds: ['cv-1'],
        moduleOrder: ['missing-mod', 'cv-1', 'lab-1', 'st-1', 'src-1', 'src-2', 'wb-1', 'wb-2', 'mm-1', 'tl-1', 'rp-1', 'rp-2', 'pc-1', 'pc-2', 'custom-1'],
        modules: {
          'st-1': {
            kind: 'studio',
            moduleId: 'st-1',
            beatId: 'b1',
            title: 'Studio Mod',
            sim: {
              simId: 'studio-sim-1',
              beatId: 'b1',
              title: 'Studio Sim',
              renderer: 'canvas',
              htmlBundle: VALID_SIM_HTML,
              controls: [],
              params: {},
              autoPlay: true,
              aspectRatio: '16:9',
              mountRevision: 1,
            },
            revision: 1,
          },
          'cv-1': {
            kind: 'canvas',
            moduleId: 'cv-1',
            beatId: 'b1',
            title: 'Canvas',
            markdown: 'Intro paragraph.',
            blocks: [
              {
                blockId: 'blk-1',
                kind: 'comparison',
                content: 'Line A',
                parallelContent: 'Translated A',
                annotations: [
                  { term: 'TermA', tag: 'grammar', note: 'Note A' },
                  { term: 'TermA', note: 'Note A' },
                  { term: '   ', note: 'Ignored blank' },
                  { term: 'TermB', reading: 'tee-bee', note: 'Note B' },
                ],
              },
              {
                blockId: 'blk-2',
                kind: 'prose',
                title: 'Block 2',
                content: 'Line B',
                parallelContent: 'Translated B',
                parallelLabel: 'Gloss',
              },
            ],
            highlightedBlockId: null,
            revision: 1,
          },
          'lab-1': {
            kind: 'lab',
            moduleId: 'lab-1',
            beatId: 'b1',
            title: 'Lab',
            activeFilePath: 'f1.py',
            files: {
              'f1.py': {
                filePath: 'f1.py',
                language: 'python',
                content: 'print("hi")',
                revision: 1,
                highlightLines: [],
                lastAnnotations: [],
                runOutput: { stdout: 'hi\n', stderr: '', exit_code: 0 },
                mode: 'editable',
                runnable: true,
              },
              'f2.py': {
                filePath: 'f2.py',
                language: 'python',
                content: 'pass',
                revision: 1,
                highlightLines: [],
                lastAnnotations: [],
                runOutput: { stdout: '   ', stderr: '', exit_code: 0 },
                mode: 'observe',
                runnable: false,
              },
            },
            mode: 'editable',
            runnable: true,
            revision: 1,
          },
          'src-1': {
            kind: 'source',
            moduleId: 'src-1',
            beatId: 'b1',
            title: 'PDF Source',
            sourceKind: 'document',
            uri: 'doc.pdf',
            page: 3,
            excerpt: 'Quoted passage.',
            caption: 'Caption line.',
            revision: 1,
          },
          'src-2': {
            kind: 'source',
            moduleId: 'src-2',
            beatId: 'b1',
            title: 'Web Source',
            sourceKind: 'web',
            uri: 'https://example.com',
            revision: 1,
          },
          'wb-1': {
            kind: 'widget',
            moduleId: 'wb-1',
            beatId: 'b1',
            title: 'WB With Prompt',
            widgetType: 'whiteboard',
            spec: { prompt: 'Draw a triangle' },
            revision: 1,
          },
          'wb-2': {
            kind: 'widget',
            moduleId: 'wb-2',
            beatId: 'b1',
            title: 'WB Blank',
            widgetType: 'whiteboard',
            spec: {},
            revision: 1,
          },
          'mm-1': {
            kind: 'widget',
            moduleId: 'mm-1',
            beatId: 'b1',
            title: 'Concept Map',
            widgetType: 'mindmap',
            spec: {
              rootId: 'r',
              nodes: [
                { id: 'r', label: 'Root', summary: 'Main idea' },
                { id: 'n1', parentId: 'r', label: 'Gap', summary: 'Hidden', missing: true },
                { id: 'n2', parentId: 'r', label: 'NoSummary' },
              ],
            },
            revision: 1,
          },
          'tl-1': {
            kind: 'widget',
            moduleId: 'tl-1',
            beatId: 'b1',
            title: 'History',
            widgetType: 'timeline',
            spec: {
              events: [
                { id: 'e1', date: '1905', title: 'Relativity', summary: 'Special', detail: 'Space-time unification' },
                { id: 'e2', date: '1915', title: 'GR', summary: 'Curved spacetime' },
              ],
            },
            revision: 1,
          },
          'rp-1': {
            kind: 'widget',
            moduleId: 'rp-1',
            beatId: 'b1',
            title: 'Cafe',
            widgetType: 'roleplay_stage',
            spec: {
              sceneTitle: 'Cafe',
              setting: 'Busy morning',
              learnerRole: { name: 'A', role: 'Guest' },
              partnerRole: { name: 'B', role: 'Host' },
              phrasebook: [
                { phrase: 'One latte', reading: 'wan late', meaning: 'Coffee order', usage: 'polite' },
                { phrase: 'Check please', meaning: 'Pay bill' },
              ],
            },
            revision: 1,
          },
          'rp-2': {
            kind: 'widget',
            moduleId: 'rp-2',
            beatId: 'b1',
            title: 'Bare Roleplay',
            widgetType: 'roleplay_stage',
            spec: {
              sceneTitle: 'Bare',
              setting: '',
              learnerRole: { name: 'A', role: 'Guest' },
              partnerRole: { name: 'B', role: 'Host' },
            },
            revision: 1,
          },
          'pc-1': {
            kind: 'widget',
            moduleId: 'pc-1',
            beatId: 'b1',
            title: 'Deck 1',
            widgetType: 'practice_cards',
            spec: {
              deckTitle: 'Core Deck',
              prompt: 'Review all cards',
              cards: [
                { id: 'f1', kind: 'flashcard', front: 'Q1', back: 'A1', reading: 'r1', tags: ['vocab'] },
                { id: 'f2', kind: 'flashcard', front: 'Q2', back: 'A2' },
                {
                  id: 'm1',
                  kind: 'matching',
                  prompt: 'Match',
                  pairs: [
                    { id: 'p1', left: 'L1', right: 'R1' },
                    { id: 'p2', left: 'L2', right: 'R2' },
                  ],
                },
                {
                  id: 'd1',
                  kind: 'drag_sort',
                  prompt: 'Sort',
                  items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
                  correctOrder: ['a', 'b'],
                },
              ],
            },
            revision: 1,
          },
          'pc-2': {
            kind: 'widget',
            moduleId: 'pc-2',
            beatId: 'b1',
            title: 'Deck Fallback Title',
            widgetType: 'practice_cards',
            spec: { cards: [] },
            revision: 1,
          },
          'custom-1': {
            kind: 'widget',
            moduleId: 'custom-1',
            beatId: 'b1',
            title: 'Future Widget',
            widgetType: 'synth_pad',
            spec: {},
            revision: 1,
          },
        },
      },
      outline: {
        courseId: 'c-rich',
        title: 'Rich Lesson',
        topic: 'Rich Topic',
        targetLevel: 'all',
        beatsCount: 1,
        verifiedArtifacts: [],
        chapters: [
          { chapterId: 'ch1', title: 'Included', included: true },
          { chapterId: 'ch2', title: 'Excluded', included: false },
        ],
      },
    }

    const cards = extractCourseFlashcards(rich)
    expect(cards.some(c => c.id === 'term-cv-1-TermA' && c.tags.includes('grammar'))).toBe(true)
    expect(cards.filter(c => c.front === 'TermA')).toHaveLength(1)
    expect(cards.some(c => c.id === 'pc-f1' && c.reading === 'r1')).toBe(true)
    expect(cards.some(c => c.id === 'pc-f2' && c.tags.includes('flashcard'))).toBe(true)
    expect(cards.some(c => c.id === 'match-m1-p1')).toBe(true)
    expect(cards.some(c => c.id === 'tl-e1' && c.back === 'Space-time unification')).toBe(true)
    expect(cards.some(c => c.id === 'tl-e2' && c.back === 'Curved spacetime')).toBe(true)
    expect(cards.some(c => c.id === 'rp-One latte' && c.back === 'Coffee order (polite)')).toBe(true)
    expect(cards.some(c => c.id === 'rp-Check please' && c.back === 'Pay bill')).toBe(true)
    expect(cards.some(c => c.id === 'mm-r')).toBe(true)
    expect(cards.some(c => c.id === 'mm-n1')).toBe(false)
    expect(cards.some(c => c.id === 'cp-cp-sub')).toBe(true)
    expect(cards.some(c => c.id === 'cp-cp-empty')).toBe(false)

    const csv = exportCourseAnkiCsv(rich)
    expect(csv).toContain('"Value, with &quot;quotes&quot;<br>and newline"')
    expect(csv).toContain('TermB (tee-bee)')

    const md = exportCourseMarkdown(rich)
    expect(md).toContain('> **Translation:** Translated A')
    expect(md).toContain('> **Gloss:** Translated B')
    expect(md).toContain('```text\nhi\n```')
    expect(md).toContain('Page 3')
    expect(md).toContain('> Draw a triangle')
    expect(md).toContain('- **Root**: Main idea')
    expect(md).toContain('- **1905 · Relativity** — Special')
    expect(md).toContain('> Busy morning')
    expect(md).toContain('(*wan late*)')
    expect(md).toContain('- **Check please** — Pay bill')
    expect(md).toContain('> Review all cards')
    expect(md).toContain('- Deck: Deck Fallback Title (0 cards)')
    expect(md).toContain('Interactive widget: `synth_pad`')
    expect(md).toContain('- **   **: $$x = 1$$')
    expect(md).toContain('- $$y = 2$$')

    const deck = buildCourseFlashcardsWidgetSpec(rich)
    expect((deck['cards'] as Record<string, JsonValue>[]).some(c => c['reading'] === 'r1')).toBe(true)

    const mindmap = synthesizeCourseMindmapSpec(rich)
    const nodes = mindmap['nodes'] as Record<string, JsonValue>[]
    expect(nodes.some(n => n['id'] === 'term-cv-1-blk-1-TermA' && n['label'] === 'TermA')).toBe(true)
    expect(nodes.some(n => n['id'] === 'ev-tl-1-e1')).toBe(true)
    expect(nodes.some(n => n['id'] === 'm-m3' && n['label'] === 'm3')).toBe(true)
    expect(nodes.some(n => n['id'] === 'code-a.py')).toBe(true)
    expect(nodes.some(n => n['id'] === 'sim-sim-1')).toBe(true)
  })
})

describe('widget-protocol.ts full branch coverage', () => {
  it('covers all parsers, fallback defaults, invalid entries, merge verbs, Q&A summaries, and action summaries', () => {
    expect(isCourseWave1WidgetType('whiteboard')).toBe(true)
    expect(isCourseWave1WidgetType('unknown')).toBe(false)

    // Whiteboard: invalid stroke item, unknown kind, points edge cases, full optional fields, fallback defaults
    const wbDefault = parseWhiteboardSpec({
      width: 50,
      height: 5000,
      grid: 'invalid',
      background: 'invalid',
      referenceOpacity: 2,
      strokes: 'not-an-array',
      allowDrawing: false,
    })
    expect(wbDefault).toMatchObject({ width: 240, height: 1600, grid: 'dots', background: 'light', referenceOpacity: 1, allowDrawing: false })

    const wbRich = parseWhiteboardSpec({
      grid: 'calligraphy',
      background: 'dark',
      referenceImageUrl: 'data:image/png;base64,AA==',
      activeStep: 2,
      strokes: [
        'not-an-object',
        {
          kind: 'bogus',
          points: [[1, 2], ['bad', 3], [4]],
          x: 1,
          y: 2,
          x2: 3,
          y2: 4,
          width: 10,
          height: 20,
          text: 'hi',
          color: '#000',
          strokeWidth: 2,
          opacity: 0.5,
          step: 1,
          label: 'lbl',
        },
        { id: 's-bad-pts', kind: 'rect', points: ['bad'] },
        { id: 's-no-pts', kind: 'ellipse', points: 'nope' },
        { id: 's-text', kind: 'text', text: 'abc' },
      ],
    })
    expect(wbRich.strokes).toHaveLength(4)
    expect(wbRich.strokes[0]).toMatchObject({ id: 'stroke-2', kind: 'path', points: [[1, 2]], label: 'lbl' })
    expect(wbRich.strokes[1]?.points).toBeUndefined()
    expect(wbRich.strokes[2]?.points).toBeUndefined()

    // Mindmap: invalid layout/nodes/edges, fallback rootId from parentId=null and nodes[0] and empty 'root'
    expect(parseMindmapSpec({}).rootId).toBe('root')
    const mm = parseMindmapSpec({
      layout: 'radial',
      rootId: 'missing',
      nodes: [
        'bad-node',
        { id: 'only-id' },
        { id: 'n1', label: 'N1', parentId: 'n0', color: '#f00', badge: 'B', collapsed: true, missing: true, hint: 'H', summary: 'S' },
        { id: 'n2', label: 'N2', parentId: '' },
      ],
      edges: [
        'bad-edge',
        { from: 'n1' },
        { id: 'e1', from: 'n1', to: 'n2', label: 'rel', dashed: true },
        { from: 'n2', to: 'n1' },
      ],
      activeNodeId: 'n1',
      highlightedPath: ['n2', 42, '   ', 'n1'],
    })
    expect(mm.layout).toBe('radial')
    expect(mm.rootId).toBe('n2')
    expect(mm.edges[0]).toMatchObject({ id: 'e1', dashed: true })
    expect(mm.highlightedPath).toEqual(['n2', 'n1'])

    const mmFirstNodeRoot = parseMindmapSpec({
      nodes: [{ id: 'a', label: 'A', parentId: 'missing' }],
    })
    expect(mmFirstNodeRoot.rootId).toBe('a')

    // Timeline: vertical, sort, invalid items, fallback summary to title, optional fields
    expect(parseTimelineSpec({}).events).toEqual([])
    const tl = parseTimelineSpec({
      orientation: 'vertical',
      quizMode: 'sort',
      tracks: ['bad', { id: 'only' }, { id: 't1', label: 'Track 1', color: '#111' }],
      eras: ['bad', { id: 'only' }, { id: 'er1', label: 'Era 1', range: '1900-2000' }],
      events: [
        'bad',
        { id: 'e-miss', date: '1900' },
        { id: 'e1', date: '1901', title: 'T1', detail: 'D', trackId: 't1', eraId: 'er1', tags: ['x'], order: 2 },
      ],
      causalLinks: ['bad', { fromId: 'e1' }, { fromId: 'e1', toId: 'e2', label: 'causes' }, { fromId: 'e2', toId: 'e1' }],
      activeEventId: 'e1',
    })
    expect(tl.orientation).toBe('vertical')
    expect(tl.quizMode).toBe('sort')
    expect(tl.events[0]).toMatchObject({ summary: 'T1', detail: 'D', order: 2, tags: ['x'] })
    expect(tl.causalLinks).toEqual([{ fromId: 'e1', toId: 'e2', label: 'causes' }, { fromId: 'e2', toId: 'e1' }])

    // Practice cards: every card variant + invalid/rejected variants
    const pcEmpty = parsePracticeCardsSpec({ cards: 'not-array' })
    expect(pcEmpty.cards).toEqual([])
    const pc = parsePracticeCardsSpec({
      deckTitle: 'Deck',
      prompt: 'Go',
      activeCardId: 'fc1',
      revealCardId: 'fc1',
      cards: [
        'bad',
        { id: 'no-kind' },
        { id: 'unknown', kind: 'mystery' },
        { id: 'fc-bad', kind: 'flashcard', front: 'Q' },
        { id: 'fc1', kind: 'flashcard', front: 'Q', back: 'A', reading: 'r', hint: 'h', tags: ['t'] },
        { id: 'ds-bad', kind: 'drag_sort', prompt: 'P', items: ['bad', { id: 'a' }] },
        { id: 'ds-no-items', kind: 'drag_sort', prompt: 'P' },
        {
          id: 'ds-ok',
          kind: 'drag_sort',
          prompt: 'Order',
          items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
          correctOrder: ['a'],
          hint: 'h',
          explanation: 'ex',
        },
        { id: 'mt-bad', kind: 'matching', prompt: 'P', pairs: ['bad', { id: 'p1', left: 'L' }] },
        { id: 'mt-no-pairs', kind: 'matching', prompt: 'P' },
        {
          id: 'mt-ok',
          kind: 'matching',
          prompt: 'Match',
          pairs: [{ id: 'p1', left: 'L1', right: 'R1' }, { id: 'p2', left: 'L2', right: 'R2' }],
          hint: 'h',
          explanation: 'ex',
        },
        { id: 'cat-bad', kind: 'categorize', prompt: 'P', buckets: ['bad', { id: 'b1' }], items: ['bad', { id: 'i1' }] },
        { id: 'cat-no-arrays', kind: 'categorize', prompt: 'P' },
        {
          id: 'cat-ok',
          kind: 'categorize',
          prompt: 'Cat',
          buckets: [{ id: 'b1', label: 'B1' }, { id: 'b2', label: 'B2' }],
          items: [{ id: 'i1', label: 'I1', bucketId: 'b1' }],
          hint: 'h',
          explanation: 'ex',
        },
        { id: 'cm-no-prompt', kind: 'cloze_matrix' },
        { id: 'cm-empty', kind: 'cloze_matrix', prompt: 'Fill' },
        {
          id: 'cm-ok',
          kind: 'cloze_matrix',
          prompt: 'Matrix',
          template: '{{b1}}',
          blanks: ['bad', { id: 'only' }, { id: 'b1', answer: 'ans', accepted: ['a2'], placeholder: '...' }, { id: 'b2', answer: 'plain' }],
          columns: ['C1', 'C2'],
          rows: [
            'bad',
            { id: 'only' },
            { id: 'r1', label: 'R1', cells: ['x', 123, 'y'], blankCols: [0, -1, 1.5, 'z'] },
          ],
          hint: 'h',
          explanation: 'ex',
        },
        {
          id: 'cm-matrix-only',
          kind: 'cloze_matrix',
          prompt: 'Matrix only',
          rows: [{ id: 'r1', label: 'R1', cells: ['x'] }],
        },
      ],
    })
    expect(pc.cards.map(c => c.id)).toEqual(['fc1', 'ds-ok', 'mt-ok', 'cat-ok', 'cm-ok', 'cm-matrix-only'])
    expect(pc.cards[1]?.kind === 'drag_sort' ? pc.cards[1].correctOrder : []).toEqual(['a', 'b'])

    // Roleplay: fallback defaults, non-record entries, all optional fields
    const rpDefault = parseRoleplaySpec({
      backdropStyle: 'unknown',
      learnerRole: 'not-object',
      partnerRole: {},
      turns: ['bad', { speaker: 'partner' }, { speaker: 'bogus', text: 'Hello' }, { id: 't2', speaker: 'narrator', text: 'Pause', translation: 'P', reading: 'r', feedback: 'ok', highlight: true }],
      phrasebook: ['bad', { phrase: 'only' }, { phrase: 'Hi', meaning: 'Greet', reading: 'hai', usage: 'casual' }],
      objectives: ['bad', { done: true }, { label: 'Greet' }, { id: 'o2', label: 'Order', done: true }],
      suggestedReplies: ['Yes', 99],
    })
    expect(rpDefault.sceneTitle).toBe('Roleplay Scene')
    expect(rpDefault.backdropStyle).toBe('stage')
    expect(rpDefault.learnerRole).toEqual({ name: 'You', role: 'Learner' })
    expect(rpDefault.partnerRole).toEqual({ name: 'Partner', role: 'Guide' })
    expect(rpDefault.turns[0]).toMatchObject({ id: 'turn-3', speaker: 'partner', text: 'Hello' })
    expect(rpDefault.objectives[0]).toEqual({ id: 'obj-3', label: 'Greet', done: false })

    const rpRich = parseRoleplaySpec({
      sceneTitle: 'Clinic',
      setting: 'Checkup',
      backdropStyle: 'clinic',
      backdropImageUrl: 'data:image/png;base64,AA==',
      hideTranslations: true,
      learnerRole: { name: 'Lee', role: 'Patient', avatarLabel: 'L', goal: 'Describe pain', persona: 'calm' },
      partnerRole: { name: 'Dr. Wu', role: 'Doctor' },
    })
    expect(rpRich.backdropStyle).toBe('clinic')
    expect(rpRich.hideTranslations).toBe(true)
    expect(rpRich.learnerRole.persona).toBe('calm')

    // mergeWidgetSpecPatch: all verbs including empty/missing base arrays and non-record items
    expect(mergeWidgetSpecPatch('whiteboard', {}, {
      appendStrokes: ['raw', { kind: 'line' }, { id: 's1', kind: 'line' }, { id: 's1', kind: 'arrow' }],
    })['strokes']).toEqual(['raw', { kind: 'line' }, { id: 's1', kind: 'arrow' }])

    expect(mergeWidgetSpecPatch('whiteboard', { strokes: ['raw', { kind: 'dot' }] }, {
      appendStrokes: [{ id: 's2', kind: 'rect' }],
    })['strokes']).toHaveLength(3)

    expect(mergeWidgetSpecPatch('mindmap', {}, {
      upsertNodes: [{ id: 'n1', label: 'A' }],
      upsertEdges: [{ from: 'n1', to: 'n2' }],
    })['edges']).toHaveLength(1)

    expect(mergeWidgetSpecPatch('mindmap', { edges: [{ from: 'a', to: 'b' }] }, {
      upsertEdges: [{ from: 'b', to: 'c' }],
    })['edges']).toHaveLength(2)

    expect(mergeWidgetSpecPatch('timeline', {}, {
      upsertTracks: [{ id: 't1', label: 'T1' }],
      upsertEras: [{ id: 'e1', label: 'E1' }],
      upsertEvents: [{ id: 'ev1', date: '2000', title: 'Y2K', summary: 'Rollover' }],
      upsertCausalLinks: [{ fromId: 'ev1', toId: 'ev2' }],
    })).toMatchObject({
      tracks: [{ id: 't1', label: 'T1' }],
      eras: [{ id: 'e1', label: 'E1' }],
      causalLinks: [{ fromId: 'ev1', toId: 'ev2' }],
    })

    expect(mergeWidgetSpecPatch('timeline', { causalLinks: [{ fromId: 'a', toId: 'b' }] }, {
      upsertCausalLinks: [{ fromId: 'b', toId: 'c' }],
    })['causalLinks']).toHaveLength(2)

    expect(mergeWidgetSpecPatch('roleplay_stage', {
      objectives: ['raw', { label: 'NoId' }, { id: 'o1', label: 'One', done: false }, { id: 'o2', label: 'Two', done: false }],
    }, {
      updateObjectives: ['bad', { id: 'o1' }, { id: 'o1', done: true }],
    })['objectives']).toEqual([
      'raw',
      { label: 'NoId' },
      { id: 'o1', label: 'One', done: true },
      { id: 'o2', label: 'Two', done: false },
    ])

    // summarizeWidgetForQa across all branches including missing targets and unknown type
    expect(summarizeWidgetForQa('whiteboard', {})[0]).toContain('Whiteboard grid:')
    expect(summarizeWidgetForQa('whiteboard', { activeStep: 3, prompt: 'Trace' }).join(' ')).toContain('step 3')
    expect(summarizeWidgetForQa('mindmap', { nodes: [{ id: 'r', label: 'Root' }] })).toContain('Focused node: Root')
    expect(summarizeWidgetForQa('mindmap', { nodes: [] })).toHaveLength(1)
    expect(summarizeWidgetForQa('timeline', { activeEventId: 'e1', tracks: [{ id: 't', label: 'T' }], events: [{ id: 'e1', date: '2020', title: 'Ev', summary: 'Sum' }] }).join(' ')).toContain('tracks: T')
    expect(summarizeWidgetForQa('timeline', { events: [] })).toHaveLength(1)
    expect(summarizeWidgetForQa('practice_cards', { cards: [] })).toHaveLength(1)
    expect(summarizeWidgetForQa('practice_cards', { cards: [{ id: 'd1', kind: 'drag_sort', prompt: 'Sort me', items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }] })[1]).toContain('Sort me')
    expect(summarizeWidgetForQa('roleplay_stage', { sceneTitle: 'S', objectives: [{ id: 'o1', label: 'L', done: true }], turns: [{ id: 't1', speaker: 'learner', text: 'Hi' }] }, 'missing-turn')[1]).toContain('Hi')
    expect(summarizeWidgetForQa('roleplay_stage', { sceneTitle: 'S' })).toHaveLength(1)
    expect(summarizeWidgetForQa('future_widget', {})).toEqual(['Widget type: future_widget'])

    // All 7 formatWidgetActionSummary variants
    expect(formatWidgetActionSummary({ kind: 'whiteboard_full', learnerStrokes: 2, aiStrokes: 1 })).toContain('2 learner strokes')
    expect(formatWidgetActionSummary({ kind: 'whiteboard_crop', width: 100.4, height: 50.6, x: 10.2, y: 20.8 })).toContain('100x51 at 10,21')
    expect(formatWidgetActionSummary({ kind: 'mindmap_select', label: 'ATP', nodeId: 'n1' })).toContain('"ATP" (n1)')
    expect(formatWidgetActionSummary({ kind: 'mindmap_fill', nodeId: 'n2', label: 'Krebs' })).toContain('"Krebs"')
    expect(formatWidgetActionSummary({ kind: 'timeline_order', correct: 2, total: 3, titles: ['A', 'B'] })).toContain('2/3 correct (A -> B)')
    expect(formatWidgetActionSummary({ kind: 'practice_summary', mastered: 4, total: 5, review: 1 })).toContain('4/5 mastered, 1 marked for review')
    expect(formatWidgetActionSummary({ kind: 'roleplay_reply', learnerName: 'Mia', text: 'Hello' })).toContain('Mia: Hello')
  })
})

describe('index.ts full branch coverage', () => {
  it('covers default/partial config, unloading guard, proposeOutlineChapters, phase guards, and Phase D/E APIs', async () => {
    const bareCtx = new Context()
    onTestFinished(() => bareCtx.fiber.dispose())
    const directService = new CourseService(bareCtx)
    expect(directService.getConfig().maxLatexBytes).toBeGreaterThan(0)

    const { ctx, fiber } = await setupCourseHarness({ config: {} })
    const { session, agent, followup, inject } = await createLiveSession(ctx, 'idx-cov-1', undefined, 'idle')
    ctx.agents.enter(agent)

    expect(ctx.course.hasHandledCall(session, undefined)).toBe(false)
    expect(ctx.course.hasHandledCall(session, '')).toBe(false)

    // Duplicate callId returns idempotent result without writing twice
    const r1 = ctx.course.startPlanning(session, { topic: 'Algebra', pedagogyMode: 'lecture' }, 'dup-call-1')
    expect(r1.nextPhase).toBe('PLANNING')
    const r2 = ctx.course.startPlanning(session, { topic: 'Ignored' }, 'dup-call-1')
    expect(r2.previousPhase).toBe('PLANNING')
    expect(r2.nextPhase).toBe('PLANNING')

    // proposeOutlineChapters + updateOutlineChapters without confirm and with confirm + skipped chapters
    const prop = ctx.course.proposeOutlineChapters(session, [
      { chapterId: 'c1', title: 'Ch1', included: true },
      { chapterId: 'c2', title: 'Ch2', included: true },
    ])
    expect(prop.state.planningChapters).toHaveLength(2)
    await ctx.course.updateOutlineChapters(session, [
      { chapterId: 'c1', title: 'Ch1', included: true },
      { chapterId: 'c2', title: 'Ch2', included: false },
    ], false)
    expect(followup).toHaveBeenCalledTimes(0)
    await ctx.course.updateOutlineChapters(session, [
      { chapterId: 'c1', title: 'Ch1', included: true },
      { chapterId: 'c2', title: 'Ch2', included: false },
    ], true)
    expect(followup).toHaveBeenCalledTimes(1)

    // setPedagogyMode in PLANNING does not notify agent
    await ctx.course.setPedagogyMode(session, 'socratic')
    expect(followup).toHaveBeenCalledTimes(1)
    expect(inject).toHaveBeenCalledTimes(0)

    // submitLabWork and submitWidgetAction rejected outside TEACHING
    await expect(ctx.course.submitLabWork(session, {
      filePath: 'a.py',
      language: 'python',
      content: 'pass',
    })).rejects.toMatchObject({ code: 'COURSE_INVALID_TRANSITION' })
    await expect(ctx.course.submitWidgetAction(session, {
      moduleId: 'm1',
      widgetType: 'whiteboard',
      actionType: 'whiteboard_submit_snapshot',
      summary: 'hi',
    })).rejects.toMatchObject({ code: 'COURSE_INVALID_TRANSITION' })

    // Commit outline -> TEACHING
    ctx.course.commitOutline(session, {
      courseId: 'c-idx',
      title: 'Algebra',
      beatsCount: 2,
      chapters: [{ chapterId: 'c1', title: 'Ch1', included: true }],
      pedagogyMode: 'lecture',
    })

    // submitLabWork with empty runOutput stdout/stderr and without note/moduleId
    await ctx.course.submitLabWork(session, {
      filePath: 'a.py',
      language: 'python',
      content: 'print(1)',
      runOutput: { stdout: '  ', stderr: '  ', exit_code: 0 },
    })
    // submitLabWork without runOutput
    await ctx.course.submitLabWork(session, {
      filePath: 'a.py',
      language: 'python',
      content: 'print(2)',
    })

    // submitWidgetAction validations and passive/empty-payload variants
    await expect(ctx.course.submitWidgetAction(session, {
      moduleId: 'wb-1',
      widgetType: 'whiteboard',
      actionType: 'whiteboard_submit_snapshot',
      summary: '   ',
    })).rejects.toMatchObject({ code: 'COURSE_INVALID_INPUT' })

    ctx.course.presentStage(session, {
      beatId: 'b1',
      moduleId: 'rp-1',
      kind: 'widget',
      title: 'RP',
      widgetType: 'roleplay_stage',
      spec: {
        sceneTitle: 'S',
        setting: 'Set',
        learnerRole: { name: 'L', role: 'Guest' },
        partnerRole: { name: 'P', role: 'Host' },
        turns: [],
      },
    })
    await ctx.course.submitWidgetAction(session, {
      moduleId: 'rp-1',
      widgetType: 'roleplay_stage',
      actionType: 'roleplay_send_reply',
      summary: 'Blank reply',
      payload: { text: '   ' },
    })
    await ctx.course.submitWidgetAction(session, {
      moduleId: 'mm-1',
      widgetType: 'mindmap',
      actionType: 'mindmap_fill_node',
      summary: 'Incomplete fill',
      payload: { nodeId: 'n1', label: '   ' },
    })
    const callsBeforePassive = followup.mock.calls.length
    await ctx.course.submitWidgetAction(session, {
      moduleId: 'mm-1',
      widgetType: 'mindmap',
      actionType: 'mindmap_select_node',
      summary: 'Passive select',
    })
    expect(followup.mock.calls.length).toBe(callsBeforePassive)

    // setPedagogyMode & steerCourse with idle agent -> followup; in CHECKPOINT steerCourse does not notify
    await ctx.course.setPedagogyMode(session, 'feynman')
    await ctx.course.steerCourse(session, 'analogy', 'Use music')
    await ctx.course.steerCourse(session, 'faster', '   ')
    expect(followup.mock.calls.length).toBe(callsBeforePassive + 3)
    ctx.course.enterCheckpoint(session, {
      checkpointId: 'cp-steer-quiet',
      beatId: 'b1',
      kind: 'short_answer',
      question: 'Quiet steer check?',
      allowSkip: true,
    })
    await ctx.course.steerCourse(session, 'slower')
    expect(followup.mock.calls.length).toBe(callsBeforePassive + 3)
    await ctx.course.skipCheckpoint(session, { checkpointId: 'cp-steer-quiet' })

    // exportCourse, transcribeVoice, Brain CRUD + reviewFlashcard error mapping
    expect((await ctx.course.exportCourse(session, 'markdown')).filename).toContain('algebra')
    await expect(ctx.course.transcribeVoice({ audioBase64: 'AA==' }, testSignal)).rejects.toThrow(CourseError)
    expect(ctx.course.getBrainSnapshot().courses.length).toBeGreaterThanOrEqual(1)
    expect((await ctx.course.updateLearnerProfile({ displayName: 'Ada' })).displayName).toBe('Ada')
    expect((await ctx.course.upsertMasteryNode({ label: 'Groups', domain: 'math', score: 0.7 })).label).toBe('Groups')

    await ctx.course.brain.upsertCard({ cardId: 'rev-1', front: 'F', back: 'B' })
    const reviewed = await ctx.course.reviewFlashcard({ cardId: 'rev-1', rating: 3 })
    expect(reviewed.card.reps).toBe(1)
    await expect(ctx.course.reviewFlashcard({ cardId: 'no-such-card', rating: 3 })).rejects.toBeInstanceOf(CourseError)
    vi.spyOn(ctx.course.brain, 'reviewCard').mockRejectedValueOnce('raw-review-error')
    await expect(ctx.course.reviewFlashcard({ cardId: 'rev-1', rating: 3 })).rejects.toThrow('raw-review-error')

    // scheduleReview variants: explicit scheduledAt, dailyTime with seconds + default UTC, dueAt fallback, empty errorNotes vs populated
    await ctx.course.brain.recordErrorNote(session.id, 'Forgot sign flip')
    const createSchedule = vi.fn(async (req: { title: string; prompt: string; timing: unknown }) => ({
      id: 'sched-1',
      title: req.title,
      scheduledAt: '2026-12-21T10:00:00.000Z',
    }))
    ctx.provide('schedule', { create: createSchedule } as never)
    await ctx.course.scheduleReview({ title: 'Custom', scheduledAt: '2026-12-25T10:00:00.000Z', sourceSessionId: session.id })
    await ctx.course.scheduleReview({ dailyTime: '09:30:15' })
    await ctx.course.scheduleReview({})
    expect(createSchedule).toHaveBeenCalledTimes(3)
    const scheduledPrompt = (createSchedule.mock.calls[0]?.[0] as { prompt: string }).prompt
    expect(scheduledPrompt).not.toContain('Forgot sign flip')
    expect(scheduledPrompt).toContain('course_review_due')

    // getCoStudyStatus filtering & shareCoStudyClassroom errors/fallbacks
    await expect(ctx.course.shareCoStudyClassroom(session)).rejects.toBeInstanceOf(CourseError)
    const shareCreate = vi.fn(async (req: { sessionId: string; sessionTitle?: string; ttlMinutes?: number }) => ({
      shareId: 'sh-1',
      link: 'https://live.example/sh-1',
      sessionId: req.sessionId,
      sessionIds: [req.sessionId],
      sessionMode: 'view' as const,
      allowsFork: true,
    }))
    ctx.provide('liveshareShares', {
      list: async () => ({
        shares: [
          {
            shareId: 'match-by-ids',
            link: 'https://live.example/1',
            sessionId: SessionId('other'),
            sessionIds: [session.id],
            allowsFork: true,
            sessionMode: 'view',
            online: true,
          },
          {
            shareId: 'match-by-id',
            link: 'https://live.example/2',
            sessionId: session.id,
            sessionIds: [],
            allowsFork: true,
            sessionMode: 'view',
            online: true,
          },
          {
            shareId: 'unrelated',
            link: 'https://live.example/3',
            sessionId: SessionId('other'),
            sessionIds: [SessionId('other')],
            allowsFork: true,
            sessionMode: 'view',
            online: true,
          },
        ],
      }),
      create: shareCreate,
    } as never)
    const coStudy = await ctx.course.getCoStudyStatus(session)
    expect(coStudy.activeShares.map(s => s.shareId)).toEqual(['match-by-ids', 'match-by-id'])
    await ctx.course.shareCoStudyClassroom(session, { ttlMinutes: 30 })
    expect(shareCreate.mock.calls[0]?.[0].sessionTitle).toBe('Algebra')

    const planningOnly = await createLiveSession(ctx, 'idx-share-planning')
    ctx.course.startPlanning(planningOnly.session, { topic: 'Topology' })
    // updateOutlineChapters with confirm=true when no agent is registered and with zero skipped chapters
    await ctx.course.updateOutlineChapters(planningOnly.session, [
      { chapterId: 't1', title: 'Open Sets', included: true },
    ], true)
    await ctx.course.shareCoStudyClassroom(planningOnly.session)
    expect(shareCreate.mock.calls[1]?.[0].sessionTitle).toBe('Topology')

    const allIncludedSession = await createLiveSession(ctx, 'idx-all-included')
    ctx.agents.enter(allIncludedSession.agent)
    ctx.course.startPlanning(allIncludedSession.session, { topic: 'All Included' })
    await ctx.course.updateOutlineChapters(allIncludedSession.session, [
      { chapterId: 'a1', title: 'Only Chapter', included: true },
    ], true)
    expect(allIncludedSession.followup).toHaveBeenCalledTimes(1)

    const idleShare = await createLiveSession(ctx, 'idx-share-idle')
    await ctx.course.shareCoStudyClassroom(idleShare.session)
    expect(shareCreate.mock.calls[2]?.[0].sessionTitle).toBe('Interactive Course Classroom')
    ctx.course.startInstantTeaching(idleShare.session, {
      topic: 'Instant Full',
      courseId: 'c-inst-full',
      outlineGoal: 'Goal',
      targetLevel: 'all',
      pedagogyMode: 'lecture',
    })
    ctx.course.applyCodePatch(idleShare.session, {
      beatId: 'b-py-1',
      filePath: 'a.py',
      language: 'python',
      mode: 'replace',
      fullContent: 'print(1)',
    })
    await ctx.course.runLabCode(idleShare.session, {
      filePath: 'a.py',
      language: 'python',
      content: 'print(1)',
      signal: testSignal,
    })

    // Assert unloading refuses new runSerialized operations
    const serviceRef = fiber.ctx.course
    await fiber.dispose()
    await expect(serviceRef.setPedagogyMode(session, 'drill')).rejects.toMatchObject({
      code: 'COURSE_SERVICE_UNLOADING',
    })
  })

  it('covers running-agent inject, raiseHand abort/dispose errors, resumeFromQa without summary, and teardown draining', async () => {
    const hostCtxRef: { current?: Context } = {}
    const disposers: Array<() => Promise<void>> = []
    const factory: AgentFactory = {
      async start(_ownerCtx, request): Promise<AgentHandle> {
        if (request.kind !== 'data') {
          throw new Error(`unexpected AgentFactory.start kind: ${request.kind}`)
        }
        const hostCtx = hostCtxRef.current!
        const childSession = (hostCtx.sessions as SessionStore).prepare(request.data, { mode: 'create' })
        const leaveSession = hostCtx.sessions.enter(childSession)
        const child = makeStubAgent(hostCtx, childSession, 'idle')
        const leaveAgent = hostCtx.agents.enter(child.agent)
        const customDispose = disposers.shift()
        return {
          agent: child.agent,
          async dispose() {
            leaveAgent()
            leaveSession()
            if (customDispose !== undefined) await customDispose()
          },
        }
      },
    }

    const { ctx, fiber } = await setupCourseHarness({ factory })
    hostCtxRef.current = ctx
    const { session, agent, followup, inject } = await createLiveSession(ctx, 'idx-run-1', undefined, 'running')
    ctx.agents.enter(agent)

    ctx.course.startInstantTeaching(session, { topic: 'Running hooks' })

    // Running agent receives inject on setPedagogyMode and steerCourse
    await ctx.course.setPedagogyMode(session, 'drill')
    await ctx.course.steerCourse(session, 'hands_on')
    expect(inject).toHaveBeenCalledTimes(2)

    // Pre-aborted signal with Error reason and with non-Error reason
    const errAc = new AbortController()
    errAc.abort(new Error('custom abort error'))
    await expect(ctx.course.raiseHand(session, {
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
      signal: errAc.signal,
    })).rejects.toThrow('custom abort error')

    const nonErrAc = new AbortController()
    nonErrAc.abort('plain-reason')
    disposers.push(() => Promise.reject(new Error('dispose failed inside catch')))
    await expect(ctx.course.raiseHand(session, {
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
      signal: nonErrAc.signal,
    })).rejects.toMatchObject({ code: 'COURSE_FORK_FAILED' })

    // Raise hand with explicit qaSessionId (no fork) + pre-aborted signal hits catch with forkedHandle === undefined
    await expect(ctx.course.raiseHand(session, {
      qaSessionId: SessionId('qa-no-fork-abort'),
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
      signal: nonErrAc.signal,
    })).rejects.toMatchObject({ code: 'COURSE_FORK_FAILED' })

    // Running agent interrupted, then resumed WITHOUT summaryNote uses default continuation prompt
    const qa1 = await ctx.course.raiseHand(session, { anchor: { pane: 'math' }, audioOffsetMs: 0 })
    const qa1Id = qa1.state.activeQa!.qaSessionId
    disposers.length = 0
    await ctx.course.resumeFromQa(session, { qaSessionId: qa1Id })
    expect(followup).toHaveBeenCalledTimes(1)

    // Idle agent resumed WITHOUT summaryNote leaves agent quiet
    const idleQa = await createLiveSession(ctx, 'idx-idle-resume', undefined, 'idle')
    ctx.agents.enter(idleQa.agent)
    ctx.course.startInstantTeaching(idleQa.session, { topic: 'Idle Resume' })
    await ctx.course.raiseHand(idleQa.session, {
      qaSessionId: SessionId('qa-idle-no-note'),
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    })
    await ctx.course.resumeFromQa(idleQa.session, { qaSessionId: SessionId('qa-idle-no-note') })
    expect(idleQa.inject).toHaveBeenCalledTimes(0)
    expect(idleQa.followup).toHaveBeenCalledTimes(0)

    // Direct dispatch(ABORT_COURSE) leaves prior QA handle active to cover prior-handle replacement & mismatch guard
    const orphanQa = await ctx.course.raiseHand(session, { anchor: { pane: 'math' }, audioOffsetMs: 0 })
    ctx.course.dispatch(session, { type: 'ABORT_COURSE', reason: 'simulate bypass' })
    ctx.course.startInstantTeaching(session, { topic: 'Re-raised' })
    const mismatchId = SessionId('qa-mismatch-explicit')
    await ctx.course.raiseHand(session, { qaSessionId: mismatchId, anchor: { pane: 'math' }, audioOffsetMs: 0 })
    await ctx.course.resumeFromQa(session, { qaSessionId: mismatchId })
    expect(orphanQa.nextPhase).toBe('PAUSED_QA')
    // Now raiseHand with a forked handle replaces the still-registered orphan handle via scheduleHandleDispose
    await ctx.course.raiseHand(session, { anchor: { pane: 'math' }, audioOffsetMs: 0 })
    ctx.course.abortCourse(session, 'clear replaced handle')

    // Trigger orphaned handle disposal throwing inside disposeActiveQaHandle
    disposers.push(() => Promise.reject(new Error('resume dispose boom')))
    ctx.course.startInstantTeaching(session, { topic: 'Resume Err' })
    const qa2 = await ctx.course.raiseHand(session, { anchor: { pane: 'math' }, audioOffsetMs: 0 })
    await ctx.course.resumeFromQa(session, { qaSessionId: qa2.state.activeQa!.qaSessionId })

    // Hold a slow pendingCleanup AND a pending sessionLock so fiber.dispose() deterministically drains both
    const slowRelease = Promise.withResolvers<undefined>()
    const lockGate = Promise.withResolvers<undefined>()
    disposers.push(async () => {
      await slowRelease.promise
      throw new Error('late dispose error')
    })
    await ctx.course.raiseHand(session, { anchor: { pane: 'math' }, audioOffsetMs: 0 })
    ctx.course.abortCourse(session, 'stop now')

    const factoryEntered = Promise.withResolvers<undefined>()
    const originalStart = factory.start.bind(factory)
    factory.start = async (ownerCtx, request) => {
      factoryEntered.resolve(undefined)
      await lockGate.promise
      return originalStart(ownerCtx, request)
    }
    ctx.course.startInstantTeaching(session, { topic: 'Teardown' })
    const heldRaise = ctx.course.raiseHand(session, { anchor: { pane: 'math' }, audioOffsetMs: 0 })
    await factoryEntered.promise

    const allSettledOrig = Promise.allSettled.bind(Promise)
    let allSettledSeen = 0
    const allSettledSpy = vi.spyOn(Promise, 'allSettled').mockImplementation((iterable) => {
      allSettledSeen += 1
      if (allSettledSeen === 1) {
        // First call during teardown is sessionLocks drain (heldRaise is still paused inside createFromData)
        lockGate.resolve(undefined)
      } else if (allSettledSeen >= 3) {
        // Subsequent call after activeQaHandles drain is pendingCleanups drain
        slowRelease.resolve(undefined)
      }
      return allSettledOrig(iterable)
    })
    try {
      await fiber.dispose()
    } finally {
      allSettledSpy.mockRestore()
    }
    await heldRaise.catch(() => {})
  })
})

describe('tools.ts full branch coverage', () => {
  it('covers outline review errors/revisions, all 8 sim control kinds, studio/widget advisories, stage_patch/layout/speak_beat, learner_memory, and legacy disabled', async () => {
    const { ctx } = await setupCourseHarness({ withUserQuestions: true })
    const { session, agent } = await createLiveSession(ctx, 'tools-cov-main')
    ctx.agents.enter(agent)

    // Verify tool metadata (isConcurrencySafe, presentCall) for stage_present, stage_patch, stage_layout, learner_memory
    for (const [name, args] of [
      ['course_start_planning', { topic: 'T', start_mode: 'instant' }],
      ['stage_present', { beat_id: 'b1', module_id: 'm1', kind: 'canvas', title: 'C' }],
      ['stage_patch', { beat_id: 'b1', module_id: 'm1' }],
      ['stage_layout', { layout: 'focus' }],
      ['stage_layout', { layout: 'gallery', active_module_ids: ['m1'] }],
      ['learner_memory', { action: 'upsert_concept', label: 'Node' }],
      ['learner_memory', { action: 'add_flashcard', front: 'Q' }],
      ['learner_memory', { action: 'save_analogy', analogy: 'Chess' }],
      ['learner_memory', { action: 'log_error_note', note: 'Oops' }],
      ['learner_memory', { action: 'read_summary' }],
    ] as const) {
      const tool = ctx.tools.get(name)
      expect(tool?.isConcurrencySafe?.(args)).toBe(false)
      expect(tool?.presentCall?.(args)?.card).toBe('generic')
    }

    // request_outline_review when NO_PROVIDER -> pending_on_stage (also discloses learner_memory)
    const pendingRes = await invokeTool(ctx, 'course_start_planning', {
      topic: 'Review Fallback',
      outline_goal: 'Learn basics',
      target_level: 'beginner',
      planned_beats_count: 2,
      pedagogy_mode: 'socratic',
      chapters: [
        { chapter_id: 'c1', title: 'Intro', summary: 'First step', estimated_beats: 1 },
        { chapter_id: 'c2', title: 'Deep' },
      ],
      request_outline_review: true,
    }, agent)
    expect(pendingRes.isError).toBe(false)
    if (!pendingRes.isError) {
      expect(pendingRes.value).toMatchObject({ outline_review: 'pending_on_stage' })
    }

    // Read summary when empty (after disclosure)
    const emptyMem = await invokeTool(ctx, 'learner_memory', { action: 'read_summary' }, agent)
    expect(emptyMem.isError).toBe(false)
    if (!emptyMem.isError) expect(emptyMem.value).toMatchObject({ ok: true, action: 'read_summary' })

    // Reset and test custom revision feedback, selected-only revision, empty revision, and unexpected error rethrow
    ctx.course.abortCourse(session, 'reset')
    ctx.on('user-questions/request', () => Promise.resolve({
      answers: [{ id: 'course-outline-review', selected: ['Adjust syllabus first'], custom: 'Skip chapter 2' }],
    }), { global: true })
    const revisedCustom = await invokeTool(ctx, 'course_start_planning', {
      topic: 'Rev 1',
      chapters: [{ chapter_id: 'c1', title: 'Intro' }],
      request_outline_review: true,
    }, agent)
    expect(revisedCustom.isError).toBe(false)
    if (!revisedCustom.isError) {
      expect(revisedCustom.value).toMatchObject({ outline_review: 'revised', review_feedback: 'Skip chapter 2' })
    }

    const askSpy = vi.spyOn(ctx.userQuestions, 'ask')
    ctx.course.abortCourse(session, 'reset')
    askSpy.mockResolvedValueOnce({ answers: [{ id: 'course-outline-review', selected: ['Adjust syllabus first'] }] })
    const revisedSelected = await invokeTool(ctx, 'course_start_planning', {
      topic: 'Rev 2',
      chapters: [{ chapter_id: 'c1', title: 'Intro' }],
      request_outline_review: true,
    }, agent)
    expect(revisedSelected.isError).toBe(false)
    if (!revisedSelected.isError) {
      expect(revisedSelected.value).toMatchObject({ review_feedback: 'Adjust syllabus first' })
    }

    ctx.course.abortCourse(session, 'reset')
    askSpy.mockResolvedValueOnce({ answers: [] })
    const revisedDefault = await invokeTool(ctx, 'course_start_planning', {
      topic: 'Rev 3',
      chapters: [{ chapter_id: 'c1', title: 'Intro' }],
      request_outline_review: true,
    }, agent)
    expect(revisedDefault.isError).toBe(false)
    if (!revisedDefault.isError) {
      expect(revisedDefault.value).toMatchObject({ review_feedback: 'Learner requested revisions' })
    }

    ctx.course.abortCourse(session, 'reset')
    askSpy.mockRejectedValueOnce(new Error('unexpected-ask-error'))
    const askErr = await invokeTool(ctx, 'course_start_planning', {
      topic: 'Rev Err',
      chapters: [{ chapter_id: 'c1', title: 'Intro' }],
      request_outline_review: true,
    }, agent)
    expect(askErr.isError).toBe(true)

    // Test userQuestions unmounted -> pending_on_stage
    const { ctx: noUqCtx } = await setupCourseHarness({ withUserQuestions: false })
    const noUq = await createLiveSession(noUqCtx, 'tools-no-uq')
    const noUqRes = await invokeTool(noUqCtx, 'course_start_planning', {
      topic: 'No UQ',
      chapters: [{ chapter_id: 'c1', title: 'Intro' }],
      request_outline_review: true,
    }, noUq.agent)
    expect(noUqRes.isError).toBe(false)
    if (!noUqRes.isError) expect(noUqRes.value).toMatchObject({ outline_review: 'pending_on_stage' })

    // Test course_start_planning instant with pedagogy_mode + course_commit_outline with chapters & pedagogy_mode
    ctx.course.abortCourse(session, 'reset')
    askSpy.mockRejectedValueOnce(new UserQuestionError('no provider', 'NO_PROVIDER'))
    const noProvRes = await invokeTool(ctx, 'course_start_planning', {
      topic: 'No Prov',
      chapters: [{ chapter_id: 'c1', title: 'Intro' }],
      request_outline_review: true,
    }, agent)
    expect(noProvRes.isError).toBe(false)
    if (!noProvRes.isError) expect(noProvRes.value).toMatchObject({ outline_review: 'pending_on_stage' })

    const committed = await invokeTool(ctx, 'course_commit_outline', {
      title: 'All Tools Lesson',
      beats_count: 3,
      chapters: [{ chapter_id: 'c1', title: 'Intro', included: true }],
      pedagogy_mode: 'workshop',
    }, agent, 'idempotent-commit-id')
    expect(committed.isError).toBe(false)

    // Retry same callId hits assertAllowedPhase early return (hasHandledCall)
    const retryCommit = await invokeTool(ctx, 'course_commit_outline', {
      title: 'All Tools Lesson',
      beats_count: 3,
    }, agent, 'idempotent-commit-id')
    expect(retryCommit.isError).toBe(false)

    // stage_mount_sim with optional controls (slider without unit, text with/without placeholder/max_length, images, scrollable)
    const simOk = await invokeTool(ctx, 'stage_mount_sim', {
      beat_id: 'b1',
      sim_id: 'sim-all',
      title: 'All Controls',
      renderer: 'html',
      html_bundle: VALID_SIM_HTML,
      scrollable: true,
      reference_images: [{ id: 'ref1', label: 'Ref', data_url: 'data:image/png;base64,AA==' }],
      controls: [
        { kind: 'slider', name: 's1', label: 'S1', min: 0, max: 10, step: 1, default_value: 5 },
        { kind: 'toggle', name: 't1', label: 'T1', default_value: false },
        { kind: 'select', name: 'sel1', label: 'Sel1', options: ['a', 'b'], default_value: 'a' },
        { kind: 'button', name: 'btn1', label: 'Btn1', default_value: 0 },
        { kind: 'preset', name: 'pre1', label: 'Pre1', presets: [{ id: 'p1', label: 'P1', values: { s1: 3 } }], default_value: 'p1' },
        { kind: 'xy_pad', name: 'xy1', label: 'XY1', min_x: 0, max_x: 1, min_y: 0, max_y: 1, default_value: '0.5,0.5' },
        { kind: 'text', name: 'txt1', label: 'Txt1', placeholder: 'Enter', max_length: 20, default_value: '' },
        { kind: 'text', name: 'txt2', label: 'Txt2', default_value: 'ok' },
        { kind: 'color', name: 'col1', label: 'Col1', default_value: '#123456' },
      ],
    }, agent)
    expect(simOk.isError).toBe(false)

    // stage_present invalid studio html_bundle
    const badStudio = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'bad-studio',
      kind: 'studio',
      title: 'Bad',
      renderer: 'html',
      html_bundle: '<p>no protocol</p>',
    }, agent)
    expect(badStudio.isError).toBe(true)

    // Also test course_start_planning instant with all optional fields and minimal fields
    const inst = await createLiveSession(ctx, 'tools-instant-all')
    const instRes = await invokeTool(ctx, 'course_start_planning', {
      topic: 'Instant Full',
      title: 'Instant Title',
      outline_goal: 'Fast mastery',
      target_level: 'intermediate',
      planned_beats_count: 2,
      start_mode: 'instant',
      pedagogy_mode: 'lecture',
    }, inst.agent)
    expect(instRes.isError).toBe(false)

    const instMin = await createLiveSession(ctx, 'tools-instant-min')
    const instMinRes = await invokeTool(ctx, 'course_start_planning', {
      topic: 'Instant Minimal',
      start_mode: 'instant',
    }, instMin.agent)
    expect(instMinRes.isError).toBe(false)

    // stage_present canvas, lab, studio, source, oversized widget (> 2048 bytes advisory)
    const canvasOk = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'cv-1',
      kind: 'canvas',
      title: 'Canvas',
      layout: 'focus',
      highlighted_block_id: 'blk-1',
      blocks: [{
        block_id: 'blk-1',
        kind: 'media',
        content: 'Text',
        image_url: 'data:image/png;base64,AA==',
        image_alt: 'Alt',
        annotations: [
          { term: 'Term', reading: 't-rd', tag: 'noun', note: 'Meaning' },
          { term: 'Bare', note: 'No reading or tag' },
        ],
      }],
    }, agent)
    expect(canvasOk.isError).toBe(false)

    expect((await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'src-1',
      kind: 'source',
      title: 'Src',
      source_kind: 'document',
      uri: 'a.pdf',
      page: 1,
      total_pages: 5,
      keep_existing: true,
    }, agent)).isError).toBe(false)

    const labOk = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'lab-1',
      kind: 'lab',
      title: 'Lab',
      file_path: 'main.py',
      language: 'python',
      content: 'x = 1\ny = 2',
      previous_content: 'x = 0',
      starter_content: 'x = 0',
      highlight_lines: [1],
      run_output: { stdout: 'ok', stderr: '', exit_code: 0 },
      keep_existing: true,
    }, agent)
    expect(labOk.isError).toBe(false)

    const studioOk = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'st-1',
      kind: 'studio',
      title: 'Studio',
      renderer: 'canvas',
      html_bundle: VALID_SIM_HTML,
      auto_play: false,
      controls: [{ kind: 'slider', name: 'k', label: 'K', min: 1, max: 5, step: 1, default_value: 2 }],
      reference_images: [{ id: 'r1', label: 'R1', data_url: 'data:image/png;base64,AA==' }],
      keep_existing: true,
    }, agent)
    expect(studioOk.isError).toBe(false)

    const bigWidget = await invokeTool(ctx, 'stage_present', {
      beat_id: 'b1',
      module_id: 'wb-big',
      kind: 'widget',
      title: 'Big Widget',
      widget_type: 'custom_board',
      spec: { prompt: 'x'.repeat(2200) },
      keep_existing: true,
    }, agent)
    expect(bigWidget.isError).toBe(false)
    if (!bigWidget.isError) {
      expect(Object.getOwnPropertyDescriptor(bigWidget.value, 'advisories')?.value).toBeDefined()
    }

    // stage_patch full optional fields across canvas, lab (hunks -> changed_lines), studio, source
    expect((await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'cv-1',
      title: 'Canvas 2',
      markdown: 'New MD',
      update_block: { block_id: 'blk-1', kind: 'prose', content: 'Updated' },
      replace_blocks: [{ block_id: 'blk-1', kind: 'prose', content: 'Replaced' }],
    }, agent)).isError).toBe(false)

    expect((await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'lab-1',
      file_path: 'main.py',
      language: 'python',
      patch_mode: 'hunks',
      base_revision: 1,
      hunks: [{ start_line: 1, delete_count: 1, insert_lines: ['x = 10'] }],
      highlight_lines: [1],
      previous_content: 'x = 1',
      starter_content: 'x = 0',
      runnable: true,
      local_path: 'main.py',
      run_output: { stdout: '10', stderr: '', exit_code: 0 },
    }, agent)).isError).toBe(false)

    expect((await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'st-1',
      reference_images: [{ id: 'r2', label: 'R2', data_url: 'data:image/png;base64,AA==' }],
    }, agent)).isError).toBe(false)

    // Reset unspokenVisualCount before code_apply_patch and stage_patch to hit empty-advisory branches
    expect((await invokeTool(ctx, 'speak_beat', {
      beat_id: 'b-reset-1',
      spoken_script: 'Let us inspect the updated code now.',
      sync_target: { math_step_id: 's1' },
    }, agent)).isError).toBe(false)

    expect((await invokeTool(ctx, 'code_apply_patch', {
      beat_id: 'b-reset-1',
      file_path: 'clean.py',
      language: 'python',
      mode: 'replace',
      full_content: 'x = 1',
    }, agent)).isError).toBe(false)

    expect((await invokeTool(ctx, 'speak_beat', {
      beat_id: 'b-reset-2',
      spoken_script: 'Now let us check the source page.',
    }, agent)).isError).toBe(false)

    expect((await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'src-1',
      total_pages: 6,
      caption: 'Updated caption',
      preview_image_url: 'data:image/png;base64,AA==',
    }, agent)).isError).toBe(false)

    // parseSimParamRecord rejects object value; parseJsonObjectRecord rejects non-JSON value via direct tool execute
    const badParam = await invokeTool(ctx, 'stage_patch', {
      beat_id: 'b2',
      module_id: 'st-1',
      params: { k: { nested: true } },
    }, agent)
    expect(badParam.isError).toBe(true)

    const presentTool = ctx.tools.get('stage_present')!
    const fakeRunCtx = (runAgent: Agent, callId: string): ToolRunContext => ({
      agent: runAgent,
      callId: brandString<ToolCallId>(callId),
      rootCallId: brandString<ToolCallId>(callId),
      token: `tok-${callId}` as never,
      name: 'stage_present',
      arguments: {},
      signal: testSignal,
      deferContext: () => {},
      concludeTurn: () => {},
    })
    await expect(presentTool.execute({
      beat_id: 'b2',
      module_id: 'bad-spec',
      kind: 'widget',
      title: 'Bad',
      widget_type: 'custom',
      spec: { bad: () => {} },
    }, fakeRunCtx(agent, 'bad-json-1')))
      .rejects.toMatchObject({ code: 'INVALID_ARGS' })

    // stage_layout with active_module_ids
    expect((await invokeTool(ctx, 'stage_layout', {
      layout: 'split-vertical',
      active_module_ids: ['cv-1', 'lab-1'],
    }, agent)).isError).toBe(false)

    // speak_beat auto-resolving pane from module kind (lab -> code, studio -> sim)
    for (const [modId, script] of [
      ['lab-1', 'Inspect the lab file now.'],
      ['st-1', 'Observe the studio canvas now.'],
    ] as const) {
      const res = await invokeTool(ctx, 'speak_beat', {
        beat_id: `b-${modId}`,
        spoken_script: script,
        sync_target: { module_id: modId },
        speaker: 'host',
      }, agent)
      expect(res.isError).toBe(false)
    }
    // Unmounted sync_target.module_id is rejected before committing a beat frame
    const beatsBeforeMissing = ctx.course.getState(session).beats.length
    const missingRes = await invokeTool(ctx, 'speak_beat', {
      beat_id: 'b-missing-mod',
      spoken_script: 'Continuing on the current pane.',
      sync_target: { module_id: 'missing-mod' },
      speaker: 'host',
    }, agent)
    expect(missingRes.isError).toBe(true)
    expect(ctx.course.getState(session).beats.length).toBe(beatsBeforeMissing)

    expect((await invokeTool(ctx, 'speak_beat', {
      beat_id: 'b-math-only',
      spoken_script: 'Looking at the math board now.',
      sync_target: { pane: 'math', math_step_id: 's1' },
    }, agent)).isError).toBe(false)

    // checkpoint_prompt with hints & anchor ref_id
    const cpRes = await invokeTool(ctx, 'checkpoint_prompt', {
      beat_id: 'b3',
      checkpoint_id: 'cp-hints-1',
      kind: 'short_answer',
      question: 'Why?',
      hints: ['Look at x'],
      anchor: { pane: 'code', ref_id: 'main.py' },
    }, agent)
    expect(cpRes.isError).toBe(false)
    await ctx.course.skipCheckpoint(session, { checkpointId: 'cp-hints-1' })

    // learner_memory: all 5 actions
    expect((await invokeTool(ctx, 'learner_memory', {
      action: 'upsert_concept',
      concept_id: 'c-alg',
      label: 'Algebraic Manipulation',
      domain: 'math',
      score: 0.9,
      note: 'Fluent',
      prerequisite_ids: ['arith'],
    }, agent)).isError).toBe(false)
    expect((await invokeTool(ctx, 'learner_memory', {
      action: 'upsert_concept',
      label: 'Default Score Node',
    }, agent)).isError).toBe(false)
    expect((await invokeTool(ctx, 'learner_memory', {
      action: 'add_flashcard',
      front: 'Factor x^2 - 1',
      back: '(x-1)(x+1)',
      reading: 'diff of squares',
      tags: ['algebra'],
    }, agent)).isError).toBe(false)
    expect((await invokeTool(ctx, 'learner_memory', {
      action: 'save_analogy',
      analogy: 'Cooking recipes',
    }, agent)).isError).toBe(false)
    expect((await invokeTool(ctx, 'learner_memory', {
      action: 'log_error_note',
      note: 'Check sign',
    }, agent)).isError).toBe(false)
    // Missing required arguments for learner_memory actions exercise `?? ''` validation branches
    for (const action of ['upsert_concept', 'add_flashcard', 'save_analogy', 'log_error_note'] as const) {
      expect((await invokeTool(ctx, 'learner_memory', { action }, agent)).isError).toBe(true)
    }
    expect((await invokeTool(ctx, 'learner_memory', { action: 'add_flashcard', front: 'Only front' }, agent)).isError).toBe(true)

    const filledMem = await invokeTool(ctx, 'learner_memory', { action: 'read_summary' }, agent)
    expect(filledMem.isError).toBe(false)
    if (!filledMem.isError) expect(filledMem.value).toMatchObject({ ok: true, action: 'read_summary' })

    // progressive disclosure with undefined scope returns all tools
    expect(ctx.tools.getAll().map(t => t.name).sort()).toEqual([...COURSE_TOOL_NAMES].sort())
  })

  it('covers enableLegacyStemTools=false, fallback ctx.tools.register, sessionOfScope variants, and side-session guards', async () => {
    const { ctx } = await setupCourseHarness({ config: { enableLegacyStemTools: false } })
    const names = ctx.tools.getAll().map(t => t.name)
    expect(names).not.toContain('math_append_step')
    expect(names).not.toContain('code_apply_patch')
    expect(names).not.toContain('stage_mount_sim')
    expect(names).toContain('stage_present')

    // Fallback path when ctx.tools.include is absent + direct execution inside a side session
    const registered = new Map<string, ToolDefinition>()
    const minimalCtx = new Context()
    onTestFinished(() => minimalCtx.fiber.dispose())
    await minimalCtx.plugin(MemoryTestSessionDataService)
    await minimalCtx.plugin(SessionStore)
    await minimalCtx.plugin(SessionProjectionRegistry)
    const sideData = await minimalCtx.sessionData.create(SessionId('side-direct'), { origin: 'side' })
    const sideSession = (minimalCtx.sessions as SessionStore).prepare(sideData, { mode: 'create' })
    const sideAgent = makeStubAgent(minimalCtx, sideSession).agent

    const fakeTools: Pick<ToolRegistry, 'register'> = {
      register(def: ToolDefinition) {
        registered.set(def.name, def)
        return () => { registered.delete(def.name) }
      },
    }
    const stubCtx = Object.create(minimalCtx) as Context
    Object.defineProperty(stubCtx, 'tools', { value: fakeTools })
    await minimalCtx.plugin(SystemPrompt)
    await minimalCtx.plugin(ToolRuntime)
    await minimalCtx.plugin(NativeToolRegistry)
    await minimalCtx.plugin(CourseService)
    const disposeFallback = registerCourseTools(stubCtx, minimalCtx.course)
    expect(registered.size).toBe(COURSE_TOOL_NAMES.length)

    // Side session rejected directly by assertAllowedPhase and learner_memory
    const sideRunCtx = (callId: string): ToolRunContext => ({
      agent: sideAgent,
      callId: brandString<ToolCallId>(callId),
      rootCallId: brandString<ToolCallId>(callId),
      token: `tok-${callId}` as never,
      name: 'course_start_planning',
      arguments: {},
      signal: testSignal,
      deferContext: () => {},
      concludeTurn: () => {},
    })
    await expect(registered.get('course_start_planning')!.execute(
      { topic: 'Nope' },
      sideRunCtx('s1'),
    )).rejects.toMatchObject({ code: 'COURSE_TOOL_FORBIDDEN_IN_STATE' })
    await expect(registered.get('learner_memory')!.execute(
      { action: 'read_summary' },
      sideRunCtx('s2'),
    )).rejects.toMatchObject({ code: 'COURSE_TOOL_FORBIDDEN_IN_STATE' })
    // Direct execution of learner_memory in IDLE exercises state.outline?.title ?? state.planningTopic ?? undefined
    const idleData = await minimalCtx.sessionData.create(SessionId('idle-direct-mem'))
    const idleSession = (minimalCtx.sessions as SessionStore).prepare(idleData, { mode: 'create' })
    const idleAgent = makeStubAgent(minimalCtx, idleSession).agent
    const idleMemRes = await registered.get('learner_memory')!.execute(
      { action: 'read_summary' },
      {
        agent: idleAgent,
        callId: brandString<ToolCallId>('idle-mem-1'),
        rootCallId: brandString<ToolCallId>('idle-mem-1'),
        token: 'tok-idle-mem-1' as never,
        name: 'learner_memory',
        arguments: { action: 'read_summary' },
        signal: testSignal,
        deferContext: () => {},
        concludeTurn: () => {},
      },
    )
    expect(idleMemRes).toMatchObject({ ok: true, action: 'read_summary' })
    disposeFallback()
    expect(registered.size).toBe(0)

    // Non-session scope object passed to ctx.tools.get / getAll exercises sessionOfScope branches
    const included: Array<Pick<ToolRegistry, 'get' | 'getAll'>> = []
    const captureTools = {
      include(reg: Pick<ToolRegistry, 'get' | 'getAll'>) {
        included.push(reg)
        return () => {}
      },
    }
    const captureCtx = Object.create(minimalCtx) as Context
    Object.defineProperty(captureCtx, 'tools', { value: captureTools })
    const disposeCapture = registerCourseTools(captureCtx, minimalCtx.course)
    const reg = included[0]!
    expect(reg.get('nonexistent-tool')).toBeUndefined()
    expect(reg.get('course_start_planning', undefined)).toBeDefined()
    expect(reg.get('course_start_planning', { other: 1 })).toBeDefined()
    expect(reg.get('course_start_planning', { session: 'not-a-session' })).toBeDefined()
    expect(reg.getAll(undefined)).toHaveLength(COURSE_TOOL_NAMES.length)
    expect(reg.getAll({ session: sideSession })).toEqual([])
    expect(reg.get('course_start_planning', { session: sideSession })).toBeUndefined()
    disposeCapture()
  })
})
