// @vitest-environment jsdom
/**
 * Targeted coverage suite for the 12 Course client logic, audio, and state modules:
 * `audio-preferences`, `wsola`, `voice-recorder`, `pcm-stream-player`, `tts-backends`,
 * `tts-queue`, `live-beat-buffer`, `beat-player`, `code-patch`, `projection-stage`,
 * `qa-live-session`, and `mount`.
 */

import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ISessions, SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import {
  CourseAudioPreferencesStore,
  DEFAULT_COURSE_AUDIO_PREFERENCES,
} from '../src/client/audio/audio-preferences.ts'
import {
  CourseAudioOutput,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
} from '../src/client/audio/pcm-stream-player.ts'
import {
  createBrowserAudioPlayer,
  createBrowserSpeechSynthesisBackend,
  createHostStreamTtsBackend,
  createPausableTimerHandle,
  createSilentTimerBackend,
  type SpeechSynthesisLike,
  type TtsPlaybackEngine,
  type TtsPlaybackHandle,
} from '../src/client/audio/tts-backends.ts'
import { TtsQueue } from '../src/client/audio/tts-queue.ts'
import {
  bytesToBase64,
  downsampleFloat32,
  encodeWavPcm16,
  isBrowserSpeechRecognitionSupported,
  isMicRecordingSupported,
  startBrowserSpeechRecognition,
  startMicWavRecording,
  type BrowserSpeechRecognitionLike,
} from '../src/client/audio/voice-recorder.ts'
import {
  isCoursePlaybackRate,
  StreamingWsolaTimeScaler,
  timeScalePcmWsola,
} from '../src/client/audio/wsola.ts'
import {
  createBeatPlayerState,
  raiseStageQuestion,
  type MockCourseScript,
} from '../src/client/beat-player.ts'
import {
  COURSE_STAGE_ID,
  COURSE_STAGE_KIND,
} from '../src/client/course-tab-definition.ts'
import { LEARNING_HUB_PANEL_ID } from '../src/client/hub/LearningHub.tsx'
import {
  LiveBeatBufferController,
  createLiveBeatBufferState,
  reconcileLiveBeatBuffer,
  sliceProjectionToBeatFrame,
} from '../src/client/live-beat-buffer.ts'
import {
  inject,
  mountCourse,
  observeCourseAutoOpen,
  observeCourseBrain,
  observeCourseSttStatus,
} from '../src/client/mount.ts'
import { hasActiveCourseProjection } from '../src/client/projection-stage.ts'
import {
  extractQaSummaryCandidate,
  retainCourseQaSession,
  waitForSessionListed,
  type CourseStageTabInjected,
} from '../src/client/qa-live-session.ts'
import type { CourseBundleSettingsInjected } from '../src/client/stage/CourseBundleSettings.tsx'
import type {
  LearningHubBadgeInjected,
  LearningHubPageInjected,
} from '../src/client/hub/LearningHub.tsx'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import type { TtsBackend, TtsPreparedAudio } from '../src/tts-types.ts'
import type {
  CourseBeatFrame,
  CourseBrainSnapshot,
  CourseState,
  CourseSttStatus,
  CourseTtsStatus,
  StageModule,
} from '../src/types.ts'

function flushAsync(rounds = 12): Promise<void> {
  return (async () => {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve()
    }
  })()
}

interface FakeAudioRig {
  readonly ctx: AudioContextLike
  state: AudioContextState
  suspendReject: Error | null
  resumeReject: Error | null
  closeReject: Error | null
  resumeGate: PromiseWithResolvers<undefined> | null
  onStart?: () => void
  readonly sources: { stopped: boolean; end: () => void }[]
}

function createFakeAudioRig(initialState: AudioContextState = 'running'): FakeAudioRig {
  const sources: FakeAudioRig['sources'] = []
  const rig: FakeAudioRig = {
    state: initialState,
    suspendReject: null,
    resumeReject: null,
    closeReject: null,
    resumeGate: null,
    sources,
    ctx: {
      get state() { return rig.state },
      get currentTime() { return 0 },
      destination: {},
      createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
        const data = new Float32Array(length)
        return {
          duration: length / sampleRate,
          getChannelData: () => data,
        }
      },
      createBufferSource(): AudioBufferSourceNodeLike {
        const listeners: (() => void)[] = []
        const rec = {
          stopped: false,
          end() {
            for (const fn of listeners.splice(0)) fn()
          },
        }
        sources.push(rec)
        return {
          buffer: null,
          connect: () => undefined,
          start() {
            rig.onStart?.()
          },
          stop() {
            rec.stopped = true
          },
          addEventListener(_type, fn) {
            listeners.push(fn)
          },
        }
      },
      resume() {
        if (rig.resumeGate !== null) {
          const gate = rig.resumeGate
          return gate.promise.then(() => {
            if (rig.resumeReject !== null) throw rig.resumeReject
            rig.state = 'running'
          })
        }
        if (rig.resumeReject !== null) return Promise.reject(rig.resumeReject)
        rig.state = 'running'
        return Promise.resolve()
      },
      suspend() {
        if (rig.suspendReject !== null) return Promise.reject(rig.suspendReject)
        rig.state = 'suspended'
        return Promise.resolve()
      },
      close() {
        if (rig.closeReject !== null) return Promise.reject(rig.closeReject)
        rig.state = 'closed'
        return Promise.resolve()
      },
    },
  }
  return rig
}

function makeSine(sampleRate: number, seconds: number, freqHz = 220): Float32Array {
  const len = Math.round(sampleRate * seconds)
  const buf = new Float32Array(len)
  for (let i = 0; i < len; i += 1) {
    buf[i] = 0.5 * Math.sin((2 * Math.PI * freqHz * i) / sampleRate)
  }
  return buf
}

function makeFrame(beatSeq: number, beatId: string, overrides: Partial<CourseBeatFrame> = {}): CourseBeatFrame {
  return {
    beatSeq,
    beatId,
    spokenScript: `Beat ${beatSeq} script.`,
    speechRate: 1,
    pauseAfterMs: 0,
    activePane: 'math',
    mathStepIds: [],
    highlightedMathStepId: null,
    codeActiveFilePath: null,
    codeFileRevisions: {},
    codeHighlightLines: [],
    simId: null,
    simMountRevision: null,
    simParams: {},
    ...overrides,
  }
}

function saveDescriptor(target: object, key: PropertyKey): PropertyDescriptor | undefined {
  return Object.getOwnPropertyDescriptor(target, key)
}

function restoreDescriptor(target: object, key: PropertyKey, desc: PropertyDescriptor | undefined): void {
  if (desc === undefined) {
    Reflect.deleteProperty(target, key)
  } else {
    Object.defineProperty(target, key, desc)
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('audio-preferences.ts persistence and store contract', () => {
  it('handles missing localStorage, malformed JSON, invalid field fallbacks, persistence errors, updates, and reset', () => {
    const lsDesc = saveDescriptor(globalThis, 'localStorage')
    try {
      // 1. localStorage absent
      Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true })
      const noLsStore = new CourseAudioPreferencesStore()
      expect(noLsStore.getSnapshot()).toEqual(DEFAULT_COURSE_AUDIO_PREFERENCES)
      noLsStore.update({ voiceMode: 'stella' })
      expect(noLsStore.getSnapshot().voiceMode).toBe('stella')

      // 2. localStorage present with null / malformed / non-object / invalid fields / valid persisted object
      let stored: string | null = null
      let throwOnSet = false
      const setItem = vi.fn((_k: string, v: string) => {
        if (throwOnSet) throw new Error('quota exceeded')
        stored = v
      })
      const fakeStorage: Storage = {
        get length() { return stored === null ? 0 : 1 },
        clear() { stored = null },
        getItem() { return stored },
        key() { return null },
        removeItem() { stored = null },
        setItem,
      }
      Object.defineProperty(globalThis, 'localStorage', { value: fakeStorage, configurable: true })

      expect(new CourseAudioPreferencesStore().getSnapshot()).toEqual(DEFAULT_COURSE_AUDIO_PREFERENCES)

      stored = '{not-json'
      expect(new CourseAudioPreferencesStore().getSnapshot()).toEqual(DEFAULT_COURSE_AUDIO_PREFERENCES)

      stored = 'null'
      expect(new CourseAudioPreferencesStore().getSnapshot()).toEqual(DEFAULT_COURSE_AUDIO_PREFERENCES)

      stored = JSON.stringify({ voiceMode: '   ', playbackRate: 9, silentMode: 'yes' })
      expect(new CourseAudioPreferencesStore().getSnapshot()).toEqual(DEFAULT_COURSE_AUDIO_PREFERENCES)

      stored = JSON.stringify({ voiceMode: 'tide', playbackRate: 1.25, silentMode: true })
      const loaded = new CourseAudioPreferencesStore()
      expect(loaded.getSnapshot()).toEqual({ voiceMode: 'tide', playbackRate: 1.25, silentMode: true })

      const listener = vi.fn()
      const unsub = loaded.subscribe(listener)
      // Identical update is a no-op
      const prev = loaded.getSnapshot()
      expect(loaded.update({ voiceMode: 'tide', playbackRate: 1.25, silentMode: true })).toBe(prev)
      expect(listener).not.toHaveBeenCalled()
      expect(setItem).not.toHaveBeenCalled()

      // Individual field updates persist and notify
      loaded.update({ voiceMode: 'stella' })
      loaded.update({ playbackRate: 1.5 })
      loaded.update({ silentMode: false })
      expect(listener).toHaveBeenCalledTimes(3)
      expect(setItem).toHaveBeenCalledTimes(3)

      // Storage quota error on save is swallowed
      throwOnSet = true
      loaded.reset()
      expect(loaded.getSnapshot()).toEqual(DEFAULT_COURSE_AUDIO_PREFERENCES)
      expect(listener).toHaveBeenCalledTimes(4)

      unsub()
      loaded.update({ silentMode: true })
      expect(listener).toHaveBeenCalledTimes(4)
    } finally {
      restoreDescriptor(globalThis, 'localStorage', lsDesc)
    }
  })
})

describe('wsola.ts edge cases and streaming lifecycle', () => {
  it('validates playback rates, handles empty/short/odd-window/non-finite inputs, and exercises StreamingWsolaTimeScaler', () => {
    expect(isCoursePlaybackRate(0.75)).toBe(true)
    expect(isCoursePlaybackRate(1)).toBe(true)
    expect(isCoursePlaybackRate(1.75)).toBe(true)
    expect(isCoursePlaybackRate(2)).toBe(false)
    expect(isCoursePlaybackRate('1')).toBe(false)
    expect(isCoursePlaybackRate(Number.NaN)).toBe(false)

    expect(timeScalePcmWsola(new Float32Array(0), 24_000, 1.5)).toHaveLength(0)
    expect(timeScalePcmWsola(new Float32Array(100), 0, 1.5)).toHaveLength(0)

    // Non-finite rate clamps to 1 and returns a copy
    const tiny = new Float32Array([0.1, -0.1, 0.2])
    const copy1 = timeScalePcmWsola(tiny, 24_000, Number.NaN)
    expect(copy1).toEqual(tiny)
    expect(copy1).not.toBe(tiny)

    // Short buffer (< windowSize + synthHop) returns a copy untouched
    const shortCopy = timeScalePcmWsola(new Float32Array(100), 24_000, 1.5)
    expect(shortCopy).toHaveLength(100)

    // Odd rawWindow (Math.round(10_040 * 0.024) === 241) rounds up to even windowSize (242)
    const oddInput = makeSine(10_040, 0.3)
    const oddScaled = timeScalePcmWsola(oddInput, 10_040, 1.25)
    expect(oddScaled.length).toBeGreaterThan(0)
    expect(oddScaled.length).toBeLessThan(oddInput.length)

    // Streaming scaler: rate=1 passthrough, empty push, NaN rate, empty flush, multi-chunk crossfade, and reset
    const passScaler = new StreamingWsolaTimeScaler(24_000, Number.NaN)
    expect(passScaler.push(new Float32Array(0))).toHaveLength(0)
    expect(passScaler.push(tiny)).toBe(tiny)
    expect(passScaler.flush()).toHaveLength(0)

    const fastScaler = new StreamingWsolaTimeScaler(1000, 1.5)
    expect(fastScaler.flush()).toHaveLength(0)
    // Smaller than chunkTargetSamples (256) stays buffered
    expect(fastScaler.push(makeSine(1000, 0.1))).toHaveLength(0)
    // Pushing two full chunks hits crossfadeTail retention and crossfade blending
    const out1 = fastScaler.push(makeSine(1000, 0.3))
    const out2 = fastScaler.push(makeSine(1000, 0.3))
    expect(out1.length).toBeGreaterThan(0)
    expect(out2.length).toBeGreaterThan(0)
    expect(fastScaler.flush().length).toBeGreaterThan(0)
    fastScaler.reset()
    expect(fastScaler.flush()).toHaveLength(0)
  })
})

describe('voice-recorder.ts downsampling, WAV encoding, base64, mic recording, and SpeechRecognition', () => {
  it('covers downsampleFloat32, encodeWavPcm16 clamping/defaults, and chunked bytesToBase64', () => {
    expect(downsampleFloat32(new Float32Array(0), 48_000, 16_000)).toHaveLength(0)
    expect(downsampleFloat32(new Float32Array(4), 0, 16_000)).toHaveLength(0)
    expect(downsampleFloat32(new Float32Array(4), 48_000, 0)).toHaveLength(0)

    const src = new Float32Array([0.25, -0.25, 0.5, -0.5])
    const same = downsampleFloat32(src, 16_000, 16_000)
    expect(same).toEqual(src)
    expect(same).not.toBe(src)

    const down = downsampleFloat32(new Float32Array([1, 1, 1, -1, -1, -1]), 48_000, 16_000)
    expect(down).toHaveLength(2)
    expect(down[0]).toBeCloseTo(1, 5)
    expect(down[1]).toBeCloseTo(-1, 5)

    const up = downsampleFloat32(new Float32Array([0.5, -0.5]), 8_000, 16_000)
    expect(up.length).toBe(4)

    // Default sampleRate (16 kHz) and out-of-range sample clamping
    const wav = encodeWavPcm16(new Float32Array([-2, 2]))
    const view = new DataView(wav.buffer)
    expect(view.getUint32(24, true)).toBe(16_000)
    expect(view.getInt16(44, true)).toBe(-0x8000)
    expect(view.getInt16(46, true)).toBe(0x7fff)

    expect(bytesToBase64(new Uint8Array(0))).toBe('')
    const large = new Uint8Array(0x8010)
    large[0] = 65
    large[0x800f] = 66
    const b64 = bytesToBase64(large)
    expect(b64.length).toBeGreaterThan(0)
  })

  it('covers isMicRecordingSupported and startMicWavRecording active stop, inactive stop, double stop, cancel, and close error', async () => {
    const mdDesc = saveDescriptor(globalThis.navigator, 'mediaDevices')
    const mrDesc = saveDescriptor(globalThis, 'MediaRecorder')
    const acDesc = saveDescriptor(globalThis.window, 'AudioContext')
    try {
      // Unsupported paths
      Object.defineProperty(globalThis.navigator, 'mediaDevices', { value: undefined, configurable: true })
      expect(isMicRecordingSupported()).toBe(false)
      await expect(startMicWavRecording()).rejects.toThrow(/unavailable/)

      const trackStop = vi.fn()
      const fakeStream = { getTracks: () => [{ stop: trackStop }] }
      Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        value: { getUserMedia: vi.fn(async () => fakeStream) },
        configurable: true,
      })

      let nextState: RecordingState = 'recording'
      let throwOnStop = false
      let mimeType = ''
      const recorderBox: { last: FakeMediaRecorder | null } = { last: null }
      class FakeMediaRecorder {
        state: RecordingState = 'inactive'
        mimeType: string
        ondataavailable: ((ev: { data: Blob }) => void) | null = null
        private readonly stopListeners: (() => void)[] = []
        constructor(_stream: MediaStream) {
          this.mimeType = mimeType
          recorderBox.last = this
        }
        start() {
          this.state = nextState
        }
        addEventListener(_type: 'stop', listener: () => void) {
          this.stopListeners.push(listener)
        }
        stop() {
          if (throwOnStop) throw new Error('stop failed')
          this.state = 'inactive'
          for (const fn of this.stopListeners.splice(0)) fn()
        }
      }
      Object.defineProperty(globalThis, 'MediaRecorder', { value: FakeMediaRecorder, configurable: true })

      class FakeAudioCtx {
        decodeAudioData() {
          return Promise.resolve({
            sampleRate: 48_000,
            getChannelData: () => new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
          })
        }
        close() {
          return Promise.reject(new Error('close failed'))
        }
      }
      Object.defineProperty(globalThis.window, 'AudioContext', { value: FakeAudioCtx, configurable: true })
      expect(isMicRecordingSupported()).toBe(true)

      // Active recording -> non-empty & empty blobs -> stop() -> double stop() -> cancel() after stop
      const handle1 = await startMicWavRecording()
      recorderBox.last?.ondataavailable?.({ data: new Blob([]) })
      recorderBox.last?.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])]) })
      const recorded1 = await handle1.stop()
      expect(recorded1.sampleRate).toBe(16_000)
      expect(recorded1.wavBytes.byteLength).toBeGreaterThan(44)
      expect(recorded1.audioBase64.length).toBeGreaterThan(0)
      expect(trackStop).toHaveBeenCalledTimes(1)

      const duplicate = await handle1.stop()
      expect(duplicate.durationSeconds).toBe(0)
      handle1.cancel()

      // Inactive recorder stop + custom mimeType
      nextState = 'inactive'
      mimeType = 'audio/ogg'
      const handle2 = await startMicWavRecording()
      const recorded2 = await handle2.stop()
      expect(recorded2.sampleRate).toBe(16_000)

      // cancel() while recording with throwing recorder.stop()
      nextState = 'recording'
      throwOnStop = true
      const handle3 = await startMicWavRecording()
      handle3.cancel()
      expect(trackStop).toHaveBeenCalledTimes(3)

      // cancel() while recorder is already inactive skips recorder.stop()
      nextState = 'inactive'
      throwOnStop = false
      const handle4 = await startMicWavRecording()
      handle4.cancel()
      expect(trackStop).toHaveBeenCalledTimes(4)

      // window undefined guards for isBrowserSpeechRecognitionSupported & isMicRecordingSupported
      const winDesc = saveDescriptor(globalThis, 'window')
      const savedWin = globalThis.window
      Object.defineProperty(globalThis, 'window', { value: undefined, configurable: true })
      try {
        expect(isBrowserSpeechRecognitionSupported()).toBe(false)
        expect(isMicRecordingSupported()).toBe(false)
      } finally {
        if (winDesc !== undefined) {
          Object.defineProperty(globalThis, 'window', winDesc)
        } else {
          Object.defineProperty(globalThis, 'window', { value: savedWin, configurable: true })
        }
      }
    } finally {
      restoreDescriptor(globalThis.navigator, 'mediaDevices', mdDesc)
      restoreDescriptor(globalThis, 'MediaRecorder', mrDesc)
      restoreDescriptor(globalThis.window, 'AudioContext', acDesc)
    }
  })

  it('covers isBrowserSpeechRecognitionSupported and startBrowserSpeechRecognition success/error/abort branches', async () => {
    const srDesc = saveDescriptor(globalThis.window, 'SpeechRecognition')
    const wsrDesc = saveDescriptor(globalThis.window, 'webkitSpeechRecognition')
    const prevLang = document.documentElement.lang
    try {
      Reflect.deleteProperty(globalThis.window, 'SpeechRecognition')
      Reflect.deleteProperty(globalThis.window, 'webkitSpeechRecognition')
      expect(isBrowserSpeechRecognitionSupported()).toBe(false)
      const unavail = startBrowserSpeechRecognition()
      unavail.stop()
      unavail.cancel()
      await expect(unavail.finished).rejects.toThrow(/unavailable/)

      let startMode: 'ok' | 'throw-err' | 'throw-str' | 'throw-num' = 'ok'
      let throwOnStop = false
      let throwOnAbort = false
      const instBox: { last: FakeRecognition | null } = { last: null }
      class FakeRecognition implements BrowserSpeechRecognitionLike {
        lang = ''
        interimResults = false
        continuous = false
        onresult: BrowserSpeechRecognitionLike['onresult'] = null
        onerror: BrowserSpeechRecognitionLike['onerror'] = null
        onend: BrowserSpeechRecognitionLike['onend'] = null
        constructor() { instBox.last = this }
        start() {
          if (startMode === 'throw-err') throw new Error('start boom')
          if (startMode === 'throw-str') throw 'string-err'
          if (startMode === 'throw-num') throw 42
        }
        stop() {
          if (throwOnStop) throw new Error('stop boom')
        }
        abort() {
          if (throwOnAbort) throw new Error('abort boom')
        }
      }
      // Exercise webkitSpeechRecognition fallback
      Object.defineProperty(globalThis.window, 'webkitSpeechRecognition', {
        value: FakeRecognition,
        configurable: true,
      })
      expect(isBrowserSpeechRecognitionSupported()).toBe(true)

      // Uses document.documentElement.lang when set, joins valid transcripts, ignores blanks
      document.documentElement.lang = 'en-US'
      const h1 = startBrowserSpeechRecognition()
      expect(instBox.last?.lang).toBe('en-US')
      instBox.last?.onresult?.({ results: [[{ transcript: '  ' }], [{ transcript: 'Hello' }], [{ transcript: 'world' }]] })
      instBox.last?.onend?.()
      expect(await h1.finished).toBe('Hello world')

      // Falls back to zh-CN when document lang is empty
      document.documentElement.lang = ''
      const h2 = startBrowserSpeechRecognition()
      expect(instBox.last?.lang).toBe('zh-CN')
      instBox.last?.onerror?.({ error: 'no-speech' })
      expect(await h2.finished).toBe('')

      // onerror aborted resolves empty; unknown/network rejects
      const h3 = startBrowserSpeechRecognition()
      instBox.last?.onerror?.({ error: 'aborted' })
      expect(await h3.finished).toBe('')

      const h4 = startBrowserSpeechRecognition()
      instBox.last?.onerror?.({})
      instBox.last?.onend?.() // second settle is a no-op
      await expect(h4.finished).rejects.toThrow(/unknown/)

      // Pre-aborted signal settles immediately
      const preAc = new AbortController()
      preAc.abort()
      const hPre = startBrowserSpeechRecognition({ lang: 'fr-FR', signal: preAc.signal })
      expect(await hPre.finished).toBe('')

      // stop() and cancel() swallow browser errors
      throwOnStop = true
      throwOnAbort = true
      const h5 = startBrowserSpeechRecognition()
      h5.stop()
      h5.cancel()
      expect(await h5.finished).toBe('')

      // Synchronous start() rejections (Error, string, and non-string/non-Error)
      startMode = 'throw-err'
      await expect(startBrowserSpeechRecognition().finished).rejects.toThrow('start boom')
      startMode = 'throw-str'
      await expect(startBrowserSpeechRecognition().finished).rejects.toThrow('string-err')
      startMode = 'throw-num'
      await expect(startBrowserSpeechRecognition().finished).rejects.toThrow('SpeechRecognition failed')
    } finally {
      document.documentElement.lang = prevLang
      restoreDescriptor(globalThis.window, 'SpeechRecognition', srDesc)
      restoreDescriptor(globalThis.window, 'webkitSpeechRecognition', wsrDesc)
    }
  })
})

describe('projection-stage.ts, beat-player.ts, and qa-live-session.ts remaining branches', () => {
  it('covers hasActiveCourseProjection with populated vs empty stage modules', () => {
    const idle = createInitialCourseState()
    expect(hasActiveCourseProjection({
      ...idle,
      stage: { layout: 'focus', activeModuleIds: [], moduleOrder: [], modules: {} },
    })).toBe(false)

    const canvasMod: StageModule = {
      kind: 'canvas',
      moduleId: 'c1',
      beatId: 'b1',
      title: 'Canvas',
      revision: 1,
      blocks: [],
      highlightedBlockId: null,
    }
    expect(hasActiveCourseProjection({
      ...idle,
      stage: { layout: 'focus', activeModuleIds: ['c1'], moduleOrder: ['c1'], modules: { c1: canvasMod } },
    })).toBe(true)
  })

  it('covers beat-player raiseStageQuestion on empty script and nested raise reusing resumeCursor', () => {
    const emptyScript: MockCourseScript = { courseId: 'empty', title: 'Empty', subtitle: '', beats: [] }
    const s0 = createBeatPlayerState(emptyScript, false)
    const s1 = raiseStageQuestion(s0, { pane: 'math', refId: 'm1' }, 'First')
    expect(s1.activeQa?.resumeCursor.beatId).toBeNull()
    expect(s1.raisedQuestion?.beatId).toBeNull()
    const s2 = raiseStageQuestion(s1, { pane: 'code', refId: 'a.py' }, 'Second')
    expect(s2.activeQa?.resumeCursor).toBe(s1.activeQa?.resumeCursor)
  })

  it('covers qa-live-session waitForSessionListed and retainCourseQaSession abort edge cases', async () => {
    const listStore = createSnapshotStore<{
      readonly byId: Readonly<Record<string, { readonly id: SessionId }>>
      readonly ids: readonly SessionId[]
      readonly projectionsBySession: Readonly<Record<string, unknown>>
    }>({ byId: {}, ids: [], projectionsBySession: {} })
    const typedList: ISessions['list'] = {
      getSnapshot: () => ({
        entries: [],
        byId: listStore.getSnapshot().byId as never,
        projectionsBySession: {},
      } as never),
      subscribe: fn => listStore.subscribe(fn),
    }

    // Pre-aborted with Error reason
    const preErr = new AbortController()
    preErr.abort(new Error('pre-err'))
    await expect(waitForSessionListed(typedList, SessionId('qa-x'), preErr.signal)).rejects.toThrow('pre-err')

    // Aborted while waiting with non-Error reason; unrelated catalog update before target arrives
    const waitNonErr = new AbortController()
    const pendingWait = waitForSessionListed(typedList, SessionId('qa-y'), waitNonErr.signal)
    listStore.set({ byId: { 'other-id': { id: SessionId('other-id') } }, ids: [SessionId('other-id')], projectionsBySession: {} })
    waitNonErr.abort('string-abort')
    await expect(pendingWait).rejects.toThrow('Q&A session wait aborted')

    // extractQaSummaryCandidate ignores older earlier-turn assistant messages once fallbackText is captured
    const makeAssistant = (turn: number, seq: number, text: string): SessionEventLikeEntry => ({
      type: 'event',
      event: {
        type: 'assistant/message',
        seq: SessionSeq(seq),
        time: seq,
        surfaceOp: 'append',
        data: {
          turn,
          step: 1,
          message: {
            id: brandString<MessageId>(`m-${seq}`),
            role: 'assistant',
            source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' },
            content: [{ type: 'text', text }],
          },
          stream: [],
        },
      },
    })
    const entries: SessionEventLikeEntry[] = [
      makeAssistant(1, 1, 'Oldest message'),
      makeAssistant(1, 2, 'Newer earlier-turn message'),
      { type: 'event', event: { type: 'turn/end', seq: SessionSeq(3), time: 3, data: { turn: 2, reason: { kind: 'completed' } } } },
    ]
    expect(extractQaSummaryCandidate(entries)).toBe('Newer earlier-turn message')

    // Abort occurring right after list resolves, before retain resumes (hits post-await guard in retainCourseQaSession)
    for (const reason of [new Error('late-err'), 'late-str'] as const) {
      const qaId = SessionId(`qa-late-${typeof reason === 'string' ? 'str' : 'err'}`)
      listStore.set({ byId: {}, ids: [], projectionsBySession: {} })
      const ac = new AbortController()
      const retain = vi.fn()
      const promise = retainCourseQaSession(
        { list: typedList, retain },
        { binding: vi.fn() },
        qaId,
        ac.signal,
      )
      listStore.set({ byId: { [qaId]: { id: qaId } }, ids: [qaId], projectionsBySession: {} })
      ac.abort(reason)
      await expect(promise).rejects.toThrow(typeof reason === 'string' ? 'Q&A session retain aborted' : 'late-err')
      expect(retain).not.toHaveBeenCalled()
    }
  })
})

describe('pcm-stream-player.ts, tts-backends.ts, and tts-queue.ts edge branches', () => {
  it('covers pcm-stream-player unlock/dispose races, silent-fallback pause/resume, non-Error stream rejection, and window absent', async () => {
    // 1. defaultCreateAudioContext with window === undefined
    const winDesc = saveDescriptor(globalThis, 'window')
    const savedWindow = globalThis.window
    Object.defineProperty(globalThis, 'window', { value: undefined, configurable: true })
    try {
      const noWinOut = new CourseAudioOutput()
      expect(await noWinOut.unlock()).toBe(false)
      expect(noWinOut.getSnapshot().contextState).toBe('unsupported')
      noWinOut.dispose()
    } finally {
      if (winDesc !== undefined) {
        Object.defineProperty(globalThis, 'window', winDesc)
      } else {
        Object.defineProperty(globalThis, 'window', { value: savedWindow, configurable: true })
      }
    }

    // 2. unlock() disposed while ctx.resume() is pending
    const r1 = createFakeAudioRig('suspended')
    r1.resumeGate = Promise.withResolvers<undefined>()
    const out1 = new CourseAudioOutput({ createContext: () => r1.ctx })
    const unlockPending = out1.unlock()
    out1.dispose()
    r1.resumeGate.resolve(undefined)
    expect(await unlockPending).toBe(false)

    // 3. playPcmStream when already in silent-fallback returns pausable timer directly
    const r2 = createFakeAudioRig('running')
    const out2 = new CourseAudioOutput({ createContext: () => r2.ctx })
    out2.chooseSilentFallback()
    const timerHandle = out2.playPcmBuffer(new Uint8Array(8), 24_000, 10, new AbortController().signal)
    timerHandle.cancel()
    await timerHandle.finished
    out2.dispose()

    // 4. playPcmStream error with non-Error value + iterator.return() rejecting on cancel
    const r3 = createFakeAudioRig('running')
    r3.closeReject = new Error('close boom')
    r3.suspendReject = new Error('suspend boom')
    const out3 = new CourseAudioOutput({ createContext: () => r3.ctx })
    const nonErrStream: AsyncIterable<{ readonly pcmBytes: Uint8Array; readonly sampleRate: number }> = {
      [Symbol.asyncIterator]() {
        return {
          /* oxlint-disable-next-line typescript/prefer-promise-reject-errors */
          next: () => Promise.reject('raw-stream-err'),
          return: () => Promise.reject(new Error('return boom')),
        }
      },
    }
    await expect(out3.playPcmStream(nonErrStream, 10, new AbortController().signal).finished).rejects.toThrow('raw-stream-err')

    // 5. Cancel inside start() stops loop at top; error thrown after stopped settles cleanly; pause/resume rejection swallowed
    const r4 = createFakeAudioRig('running')
    r4.suspendReject = new Error('suspend fail')
    r4.resumeReject = new Error('resume fail')
    const out4 = new CourseAudioOutput({ createContext: () => r4.ctx })
    const ac4 = new AbortController()
    let calls4 = 0
    let cancelRef: TtsPlaybackHandle | null = null
    r4.onStart = () => {
      cancelRef?.pause()
      cancelRef?.cancel()
    }
    const returnRejectStream: AsyncIterable<{ readonly pcmBytes: Uint8Array; readonly sampleRate: number }> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            calls4 += 1
            if (calls4 === 1) return Promise.resolve({ value: { pcmBytes: new Uint8Array(8), sampleRate: 24_000 }, done: false })
            return Promise.reject(new Error('late after cancel'))
          },
          return: () => Promise.reject(new Error('return fail')),
        }
      },
    }
    cancelRef = out4.playPcmStream(returnRejectStream, 10, ac4.signal)
    await cancelRef.finished

    // 6. Pause during suspended wait -> chooseSilentFallback -> pause & resume on fallbackHandle
    const r5 = createFakeAudioRig('suspended')
    r5.resumeReject = new Error('autoplay denied')
    const out5 = new CourseAudioOutput({ createContext: () => r5.ctx })
    const h5 = out5.playPcmBuffer(new Uint8Array(8), 24_000, 10, new AbortController().signal)
    await flushAsync()
    out5.chooseSilentFallback()
    await flushAsync()
    h5.pause()
    h5.resume()
    await h5.finished

    // 7. Pause while stream is suspended, then cancel while paused (covers waitIfPaused false branches)
    const r6 = createFakeAudioRig('suspended')
    r6.resumeGate = Promise.withResolvers<undefined>()
    const out6 = new CourseAudioOutput({ createContext: () => r6.ctx })
    const h6 = out6.playPcmBuffer(new Uint8Array(8), 24_000, 10, new AbortController().signal)
    await flushAsync()
    h6.pause()
    out6.dispose()
    r6.resumeGate.resolve(undefined)
    await h6.finished

    // 8. chooseSilentFallback while waitForUnlockOrFallback initial resume is pending
    const r7 = createFakeAudioRig('suspended')
    r7.resumeGate = Promise.withResolvers<undefined>()
    r7.resumeReject = new Error('still suspended')
    const out7 = new CourseAudioOutput({ createContext: () => r7.ctx })
    const h7 = out7.playPcmBuffer(new Uint8Array(8), 24_000, 5, new AbortController().signal)
    out7.chooseSilentFallback()
    r7.resumeGate.resolve(undefined)
    await h7.finished

    // 9. Pause on running context -> resume when suspended (with resume rejecting) -> dispose with close rejecting
    const r8 = createFakeAudioRig('running')
    const out8 = new CourseAudioOutput({ createContext: () => r8.ctx })
    const nextGate = Promise.withResolvers<IteratorResult<{ readonly pcmBytes: Uint8Array; readonly sampleRate: number }>>()
    let c8 = 0
    const gatedStream: AsyncIterable<{ readonly pcmBytes: Uint8Array; readonly sampleRate: number }> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            c8 += 1
            if (c8 === 1) return Promise.resolve({ value: { pcmBytes: new Uint8Array(8), sampleRate: 24_000 }, done: false })
            return nextGate.promise
          },
        }
      },
    }
    const h8 = out8.playPcmStream(gatedStream, 50, new AbortController().signal)
    await flushAsync()
    h8.pause()
    r8.state = 'suspended'
    r8.resumeReject = new Error('resume denied')
    nextGate.resolve({ value: { pcmBytes: new Uint8Array(8), sampleRate: 24_000 }, done: false })
    await flushAsync()
    h8.resume()
    h8.cancel()
    await h8.finished
    r8.closeReject = new Error('close err')
    out8.dispose()
    out3.dispose()
    out4.dispose()
    out5.dispose()
    out7.dispose()

    // 10. Pause during chunk wait, then cancel while waiting (hits waitIfPaused false at line 429)
    const r9 = createFakeAudioRig('running')
    const out9 = new CourseAudioOutput({ createContext: () => r9.ctx })
    const g9 = Promise.withResolvers<IteratorResult<{ readonly pcmBytes: Uint8Array; readonly sampleRate: number }>>()
    const h9 = out9.playPcmStream({ [Symbol.asyncIterator]: () => ({ next: () => g9.promise }) }, 50, new AbortController().signal)
    await flushAsync()
    h9.pause()
    g9.resolve({ value: { pcmBytes: new Uint8Array(8), sampleRate: 24_000 }, done: false })
    await flushAsync()
    h9.cancel()
    await h9.finished
    out9.dispose()

    // 11. unlock() rejects after dispose()
    const r10 = createFakeAudioRig('suspended')
    r10.resumeGate = Promise.withResolvers<undefined>()
    r10.resumeReject = new Error('resume rejected after dispose')
    const out10 = new CourseAudioOutput({ createContext: () => r10.ctx })
    const u10 = out10.unlock()
    out10.dispose()
    r10.resumeGate.resolve(undefined)
    expect(await u10).toBe(false)

    // 12. restorePausedContext resume resolves after dispose(), and rejects on teardown
    const r11 = createFakeAudioRig('running')
    const out11 = new CourseAudioOutput({ createContext: () => r11.ctx })
    const h11 = out11.playPcmStream(
      { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) },
      50,
      new AbortController().signal,
    )
    await flushAsync()
    h11.pause()
    r11.state = 'suspended'
    r11.resumeGate = Promise.withResolvers<undefined>()
    h11.cancel()
    out11.dispose()
    r11.resumeGate.resolve(undefined)
    await h11.finished

    const r12 = createFakeAudioRig('running')
    const out12 = new CourseAudioOutput({ createContext: () => r12.ctx })
    const h12 = out12.playPcmStream(
      { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) },
      50,
      new AbortController().signal,
    )
    await flushAsync()
    h12.pause()
    r12.state = 'suspended'
    r12.resumeReject = new Error('restore failed')
    h12.cancel()
    await flushAsync()
    await h12.finished
    out12.dispose()

    // 13. Pause during suspended unlock gate -> unlock succeeds -> waitIfPaused hits false on cancel (line 419)
    const r13 = createFakeAudioRig('suspended')
    r13.resumeGate = Promise.withResolvers<undefined>()
    const out13 = new CourseAudioOutput({ createContext: () => r13.ctx })
    const h13 = out13.playPcmBuffer(new Uint8Array(8), 24_000, 10, new AbortController().signal)
    await flushAsync()
    h13.pause()
    r13.resumeGate.resolve(undefined)
    await flushAsync()
    h13.cancel()
    await h13.finished
    out13.dispose()

    // 14. iterator.next() rejects after cancel() (line 433-435)
    const r14 = createFakeAudioRig('running')
    const out14 = new CourseAudioOutput({ createContext: () => r14.ctx })
    const deferred14 = Promise.withResolvers<{ value: { pcmBytes: Uint8Array; sampleRate: number }; done: false }>()
    const h14 = out14.playPcmStream(
      {
        [Symbol.asyncIterator]: () => ({
          next: () => deferred14.promise,
        }),
      },
      10,
      new AbortController().signal,
    )
    await flushAsync()
    h14.cancel()
    deferred14.reject(new Error('late after cancel'))
    await flushAsync()
    await h14.finished
    out14.dispose()

    // 15. resume() on running context, and resume() where ctx.resume() resolves while still suspended
    const r15 = createFakeAudioRig('running')
    const out15 = new CourseAudioOutput({ createContext: () => r15.ctx })
    const h15 = out15.playPcmStream(
      { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) },
      50,
      new AbortController().signal,
    )
    await flushAsync()
    h15.pause()
    r15.state = 'running'
    h15.resume()
    h15.cancel()
    await h15.finished
    out15.dispose()

    const r16 = createFakeAudioRig('running')
    r16.ctx.resume = () => Promise.resolve()
    const out16 = new CourseAudioOutput({ createContext: () => r16.ctx })
    const h16 = out16.playPcmStream(
      { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) },
      50,
      new AbortController().signal,
    )
    await flushAsync()
    h16.pause()
    r16.state = 'suspended'
    h16.resume()
    await flushAsync()
    h16.cancel()
    await h16.finished
    out16.dispose()
  })

  it('covers tts-backends error coercion, default lang resolution, window-absent guards, timer abort, and default audioOutput', async () => {
    // 1. Host stream backend: frame arriving after abort, non-Error before frame 0, non-Error after frame 0
    const ac1 = new AbortController()
    const lateFrameBox: { push: (() => void) | null } = { push: null }
    const lateChunkBackend = createHostStreamTtsBackend(() => ({
      [Symbol.asyncIterator]() {
        let emitted = false
        return {
          next() {
            if (!emitted) {
              emitted = true
              return new Promise((resolve) => {
                lateFrameBox.push = () => {
                  resolve({ value: { pcm: globalThis.btoa('\x00\x00\x00\x00'), sampleRate: 24_000 }, done: false })
                }
              })
            }
            return Promise.resolve({ value: undefined, done: true })
          },
        }
      },
    }))
    const pLate = lateChunkBackend.synthesize({ beatId: 'b1', text: '测试。', speechRate: 1 }, ac1.signal)
    await flushAsync()
    ac1.abort()
    lateFrameBox.push?.()
    await expect(pLate).rejects.toThrow()

    // Stream rejecting AFTER signal.abort() is ignored cleanly inside pump catch
    const acReject = new AbortController()
    const deferredReject = Promise.withResolvers<{ value: { pcm: string; sampleRate: number }; done: false }>()
    const lateRejectBackend = createHostStreamTtsBackend(() => ({
      [Symbol.asyncIterator]() {
        return { next: () => deferredReject.promise }
      },
    }))
    const pRej = lateRejectBackend.synthesize({ beatId: 'b1', text: '测试。', speechRate: 1 }, acReject.signal)
    await flushAsync()
    acReject.abort()
    deferredReject.reject(new Error('rejected after abort'))
    await flushAsync()
    await expect(pRej).rejects.toThrow()

    const earlyNonErr = createHostStreamTtsBackend(() => ({
      [Symbol.asyncIterator]() {
        /* oxlint-disable-next-line typescript/prefer-promise-reject-errors */
        return { next: () => Promise.reject('early-raw') }
      },
    }))
    await expect(earlyNonErr.synthesize({ beatId: 'b1', text: '测试。', speechRate: 1 }, new AbortController().signal))
      .rejects.toThrow('early-raw')

    let s2 = 0
    const lateNonErr = createHostStreamTtsBackend(() => ({
      [Symbol.asyncIterator]() {
        return {
          next() {
            s2 += 1
            if (s2 === 1) return Promise.resolve({ value: { pcm: globalThis.btoa('\x00\x00\x00\x00'), sampleRate: 24_000 }, done: false })
            /* oxlint-disable-next-line typescript/prefer-promise-reject-errors */
            return Promise.reject('late-raw')
          },
        }
      },
    }))
    const prep = await lateNonErr.synthesize({ beatId: 'b1', text: '测试。', speechRate: 1 }, new AbortController().signal)
    if (prep.kind === 'pcm-stream') {
      const it = prep.chunks[Symbol.asyncIterator]()
      await it.next()
      await expect(it.next()).rejects.toThrow('late-raw')
    }

    // 2. resolveDefaultSpeechLang: document.documentElement.lang set, and both empty -> en-US
    const prevLang = document.documentElement.lang
    const navLangDesc = saveDescriptor(globalThis.navigator, 'language')
    try {
      document.documentElement.lang = 'de-DE'
      const deBackend = createBrowserSpeechSynthesisBackend({
        speechSynthesis: { speak: () => {}, pause: () => {}, resume: () => {}, cancel: () => {} },
      })
      const deAudio = await deBackend.synthesize({ beatId: 'b1', text: 'Hallo', speechRate: 1 }, new AbortController().signal)
      expect(deAudio.kind === 'browser-utterance' && deAudio.lang).toBe('de-DE')

      document.documentElement.lang = ''
      Object.defineProperty(globalThis.navigator, 'language', { value: '', configurable: true })
      const enBackend = createBrowserSpeechSynthesisBackend({
        speechSynthesis: { speak: () => {}, pause: () => {}, resume: () => {}, cancel: () => {} },
      })
      const enAudio = await enBackend.synthesize({ beatId: 'b1', text: 'Hello', speechRate: 1 }, new AbortController().signal)
      expect(enAudio.kind === 'browser-utterance' && enAudio.lang).toBe('en-US')
    } finally {
      document.documentElement.lang = prevLang
      restoreDescriptor(globalThis.navigator, 'language', navLangDesc)
    }

    // 3. Browser speech + silent timer non-Error abort reasons + silent.isAvailable()
    const nonErrAbort = new AbortController()
    nonErrAbort.abort('raw-abort')
    const silent = createSilentTimerBackend()
    expect(silent.isAvailable()).toBe(true)
    await expect(silent.synthesize({ beatId: 'b1', text: 'Hello', speechRate: 1 }, nonErrAbort.signal)).rejects.toThrow()
    await expect(createBrowserSpeechSynthesisBackend().synthesize({ beatId: 'b1', text: 'Hello', speechRate: 1 }, nonErrAbort.signal)).rejects.toThrow()

    // 4. Active timer abort + utterance double pause/resume/settle + window undefined
    const acTimer = new AbortController()
    const timer = createPausableTimerHandle(5_000, acTimer.signal)
    acTimer.abort()
    await timer.finished

    const winDesc = saveDescriptor(globalThis, 'window')
    const savedWin = globalThis.window
    Object.defineProperty(globalThis, 'window', { value: undefined, configurable: true })
    try {
      expect(createBrowserSpeechSynthesisBackend().isAvailable()).toBe(false)
      const fallbackPlayer = createBrowserAudioPlayer()
      const uttHandle = fallbackPlayer.play({
        kind: 'browser-utterance',
        text: 'hi',
        lang: 'en-US',
        speechRate: 1,
        estimatedDurationMs: 5,
        backend: 'browser-speech-synthesis',
      }, new AbortController().signal)
      uttHandle.cancel()
      await uttHandle.finished

      // Default localOutput lazily created on PCM playback (no window -> timer fallback)
      const pcmHandle = fallbackPlayer.play({
        kind: 'pcm-s16le',
        pcmBytes: new Uint8Array(8),
        sampleRate: 24_000,
        durationMs: 5,
        backend: 'host-text-to-speech',
      }, new AbortController().signal)
      pcmHandle.cancel()
      await pcmHandle.finished
    } finally {
      if (winDesc !== undefined) {
        Object.defineProperty(globalThis, 'window', winDesc)
      } else {
        Object.defineProperty(globalThis, 'window', { value: savedWin, configurable: true })
      }
    }

    // 5. Utterance double pause, double resume, and settle called twice (cancel then onend)
    const uttDesc = saveDescriptor(globalThis, 'SpeechSynthesisUtterance')
    const uttBox: { last: { onend: (() => void) | null } | null } = { last: null }
    class FakeUtt {
      text: string
      lang = ''
      rate = 1
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(text: string) {
        this.text = text
        uttBox.last = this
      }
    }
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', { value: FakeUtt, configurable: true })
    try {
      const synth: SpeechSynthesisLike = {
        speak: () => {},
        pause: () => {},
        resume: () => {},
        cancel: () => {},
      }
      const player = createBrowserAudioPlayer({ speechSynthesis: synth })
      const handle = player.play({
        kind: 'browser-utterance',
        text: 'test',
        lang: 'en-US',
        speechRate: 1,
        estimatedDurationMs: 500,
        backend: 'browser-speech-synthesis',
      }, new AbortController().signal)
      handle.pause()
      handle.pause()
      handle.resume()
      handle.resume()
      const savedOnEnd = uttBox.last?.onend
      handle.cancel()
      savedOnEnd?.()
      await handle.finished
    } finally {
      restoreDescriptor(globalThis, 'SpeechSynthesisUtterance', uttDesc)
    }
  })

  it('covers tts-queue voice mute jump, playbackRate/defaultVoice invalidation, non-Error failures, and pause/stop races', async () => {
    // 1. setVoiceEnabled(false) while actively playing audible beat silences via jumpTo
    const synthCalls: string[] = []
    const primary: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      synthesize(req) {
        synthCalls.push(req.beatId)
        return Promise.resolve({
          kind: 'pcm-s16le',
          pcmBytes: new Uint8Array(8),
          sampleRate: 24_000,
          durationMs: 20,
          backend: 'host-text-to-speech',
        })
      },
    }
    const playDefers: PromiseWithResolvers<undefined>[] = []
    let onPlayStart: (() => void) | null = null
    const player: TtsPlaybackEngine = {
      play(_audio, signal): TtsPlaybackHandle {
        const d = Promise.withResolvers<undefined>()
        playDefers.push(d)
        onPlayStart?.()
        onPlayStart = null
        signal.addEventListener('abort', () => { d.resolve(undefined) }, { once: true })
        return {
          finished: d.promise,
          pause: () => {},
          resume: () => {},
          cancel: () => { d.resolve(undefined) },
        }
      },
    }
    const q = new TtsQueue({ primaryBackend: primary, player, voiceEnabled: true })
    q.setBeats([
      { beatId: 'b0', spokenScript: 'Zero beat.', pauseAfterMs: 20 },
      { beatId: 'b1', spokenScript: 'First beat.', pauseAfterMs: 0 },
    ])
    q.playFrom(0)
    await flushAsync()
    expect(q.getSnapshot().activeBackend).toBe('host-text-to-speech')
    // Muting mid-playback jumps to silent-timer on current beat
    q.setVoiceEnabled(false)
    await flushAsync()
    expect(q.getSnapshot().activeBackend).toBe('silent-timer')

    // Re-enable voice and update playbackRate / defaultVoice (invalidating lookahead prefetch while currentIndex is prefetched)
    q.setVoiceEnabled(true)
    const slowSynthGate = Promise.withResolvers<TtsPreparedAudio>()
    const qRate = new TtsQueue({
      primaryBackend: {
        kind: 'host-text-to-speech',
        isAvailable: () => true,
        synthesize: () => slowSynthGate.promise,
      },
      voiceEnabled: true,
    })
    qRate.setBeats([
      { beatId: 'r0', spokenScript: 'Zero.', pauseAfterMs: 0 },
      { beatId: 'r1', spokenScript: 'One.', pauseAfterMs: 0 },
    ])
    qRate.playFrom(0)
    qRate.setPlaybackRate(1.5)
    qRate.setPlaybackRate(1.5) // no-op
    qRate.setDefaultVoice('stella')
    qRate.setDefaultVoice('stella') // no-op
    slowSynthGate.resolve({ kind: 'silent', durationMs: 0, backend: 'silent-timer' })
    await flushAsync()
    qRate.dispose()

    // Trigger queue.pause() synchronously inside player.play()
    onPlayStart = () => { q.pause() }
    q.jumpTo(0)
    await flushAsync()
    expect(q.getSnapshot().status).toBe('paused')
    q.resume()
    await flushAsync()
    // Dispose while paused/running hits disposed guards
    q.dispose()
    q.setPlaybackRate(1.25)
    q.setDefaultVoice('tide')
    q.pause()

    // 2. Non-Error primary rejection, non-Error play rejection while paused, stop during dwell, and pause+stop during synth
    const nonErrPrimary: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      /* oxlint-disable-next-line typescript/prefer-promise-reject-errors */
      synthesize: () => Promise.reject('string-synth-err'),
    }
    const q2 = new TtsQueue({
      primaryBackend: nonErrPrimary,
      fallbackBackend: {
        kind: 'browser-speech-synthesis',
        isAvailable: () => false,
        /* oxlint-disable-next-line typescript/prefer-promise-reject-errors */
        synthesize: () => Promise.reject('unused'),
      },
      player: {
        play(): TtsPlaybackHandle {
          return {
            finished: new Promise((_res, rej) => {
              queueMicrotask(() => {
                q2.pause()
                /* oxlint-disable-next-line typescript/prefer-promise-reject-errors */
                rej('string-play-err')
              })
            }),
            pause: () => {},
            resume: () => {},
            cancel: () => {},
          }
        },
      },
      voiceEnabled: true,
    })
    q2.setBeats([{ beatId: 'e0', spokenScript: 'Error beat.', pauseAfterMs: 50 }])
    q2.playFrom(0)
    await flushAsync(20)
    expect(q2.getSnapshot().degraded).toBe(true)
    expect(q2.getSnapshot().lastWarning).toBe('string-play-err')
    q2.resume()
    await flushAsync()
    q2.stop()
    q2.dispose()

    // 3. Reject play().finished after stop() -> isStale branch in catch; pause then stop during synth
    const playGate3 = Promise.withResolvers<undefined>()
    const q3 = new TtsQueue({
      primaryBackend: createSilentTimerBackend(),
      player: {
        play(): TtsPlaybackHandle {
          return {
            finished: playGate3.promise,
            pause: () => {},
            resume: () => {},
            cancel: () => {},
          }
        },
      },
    })
    q3.setBeats([{ beatId: 's0', spokenScript: 'Stop beat.', pauseAfterMs: 0 }])
    q3.playFrom(0)
    await flushAsync()
    q3.stop()
    playGate3.reject(new Error('late play error'))
    await flushAsync()
    q3.dispose()

    // 4. Pause while synthesis is in flight, then stop while paused (waitWhilePaused returns false)
    const synthGate = Promise.withResolvers<TtsPreparedAudio>()
    const q4 = new TtsQueue({
      primaryBackend: {
        kind: 'host-text-to-speech',
        isAvailable: () => true,
        synthesize: () => synthGate.promise,
      },
    })
    q4.setBeats([{ beatId: 'p0', spokenScript: 'Paused beat.', pauseAfterMs: 50 }])
    q4.playFrom(0)
    await flushAsync()
    q4.pause()
    synthGate.resolve({ kind: 'silent', durationMs: 5, backend: 'host-text-to-speech' })
    await flushAsync()
    q4.stop()
    await flushAsync()
    q4.dispose()

    // 5. Dwell pause after beat completes -> pause during dwell, then stop -> hits dwell pause & post-dwell isStale
    const q5 = new TtsQueue({
      primaryBackend: createSilentTimerBackend(),
      player: {
        play(_audio, signal) { return createPausableTimerHandle(0, signal) },
      },
    })
    q5.setBeats([{ beatId: 'd0', spokenScript: 'Dwell beat.', pauseAfterMs: 500 }])
    q5.playFrom(0)
    await flushAsync(20)
    q5.pause()
    q5.stop()
    q5.dispose()

    // 6. Pause during play completion, then stop while paused at post-play waitWhilePaused (line 610)
    const playGate6 = Promise.withResolvers<undefined>()
    const q6 = new TtsQueue({
      primaryBackend: createSilentTimerBackend(),
      player: {
        play(): TtsPlaybackHandle {
          return {
            finished: playGate6.promise,
            pause: () => {},
            resume: () => {},
            cancel: () => {},
          }
        },
      },
    })
    q6.setBeats([{ beatId: 'w0', spokenScript: 'Wait beat.', pauseAfterMs: 0 }])
    q6.playFrom(0)
    await flushAsync()
    q6.pause()
    playGate6.resolve(undefined)
    await flushAsync()
    q6.stop()
    q6.dispose()

    // 7. Dwell timer fires right as queue pauses -> post-dwell waitWhilePaused returns false on stop (line 626)
    vi.useFakeTimers()
    try {
      const q7 = new TtsQueue({
        primaryBackend: createSilentTimerBackend(),
        player: { play: (_audio, signal) => createPausableTimerHandle(0, signal) },
      })
      q7.setBeats([{ beatId: 'dw0', spokenScript: 'Dwell post-pause.', pauseAfterMs: 50 }])
      q7.playFrom(0)
      await flushAsync()
      vi.advanceTimersByTime(50)
      q7.pause()
      await flushAsync()
      q7.stop()
      q7.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('live-beat-buffer.ts dynamic stage slicing and QA/pause transitions', () => {
  it('covers diverged frame prefix, PAUSED_QA tail-idle resume, paused new-beat arrival, and dynamic stage module slicing', () => {
    const planning = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Live Buffer',
    }).state
    const outlined = transitionCourseState(planning, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c-lbb',
      title: 'Live Buffer',
      beatsCount: 2,
    }).state

    const f1 = makeFrame(1, 'b1')
    const f1Alt = makeFrame(1, 'b1-different')
    const f2 = makeFrame(2, 'b2')

    // 1. Same length, different beatId -> isFramePrefix returns false -> resets course
    const st1 = reconcileLiveBeatBuffer(
      createLiveBeatBufferState(),
      { ...outlined, beatFrames: [f1] },
      { skipHistoricalOnAttach: false },
    ).state
    const diverged = reconcileLiveBeatBuffer(st1, { ...outlined, beatFrames: [f1Alt] }, { skipHistoricalOnAttach: false })
    expect(diverged.state.frames[0]?.beatId).toBe('b1-different')

    // 2. Returning from PAUSED_QA while atTailIdle === true with no new beats -> action 'none'
    const tailQa = {
      ...st1,
      paused: true as const,
      pauseReason: 'qa' as const,
      atTailIdle: true,
    }
    const resumedIdle = reconcileLiveBeatBuffer(tailQa, { ...outlined, phase: 'TEACHING', beatFrames: [f1] })
    expect(resumedIdle.action.kind).toBe('none')
    expect(resumedIdle.state.atTailIdle).toBe(true)

    // 2b. Fresh course first attached in PAUSED_QA with skipHistoricalOnAttach=false, plus repeated PAUSED_QA
    const freshQa = reconcileLiveBeatBuffer(
      createLiveBeatBufferState(),
      { ...outlined, phase: 'PAUSED_QA', beatFrames: [f1] },
      { skipHistoricalOnAttach: false },
    )
    expect(freshQa.action.kind).toBe('pauseForQa')
    expect(freshQa.state.pauseReason).toBe('qa')
    expect(reconcileLiveBeatBuffer(freshQa.state, { ...outlined, phase: 'PAUSED_QA', beatFrames: [f1] }).action.kind).toBe('none')
    expect(reconcileLiveBeatBuffer({ ...freshQa.state, paused: true, pauseReason: 'qa-pending' }, { ...outlined, phase: 'PAUSED_QA', beatFrames: [f1] }).action.kind).toBe('pauseForQa')

    // 3. New beat arrives while manually paused at tail -> advances displayIndex without auto-playing
    const tailManual = {
      ...st1,
      paused: true as const,
      pauseReason: 'manual' as const,
      atTailIdle: true,
    }
    const arrivedWhilePaused = reconcileLiveBeatBuffer(tailManual, { ...outlined, phase: 'TEACHING', beatFrames: [f1, f2] })
    expect(arrivedWhilePaused.action.kind).toBe('none')
    expect(arrivedWhilePaused.state.displayIndex).toBe(1)
    expect(arrivedWhilePaused.state.atTailIdle).toBe(false)

    // 4. sliceProjectionToBeatFrame: missing code file skipped, dynamic stage modules
    //    (cached, uncached, missing, canvas highlight, empty activeIds)
    const canvasCached: StageModule = {
      kind: 'canvas',
      moduleId: 'mod-canvas',
      beatId: 'b1',
      title: 'Canvas v1',
      revision: 1,
      blocks: [],
      highlightedBlockId: 'old',
    }
    const canvasLatest: StageModule = {
      ...canvasCached,
      title: 'Canvas v2',
      revision: 2,
      highlightedBlockId: 'new',
    }
    const widgetMod: StageModule = {
      kind: 'widget',
      moduleId: 'mod-widget',
      beatId: 'b1',
      title: 'Widget',
      widgetType: 'whiteboard',
      revision: 1,
      spec: { title: 'Board', nodes: [], edges: [] },
    }
    const fullWithStage: CourseState = {
      ...outlined,
      phase: 'TEACHING',
      stage: {
        layout: 'split-horizontal',
        activeModuleIds: ['mod-canvas', 'mod-widget'],
        moduleOrder: ['mod-canvas', 'mod-widget'],
        modules: { 'mod-canvas': canvasLatest, 'mod-widget': widgetMod },
      },
      beatFrames: [
        makeFrame(1, 'b1', {
          codeFileRevisions: { 'ghost.py': 1 },
          moduleRevisions: { 'mod-canvas': 1, 'mod-widget': 1, 'mod-missing': 1 },
          highlightedBlocks: { 'mod-canvas': 'blk-1' },
          activeModuleIds: ['non-existent'],
          stageLayout: 'focus',
        }),
        makeFrame(2, 'b2'),
      ],
    }

    const sliced = sliceProjectionToBeatFrame(fullWithStage, fullWithStage.beatFrames[0]!, false, {
      codeFiles: new Map(),
      sims: new Map(),
      stageModules: new Map([['mod-canvas@r1', canvasCached]]),
    })
    expect(sliced.code.files).toEqual({})
    expect(sliced.stage?.layout).toBe('focus')
    expect(sliced.stage?.activeModuleIds).toEqual(['mod-canvas'])
    expect(sliced.stage?.moduleOrder).toEqual(['mod-canvas', 'mod-widget'])
    expect(sliced.stage?.modules['mod-canvas']?.kind === 'canvas' && sliced.stage.modules['mod-canvas'].highlightedBlockId).toBe('blk-1')

    // Fallback: undefined activeModuleIds / stageLayout / highlightedBlockId=null, and legacy frame with no moduleRevisions
    const slicedFallback = sliceProjectionToBeatFrame(
      fullWithStage,
      makeFrame(1, 'b1', {
        moduleRevisions: { 'mod-canvas': 2 },
        highlightedBlocks: { 'mod-canvas': null },
      }),
      false,
    )
    expect(slicedFallback.stage?.layout).toBe('split-horizontal')
    expect(slicedFallback.stage?.activeModuleIds).toEqual(['mod-canvas'])
    expect(slicedFallback.stage?.modules['mod-canvas']?.kind === 'canvas' && slicedFallback.stage.modules['mod-canvas'].highlightedBlockId).toBeNull()

    const slicedCleared = sliceProjectionToBeatFrame(fullWithStage, makeFrame(1, 'b1'), false)
    expect(slicedCleared.stage).toBeUndefined()

    // 4b. sliceProjectionToBeatFrame edge branches: missing mathStep, non-active code file,
    //     sim mismatch, null simMountRevision, visible checkpoint
    const simProjection: CourseState = {
      ...outlined,
      phase: 'CHECKPOINT',
      code: {
        activeFilePath: 'active.py',
        files: {
          'active.py': { filePath: 'active.py', language: 'python', content: 'a', revision: 1, highlightLines: [1], lastAnnotations: [], runOutput: null },
          'other.py': { filePath: 'other.py', language: 'python', content: 'b', revision: 1, highlightLines: [1], lastAnnotations: [], runOutput: null },
        },
      },
      sim: {
        simId: 'sim-a',
        beatId: 'b1',
        title: 'Sim A',
        renderer: 'canvas',
        htmlBundle: '',
        controls: [],
        params: {},
        autoPlay: true,
        aspectRatio: '16:9',
        mountRevision: 2,
      },
      activeCheckpoint: {
        checkpointId: 'cp-1',
        beatId: 'b1',
        kind: 'short_answer',
        question: 'Q?',
        allowSkip: true,
      },
      beatFrames: [makeFrame(1, 'b1'), makeFrame(2, 'b2')],
    }
    const slicedVisibleCp = sliceProjectionToBeatFrame(
      simProjection,
      makeFrame(1, 'b1', {
        mathStepIds: ['missing-step'],
        codeActiveFilePath: 'active.py',
        codeFileRevisions: { 'active.py': 1, 'other.py': 1 },
        codeHighlightLines: [1],
        simId: 'sim-a',
        simMountRevision: null,
      }),
      false,
    )
    expect(slicedVisibleCp.math.steps).toEqual([])
    expect(slicedVisibleCp.code.files['other.py']?.highlightLines).toEqual([1])
    expect(slicedVisibleCp.sim?.mountRevision).toBe(2)
    expect(slicedVisibleCp.activeCheckpoint?.checkpointId).toBe('cp-1')

    const slicedNoSimMatch = sliceProjectionToBeatFrame(
      simProjection,
      makeFrame(1, 'b1', { simId: 'sim-other', simMountRevision: 1 }),
      false,
    )
    expect(slicedNoSimMatch.sim).toBeNull()

    // 5. Controller resumeFromQa (stopped queue, not tail idle; empty frames; tail-idle),
    //    handleQueueComplete twice, ingestProjection(null), and toggleManualPause resume
    const queue = new TtsQueue({ primaryBackend: createSilentTimerBackend(), voiceEnabled: false })
    const ctrl = new LiveBeatBufferController(queue, { skipHistoricalOnAttach: false })
    ctrl.pauseForQa()
    ctrl.resumeFromQa() // frames.length === 0
    ctrl.ingestProjection({ ...outlined, phase: 'TEACHING', beatFrames: [f1, f2] })
    ctrl.pauseForQa()
    queue.stop()
    ctrl.resumeFromQa()
    expect(ctrl.getSnapshot().paused).toBe(false)

    ctrl.toggleManualPause()
    expect(ctrl.getSnapshot().paused).toBe(true)
    ctrl.toggleManualPause()
    expect(ctrl.getSnapshot().paused).toBe(false)

    ctrl.handleQueueComplete()
    ctrl.handleQueueComplete() // already atTailIdle
    ctrl.pauseForQa()
    queue.stop()
    ctrl.resumeFromQa() // atTailIdle === true and queue stopped

    ctrl.ingestProjection(null)
    ctrl.dispose()
    queue.dispose()
  })
})

describe('mount.ts streams, optional actions, viewport guard, workspace callbacks, and hub/settings wiring', () => {
  it('covers narrow viewport auto-open guard, $stream reconnecting mirror, stream dispose errors, and absent remote streams', async () => {
    const mmDesc = saveDescriptor(globalThis, 'matchMedia')
    try {
      // Narrow viewport prevents auto-open
      Object.defineProperty(globalThis, 'matchMedia', {
        value: () => ({ matches: false }),
        configurable: true,
      })
      const sid = SessionId('narrow-1')
      const openTabIn = vi.fn()
      const mounted = createSnapshotStore<SessionId | undefined>(sid)
      const list = createSnapshotStore({
        ids: [sid],
        byId: {},
        projectionsBySession: { [sid]: { values: { course: { phase: 'PLANNING' } }, state: 'ready', error: null } },
      })
      const ctxNarrow = {
        sessions: { list, binding: () => undefined },
        sidebarRight: { mounted, openTabIn },
      }
      const stopNarrow = observeCourseAutoOpen(ctxNarrow as never)
      expect(openTabIn).not.toHaveBeenCalled()
      // List updates while mounted is undefined are ignored safely
      mounted.set(undefined)
      list.set({ ids: [], byId: {}, projectionsBySession: {} })
      stopNarrow()
    } finally {
      restoreDescriptor(globalThis, 'matchMedia', mmDesc)
    }

    // Absent optional stream methods fall back cleanly
    const ctxAbsent = {
      remote: { course: {} },
    }
    const sttAbsent = observeCourseSttStatus(ctxAbsent as never)
    const brainAbsent = observeCourseBrain(ctxAbsent as never)
    expect(sttAbsent.state.getSnapshot()).toEqual({ available: false, languages: [] })
    expect(brainAbsent.state.getSnapshot().dueCount).toBe(0)
    await sttAbsent.dispose()
    await brainAbsent.dispose()

    // Reconnecting `$stream` branch + item.accept() + dispose() + stream error fallback (including brain with no onDownValue)
    const streamDispose = vi.fn(async () => {})
    const sampleStt: CourseSttStatus = { available: true, languages: ['en'] }
    const sampleBrain: CourseBrainSnapshot = {
      version: 0,
      profile: {
        displayName: 'Ada',
        background: 'Physics',
        preferredLanguage: 'en',
        defaultPedagogyMode: 'lecture',
        analogies: [],
        updatedAt: '2026-01-01T00:00:00Z',
      },
      masteryNodes: [],
      masteryEdges: [],
      courses: [],
      cards: [],
      dueCount: 3,
    }
    const ctxStream = {
      remote: {
        $stream: <T>(opts: {
          name: string
          open: (s: AbortSignal) => AsyncIterable<T>
          ended: () => Error
          carrierFailed: () => void
        }) => {
          opts.ended()
          opts.open(new AbortController().signal)
          const value = (opts.name.includes('STT') ? sampleStt : sampleBrain) as T
          return {
            dispose: streamDispose,
            async *[Symbol.asyncIterator]() {
              yield { value, accept: () => {} }
              opts.carrierFailed()
            },
          }
        },
        course: {
          followSttStatus: () => ({ async *[Symbol.asyncIterator]() {} }),
          followBrain: () => ({ async *[Symbol.asyncIterator]() {} }),
        },
      },
    }
    const sttObs = observeCourseSttStatus(ctxStream as never)
    const brainObs = observeCourseBrain(ctxStream as never)
    await flushAsync()
    expect(sttObs.state.getSnapshot()).toEqual({ available: false, languages: [] })
    expect(brainObs.state.getSnapshot().dueCount).toBe(3)
    await sttObs.dispose()
    await brainObs.dispose()
    expect(streamDispose).toHaveBeenCalledTimes(2)

    // Fallback stream: abort mid-yield (break branch), reject after abort, and throw inside dispose()
    const ctxThrowDispose = {
      remote: {
        course: {
          followSttStatus: (signal: AbortSignal) => ({
            dispose() { throw new Error('already disposed') },
            [Symbol.asyncIterator]() {
              return {
                next: () => new Promise<IteratorResult<CourseSttStatus>>((resolve) => {
                  signal.addEventListener('abort', () => {
                    resolve({ value: { available: true, languages: ['en'] }, done: false })
                  }, { once: true })
                }),
              }
            },
          }),
        },
      },
    }
    const sttThrow = observeCourseSttStatus(ctxThrowDispose as never)
    await flushAsync()
    await sttThrow.dispose()

    const ctxRejectAfterAbort = {
      remote: {
        course: {
          followSttStatus: (signal: AbortSignal) => ({
            [Symbol.asyncIterator]() {
              return {
                next: () => new Promise<IteratorResult<CourseSttStatus>>((_resolve, reject) => {
                  signal.addEventListener('abort', () => { reject(new Error('late stream err')) }, { once: true })
                }),
              }
            },
          }),
        },
      },
    }
    const sttLateRej = observeCourseSttStatus(ctxRejectAfterAbort as never)
    await flushAsync()
    await sttLateRej.dispose()
  })

  it('covers all optional Remote actions, tab workspace callbacks, bundle settings, and learning hub callbacks inside mountCourse', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    const okVal = { ok: true as const, value: { previousPhase: 'IDLE', nextPhase: 'TEACHING', eventType: 'test' } }
    const errRes = { ok: false as const, error: new Error('remote rejected') }
    const courseRemote = {
      startCourse: vi.fn(async () => okVal),
      abortCourse: vi.fn(async () => okVal),
      raiseHand: vi.fn(async () => ({ ok: true as const, value: { qaSessionId: SessionId('qa-1'), phase: 'PAUSED_QA', serializedContext: '' } })),
      resumeFromQa: vi.fn(async () => okVal),
      submitCheckpoint: vi.fn(async () => okVal),
      skipCheckpoint: vi.fn(async () => okVal),
      updateOutlineChapters: vi.fn(async () => okVal),
      runLabCode: vi.fn(async () => ({ ok: true as const, value: { stdout: 'ok', stderr: '', exitCode: 0, timedOut: false, durationMs: 1 } })),
      submitLabWork: vi.fn(async () => okVal),
      submitWidgetAction: vi.fn(async () => ({ ok: true as const, value: { accepted: true } })),
      synthesizeBeat: vi.fn(() => ({ dispose: () => {}, async *[Symbol.asyncIterator]() {} })),
      setPedagogyMode: vi.fn(async () => okVal),
      steerCourse: vi.fn(async () => okVal),
      exportCourse: vi.fn(async () => ({ ok: true as const, value: { filename: 'a.md', mimeType: 'text/markdown', content: '# hi' } })),
      transcribeVoice: vi.fn(async () => ({ ok: true as const, value: { text: 'hello' } })),
      getCoStudyStatus: vi.fn(async () => ({ ok: true as const, value: { enabled: false } })),
      shareCoStudyClassroom: vi.fn(async () => ({ ok: true as const, value: { roomId: 'r1', shareUrl: 'https://example.invalid/r1' } })),
      configureVoice: vi.fn()
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce(errRes),
      synthesizeSample: vi.fn(() => ({ dispose: () => {}, async *[Symbol.asyncIterator]() {} })),
      reviewFlashcard: vi.fn()
        .mockResolvedValueOnce({ ok: true, value: { id: 'c1' } })
        .mockResolvedValueOnce(errRes),
      scheduleReview: vi.fn()
        .mockResolvedValueOnce({ ok: true, value: { id: 's1' } })
        .mockResolvedValueOnce(errRes),
      updateLearnerProfile: vi.fn()
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce(errRes),
      upsertMasteryNode: vi.fn()
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce(errRes),
      followTtsStatus: () => ({ async *[Symbol.asyncIterator]() { yield { state: 'unavailable' } satisfies CourseTtsStatus } }),
    }
    const unmount = vi.fn(async () => {})
    ctx.provide('remote', {
      course: courseRemote,
      $mount: () => Promise.resolve(unmount),
    } as never)
    ctx.provide('remote:course' as never, courseRemote as never)

    interface SlotReg {
      name: string
      key?: string
      id?: string
      label?: () => string
      inject?: (id?: SessionId) => object
    }
    const slotRegs = new Map<string, SlotReg>()
    ctx.provide('slots', {
      inject: (_name: string, register: () => () => void) => ctx.effect(register),
      register: (opt: SlotReg) => {
        const k = opt.key ?? opt.id
        slotRegs.set(k === undefined ? opt.name : `${opt.name}:${k}`, opt)
        return () => { slotRegs.delete(k === undefined ? opt.name : `${opt.name}:${k}`) }
      },
    } as never)
    ctx.provide('locale', { register: () => () => {}, bind: () => (k: string) => k } as never)
    const selectSession = vi.fn()
    ctx.provide('sessions', {
      list: createSnapshotStore({ ids: [], byId: {}, projectionsBySession: {} }),
      binding: () => undefined,
      select: selectSession,
    } as never)
    const openResourceIn = vi.fn()
    const openTabIn = vi.fn()
    ctx.provide('sidebarRight', {
      mounted: createSnapshotStore(undefined),
      openTabIn,
      openResourceIn,
    } as never)
    ctx.provide('sidebarRightTabs', { register: () => () => {} } as never)
    ctx.provide('commandUi', { decorate: () => () => {} } as never)
    ctx.provide('uiConversation', { binding: vi.fn() } as never)
    ctx.provide('theme', {} as never)
    const selectPanel = vi.fn()
    ctx.provide('layout' as never, { selectPanel } as never)
    const openSession = vi.fn()
    ctx.provide('uiWorkspace' as never, { openSession } as never)

    const contribution: TypertRemoteContribution = { package: '@deepseek-ai/dsh-course', descriptors: [] }
    const fiber = ctx.plugin({ inject: [...inject], apply: (child: Context) => mountCourse(child, contribution) })
    await fiber.await()

    const sid = SessionId('full-mount-1')
    const tabInjected = slotRegs.get(`sidebar.right.pane.tab:${COURSE_STAGE_ID}`)!.inject!(sid) as CourseStageTabInjected

    // accountSignIn absent -> openAccountSignIn is safe no-op; retainQaSession forwards to sessions.list/retain
    tabInjected.openAccountSignIn?.()
    const preAbortQa = new AbortController()
    preAbortQa.abort(new Error('qa pre-abort'))
    await expect(tabInjected.retainQaSession(SessionId('qa-m'), preAbortQa.signal)).rejects.toThrow('qa pre-abort')

    // Invoke all courseActions (both with and without optional parameters)
    await tabInjected.courseActions.startCourse({ topic: 'Calculus' })
    await tabInjected.courseActions.abortCourse('user stopped')
    await tabInjected.courseActions.updateOutlineChapters?.([])
    await tabInjected.courseActions.updateOutlineChapters?.([], true)
    await tabInjected.courseActions.runLabCode?.({ filePath: 'main.py', language: 'python', content: 'print(1)' })
    await tabInjected.courseActions.submitLabWork?.({ moduleId: 'lab-1', filePath: 'main.py', language: 'python', content: 'print(1)' })
    await tabInjected.courseActions.submitWidgetAction?.({ moduleId: 'w-1', widgetType: 'whiteboard', actionType: 'widget_custom_action', summary: 'test', payload: {} })
    tabInjected.courseActions.synthesizeBeat?.({ beatId: 'b1', speechRate: 1 })
    await tabInjected.courseActions.setPedagogyMode?.('socratic')
    await tabInjected.courseActions.steerCourse?.('faster')
    await tabInjected.courseActions.steerCourse?.('slower', 'too dense')
    await tabInjected.courseActions.exportCourse?.('markdown')
    await tabInjected.courseActions.transcribeVoice?.({ audioBase64: '' })
    await tabInjected.courseActions.getCoStudyStatus?.()
    await tabInjected.courseActions.shareCoStudyClassroom?.()
    await tabInjected.courseActions.shareCoStudyClassroom?.('Study Room')
    await tabInjected.courseActions.resumeFromQa(SessionId('qa-1'))
    await tabInjected.courseActions.skipCheckpoint('cp-1', 'skip reason')

    // openDocumentResource (current-session URI accepted, other-session / traversal URIs rejected, relative URI, and throwing fallback)
    const sessionDocUri = `dsh-resource://file/session/${encodeURIComponent(sid)}/doc.pdf`
    tabInjected.openDocumentResource?.(sessionDocUri)
    expect(openResourceIn).toHaveBeenLastCalledWith(sid, sessionDocUri)
    const callsBeforeBlocked = openResourceIn.mock.calls.length
    tabInjected.openDocumentResource?.('dsh-resource://file/doc.pdf')
    tabInjected.openDocumentResource?.('../secret.txt')
    expect(openResourceIn).toHaveBeenCalledTimes(callsBeforeBlocked)
    tabInjected.openDocumentResource?.('/notes/ch 1.md')
    expect(openResourceIn).toHaveBeenLastCalledWith(sid, `dsh-resource://file/session/${encodeURIComponent(sid)}/notes/ch%201.md`)
    openResourceIn.mockImplementationOnce(() => { throw new Error('no doc tab') })
    tabInjected.openDocumentResource?.('notes.md')

    // openWebInBrowser (tab success, fallback to globalThis.open, and globalThis.open absent)
    tabInjected.openWebInBrowser?.('https://example.invalid')
    expect(openTabIn).toHaveBeenLastCalledWith(sid, 'browser')
    const openSpy = vi.spyOn(globalThis, 'open').mockReturnValue(null)
    openTabIn.mockImplementationOnce(() => { throw new Error('no browser tab') })
    tabInjected.openWebInBrowser?.('https://example.invalid/doc')
    expect(openSpy).toHaveBeenCalledWith('https://example.invalid/doc', '_blank', 'noopener,noreferrer')
    const openDesc = saveDescriptor(globalThis, 'open')
    try {
      Object.defineProperty(globalThis, 'open', { value: undefined, configurable: true })
      openTabIn.mockImplementationOnce(() => { throw new Error('no browser tab') })
      tabInjected.openWebInBrowser?.('https://example.invalid/no-open')
    } finally {
      restoreDescriptor(globalThis, 'open', openDesc)
    }

    // openTerminal (success and throwing fallback)
    tabInjected.openTerminal?.()
    expect(openTabIn).toHaveBeenLastCalledWith(sid, 'terminal')
    openTabIn.mockImplementationOnce(() => { throw new Error('no terminal tab') })
    tabInjected.openTerminal?.()

    // Bundle settings slot (plugins.bundle.config)
    const bundleSettings = slotRegs.get('plugins.bundle.config:@deepseek-ai/dsh-course-bundle')!.inject!() as CourseBundleSettingsInjected
    bundleSettings.signIn?.()
    bundleSettings.updatePreferences?.({ playbackRate: 1.25 })
    await bundleSettings.configureVoice?.('stella')
    await expect(bundleSettings.configureVoice?.('bad')).rejects.toThrow('remote rejected')
    bundleSettings.synthesizeSample?.('stella', 'en', new AbortController().signal)

    // Learning Hub panel, sidebar icon label, and due badge
    const hub = slotRegs.get(`main:${LEARNING_HUB_PANEL_ID}`)!.inject!() as LearningHubPageInjected
    const sessOpen = SessionId('sess-open')
    hub.onOpenCourseSession?.(sessOpen, 'c-1')
    expect(openSession).toHaveBeenCalledWith(sessOpen)
    expect(selectPanel).not.toHaveBeenCalled()
    expect(openTabIn).toHaveBeenLastCalledWith(sessOpen, COURSE_STAGE_KIND, { params: { courseId: 'c-1' } })

    await hub.onReviewCard?.('c1', 3)
    await expect(hub.onReviewCard?.('c1', 3)).rejects.toThrow('remote rejected')
    await hub.onScheduleReview?.({ title: 'Optics', dailyTime: '20:00', timeZone: 'UTC' })
    await expect(hub.onScheduleReview?.({ title: 'Optics', dailyTime: '20:00', timeZone: 'UTC' })).rejects.toThrow('remote rejected')
    await hub.onUpdateProfile?.({ displayName: 'Ada' })
    await expect(hub.onUpdateProfile?.({ displayName: 'Ada' })).rejects.toThrow('remote rejected')
    await hub.onUpsertMastery?.({ conceptId: 'm1', label: 'Waves', score: 0.8 })
    await expect(hub.onUpsertMastery?.({ conceptId: 'm1', label: 'Waves', score: 0.8 })).rejects.toThrow('remote rejected')

    expect(slotRegs.get(`sidebar.panellist:${LEARNING_HUB_PANEL_ID}`)!.label?.()).toBe('hub.panelTitle')
    const badge = slotRegs.get(`sidebar.panellist.trailing:${LEARNING_HUB_PANEL_ID}`)!.inject!() as LearningHubBadgeInjected
    expect(badge.hooks.brain.getSnapshot().dueCount).toBe(0)

    await fiber.dispose()
    expect(unmount).toHaveBeenCalledOnce()
  })
})
