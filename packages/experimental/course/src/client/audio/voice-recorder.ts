/**
 * Browser microphone WAV recorder (16 kHz 16-bit mono PCM WAV) for Host `ctx.speechToText`
 * plus Web Speech API (`SpeechRecognition`) fallback when Host STT is unavailable.
 * Zero Node-only imports so `lib/client.js` stays browser-pure.
 * @module @deepseek-ai/dsh-course/client/audio/voice-recorder
 */

import { CourseError } from '../../errors.ts'

/** Target sample rate (16 kHz mono) expected by standard speech-to-text providers. */
export const VOICE_RECORDING_SAMPLE_RATE = 16_000

/** Captured WAV audio clip ready for base64 upload to `course.transcribeVoice`. */
export interface RecordedWavAudio {
  readonly wavBytes: Uint8Array
  readonly audioBase64: string
  readonly durationSeconds: number
  readonly sampleRate: number
}

/** Handle for an active microphone WAV recording session. */
export interface VoiceRecordingHandle {
  stop(): Promise<RecordedWavAudio>
  cancel(): void
}

/** Minimal browser `SpeechRecognition` surface for type-safe fallback without lib.dom gaps. */
export interface BrowserSpeechRecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: {
    readonly results: ArrayLike<ArrayLike<{ readonly transcript: string }>>
  }) => void) | null
  onerror: ((event: { readonly error?: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognitionLike

/**
 * Downsample mono `Float32Array` audio via box-averaging from `fromRate` to `toRate`.
 * @param input - input mono PCM samples in `[-1, 1]`.
 * @param fromRate - source sample rate in Hz.
 * @param toRate - destination sample rate in Hz.
 * @returns resampled mono PCM samples.
 */
export function downsampleFloat32(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (input.length === 0 || fromRate <= 0 || toRate <= 0) return new Float32Array(0)
  if (fromRate === toRate) return input.slice()
  const ratio = fromRate / toRate
  const outputLength = Math.max(1, Math.round(input.length / ratio))
  const output = new Float32Array(outputLength)
  for (let i = 0; i < outputLength; i += 1) {
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)))
    let sum = 0
    for (const sample of input.subarray(start, end)) {
      sum += sample
    }
    output[i] = sum / Math.max(1, end - start)
  }
  return output
}

/**
 * Encode mono `Float32Array` samples (`[-1, 1]`) as a RIFF/WAVE 16-bit PCM file.
 * @param samples - mono normalized PCM samples.
 * @param sampleRate - sample rate in Hz (default 16000).
 * @returns complete RIFF WAV byte buffer.
 */
export function encodeWavPcm16(
  samples: Float32Array,
  sampleRate: number = VOICE_RECORDING_SAMPLE_RATE,
): Uint8Array {
  const dataByteLength = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataByteLength)
  const view = new DataView(buffer)

  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataByteLength, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeAscii(36, 'data')
  view.setUint32(40, dataByteLength, true)

  for (const [i, sample] of samples.entries()) {
    const clamped = Math.max(-1, Math.min(1, sample))
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff)
    view.setInt16(44 + i * 2, int16, true)
  }

  return new Uint8Array(buffer)
}

/**
 * Browser-safe base64 encoder for binary audio buffers (zero Node `Buffer` dependency).
 * @param bytes - raw binary payload.
 * @returns base64-encoded string.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return ''
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.byteLength, i + chunkSize))
    binary += String.fromCharCode(...slice)
  }
  return globalThis.btoa(binary)
}

interface WindowWithSpeechRecognition extends Window {
  SpeechRecognition?: SpeechRecognitionCtor
  webkitSpeechRecognition?: SpeechRecognitionCtor
}

function resolveSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof globalThis.window === 'undefined') return null
  const win: WindowWithSpeechRecognition = globalThis.window
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null
}

/**
 * Whether the browser exposes `navigator.mediaDevices.getUserMedia`, `MediaRecorder`, and `AudioContext`.
 * @returns true when microphone WAV recording is supported.
 */
export function isMicRecordingSupported(): boolean {
  if (typeof globalThis.navigator === 'undefined' || typeof globalThis.window === 'undefined') {
    return false
  }
  const nav: { readonly mediaDevices?: Partial<MediaDevices> } = globalThis.navigator
  return typeof nav.mediaDevices?.getUserMedia === 'function'
    && typeof globalThis.MediaRecorder === 'function'
    && typeof globalThis.window.AudioContext === 'function'
}

/**
 * Whether the browser exposes the Web Speech API `SpeechRecognition` fallback.
 * @returns true when browser speech recognition is available.
 */
export function isBrowserSpeechRecognitionSupported(): boolean {
  return resolveSpeechRecognitionCtor() !== null
}

/**
 * Start capturing mono microphone audio via `MediaRecorder` and decode on `stop()`
 * into a 16 kHz 16-bit mono WAV clip suitable for `course.transcribeVoice`.
 * @returns active {@link VoiceRecordingHandle}.
 */
export async function startMicWavRecording(): Promise<VoiceRecordingHandle> {
  if (!isMicRecordingSupported()) {
    throw new CourseError('Microphone recording is unavailable in this browser', 'COURSE_VOICE_RECORDING_ERROR')
  }
  const stream = await globalThis.navigator.mediaDevices.getUserMedia({ audio: true })
  const recorder = new globalThis.MediaRecorder(stream)
  const blobs: Blob[] = []
  let stopped = false

  recorder.ondataavailable = (event: BlobEvent) => {
    if (event.data.size > 0) blobs.push(event.data)
  }

  const releaseTracks = (): void => {
    for (const track of stream.getTracks()) {
      track.stop()
    }
  }

  recorder.start()

  return {
    async stop(): Promise<RecordedWavAudio> {
      if (stopped) {
        const emptyWav = encodeWavPcm16(new Float32Array(0), VOICE_RECORDING_SAMPLE_RATE)
        return {
          wavBytes: emptyWav,
          audioBase64: bytesToBase64(emptyWav),
          durationSeconds: 0,
          sampleRate: VOICE_RECORDING_SAMPLE_RATE,
        }
      }
      stopped = true
      await new Promise<void>((resolve) => {
        if (recorder.state === 'inactive') {
          resolve()
          return
        }
        recorder.addEventListener('stop', () => { resolve() }, { once: true })
        recorder.stop()
      })
      releaseTracks()

      const blob = new Blob(blobs, { type: recorder.mimeType || 'audio/webm' })
      const encodedBytes = await blob.arrayBuffer()
      const audioContext = new globalThis.window.AudioContext()
      try {
        const decoded = await audioContext.decodeAudioData(encodedBytes)
        const channel = decoded.getChannelData(0)
        const resampled = downsampleFloat32(channel, decoded.sampleRate, VOICE_RECORDING_SAMPLE_RATE)
        const wavBytes = encodeWavPcm16(resampled, VOICE_RECORDING_SAMPLE_RATE)
        return {
          wavBytes,
          audioBase64: bytesToBase64(wavBytes),
          durationSeconds: resampled.length / VOICE_RECORDING_SAMPLE_RATE,
          sampleRate: VOICE_RECORDING_SAMPLE_RATE,
        }
      } finally {
        void audioContext.close().catch((_closeErr: unknown) => {
          // Ignore AudioContext close failure after WAV decode completes.
        })
      }
    },
    cancel(): void {
      if (stopped) return
      stopped = true
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch (_stopErr) {
          // Ignore recorder stop errors during cancellation.
        }
      }
      releaseTracks()
    },
  }
}

/**
 * Run one browser Web Speech API recognition utterance when Host `ctx.speechToText` is unavailable.
 * @param options - optional BCP-47 language hint and abort signal.
 * @returns control handle with `finished` transcript promise and `stop()`/`cancel()`.
 */
export function startBrowserSpeechRecognition(options: {
  readonly lang?: string | undefined
  readonly signal?: AbortSignal | undefined
} = {}): {
  readonly finished: Promise<string>
  stop(): void
  cancel(): void
} {
  const Ctor = resolveSpeechRecognitionCtor()
  if (Ctor === null) {
    return {
      finished: Promise.reject(new CourseError('Browser SpeechRecognition is unavailable', 'COURSE_VOICE_RECORDING_ERROR')),
      stop() {},
      cancel() {},
    }
  }
  const recognition = new Ctor()
  recognition.lang = options.lang ?? (typeof document !== 'undefined' && document.documentElement.lang ? document.documentElement.lang : 'zh-CN')
  recognition.interimResults = false
  recognition.continuous = false

  const deferred = Promise.withResolvers<string>()
  let settled = false
  let captured = ''

  const settle = (err?: unknown): void => {
    if (settled) return
    settled = true
    options.signal?.removeEventListener('abort', onAbort)
    if (err !== undefined) {
      if (err instanceof Error) {
        deferred.reject(err)
      } else {
        const detail = typeof err === 'string' ? err : 'SpeechRecognition failed'
        deferred.reject(new CourseError(detail, 'COURSE_VOICE_RECORDING_ERROR'))
      }
    } else {
      deferred.resolve(captured.trim())
    }
  }

  const onAbort = (): void => {
    try {
      recognition.abort()
    } catch (_abortErr) {
      // Ignore browser recognition abort errors during teardown.
    }
    settle()
  }

  recognition.onresult = (event) => {
    const parts: string[] = []
    for (let i = 0; i < event.results.length; i += 1) {
      const alt = event.results[i]?.[0]
      if (alt?.transcript !== undefined && alt.transcript.trim().length > 0) {
        parts.push(alt.transcript.trim())
      }
    }
    captured = parts.join(' ').trim()
  }
  recognition.onerror = (event) => {
    if (event.error === 'aborted' || event.error === 'no-speech') {
      settle()
    } else {
      settle(new CourseError(`SpeechRecognition error: ${event.error ?? 'unknown'}`, 'COURSE_VOICE_RECORDING_ERROR'))
    }
  }
  recognition.onend = () => { settle() }

  if (options.signal?.aborted) {
    settle()
  } else {
    options.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      recognition.start()
    } catch (err) {
      settle(err)
    }
  }

  return {
    finished: deferred.promise,
    stop() {
      try {
        recognition.stop()
      } catch (_stopErr) {
        // Ignore stop errors when recognition already ended.
      }
    },
    cancel() {
      onAbort()
    },
  }
}
