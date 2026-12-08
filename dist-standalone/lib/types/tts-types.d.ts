/**
 * Shared pluggable TTS backend contracts, pure spoken-script validation,
 * duration estimation, and Edge-TTS configuration stub (zero Node/DOM deps).
 * @module @deepseek-ai/dsh-course/tts-types
 */
/** Discriminator identifying which TTS backend produced a speech artifact. */
export type TtsBackendKind = 'host-text-to-speech' | 'browser-speech-synthesis' | 'edge-tts-stub' | 'silent-timer';
/** Request passed into a pluggable {@link TtsBackend.synthesize} call. */
export interface TtsSynthesizeRequest {
    readonly beatId: string;
    /** Pure natural-language spoken script (must contain no LaTeX/Markdown/code tokens). */
    readonly text: string;
    /** Relative speech rate multiplier in `[0.7, 1.5]`; defaults to `1.0`. */
    readonly speechRate?: number | undefined;
    /** Optional provider voice identifier. */
    readonly voice?: string | undefined;
    /** BCP-47 language tag (defaults to `'zh-CN'`). */
    readonly lang?: string | undefined;
}
/** One decoded chunk emitted by a streaming 16-bit mono PCM backend. */
export interface PcmAudioChunk {
    readonly pcmBytes: Uint8Array;
    readonly sampleRate: number;
}
/** Playable speech artifact returned by {@link TtsBackend.synthesize}. */
export type TtsPreparedAudio = {
    readonly kind: 'pcm-s16le';
    readonly sampleRate: number;
    readonly pcmBytes: Uint8Array;
    readonly durationMs: number;
    readonly backend: TtsBackendKind;
} | {
    readonly kind: 'pcm-stream';
    readonly sampleRate: number;
    /** Ordered stream of decoded 16-bit signed little-endian mono PCM chunks. */
    readonly chunks: AsyncIterable<PcmAudioChunk>;
    readonly estimatedDurationMs: number;
    readonly backend: TtsBackendKind;
} | {
    readonly kind: 'browser-utterance';
    readonly text: string;
    readonly speechRate: number;
    readonly lang: string;
    readonly voice?: string | undefined;
    readonly estimatedDurationMs: number;
    readonly backend: TtsBackendKind;
} | {
    readonly kind: 'silent';
    readonly durationMs: number;
    readonly backend: TtsBackendKind;
};
/** Pluggable speech synthesis backend contract shared by Host, Browser, and Edge-TTS stubs. */
export interface TtsBackend {
    readonly kind: TtsBackendKind;
    /** Whether this backend is ready to accept synthesis calls in the current runtime. */
    isAvailable(): boolean;
    /**
     * Synthesize or prepare one pure spoken beat script into a playable artifact.
     * Must reject promptly when `signal` aborts.
     * @param request - beat id, pure spoken text, rate, and optional voice.
     * @param signal - cancellation signal for prefetch/jump/stop aborts.
     * @returns prepared playable audio artifact.
     */
    synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio>;
}
/** Configuration stub for the planned Edge-TTS backend (no external network in Phase 3 Step 1). */
export interface EdgeTtsConfig {
    /** Edge neural voice name (e.g. `'zh-CN-XiaoxiaoNeural'`). */
    readonly voice: string;
    /** Relative speech rate string (e.g. `'+0%'`, `'+10%'`). */
    readonly rate: string;
    /** Relative pitch shift string (e.g. `'+0Hz'`). */
    readonly pitch: string;
    /** Target wire output format. */
    readonly outputFormat: 'pcm-24khz-16bit-mono' | 'audio-24khz-48kbitrate-mono-mp3';
    /** Synthesis request timeout in milliseconds. */
    readonly timeoutMs: number;
    /** Whether Edge-TTS transport is enabled (always offline stub in Phase 3 Step 1). */
    readonly enabled: boolean;
}
/** Default Edge-TTS configuration stub values. */
export declare const DEFAULT_EDGE_TTS_CONFIG: EdgeTtsConfig;
/** Result of checking whether a script satisfies the pure spoken-language invariant. */
export type SpokenScriptCheckResult = {
    readonly ok: true;
    readonly text: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
/**
 * Validate that a `speak_beat` script is pure natural-language narration free of
 * LaTeX commands, Markdown code fences/formatting, and HTML tags.
 * @param raw - candidate spoken script.
 * @param maxChars - maximum allowed character length (default 600).
 * @returns validated trimmed text or a concrete rejection reason.
 */
export declare function checkPureSpokenScript(raw: string, maxChars?: number): SpokenScriptCheckResult;
/**
 * Clamp a relative speech rate multiplier into the valid `[0.7, 1.5]` range.
 * @param rate - requested relative speech rate, or `undefined`.
 * @returns bounded finite rate defaulting to `1`.
 */
export declare function clampSpeechRate(rate: number | undefined): number;
/**
 * Estimate spoken duration in milliseconds from character composition and speech rate
 * (used by the silent timer fallback when browser audio is muted or unavailable).
 * @param text - pure spoken narration text.
 * @param speechRate - relative speed multiplier (`[0.7, 1.5]`).
 * @returns estimated playback duration in milliseconds, clamped to `[800, 18000]`.
 */
export declare function estimateSpokenDurationMs(text: string, speechRate?: number): number;
/**
 * Create the offline Edge-TTS backend stub (interface + validated config only;
 * performs zero network requests in Phase 3 Step 1).
 * @param config - optional partial Edge-TTS configuration overrides.
 * @returns pluggable {@link TtsBackend} stub together with its resolved config.
 */
export declare function createEdgeTtsStubBackend(config?: Partial<EdgeTtsConfig>): TtsBackend & {
    readonly config: EdgeTtsConfig;
};
