/**
 * Phase D Host tests covering:
 * - Dual-voice speaker routing (`resolveVoiceForBeatSpeaker`, `host`/`cohost`/`character_a`/`character_b`)
 * - 8 Pedagogy Modes (`SET_PEDAGOGY_MODE` + prompt guidance injection)
 * - Ambient mid-lesson steering (`STEER_COURSE` + prompt cue injection + cap at 12 entries)
 * - 3-level progressive checkpoint hints validation & persistence
 * - Host `ctx.speechToText` observation (`followHostSttStatus`) and WAV transcription (`transcribeHostVoice`)
 * - Take-away exports (`markdown`, `anki_csv`, `offline_html` XSS-safe self-contained pack)
 * - `CourseRemoteController` Phase D RPCs (`setPedagogyMode`, `steerCourse`, `exportCourse`,
 *   `transcribeVoice`, `synthesizeBeat` dual-voice)
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { buildCourseExportArtifact } from '../src/export.ts'
import { CourseService } from '../src/index.ts'
import { followHostSttStatus } from '../src/tts-host.ts'
import { buildCourseFlashcardsWidgetSpec, exportCourseAnkiCsv, exportCourseMarkdown, exportCourseOfflineHtml, extractCourseFlashcards, synthesizeCourseMindmapSpec } from '../src/export.ts'
import { CourseRemoteController } from '../src/remote.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import { renderCoursePhasePrompt } from '../src/prompts.ts'
import { resolveVoiceForBeatSpeaker, transcribeHostVoice } from '../src/tts-host.ts'
import type { CourseState } from '../src/types.ts'

describe('Phase D Host — dual-voice routing, pedagogy modes, steering, hints, STT, exports', () => {
  it('routes dual-voice beat speakers cleanly between stella and tide', () => {
    const voices = ['stella', 'tide']
    expect(resolveVoiceForBeatSpeaker('host', 'dual', voices)).toBe('stella')
    expect(resolveVoiceForBeatSpeaker('cohost', 'dual', voices)).toBe('tide')
    expect(resolveVoiceForBeatSpeaker('character_a', 'dual', voices)).toBe('stella')
    expect(resolveVoiceForBeatSpeaker('character_b', 'dual', voices)).toBe('tide')
    expect(resolveVoiceForBeatSpeaker(undefined, 'dual', voices)).toBe('stella')
    // Explicit single voice overrides dual alternation
    expect(resolveVoiceForBeatSpeaker('cohost', 'stella', voices)).toBe('stella')
    expect(resolveVoiceForBeatSpeaker('host', 'tide', voices)).toBe('tide')
    // Default omitted voice respects speaker role
    expect(resolveVoiceForBeatSpeaker('cohost', undefined, voices)).toBe('tide')
    expect(resolveVoiceForBeatSpeaker(undefined, undefined, voices)).toBeUndefined()
  })

  it('transitions pedagogy modes, ambient steering cues, beat speakers, and 3-level checkpoint hints', () => {
    let state = createInitialCourseState()
    state = transitionCourseState(state, {
      type: 'START_INSTANT_TEACHING',
      topic: 'Podcast on Quantum Tunneling',
      pedagogyMode: 'podcast',
    }).state
    expect(state.pedagogyMode).toBe('podcast')

    // Prompt injects podcast dual-voice directive
    const podcastPrompt = renderCoursePhasePrompt(state)
    expect(podcastPrompt).toContain('[Pedagogy Mode: podcast]')
    expect(podcastPrompt).toContain('cohost')

    // Switch pedagogy mode mid-lesson
    state = transitionCourseState(state, {
      type: 'SET_PEDAGOGY_MODE',
      mode: 'socratic',
    }).state
    expect(state.pedagogyMode).toBe('socratic')
    expect(renderCoursePhasePrompt(state)).toContain('[Pedagogy Mode: socratic]')

    // Emit dual-speaker beats
    state = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: 'Welcome to today’s discussion.',
      speaker: 'host',
    }).state
    state = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b2',
      spokenScript: 'Wait, why can a particle pass through an energy barrier?',
      speaker: 'cohost',
    }).state
    expect(state.beats[0]?.speaker).toBe('host')
    expect(state.beats[1]?.speaker).toBe('cohost')
    expect(state.beatFrames[1]?.speaker).toBe('cohost')

    // Steer course mid-lesson
    state = transitionCourseState(state, {
      type: 'STEER_COURSE',
      signal: 'analogy',
      note: 'Use a music or sports metaphor',
    }).state
    expect(state.steeringHistory).toHaveLength(1)
    expect(state.steeringHistory?.[0]?.atBeatIndex).toBe(2)
    const steeredPrompt = renderCoursePhasePrompt(state)
    expect(steeredPrompt).toContain('[Learner Steering Cue]')
    expect(steeredPrompt).toContain('Use a music or sports metaphor')

    // Progressive 3-level checkpoint hints
    state = transitionCourseState(state, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-hints',
      beatId: 'b2',
      kind: 'short_answer',
      question: 'What happens to the tunneling probability when barrier width doubles?',
      hints: [
        'Think about how the wavefunction decays inside the barrier.',
        'The decay is exponential with barrier width L.',
        'If width doubles, T scales roughly as exp(-2kL) squared.',
      ],
    }).state
    expect(state.activeCheckpoint?.hints).toHaveLength(3)

    // Rejects > 3 hints
    expect(() => transitionCourseState(
      { ...state, phase: 'TEACHING', activeCheckpoint: null },
      {
        type: 'ENTER_CHECKPOINT',
        checkpointId: 'cp-too-many',
        beatId: 'b2',
        kind: 'short_answer',
        question: 'Q',
        hints: ['h1', 'h2', 'h3', 'h4'],
      },
    )).toThrow(/at most 3/)
  })

  it('observes Host ctx.speechToText status and transcribes WAV audio safely', async () => {
    const emptyCtx = new Context()
    const statuses: unknown[] = []
    const emptyAc = new AbortController()
    for await (const s of followHostSttStatus(emptyCtx, emptyAc.signal)) {
      statuses.push(s)
      emptyAc.abort()
    }
    expect(statuses).toEqual([{ available: false, languages: [] }])

    // Construct a minimal valid 44-byte + 320-byte (10ms @ 16kHz mono PCM16) RIFF/WAVE buffer
    const buildValidWav = (dataBytes = 320): Uint8Array => {
      const buf = Buffer.alloc(44 + dataBytes)
      buf.write('RIFF', 0, 'ascii')
      buf.writeUInt32LE(36 + dataBytes, 4)
      buf.write('WAVE', 8, 'ascii')
      buf.write('fmt ', 12, 'ascii')
      buf.writeUInt32LE(16, 16)
      buf.writeUInt16LE(1, 20) // PCM
      buf.writeUInt16LE(1, 22) // mono
      buf.writeUInt32LE(16_000, 24) // sample rate
      buf.writeUInt32LE(32_000, 28) // byte rate
      buf.writeUInt16LE(2, 32) // block align
      buf.writeUInt16LE(16, 34) // bits per sample
      buf.write('data', 36, 'ascii')
      buf.writeUInt32LE(dataBytes, 40)
      return new Uint8Array(buf)
    }
    const validWavBase64 = Buffer.from(buildValidWav()).toString('base64')

    await expect(
      transcribeHostVoice(emptyCtx, { audioBase64: validWavBase64 }, new AbortController().signal),
    ).rejects.toThrow(/not mounted/)

    // Mount mock speechToText service
    const mockStt = {
      async *follow() {
        yield {
          providers: [{
            id: 'whisper-local',
            name: 'Whisper Local',
            languages: ['auto', 'zh', 'en'],
            preparation: { phase: 'ready' },
          }],
          selection: { mode: 'explicit', providerId: 'whisper-local', language: 'auto' },
        }
      },
      resolve: vi.fn((req: { audio: Uint8Array; language?: string }) => ({
        provider: { info: { id: 'whisper-local' } },
        audio: req.audio,
        language: req.language ?? 'auto',
      })),
      transcribe: vi.fn(async () => ({
        text: '请再举一个生活中的类比',
        audioSeconds: 1.8,
        inferenceSeconds: 0.25,
      })),
    }
    const ctxWithStt = new Context()
    ctxWithStt.provide('speechToText', mockStt as never)

    const observed: unknown[] = []
    const sttAc = new AbortController()
    for await (const st of followHostSttStatus(ctxWithStt, sttAc.signal)) {
      observed.push(st)
      sttAc.abort()
    }
    expect(observed).toEqual([{
      available: true,
      languages: ['auto', 'zh', 'en'],
      providerName: 'Whisper Local',
    }])

    const result = await transcribeHostVoice(
      ctxWithStt,
      { audioBase64: validWavBase64, language: 'zh' },
      new AbortController().signal,
    )
    expect(result.text).toBe('请再举一个生活中的类比')
    expect(result.audioSeconds).toBe(1.8)
    expect(mockStt.resolve).toHaveBeenCalledOnce()
  })

  it('exports Markdown notes, Anki CSV, XSS-safe offline HTML, mindmap & flashcards cleanly', () => {
    const richState: CourseState = {
      ...createInitialCourseState('Great session'),
      phase: 'TEACHING',
      pedagogyMode: 'deep_read',
      outline: {
        courseId: 'c-export',
        title: 'Quantum <script>alert(1)</script> Intro',
        topic: 'Quantum',
        targetLevel: 'beginner',
        beatsCount: 2,
        verifiedArtifacts: [],
        chapters: [
          { chapterId: 'ch1', title: 'Wave-Particle Duality', summary: 'Double slit intuition', included: true },
        ],
      },
      math: {
        steps: [{
          stepId: 's1',
          beatId: 'b1',
          latex: 'E = h\\nu',
          label: 'Planck Relation',
          displayMode: true,
          derivedFrom: [],
        }],
        highlightedStepId: 's1',
      },
      code: {
        activeFilePath: 'wave.py',
        files: {
          'wave.py': {
            filePath: 'wave.py',
            language: 'python',
            content: 'print("psi")',
            revision: 1,
            highlightLines: [1],
            lastAnnotations: [],
            runOutput: null,
          },
        },
      },
      stage: {
        layout: 'focus',
        activeModuleIds: ['c1'],
        moduleOrder: ['c1'],
        modules: {
          c1: {
            kind: 'canvas',
            moduleId: 'c1',
            beatId: 'b1',
            title: 'Key Terms',
            blocks: [{
              blockId: 'blk1',
              kind: 'prose',
              title: 'Superposition',
              content: 'A qubit spans alpha|0> + beta|1>.',
              annotations: [{
                term: 'Superposition',
                reading: 'su-per-po-si-tion',
                note: 'Linear combination of basis states before measurement.',
              }],
            }],
            highlightedBlockId: 'blk1',
            revision: 1,
          },
        },
      },
      beats: [
        { beatId: 'b1', beatSeq: 1, spokenScript: 'Today we explore wave behavior.', speechRate: 1, pauseAfterMs: 300, speaker: 'host' },
        { beatId: 'b2', beatSeq: 2, spokenScript: 'How does measurement collapse it?', speechRate: 1, pauseAfterMs: 300, speaker: 'cohost' },
      ],
    }

    const md = exportCourseMarkdown(richState)
    expect(md).toContain('Planck Relation')
    expect(md).toContain('E = h\\nu')
    expect(md).toContain('Superposition')
    expect(md).toContain('wave.py')

    const cards = extractCourseFlashcards(richState)
    expect(cards.length).toBeGreaterThanOrEqual(2)
    const deckSpec = buildCourseFlashcardsWidgetSpec(richState)
    expect(Array.isArray(deckSpec['cards'])).toBe(true)

    const csv = exportCourseAnkiCsv(richState)
    expect(csv.startsWith('\uFEFF#separator:comma\n#html:true\n#tags column:3\n')).toBe(true)
    expect(csv).toContain('Superposition')

    const html = exportCourseOfflineHtml(richState)
    expect(html.toLowerCase()).toContain('<!doctype html>')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toMatch(/https?:\/\//i)

    const mindmap = synthesizeCourseMindmapSpec(richState)
    expect(Array.isArray(mindmap['nodes'])).toBe(true)
    expect((mindmap['nodes'] as unknown[]).length).toBeGreaterThanOrEqual(3)

    const mdArtifact = buildCourseExportArtifact(richState, 'markdown')
    expect(mdArtifact.filename.endsWith('.md')).toBe(true)
    const csvArtifact = buildCourseExportArtifact(richState, 'anki_csv')
    expect(csvArtifact.filename.endsWith('.csv')).toBe(true)
    const htmlArtifact = buildCourseExportArtifact(richState, 'offline_html')
    expect(htmlArtifact.filename.endsWith('.html')).toBe(true)
  })

  it('exposes Phase D methods on CourseService and CourseRemoteController', () => {
    expect(typeof CourseService.prototype.setPedagogyMode).toBe('function')
    expect(typeof CourseService.prototype.steerCourse).toBe('function')
    expect(typeof CourseService.prototype.exportCourse).toBe('function')
    expect(typeof CourseService.prototype.transcribeVoice).toBe('function')
    expect(typeof CourseRemoteController.prototype.setPedagogyMode).toBe('function')
    expect(typeof CourseRemoteController.prototype.steerCourse).toBe('function')
    expect(typeof CourseRemoteController.prototype.exportCourse).toBe('function')
    expect(typeof CourseRemoteController.prototype.followSttStatus).toBe('function')
    expect(typeof CourseRemoteController.prototype.transcribeVoice).toBe('function')
    expect(typeof CourseRemoteController.prototype.synthesizeSample).toBe('function')
  })
})
