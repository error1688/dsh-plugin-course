/**
 * Pitch-preserving WSOLA (Waveform Similarity Overlap-Add) time-scale modification
 * for mono `Float32Array` PCM audio streams (`0.75x`, `1.0x`, `1.25x`, `1.5x`, `1.75x`).
 * Keeps `AudioBufferSourceNode.playbackRate.value === 1` so voice pitch remains natural.
 * @module @deepseek-ai/dsh-course/client/audio/wsola
 */

/** Supported user playback speed presets for interactive course narration. */
export const COURSE_PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 1.75] as const

/** Discrete playback speed multiplier exposed in stage controls and plugin settings. */
export type CoursePlaybackRate = (typeof COURSE_PLAYBACK_RATES)[number]

/**
 * Check whether a numeric value is one of {@link COURSE_PLAYBACK_RATES}.
 * @param value - candidate value to check.
 * @returns true when `value` is a supported playback rate preset.
 */
export function isCoursePlaybackRate(value: unknown): value is CoursePlaybackRate {
  return typeof value === 'number'
    && (COURSE_PLAYBACK_RATES as readonly number[]).includes(value)
}

function buildHannWindow(length: number): Float32Array {
  const win = new Float32Array(length)
  const denom = length - 1
  for (let i = 0; i < length; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom))
  }
  return win
}

function findBestCorrelationOffset(
  input: Float32Array,
  nominalPos: number,
  referencePos: number,
  compareLen: number,
  searchRadius: number,
): number {
  const maxValidStart = input.length - compareLen
  const minDelta = Math.max(-searchRadius, -nominalPos)
  const maxDelta = Math.min(searchRadius, maxValidStart - nominalPos)

  let bestDelta = 0
  let bestScore = -Infinity

  // Downsample correlation inner loop by stride 2 for low CPU overhead on real-time 24kHz audio.
  for (let delta = minDelta; delta <= maxDelta; delta += 1) {
    const candStart = nominalPos + delta
    let dot = 0
    let energyCand = 0
    let energyRef = 0
    for (let i = 0; i < compareLen; i += 2) {
      /* v8 ignore next -- candStart + i is bounded by maxValidStart */
      const a = input[candStart + i] ?? 0
      /* v8 ignore next -- referencePos + i is bounded by maxValidStart */
      const b = input[referencePos + i] ?? 0
      dot += a * b
      energyCand += a * a
      energyRef += b * b
    }
    const denom = Math.sqrt(energyCand * energyRef) + 1e-8
    const score = dot / denom
    if (score > bestScore) {
      bestScore = score
      bestDelta = delta
    }
  }
  return bestDelta
}

/**
 * Time-scale a mono `Float32Array` PCM buffer by `rate` (`> 1` faster, `< 1` slower)
 * using Waveform Similarity Overlap-Add (WSOLA) while preserving fundamental pitch.
 * @param input - mono normalized PCM samples in `[-1, 1]`.
 * @param sampleRate - audio sample rate in Hz (e.g. 24000).
 * @param rate - speed multiplier clamped to `[0.7, 1.75]`.
 * @returns pitch-preserved time-scaled mono PCM samples.
 */
export function timeScalePcmWsola(
  input: Float32Array,
  sampleRate: number,
  rate: number,
): Float32Array {
  if (input.length === 0 || sampleRate <= 0) return new Float32Array(0)
  const clampedRate = Math.max(0.7, Math.min(1.75, Number.isFinite(rate) ? rate : 1))
  if (Math.abs(clampedRate - 1) < 1e-3) {
    return input.slice()
  }

  // 24ms Hann window with 50% synthesis overlap (COLA constant sum = 1.0)
  const rawWindow = Math.max(128, Math.round(sampleRate * 0.024))
  const windowSize = rawWindow % 2 === 0 ? rawWindow : rawWindow + 1
  const synthHop = windowSize >> 1
  const searchRadius = Math.max(16, Math.round(sampleRate * 0.008))

  if (input.length < windowSize + synthHop) {
    return input.slice()
  }

  const hann = buildHannWindow(windowSize)
  const estimatedOut = Math.max(windowSize, Math.ceil(input.length / clampedRate) + windowSize)
  const output = new Float32Array(estimatedOut)
  const norm = new Float32Array(estimatedOut)

  // Seed first frame directly at position 0.
  for (let i = 0; i < windowSize; i += 1) {
    /* v8 ignore next -- i < windowSize === hann.length */
    const w = hann[i] ?? 0
    /* v8 ignore next -- i < windowSize <= input.length, output.length */
    output[i] = (output[i] ?? 0) + (input[i] ?? 0) * w
    /* v8 ignore next -- i < windowSize <= norm.length */
    norm[i] = (norm[i] ?? 0) + w
  }

  let prevAnalysisPos = 0
  let synthPos = synthHop
  let analysisFloat = synthHop * clampedRate

  while (true) {
    const nominalPos = Math.round(analysisFloat)
    if (nominalPos + windowSize > input.length) {
      break
    }
    const naturalContinuation = prevAnalysisPos + synthHop
    const delta = findBestCorrelationOffset(
      input,
      nominalPos,
      naturalContinuation,
      synthHop,
      searchRadius,
    )
    const chosenPos = Math.max(0, Math.min(input.length - windowSize, nominalPos + delta))

    for (let i = 0; i < windowSize; i += 1) {
      /* v8 ignore next -- i < windowSize === hann.length */
      const w = hann[i] ?? 0
      /* v8 ignore next -- indices bounded by estimatedOut and input.length */
      output[synthPos + i] = (output[synthPos + i] ?? 0) + (input[chosenPos + i] ?? 0) * w
      /* v8 ignore next -- synthPos + i < estimatedOut === norm.length */
      norm[synthPos + i] = (norm[synthPos + i] ?? 0) + w
    }

    prevAnalysisPos = chosenPos
    synthPos += synthHop
    analysisFloat += synthHop * clampedRate
  }

  const finalLen = Math.min(output.length, synthPos + synthHop)
  const result = new Float32Array(finalLen)
  for (let i = 0; i < finalLen; i += 1) {
    /* v8 ignore next -- i < finalLen <= norm.length */
    const n = norm[i] ?? 0
    /* v8 ignore next -- i < finalLen <= output.length */
    result[i] = n > 1e-4 ? (output[i] ?? 0) / n : (output[i] ?? 0)
  }
  return result
}

/**
 * Stateful streaming WSOLA time-scaler operating over incoming PCM chunks so
 * streamed TTS frames can be time-scaled incrementally with low latency.
 */
export class StreamingWsolaTimeScaler {
  private readonly sampleRate: number
  private readonly rate: number
  private readonly chunkTargetSamples: number
  private readonly tailOverlapSamples: number
  private pending: Float32Array = new Float32Array(0)
  private crossfadeTail: Float32Array | null = null

  /**
   * @param sampleRate - audio sample rate in Hz.
   * @param rate - speed multiplier (`0.75` .. `1.75`).
   */
  constructor(sampleRate: number, rate: number) {
    this.sampleRate = sampleRate
    this.rate = Math.max(0.7, Math.min(1.75, Number.isFinite(rate) ? rate : 1))
    // Process in ~160ms streaming blocks with 12ms linear crossfade seam between blocks.
    this.chunkTargetSamples = Math.max(256, Math.round(sampleRate * 0.16))
    this.tailOverlapSamples = Math.max(32, Math.round(sampleRate * 0.012))
  }

  /**
   * Push one incoming mono PCM chunk and return any ready time-scaled samples.
   * @param samples - incoming mono PCM samples.
   * @returns time-scaled PCM samples ready for playback (empty while buffering).
   */
  push(samples: Float32Array): Float32Array {
    if (samples.length === 0) return new Float32Array(0)
    if (Math.abs(this.rate - 1) < 1e-3) {
      return samples
    }

    const merged = new Float32Array(this.pending.length + samples.length)
    merged.set(this.pending, 0)
    merged.set(samples, this.pending.length)
    this.pending = merged

    if (this.pending.length < this.chunkTargetSamples) {
      return new Float32Array(0)
    }

    // Keep small lookahead overlap in pending so block boundaries stay smooth.
    const keepOverlap = Math.min(this.tailOverlapSamples, this.pending.length >> 2)
    const toProcess = this.pending
    this.pending = this.pending.slice(this.pending.length - keepOverlap)

    const scaled = timeScalePcmWsola(toProcess, this.sampleRate, this.rate)
    return this.applyBlockCrossfade(scaled, true)
  }

  /**
   * Flush any buffered trailing samples at end of stream.
   * @returns remaining time-scaled PCM samples (empty if none buffered).
   */
  flush(): Float32Array {
    if (Math.abs(this.rate - 1) < 1e-3) {
      const out = this.pending
      this.pending = new Float32Array(0)
      return out
    }
    if (this.pending.length > 0) {
      const scaled = timeScalePcmWsola(this.pending, this.sampleRate, this.rate)
      this.pending = new Float32Array(0)
      return this.applyBlockCrossfade(scaled, false)
    }
    return new Float32Array(0)
  }

  /** Drop buffered audio immediately (on pause/seek/stop). */
  reset(): void {
    this.pending = new Float32Array(0)
    this.crossfadeTail = null
  }

  private applyBlockCrossfade(block: Float32Array, retainTail: boolean): Float32Array {
    const fadeLen = Math.min(this.tailOverlapSamples, block.length >> 2)
    let working = block

    if (this.crossfadeTail !== null && fadeLen > 0) {
      const actualFade = Math.min(this.crossfadeTail.length, working.length)
      const blended = working.slice()
      for (let i = 0; i < actualFade; i += 1) {
        const alpha = i / (actualFade - 1)
        /* v8 ignore next -- i < actualFade <= crossfadeTail.length, blended.length */
        blended[i] = (this.crossfadeTail[i] ?? 0) * (1 - alpha) + (blended[i] ?? 0) * alpha
      }
      working = blended
      this.crossfadeTail = null
    }

    if (retainTail && fadeLen > 0 && working.length > fadeLen * 2) {
      this.crossfadeTail = working.slice(working.length - fadeLen)
      return working.slice(0, working.length - fadeLen)
    }
    this.crossfadeTail = null
    return working
  }
}
