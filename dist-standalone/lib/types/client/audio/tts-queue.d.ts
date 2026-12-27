/**
 * Frontend `TtsQueue` with N+1 beat audio prefetching, single-flight deduplication,
 * AbortController cancellation on jump/stop, pure spoken-script validation,
 * automatic degradation (`primary -> fallback -> silent-timer`) that never blocks
 * the visual track, and strict visual-audio beat alignment.
 * @module @deepseek-ai/dsh-course/client/audio/tts-queue
 */
import type { TtsBackend, TtsBackendKind } from '../../tts-types.ts';
import type { TtsPlaybackEngine } from './tts-backends.ts';
/** Default minimum recorded-to-estimated duration ratio required before caching a PCM stream. */
export declare const DEFAULT_MIN_CACHE_DURATION_RATIO = 0.5;
/** Default maximum duration (ms) for bounded background draining of an interrupted PCM stream. */
export declare const DEFAULT_BACKGROUND_DRAIN_TIMEOUT_MS = 15000;
/** Read-only observability snapshot of the byte-budgeted TTS replay cache. */
export interface TtsQueueCacheStats {
    readonly entries: number;
    readonly byteLength: number;
    readonly maxBytes: number;
}
/** One beat scheduled through {@link TtsQueue}. */
export interface TtsQueueBeat {
    readonly beatId: string;
    readonly spokenScript: string;
    readonly speechRate?: number | undefined;
    readonly pauseAfterMs?: number | undefined;
    readonly voice?: string | undefined;
}
/** Lifecycle status of {@link TtsQueue}. */
export type TtsQueueStatus = 'idle' | 'playing' | 'paused' | 'stopped';
/** Prefetch state of the `N+1` lookahead beat. */
export type TtsPrefetchStatus = 'idle' | 'fetching' | 'ready' | 'fallback';
/** Immutable observable snapshot exposed by {@link TtsQueue.getSnapshot}. */
export interface TtsQueueSnapshot {
    readonly status: TtsQueueStatus;
    readonly voiceEnabled: boolean;
    readonly currentIndex: number;
    readonly prefetchedIndex: number | null;
    readonly prefetchStatus: TtsPrefetchStatus;
    readonly activeBackend: TtsBackendKind | null;
    readonly degraded: boolean;
    readonly lastWarning: string | null;
}
/** Lifecycle callbacks for synchronizing visual beat progression with audio playback. */
export interface TtsQueueCallbacks {
    /** Invoked when beat `index` begins playback. */
    readonly onBeatStart?: ((index: number, beat: TtsQueueBeat) => void) | undefined;
    /** Invoked only after beat `index` finishes playback (plus optional `pauseAfterMs`). */
    readonly onBeatComplete?: ((index: number, beat: TtsQueueBeat) => void) | undefined;
    /** Invoked when the final beat finishes playing. */
    readonly onQueueComplete?: (() => void) | undefined;
}
/** Configuration options for {@link TtsQueue}. */
export interface TtsQueueOptions {
    /** Primary TTS backend (e.g. Host `ctx.textToSpeech` RPC or Edge-TTS); optional. */
    readonly primaryBackend?: TtsBackend | undefined;
    /** Fallback TTS backend (defaults to browser `speechSynthesis`). */
    readonly fallbackBackend?: TtsBackend | undefined;
    /** Always-available silent timer backend (defaults to word-count estimation). */
    readonly silentBackend?: TtsBackend | undefined;
    /** Audio playback engine (defaults to browser Web Audio + `speechSynthesis` + silent timer). */
    readonly player?: TtsPlaybackEngine | undefined;
    /** Whether audible voice playback is initially enabled (false uses silent timer). */
    readonly voiceEnabled?: boolean | undefined;
    /** Visual/audio synchronization callbacks. */
    readonly callbacks?: TtsQueueCallbacks | undefined;
    /** Maximum characters enforced by the spoken-script guard (default 600). */
    readonly maxSpokenChars?: number | undefined;
    /** User playback speed multiplier applied on top of per-beat speechRate (default 1). */
    readonly playbackRate?: number | undefined;
    /** Default voice preference passed to TTS backend when a beat does not specify one (e.g. `'dual' | 'stella' | 'tide'`). */
    readonly defaultVoice?: string | undefined;
    /**
     * Maximum byte budget for the in-memory LRU audio cache (defaults to
     * {@link DEFAULT_TTS_CACHE_MAX_BYTES}, 32 MiB). Set to `0` to disable caching.
     */
    readonly maxCacheBytes?: number | undefined;
    /**
     * Whether synthesized primary audio is cached for same-session replays (defaults to `true`).
     * Set to `false` for mock/demo queues so they never allocate cache memory.
     */
    readonly cacheEnabled?: boolean | undefined;
    /**
     * Minimum ratio of recorded PCM duration to `estimatedDurationMs` required to accept a
     * streamed beat into cache (clamped to `[0, 1]`, defaults to `0.5`).
     */
    readonly minCacheDurationRatio?: number | undefined;
    /**
     * Maximum time (ms) a detached consumer stream may drain in the background to populate
     * the replay cache (defaults to `15_000`; set to `0` to close immediately on early return).
     */
    readonly backgroundDrainTimeoutMs?: number | undefined;
}
/**
 * Sequential beat audio queue with `N+1` lookahead prefetching:
 * - While beat `N` plays, beat `N+1` is prefetched exactly once and reused when beat `N+1` starts.
 * - `jumpTo(target)` cancels active playback and aborts any stale in-flight prefetch.
 * - Primary backend failures degrade to `fallbackBackend` (`speechSynthesis`) and then
 *   to a silent word-count timer so the visual track is never blocked.
 * - Beat `N+1` starts only after beat `N` finishes playing (preserving visual-audio alignment).
 */
export declare class TtsQueue {
    private readonly primaryBackend;
    private readonly fallbackBackend;
    private readonly silentBackend;
    private readonly player;
    private readonly callbacks;
    private readonly maxSpokenChars;
    private readonly cacheEnabled;
    private readonly minCacheDurationRatio;
    private readonly backgroundDrainTimeoutMs;
    private beats;
    private readonly prefetches;
    private readonly audioCache;
    private readonly activeDrains;
    private readonly listeners;
    private status;
    private voiceEnabled;
    private playbackRate;
    private defaultVoice;
    private maxCacheBytes;
    private currentIndex;
    private prefetchedIndex;
    private prefetchStatus;
    private activeBackend;
    private degraded;
    private lastWarning;
    private generation;
    private activePlayback;
    private activePlayAbort;
    private activePreparedAudio;
    private activePreparedController;
    private activeDwell;
    private resumeWaiter;
    private disposed;
    private snapshotCache;
    constructor(options?: TtsQueueOptions);
    /**
     * Subscribe to snapshot changes.
     * @param listener - callback invoked when the queue snapshot changes.
     * @returns unsubscribe disposer.
     */
    subscribe(listener: () => void): () => void;
    /**
     * Read the current immutable queue snapshot.
     * @returns current TTS queue snapshot.
     */
    getSnapshot(): TtsQueueSnapshot;
    /**
     * Read current cache entry count, occupied byte size, and configured byte cap.
     * @returns read-only cache occupancy statistics.
     */
    getCacheStats(): TtsQueueCacheStats;
    /**
     * Update the byte budget for the in-memory replay cache and evict any excess entries.
     * @param bytes - new byte cap (`0` disables caching and clears stored audio).
     */
    setMaxCacheBytes(bytes: number): void;
    private isCacheActive;
    private totalCachedBytes;
    private evictCacheToBudget;
    private storeCachedAudio;
    private cancelAllBackgroundDrains;
    private emit;
    private isStale;
    private matchesBeatPrefix;
    /**
     * Replace the beat playlist; stops any running queue if the beat list changed.
     * @param beats - ordered beat playlist to load.
     */
    setBeats(beats: readonly TtsQueueBeat[]): void;
    /**
     * Synchronize a growing live beat list without interrupting active playback when
     * existing beats are an exact prefix of `beats`. Arms `N+1` prefetch immediately
     * if playback is active and a new successor beat just arrived. Falls back to
     * {@link setBeats} if the prefix diverged or shrank.
     * @param beats - latest ordered beat list from the live projection.
     */
    syncBeats(beats: readonly TtsQueueBeat[]): void;
    /**
     * Toggle audible voice vs silent word-count timer; drops stale prefetches and immediately mutes active audible playback.
     * @param enabled - true to enable audible narration, false for silent timing.
     */
    setVoiceEnabled(enabled: boolean): void;
    private armLookaheadIfPlaying;
    private invalidateLookaheadPrefetches;
    /**
     * Update user playback speed multiplier (WSOLA pitch-preserved); invalidates pending lookahead prefetches.
     * @param rate - requested playback speed multiplier.
     */
    setPlaybackRate(rate: number): void;
    /**
     * Update default voice preference (`dual` or any TTS voice id); invalidates pending lookahead prefetches.
     * @param voice - default voice identifier, or `undefined` to clear.
     */
    setDefaultVoice(voice: string | undefined): void;
    /**
     * Start sequential playback from beat `index` (prefetching `index + 1` immediately).
     * @param index - zero-based target beat index.
     */
    playFrom(index: number): void;
    /**
     * Jump immediately to beat `index`, cancelling active playback and aborting any
     * stale in-flight prefetches that do not match `index`.
     * @param index - zero-based target beat index.
     */
    jumpTo(index: number): void;
    /**
     * Pause active playback and suspend beat advancement until {@link resume} is called.
     * When `options.abortPrefetch` is true (e.g. learner raises a hand for Q&A), any
     * in-flight `N+1` lookahead prefetch is aborted immediately and re-prefetched on resume.
     * @param options - optional `{ abortPrefetch: true }` flag for raise-hand interruption.
     */
    pause(options?: {
        readonly abortPrefetch?: boolean;
    }): void;
    /** Resume paused playback, re-arm `N+1` lookahead prefetch if it was aborted, and unblock advancement. */
    resume(): void;
    /** Stop playback, abort all in-flight prefetches and drains, and clear queue state. */
    stop(): void;
    /** Permanently dispose the queue, aborting all network/playback work and clearing listeners. */
    dispose(): void;
    private disposeActivePrepared;
    private cancelActiveHandles;
    private abortPrefetchEntry;
    private abortAllPrefetches;
    private releaseResumeWaiter;
    private waitWhilePaused;
    /** Ensure beat `index` has a single-flight prefetch entry; never double-requests the same beat. */
    private ensurePrefetch;
    /** Synthesize one beat through spoken-script guard + `primary -> fallback -> silent` chain. */
    private synthesizeWithFallback;
    private runLoop;
}
