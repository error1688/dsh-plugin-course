/**
 * Browser microphone WAV recorder (16 kHz 16-bit mono PCM WAV) for Host `ctx.speechToText`
 * plus Web Speech API (`SpeechRecognition`) fallback when Host STT is unavailable.
 * Zero Node-only imports so `lib/client.js` stays browser-pure.
 * @module @deepseek-ai/dsh-course/client/audio/voice-recorder
 */
/** Target sample rate (16 kHz mono) expected by standard speech-to-text providers. */
export declare const VOICE_RECORDING_SAMPLE_RATE = 16000;
/** Captured WAV audio clip ready for base64 upload to `course.transcribeVoice`. */
export interface RecordedWavAudio {
    readonly wavBytes: Uint8Array;
    readonly audioBase64: string;
    readonly durationSeconds: number;
    readonly sampleRate: number;
}
/** Handle for an active microphone WAV recording session. */
export interface VoiceRecordingHandle {
    stop(): Promise<RecordedWavAudio>;
    cancel(): void;
}
/** Minimal browser `SpeechRecognition` surface for type-safe fallback without lib.dom gaps. */
export interface BrowserSpeechRecognitionLike {
    lang: string;
    interimResults: boolean;
    continuous: boolean;
    onresult: ((event: {
        readonly results: ArrayLike<ArrayLike<{
            readonly transcript: string;
        }>>;
    }) => void) | null;
    onerror: ((event: {
        readonly error?: string;
    }) => void) | null;
    onend: (() => void) | null;
    start(): void;
    stop(): void;
    abort(): void;
}
/**
 * Downsample mono `Float32Array` audio via box-averaging from `fromRate` to `toRate`.
 * @param input - input mono PCM samples in `[-1, 1]`.
 * @param fromRate - source sample rate in Hz.
 * @param toRate - destination sample rate in Hz.
 * @returns resampled mono PCM samples.
 */
export declare function downsampleFloat32(input: Float32Array, fromRate: number, toRate: number): Float32Array;
/**
 * Encode mono `Float32Array` samples (`[-1, 1]`) as a RIFF/WAVE 16-bit PCM file.
 * @param samples - mono normalized PCM samples.
 * @param sampleRate - sample rate in Hz (default 16000).
 * @returns complete RIFF WAV byte buffer.
 */
export declare function encodeWavPcm16(samples: Float32Array, sampleRate?: number): Uint8Array;
/**
 * Browser-safe base64 encoder for binary audio buffers (zero Node `Buffer` dependency).
 * @param bytes - raw binary payload.
 * @returns base64-encoded string.
 */
export declare function bytesToBase64(bytes: Uint8Array): string;
/**
 * Whether the browser exposes `navigator.mediaDevices.getUserMedia`, `MediaRecorder`, and `AudioContext`.
 * @returns true when microphone WAV recording is supported.
 */
export declare function isMicRecordingSupported(): boolean;
/**
 * Whether the browser exposes the Web Speech API `SpeechRecognition` fallback.
 * @returns true when browser speech recognition is available.
 */
export declare function isBrowserSpeechRecognitionSupported(): boolean;
/**
 * Start capturing mono microphone audio via `MediaRecorder` and decode on `stop()`
 * into a 16 kHz 16-bit mono WAV clip suitable for `course.transcribeVoice`.
 * @returns active {@link VoiceRecordingHandle}.
 */
export declare function startMicWavRecording(): Promise<VoiceRecordingHandle>;
/**
 * Run one browser Web Speech API recognition utterance when Host `ctx.speechToText` is unavailable.
 * @param options - optional BCP-47 language hint and abort signal.
 * @returns control handle with `finished` transcript promise and `stop()`/`cancel()`.
 */
export declare function startBrowserSpeechRecognition(options?: {
    readonly lang?: string | undefined;
    readonly signal?: AbortSignal | undefined;
}): {
    readonly finished: Promise<string>;
    stop(): void;
    cancel(): void;
};
