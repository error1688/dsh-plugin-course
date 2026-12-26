import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import CourseService from '../src/index.ts'
import { CourseError } from '../src/errors.ts'
import {
  compactCourseStateForRecord,
  COURSE_STATE_RECORD,
  createCourseProjection,
} from '../src/projection.ts'
import {
  parseCourseSkillMarkdown,
  registerCoursePrompts,
  registerCourseSkill,
  registerCourseSkills,
  renderCoursePhasePrompt,
} from '../src/prompts.ts'
import {
  buildSandboxedSimDocument,
  parseXyPadValue,
  SIM_PROTOCOL,
  validateIncomingSimMessage,
  validateSimParamMap,
} from '../src/sim-protocol.ts'
import {
  createInitialCourseState,
  DEFAULT_COURSE_CONFIG,
  transitionCourseState,
} from '../src/state-machine.ts'
import {
  validateAnnotatedBlocks,
  validateOutlineChapters,
  validateReferenceImages,
  validateSafeSourceUri,
  validateSimControls,
} from '../src/validators.ts'
import type {
  CourseConfig,
  CourseRecordPayload,
  CourseState,
  SimControl,
} from '../src/types.ts'
import { MemoryTestSessionDataService } from './helpers.ts'

const VALID_SIM_HTML = [
  '<!doctype html><html><body><canvas id="c"></canvas><script>',
  'window.DshSim.onInit(() => {});',
  '</script></body></html>',
].join('\n')

const SAMPLE_PNG_DATA_URL = 'data:image/png;base64,AAAA'

const FULL_SIM_CONTROLS: readonly SimControl[] = [
  { kind: 'slider', name: 'speed', label: 'Speed', min: 0, max: 10, step: 1, default_value: 2 },
  { kind: 'toggle', name: 'active', label: 'Active', default_value: true },
  { kind: 'select', name: 'mode', label: 'Mode', options: ['a', 'b'], default_value: 'a' },
  { kind: 'button', name: 'reset', label: 'Reset', default_value: 0 },
  {
    kind: 'preset',
    name: 'preset',
    label: 'Preset',
    presets: [
      { id: 'slow', label: 'Slow', values: { speed: 1 } },
      { id: 'fast', label: 'Fast', values: { speed: 9 } },
    ],
    default_value: 'slow',
  },
  { kind: 'xy_pad', name: 'pos', label: 'Position', min_x: -5, max_x: 5, min_y: -5, max_y: 5, default_value: '0,0' },
  { kind: 'text', name: 'label', label: 'Label', max_length: 8, default_value: 'hi' },
  { kind: 'text', name: 'note', label: 'Note', default_value: 'free' },
  { kind: 'color', name: 'tint', label: 'Tint', default_value: '#ff00aa' },
]

async function createPluginEventRecorder(id: string): Promise<(data: CourseRecordPayload) => SessionEvent> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(MemoryTestSessionDataService)
  await ctx.plugin(SessionStore)
  const data = await ctx.sessionData.create(SessionId(id), {})
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  let lastEvent: SessionEvent | undefined
  ctx.on('session/event', (_target, event) => { lastEvent = event })
  return (payload: CourseRecordPayload): SessionEvent => {
    lastEvent = undefined
    appendPluginRecord(session, COURSE_STATE_RECORD, payload)
    if (lastEvent === undefined) {
      throw new Error('expected session/event for appended plugin record')
    }
    return lastEvent
  }
}

function makeTeachingState(overrides?: Partial<CourseState>): CourseState {
  const planning = transitionCourseState(createInitialCourseState(), {
    type: 'START_PLANNING',
    topic: 'Linear Algebra',
    outlineGoal: 'Matrix intuition',
    targetLevel: 'undergrad',
  }).state
  const teaching = transitionCourseState(planning, {
    type: 'COMMIT_OUTLINE',
    courseId: 'course-la-1',
    title: 'Eigenvalues',
    beatsCount: 4,
    verifiedArtifacts: [{ kind: 'math', label: 'Determinant check' }],
  }).state
  return overrides === undefined ? teaching : { ...teaching, ...overrides }
}

function makeTempSkillDir(files: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-course-skills-'))
  onTestFinished(() => { rmSync(dir, { recursive: true, force: true }) })
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content, 'utf8')
  }
  return dir
}

describe('sim-protocol coverage', () => {
  it('parses and rejects xy_pad coordinate strings and normalizes negative zero', () => {
    expect(parseXyPadValue('1')).toBeNull()
    expect(parseXyPadValue('1,2,3')).toBeNull()
    expect(parseXyPadValue('abc,1')).toBeNull()
    expect(parseXyPadValue('1,Infinity')).toBeNull()
    expect(parseXyPadValue('-0,-0')).toEqual({ x: 0, y: 0 })
    expect(parseXyPadValue(' 2.5 , -3 ')).toEqual({ x: 2.5, y: -3 })
  })

  it('validates button, preset, xy_pad, and text controls in validateSimParamMap', () => {
    const ok = validateSimParamMap(
      { reset: 3, preset: 'fast', pos: '-1.5,2.5', label: 'ok', note: 'longer text without cap' },
      FULL_SIM_CONTROLS,
    )
    expect(ok).toEqual({
      ok: true,
      params: { reset: 3, preset: 'fast', pos: '-1.5,2.5', label: 'ok', note: 'longer text without cap' },
    })

    expect(validateSimParamMap({ reset: -1 }, FULL_SIM_CONTROLS).ok).toBe(false)
    expect(validateSimParamMap({ reset: 1.5 }, FULL_SIM_CONTROLS).ok).toBe(false)
    expect(validateSimParamMap({ preset: 42 }, FULL_SIM_CONTROLS).ok).toBe(false)
    expect(validateSimParamMap({ preset: 'missing' }, FULL_SIM_CONTROLS).ok).toBe(false)
    expect(validateSimParamMap({ pos: 123 }, FULL_SIM_CONTROLS).ok).toBe(false)
    expect(validateSimParamMap({ label: false }, FULL_SIM_CONTROLS).ok).toBe(false)
    expect(validateSimParamMap({ label: '123456789' }, FULL_SIM_CONTROLS).ok).toBe(false)

    // Also exercise via validateIncomingSimMessage on port channel
    const msgResult = validateIncomingSimMessage(
      {
        data: {
          protocol: SIM_PROTOCOL,
          simId: 's1',
          nonce: 'n1',
          seq: 1,
          type: 'PARAM_CHANGE',
          source: 'canvas-interaction',
          params: { preset: 'fast' },
        },
      },
      {
        channel: 'port',
        activeSimId: 's1',
        mountNonce: 'n1',
        lastReceivedSeq: 0,
        controls: FULL_SIM_CONTROLS,
      },
    )
    expect(msgResult.ok).toBe(true)

    const badInitAck = validateIncomingSimMessage(
      {
        data: {
          protocol: SIM_PROTOCOL,
          simId: 's1',
          nonce: 'n1',
          seq: 2,
          type: 'SIM_INIT_ACK',
          appliedParams: { speed: 999 },
        },
      },
      {
        channel: 'port',
        activeSimId: 's1',
        mountNonce: 'n1',
        lastReceivedSeq: 1,
        controls: FULL_SIM_CONTROLS,
      },
    )
    expect(badInitAck.ok).toBe(false)
    if (!badInitAck.ok) {
      expect(badInitAck.reason).toBe('INVALID_PARAM')
    }

    const okInitAck = validateIncomingSimMessage(
      {
        data: {
          protocol: SIM_PROTOCOL,
          simId: 's1',
          nonce: 'n1',
          seq: 3,
          type: 'SIM_INIT_ACK',
          appliedParams: { speed: 4 },
        },
      },
      {
        channel: 'port',
        activeSimId: 's1',
        mountNonce: 'n1',
        lastReceivedSeq: 2,
        controls: FULL_SIM_CONTROLS,
      },
    )
    expect(okInitAck.ok).toBe(true)
  })

  it('falls back to "en" when locale contains no valid language tag characters', () => {
    const doc = buildSandboxedSimDocument({
      simId: 'sim-lang',
      nonce: 'n1',
      renderer: 'canvas',
      htmlBundle: '<canvas></canvas>',
      locale: '!!!',
    })
    expect(doc).toContain('<html lang="en">')
  })
})

describe('validators coverage', () => {
  it('validates reference images and rejects duplicate ids', () => {
    expect(validateReferenceImages(undefined)).toBeUndefined()
    const valid = validateReferenceImages([
      { id: 'img-1', label: 'Sketch', dataUrl: SAMPLE_PNG_DATA_URL },
    ])
    expect(valid).toEqual([{ id: 'img-1', label: 'Sketch', dataUrl: SAMPLE_PNG_DATA_URL }])

    expect(() => validateReferenceImages([
      { id: 'dup', label: 'One', dataUrl: SAMPLE_PNG_DATA_URL },
      { id: 'dup', label: 'Two', dataUrl: SAMPLE_PNG_DATA_URL },
    ])).toThrow(/duplicate reference image id/)
  })

  it('validates web source URIs', () => {
    expect(validateSafeSourceUri('https://example.com/lesson', 'web')).toBe('https://example.com/lesson')
    expect(() => validateSafeSourceUri('relative/path.pdf', 'web')).toThrow(/http:\/\/ or https:\/\//)
    expect(() => validateSafeSourceUri('dsh-resource://doc/1', 'web')).toThrow(/http:\/\/ or https:\/\//)
  })

  it('validates annotated canvas blocks including optional metadata, images, and byte ceilings', () => {
    expect(() => validateAnnotatedBlocks([
      { blockId: 'b1', kind: 'prose', content: 'first' },
      { blockId: 'b1', kind: 'prose', content: 'second' },
    ], 1024)).toThrow(/duplicate canvas block_id/)

    expect(() => validateAnnotatedBlocks([
      { blockId: 'b1', kind: 'prose', content: '1234', parallelContent: '5678' },
    ], 6)).toThrow(/exceeds maximum size/)

    const normalized = validateAnnotatedBlocks([
      {
        blockId: 'b1',
        kind: 'media',
        title: 'Title',
        content: 'Body',
        parallelContent: 'Parallel',
        parallelLabel: 'EN',
        badge: 'Key',
        imageUrl: SAMPLE_PNG_DATA_URL,
        imageAlt: 'Diagram',
        annotations: [
          { term: 'term1', reading: 't1', tag: 'noun', note: 'first note' },
          { term: 'term2', reading: '   ', tag: '', note: 'second note' },
        ],
      },
      {
        blockId: 'b2',
        kind: 'prose',
        content: 'Plain',
        title: '   ',
        imageAlt: '   ',
        annotations: [],
      },
    ], 1024)
    expect(normalized[0]).toMatchObject({
      title: 'Title',
      imageUrl: SAMPLE_PNG_DATA_URL,
      imageAlt: 'Diagram',
      annotations: [
        { term: 'term1', reading: 't1', tag: 'noun', note: 'first note' },
        { term: 'term2', note: 'second note' },
      ],
    })
    expect(normalized[1]).toEqual({ blockId: 'b2', kind: 'prose', content: 'Plain' })
  })

  it('validates outline chapters and rejects duplicate ids or invalid estimatedBeats', () => {
    expect(() => validateOutlineChapters([
      { chapterId: 'c1', title: 'Intro', included: true },
      { chapterId: 'c1', title: 'Dup', included: true },
    ])).toThrow(/duplicate outline chapter_id/)

    expect(() => validateOutlineChapters([
      { chapterId: 'c1', title: 'Bad', estimatedBeats: 0, included: true },
    ])).toThrow(/estimated_beats/)

    expect(() => validateOutlineChapters([
      { chapterId: 'c1', title: 'Bad float', estimatedBeats: 1.5, included: true },
    ])).toThrow(/estimated_beats/)

    expect(validateOutlineChapters([
      { chapterId: 'c1', title: 'With meta', summary: 'Overview', estimatedBeats: 2, included: true },
      { chapterId: 'c2', title: 'Blank summary', summary: '   ', included: false },
    ])).toEqual([
      { chapterId: 'c1', title: 'With meta', summary: 'Overview', estimatedBeats: 2, included: true },
      { chapterId: 'c2', title: 'Blank summary', included: false },
    ])
  })

  it('rejects invalid button, preset, xy_pad, text, and color controls', () => {
    expect(() => validateSimControls([
      { kind: 'button', name: 'b', label: 'B', default_value: -1 },
    ])).toThrow(/non-negative integer/)

    expect(() => validateSimControls([
      { kind: 'preset', name: 'p', label: 'P', presets: [], default_value: 'a' },
    ])).toThrow(/at least one preset/)

    expect(() => validateSimControls([
      {
        kind: 'preset',
        name: 'p',
        label: 'P',
        presets: [
          { id: 'x', label: 'X', values: {} },
          { id: 'x', label: 'X2', values: {} },
        ],
        default_value: 'x',
      },
    ])).toThrow(/duplicates preset id/)

    expect(() => validateSimControls([
      {
        kind: 'preset',
        name: 'p',
        label: 'P',
        presets: [{ id: 'x', label: 'X', values: {} }],
        default_value: 'missing',
      },
    ])).toThrow(/match a declared preset id/)

    expect(() => validateSimControls([
      { kind: 'xy_pad', name: 'xy', label: 'XY', min_x: 0, max_x: Number.POSITIVE_INFINITY, min_y: 0, max_y: 1, default_value: '0,0' },
    ])).toThrow(/finite numbers/)

    expect(() => validateSimControls([
      { kind: 'xy_pad', name: 'xy', label: 'XY', min_x: 2, max_x: 2, min_y: 0, max_y: 1, default_value: '2,0' },
    ])).toThrow(/min_x < max_x/)

    expect(() => validateSimControls([
      { kind: 'xy_pad', name: 'xy', label: 'XY', min_x: 0, max_x: 1, min_y: 0, max_y: 1, default_value: '2,0' },
    ])).toThrow(/within bounds/)

    expect(() => validateSimControls([
      { kind: 'text', name: 't', label: 'T', max_length: 0, default_value: '' },
    ])).toThrow(/max_length must be an integer/)

    expect(() => validateSimControls([
      { kind: 'text', name: 't', label: 'T', max_length: 2, default_value: 'abc' },
    ])).toThrow(/exceeds max_length/)

    expect(() => validateSimControls([
      { kind: 'color', name: 'c', label: 'C', default_value: 'red' },
    ])).toThrow(/#rrggbb/)
  })
})

describe('prompts coverage', () => {
  it('rejects skill markdown missing name or description', () => {
    expect(() => parseCourseSkillMarkdown('---\ndescription: Only desc\n---\nBody')).toThrow(CourseError)
    expect(() => parseCourseSkillMarkdown('---\nname: only-name\n---\nBody')).toThrow(CourseError)
  })

  it('renders PLANNING pedagogy mode/chapters and TEACHING steering cue without note', () => {
    const planningPrompt = renderCoursePhasePrompt({
      ...createInitialCourseState(),
      phase: 'PLANNING',
      planningTopic: 'Music Theory',
      pedagogyMode: 'socratic',
      planningChapters: [
        { chapterId: 'c1', title: 'Intervals', included: true },
        { chapterId: 'c2', title: 'Counterpoint', included: false },
      ],
    })
    expect(planningPrompt).toContain('Pedagogy mode: socratic')
    expect(planningPrompt).toContain('Included chapters (1/2): Intervals')

    const teachingPrompt = renderCoursePhasePrompt(makeTeachingState({
      pedagogyMode: 'workshop',
      steeringHistory: [{ signal: 'faster', atBeatIndex: 0 }],
    }))
    expect(teachingPrompt).toContain('[Pedagogy Mode: workshop]')
    expect(teachingPrompt).toContain('FASTER pace')
    expect(teachingPrompt).not.toContain('Learner note:')

    const teachingWithNoteAndMemory = renderCoursePhasePrompt(
      makeTeachingState({
        steeringHistory: [{ signal: 'analogy', atBeatIndex: 1, note: 'Use music examples' }],
      }),
      undefined,
      '[Learner Memory] Prefers visual metaphors.',
    )
    expect(teachingWithNoteAndMemory).toContain('Learner note: Use music examples')
    expect(teachingWithNoteAndMemory).toContain('[Learner Memory] Prefers visual metaphors.')
  })

  it('returns empty text from registerCoursePrompts when no agent is provided', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(SkillRegistry)
    const service = new CourseService(ctx, DEFAULT_COURSE_CONFIG)
    const dispose = registerCoursePrompts(ctx, service)
    onTestFinished(dispose)

    const assembled = await ctx.systemPrompt.assemble({})
    expect(assembled.sections.map(s => s.text).join('')).not.toContain('[Course Phase:')
  })

  it('covers registerCourseSkills with optional whenToUse, rollback on error, and registerCourseSkill default path', async () => {
    const dir = makeTempSkillDir({
      'a-with-when.md': '---\nname: custom-with-when\ndescription: Has whenToUse\nwhenToUse: When practicing\n---\nBody A',
      'b-no-when.md': '---\nname: custom-no-when\ndescription: No whenToUse\n---\nBody B',
    })

    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SkillRegistry)

    const disposeDefault = registerCourseSkill(ctx)
    disposeDefault()

    const singlePath = join(dir, 'a-with-when.md')
    const disposeSingleWith = registerCourseSkill(ctx, singlePath)
    expect((await ctx.skills.get('custom-with-when'))?.whenToUse).toBe('When practicing')
    disposeSingleWith()

    const singleNoWhenPath = join(dir, 'b-no-when.md')
    const disposeSingleWithout = registerCourseSkill(ctx, singleNoWhenPath)
    expect((await ctx.skills.get('custom-no-when'))?.whenToUse).toBeUndefined()
    disposeSingleWithout()

    // Invalid skill name partway through triggers reverse rollback of earlier registrations
    const invalidDir = makeTempSkillDir({
      'bad.md': '---\nname: Invalid_Name\ndescription: Triggers SkillRegistry validation error\n---\nBody bad',
    })
    expect(() => registerCourseSkills(ctx, { customSkillsDir: invalidDir })).toThrow()
    expect(await ctx.skills.get('interactive-course')).toBeUndefined()
  })
})

describe('projection coverage', () => {
  it('compacts unchanged lab files and handles legacy state lacking beatFrames', () => {
    const teaching = makeTeachingState()
    const withLab = transitionCourseState(teaching, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'lab-1',
        kind: 'lab',
        title: 'Lab 1',
        filePath: 'main.py',
        language: 'python',
        content: 'print(1)',
      },
    }).state
    const compactedLab = compactCourseStateForRecord(withLab, { ...withLab })
    const labMod = compactedLab.stage?.modules['lab-1']
    expect(labMod?.kind).toBe('lab')
    if (labMod?.kind === 'lab') {
      expect(labMod.files['main.py']?.content).toBeNull()
    }

    const legacyNext: CourseState = { ...withLab }
    Reflect.deleteProperty(legacyNext, 'beatFrames')
    const compactedLegacy = compactCourseStateForRecord(withLab, legacyNext)
    expect('beatFrames' in compactedLegacy).toBe(false)
  })

  it('rejects unhydratable compact v2 records and hydrates valid lab/canvas/studio/beatFrames deltas', async () => {
    const makePluginEvent = await createPluginEventRecorder('proj-cov-1')
    const projection = createCourseProjection()
    const baseHeader = {
      version: 4 as const,
      id: SessionId('proj-cov-1'),
      createdAt: 1_700_000_000_000,
      isSeeded: false,
    }
    const emptyUnit = projection.init(baseHeader, SessionLogOffset(0))

    const teaching = makeTeachingState()
    const withAll = transitionCourseState(
      transitionCourseState(
        transitionCourseState(
          transitionCourseState(teaching, {
            type: 'STAGE_MUTATION',
            tool: 'code_apply_patch',
            payload: {
              beatId: 'b0',
              filePath: 'a.py',
              language: 'python',
              mode: 'replace',
              fullContent: 'x = 1',
            },
          }).state,
          {
            type: 'STAGE_MUTATION',
            tool: 'stage_mount_sim',
            payload: {
              beatId: 'b0',
              simId: 'sim-0',
              title: 'Sim 0',
              renderer: 'canvas',
              htmlBundle: VALID_SIM_HTML,
              controls: [],
            },
          },
        ).state,
        {
          type: 'STAGE_MUTATION',
          tool: 'stage_present',
          payload: {
            beatId: 'b1',
            moduleId: 'canvas-no-md',
            kind: 'canvas',
            title: 'Canvas No MD',
            blocks: [{ blockId: 'blk-1', kind: 'prose', content: 'Hello' }],
          },
        },
      ).state,
      {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: {
          beatId: 'b2',
          moduleId: 'lab-1',
          kind: 'lab',
          title: 'Lab 1',
          filePath: 'main.py',
          language: 'python',
          content: 'print(1)',
        },
      },
    ).state

    const withStudio = transitionCourseState(withAll, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b3',
        moduleId: 'studio-1',
        kind: 'studio',
        title: 'Studio 1',
        renderer: 'canvas',
        htmlBundle: VALID_SIM_HTML,
        controls: [],
      },
    }).state

    const fullCompact = compactCourseStateForRecord(null, withStudio)
    const seededUnit = projection.apply(emptyUnit, makePluginEvent({
      version: 2,
      eventType: 'STAGE_MUTATION',
      state: fullCompact,
      callId: 'call-seed',
    } satisfies CourseRecordPayload))
    expect(seededUnit.state?.stage?.modules['studio-1']?.kind).toBe('studio')
    expect(seededUnit.state?.stage?.modules['canvas-no-md']?.kind).toBe('canvas')
    expect(seededUnit.handledCallIds).toEqual(['call-seed'])

    // Hydrate unchanged lab content: null
    const unchangedCompact = compactCourseStateForRecord(withStudio, { ...withStudio })
    const hydratedSame = projection.apply(seededUnit, makePluginEvent({
      version: 2,
      eventType: 'STAGE_MUTATION',
      state: unchangedCompact,
      callId: 'call-same',
    } satisfies CourseRecordPayload))
    expect(hydratedSame.state?.stage?.modules['lab-1']?.kind).toBe('lab')

    // Helper to assert that an invalid v2 payload leaves the unit unchanged
    const expectRejected = (unit: typeof seededUnit, statePayload: CourseRecordPayload['state']) => {
      const result = projection.apply(unit, makePluginEvent({
        version: 2,
        eventType: 'STAGE_MUTATION',
        state: statePayload,
      }))
      expect(result).toBe(unit)
    }

    // math.steps === null with previous === null
    expectRejected(emptyUnit, { ...fullCompact, math: { steps: null, highlightedStepId: null } })
    // beats === null with previous === null
    expectRejected(emptyUnit, { ...fullCompact, beats: null })
    // beatFrames === null with previous === null
    expectRejected(emptyUnit, { ...fullCompact, beatFrames: null })
    // beatFrames omitted (undefined) with previous === null
    const noFramesCompact = { ...fullCompact }
    Reflect.deleteProperty(noFramesCompact, 'beatFrames')
    const fromNoFramesEmpty = projection.apply(emptyUnit, makePluginEvent({
      version: 2,
      eventType: 'STAGE_MUTATION',
      state: noFramesCompact,
    }))
    expect(fromNoFramesEmpty.state?.beatFrames).toEqual([])
    // beatFrames omitted (undefined) with previous !== null
    const fromNoFramesSeeded = projection.apply(seededUnit, makePluginEvent({
      version: 2,
      eventType: 'STAGE_MUTATION',
      state: noFramesCompact,
    }))
    expect(fromNoFramesSeeded.state?.beatFrames).toEqual(seededUnit.state?.beatFrames)

    // code.files[path].content === null with missing prev file
    expectRejected(emptyUnit, fullCompact.code.files['a.py'] === undefined ? fullCompact : {
      ...fullCompact,
      code: { activeFilePath: 'a.py', files: { 'a.py': { ...fullCompact.code.files['a.py'], content: null } } },
    })

    // sim.htmlBundle === null with previous === null
    expectRejected(emptyUnit, fullCompact.sim === null ? fullCompact : {
      ...fullCompact,
      sim: { ...fullCompact.sim, htmlBundle: null },
    })

    // stage canvas markdown === null when prior canvas had no markdown
    const canvasNoMd = fullCompact.stage?.modules['canvas-no-md']
    if (fullCompact.stage !== undefined && canvasNoMd?.kind === 'canvas') {
      expectRejected(seededUnit, {
        ...fullCompact,
        stage: {
          ...fullCompact.stage,
          modules: {
            ...fullCompact.stage.modules,
            'canvas-no-md': { ...canvasNoMd, markdown: null },
          },
        },
      })
    }

    // stage lab file content === null when prevMod is missing / wrong kind / revision mismatch
    const labMod = fullCompact.stage?.modules['lab-1']
    const labFile = labMod?.kind === 'lab' ? labMod.files['main.py'] : undefined
    if (fullCompact.stage !== undefined && labMod?.kind === 'lab' && labFile !== undefined) {
      expectRejected(emptyUnit, {
        ...fullCompact,
        stage: {
          ...fullCompact.stage,
          modules: {
            'lab-1': { ...labMod, files: { 'main.py': { ...labFile, content: null } } },
          },
        },
      })
      expectRejected(seededUnit, {
        ...fullCompact,
        stage: {
          ...fullCompact.stage,
          modules: {
            'lab-1': { ...labMod, files: { 'main.py': { ...labFile, revision: labFile.revision + 1, content: null } } },
          },
        },
      })
    }

    // stage studio sim htmlBundle === null when prevMod is missing / wrong kind
    const studioMod = fullCompact.stage?.modules['studio-1']
    if (fullCompact.stage !== undefined && studioMod?.kind === 'studio') {
      expectRejected(emptyUnit, {
        ...fullCompact,
        stage: {
          ...fullCompact.stage,
          modules: {
            'studio-1': { ...studioMod, sim: { ...studioMod.sim, htmlBundle: null } },
          },
        },
      })
    }

    // Exceed MAX_TRACKED_CALL_IDS (256) to verify bounded ring truncation
    let current = seededUnit
    for (let i = 0; i < 260; i += 1) {
      current = projection.apply(current, makePluginEvent({
        version: 2,
        eventType: 'STAGE_MUTATION',
        state: unchangedCompact,
        callId: `ring-${i}`,
      } satisfies CourseRecordPayload))
    }
    expect(current.handledCallIds).toHaveLength(256)
    expect(current.handledCallIds.at(-1)).toBe('ring-259')
    expect(current.handledCallIds[0]).toBe('ring-4')
  })
})

describe('state-machine coverage', () => {
  it('covers code_apply_patch and stage_mount_sim optional fields', () => {
    const start = makeTeachingState()
    const patched = transitionCourseState(start, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: {
        beatId: 'b1',
        filePath: 'main.py',
        language: 'python',
        mode: 'replace',
        fullContent: 'print("hi")',
        labMode: 'editable',
        previousContent: '# old',
        starterContent: '# start',
        runnable: true,
        localPath: '/tmp/main.py',
      },
    }).state
    expect(patched.code.files['main.py']).toMatchObject({
      mode: 'editable',
      previousContent: '# old',
      starterContent: '# start',
      runnable: true,
      localPath: '/tmp/main.py',
    })

    const mounted = transitionCourseState(patched, {
      type: 'STAGE_MUTATION',
      tool: 'stage_mount_sim',
      payload: {
        beatId: 'b2',
        simId: 'sim-1',
        title: 'Wave',
        renderer: 'html',
        htmlBundle: VALID_SIM_HTML,
        controls: [],
        scrollable: true,
        referenceImages: [{ id: 'r1', label: 'Ref', dataUrl: SAMPLE_PNG_DATA_URL }],
      },
    }).state
    expect(mounted.sim?.scrollable).toBe(true)
    expect(mounted.sim?.referenceImages).toHaveLength(1)

    const math1 = transitionCourseState(mounted, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b3', stepId: 'step-1', latex: 'a^2 + b^2 = c^2' },
    }).state
    const math2 = transitionCourseState(math1, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b4', stepId: 'step-2', latex: 'c = \\sqrt{a^2 + b^2}', derivedFrom: ['step-1'] },
    }).state
    expect(math2.math.steps[1]?.derivedFrom).toEqual(['step-1'])
  })

  it('covers stage_present validation errors, module replacements, and layout branches', () => {
    const base = makeTeachingState()
    const tinyConfig: CourseConfig = { ...DEFAULT_COURSE_CONFIG, maxCodeBytes: 10 }

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'c1', kind: 'canvas', title: 'C', markdown: 'x'.repeat(20) },
    }, tinyConfig)).toThrow(/canvas markdown exceeds/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'c1', kind: 'canvas', title: 'C', markdown: '   ', blocks: [] },
    })).toThrow(/requires non-empty markdown or at least one block/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'c1',
        kind: 'canvas',
        title: 'C',
        blocks: [{ blockId: 'blk-1', kind: 'prose', content: 'Hi' }],
        highlightedBlockId: 'missing',
      },
    })).toThrow(/highlighted_block_id/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'l1', kind: 'lab', title: 'L', language: 'python', content: 'x' },
    })).toThrow(/file_path/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'l1', kind: 'lab', title: 'L', filePath: 'a.py', content: 'x' },
    })).toThrow(/language/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'l1', kind: 'lab', title: 'L', filePath: 'a.py', language: 'python' },
    })).toThrow(/content is required/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'l1', kind: 'lab', title: 'L', filePath: 'a.py', language: 'python', content: 'x'.repeat(20) },
    }, tinyConfig)).toThrow(/exceeds maximum size/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 's1', kind: 'studio', title: 'S', htmlBundle: VALID_SIM_HTML },
    })).toThrow(/renderer is required/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 's1', kind: 'studio', title: 'S', renderer: 'canvas' },
    })).toThrow(/html_bundle is required/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'src1', kind: 'source', title: 'Src' },
    })).toThrow(/source_kind is required/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'src1', kind: 'source', title: 'Src', sourceKind: 'document' },
    })).toThrow(/uri/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'src1', kind: 'source', title: 'Src', sourceKind: 'document', uri: 'doc.pdf', page: 0 },
    })).toThrow(/page must be an integer >= 1/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'src1', kind: 'source', title: 'Src', sourceKind: 'document', uri: 'doc.pdf', page: 5, totalPages: 3 },
    })).toThrow(/cannot exceed total_pages/)

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'w1', kind: 'widget', title: 'W' },
    })).toThrow(/widget_type/)

    // Valid canvas (markdown), lab (re-presented with optional fields), studio (html & canvas + re-present), source, widget, layouts
    const s1 = transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'c1',
        kind: 'canvas',
        title: 'Canvas',
        markdown: '# Notes',
        layout: 'split-horizontal',
      },
    }).state
    expect(s1.stage?.activeModuleIds).toEqual(['c1'])

    const s2 = transitionCourseState(s1, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b2',
        moduleId: 'l1',
        kind: 'lab',
        title: 'Lab',
        filePath: 'app.py',
        language: 'python',
        content: 'print(1)',
        labMode: 'observe',
        runnable: false,
        previousContent: 'print(0)',
        localPath: '/tmp/app.py',
        layout: 'split-horizontal',
      },
    }).state
    expect(s2.stage?.activeModuleIds).toEqual(['c1', 'l1'])

    // Re-present existing lab omitting labMode/runnable/localPath to inherit prior values
    const s3 = transitionCourseState(s2, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b3',
        moduleId: 'l1',
        kind: 'lab',
        title: 'Lab v2',
        filePath: 'app.py',
        language: 'python',
        content: 'print(2)',
        keepExisting: true,
      },
    }).state
    const labMod = s3.stage?.modules['l1']
    expect(labMod?.kind).toBe('lab')
    if (labMod?.kind === 'lab') {
      expect(labMod.mode).toBe('observe')
      expect(labMod.runnable).toBe(false)
      expect(labMod.files['app.py']?.localPath).toBe('/tmp/app.py')
    }

    // Studio with renderer: 'html' (auto aspectRatio), referenceImages, scrollable, then re-present as canvas
    const s4 = transitionCourseState(s3, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b4',
        moduleId: 'st1',
        kind: 'studio',
        title: 'Studio HTML',
        renderer: 'html',
        htmlBundle: VALID_SIM_HTML,
        scrollable: true,
        referenceImages: [{ id: 'ref-1', label: 'Ref', dataUrl: SAMPLE_PNG_DATA_URL }],
        layout: 'gallery',
      },
    }).state
    expect(s4.stage?.activeModuleIds).toEqual(['c1', 'l1', 'st1'])
    const st1 = s4.stage?.modules['st1']
    if (st1?.kind === 'studio') {
      expect(st1.sim.aspectRatio).toBe('auto')
      expect(st1.sim.referenceImages).toHaveLength(1)
    }

    const s5 = transitionCourseState(s4, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b5',
        moduleId: 'st1',
        kind: 'studio',
        title: 'Studio v2',
        renderer: 'canvas',
        htmlBundle: VALID_SIM_HTML,
      },
    }).state
    const st1v2 = s5.stage?.modules['st1']
    if (st1v2?.kind === 'studio') {
      expect(st1v2.sim.mountRevision).toBe(2)
      expect(st1v2.sim.aspectRatio).toBe('16:9')
    }

    // Source with previewImageUrl, page, totalPages, excerpt, caption and minimal source without totalPages
    const s6 = transitionCourseState(s5, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b6',
        moduleId: 'src1',
        kind: 'source',
        title: 'Paper',
        sourceKind: 'document',
        uri: 'paper.pdf',
        previewImageUrl: SAMPLE_PNG_DATA_URL,
        page: 2,
        totalPages: 10,
        excerpt: 'Abstract',
        caption: 'Figure 1',
      },
    }).state
    expect(s6.stage?.modules['src1']?.kind).toBe('source')

    const s6Min = transitionCourseState(s6, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b6b',
        moduleId: 'src2',
        kind: 'source',
        title: 'Web Ref',
        sourceKind: 'web',
        uri: 'https://example.com',
      },
    }).state
    expect(s6Min.stage?.modules['src2']?.kind).toBe('source')

    // Widget without spec (defaults to {})
    const s7 = transitionCourseState(s6Min, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b7',
        moduleId: 'w1',
        kind: 'widget',
        title: 'Board',
        widgetType: 'whiteboard',
      },
    }).state
    expect(s7.stage?.modules['w1']?.kind).toBe('widget')
  })

  it('covers stage_patch across canvas, lab, studio, source, and widget modules', () => {
    const base = makeTeachingState()
    const tinyConfig: CourseConfig = { ...DEFAULT_COURSE_CONFIG, maxCodeBytes: 10 }

    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b1', moduleId: 'nope' },
    })).toThrow(/does not exist/)

    // Canvas
    const withCanvas = transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'c1',
        kind: 'canvas',
        title: 'Canvas',
        markdown: 'Init',
        blocks: [{ blockId: 'b-1', kind: 'prose', content: 'One' }],
      },
    }).state

    expect(() => transitionCourseState(withCanvas, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b2', moduleId: 'c1', updateBlock: { blockId: 'missing', kind: 'prose', content: 'X' } },
    })).toThrow(/not found/)

    expect(() => transitionCourseState(withCanvas, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b2', moduleId: 'c1', markdown: 'x'.repeat(20) },
    }, tinyConfig)).toThrow(/canvas markdown exceeds/)

    expect(() => transitionCourseState(withCanvas, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b2', moduleId: 'c1', highlightedBlockId: 'missing' },
    })).toThrow(/highlighted_block_id/)

    const updatedCanvas = transitionCourseState(withCanvas, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: {
        beatId: 'b2',
        moduleId: 'c1',
        markdown: 'Updated MD',
        updateBlock: { blockId: 'b-1', kind: 'prose', content: 'One edited' },
      },
    }).state
    expect(updatedCanvas.stage?.modules['c1']?.kind).toBe('canvas')

    const replacedCanvas = transitionCourseState(updatedCanvas, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: {
        beatId: 'b3',
        moduleId: 'c1',
        markdown: '   ',
        replaceBlocks: [{ blockId: 'b-2', kind: 'prose', content: 'Replaced' }],
        highlightedBlockId: 'b-2',
      },
    }).state
    const c1 = replacedCanvas.stage?.modules['c1']
    if (c1?.kind === 'canvas') {
      expect(c1.blocks[0]?.blockId).toBe('b-2')
      expect(c1.markdown).toBe('Updated MD')
    }

    // Lab
    const withLab = transitionCourseState(replacedCanvas, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b4',
        moduleId: 'l1',
        kind: 'lab',
        title: 'Lab',
        filePath: 'a.py',
        language: 'python',
        content: 'line1\nline2',
      },
    }).state

    const existingLab = withLab.stage?.modules['l1']
    if (withLab.stage !== undefined && existingLab?.kind === 'lab') {
      const noActiveLabState: CourseState = {
        ...withLab,
        stage: {
          ...withLab.stage,
          modules: {
            ...withLab.stage.modules,
            l1: { ...existingLab, activeFilePath: null },
          },
        },
      }
      expect(() => transitionCourseState(noActiveLabState, {
        type: 'STAGE_MUTATION',
        tool: 'stage_patch',
        payload: { beatId: 'b5', moduleId: 'l1' },
      })).toThrow(/no target file_path/)
    }

    expect(() => transitionCourseState(withLab, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b5', moduleId: 'l1', filePath: 'new.py' },
    })).toThrow(/language is required/)

    expect(() => transitionCourseState(withLab, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b5', moduleId: 'l1', filePath: 'new.py', language: 'python', baseRevision: 1 },
    })).toThrow(/revision conflict/)

    expect(() => transitionCourseState(withLab, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b5', moduleId: 'l1', patchMode: 'replace' },
    })).toThrow(/full_content is required/)

    expect(() => transitionCourseState(withLab, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b5', moduleId: 'l1', patchMode: 'hunks' },
    })).toThrow(/hunks is required/)

    expect(() => transitionCourseState(withLab, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b5', moduleId: 'l1', fullContent: 'x'.repeat(20) },
    }, tinyConfig)).toThrow(/exceeds maximum size/)

    const labHunkPatched = transitionCourseState(withLab, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: {
        beatId: 'b5',
        moduleId: 'l1',
        patchMode: 'hunks',
        hunks: [{ start_line: 2, delete_count: 1, insert_lines: ['line2b'], annotation: 'changed' }],
        highlightLines: [2],
        labMode: 'diff',
        runnable: false,
        localPath: '/tmp/a.py',
      },
    })
    expect(labHunkPatched.changedLines).toEqual([2])

    const labNewFile = transitionCourseState(labHunkPatched.state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: {
        beatId: 'b6',
        moduleId: 'l1',
        filePath: 'b.py',
        language: 'python',
        patchMode: 'hunks',
        hunks: [{ start_line: 1, delete_count: 0, insert_lines: ['pass'] }],
        previousContent: '# empty',
        starterContent: '# start',
      },
    }).state
    const labMetaOnly = transitionCourseState(labNewFile, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: {
        beatId: 'b6b',
        moduleId: 'l1',
        filePath: 'c.py',
        language: 'python',
      },
    }).state
    const l1 = labMetaOnly.stage?.modules['l1']
    if (l1?.kind === 'lab') {
      expect(l1.files['b.py']?.content).toBe('pass')
      expect(l1.files['b.py']?.previousContent).toBe('# empty')
      expect(l1.files['b.py']?.starterContent).toBe('# start')
      expect(l1.files['c.py']?.content).toBe('')
      expect(l1.files['c.py']?.starterContent).toBe('')
      expect(l1.files['c.py']?.previousContent).toBeUndefined()
    }

    // Studio
    const withStudio = transitionCourseState(labNewFile, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b7',
        moduleId: 'st1',
        kind: 'studio',
        title: 'Studio',
        renderer: 'canvas',
        htmlBundle: VALID_SIM_HTML,
        controls: [{ kind: 'slider', name: 'k', label: 'K', min: 0, max: 5, step: 1, default_value: 1 }],
      },
    }).state

    expect(() => transitionCourseState(withStudio, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b8', moduleId: 'st1', params: { k: 99 } },
    })).toThrow(/invalid studio parameter patch/)

    const studioRefPatched = transitionCourseState(withStudio, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: {
        beatId: 'b8',
        moduleId: 'st1',
        referenceImages: [{ id: 'img-1', label: 'Ref', dataUrl: SAMPLE_PNG_DATA_URL }],
      },
    }).state
    const st1 = studioRefPatched.stage?.modules['st1']
    if (st1?.kind === 'studio') {
      expect(st1.sim.referenceImages).toHaveLength(1)
    }

    // Source
    const withSource = transitionCourseState(studioRefPatched, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b9',
        moduleId: 'src1',
        kind: 'source',
        title: 'Doc',
        sourceKind: 'document',
        uri: 'doc.pdf',
        totalPages: 4,
      },
    }).state

    expect(() => transitionCourseState(withSource, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b10', moduleId: 'src1', page: 5 },
    })).toThrow(/cannot exceed total_pages/)

    const srcMinimal = transitionCourseState(withSource, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b9b',
        moduleId: 'src-min',
        kind: 'source',
        title: 'Web',
        sourceKind: 'web',
        uri: 'https://example.com/a',
      },
    }).state
    const srcMinimalPatched = transitionCourseState(srcMinimal, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: {
        beatId: 'b9c',
        moduleId: 'src-min',
        title: 'Web Updated',
      },
    }).state
    expect(srcMinimalPatched.stage?.modules['src-min']).toMatchObject({
      kind: 'source',
      title: 'Web Updated',
    })

    const srcPatched = transitionCourseState(srcMinimalPatched, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: {
        beatId: 'b10',
        moduleId: 'src1',
        page: 2,
        totalPages: 6,
        previewImageUrl: SAMPLE_PNG_DATA_URL,
        excerpt: 'Key quote',
        caption: 'Page 2',
      },
    }).state
    expect(srcPatched.stage?.modules['src1']).toMatchObject({
      page: 2,
      totalPages: 6,
      previewImageUrl: SAMPLE_PNG_DATA_URL,
      excerpt: 'Key quote',
      caption: 'Page 2',
    })

    // Widget patch with specPatch omitted
    const withWidget = transitionCourseState(srcPatched, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b11',
        moduleId: 'w1',
        kind: 'widget',
        title: 'Widget',
        widgetType: 'whiteboard',
      },
    }).state
    const widgetPatched = transitionCourseState(withWidget, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: { beatId: 'b12', moduleId: 'w1', title: 'Renamed' },
    }).state
    expect(widgetPatched.stage?.modules['w1']?.title).toBe('Renamed')
  })

  it('covers stage_layout, planning/instant/outline transitions, SPEAK_BEAT, CHECKPOINT, RAISE_HAND, and STEER_COURSE', () => {
    const base = makeTeachingState()

    // stage_layout errors
    expect(() => transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload: { layout: 'focus' },
    })).toThrow(/at least one mounted stage module/)

    const twoMods = transitionCourseState(
      transitionCourseState(base, {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: {
          beatId: 'b1',
          moduleId: 'c1',
          kind: 'canvas',
          title: 'Canvas',
          blocks: [{ blockId: 'blk-1', kind: 'prose', content: 'Hi' }],
        },
      }).state,
      {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: {
          beatId: 'b2',
          moduleId: 'w1',
          kind: 'widget',
          title: 'Widget',
          widgetType: 'whiteboard',
        },
      },
    ).state

    expect(() => transitionCourseState(twoMods, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload: { layout: 'focus', activeModuleIds: [] },
    })).toThrow(/at least one mounted module_id/)

    // Deduplicate activeModuleIds
    const dedup = transitionCourseState(twoMods, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload: { layout: 'gallery', activeModuleIds: ['c1', 'c1'] },
    }).state
    expect(dedup.stage?.activeModuleIds).toEqual(['c1'])

    // Default gallery, split-horizontal from <2 active and >=2 active, and focus from empty activeModuleIds
    const gallery = transitionCourseState(dedup, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload: { layout: 'gallery' },
    }).state
    expect(gallery.stage?.activeModuleIds).toEqual(['c1', 'w1'])

    const splitFromOne = transitionCourseState(dedup, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload: { layout: 'split-horizontal' },
    }).state
    expect(splitFromOne.stage?.activeModuleIds).toEqual(['c1', 'w1'])

    const splitFromTwo = transitionCourseState(splitFromOne, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload: { layout: 'split-vertical' },
    }).state
    expect(splitFromTwo.stage?.activeModuleIds).toEqual(['c1', 'w1'])

    const focusFromSplit = transitionCourseState(splitFromTwo, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload: { layout: 'focus' },
    }).state
    expect(focusFromSplit.stage?.activeModuleIds).toEqual(['c1'])

    const focusState = transitionCourseState(
      {
        ...splitFromTwo,
        stage: splitFromTwo.stage === undefined ? undefined : { ...splitFromTwo.stage, activeModuleIds: [] },
      },
      {
        type: 'STAGE_MUTATION',
        tool: 'stage_layout',
        payload: { layout: 'focus' },
      },
    ).state
    expect(focusState.stage?.activeModuleIds).toEqual(['c1'])

    // SPEAK_BEAT targeting unknown module, non-canvas module, and inactive module in focus vs split layouts
    const beatUnknown = transitionCourseState(focusState, {
      type: 'SPEAK_BEAT',
      beatId: 's-1',
      spokenScript: 'Let us look at the board.',
      syncTarget: { pane: 'math', moduleId: 'unknown' },
    }).state
    expect(beatUnknown.beats).toHaveLength(1)

    const beatSwitchFocus = transitionCourseState(beatUnknown, {
      type: 'SPEAK_BEAT',
      beatId: 's-2',
      spokenScript: 'Now open the whiteboard.',
      syncTarget: { pane: 'math', moduleId: 'w1' },
    }).state
    expect(beatSwitchFocus.stage?.activeModuleIds).toEqual(['w1'])

    const splitWithOnlyW1 = transitionCourseState(beatSwitchFocus, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload: { layout: 'split-horizontal', activeModuleIds: ['w1'] },
    }).state
    const beatAddCanvas = transitionCourseState(splitWithOnlyW1, {
      type: 'SPEAK_BEAT',
      beatId: 's-3',
      spokenScript: 'Compare with the canvas block.',
      syncTarget: { pane: 'math', mathStepId: 'step-1', moduleId: 'c1', blockId: 'blk-1' },
      prefetchHint: 'next-canvas',
      speaker: 'cohost',
    }).state
    expect(beatAddCanvas.stage?.activeModuleIds).toEqual(['w1', 'c1'])
    expect(beatAddCanvas.beats.at(-1)?.prefetchHint).toBe('next-canvas')
    expect(beatAddCanvas.beatFrames.at(-1)?.speaker).toBe('cohost')

    // SPEAK_BEAT when stage has only a non-canvas module (highlightedBlocks omitted)
    const widgetOnly = transitionCourseState(base, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'w1', kind: 'widget', title: 'W', widgetType: 'whiteboard' },
    }).state
    const widgetOnlyBeat = transitionCourseState(widgetOnly, {
      type: 'SPEAK_BEAT',
      beatId: 'b2',
      spokenScript: 'Here is our whiteboard.',
    }).state
    expect(widgetOnlyBeat.beatFrames[0]?.highlightedBlocks).toBeUndefined()

    // START_PLANNING with pedagogyMode, PROPOSE_OUTLINE_CHAPTERS edge cases, COMMIT_OUTLINE with chapters/pedagogyMode/no startMode
    const planning = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Calculus',
      pedagogyMode: 'lecture',
    }).state
    expect(planning.pedagogyMode).toBe('lecture')

    expect(() => transitionCourseState(planning, {
      type: 'PROPOSE_OUTLINE_CHAPTERS',
      chapters: [],
    })).toThrow(/at least one chapter/)

    const noEstChapters = transitionCourseState(planning, {
      type: 'PROPOSE_OUTLINE_CHAPTERS',
      chapters: [{ chapterId: 'ch-1', title: 'Limits', included: true }],
    }).state
    expect(noEstChapters.planningBeatsCount).toBeNull()

    const allExcludedChapters = transitionCourseState(
      { ...planning, planningBeatsCount: 5 },
      {
        type: 'PROPOSE_OUTLINE_CHAPTERS',
        chapters: [{ chapterId: 'ch-1', title: 'Limits', included: false, estimatedBeats: 2 }],
      },
    ).state
    expect(allExcludedChapters.planningBeatsCount).toBe(5)

    const planningNoStartMode: CourseState = { ...noEstChapters, startMode: undefined }
    const committed = transitionCourseState(planningNoStartMode, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c-calc',
      title: 'Limits',
      beatsCount: 3,
      chapters: [{ chapterId: 'ch-1', title: 'Limits', included: true }],
      pedagogyMode: 'socratic',
    }).state
    expect(committed.startMode).toBe('planned')
    expect(committed.pedagogyMode).toBe('socratic')
    expect(committed.outline?.chapters).toHaveLength(1)

    // START_INSTANT_TEACHING invalid beatsCount, non-ASCII topic, and targetLevel
    expect(() => transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Math',
      plannedBeatsCount: 0,
    })).toThrow(/planned_beats_count/)

    const instant = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: '微积分',
      targetLevel: 'beginner',
      pedagogyMode: 'feynman',
    }).state
    expect(instant.outline?.courseId).toBe('instant--')
    expect(instant.outline?.targetLevel).toBe('beginner')
    expect(instant.pedagogyMode).toBe('feynman')

    // ENTER_CHECKPOINT with >3 hints (throws), empty hints, and valid hints
    expect(() => transitionCourseState(committed, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-bad',
      beatId: 'b1',
      kind: 'short_answer',
      question: 'Too many hints.',
      hints: ['1', '2', '3', '4'],
    })).toThrow(/at most 3 progressive levels/)

    const cpEmptyHints = transitionCourseState(committed, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-1',
      beatId: 'b1',
      kind: 'short_answer',
      question: 'Explain limits.',
      hints: [],
    }).state
    expect(cpEmptyHints.activeCheckpoint?.hints).toBeUndefined()

    const cpChoice = transitionCourseState(committed, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-2',
      beatId: 'b2',
      kind: 'single_choice',
      question: 'Pick one.',
      options: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
      hints: ['Think carefully.'],
    }).state
    expect(cpChoice.activeCheckpoint?.hints).toEqual(['Think carefully.'])

    expect(() => transitionCourseState(cpChoice, {
      type: 'SUBMIT_CHECKPOINT',
      checkpointId: 'cp-2',
      answer: 'z',
      elapsedMs: 100,
    })).toThrow(/not a declared option/)

    // RAISE_HAND with anchor.moduleId, anchor.moduleKind, anchor.lines, and simParamsSnapshot
    const qa = transitionCourseState(cpChoice, {
      type: 'RAISE_HAND',
      qaSessionId: SessionId('qa-1'),
      anchor: { pane: 'math', moduleId: 'c1', moduleKind: 'canvas', lines: [1, 2] },
      simParamsSnapshot: { speed: 3 },
      audioOffsetMs: 0,
    }).state
    expect(qa.activeQa?.anchor).toEqual({ pane: 'math', moduleId: 'c1', moduleKind: 'canvas', lines: [1, 2] })
    expect(qa.activeQa?.resumeCursor.simParams).toEqual({ speed: 3 })

    // SET_PEDAGOGY_MODE and STEER_COURSE with and without note
    const switched = transitionCourseState(committed, {
      type: 'SET_PEDAGOGY_MODE',
      mode: 'drill',
    }).state
    expect(switched.pedagogyMode).toBe('drill')

    const steered = transitionCourseState(switched, {
      type: 'STEER_COURSE',
      signal: 'analogy',
      note: 'Use cooking examples',
    }).state
    const steeredNoNote = transitionCourseState(steered, {
      type: 'STEER_COURSE',
      signal: 'slower',
    }).state
    expect(steeredNoNote.steeringHistory?.[0]?.note).toBe('Use cooking examples')
    expect(steeredNoNote.steeringHistory?.[1]?.note).toBeUndefined()
  })
})
