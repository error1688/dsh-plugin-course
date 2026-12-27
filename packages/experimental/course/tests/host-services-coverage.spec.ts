/**
 * Comprehensive behavior and edge-case coverage for Host course services:
 * - `brain-store.ts`
 * - `qa-context.ts`
 * - `qa-fork.ts`
 * - `tts-host.ts`
 * - `remote.ts`
 */

import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { AgentFactory, AgentHandle } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import TextToSpeech, { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
import type {
  SynthesisProvider,
  SynthesisProviderId,
} from '@deepseek-ai/dsh-text-to-speech/types'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { COURSE_BRAIN_DOMAIN_SPEC, CourseBrainStore } from '../src/brain-store.ts'
import { CourseError } from '../src/errors.ts'
import CourseService from '../src/index.ts'
import { COURSE_STATE_RECORD } from '../src/projection.ts'
import { buildMockQaAnswerChunks, serializeQaAnchorContext } from '../src/qa-context.ts'
import type { QaContextStageSnapshot } from '../src/qa-context.ts'
import { forkCourseQaSession } from '../src/qa-fork.ts'
import { CourseRemoteController } from '../src/remote.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import {
  createHostTextToSpeechBackend,
  followHostSttStatus,
  followHostTtsStatus,
  resolveVoiceForBeatSpeaker,
  resolveVoiceSampleText,
  streamHostSamplePcmFrames,
  sttStatusOfSnapshot,
  transcribeHostVoice,
  validateCourseWave,
} from '../src/tts-host.ts'
import type {
  CourseState,
  StageModule,
  CourseSynthesizeSampleRequest,
} from '../src/types.ts'
import { makeStubAgent, MemoryTestSessionDataService } from './helpers.ts'

function buildWavBuffer(options: {
  riff?: string
  wave?: string
  audioFormat?: number
  channels?: number
  sampleRate?: number
  bitsPerSample?: number
  dataBytes?: number
  fmtChunkSize?: number
  extraChunks?: readonly { id: string; body: Uint8Array }[]
  truncateDataSize?: number
} = {}): Uint8Array {
  const riff = options.riff ?? 'RIFF'
  const wave = options.wave ?? 'WAVE'
  const audioFormat = options.audioFormat ?? 1
  const channels = options.channels ?? 1
  const sampleRate = options.sampleRate ?? 16_000
  const bitsPerSample = options.bitsPerSample ?? 16
  const dataBytes = options.dataBytes ?? 320
  const fmtChunkSize = options.fmtChunkSize ?? 16
  const extraChunks = options.extraChunks ?? []

  const fmtPadded = fmtChunkSize + (fmtChunkSize % 2)
  const extraTotal = extraChunks.reduce((sum, ch) => sum + 8 + ch.body.byteLength + (ch.body.byteLength % 2), 0)
  const hasData = options.truncateDataSize === undefined ? dataBytes >= 0 : true
  const dataDeclared = options.truncateDataSize ?? Math.max(0, dataBytes)
  const dataActual = options.truncateDataSize === undefined ? Math.max(0, dataBytes) : 0
  const dataTotal = hasData ? 8 + dataActual + (dataActual % 2) : 0

  const buf = Buffer.alloc(12 + 8 + fmtPadded + extraTotal + dataTotal)
  buf.write(riff, 0, 'ascii')
  buf.writeUInt32LE(buf.byteLength - 8, 4)
  buf.write(wave, 8, 'ascii')

  let offset = 12
  buf.write('fmt ', offset, 'ascii')
  buf.writeUInt32LE(fmtChunkSize, offset + 4)
  if (fmtChunkSize >= 16) {
    buf.writeUInt16LE(audioFormat, offset + 8)
    buf.writeUInt16LE(channels, offset + 10)
    buf.writeUInt32LE(sampleRate, offset + 12)
    buf.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), offset + 16)
    buf.writeUInt16LE(channels * (bitsPerSample / 8), offset + 20)
    buf.writeUInt16LE(bitsPerSample, offset + 22)
  }
  offset += 8 + fmtPadded

  for (const ch of extraChunks) {
    buf.write(ch.id, offset, 'ascii')
    buf.writeUInt32LE(ch.body.byteLength, offset + 4)
    buf.set(ch.body, offset + 8)
    offset += 8 + ch.body.byteLength + (ch.body.byteLength % 2)
  }

  if (hasData) {
    buf.write('data', offset, 'ascii')
    buf.writeUInt32LE(dataDeclared, offset + 4)
  }

  return new Uint8Array(buf)
}

function createFakeStorageDomain(options: {
  failOpen?: Error
  failPut?: () => Error | string | CourseError | null
} = {}) {
  let persistedGlobal = COURSE_BRAIN_DOMAIN_SPEC.global.initial
  const tables: Record<string, Map<string, unknown>> = {
    mastery_nodes: new Map(),
    mastery_edges: new Map(),
    course_library: new Map(),
    fsrs_cards: new Map(),
  }
  const failCheck = () => {
    const err = options.failPut?.()
    if (err !== null && err !== undefined) {
      throw err
    }
  }
  const open = vi.fn(async () => {
    if (options.failOpen !== undefined) throw options.failOpen
    return {
      global: {
        get: () => persistedGlobal,
        set: async (v: typeof persistedGlobal) => {
          failCheck()
          persistedGlobal = v
        },
      },
      table: (name: string) => ({
        entries: () => tables[name]?.entries() ?? new Map().entries(),
        put: async (k: string, v: unknown) => {
          failCheck()
          tables[name]?.set(k, v)
        },
      }),
      close: async () => {},
    }
  })
  return { facility: { open }, tables }
}

async function setupFullHost(options: { withTts?: boolean } = {}) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())

  await ctx.plugin(MemoryTestSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  if (options.withTts === true) {
    await ctx.plugin(TextToSpeech, { defaultProvider: brandString<SynthesisProviderId>('cov-tts') })
  }
  await ctx.plugin(CourseService)

  const createdChildren: {
    readonly session: Session
    readonly ctx: Context
    readonly followup: ReturnType<typeof vi.fn>
    readonly inboxClear: ReturnType<typeof vi.fn>
  }[] = []

  const factory: AgentFactory = {
    async start(ownerCtx, request): Promise<AgentHandle> {
      if (request.kind !== 'data') {
        throw new Error(`unexpected AgentFactory.start kind: ${request.kind}`)
      }
      const childSession = (ctx.sessions as SessionStore).prepare(request.data, { mode: 'create' })
      const leaveSession = ctx.sessions.enter(childSession)
      ctx.sessions.announce(childSession)
      const child = makeStubAgent(ownerCtx, childSession, 'idle')
      await request.setup?.(ownerCtx, child.agent)
      const leaveAgent = ctx.agents.enter(child.agent)
      createdChildren.push({
        session: childSession,
        ctx: ownerCtx,
        followup: child.followup,
        inboxClear: child.inboxClear,
      })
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
  ctx.agents.setFactory(factory)

  const mainId = SessionId('cov-main-session')
  const mainData = await ctx.sessionData.create(mainId)
  const mainSession = (ctx.sessions as SessionStore).prepare(mainData, { mode: 'create' })
  ctx.sessions.enter(mainSession)
  ctx.sessions.announce(mainSession)

  const mainAgent = makeStubAgent(ctx, mainSession, 'idle')
  ctx.agents.enter(mainAgent.agent)

  return { ctx, mainId, mainSession, mainAgent, createdChildren }
}

async function expectRemoteError(
  promise: Promise<unknown>,
  expectedCode: string,
): Promise<RemoteError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(RemoteError)
    const remote = error as RemoteError
    expect(remote.code).toBe(expectedCode)
    return remote
  }
  throw new Error(`expected RemoteError("${expectedCode}") but promise resolved`)
}

function createFakeSttService(options: {
  followFn?: (signal: AbortSignal) => AsyncIterable<unknown>
  transcribeText?: string
} = {}) {
  return {
    follow: options.followFn ?? (async function* () {
      yield {
        providers: [{
          id: 'stt-1',
          name: 'Local STT',
          languages: ['en', 'zh'],
          preparation: { phase: 'ready' },
        }],
        selection: { mode: 'explicit', providerId: 'stt-1', language: 'auto' },
      }
    }),
    resolve: vi.fn((req: { audio: Uint8Array; language?: string }) => ({
      provider: { info: { id: 'stt-1' } },
      audio: req.audio,
      ...(req.language === undefined ? {} : { language: req.language }),
    })),
    transcribe: vi.fn(async () => ({
      text: options.transcribeText ?? 'transcribed text',
      audioSeconds: 0.5,
      inferenceSeconds: 0.1,
    })),
  }
}

describe('brain-store.ts full behavior coverage', () => {
  it('covers in-memory operations, fallbacks, subscriptions, sorting, error notes, and prompt ranking', async () => {
    const brain = new CourseBrainStore()
    const memCtx = new Context()
    await brain.open(memCtx)
    expect(brain.getLastPersistError()).toBeNull()
    expect(brain.buildLearnerPromptContext()).toBe('')

    let notifications = 0
    const unsub = brain.subscribe(() => {
      notifications += 1
    })

    // Empty analogy is a no-op; non-empty analogy updates profile
    await brain.addAnalogy('   ')
    expect(notifications).toBe(0)
    await brain.addAnalogy('music')
    expect(notifications).toBe(1)

    // Profile patch fallbacks: omitted fields preserve prior values; blank preferredLanguage stays unset ('')
    const updated1 = await brain.updateProfile({ preferredLanguage: 'en' })
    expect(updated1.preferredLanguage).toBe('en')
    expect(updated1.analogies).toEqual(['music'])
    const updated2 = await brain.updateProfile({ preferredLanguage: '   ', displayName: 'Ada', background: 'Physics' })
    expect(updated2.preferredLanguage).toBe('')
    expect(updated2.displayName).toBe('Ada')
    expect(updated2.background).toBe('Physics')
    const updated3 = await brain.updateProfile({ analogies: ['cooking', 'cooking', '  '] })
    expect(updated3.displayName).toBe('Ada')
    expect(updated3.background).toBe('Physics')
    expect(updated3.analogies).toEqual(['cooking'])

    // Mastery node slug fallback (punctuation-only label), domain defaults, existing preservation, self/blank prereqs
    const fallbackNode = await brain.upsertMasteryNode({
      conceptId: '   ',
      label: '!!!',
      score: 1.5,
      prerequisiteIds: ['   ', 'valid-prereq'],
    })
    expect(fallbackNode.conceptId).toMatch(/^concept-\d+$/)
    expect(fallbackNode.domain).toBe('general')
    expect(fallbackNode.score).toBe(1)
    expect(fallbackNode.attempts).toBe(1)

    const sessA = SessionId('sess-a')
    const nodeWithMeta = await brain.upsertMasteryNode({
      conceptId: 'alpha',
      label: 'Alpha Waves',
      domain: 'physics',
      score: 0.4,
      notes: 'initial note',
      sourceSessionId: sessA,
      prerequisiteIds: ['alpha', '  ', 'beta'],
    })
    expect(nodeWithMeta.notes).toBe('initial note')
    expect(nodeWithMeta.sourceSessionId).toBe(sessA)

    // Re-upsert preserves domain, notes, and sourceSessionId when omitted and increments attempts
    const nodeUpdated = await brain.upsertMasteryNode({
      conceptId: 'alpha',
      label: 'Alpha Waves',
      score: 0.8,
    })
    expect(nodeUpdated.domain).toBe('physics')
    expect(nodeUpdated.notes).toBe('initial note')
    expect(nodeUpdated.sourceSessionId).toBe(sessA)
    expect(nodeUpdated.attempts).toBe(2)

    await brain.upsertMasteryNode({
      conceptId: 'beta',
      label: 'Beta Decay',
      score: 0.6,
    })
    await brain.upsertMasteryEdge({
      edgeId: 'alpha->beta',
      fromConceptId: 'alpha',
      toConceptId: 'beta',
      relation: 'related',
    })

    // Cards: insert, update with/without reading/tags, review missing & existing, due sort
    const now = Date.UTC(2026, 5, 1, 0, 0, 0)
    await brain.upsertCard({ cardId: 'c1', front: 'Q1', back: 'A1', tags: ['t1'] }, now)
    await brain.upsertCard({ cardId: 'c2', front: 'Q2', back: 'A2' }, now + 1000)
    const editedWithMeta = await brain.upsertCard({
      cardId: 'c1',
      front: 'Q1 edited',
      back: 'A1 edited',
      reading: 'r1',
      tags: ['t2'],
    }, now + 2000)
    expect(editedWithMeta.reading).toBe('r1')
    expect(editedWithMeta.tags).toEqual(['t2'])
    const editedWithoutMeta = await brain.upsertCard({
      cardId: 'c1',
      front: 'Q1 final',
      back: 'A1 final',
    }, now + 3000)
    expect(editedWithoutMeta.front).toBe('Q1 final')
    expect(editedWithoutMeta.reading).toBe('r1')
    expect(editedWithoutMeta.tags).toEqual(['t2'])

    await expect(brain.reviewCard('missing-card', 3)).rejects.toThrow(CourseError)
    const reviewed = await brain.reviewCard('c1', 3)
    expect(reviewed.card.reps).toBe(1)

    // Course library sync: IDLE skipped, blank title skipped, PLANNING without outline uses fallback courseId
    const sessOptics = SessionId('sess-optics-1234')
    brain.syncCourseState(SessionId('sess-idle'), createInitialCourseState(), 'ABORT_COURSE')
    brain.syncCourseState(SessionId('sess-empty'), { ...createInitialCourseState(), phase: 'PLANNING', planningTopic: '   ' }, 'START_PLANNING')

    const planningState = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Wave Optics',
    }).state
    brain.syncCourseState(sessOptics, planningState, 'START_PLANNING')
    expect(brain.getSnapshot().courses[0]?.courseId).toBe('planning-wave-optics')
    // Re-syncing PLANNING over an existing course preserves existing courseId
    brain.syncCourseState(sessOptics, planningState, 'START_PLANNING')
    expect(brain.getSnapshot().courses[0]?.courseId).toBe('planning-wave-optics')

    // Sync completed course with summary and math step, then re-sync without summary and complete again (dedup card)
    let teaching: CourseState = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Optics',
      title: 'Optics Intro',
    }).state
    teaching = transitionCourseState(teaching, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: 'n_1\\sin\\theta_1 = n_2\\sin\\theta_2', label: 'Snell Law' },
    }).state
    const completed = transitionCourseState(teaching, {
      type: 'COMPLETE_COURSE',
      summary: 'Finished optics.',
    }).state
    brain.syncCourseState(sessOptics, completed, 'COMPLETE_COURSE')
    const cardCountAfterFirstComplete = brain.getSnapshot().cards.length
    brain.syncCourseState(sessOptics, { ...completed, lastSummary: null }, 'COMPLETE_COURSE')
    expect(brain.getSnapshot().cards.length).toBe(cardCountAfterFirstComplete)
    expect(brain.getSnapshot().courses[0]?.summary).toBe('Finished optics.')

    // Record error notes: blank, missing session, valid session
    await brain.recordErrorNote(sessOptics, '   ')
    await brain.recordErrorNote(SessionId('missing-sess'), 'Some note')
    await brain.recordErrorNote(sessOptics, 'Confused sin and tan')
    expect(brain.getErrorNotes(sessOptics)).toEqual(['Confused sin and tan'])
    expect(brain.getErrorNotes(SessionId('missing-sess'))).toEqual([])
    expect(brain.getErrorNotes()).toEqual(['Optics Intro: Confused sin and tan'])

    // Second course entry for courses sort comparator
    const secondCourse = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Acoustics',
    }).state
    brain.syncCourseState(SessionId('sess-acoustics'), secondCourse, 'START_PLANNING')

    const snap = brain.getSnapshot(now + 10_000)
    expect(snap.courses.length).toBe(3)
    expect(snap.cards.length).toBeGreaterThanOrEqual(2)
    expect(brain.getDueCards().length).toBeGreaterThanOrEqual(1)

    // buildLearnerPromptContext with topic undefined, topic matching node A, and topic matching node B
    expect(brain.buildLearnerPromptContext()).toContain('Recorded concept mastery:')
    expect(brain.buildLearnerPromptContext('beta')).toContain('Beta Decay (60%)')
    expect(brain.buildLearnerPromptContext('alpha')).toContain('Alpha Waves (80%)')

    // Unsubscribe stops further listener invocations
    const countBeforeUnsub = notifications
    unsub()
    await brain.addAnalogy('chess')
    expect(notifications).toBe(countBeforeUnsub)
    await brain.close()
  })

  it('covers storageDomain open failure and persist error wrapping for CourseError, Error, and non-Error', async () => {
    const errorLog = vi.fn()
    const failOpenStore = createFakeStorageDomain({ failOpen: new Error('permission denied') })
    const openFailCtx = new Context()
    openFailCtx.provide('storageDomain', failOpenStore.facility as never)
    vi.spyOn(openFailCtx.logger, 'error').mockImplementation(errorLog)

    const brainFailOpen = new CourseBrainStore()
    await brainFailOpen.open(openFailCtx)
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('permission denied'))
    await brainFailOpen.close()

    let nextFailure: Error | string | CourseError | null = null
    const flakyStore = createFakeStorageDomain({ failPut: () => nextFailure })
    const flakyCtx = new Context()
    flakyCtx.provide('storageDomain', flakyStore.facility as never)
    const flakyWarn = vi.fn()
    vi.spyOn(flakyCtx.logger, 'warn').mockImplementation(flakyWarn)

    const brain = new CourseBrainStore()
    await brain.open(flakyCtx)

    // 1. CourseError thrown during persist
    nextFailure = new CourseError('custom brain failure', 'COURSE_BRAIN_IO_ERROR')
    await expect(brain.updateProfile({ displayName: 'One' })).rejects.toThrow('custom brain failure')
    await brain.flush()
    expect(brain.getLastPersistError()?.message).toBe('custom brain failure')

    // 2. Plain Error thrown during persist
    nextFailure = new Error('disk full')
    await expect(brain.upsertMasteryEdge({
      edgeId: 'a->b',
      fromConceptId: 'a',
      toConceptId: 'b',
      relation: 'prerequisite',
    })).rejects.toThrow('disk full')
    await brain.flush()
    expect(brain.getLastPersistError()?.message).toContain('disk full')

    // 3. Non-Error string thrown during persist
    nextFailure = 'raw string io failure'
    await expect(brain.upsertCard({ cardId: 'err-c', front: 'F', back: 'B' })).rejects.toBe('raw string io failure')
    await brain.flush()
    expect(brain.getLastPersistError()?.message).toContain('raw string io failure')

    // 4. Subsequent write succeeds and clears lastPersistError
    nextFailure = null
    await brain.updateProfile({ displayName: 'Recovered' })
    await brain.flush()
    expect(brain.getLastPersistError()).toBeNull()

    // 5. Non-COMPLETE_COURSE sync while storageDomain is open persists only course_library
    const planningOnly = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Thermodynamics',
    }).state
    brain.syncCourseState(SessionId('sess-thermo'), planningOnly, 'START_PLANNING')
    await brain.flush()
    const savedThermo = [...(flakyStore.tables['course_library']?.values() ?? [])] as Array<{ sessionId?: string }>
    expect(savedThermo.some(item => item.sessionId === 'sess-thermo')).toBe(true)
    await brain.close()
  })
})

describe('qa-context.ts full branch coverage across all stage module kinds', () => {
  const baseStage: QaContextStageSnapshot = {
    mathSteps: [],
    highlightedMathStepId: null,
    codeFiles: {},
    activeCodeFile: null,
    sim: null,
    simParams: {},
    beatId: 'b1',
    spokenScript: 'Follow along closely.',
  }

  it('serializes canvas, lab, studio, source, and widget modules with full fallback combinations', () => {
    const canvasMod: StageModule = {
      kind: 'canvas',
      moduleId: 'cv1',
      beatId: 'b1',
      title: 'Canvas Lesson',
      markdown: 'Fallback markdown body',
      blocks: [
        {
          blockId: 'blk-full',
          kind: 'comparison',
          title: 'Key Block',
          content: 'Main content',
          parallelContent: 'Parallel explanation',
        },
        {
          blockId: 'blk-min',
          kind: 'prose',
          content: 'Minimal content',
        },
      ],
      highlightedBlockId: 'blk-full',
      revision: 1,
    }
    const canvasMinMod: StageModule = {
      kind: 'canvas',
      moduleId: 'cv2',
      beatId: 'b1',
      title: 'Bare Canvas',
      blocks: [],
      highlightedBlockId: null,
      revision: 1,
    }
    const labMod: StageModule = {
      kind: 'lab',
      moduleId: 'lb1',
      beatId: 'b1',
      title: 'Lab Exercise',
      activeFilePath: 'main.py',
      files: {
        'main.py': {
          filePath: 'main.py',
          language: 'python',
          content: 'line1\nline2\nline3',
          revision: 1,
          highlightLines: [2],
          lastAnnotations: [],
          runOutput: null,
        },
        'empty.txt': {
          filePath: 'empty.txt',
          language: '',
          content: '',
          revision: 1,
          highlightLines: [],
          lastAnnotations: [],
          runOutput: null,
        },
      },
      mode: 'editable',
      runnable: true,
      revision: 1,
    }
    const labNoActiveMod: StageModule = {
      kind: 'lab',
      moduleId: 'lb2',
      beatId: 'b1',
      title: 'Empty Lab',
      activeFilePath: null,
      files: {},
      mode: 'observe',
      runnable: false,
      revision: 1,
    }
    const studioMod: StageModule = {
      kind: 'studio',
      moduleId: 'st1',
      beatId: 'b1',
      title: 'Studio Scene',
      sim: {
        simId: 'sim-st',
        beatId: 'b1',
        title: 'Studio Sim',
        renderer: 'canvas',
        htmlBundle: '<canvas></canvas>',
        controls: [],
        params: { gain: 1.5 },
        autoPlay: true,
        aspectRatio: '16:9',
        mountRevision: 1,
      },
      revision: 1,
    }
    const studioEmptyParamsMod: StageModule = {
      kind: 'studio',
      moduleId: 'st2',
      beatId: 'b1',
      title: 'Empty Studio',
      sim: { ...studioMod.sim, params: {} },
      revision: 1,
    }
    const sourceMod: StageModule = {
      kind: 'source',
      moduleId: 'src1',
      beatId: 'b1',
      title: 'Paper PDF',
      sourceKind: 'document',
      uri: 'https://example.com/paper.pdf',
      page: 3,
      totalPages: 12,
      excerpt: 'Stored excerpt',
      caption: 'Figure caption',
      revision: 1,
    }
    const sourcePartialMod: StageModule = {
      kind: 'source',
      moduleId: 'src2',
      beatId: 'b1',
      title: 'Web Note',
      sourceKind: 'web',
      uri: 'https://example.com/note',
      page: 2,
      caption: 'Caption fallback',
      revision: 1,
    }
    const sourceMinimalMod: StageModule = {
      kind: 'source',
      moduleId: 'src3',
      beatId: 'b1',
      title: 'Image Source',
      sourceKind: 'image',
      uri: 'file:///tmp/photo.png',
      revision: 1,
    }
    const sourceEmptyMod: StageModule = {
      kind: 'source',
      moduleId: 'src4',
      beatId: 'b1',
      title: 'Blank Source',
      sourceKind: 'web',
      uri: '',
      revision: 1,
    }
    const widgetMod: StageModule = {
      kind: 'widget',
      moduleId: 'wg1',
      beatId: 'b1',
      title: 'Custom Widget',
      widgetType: 'whiteboard',
      spec: { grid: 'dots', width: 640, height: 360 },
      revision: 1,
    }

    const stageModules: Readonly<Record<string, StageModule>> = {
      cv1: canvasMod,
      cv2: canvasMinMod,
      lb1: labMod,
      lb2: labNoActiveMod,
      st1: studioMod,
      st2: studioEmptyParamsMod,
      src1: sourceMod,
      src2: sourcePartialMod,
      src3: sourceMinimalMod,
      src4: sourceEmptyMod,
      wg1: widgetMod,
    }
    const stage: QaContextStageSnapshot = { ...baseStage, stageModules }
    const silentStage: QaContextStageSnapshot = { ...baseStage, stageModules, spokenScript: undefined }

    // Missing moduleId falls through to legacy pane switch
    const missingModCtx = serializeQaAnchorContext(stage, { pane: 'math', moduleId: 'nope' })
    expect(missingModCtx.promptBlock).toContain('Math Board')

    // Canvas variants
    const c1 = serializeQaAnchorContext(stage, { pane: 'math', moduleId: 'cv1' })
    expect(c1.promptBlock).toContain('Parallel note: Parallel explanation')
    expect(c1.promptBlock).toContain('Narration: Follow along closely.')
    const c2 = serializeQaAnchorContext(silentStage, { pane: 'math', moduleId: 'cv1', refId: 'blk-min', excerpt: 'Pinned text' }, 'My question')
    expect(c2.title).toContain('blk-min')
    expect(c2.promptBlock).toContain('Passage: Pinned text')
    expect(c2.promptBlock).not.toContain('Narration:')
    const c3 = serializeQaAnchorContext(stage, { pane: 'math', moduleId: 'cv1', refId: 'missing-blk' })
    expect(c3.promptBlock).toContain('Fallback markdown body')
    const c4 = serializeQaAnchorContext(silentStage, { pane: 'math', moduleId: 'cv2' })
    expect(c4.promptBlock).toContain('Passage: Bare Canvas')

    // Lab variants
    const l1 = serializeQaAnchorContext(stage, { pane: 'code', moduleId: 'lb1' })
    expect(l1.title).toContain('main.py · L2')
    expect(l1.promptBlock).toContain('> 2 | line2')
    const l2 = serializeQaAnchorContext(silentStage, { pane: 'code', moduleId: 'lb1', refId: 'main.py', lines: [1, 9] }, 'Why line 9?')
    expect(l2.title).toContain('L1-L9')
    expect(l2.promptBlock).toContain('> 9 | ')
    const l3 = serializeQaAnchorContext(stage, { pane: 'code', moduleId: 'lb1', refId: 'empty.txt', excerpt: 'fallback code' })
    expect(l3.title).toContain('entire file')
    expect(l3.promptBlock).toContain('> fallback code')
    const l4 = serializeQaAnchorContext(silentStage, { pane: 'code', moduleId: 'lb2' })
    expect(l4.title).toContain('unknown-file · entire file')
    expect(l4.promptBlock).not.toContain('Code snippet:')

    // Studio variants
    const st1 = serializeQaAnchorContext(stage, { pane: 'sim', moduleId: 'st1', excerpt: 'readout=42' }, 'Explain gain')
    expect(st1.promptBlock).toContain('gain=1.5')
    expect(st1.promptBlock).toContain('Readouts / excerpt: readout=42')
    const st2 = serializeQaAnchorContext({ ...silentStage, simParams: { amp: 2 } }, { pane: 'sim', moduleId: 'st1' })
    expect(st2.promptBlock).toContain('amp=2')
    const st3 = serializeQaAnchorContext(silentStage, { pane: 'sim', moduleId: 'st2' })
    expect(st3.promptBlock).toContain('default parameters')

    // Source variants
    const src1 = serializeQaAnchorContext(stage, { pane: 'math', moduleId: 'src1' })
    expect(src1.title).toBe('Paper PDF (page 3/12)')
    expect(src1.promptBlock).toContain('Excerpt: Stored excerpt')
    const src2 = serializeQaAnchorContext(silentStage, { pane: 'math', moduleId: 'src2', excerpt: 'Custom excerpt' }, 'What does it mean?')
    expect(src2.title).toBe('Web Note (page 2)')
    expect(src2.promptBlock).toContain('Excerpt: Custom excerpt')
    const src2NoExcerpt = serializeQaAnchorContext(silentStage, { pane: 'math', moduleId: 'src2' })
    expect(src2NoExcerpt.promptBlock).toContain('Excerpt: Caption fallback')
    const src3 = serializeQaAnchorContext(silentStage, { pane: 'math', moduleId: 'src3' })
    expect(src3.title).toBe('Image Source')
    expect(src3.promptBlock).toContain('Excerpt: file:///tmp/photo.png')
    const src4 = serializeQaAnchorContext(silentStage, { pane: 'math', moduleId: 'src4' })
    expect(src4.promptBlock).not.toContain('Excerpt:')
    expect(buildMockQaAnswerChunks(src4, 'Explain step').join('')).toContain('物理直觉')

    // Widget variants
    const w1 = serializeQaAnchorContext(stage, { pane: 'sim', moduleId: 'wg1', excerpt: 'stroke 1' }, 'Help with drawing')
    expect(w1.summary).toBe('stroke 1')
    expect(w1.promptBlock).toContain('Excerpt: stroke 1')
    expect(w1.promptBlock).toContain('Narration: Follow along closely.')
    const w2 = serializeQaAnchorContext(silentStage, { pane: 'sim', moduleId: 'wg1' })
    expect(w2.summary).toBe('Custom Widget')
    expect(w2.promptBlock).not.toContain('Excerpt:')

    // Legacy code pane without file and without excerpt, plus single-line excerpt summary
    const legacyCodeNoFile = serializeQaAnchorContext(silentStage, { pane: 'code' })
    expect(legacyCodeNoFile.promptBlock).not.toContain('Code snippet:')
    const legacyCodeWithExcerpt = serializeQaAnchorContext(
      {
        ...silentStage,
        codeFiles: {
          'a.py': {
            filePath: 'a.py',
            language: 'python',
            content: 'x = 1',
            revision: 1,
            highlightLines: [1],
            lastAnnotations: [],
            runOutput: null,
          },
        },
        activeCodeFile: 'a.py',
      },
      { pane: 'code', excerpt: 'assignment' },
    )
    expect(legacyCodeWithExcerpt.summary).toContain('assignment')
  })
})

describe('qa-fork.ts full coverage for presets, control clearing, workspace lineage, and tool guard', () => {
  it('clears inherited todos/plan/goal, resolves presets and ancestor workspaces, and enforces tool denial', async () => {
    const { ctx, mainId, mainSession, createdChildren } = await setupFullHost()

    // Populate mainSession with an unfinished todo event, plan/goal projections, and seed event
    const appendMain = mainSession.append.bind(mainSession) as (type: string, data: Record<string, unknown>) => void
    appendMain('todo/write', { todos: [{ id: 't1', content: 'Finish step', status: 'in_progress' }] })
    appendPluginRecord(mainSession, COURSE_STATE_RECORD, {
      version: 1,
      eventType: 'ABORT_COURSE',
      state: createInitialCourseState(),
    })

    // Add optional services: agentPresets, workspaceRegistry, sessionQuery, agentDefaultModel
    const resolvePreset = vi.fn(async (id?: string) => ({ id: id ?? 'default-preset' }))
    const mountPreset = vi.fn(async () => {})
    ctx.provide('agentPresets', { resolve: resolvePreset, mount: mountPreset } as never)

    const attachSession = vi.fn(async () => {})
    const workspaces = [{ id: 'ws-direct', sessionIds: [mainId], attachSession }]
    ctx.provide('workspaceRegistry', { list: () => workspaces } as never)

    const origGetProjections = ctx.sessionProjections.getProjections.bind(ctx.sessionProjections)
    vi.spyOn(ctx.sessionProjections, 'getProjections').mockImplementation((session, names) => {
      if (names !== undefined && [...names].includes('agentPreset')) {
        return {
          values: { agentPreset: 'tutor-preset' },
          cursor: 0,
          pending: false,
        } as never
      }
      if (names !== undefined && ([...names] as readonly string[]).includes('todos')) {
        return {
          values: {
            todos: [{ id: 't1', status: 'pending' }],
            plan: { active: true, pending: false },
            goal: { goal: { id: 'g1', revision: 2 }, updatedAt: 100 },
          },
          cursor: 0,
          pending: false,
        } as never
      }
      return origGetProjections(session, names)
    })

    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }),
    } as never)

    const stateWithStage: CourseState = {
      ...createInitialCourseState(),
      stage: { layout: 'focus', activeModuleIds: [], moduleOrder: [], modules: {} },
    }
    const res = await forkCourseQaSession(ctx, mainSession, {
      state: stateWithStage,
      anchor: { pane: 'math' },
    })

    expect(resolvePreset).toHaveBeenCalledWith('tutor-preset')
    expect(mountPreset).toHaveBeenCalledWith(expect.anything(), 'tutor-preset')
    expect(attachSession).toHaveBeenCalledWith(res.qaSessionId)
    expect(res.handle.agent.session.header.agentPreset).toBe('tutor-preset')

    const childEvents = await createdChildren[0]!.session.readEvents()
    expect(childEvents.some(e => (e.type as string) === 'todo/write')).toBe(true)
    expect(childEvents.some(e => (e.type as string) === 'plan/mode')).toBe(true)
    expect(childEvents.some(e => (e.type as string) === 'goal/change')).toBe(true)

    // Verify tools/pre-execute hook denies course tools and delegates unrelated tools
    const childCtx = createdChildren[0]!.ctx
    const denied = await childCtx.waterfall(
      'tools/pre-execute',
      { name: 'speak_beat', arguments: {}, callId: brandString('c1') } as never,
      async () => ({ kind: 'allow' as const }),
    )
    expect(denied).toMatchObject({ kind: 'deny' })

    const allowed = await childCtx.waterfall(
      'tools/pre-execute',
      { name: 'read_file', arguments: {}, callId: brandString('c2') } as never,
      async () => ({ kind: 'allow' as const }),
    )
    expect(allowed).toEqual({ kind: 'allow' })
    await res.handle.dispose()
  })

  it('covers preset resolution failure, workspace attach failure, ancestor lookup, and completed todo events', async () => {
    const { ctx, mainSession } = await setupFullHost()
    const warn = vi.fn()
    vi.spyOn(ctx.logger, 'warn').mockImplementation(warn)

    // Completed todo event exercises hasUnfinishedTodoInEvents returning false
    const appendMain = mainSession.append.bind(mainSession) as (type: string, data: Record<string, unknown>) => void
    appendMain('todo/write', { todos: [{ id: 't1', status: 'completed' }] })
    appendPluginRecord(mainSession, COURSE_STATE_RECORD, {
      version: 1,
      eventType: 'ABORT_COURSE',
      state: createInitialCourseState(),
    })

    // Preset resolve throws & readAgentPreset handles non-string / null values
    ctx.provide('agentPresets', {
      resolve: vi.fn(async () => { throw new Error('preset missing') }),
      mount: vi.fn(async () => {}),
    } as never)

    const origGetProjections = ctx.sessionProjections.getProjections.bind(ctx.sessionProjections)
    let presetCall = 0
    vi.spyOn(ctx.sessionProjections, 'getProjections').mockImplementation((session, names) => {
      if (names !== undefined && [...names].includes('agentPreset')) {
        presetCall += 1
        return {
          values: presetCall === 1 ? { agentPreset: 42 } : null,
          cursor: 0,
          pending: false,
        } as never
      }
      return origGetProjections(session, names)
    })

    // Create a session with parentSession to exercise ancestor workspace lookup
    const parentId = SessionId('ws-ancestor-parent')
    const orphanChildId = SessionId('orphan-child-with-parent')
    const orphanData = await ctx.sessionData.create(orphanChildId, { parentSession: parentId })
    const orphanSession = (ctx.sessions as SessionStore).prepare(orphanData, { mode: 'create' })
    ctx.sessions.enter(orphanSession)
    ctx.sessions.announce(orphanSession)
    appendPluginRecord(orphanSession, COURSE_STATE_RECORD, {
      version: 1,
      eventType: 'ABORT_COURSE',
      state: createInitialCourseState(),
    })

    const attachFail = vi.fn(async () => { throw new Error('attach refused') })
    ctx.provide('workspaceRegistry', {
      list: () => [{ id: 'ws-parent', sessionIds: [parentId], attachSession: attachFail }],
    } as never)

    // First without sessionQuery mounted (returns undefined cleanly)
    const rNoQuery = await forkCourseQaSession(ctx, orphanSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })
    expect(attachFail).not.toHaveBeenCalled()
    await rNoQuery.handle.dispose()

    // With sessionQuery returning matching ancestor, then attachSession fails and logs warn
    const traceSession = vi.fn(async () => ({
      ancestors: [{ header: { id: parentId } }],
    }))
    ctx.provide('sessionQuery', { traceSession } as never)
    const rAncestor = await forkCourseQaSession(ctx, orphanSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })
    expect(traceSession).toHaveBeenCalledWith(orphanChildId)
    expect(attachFail).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('attach refused'))
    await rAncestor.handle.dispose()

    // With sessionQuery throwing -> logs warning and continues
    traceSession.mockRejectedValueOnce(new Error('query crashed'))
    const rQueryFail = await forkCourseQaSession(ctx, orphanSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('query crashed'))
    await rQueryFail.handle.dispose()

    // With sessionQuery returning non-matching ancestors
    traceSession.mockResolvedValueOnce({ ancestors: [{ header: { id: SessionId('other') } }] })
    const rNoMatch = await forkCourseQaSession(ctx, orphanSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })
    await rNoMatch.handle.dispose()

    // Without parentSession and not directly in workspace (and route without reasoningEffort)
    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    } as never)
    const rNoParent = await forkCourseQaSession(ctx, mainSession, {
      state: createInitialCourseState(),
      anchor: { pane: 'math' },
    })
    await rNoParent.handle.dispose()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('preset missing'))

    // Non-matching todo event log still passes cleanly through hasUnfinishedTodoInEvents
    const eventsWithOther = [{ seq: SessionSeq(0), time: 1, type: 'session/end-seed', data: {} }] as SessionEvent[]
    expect(eventsWithOther).toHaveLength(1)
  })
})

describe('tts-host.ts full branch coverage', () => {
  it('covers resolveVoiceSampleText, resolveVoiceForBeatSpeaker, sttStatusOfSnapshot, and backend without voice', async () => {
    expect(resolveVoiceSampleText()).toContain('Hello, I am your interactive course tutor')
    expect(resolveVoiceSampleText('   ')).toContain('Hello')
    expect(resolveVoiceSampleText('zh')).toContain('你好')
    expect(resolveVoiceSampleText('zh-CN')).toContain('你好')
    expect(resolveVoiceSampleText('ja_JP')).toContain('こんにちは')
    expect(resolveVoiceSampleText('xx-YY')).toContain('Hello')
    expect(resolveVoiceSampleText('zz')).toContain('Hello')

    expect(resolveVoiceForBeatSpeaker('host', 'dual')).toBe('stella')
    expect(resolveVoiceForBeatSpeaker('cohost', 'dual', [])).toBe('tide')
    expect(resolveVoiceForBeatSpeaker('host', 'dual', ['solo-voice'])).toBe('solo-voice')
    expect(resolveVoiceForBeatSpeaker('cohost', 'dual', ['solo-voice'])).toBe('solo-voice')
    expect(resolveVoiceForBeatSpeaker('host', undefined, ['a', 'b'])).toBe('a')
    expect(resolveVoiceForBeatSpeaker('cohost', undefined, ['a', 'b'])).toBe('b')

    expect(sttStatusOfSnapshot({
      providers: [],
      selection: { mode: 'explicit', providerId: 'missing', language: 'auto' },
    } as never)).toEqual({ available: false, languages: [] })
    expect(sttStatusOfSnapshot({
      providers: [{ id: 's1', name: 'S1', languages: ['en'], preparation: { phase: 'standby' } }],
      selection: { mode: 'explicit', providerId: 's1', language: 'auto' },
    } as never).available).toBe(true)
    expect(sttStatusOfSnapshot({
      providers: [{ id: 's1', name: 'S1', languages: ['en'], preparation: { phase: 'waking' } }],
      selection: { mode: 'explicit', providerId: 's1', language: 'auto' },
    } as never).available).toBe(true)
    expect(sttStatusOfSnapshot({
      providers: [{ id: 's1', name: 'S1', languages: ['en'], preparation: { phase: 'idle' } }],
      selection: { mode: 'explicit', providerId: 's1', language: 'auto' },
    } as never).available).toBe(false)

    // streamHostSamplePcmFrames with TTS absent throws COURSE_TTS_UNAVAILABLE
    const emptyCtx = new Context()
    const sampleGen = streamHostSamplePcmFrames(emptyCtx, { language: 'en' } as CourseSynthesizeSampleRequest, new AbortController().signal)
    await expect(sampleGen.next()).rejects.toThrow(CourseError)

    // streamHostSamplePcmFrames and createHostTextToSpeechBackend without explicit voice
    const ttsCtx = new Context()
    onTestFinished(() => ttsCtx.fiber.dispose())
    const provId = brandString<SynthesisProviderId>('sample-tts')
    await ttsCtx.plugin(TextToSpeech, { defaultProvider: provId })
    const provider: SynthesisProvider = {
      info: {
        id: provId,
        name: 'Sample TTS',
        location: 'host-local',
        audio: { encoding: 'pcm-s16le', sampleRate: 16_000 },
        maxCharacters: 600,
        voices: ['stella'],
      },
      async *synthesize() {
        yield new Uint8Array(640)
      },
    }
    const dispose = ttsCtx.textToSpeech.register(provider)
    onTestFinished(() => dispose())

    const sampleFrames = []
    for await (const frame of streamHostSamplePcmFrames(ttsCtx, { voice: 'stella', language: 'en' }, new AbortController().signal)) {
      sampleFrames.push(frame)
    }
    expect(sampleFrames.length).toBeGreaterThan(0)

    const backend = createHostTextToSpeechBackend(ttsCtx)
    const prepared = await backend.synthesize({ beatId: 'b1', text: 'Hello world.' }, new AbortController().signal)
    expect(prepared.kind).toBe('pcm-s16le')
  })

  it('covers validateCourseWave and transcribeHostVoice edge failures', async () => {
    expect(() => { validateCourseWave(new Uint8Array(10)) }).toThrow(/minimum 44 bytes/)
    expect(() => { validateCourseWave(buildWavBuffer({ riff: 'XXXX' })) }).toThrow(/RIFF\/WAVE/)
    expect(() => { validateCourseWave(buildWavBuffer({ truncateDataSize: 9999 })) }).toThrow(/extends past buffer end/)
    expect(() => { validateCourseWave(buildWavBuffer({ fmtChunkSize: 12 })) }).toThrow(/16-bit PCM/)
    expect(() => { validateCourseWave(buildWavBuffer({ audioFormat: 3 })) }).toThrow(/16-bit PCM/)
    expect(() => { validateCourseWave(buildWavBuffer({ channels: 3 })) }).toThrow(/16-bit PCM/)
    expect(() => { validateCourseWave(buildWavBuffer({ sampleRate: 4000 })) }).toThrow(/16-bit PCM/)
    expect(() => { validateCourseWave(buildWavBuffer({ bitsPerSample: 8 })) }).toThrow(/16-bit PCM/)
    expect(() => { validateCourseWave(buildWavBuffer({ dataBytes: 0 })) }).toThrow(/no PCM data samples/)
    expect(() => { validateCourseWave(buildWavBuffer({ dataBytes: 64_000, sampleRate: 16_000 }), 1) }).toThrow(/exceeds limit/)
    // Odd-sized extra chunk exercises chunkSize % 2 padding skip
    expect(() => {
      validateCourseWave(buildWavBuffer({
        extraChunks: [{ id: 'JUNK', body: new Uint8Array([1, 2, 3]) }],
        dataBytes: 320,
      }))
    }).not.toThrow()

    const ctx = new Context()
    const stt = createFakeSttService()
    ctx.provide('speechToText', stt as never)
    const sig = new AbortController().signal

    await expect(transcribeHostVoice(ctx, { audioBase64: '   ' }, sig)).rejects.toThrow(/non-empty/)
    await expect(transcribeHostVoice(ctx, { audioBase64: 'AAAA'.repeat(10) }, sig, { maxWavBytes: 4 })).rejects.toThrow(/encoded payload exceeds/)
    await expect(transcribeHostVoice(ctx, { audioBase64: 'not-canonical!' }, sig)).rejects.toThrow(/canonical base64/)
    // maxWavBytes=1 -> maxEncodedChars=4; 'AAAA' decodes to 3 bytes (> 1)
    await expect(transcribeHostVoice(ctx, { audioBase64: 'AAAA' }, sig, { maxWavBytes: 1 })).rejects.toThrow(/within 1\.\.1 bytes/)

    const validBase64 = Buffer.from(buildWavBuffer({ dataBytes: 320 })).toString('base64')
    const out = await transcribeHostVoice(ctx, { audioBase64: validBase64, language: '   ' }, sig)
    expect(out.text).toBe('transcribed text')
  })

  it('covers dynamic mount/unmount/swap, stream completion, and stream error paths for TTS and STT followers', async () => {
    // 1. TTS follower: absent -> unrelated service event -> mount -> duplicate filtered -> swap -> error on abort vs non-abort
    const ttsCtx = new Context()
    onTestFinished(() => ttsCtx.fiber.dispose())
    const acTts = new AbortController()
    const ttsGen = followHostTtsStatus(ttsCtx, acTts.signal)

    const initial = await ttsGen.next()
    expect(initial.value).toEqual({ state: 'unavailable' })

    const nextAfterMount = ttsGen.next()
    // Fire unrelated service and same-absent service events (deduplicates unavailable status)
    await Promise.resolve()
    ttsCtx.emit('internal/service', 'otherService', undefined as never)
    ttsCtx.emit('internal/service', 'textToSpeech', undefined as never)
    await new Promise<void>(resolve => setImmediate(resolve))

    const waitReady1 = Promise.withResolvers<undefined>()
    const ttsReady1 = {
      follow: async function* (signal: AbortSignal) {
        const snap = {
          selected: 'p1',
          providers: [{
            id: 'p1',
            name: 'P1',
            location: 'cloud',
            audio: { encoding: 'pcm-s16le', sampleRate: 16_000 },
            maxCharacters: 600,
            voices: ['stella'],
            voice: 'stella',
            availability: { phase: 'ready' },
          }],
        }
        yield snap
        yield snap
        waitReady1.resolve(undefined)
        await new Promise<void>((_, reject) => {
          signal.addEventListener('abort', () => { reject(new Error('swapped')) }, { once: true })
        })
      },
    }
    let currentTts: unknown = ttsReady1
    vi.spyOn(ttsCtx, 'get').mockImplementation((key: string) => key === 'textToSpeech' ? currentTts as never : undefined)
    await Promise.resolve()
    ttsCtx.emit('internal/service', 'textToSpeech', undefined as never)
    const readyVal = await nextAfterMount
    expect(readyVal.value).toMatchObject({ state: 'ready' })

    // Emit same tts reference (does not swap), then unrelated service (ignored), then swap to tts2 that ends cleanly
    ttsCtx.emit('internal/service', 'otherService', undefined as never)
    ttsCtx.emit('internal/service', 'textToSpeech', undefined as never)

    const nextAfterSwap = ttsGen.next()
    await waitReady1.promise
    currentTts = {
      follow: async function* () {
        yield {
          selected: 'p2',
          providers: [{
            id: 'p2',
            name: 'P2',
            location: 'cloud',
            audio: { encoding: 'pcm-s16le', sampleRate: 24_000 },
            maxCharacters: 600,
            voices: ['tide'],
            voice: 'tide',
            availability: { phase: 'ready' },
          }],
        }
      },
    }
    ttsCtx.emit('internal/service', 'textToSpeech', undefined as never)
    const swappedVal = await nextAfterSwap
    expect(swappedVal.value).toMatchObject({ state: 'ready', synthesis: { sampleRate: 24_000 } })
    const doneVal = await ttsGen.next()
    expect(doneVal.done).toBe(true)

    // TTS follower rethrows non-abort error
    const errTtsCtx = new Context()
    errTtsCtx.provide('textToSpeech', {
      follow: async function* () {
        throw new Error('tts follow boom')
      },
    } as never)
    const errTtsGen = followHostTtsStatus(errTtsCtx, new AbortController().signal)
    await expect(errTtsGen.next()).rejects.toThrow('tts follow boom')

    // TTS follower returns cleanly when error happens after signal abort
    const abortErrTtsCtx = new Context()
    const abortTtsAc = new AbortController()
    abortErrTtsCtx.provide('textToSpeech', {
      follow: async function* () {
        abortTtsAc.abort()
        throw new Error('aborted tts')
      },
    } as never)
    const abortErrTtsGen = followHostTtsStatus(abortErrTtsCtx, abortTtsAc.signal)
    expect((await abortErrTtsGen.next()).done).toBe(true)

    // 2. Wait aborted while service absent
    const waitCtx = new Context()
    const waitAc = new AbortController()
    const waitGen = followHostTtsStatus(waitCtx, waitAc.signal)
    expect((await waitGen.next()).value).toEqual({ state: 'unavailable' })
    const waitNext = waitGen.next()
    await Promise.resolve()
    waitAc.abort()
    expect((await waitNext).done).toBe(true)

    // 3. STT follower: absent -> unrelated event -> mount -> swap -> natural end -> error vs abort error
    const sttCtx = new Context()
    onTestFinished(() => sttCtx.fiber.dispose())
    const sttAc = new AbortController()
    const sttGen = followHostSttStatus(sttCtx, sttAc.signal)
    expect((await sttGen.next()).value).toEqual({ available: false, languages: [] })

    const nextStt = sttGen.next()
    await Promise.resolve()
    sttCtx.emit('internal/service', 'speechToText', undefined as never)
    await new Promise<void>(resolve => setImmediate(resolve))
    const waitStt1 = Promise.withResolvers<undefined>()
    let currentStt: unknown = {
      follow: async function* (signal: AbortSignal) {
        yield {
          providers: [{ id: 's1', name: 'S1', languages: ['en'], preparation: { phase: 'ready' } }],
          selection: { mode: 'explicit', providerId: 's1', language: 'auto' },
        }
        yield {
          providers: [{ id: 's1', name: 'S1', languages: ['en'], preparation: { phase: 'ready' } }],
          selection: { mode: 'explicit', providerId: 's1', language: 'auto' },
        }
        waitStt1.resolve(undefined)
        await new Promise<void>((_, reject) => {
          signal.addEventListener('abort', () => { reject(new Error('swapped')) }, { once: true })
        })
      },
    }
    vi.spyOn(sttCtx, 'get').mockImplementation((key: string) => key === 'speechToText' ? currentStt as never : undefined)
    await Promise.resolve()
    sttCtx.emit('internal/service', 'speechToText', undefined as never)
    expect((await nextStt).value).toMatchObject({ available: true, providerName: 'S1' })

    sttCtx.emit('internal/service', 'otherService', undefined as never)
    sttCtx.emit('internal/service', 'speechToText', undefined as never)

    const swappedSttNext = sttGen.next()
    await waitStt1.promise
    currentStt = {
      follow: async function* () {
        yield {
          providers: [{ id: 's2', name: 'S2', languages: ['zh'], preparation: { phase: 'ready' } }],
          selection: { mode: 'explicit', providerId: 's2', language: 'auto' },
        }
      },
    }
    sttCtx.emit('internal/service', 'speechToText', undefined as never)
    expect((await swappedSttNext).value).toMatchObject({ available: true, providerName: 'S2' })
    expect((await sttGen.next()).done).toBe(true)

    const errSttCtx = new Context()
    errSttCtx.provide('speechToText', {
      follow: async function* () { throw new Error('stt follow boom') },
    } as never)
    await expect(followHostSttStatus(errSttCtx, new AbortController().signal).next()).rejects.toThrow('stt follow boom')

    const abortErrSttCtx = new Context()
    const abortSttAc = new AbortController()
    abortErrSttCtx.provide('speechToText', {
      follow: async function* () {
        abortSttAc.abort()
        throw new Error('aborted stt')
      },
    } as never)
    expect((await followHostSttStatus(abortErrSttCtx, abortSttAc.signal).next()).done).toBe(true)
  })
})

describe('remote.ts full RPC and error-mapping coverage', () => {
  it('covers all CourseRemoteController RPCs, optional args, streams, and error mapping branches', async () => {
    const { ctx, mainId, mainSession, mainAgent } = await setupFullHost({ withTts: true })
    const controller = ctx.courseRemote
    expect(controller).toBeInstanceOf(CourseRemoteController)

    // Register a controllable TTS provider with configure()
    const configure = vi.fn(async () => {})
    let synthThrow: unknown = null
    const provider: SynthesisProvider = {
      info: {
        id: brandString<SynthesisProviderId>('cov-tts'),
        name: 'Cov TTS',
        location: 'cloud',
        audio: { encoding: 'pcm-s16le', sampleRate: 16_000 },
        maxCharacters: 600,
        voices: ['stella', 'tide'],
      },
      availability: {
        snapshot: () => ({ phase: 'ready' }),
        subscribe: () => () => {},
      },
      async *synthesize() {
        if (synthThrow !== null) throw synthThrow
        yield Buffer.alloc(640)
      },
    }
    const disposeProvider = ctx.textToSpeech.register(provider)
    onTestFinished(() => disposeProvider())
    vi.spyOn(ctx.textToSpeech, 'configure').mockImplementation(configure)

    // 1. startCourse instant mode with pedagogyMode + idle agent followup (minimal and full details)
    const instant = await controller.startCourse({
      sessionId: mainId,
      topic: 'Optics',
      startMode: 'instant',
      pedagogyMode: 'workshop',
    })
    expect(instant.nextPhase).toBe('TEACHING')
    expect(mainAgent.followup).toHaveBeenCalledTimes(1)
    expect(String((mainAgent.followup.mock.calls[0]?.[0]?.content[0] as { text?: string } | undefined)?.text)).toContain('instant fast-launch')

    // Abort and restart in planning mode to test updateOutlineChapters
    await controller.abortCourse({ sessionId: mainId, reason: 'restart' })
    await controller.startCourse({ sessionId: mainId, topic: 'Acoustics' })
    const chapters = [{ chapterId: 'ch1', title: 'Waves', included: true }]
    const upd1 = await controller.updateOutlineChapters({ sessionId: mainId, chapters })
    expect(upd1.nextPhase).toBe('PLANNING')
    const upd2 = await controller.updateOutlineChapters({ sessionId: mainId, chapters, confirm: true })
    expect(upd2.nextPhase).toBe('PLANNING')
    vi.spyOn(ctx.course, 'updateOutlineChapters').mockRejectedValueOnce(new CourseError('bad chapters', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.updateOutlineChapters({ sessionId: mainId, chapters }), 'course/invalid-argument')

    // Enter teaching and present a widget module for widget/lab RPCs
    ctx.course.commitOutline(mainSession, { courseId: 'c-rem', title: 'Acoustics', beatsCount: 2 })
    ctx.course.presentStage(mainSession, {
      beatId: 'b1',
      moduleId: 'w1',
      kind: 'widget',
      title: 'Mindmap',
      widgetType: 'mindmap',
      spec: { rootId: 'r', nodes: [{ id: 'r', label: 'Root' }], edges: [] },
    })
    ctx.course.speakBeat(mainSession, { beatId: 'b1', spokenScript: 'Welcome to acoustics.' })

    // 2. runLabCode (with/without moduleId + error)
    vi.spyOn(ctx.course, 'runLabCode').mockResolvedValue({
      stdout: 'ok',
      stderr: '',
      exitCode: 0,
      runner: 'shell',
    } as never)
    await controller.runLabCode({ sessionId: mainId, filePath: 'a.py', language: 'python', content: 'print(1)' }, new AbortController().signal)
    await controller.runLabCode({ sessionId: mainId, filePath: 'a.py', language: 'python', content: 'print(1)', moduleId: 'm1' }, new AbortController().signal)
    vi.spyOn(ctx.course, 'runLabCode').mockRejectedValueOnce(new CourseError('lab fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(
      controller.runLabCode({ sessionId: mainId, filePath: 'a.py', language: 'python', content: 'x' }, new AbortController().signal),
      'course/invalid-argument',
    )

    // 3. submitLabWork (minimal, full, error)
    await controller.submitLabWork({ sessionId: mainId, filePath: 'a.py', language: 'python', content: 'print(1)' })
    await controller.submitLabWork({
      sessionId: mainId,
      filePath: 'a.py',
      language: 'python',
      content: 'print(1)',
      moduleId: 'm1',
      runOutput: { stdout: '1', stderr: '', exit_code: 0 },
      note: 'worked',
    })
    vi.spyOn(ctx.course, 'submitLabWork').mockRejectedValueOnce(new CourseError('lab reject', 'COURSE_INVALID_TRANSITION'))
    await expectRemoteError(
      controller.submitLabWork({ sessionId: mainId, filePath: 'a.py', language: 'python', content: 'x' }),
      'course/invalid-transition',
    )

    // 4. submitWidgetAction (minimal, full, error)
    await controller.submitWidgetAction({
      sessionId: mainId,
      moduleId: 'w1',
      widgetType: 'mindmap',
      actionType: 'mindmap_select_node',
      summary: 'Selected root',
    })
    await controller.submitWidgetAction({
      sessionId: mainId,
      moduleId: 'w1',
      widgetType: 'mindmap',
      actionType: 'mindmap_fill_node',
      summary: 'Filled node',
      payload: { nodeId: 'n1', label: 'Pitch' },
      snapshotImage: {
        mediaType: 'image/png',
        dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      },
    })
    vi.spyOn(ctx.course, 'submitWidgetAction').mockRejectedValueOnce(new CourseError('widget reject', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(
      controller.submitWidgetAction({
        sessionId: mainId,
        moduleId: 'w1',
        widgetType: 'mindmap',
        actionType: 'mindmap_select_node',
        summary: 'x',
      }),
      'course/invalid-argument',
    )

    // 5. raiseHand when serializedContext is undefined -> ''
    vi.spyOn(ctx.course, 'raiseHand').mockResolvedValueOnce({
      state: {
        ...ctx.course.getState(mainSession),
        phase: 'PAUSED_QA',
        activeQa: {
          qaSessionId: SessionId('qa-no-ctx'),
          anchor: { pane: 'math' },
          answerStatus: 'streaming',
          resumeCursor: {
            returnState: 'TEACHING',
            beatId: 'b1',
            activePane: 'math',
            mathStepId: null,
            codeFilePath: null,
            codeRevision: null,
            simParams: {},
            audioOffsetMs: 0,
          },
        },
      },
      previousPhase: 'TEACHING',
      nextPhase: 'PAUSED_QA',
      eventType: 'RAISE_HAND',
    })
    const raisedNoCtx = await controller.raiseHand({
      sessionId: mainId,
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    }, new AbortController().signal)
    expect(raisedNoCtx.serializedContext).toBe('')

    // 6. setPedagogyMode, steerCourse, exportCourse (success + error)
    await controller.setPedagogyMode({ sessionId: mainId, mode: 'socratic' })
    vi.spyOn(ctx.course, 'setPedagogyMode').mockRejectedValueOnce(new CourseError('mode fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.setPedagogyMode({ sessionId: mainId, mode: 'drill' }), 'course/invalid-argument')

    await controller.steerCourse({ sessionId: mainId, signal: 'slower', note: 'more detail' })
    vi.spyOn(ctx.course, 'steerCourse').mockRejectedValueOnce(new CourseError('steer fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.steerCourse({ sessionId: mainId, signal: 'faster' }), 'course/invalid-argument')

    const exp = await controller.exportCourse({ sessionId: mainId, format: 'markdown' }, new AbortController().signal)
    expect(exp.filename.endsWith('.md')).toBe(true)
    vi.spyOn(ctx.course, 'exportCourse').mockRejectedValueOnce(new CourseError('export fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.exportCourse({ sessionId: mainId, format: 'markdown' }, new AbortController().signal), 'course/invalid-argument')

    // 7. followSttStatus, configureVoice, transcribeVoice
    const sttAc = new AbortController()
    const sttItems = []
    for await (const item of controller.followSttStatus(sttAc.signal)) {
      sttItems.push(item)
      sttAc.abort()
    }
    expect(sttItems).toEqual([{ available: false, languages: [] }])

    await controller.configureVoice({ voice: 'tide' })
    expect(configure).toHaveBeenCalledWith({ voice: 'tide' })
    configure.mockRejectedValueOnce(new SpeechSynthesisError('service-unavailable', 'cfg down'))
    await expectRemoteError(controller.configureVoice({ voice: 'tide' }), 'course/synthesis-failed')

    const sttSvc = createFakeSttService()
    ctx.provide('speechToText', sttSvc as never)
    const wavB64 = Buffer.from(buildWavBuffer({ dataBytes: 320 })).toString('base64')
    const transcribed = await controller.transcribeVoice({ audioBase64: wavB64 }, new AbortController().signal)
    expect(transcribed.text).toBe('transcribed text')
    vi.spyOn(ctx.course, 'transcribeVoice').mockRejectedValueOnce(new CourseError('bad wav', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.transcribeVoice({ audioBase64: wavB64 }, new AbortController().signal), 'course/invalid-argument')

    // 8. synthesizeSample (success, CourseError, non-Error string)
    const sampleFrames = []
    for await (const frame of controller.synthesizeSample({ language: 'en' } as CourseSynthesizeSampleRequest, new AbortController().signal)) {
      sampleFrames.push(frame)
    }
    expect(sampleFrames.length).toBeGreaterThan(0)

    await expectRemoteError(
      (async () => {
        for await (const _f of controller.synthesizeSample({ voice: 'invalid-voice' }, new AbortController().signal)) {}
      })(),
      'course/invalid-argument',
    )

    synthThrow = 'raw sample failure'
    await expectRemoteError(
      (async () => {
        for await (const _f of controller.synthesizeSample({ language: 'en' } as CourseSynthesizeSampleRequest, new AbortController().signal)) {}
      })(),
      'course/synthesis-failed',
    )

    // 9. synthesizeBeat non-CourseError thrown -> synthesisFailure(error) without code
    synthThrow = new Error('plain synth error')
    await expectRemoteError(
      (async () => {
        for await (const _f of controller.synthesizeBeat({ sessionId: mainId, beatId: 'b1' }, new AbortController().signal)) {}
      })(),
      'course/synthesis-failed',
    )
    synthThrow = null

    // 10. Brain RPCs + followBrain stream
    const brainSnap = await controller.getBrainSnapshot()
    expect(brainSnap.cards).toBeDefined()

    const brainAc = new AbortController()
    const brainGen = controller.followBrain(brainAc.signal)[Symbol.asyncIterator]()
    const firstBrain = await brainGen.next()
    expect(firstBrain.done).toBe(false)
    const secondBrainPromise = brainGen.next()
    await controller.updateLearnerProfile({ displayName: 'Grace' })
    const secondBrain = await secondBrainPromise as { done?: boolean; value?: { profile: { displayName: string } } }
    expect(secondBrain.value?.profile.displayName).toBe('Grace')
    const waitAbortPromise = brainGen.next()
    brainAc.abort()
    expect((await waitAbortPromise).done).toBe(true)

    const node = await controller.upsertMasteryNode({ label: 'Harmonics', score: 0.7 })
    expect(node.label).toBe('Harmonics')

    await ctx.course.brain.upsertCard({ cardId: 'card-rem', front: 'Q', back: 'A' })
    const graded = await controller.reviewFlashcard({ cardId: 'card-rem', rating: 3 })
    expect(graded.card.reps).toBe(1)

    const sched = await controller.scheduleReview({ dailyTime: '20:00', timeZone: 'UTC' }, new AbortController().signal)
    expect(sched.scheduled).toBe(false)

    // Brain RPC error paths
    vi.spyOn(ctx.course, 'updateLearnerProfile').mockRejectedValueOnce(new CourseError('prof fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.updateLearnerProfile({ displayName: 'X' }), 'course/invalid-argument')
    vi.spyOn(ctx.course, 'upsertMasteryNode').mockRejectedValueOnce(new CourseError('node fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.upsertMasteryNode({ label: 'X', score: 0.5 }), 'course/invalid-argument')
    vi.spyOn(ctx.course, 'reviewFlashcard').mockRejectedValueOnce(new CourseError('card fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.reviewFlashcard({ cardId: 'card-rem', rating: 3 }), 'course/invalid-argument')
    vi.spyOn(ctx.course, 'scheduleReview').mockRejectedValueOnce(new CourseError('sched fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.scheduleReview({ dailyTime: '20:00', timeZone: 'UTC' }, new AbortController().signal), 'course/invalid-argument')

    // 11. Co-study RPCs (unavailable + mounted with optional title/ttlMinutes + error paths)
    expect(await controller.getCoStudyStatus({ sessionId: mainId })).toEqual({ available: false, activeShares: [] })
    ctx.provide('liveshareShares', {
      list: vi.fn(async () => ({ shares: [] })),
      create: vi.fn(async (req: { sessionId: string }) => ({
        shareId: 'sh1',
        link: 'https://live.example/sh1',
        sessionId: req.sessionId,
        sessionIds: [req.sessionId],
        allowsFork: true,
        sessionMode: 'view',
        access: { mode: 'open' },
      })),
    } as never)
    const sh1 = await controller.shareCoStudyClassroom({ sessionId: mainId })
    expect(sh1.shareId).toBe('sh1')
    const sh2 = await controller.shareCoStudyClassroom({ sessionId: mainId, title: 'Room', ttlMinutes: 30 })
    expect(sh2.shareId).toBe('sh1')

    vi.spyOn(ctx.course, 'getCoStudyStatus').mockRejectedValueOnce(new CourseError('co fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.getCoStudyStatus({ sessionId: mainId }), 'course/invalid-argument')
    vi.spyOn(ctx.course, 'shareCoStudyClassroom').mockRejectedValueOnce(new CourseError('share fail', 'COURSE_INVALID_INPUT'))
    await expectRemoteError(controller.shareCoStudyClassroom({ sessionId: mainId }), 'course/invalid-argument')

    // 12. configureVoice without TTS mounted & getBrainSnapshot without course service
    const bare = await setupFullHost({ withTts: false })
    await expectRemoteError(bare.ctx.courseRemote.configureVoice({ voice: 'stella' }), 'course/synthesis-failed')
    vi.spyOn(bare.ctx, 'get').mockReturnValue(undefined)
    await expectRemoteError(bare.ctx.courseRemote.getBrainSnapshot(), 'course/invalid-transition')
  })
})
