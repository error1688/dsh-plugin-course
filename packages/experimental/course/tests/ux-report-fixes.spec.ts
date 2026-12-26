/**
 * Regression tests for UX test report fixes:
 * - CourseBrainStore per-record key safety (`:` / `->` / CJK), dynamic pre-open merge,
 *   detachDomain preserving subscribers, 2 courses in 1 session, `pedagogyMode` not used as domain,
 *   completed `totalBeats`, and session-scoped `getCardsForSession`.
 * - CourseService daily schedule deduplication and post-completion `practice_submit_result`.
 * - State machine `stage_present(keep_existing: true, layout: 'focus')`, `SPEAK_BEAT`
 *   `sync_target.moduleId` promotion, `RAISE_HAND` explicit `beatId`, and `SUBMIT_CHECKPOINT` `question`.
 * - Exports: Markdown images + localization, Anki CSV BOM/directives/HTML-escape/MathJax/formula neutralization,
 *   offline HTML structured rendering with native MathML + images, `extraCards`, and mindmap concept merge.
 * - SQLite lab runner clean error message without Python traceback.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import { CourseBrainStore, COURSE_BRAIN_DOMAIN_SPEC } from '../src/brain-store.ts'
import { registerCourseCommand } from '../src/command.ts'
import {
  buildCourseExportArtifact,
  exportCourseAnkiCsv,
  exportCourseMarkdown,
  exportCourseOfflineHtml,
  extractCourseFlashcards,
  synthesizeCourseMindmapSpec,
} from '../src/export.ts'
import { CourseService } from '../src/index.ts'
import { resolveLabCommand } from '../src/lab-runner.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import type { CourseState } from '../src/types.ts'

const PER_RECORD_SAFE_KEY_RE = /^[a-zA-Z0-9_-]+$/

function createStrictPerRecordStorageDomain() {
  let persistedGlobal = COURSE_BRAIN_DOMAIN_SPEC.global.initial
  const tables: Record<string, Map<string, unknown>> = {
    mastery_nodes: new Map(),
    mastery_edges: new Map(),
    course_library: new Map(),
    fsrs_cards: new Map(),
  }
  const assertSafeKey = (key: string) => {
    if (!PER_RECORD_SAFE_KEY_RE.test(key)) {
      throw new Error(`unsafe per-record storage key: "${key}"`)
    }
  }
  return {
    tables,
    facility: {
      open: vi.fn(async () => ({
        global: {
          get: () => structuredClone(persistedGlobal),
          set: async (val: typeof persistedGlobal) => {
            persistedGlobal = structuredClone(val)
          },
        },
        table: (name: string) => {
          const map = tables[name] ?? new Map<string, unknown>()
          return {
            entries: () => map.entries(),
            put: async (key: string, val: unknown) => {
              assertSafeKey(key)
              map.set(key, structuredClone(val))
            },
            delete: async (key: string) => {
              assertSafeKey(key)
              return map.delete(key)
            },
          }
        },
        close: async () => {},
      })),
    },
  }
}

describe('UX report fixes — Host persistence, state, exports, and lab runner', () => {
  it('persists CJK, colon, and arrow keys safely across close/reopen and isolates two courses in one session', async () => {
    const storage = createStrictPerRecordStorageDomain()
    const ctx = new Context()
    ctx.provide('storageDomain', storage.facility as never)

    const brain = new CourseBrainStore()
    const sessMulti = SessionId('sess-multi')
    // Pre-open write should be merged when storageDomain attaches later.
    await brain.upsertCard({
      cardId: 'course-1:term-傅里叶',
      front: 'Fourier',
      back: 'Frequency decomposition',
      sourceSessionId: sessMulti,
      sourceCourseTitle: '信号分析',
    })
    const listener = vi.fn()
    brain.subscribe(listener)

    await brain.open(ctx)
    expect(brain.getLastPersistError()).toBeNull()

    await brain.upsertMasteryNode({
      conceptId: '傅里叶变换',
      label: '傅里叶变换',
      score: 0.9,
      prerequisiteIds: ['正弦波'],
    })

    // First course in sess-multi completes.
    let c1: CourseState = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: '傅里叶变换',
      pedagogyMode: 'socratic',
    }).state
    brain.syncCourseState(sessMulti, c1, 'START_PLANNING')
    c1 = transitionCourseState(c1, {
      type: 'COMMIT_OUTLINE',
      courseId: 'fourier-101',
      title: '傅里叶变换精讲',
      beatsCount: 5,
    }).state
    c1 = transitionCourseState(c1, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '我们先看正弦波。',
    }).state
    c1 = transitionCourseState(c1, {
      type: 'COMPLETE_COURSE',
      summary: '掌握了频域直觉。',
    }).state
    brain.syncCourseState(sessMulti, c1, 'COMPLETE_COURSE')
    await brain.recordErrorNote(sessMulti, '忘记乘归一化系数')

    // Second course in SAME session must NOT overwrite the first entry or inherit summary/errorNotes.
    const c2: CourseState = transitionCourseState(c1, {
      type: 'START_INSTANT_TEACHING',
      topic: 'Bayes Theorem',
      courseId: 'bayes-101',
      title: 'Bayes Intuition',
    }).state
    brain.syncCourseState(sessMulti, c2, 'START_INSTANT_TEACHING')
    await brain.flush()

    expect(brain.getLastPersistError()).toBeNull()

    // detachDomain preserves subscribers while closing backend cleanly.
    const callsBeforeDetach = listener.mock.calls.length
    await brain.detachDomain()
    await brain.addAnalogy('音乐')
    expect(listener.mock.calls.length).toBeGreaterThan(callsBeforeDetach)

    // Reopen fresh instance against the same strict per-record storage.
    const reopened = new CourseBrainStore()
    await reopened.open(ctx)
    const snap = reopened.getSnapshot()

    expect(snap.courses).toHaveLength(2)
    const fourier = snap.courses.find(c => c.courseId === 'fourier-101')
    const bayes = snap.courses.find(c => c.courseId === 'bayes-101')
    expect(fourier?.summary).toBe('掌握了频域直觉。')
    expect(fourier?.errorNotes).toEqual(['忘记乘归一化系数'])
    expect(fourier?.totalBeats).toBe(1) // Completed course reports actual delivered beats.
    expect(bayes?.summary).toBeUndefined()
    expect(bayes?.errorNotes).toEqual([])

    const fourierNode = snap.masteryNodes.find(n => n.conceptId === '傅里叶变换')
    expect(fourierNode?.domain).toBe('general') // Never overwritten by pedagogyMode ('socratic') or 'course'.
    expect(snap.masteryEdges.some(e => e.edgeId === '正弦波->傅里叶变换')).toBe(true)
    expect(reopened.getCardsForSession(sessMulti).some(c => c.id === 'course-1:term-傅里叶')).toBe(true)

    await brain.close()
    await reopened.close()
  })

  it('deduplicates active daily review schedules strictly by persisted reviewScheduleId', async () => {
    const ctx = new Context()
    const create = vi.fn(async () => ({
      id: 'sched-new',
      title: '每日互动课程 FSRS 微复习',
      scheduledAt: '2026-06-02T12:00:00.000Z',
    }))
    const list = vi.fn(async () => ({
      items: [{
        id: 'sched-existing',
        kind: 'daily',
        title: '每日互动课程 FSRS 微复习',
        prompt: '[Course Micro-Review · FSRS Spaced Repetition] ...',
        time: '20:00:00.000',
        timeZone: 'Asia/Shanghai',
        scheduledAt: '2026-06-02T12:00:00.000Z',
        status: 'active',
      }],
      shown: 1,
      total: 1,
      limit: 100,
      offset: 0,
    }))
    ctx.provide('schedule', { create, list } as never)

    const service = new CourseService(ctx)
    await service.brain.recordReviewScheduleId('sched-existing', true)
    const res = await service.scheduleReview({
      title: '每日互动课程 FSRS 微复习',
      dailyTime: '20:00',
      timeZone: 'Asia/Shanghai',
    })
    expect(res.scheduled).toBe(true)
    expect(res.alreadyExists).toBe(true)
    expect(res.updated).toBe(false)
    expect(res.scheduleId).toBe('sched-existing')
    expect(create).not.toHaveBeenCalled()
  })

  it('promotes active module on focus stage_present and SPEAK_BEAT, anchors RAISE_HAND beatId, and keeps checkpoint question', () => {
    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Stage Focus Flow',
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'mod-a', kind: 'canvas', title: 'Module A', markdown: 'Module A notes', blocks: [] },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b2',
        moduleId: 'mod-b',
        kind: 'canvas',
        title: 'Module B',
        keepExisting: true,
        layout: 'focus',
        markdown: 'Module B notes',
        blocks: [],
      },
    }).state
    expect(state.stage?.activeModuleIds[0]).toBe('mod-b')

    state = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '回到模块 A。',
      syncTarget: { pane: 'math', moduleId: 'mod-a' },
    }).state
    expect(state.stage?.activeModuleIds[0]).toBe('mod-a')

    state = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b2',
      spokenScript: '继续看模块 B。',
      syncTarget: { pane: 'math', moduleId: 'mod-b' },
    }).state

    state = transitionCourseState(state, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-1',
      beatId: 'b2',
      kind: 'short_answer',
      question: '什么是正交性？',
    }).state
    state = transitionCourseState(state, {
      type: 'SUBMIT_CHECKPOINT',
      checkpointId: 'cp-1',
      answer: '内积为零',
      elapsedMs: 1200,
    }).state
    expect(state.settledCheckpoints[0]?.question).toBe('什么是正交性？')

    state = transitionCourseState(state, {
      type: 'RAISE_HAND',
      qaSessionId: 'qa-1' as never,
      anchor: { pane: 'math', moduleId: 'mod-a' },
      beatId: 'b1',
      audioOffsetMs: 0,
    }).state
    expect(state.activeQa?.resumeCursor.beatId).toBe('b1')
  })

  it('exports localized Markdown with images, hardened Anki CSV with BOM/directives/MathJax, rich offline HTML with MathML, and extraCards', () => {
    const sampleImg = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: '线性代数入门',
      title: '线性代数入门',
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'canvas-1',
        kind: 'canvas',
        title: '核心定理',
        blocks: [{
          blockId: 'blk-1',
          kind: 'prose',
          title: '定义',
          content: '特征值满足 $Ax = \\lambda x$ 且 $\\frac{a}{b}$\n矩阵价格 $5',
          imageUrl: sampleImg,
          imageAlt: '几何示意图',
          annotations: [{ term: '=FORMULA', note: '第一行\n第二行', tag: 'linear algebra' }],
        }],
      },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b2',
        moduleId: 'src-1',
        kind: 'source',
        title: '教材插图',
        sourceKind: 'image',
        uri: sampleImg,
      },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b3',
        moduleId: 'mm-1',
        kind: 'widget',
        title: '知识图谱',
        widgetType: 'mindmap',
        spec: {
          rootId: 'r',
          nodes: [
            { id: 'r', label: '线代' },
            { id: 'n1', parentId: 'r', label: '特征向量', summary: '方向不变的非零向量' },
          ],
        },
      },
    }).state
    // Checkpoint without question text is skipped cleanly instead of "Checkpoint (cp-legacy)".
    state = {
      ...state,
      settledCheckpoints: [
        { checkpointId: 'cp-legacy', beatId: 'b1', status: 'submitted', answer: '42', elapsedMs: 100 },
        { checkpointId: 'cp-real', beatId: 'b1', question: '矩阵秩的几何意义？', status: 'submitted', answer: '列空间维数', elapsedMs: 100 },
      ],
    }

    const extraCards = [{
      id: 'mem-1',
      front: '求解 $\\frac{a}{b}$',
      back: '分子 $a$ 除以分母 $b$',
      tags: ['custom tag'],
    }]

    const extracted = extractCourseFlashcards(state, extraCards)
    expect(extracted.some(c => c.front.includes('cp-legacy'))).toBe(false)
    expect(extracted.some(c => c.front === '矩阵秩的几何意义？')).toBe(true)
    expect(extracted.some(c => c.id === 'mem-1')).toBe(true)

    const mdZh = exportCourseMarkdown(state, 'zh')
    expect(mdZh).toContain('## 课堂板书与资料')
    expect(mdZh).toContain(`![几何示意图](${sampleImg})`)
    expect(mdZh).toContain(`![教材插图](${sampleImg})`)
    expect(mdZh).not.toContain('## Stage Notes & Materials')

    const mdEn = exportCourseMarkdown(state, 'en')
    expect(mdEn).toContain('## Stage Notes & Materials')

    const csv = exportCourseAnkiCsv(state, extraCards)
    expect(csv.startsWith('\uFEFF#separator:comma\n#html:true\n#tags column:3\n')).toBe(true)
    expect(csv).toContain('&#61;FORMULA')
    expect(csv).toContain('第一行<br>第二行')
    expect(csv).toContain('\\(\\frac{a}{b}\\)')
    expect(csv).toContain('custom_tag')
    expect(csv).toContain('linear_algebra')

    const html = exportCourseOfflineHtml(state, 'zh', extraCards)
    expect(html).not.toContain('<pre># ')
    expect(html).toContain('<math')
    expect(html).toContain('<mfrac>')
    expect(html).toContain(`<img class="note-img" src="${sampleImg}"`)
    expect(html).toContain('课程笔记')

    const artifact = buildCourseExportArtifact(state, 'anki_csv', 'zh', extraCards)
    expect(artifact.content).toBe(csv)

    const mindmap = synthesizeCourseMindmapSpec(state)
    const nodeLabels = (mindmap.nodes as Array<{ label: string }>).map(n => n.label)
    expect(nodeLabels).toContain('特征向量')
  })

  it('persists course_brain on disk through real StorageDomain + JsonStorageBackend across close and reopen', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-course-brain-disk-'))
    const startCtx = async () => {
      const ctx = new Context()
      await ctx.plugin(Storage)
      await ctx.plugin(StorageJson, { root: dir })
      await ctx.plugin(StorageDomain, { backend: 'json' })
      return ctx
    }
    try {
      const ctx1 = await startCtx()
      const brain1 = new CourseBrainStore()
      await brain1.open(ctx1)
      expect(brain1.getSnapshot().profile.preferredLanguage).toBe('')
      await brain1.addAnalogy('Cooking')
      expect(brain1.getSnapshot().profile.preferredLanguage).toBe('')
      await brain1.updateProfile({ displayName: 'Ada' })
      await brain1.flush()
      expect(brain1.getLastPersistError()).toBeNull()
      expect(existsSync(join(dir, 'course_brain', 'global.json'))).toBe(true)
      await brain1.close()
      await ctx1.fiber.dispose()

      const ctx2 = await startCtx()
      const brain2 = new CourseBrainStore()
      await brain2.open(ctx2)
      expect(brain2.getSnapshot().profile.displayName).toBe('Ada')
      expect(brain2.getSnapshot().profile.analogies).toEqual(['Cooking'])
      await brain2.close()
      await ctx2.fiber.dispose()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('updates an existing daily review schedule by persisted reviewScheduleId instead of creating a duplicate when the time changes', async () => {
    const ctx = new Context()
    const create = vi.fn(async () => ({
      id: 'sched-new',
      title: '每日互动课程 FSRS 微复习',
      scheduledAt: '2026-06-02T13:15:00.000Z',
    }))
    const edit = vi.fn(async () => ({
      id: 'sched-existing',
      title: '每日互动课程 FSRS 微复习',
      scheduledAt: '2026-06-02T13:15:00.000Z',
    }))
    const list = vi.fn(async () => ({
      items: [{
        id: 'sched-existing',
        kind: 'daily',
        title: '每日互动课程 FSRS 微复习',
        prompt: '[Course Micro-Review · FSRS Spaced Repetition] ...',
        time: '08:30:00.000',
        timeZone: 'Asia/Shanghai',
        scheduledAt: '2026-06-02T00:30:00.000Z',
        status: 'active',
      }],
      shown: 1,
      total: 1,
      limit: 100,
      offset: 0,
    }))
    ctx.provide('schedule', { create, edit, list } as never)

    const service = new CourseService(ctx)
    await service.brain.recordReviewScheduleId('sched-existing', true)
    const res = await service.scheduleReview({
      title: '每日互动课程 FSRS 微复习',
      dailyTime: '21:15',
      timeZone: 'Asia/Shanghai',
    })
    expect(res.scheduled).toBe(true)
    expect(res.updated).toBe(true)
    expect(res.scheduleId).toBe('sched-existing')
    expect(create).not.toHaveBeenCalled()
    expect(edit).toHaveBeenCalledOnce()
  })

  it('preserves active lab file when stage_patch adds a second file', () => {
    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Lab test',
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'js-lab',
        kind: 'lab',
        title: 'JS Lab',
        filePath: 'fib.js',
        language: 'javascript',
        content: 'console.log(1)',
      },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_patch',
      payload: {
        beatId: 'b2',
        moduleId: 'js-lab',
        filePath: 'shapes.ts',
        language: 'typescript',
        patchMode: 'replace',
        fullContent: 'export const x = 1',
      },
    }).state
    const mod = state.stage?.modules['js-lab']
    expect(mod?.kind === 'lab' ? mod.activeFilePath : null).toBe('fib.js')
    expect(mod?.kind === 'lab' ? Object.keys(mod.files) : []).toEqual(['fib.js', 'shapes.ts'])
  })

  it('returns sourceEventSeq on /course launch, avoids raw enum in refusal, and uses brain.profile.preferredLanguage for attachment outlineGoal', () => {
    let registered: { handler: (arg: unknown) => { kind: string; text?: string; sourceEventSeq?: SessionSeq } } | undefined
    const fakeCtx = {
      commands: {
        register: (def: { handler: (arg: unknown) => { kind: string; text?: string; sourceEventSeq?: SessionSeq } }) => {
          registered = def
          return () => {}
        },
      },
    }
    let startedOutlineGoal: string | undefined
    const fakeService = {
      getState: () => ({ phase: 'TEACHING', outline: { title: '光合作用' }, planningTopic: null }),
      startPlanning: vi.fn((_s: unknown, input: { outlineGoal?: string }) => {
        startedOutlineGoal = input.outlineGoal
        return { eventSeq: SessionSeq(12) }
      }),
      startInstantTeaching: vi.fn(),
      brain: { getSnapshot: () => ({ profile: { preferredLanguage: 'en' } }) },
    }
    registerCourseCommand(fakeCtx as never, fakeService as never)
    const activeRes = registered!.handler({ agent: { session: {}, followup: vi.fn() }, rawInput: 'Fourier', attachments: [] })
    expect(activeRes.kind).toBe('success')
    expect(activeRes.text).not.toContain('TEACHING')
    expect(activeRes.sourceEventSeq).toBeUndefined()

    const idleZhService = {
      getState: () => ({ phase: 'IDLE', outline: null, planningTopic: null }),
      startPlanning: vi.fn((_s: unknown, input: { outlineGoal?: string }) => {
        startedOutlineGoal = input.outlineGoal
        return { eventSeq: SessionSeq(7) }
      }),
      startInstantTeaching: vi.fn(),
      brain: { getSnapshot: () => ({ profile: { preferredLanguage: 'zh' } }) },
    }
    registerCourseCommand(fakeCtx as never, idleZhService as never)
    const zhStartRes = registered!.handler({
      agent: { session: {}, followup: vi.fn() },
      rawInput: '经济学教材',
      attachments: [{ type: 'text', text: 'pdf' }],
    })
    expect(startedOutlineGoal).toContain('附件学习资料')
    expect(zhStartRes.sourceEventSeq).toBe(SessionSeq(7))

    const idleEnService = {
      getState: () => ({ phase: 'IDLE', outline: null, planningTopic: null }),
      startPlanning: vi.fn((_s: unknown, input: { outlineGoal?: string }) => {
        startedOutlineGoal = input.outlineGoal
        return { eventSeq: SessionSeq(9) }
      }),
      startInstantTeaching: vi.fn(),
      brain: { getSnapshot: () => ({ profile: { preferredLanguage: 'en' } }) },
    }
    registerCourseCommand(fakeCtx as never, idleEnService as never)
    const enStartRes = registered!.handler({
      agent: { session: {}, followup: vi.fn() },
      rawInput: '经济学教材',
      attachments: [{ type: 'text', text: 'pdf' }],
    })
    expect(startedOutlineGoal).toContain('attached study item')
    expect(enStartRes.sourceEventSeq).toBe(SessionSeq(9))
  })

  it('wraps legacy math flashcards in math delimiters, localizes pedagogy mode & mindmap headings, shifts canvas headings, and centers offline display math', () => {
    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: '勾股定理',
      title: '勾股定理',
      pedagogyMode: 'podcast',
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: '3^2+4^2=c^2', label: '代入直角边' },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b2',
        moduleId: 'c1',
        kind: 'canvas',
        title: '板书',
        markdown: '## 定理\n内容 $a^2+b^2=c^2$。',
        blocks: [],
      },
    }).state
    const cards = extractCourseFlashcards(state)
    const mathCard = cards.find(c => c.id === 'math-s1')
    expect(mathCard?.back).toBe('$3^2+4^2=c^2$')
    const csv = exportCourseAnkiCsv(state)
    expect(csv).toContain('\\(3^2+4^2=c^2\\)')
    const mdZh = exportCourseMarkdown(state, 'zh')
    expect(mdZh).toContain('教学模式: 双人播客')
    expect(mdZh).not.toContain('`podcast`')
    expect(mdZh).toContain('#### 定理')
    const mmZh = synthesizeCourseMindmapSpec(state, 'zh')
    const mmLabels = (mmZh.nodes as Array<{ label: string }>).map(n => n.label)
    expect(mmLabels).toContain('公式推导')
    expect(mmLabels).not.toContain('Math derivations')
    const html = exportCourseOfflineHtml(state, 'zh')
    expect(html).toContain('.math-block{display:flex;justify-content:center;margin:10px 0;overflow-x:auto}')
    expect(html).toContain('class="math-nowrap"')
  })

  it('tags extraCards with course, deduplicates term/mindmap flashcards, centers offline display math, fixes heading hierarchy, and stops paren stretching', () => {
    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: '勾股定理',
      title: '勾股定理',
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'c1',
        kind: 'canvas',
        title: '讲义',
        markdown: '## 定理\n内容',
        blocks: [{
          blockId: 'blk1',
          kind: 'prose',
          title: '为什么成立？',
          content: '$$(a+b)^2 = c^2 + 2ab$$',
          annotations: [{ term: '勾股数', reading: 'gōu gǔ shù', note: '满足整数平方和的三元组' }],
        }],
      },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b2',
        moduleId: 'mm1',
        kind: 'widget',
        title: '导图',
        widgetType: 'mindmap',
        spec: {
          rootId: 'r',
          nodes: [
            { id: 'r', label: '勾股定理' },
            { id: 'n1', parentId: 'r', label: '勾股数', summary: '3-4-5 等整数解' },
            { id: 'n2', parentId: 'r', label: '逆定理', summary: '判定直角三角形' },
          ],
        },
      },
    }).state

    const extra = [{ id: 'mem-extra', front: '额外卡片', back: '背面', tags: ['math', '几何'] }]
    const cards = extractCourseFlashcards(state, extra)
    expect(cards.filter(c => c.front === '勾股数')).toHaveLength(1)
    expect(cards.find(c => c.id === 'mem-extra')?.tags).toEqual(['course', 'math', '几何'])

    const html = exportCourseOfflineHtml(state, 'zh', extra)
    expect(html).toContain('<div class="math-block"><math class="math-display"')
    expect(html).not.toContain('<p><div class="math-block">')
    expect(html).toContain('<h3>定理</h3>')
    expect(html).toContain('<h3>为什么成立？</h3>')
    expect(html).toContain('<mo stretchy="false">)</mo>')
  })

  it('splits standalone and inline display math blocks outside <p> tags in offline HTML', () => {
    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: '勾股定理',
      title: '勾股定理',
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'c1',
        kind: 'canvas',
        title: '讲义',
        markdown: '前文\n$$a^2+b^2=c^2$$\n后文',
        blocks: [],
      },
    }).state
    const html = exportCourseOfflineHtml(state, 'zh')
    expect(html).toContain('<p>前文</p><div class="math-block">')
    expect(html).toContain('</div><p>后文</p>')
    expect(html).not.toContain('<p><div class="math-block">')
  })

  it('prints a clean SQLite error and blank hint without Python traceback', () => {
    const spec = resolveLabCommand('sql')
    expect(spec).not.toBeNull()
    const run = spawnSync('bash', ['-lc', spec!.command], {
      input: 'SELECT ____ FROM users;',
      encoding: 'utf8',
    })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('SQLite error:')
    expect(run.stderr).toContain('____')
    expect(run.stderr).not.toContain('Traceback (most recent call last)')
  })
})
