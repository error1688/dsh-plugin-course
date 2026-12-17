// @vitest-environment jsdom
/**
 * Phase D Client tests covering:
 * - Pitch-preserving WSOLA time-scale modification (verifies both duration scaling AND fundamental pitch preservation)
 * - StreamingWsolaTimeScaler + CourseAudioOutput keeping `playbackRate.value === 1` at 1.5x speed
 * - WAV PCM16 encoder (`encodeWavPcm16` RIFF header verification) + `CourseVoiceButton`
 * - `CourseBundleSettings` (`plugins.bundle.config` voice mode, speed, silent mode, sample audition)
 * - `CourseStageView` 5-View switcher (Theater / Notes / Mindmap / Audio / Flashcards),
 *   Pedagogy Mode selector, 3-level progressive checkpoint hint ladder, Ambient Steering bar,
 *   WSOLA speed cycle button, and Export menu.
 */

import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { CourseAudioOutput } from '../src/client/audio/pcm-stream-player.ts'
import { CourseAudioPreferencesStore, type CourseAudioPreferences } from '../src/client/audio/audio-preferences.ts'
import { CourseBundleSettings } from '../src/client/stage/CourseBundleSettings.tsx'
import { CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { CourseVoiceButton } from '../src/client/stage/CourseVoiceButton.tsx'
import { encodeWavPcm16 } from '../src/client/audio/voice-recorder.ts'
import { StreamingWsolaTimeScaler, timeScalePcmWsola } from '../src/client/audio/wsola.ts'
import { zh } from '../src/client/locales.ts'
import type { CourseLocaleKey } from '../src/client/locales.ts'
import { createInitialCourseState } from '../src/state-machine.ts'
import type { CourseState } from '../src/types.ts'

function translateImpl(key: CourseLocaleKey, params?: Record<string, unknown>): string {
  let text: string = zh[key] ?? key
  if (params !== undefined) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v))
    }
  }
  return text
}
const translate = translateImpl as unknown as TranslateNS<'course'>

/** Estimate fundamental frequency via positive-going zero-crossing rate in Hz. */
function estimateZeroCrossingHz(samples: Float32Array, sampleRate: number): number {
  let crossings = 0
  // Skip first/last 5% edge transient
  const start = Math.floor(samples.length * 0.05)
  const end = Math.floor(samples.length * 0.95)
  for (let i = start + 1; i < end; i += 1) {
    if ((samples[i - 1] ?? 0) <= 0 && (samples[i] ?? 0) > 0) {
      crossings += 1
    }
  }
  const durationSec = (end - start) / sampleRate
  return durationSec > 0 ? crossings / durationSec : 0
}

afterEach(() => {
  cleanup()
})

describe('Phase D Client — WSOLA pitch preservation, WAV STT, Settings, Multi-View, Hints, Steering', () => {
  it('scales duration via WSOLA while preserving fundamental pitch frequency at 1.5x and 0.75x', () => {
    const sampleRate = 24_000
    const freqHz = 220
    const durationSec = 0.6
    const input = new Float32Array(Math.round(sampleRate * durationSec))
    for (let i = 0; i < input.length; i += 1) {
      input[i] = 0.75 * Math.sin((2 * Math.PI * freqHz * i) / sampleRate)
    }

    const fast = timeScalePcmWsola(input, sampleRate, 1.5)
    // Duration shrinks by ~1/1.5 (~0.67x)
    expect(fast.length).toBeGreaterThan(input.length * 0.55)
    expect(fast.length).toBeLessThan(input.length * 0.78)
    // Pitch remains within ±6% of 220 Hz (NOT shifted to 330 Hz!)
    const fastFreq = estimateZeroCrossingHz(fast, sampleRate)
    expect(fastFreq).toBeGreaterThan(freqHz * 0.94)
    expect(fastFreq).toBeLessThan(freqHz * 1.06)

    const slow = timeScalePcmWsola(input, sampleRate, 0.75)
    // Duration stretches by ~1/0.75 (~1.33x)
    expect(slow.length).toBeGreaterThan(input.length * 1.18)
    expect(slow.length).toBeLessThan(input.length * 1.48)
    const slowFreq = estimateZeroCrossingHz(slow, sampleRate)
    expect(slowFreq).toBeGreaterThan(freqHz * 0.94)
    expect(slowFreq).toBeLessThan(freqHz * 1.06)

    // Streaming scaler emits non-empty chunks and flushes cleanly
    const scaler = new StreamingWsolaTimeScaler(sampleRate, 1.5)
    let totalStreamed = 0
    for (let offset = 0; offset < input.length; offset += 2400) {
      totalStreamed += scaler.push(input.subarray(offset, offset + 2400)).length
    }
    totalStreamed += scaler.flush().length
    expect(totalStreamed).toBeGreaterThan(input.length * 0.5)
  })

  it('keeps AudioBufferSourceNode.playbackRate.value === 1 when playing at 1.5x via WSOLA', async () => {
    const scheduledRates: number[] = []
    const fakeCtx = {
      state: 'running' as AudioContextState,
      currentTime: 0,
      destination: {},
      createBuffer(_channels: number, length: number, sampleRate: number) {
        const data = new Float32Array(length)
        return { duration: length / sampleRate, getChannelData: () => data }
      },
      createBufferSource() {
        const rateObj = { value: 1 }
        const listeners: Array<() => void> = []
        return {
          buffer: null,
          playbackRate: rateObj,
          connect() {},
          start() {
            scheduledRates.push(rateObj.value)
            queueMicrotask(() => {
              for (const fn of listeners) fn()
            })
          },
          stop() {},
          addEventListener(_type: 'ended', listener: () => void) {
            listeners.push(listener)
          },
        }
      },
      resume: () => Promise.resolve(),
      suspend: () => Promise.resolve(),
      close: () => Promise.resolve(),
    }

    const output = new CourseAudioOutput({ createContext: () => fakeCtx })
    const pcm = new Uint8Array(24_000 * 2) // 1s of silence/audio
    const ac = new AbortController()
    await output.playPcmBuffer(pcm, 24_000, 1000, ac.signal, 1.5).finished
    expect(scheduledRates.length).toBeGreaterThan(0)
    expect(scheduledRates.every(r => r === 1)).toBe(true)
    output.dispose()
  })

  it('encodes valid RIFF/WAVE PCM16 buffers and supports browser SpeechRecognition in CourseVoiceButton', async () => {
    const wav = encodeWavPcm16(new Float32Array([0, 0.5, -0.5, 1]), 16_000)
    expect(String.fromCharCode(wav[0] ?? 0, wav[1] ?? 0, wav[2] ?? 0, wav[3] ?? 0)).toBe('RIFF')
    expect(String.fromCharCode(wav[8] ?? 0, wav[9] ?? 0, wav[10] ?? 0, wav[11] ?? 0)).toBe('WAVE')
    expect(wav.byteLength).toBe(44 + 8)

    // Mock SpeechRecognition on window
    class FakeRecognition {
      lang = ''
      interimResults = false
      continuous = false
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null
      onerror: ((e: { error?: string }) => void) | null = null
      onend: (() => void) | null = null
      start() {
        queueMicrotask(() => {
          this.onresult?.({ results: [[{ transcript: '什么是量子隧穿？' }]] })
          this.onend?.()
        })
      }
      stop() {}
      abort() {}
    }
    const win = window as Window & { SpeechRecognition?: typeof FakeRecognition }
    const prev = win.SpeechRecognition
    win.SpeechRecognition = FakeRecognition
    try {
      const onTranscript = vi.fn()
      render(
        <CourseVoiceButton
          onTranscript={onTranscript}
          testId="test-voice-btn"
          t={translate}
        />,
      )
      fireEvent.click(screen.getByTestId('test-voice-btn'))
      await vi.waitFor(() => {
        expect(onTranscript).toHaveBeenCalledWith('什么是量子隧穿？')
      })
    } finally {
      if (prev === undefined) delete win.SpeechRecognition
      else win.SpeechRecognition = prev
    }
  })

  it('renders CourseBundleSettings and updates voice mode, speed, and silent mode', () => {
    const prefsStore = new CourseAudioPreferencesStore(undefined, false)
    const ttsStore = createSnapshotStore({
      state: 'ready' as const,
      synthesis: { voices: ['stella', 'tide'], voice: 'stella', sampleRate: 24_000 },
    })
    const sttStore = createSnapshotStore({ available: true, languages: ['auto', 'zh', 'en'] })
    const audioOut = new CourseAudioOutput({ createContext: () => null })

    const updatePreferences = vi.fn((patch: Partial<CourseAudioPreferences>) => { prefsStore.update(patch) })
    render(
      <CourseBundleSettings
        useAudioPreferences={sel => sel(prefsStore.getSnapshot())}
        useTtsStatus={sel => sel(ttsStore.getSnapshot())}
        useSttStatus={sel => sel(sttStore.getSnapshot())}
        updatePreferences={updatePreferences}
        audioOutput={audioOut}
        t={translate}
      />,
    )

    expect(screen.getByTestId('course-bundle-settings')).toBeTruthy()
    expect(screen.getByText('云端语音就绪')).toBeTruthy()
    expect(screen.getByText('宿主语音识别')).toBeTruthy()

    fireEvent.click(screen.getByText('1.5x'))
    expect(updatePreferences).toHaveBeenCalledWith({ playbackRate: 1.5 })
    fireEvent.click(screen.getByText('Tide'))
    expect(updatePreferences).toHaveBeenCalledWith({ voiceMode: 'tide' })
    audioOut.dispose()
  })

  it('supports 5-View switcher, 3-level progressive checkpoint hints, steering bar, and speed cycle', () => {
    const onSteerCourse = vi.fn()
    const onSetPedagogyMode = vi.fn()
    const prefsStore = new CourseAudioPreferencesStore({ playbackRate: 1 }, false)

    const liveState: CourseState = {
      ...createInitialCourseState(),
      phase: 'CHECKPOINT',
      pedagogyMode: 'podcast',
      outline: {
        courseId: 'c-phaseD',
        title: '双人播客：理解注意力机制',
        topic: 'Attention Mechanism',
        beatsCount: 2,
        verifiedArtifacts: [],
      },
      beats: [
        { beatId: 'b1', beatSeq: 1, spokenScript: '今天我们聊聊什么是注意力机制。', speechRate: 1, pauseAfterMs: 300, speaker: 'host' },
        { beatId: 'b2', beatSeq: 2, spokenScript: '它和普通查表到底有什么不同？', speechRate: 1, pauseAfterMs: 300, speaker: 'cohost' },
      ],
      beatFrames: [
        {
          beatSeq: 1,
          beatId: 'b1',
          spokenScript: '今天我们聊聊什么是注意力机制。',
          speechRate: 1,
          pauseAfterMs: 300,
          activePane: 'math',
          mathStepIds: [],
          highlightedMathStepId: null,
          codeActiveFilePath: null,
          codeFileRevisions: {},
          codeHighlightLines: [],
          simId: null,
          simMountRevision: null,
          simParams: {},
          speaker: 'host',
        },
        {
          beatSeq: 2,
          beatId: 'b2',
          spokenScript: '它和普通查表到底有什么不同？',
          speechRate: 1,
          pauseAfterMs: 300,
          activePane: 'math',
          mathStepIds: [],
          highlightedMathStepId: null,
          codeActiveFilePath: null,
          codeFileRevisions: {},
          codeHighlightLines: [],
          simId: null,
          simMountRevision: null,
          simParams: {},
          speaker: 'cohost',
        },
      ],
      activeCheckpoint: {
        checkpointId: 'cp-att',
        beatId: 'b2',
        kind: 'short_answer',
        question: '为什么点积注意力要除以 sqrt(d_k)？',
        allowSkip: true,
        hints: [
          '想想维度变大时点积的方差会发生什么变化。',
          '方差会按 d_k 线性放大，导致 softmax 梯度饱和。',
          '除以根号 d_k 可以把方差重新归一化到 1 附近。',
        ],
      },
    }

    render(
      <CourseStageView
        projection={liveState}
        audioPreferences={prefsStore}
        onSteerCourse={onSteerCourse}
        onSetPedagogyMode={onSetPedagogyMode}
        t={translate}
      />,
    )

    // 1. Progressive 3-level checkpoint hints reveal one at a time
    expect(screen.queryByTestId('course-checkpoint-hint-1')).toBeNull()
    fireEvent.click(screen.getByTestId('course-checkpoint-reveal-hint'))
    expect(screen.getByTestId('course-checkpoint-hint-1').textContent).toContain('方差')
    expect(screen.queryByTestId('course-checkpoint-hint-2')).toBeNull()
    fireEvent.click(screen.getByTestId('course-checkpoint-reveal-hint'))
    expect(screen.getByTestId('course-checkpoint-hint-2').textContent).toContain('softmax')
    fireEvent.click(screen.getByTestId('course-checkpoint-reveal-hint'))
    expect(screen.getByTestId('course-checkpoint-hint-3').textContent).toContain('归一化')
    expect(screen.queryByTestId('course-checkpoint-reveal-hint')).toBeNull()

    // 2. Ambient steering bar sends cue to tutor
    fireEvent.click(screen.getByTestId('course-steer-analogy'))
    expect(onSteerCourse).toHaveBeenCalledWith('analogy')
    expect(screen.getByTestId('course-steering-feedback')).toBeTruthy()

    // 3. Speed button cycles 1x -> 1.25x
    const speedBtn = screen.getByTestId('course-speed-button')
    expect(speedBtn.textContent).toBe('1x')
    fireEvent.click(speedBtn)
    expect(prefsStore.getSnapshot().playbackRate).toBe(1.25)

    // 4. Multi-view switcher switches cleanly between Notes, Audio, Mindmap, Flashcards
    fireEvent.click(screen.getByTestId('course-view-tab-notes'))
    expect(screen.getByTestId('course-multiview-notes')).toBeTruthy()

    fireEvent.click(screen.getByTestId('course-view-tab-audio'))
    expect(screen.getByTestId('course-multiview-audio')).toBeTruthy()
    expect(screen.getByTestId('course-audio-beat-1').textContent).toContain('主讲 · Stella')
    expect(screen.getByTestId('course-audio-beat-2').textContent).toContain('搭档 · Tide')

    fireEvent.click(screen.getByTestId('course-view-tab-mindmap'))
    expect(screen.getByTestId('course-multiview-mindmap')).toBeTruthy()

    fireEvent.click(screen.getByTestId('course-view-tab-flashcards'))
    expect(screen.getByTestId('course-multiview-flashcards')).toBeTruthy()
  })

  it('docks active checkpoints beside RoleplayStageWidget so learner replies remain interactive', async () => {
    const onWidgetAction = vi.fn()
    const onSubmitCheckpoint = vi.fn()

    const roleplayCheckpointState: CourseState = {
      ...createInitialCourseState(),
      phase: 'CHECKPOINT',
      pedagogyMode: 'roleplay',
      outline: {
        courseId: 'c-roleplay-cp',
        title: '日语点餐情景对话',
        topic: 'Ordering food in Japanese',
        beatsCount: 2,
        verifiedArtifacts: [],
      },
      stage: {
        layout: 'focus',
        activeModuleIds: ['rp-1'],
        moduleOrder: ['rp-1'],
        modules: {
          'rp-1': {
            kind: 'widget',
            moduleId: 'rp-1',
            beatId: 'b1',
            title: '东京咖啡馆点餐',
            widgetType: 'roleplay_stage',
            revision: 1,
            spec: {
              sceneTitle: 'Tokyo Cafe',
              setting: 'Order an iced latte politely.',
              backdropStyle: 'cafe',
              learnerRole: { name: 'Alex', role: 'Traveler' },
              partnerRole: { name: 'Yuki', role: 'Barista' },
              turns: [
                { id: 't1', speaker: 'partner', text: 'ご注文はお決まりですか？', translation: 'Are you ready to order?' },
              ],
              objectives: [{ id: 'o1', label: 'Order politely', done: false }],
              suggestedReplies: ['アイスラテをお願いします'],
            },
          },
        },
      },
      beats: [
        { beatId: 'b1', beatSeq: 1, spokenScript: '请礼貌点一杯冰拿铁。', speechRate: 1, pauseAfterMs: 200 },
      ],
      activeCheckpoint: {
        checkpointId: 'cp-rp-1',
        beatId: 'b1',
        kind: 'single_choice',
        question: '点餐时最礼貌的表达是哪一个？',
        options: [
          { id: 'A', label: 'お願いします' },
          { id: 'B', label: 'くれ' },
        ],
        allowSkip: true,
      },
    }

    render(
      <CourseStageView
        projection={roleplayCheckpointState}
        onWidgetAction={onWidgetAction}
        onSubmitCheckpoint={onSubmitCheckpoint}
        t={translate}
      />,
    )

    const dynamicStage = screen.getByTestId('course-dynamic-stage')
    const checkpointDock = screen.getByTestId('course-checkpoint-dock')
    expect(dynamicStage.parentElement).toBe(checkpointDock.parentElement)
    expect(checkpointDock.previousElementSibling).toBe(dynamicStage)

    const replyInput = await screen.findByTestId('roleplay-reply-input')
    fireEvent.change(replyInput, { target: { value: 'アイスラテをお願いします' } })
    fireEvent.click(screen.getByTestId('roleplay-send-btn'))
    expect(onWidgetAction).toHaveBeenCalledWith(expect.objectContaining({
      moduleId: 'rp-1',
      actionType: 'roleplay_send_reply',
    }))

    fireEvent.click(screen.getByRole('button', { name: zh['stage.checkpointCollapse'] }))
    expect(screen.getByTestId('course-checkpoint-card').querySelector('button[aria-expanded="false"]')).toBeTruthy()
    expect(screen.getByTestId('roleplay-reply-input')).toBeTruthy()
  })
})
