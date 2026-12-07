/**
 * Shared pluggable TTS backend contracts, pure spoken-script validation,
 * duration estimation, and Edge-TTS configuration stub (zero Node/DOM deps).
 * @module @deepseek-ai/dsh-course/tts-types
 */

/** Discriminator identifying which TTS backend produced a speech artifact. */
export type TtsBackendKind =
  | 'host-text-to-speech'
  | 'browser-speech-synthesis'
  | 'edge-tts-stub'
  | 'silent-timer'

/** Request passed into a pluggable {@link TtsBackend.synthesize} call. */
export interface TtsSynthesizeRequest {
  readonly beatId: string
  /** Pure natural-language spoken script (must contain no LaTeX/Markdown/code tokens). */
  readonly text: string
  /** Relative speech rate multiplier in `[0.7, 1.5]`; defaults to `1.0`. */
  readonly speechRate?: number | undefined
  /** Optional provider voice identifier. */
  readonly voice?: string | undefined
  /** BCP-47 language tag (defaults to `'zh-CN'`). */
  readonly lang?: string | undefined
}

/** One decoded chunk emitted by a streaming 16-bit mono PCM backend. */
export interface PcmAudioChunk {
  readonly pcmBytes: Uint8Array
  readonly sampleRate: number
}

/** Playable speech artifact returned by {@link TtsBackend.synthesize}. */
export type TtsPreparedAudio =
  | {
    readonly kind: 'pcm-s16le'
    readonly sampleRate: number
    readonly pcmBytes: Uint8Array
    readonly durationMs: number
    readonly backend: TtsBackendKind
  }
  | {
    readonly kind: 'pcm-stream'
    readonly sampleRate: number
    /** Ordered stream of decoded 16-bit signed little-endian mono PCM chunks. */
    readonly chunks: AsyncIterable<PcmAudioChunk>
    readonly estimatedDurationMs: number
    readonly backend: TtsBackendKind
  }
  | {
    readonly kind: 'browser-utterance'
    readonly text: string
    readonly speechRate: number
    readonly lang: string
    readonly voice?: string | undefined
    readonly estimatedDurationMs: number
    readonly backend: TtsBackendKind
  }
  | {
    readonly kind: 'silent'
    readonly durationMs: number
    readonly backend: TtsBackendKind
  }

/** Pluggable speech synthesis backend contract shared by Host, Browser, and Edge-TTS stubs. */
export interface TtsBackend {
  readonly kind: TtsBackendKind
  /** Whether this backend is ready to accept synthesis calls in the current runtime. */
  isAvailable(): boolean
  /**
   * Synthesize or prepare one pure spoken beat script into a playable artifact.
   * Must reject promptly when `signal` aborts.
   * @param request - beat id, pure spoken text, rate, and optional voice.
   * @param signal - cancellation signal for prefetch/jump/stop aborts.
   * @returns prepared playable audio artifact.
   */
  synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio>
}

/** Configuration stub for the planned Edge-TTS backend (no external network in Phase 3 Step 1). */
export interface EdgeTtsConfig {
  /** Edge neural voice name (e.g. `'zh-CN-XiaoxiaoNeural'`). */
  readonly voice: string
  /** Relative speech rate string (e.g. `'+0%'`, `'+10%'`). */
  readonly rate: string
  /** Relative pitch shift string (e.g. `'+0Hz'`). */
  readonly pitch: string
  /** Target wire output format. */
  readonly outputFormat: 'pcm-24khz-16bit-mono' | 'audio-24khz-48kbitrate-mono-mp3'
  /** Synthesis request timeout in milliseconds. */
  readonly timeoutMs: number
  /** Whether Edge-TTS transport is enabled (always offline stub in Phase 3 Step 1). */
  readonly enabled: boolean
}

/** Default Edge-TTS configuration stub values. */
export const DEFAULT_EDGE_TTS_CONFIG: EdgeTtsConfig = {
  voice: 'zh-CN-XiaoxiaoNeural',
  rate: '+0%',
  pitch: '+0Hz',
  outputFormat: 'pcm-24khz-16bit-mono',
  timeoutMs: 10_000,
  enabled: false,
}

/** Result of checking whether a script satisfies the pure spoken-language invariant. */
export type SpokenScriptCheckResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string }

const DEFAULT_MAX_SPOKEN_CHARS = 600

const LATEX_COMMAND_NAMES = [
  'frac', 'sum', 'int', 'sqrt', 'alpha', 'beta', 'gamma', 'delta', 'theta', 'omega', 'pi', 'lambda', 'sigma',
  'ddot', 'dot', 'sin', 'cos', 'tan', 'log', 'ln', 'lim', 'text', 'left', 'right', 'quad', 'qquad', 'cdot',
  'times', 'pm', 'neq', 'leq', 'geq', 'infty', 'partial', 'nabla', 'vec', 'hat', 'bar', 'mathbf', 'mathrm',
  'begin', 'end',
].join('|')

const FORBIDDEN_SPOKEN_PATTERNS: readonly { readonly pattern: RegExp; readonly label: string }[] = [
  { pattern: /\$/, label: 'LaTeX dollar delimiter ($)' },
  {
    pattern: new RegExp(`\\\\(?:${LATEX_COMMAND_NAMES})\\b`),
    label: 'LaTeX command sequence',
  },
  { pattern: /```/, label: 'Markdown code fence (```)' },
  { pattern: /`[^`]+`/, label: 'inline code backticks' },
  { pattern: /\*\*[^*]+\*\*/, label: 'Markdown bold syntax (**)' },
  { pattern: /^\s*#{1,6}\s/m, label: 'Markdown heading syntax (#)' },
  { pattern: /<\/?[a-zA-Z][^>]*>/, label: 'HTML tag markup' },
]

/**
 * Validate that a `speak_beat` script is pure natural-language narration free of
 * LaTeX commands, Markdown code fences/formatting, and HTML tags.
 * @param raw - candidate spoken script.
 * @param maxChars - maximum allowed character length (default 600).
 * @returns validated trimmed text or a concrete rejection reason.
 */
export function checkPureSpokenScript(
  raw: string,
  maxChars = DEFAULT_MAX_SPOKEN_CHARS,
): SpokenScriptCheckResult {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return { ok: false, reason: 'spoken_script must not be empty' }
  }
  if (trimmed.length > maxChars) {
    return {
      ok: false,
      reason: `spoken_script exceeds ${maxChars} characters (got ${trimmed.length})`,
    }
  }
  for (const { pattern, label } of FORBIDDEN_SPOKEN_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { ok: false, reason: `spoken_script contains forbidden ${label}` }
    }
  }
  return { ok: true, text: trimmed }
}

/**
 * Clamp a relative speech rate multiplier into the valid `[0.7, 1.5]` range.
 * @param rate - requested relative speech rate, or `undefined`.
 * @returns bounded finite rate defaulting to `1`.
 */
export function clampSpeechRate(rate: number | undefined): number {
  if (rate === undefined || !Number.isFinite(rate)) return 1
  return Math.max(0.7, Math.min(1.5, rate))
}

/**
 * Estimate spoken duration in milliseconds from character composition and speech rate
 * (used by the silent timer fallback when browser audio is muted or unavailable).
 * @param text - pure spoken narration text.
 * @param speechRate - relative speed multiplier (`[0.7, 1.5]`).
 * @returns estimated playback duration in milliseconds, clamped to `[800, 18000]`.
 */
export function estimateSpokenDurationMs(text: string, speechRate = 1): number {
  const rate = clampSpeechRate(speechRate)
  const trimmed = text.trim()
  if (trimmed.length === 0) return 800

  let cjkCount = 0
  let otherCount = 0
  for (const ch of trimmed) {
    const code = ch.codePointAt(0) ?? 0
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) {
      cjkCount += 1
    } else if (ch.trim().length > 0) {
      otherCount += 1
    }
  }

  // ~4.2 CJK chars/sec, ~13 Latin chars/sec, plus a brief cadence buffer
  const rawSeconds = cjkCount / 4.2 + otherCount / 13 + 0.45
  const adjustedMs = Math.round((rawSeconds * 1000) / rate)
  return Math.max(800, Math.min(18_000, adjustedMs))
}

/**
 * Create the offline Edge-TTS backend stub (interface + validated config only;
 * performs zero network requests in Phase 3 Step 1).
 * @param config - optional partial Edge-TTS configuration overrides.
 * @returns pluggable {@link TtsBackend} stub together with its resolved config.
 */
export function createEdgeTtsStubBackend(
  config: Partial<EdgeTtsConfig> = {},
): TtsBackend & { readonly config: EdgeTtsConfig } {
  const resolved: EdgeTtsConfig = {
    voice: config.voice ?? DEFAULT_EDGE_TTS_CONFIG.voice,
    rate: config.rate ?? DEFAULT_EDGE_TTS_CONFIG.rate,
    pitch: config.pitch ?? DEFAULT_EDGE_TTS_CONFIG.pitch,
    outputFormat: config.outputFormat ?? DEFAULT_EDGE_TTS_CONFIG.outputFormat,
    timeoutMs: config.timeoutMs ?? DEFAULT_EDGE_TTS_CONFIG.timeoutMs,
    enabled: config.enabled ?? DEFAULT_EDGE_TTS_CONFIG.enabled,
  }

  return {
    kind: 'edge-tts-stub',
    config: resolved,
    isAvailable(): boolean {
      // Offline stub: never claims live network availability in Phase 3 Step 1
      return false
    },
    synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
      try {
        signal.throwIfAborted()
        const check = checkPureSpokenScript(request.text)
        if (!check.ok) {
          return Promise.reject(new Error(`Edge-TTS stub rejected input: ${check.reason}`))
        }
        return Promise.reject(new Error(
          `Edge-TTS backend is an offline stub (voice=${resolved.voice}, format=${resolved.outputFormat}); external network synthesis is not enabled`,
        ))
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
    },
  }
}
