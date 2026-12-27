/**
 * Pitch-preserving WSOLA (Waveform Similarity Overlap-Add) time-scale modification
 * for mono `Float32Array` PCM audio streams (`0.75x`, `1.0x`, `1.25x`, `1.5x`, `1.75x`).
 * Keeps `AudioBufferSourceNode.playbackRate.value === 1` so voice pitch remains natural.
 * @module @deepseek-ai/dsh-course/client/audio/wsola
 */
/** Supported user playback speed presets for interactive course narration. */
export declare const COURSE_PLAYBACK_RATES: readonly [0.75, 1, 1.25, 1.5, 1.75];
/** Discrete playback speed multiplier exposed in stage controls and plugin settings. */
export type CoursePlaybackRate = (typeof COURSE_PLAYBACK_RATES)[number];
/**
 * Check whether a numeric value is one of {@link COURSE_PLAYBACK_RATES}.
 * @param value - candidate value to check.
 * @returns true when `value` is a supported playback rate preset.
 */
export declare function isCoursePlaybackRate(value: unknown): value is CoursePlaybackRate;
/**
 * Time-scale a mono `Float32Array` PCM buffer by `rate` (`> 1` faster, `< 1` slower)
 * using Waveform Similarity Overlap-Add (WSOLA) while preserving fundamental pitch.
 * @param input - mono normalized PCM samples in `[-1, 1]`.
 * @param sampleRate - audio sample rate in Hz (e.g. 24000).
 * @param rate - speed multiplier clamped to `[0.7, 1.75]`.
 * @returns pitch-preserved time-scaled mono PCM samples.
 */
export declare function timeScalePcmWsola(input: Float32Array, sampleRate: number, rate: number): Float32Array;
/**
 * Stateful streaming WSOLA time-scaler operating over incoming PCM chunks so
 * streamed TTS frames can be time-scaled incrementally with low latency.
 */
export declare class StreamingWsolaTimeScaler {
    private readonly sampleRate;
    private readonly rate;
    private readonly chunkTargetSamples;
    private readonly tailOverlapSamples;
    private pending;
    private crossfadeTail;
    /**
     * @param sampleRate - audio sample rate in Hz.
     * @param rate - speed multiplier (`0.75` .. `1.75`).
     */
    constructor(sampleRate: number, rate: number);
    /**
     * Push one incoming mono PCM chunk and return any ready time-scaled samples.
     * @param samples - incoming mono PCM samples.
     * @returns time-scaled PCM samples ready for playback (empty while buffering).
     */
    push(samples: Float32Array): Float32Array;
    /**
     * Flush any buffered trailing samples at end of stream.
     * @returns remaining time-scaled PCM samples (empty if none buffered).
     */
    flush(): Float32Array;
    /** Drop buffered audio immediately (on pause/seek/stop). */
    reset(): void;
    private applyBlockCrossfade;
}
