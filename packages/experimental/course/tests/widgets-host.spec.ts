import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AttachmentStore, { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type {
  ImageAttachmentLimits, ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import type { CourseConfig } from '../src/types.ts'
import { buildSessionHeader, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import CourseService from '../src/index.ts'
import { COURSE_BUNDLED_SKILL_NAMES } from '../src/prompts.ts'
import { COURSE_PEDAGOGY_SKILL_NAMES, loadAllCourseSkills, registerCourseSkills } from '../src/prompts.ts'
import { createCourseProjection } from '../src/projection.ts'
import { serializeHostQaContext } from '../src/qa-fork.ts'
import { utf8ByteLength } from '../src/validators.ts'
import { validateWidgetSpec } from '../src/widget-schemas.ts'
import { makeStubAgent, MemoryTestSessionDataService } from './helpers.ts'

const testSignal = new AbortController().signal
let callSeq = 0

/** Minimal valid 1x1 PNG encoded as base64. */
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

class StubAttachmentStore extends AttachmentStore {
  readonly saved: SaveImageAttachment[] = []
  readonly imageLimits: ImageAttachmentLimits = {
    maxImagesPerMessage: 8,
    maxMessageImageBytes: 10 * 1024 * 1024,
    maxImageBytes: 4 * 1024 * 1024,
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
    maxImagePixels: 4096 * 4096,
    maxImageDimension: 4096,
  }

  validateImage(): Promise<void> {
    return Promise.resolve()
  }

  saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    this.saved.push(input)
    return Promise.resolve({
      id: AttachmentId(`att-${this.saved.length}`),
      mediaType: input.mediaType,
      bytes: input.data.byteLength,
      width: 240,
      height: 160,
      ...(input.name === undefined ? {} : { name: input.name }),
    } as unknown as ImageAttachmentRef)
  }

  readImage(ref: ImageAttachmentRef): Promise<StoredImageAttachment> {
    return Promise.resolve({
      attachment: ref,
      data: new Uint8Array([1, 2, 3]),
    } as unknown as StoredImageAttachment)
  }
}

async function createPhaseCHarness(options: {
  readonly withAttachments?: boolean
  readonly customSkillsDir?: string
} = {}) {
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

  let attachments: StubAttachmentStore | null = null
  if (options.withAttachments) {
    attachments = new StubAttachmentStore(ctx)
  }

  await ctx.plugin(
    CourseService,
    (options.customSkillsDir === undefined ? {} : { customSkillsDir: options.customSkillsDir }) as CourseConfig,
  )

  const id = SessionId(`phaseC-session-${Date.now()}-${++callSeq}`)
  const header = buildSessionHeader(id)
  const data = await ctx.sessionData.create(id, {
    ...(header.origin === undefined ? {} : { origin: header.origin }),
  })
  const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  const stub = makeStubAgent(ctx, session)
  vi.spyOn(ctx.agents, 'get').mockReturnValue(stub.agent)

  const runTool = async (name: string, args: Record<string, unknown>) => {
    return await executeToolFixture(ctx, {
      signal: testSignal,
      callId: brandString<ToolCallId>(`phaseC-call-${++callSeq}`),
      name,
      arguments: args,
      agent: stub.agent,
    })
  }

  return {
    ctx,
    session,
    attachments,
    runTool,
    followups: () => stub.followup.mock.calls.map(call => call[0]),
  }
}

describe('Phase C Host — Wave 1 Micro-Widgets, Vision Channel & Domain Skills', () => {
  it('validates all 5 Wave 1 compact (<1.5KB) widget specs via Zod and supports incremental stage_patch', async () => {
    const { ctx, session, runTool } = await createPhaseCHarness()
    ctx.course.startInstantTeaching(session, { topic: 'Cross-disciplinary micro-widgets' })

    const whiteboardSpec = {
      grid: 'rule-of-thirds',
      background: 'paper',
      prompt: 'Sketch the horizon on the lower third',
      strokes: [
        { id: 's1', kind: 'line', x: 80, y: 320, x2: 720, y2: 320, color: '#2563eb', step: 1 },
      ],
    }
    const mindmapSpec = {
      rootId: 'r',
      layout: 'tree-right',
      nodes: [
        { id: 'r', label: 'Cell Respiration', summary: 'ATP synthesis' },
        { id: 'n1', parentId: 'r', label: 'Glycolysis', summary: 'Cytoplasm, 2 ATP' },
        { id: 'n2', parentId: 'r', label: '?', missing: true, hint: 'Matrix cycle' },
      ],
      edges: [{ from: 'n1', to: 'n2', label: 'pyruvate', dashed: true }],
    }
    const timelineSpec = {
      orientation: 'horizontal',
      tracks: [
        { id: 'cn', label: 'China', color: '#dc2626' },
        { id: 'eu', label: 'Europe', color: '#2563eb' },
      ],
      eras: [{ id: 'early', label: '15th–17th C' }],
      events: [
        { id: 'e1', date: '1405', title: 'Zheng He Voyages', summary: 'Maritime expeditions', trackId: 'cn', eraId: 'early' },
        { id: 'e2', date: '1492', title: 'Atlantic Crossing', summary: 'Age of Sail', trackId: 'eu', eraId: 'early' },
      ],
      causalLinks: [{ fromId: 'e1', toId: 'e2', label: 'global trade context' }],
    }
    const practiceSpec = {
      deckTitle: 'Japanese & Logic Drill',
      cards: [
        { id: 'c1', kind: 'flashcard', front: 'ありがとうございます', reading: 'arigatou gozaimasu', back: 'Thank you' },
        {
          id: 'c2',
          kind: 'drag_sort',
          prompt: 'Order TCP handshake',
          items: [{ id: 'a', label: 'SYN' }, { id: 'b', label: 'SYN-ACK' }, { id: 'c', label: 'ACK' }],
          correctOrder: ['a', 'b', 'c'],
        },
        {
          id: 'c3',
          kind: 'matching',
          prompt: 'Match terms',
          pairs: [{ id: 'p1', left: 'HTTP', right: 'Stateless' }, { id: 'p2', left: 'TCP', right: 'Reliable' }],
        },
        {
          id: 'c4',
          kind: 'categorize',
          prompt: 'Classify',
          buckets: [{ id: 'b1', label: 'Frontend' }, { id: 'b2', label: 'Backend' }],
          items: [{ id: 'i1', label: 'CSS', bucketId: 'b1' }, { id: 'i2', label: 'SQL', bucketId: 'b2' }],
        },
        {
          id: 'c5',
          kind: 'cloze_matrix',
          prompt: 'Fill particle',
          template: '東京 {{p1}} 行きます。',
          blanks: [{ id: 'p1', answer: 'へ', accepted: ['に'] }],
        },
      ],
    }
    const roleplaySpec = {
      sceneTitle: 'Tokyo Coffee Order',
      setting: 'Ordering an iced latte politely at a Shibuya cafe',
      backdropStyle: 'cafe',
      learnerRole: { name: 'Alex', role: 'Customer', goal: 'Order iced oat latte' },
      partnerRole: { name: 'Yuki', role: 'Barista' },
      turns: [
        { id: 't1', speaker: 'partner', text: 'いらっしゃいませ！', translation: 'Welcome!' },
      ],
      phrasebook: [{ phrase: 'お願いします', reading: 'onegaishimasu', meaning: 'Please' }],
      objectives: [{ id: 'o1', label: 'Order drink politely', done: false }],
      suggestedReplies: ['アイスラテをお願いします'],
    }

    // ROADMAP acceptance criterion: all 5 realistic specs are compact (< 1.5 KB JSON)
    for (const [name, spec] of [
      ['whiteboard', whiteboardSpec],
      ['mindmap', mindmapSpec],
      ['timeline', timelineSpec],
      ['practice_cards', practiceSpec],
      ['roleplay_stage', roleplaySpec],
    ] as const) {
      expect(utf8ByteLength(JSON.stringify(spec)), `${name} spec byte length`).toBeLessThan(1500)
    }

    const widgets = [
      { id: 'wb-1', type: 'whiteboard', title: 'Composition Sketch', spec: whiteboardSpec },
      { id: 'mm-1', type: 'mindmap', title: 'ATP Pathway', spec: mindmapSpec },
      { id: 'tl-1', type: 'timeline', title: 'Maritime Comparison', spec: timelineSpec },
      { id: 'pc-1', type: 'practice_cards', title: 'Mixed Drill', spec: practiceSpec },
      { id: 'rp-1', type: 'roleplay_stage', title: 'Shibuya Cafe', spec: roleplaySpec },
    ] as const

    for (let i = 0; i < widgets.length; i += 1) {
      const w = widgets[i]!
      const res = await runTool('stage_present', {
        beat_id: `b${i + 1}`,
        module_id: w.id,
        kind: 'widget',
        title: w.title,
        widget_type: w.type,
        spec: w.spec,
        keep_existing: true,
      })
      expect(res.isError, `${w.type} present failed: ${JSON.stringify(res)}`).toBe(false)
    }

    // Incremental `stage_patch` verbs across all 5 widgets
    expect((await runTool('stage_patch', {
      beat_id: 'b6',
      module_id: 'wb-1',
      spec_patch: {
        appendStrokes: [{ id: 's2', kind: 'arrow', x: 120, y: 120, x2: 360, y2: 240, step: 2 }],
        activeStep: 2,
      },
    })).isError).toBe(false)

    expect((await runTool('stage_patch', {
      beat_id: 'b7',
      module_id: 'mm-1',
      spec_patch: {
        upsertNodes: [{ id: 'n3', parentId: 'n2', label: 'ETC', summary: '32 ATP' }],
        activeNodeId: 'n3',
        highlightedPath: ['r', 'n2', 'n3'],
      },
    })).isError).toBe(false)

    expect((await runTool('stage_patch', {
      beat_id: 'b8',
      module_id: 'tl-1',
      spec_patch: {
        upsertEvents: [{ id: 'e3', date: '1522', title: 'Circumnavigation', summary: 'First globe voyage', trackId: 'eu' }],
        quizMode: 'sort',
      },
    })).isError).toBe(false)

    expect((await runTool('stage_patch', {
      beat_id: 'b9',
      module_id: 'pc-1',
      spec_patch: {
        upsertCards: [{ id: 'c6', kind: 'flashcard', front: 'すみません', back: 'Excuse me' }],
        activeCardId: 'c6',
      },
    })).isError).toBe(false)

    expect((await runTool('stage_patch', {
      beat_id: 'b10',
      module_id: 'rp-1',
      spec_patch: {
        appendTurns: [{ id: 't2', speaker: 'partner', text: 'サイズはいかがですか？', translation: 'What size?' }],
        updateObjectives: [{ id: 'o1', done: true }],
      },
    })).isError).toBe(false)

    const state = ctx.course.getState(session)
    const wbMod = state.stage?.modules['wb-1']
    const mmMod = state.stage?.modules['mm-1']
    const tlMod = state.stage?.modules['tl-1']
    const pcMod = state.stage?.modules['pc-1']
    const rpMod = state.stage?.modules['rp-1']

    expect(wbMod?.kind === 'widget' && Array.isArray(wbMod.spec['strokes']) && wbMod.spec['strokes'].length).toBe(2)
    expect(mmMod?.kind === 'widget' && Array.isArray(mmMod.spec['nodes']) && mmMod.spec['nodes'].length).toBe(4)
    expect(tlMod?.kind === 'widget' && Array.isArray(tlMod.spec['events']) && tlMod.spec['events'].length).toBe(3)
    expect(pcMod?.kind === 'widget' && Array.isArray(pcMod.spec['cards']) && pcMod.spec['cards'].length).toBe(6)
    expect(rpMod?.kind === 'widget' && Array.isArray(rpMod.spec['turns']) && rpMod.spec['turns'].length).toBe(2)

    // Rich Q&A serialization for all 5 widgets
    for (const w of widgets) {
      const qa = serializeHostQaContext(state, {
        pane: 'math',
        moduleId: w.id,
        moduleKind: 'widget',
        excerpt: w.title,
      })
      expect(qa.promptBlock).toContain(`type=${w.type}`)
    }
  })

  it('rejects malformed Wave 1 widget specs loudly while allowing forward-compatible Wave 2 widget types', () => {
    expect(() => validateWidgetSpec('mindmap', {
      rootId: 'missing-root',
      nodes: [{ id: 'n1', label: 'Orphan' }],
    })).toThrow(/rootId/i)

    expect(() => validateWidgetSpec('whiteboard', {
      referenceImageUrl: 'javascript:alert(1)',
    })).toThrow(/safe/i)

    expect(() => validateWidgetSpec('timeline', {
      events: [],
    })).toThrow(/events/i)

    expect(() => validateWidgetSpec('practice_cards', {
      cards: [{ id: 'bad', kind: 'cloze_matrix', prompt: 'Missing template and rows' }],
    })).toThrow(/cloze_matrix/i)

    expect(() => validateWidgetSpec('roleplay_stage', {
      sceneTitle: 'Bad',
      setting: 'Missing roles',
    })).toThrow(/learnerRole/i)

    // Unknown future Wave 2 widget passes through safely
    const future = validateWidgetSpec('music_studio', { tempo: 120, chord: 'Cmaj7' })
    expect(future['tempo']).toBe(120)
  })

  it('routes whiteboard cropped PNG snapshots into the vision channel via ctx.attachments and persists durable widget user actions', async () => {
    const { ctx, session, followups, attachments } = await createPhaseCHarness({ withAttachments: true })
    ctx.course.startInstantTeaching(session, { topic: 'Portrait proportions & roleplay' })

    ctx.course.presentStage(session, {
      beatId: 'b1',
      moduleId: 'wb-art',
      kind: 'widget',
      title: 'Sketch Pad',
      widgetType: 'whiteboard',
      spec: { grid: 'perspective', prompt: 'Draw a cube in 1-point perspective' },
    })
    ctx.course.presentStage(session, {
      beatId: 'b2',
      moduleId: 'rp-cafe',
      kind: 'widget',
      title: 'Cafe Dialog',
      widgetType: 'roleplay_stage',
      keepExisting: true,
      spec: {
        sceneTitle: 'Cafe',
        setting: 'Order coffee',
        learnerRole: { name: 'Mia', role: 'Guest' },
        partnerRole: { name: 'Ken', role: 'Barista' },
        turns: [{ id: 't1', speaker: 'partner', text: 'What can I get you?' }],
      },
    })
    ctx.course.presentStage(session, {
      beatId: 'b3',
      moduleId: 'mm-bio',
      kind: 'widget',
      title: 'Concept Map',
      widgetType: 'mindmap',
      keepExisting: true,
      spec: {
        rootId: 'r',
        nodes: [
          { id: 'r', label: 'Photosynthesis' },
          { id: 'blank-1', parentId: 'r', label: '?', missing: true },
        ],
      },
    })

    // 1. Vision-channel whiteboard cropped snapshot
    const snapResult = await ctx.course.submitWidgetAction(session, {
      moduleId: 'wb-art',
      widgetType: 'whiteboard',
      actionType: 'whiteboard_submit_snapshot',
      summary: 'Circled top-right corner of cube for vanishing point check',
      payload: { learnerStrokeCount: 4 },
      snapshotImage: {
        mediaType: 'image/png',
        dataBase64: SAMPLE_PNG_BASE64,
        name: 'cube-crop.png',
        region: { x: 120, y: 80, width: 260, height: 180 },
      },
    })

    expect(snapResult.imageAttached).toBe(true)
    expect(attachments?.saved.length).toBe(1)
    expect(attachments?.saved[0]?.mediaType).toBe('image/png')
    const visionMsg = followups()[0]
    expect(visionMsg?.content.length).toBe(2)
    expect(visionMsg?.content[0]?.type).toBe('text')
    if (visionMsg?.content[0]?.type === 'text') {
      expect(visionMsg.content[0].text).toContain('x=120, y=80, w=260, h=180')
    }
    expect(visionMsg?.content[1]?.type).toBe('image')

    // 2. Roleplay reply immediately appends learner turn to durable state
    const replyRes = await ctx.course.submitWidgetAction(session, {
      moduleId: 'rp-cafe',
      widgetType: 'roleplay_stage',
      actionType: 'roleplay_send_reply',
      summary: 'Ordered oat latte',
      payload: { text: 'One iced oat latte, please!' },
    })
    expect(replyRes.imageAttached).toBe(false)

    // 3. Mindmap fill-in node immediately resolves missing node in durable state
    await ctx.course.submitWidgetAction(session, {
      moduleId: 'mm-bio',
      widgetType: 'mindmap',
      actionType: 'mindmap_fill_node',
      summary: 'Filled Calvin Cycle',
      payload: { nodeId: 'blank-1', label: 'Calvin Cycle' },
    })

    // Replay durable session log from scratch to verify WIDGET_USER_ACTION persistence
    const proj = createCourseProjection()
    let replayed = proj.init(session.header, SessionLogOffset(0))
    for (const ev of await session.readEvents()) {
      replayed = proj.apply(replayed, ev)
    }
    const rpReplayed = replayed.state?.stage?.modules['rp-cafe']
    const mmReplayed = replayed.state?.stage?.modules['mm-bio']
    expect(rpReplayed?.kind === 'widget' && Array.isArray(rpReplayed.spec['turns']) && rpReplayed.spec['turns'].length).toBe(2)
    expect(mmReplayed?.kind === 'widget' && JSON.stringify(mmReplayed.spec)).toContain('Calvin Cycle')
  })

  it('degrades gracefully without ctx.attachments and rejects invalid snapshot payloads', async () => {
    const { ctx, session, followups } = await createPhaseCHarness({ withAttachments: false })
    ctx.course.startInstantTeaching(session, { topic: 'Fallback sketch check' })

    const fallback = await ctx.course.submitWidgetAction(session, {
      moduleId: 'wb-1',
      widgetType: 'whiteboard',
      actionType: 'whiteboard_submit_snapshot',
      summary: 'Full board',
      snapshotImage: {
        mediaType: 'image/png',
        dataBase64: SAMPLE_PNG_BASE64,
      },
    })
    expect(fallback.imageAttached).toBe(false)
    expect(followups()[0]?.content.length).toBe(1)

    await expect(ctx.course.submitWidgetAction(session, {
      moduleId: 'wb-1',
      widgetType: 'whiteboard',
      actionType: 'whiteboard_submit_snapshot',
      summary: 'Corrupt payload',
      snapshotImage: {
        mediaType: 'image/png',
        dataBase64: '!!!not-base64!!!',
      },
    })).rejects.toThrow(/base64/i)
  })

  it('registers all 9 bundled skills (core + 8 domain pedagogy skills) and supports customSkillsDir user Markdown skills', async () => {
    const customDir = mkdtempSync(join(tmpdir(), 'dsh-course-custom-skills-'))
    onTestFinished(() => { rmSync(customDir, { recursive: true, force: true }) })
    writeFileSync(
      join(customDir, 'pedagogy-chess.md'),
      [
        '---',
        'name: pedagogy-chess',
        'description: Custom user chess opening and endgame pedagogy.',
        'whenToUse: Use when teaching chess openings, tactics, or endgames.',
        '---',
        '',
        '# Chess Pedagogy',
        '',
        'Walk through candidate moves and tactical motifs step by step.',
      ].join('\n'),
      'utf8',
    )

    const { ctx } = await createPhaseCHarness({ customSkillsDir: customDir })
    const listed = await ctx.skills.list()
    const names = new Set(listed.map(item => item.name))

    expect(COURSE_PEDAGOGY_SKILL_NAMES.length).toBe(8)
    for (const bundledName of COURSE_BUNDLED_SKILL_NAMES) {
      expect(names.has(bundledName), `missing bundled skill ${bundledName}`).toBe(true)
    }
    expect(names.has('pedagogy-chess')).toBe(true)

    const chessSkill = await ctx.skills.get('pedagogy-chess')
    expect(chessSkill?.source).toBe('custom')
    expect(chessSkill?.content).toContain('candidate moves')

    // Standalone registerCourseSkills cleanly disposes all skills
    const ctx2 = new Context()
    onTestFinished(() => ctx2.fiber.dispose())
    await ctx2.plugin(SkillRegistry)
    const dispose = registerCourseSkills(ctx2)
    expect((await ctx2.skills.list()).length).toBe(COURSE_BUNDLED_SKILL_NAMES.length)
    dispose()
    expect((await ctx2.skills.list()).length).toBe(0)

    // Invalid customSkillsDir fails loud
    expect(() => loadAllCourseSkills({ customSkillsDir: join(customDir, 'does-not-exist') }))
      .toThrow(/customSkillsDir/i)
  })
})
