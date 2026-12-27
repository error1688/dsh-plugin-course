/**
 * Pure ordered per-beat visual buffering queue:
 * when a single model turn emits multiple beats rapidly into `projection.beatFrames`,
 * this module buffers them in commit order and slices Math Board, Code Stage,
 * Interactive Sim, narration captions, and Checkpoint visibility to the currently
 * playing beat, advancing beat-by-beat as `TtsQueue` completes each beat (or by
 * estimated duration when voice is disabled). Supports raise-hand pause / back-to-class
 * resume, explicit jump-to-latest catch-up, and full backward compatibility with
 * legacy projections that carry no `beatFrames`.
 * @module @deepseek-ai/dsh-course/client/live-beat-buffer
 */
import type { CodeFileState, CourseBeatFrame, CourseState, MathStep, SimStageState, StageModule } from '../types.ts';
import type { TtsQueue, TtsQueueBeat } from './audio/tts-queue.ts';
/**
 * Default maximum duration (ms) to keep holding the previous beat's stage frame at tail-idle
 * while an unspoken visual update (`unspokenVisualCount > 0`) awaits its matching `speak_beat`.
 */
export declare const DEFAULT_UNSPOKEN_VISUAL_HOLD_TIMEOUT_MS = 1500;
/**
 * Default maximum duration (ms) to remain in `'qa-pending'` waiting for Host `PAUSED_QA`
 * before automatically resuming live playback so a slow/failed raise-hand RPC never freezes the stage.
 */
export declare const DEFAULT_QA_PENDING_TIMEOUT_MS = 15000;
/**
 * Why automatic live beat advancement is currently paused:
 * - `'qa-pending'`: learner clicked raise-hand locally; waiting for Host projection to enter `PAUSED_QA`.
 * - `'qa'`: Host projection is in `PAUSED_QA`; leaving `PAUSED_QA` automatically resumes.
 * - `'manual'`: learner clicked Pause in the Live toolbar.
 */
export type LiveBeatPauseReason = 'qa-pending' | 'qa' | 'manual' | null;
/** Active pause reason discriminant (non-null). */
export type ActiveLiveBeatPauseReason = Exclude<LiveBeatPauseReason, null>;
/** Discriminated pause state enforcing that `paused` and `pauseReason` never disagree. */
export type LiveBeatPauseState = {
    readonly paused: false;
    readonly pauseReason: null;
} | {
    readonly paused: true;
    readonly pauseReason: ActiveLiveBeatPauseReason;
};
/** Pure immutable state of the ordered per-beat visual buffer. */
export type LiveBeatBufferState = {
    /** Course identity key used to reset the cursor when a brand-new course begins. */
    readonly courseKey: string | null;
    /** Whether an initial projection baseline has been observed (distinguishes refresh/attach from live arrival). */
    readonly attached: boolean;
    /**
     * Highest `beatSeq` already considered historical or admitted for playback.
     * On first attach to a populated Session (refresh/re-entry), initialized to the
     * latest existing `beatSeq` so historical beats are skipped; only newly pushed
     * beats with `beatSeq > committedBeatSeq` auto-play.
     */
    readonly committedBeatSeq: number;
    /** Ordered beat frames observed from the Host `'course'` projection. */
    readonly frames: readonly CourseBeatFrame[];
    /** Index of the beat frame currently presented on screen (`-1` when none / legacy). */
    readonly displayIndex: number;
    /** True once playback finished the final known beat and is idle waiting for new beats. */
    readonly atTailIdle: boolean;
} & LiveBeatPauseState;
/** Configuration options for {@link reconcileLiveBeatBuffer} and {@link LiveBeatBufferController}. */
export interface LiveBeatBufferOptions {
    /**
     * Skip auto-playing historical beats already committed before the stage attached
     * (e.g. browser refresh or switching back to an in-progress session). Defaults to `true`.
     */
    readonly skipHistoricalOnAttach?: boolean | undefined;
    /**
     * Maximum hold duration (ms) at tail-idle when `unspokenVisualCount > 0` before releasing
     * pure-visual stage updates. Defaults to {@link DEFAULT_UNSPOKEN_VISUAL_HOLD_TIMEOUT_MS} (`1500` ms).
     * Set to `0` to release immediately at tail-idle.
     */
    readonly unspokenVisualHoldTimeoutMs?: number | undefined;
    /**
     * Maximum duration (ms) to stay in `'qa-pending'` waiting for Host `PAUSED_QA` before
     * recovering via `resumeFromQa()`. Defaults to {@link DEFAULT_QA_PENDING_TIMEOUT_MS} (`15_000` ms).
     * Set to `0` to disable automatic timeout fallback.
     */
    readonly qaPendingTimeoutMs?: number | undefined;
}
/**
 * Derive whether the live beat buffer is paused from its authoritative `pauseReason` field.
 * @param state - immutable buffer state.
 * @returns `true` when `state.pauseReason !== null`.
 */
export declare function isLiveBeatBufferPaused(state: LiveBeatBufferState): boolean;
/** Snapshot cache of historical math steps, code-file revisions, sim mounts, and stage modules observed on the client. */
export interface LiveVisualSnapshotCache {
    readonly mathSteps?: ReadonlyMap<string, MathStep> | undefined;
    readonly codeFiles: ReadonlyMap<string, CodeFileState>;
    readonly sims: ReadonlyMap<string, SimStageState>;
    readonly stageModules?: ReadonlyMap<string, StageModule> | undefined;
}
/** Result of reconciling a new Host `CourseState` against {@link LiveBeatBufferState}. */
export interface ReconcileLiveBeatBufferResult {
    readonly state: LiveBeatBufferState;
    /** Playback intent the controller should execute on `TtsQueue`. */
    readonly action: {
        readonly kind: 'none';
    } | {
        readonly kind: 'stop';
    } | {
        readonly kind: 'playFrom';
        readonly index: number;
    } | {
        readonly kind: 'pauseForQa';
    } | {
        readonly kind: 'resumeFromQa';
        readonly index: number;
    };
}
/** Immutable observable snapshot exposed by {@link LiveBeatBufferController}. */
export interface LiveBeatBufferSnapshot {
    readonly state: LiveBeatBufferState;
    readonly activeFrame: CourseBeatFrame | null;
    readonly committedBeatSeq: number;
    readonly totalFrames: number;
    readonly displayIndex: number;
    readonly bufferedBehindCount: number;
    readonly isBehindLatest: boolean;
    readonly paused: boolean;
    readonly pauseReason: LiveBeatPauseReason;
    /** Projection sliced to `activeFrame` (or original `projection` when at tail or legacy). */
    readonly effectiveProjection: CourseState | null;
}
/**
 * Create the initial idle state of {@link LiveBeatBufferState}.
 * @returns initial empty live beat buffer state.
 */
export declare function createLiveBeatBufferState(): LiveBeatBufferState;
/**
 * Build a stable cache key for a code file at a specific revision.
 * @param filePath - workspace-relative code file path.
 * @param revision - monotonic code snapshot revision.
 * @returns composite cache key string.
 */
export declare function codeSnapshotKey(filePath: string, revision: number): string;
/**
 * Build a stable cache key for a mounted simulation revision.
 * @param simId - simulation identifier.
 * @param mountRevision - monotonic simulation mount revision.
 * @returns composite cache key string.
 */
export declare function simSnapshotKey(simId: string, mountRevision: number): string;
/**
 * Build a stable cache key for a dynamic stage module revision.
 * @param moduleId - stage module identifier.
 * @param revision - monotonic module snapshot revision.
 * @returns composite cache key string.
 */
export declare function stageModuleSnapshotKey(moduleId: string, revision: number): string;
/**
 * Convert ordered {@link CourseBeatFrame} records into {@link TtsQueueBeat} entries.
 * @param frames - ordered committed beat frames.
 * @returns queue beat descriptors matching `frames`.
 */
export declare function beatFramesToTtsBeats(frames: readonly CourseBeatFrame[]): readonly TtsQueueBeat[];
/**
 * Pure reducer reconciling an incoming Host `CourseState` projection into the
 * ordered visual buffer state and returning the corresponding `TtsQueue` action.
 * - Legacy projections (`beatFrames.length === 0`) keep `displayIndex = -1` and stop playback.
 * - Multiple beats arriving together start at the first newly arrived beat (never skipping).
 * - Entering `PAUSED_QA` pauses in place; leaving `PAUSED_QA` resumes from `displayIndex`.
 * @param prev - previous buffer state.
 * @param projection - latest Host `'course'` projection (or null/undefined).
 * @param options - optional attachment behavior configuration.
 * @returns next immutable buffer state and queue action.
 */
export declare function reconcileLiveBeatBuffer(prev: LiveBeatBufferState, projection: CourseState | null | undefined, options?: LiveBeatBufferOptions): ReconcileLiveBeatBufferResult;
/**
 * Pure transition when `TtsQueue` begins playing beat `index`.
 * @param state - current live beat buffer state.
 * @param index - zero-based beat index now playing.
 * @returns updated live beat buffer state.
 */
export declare function advanceLiveBeatBufferTo(state: LiveBeatBufferState, index: number): LiveBeatBufferState;
/**
 * Pure transition when `TtsQueue` completes the last buffered beat.
 * @param state - current live beat buffer state.
 * @returns updated live beat buffer state marked tail-idle.
 */
export declare function markLiveBeatBufferTailIdle(state: LiveBeatBufferState): LiveBeatBufferState;
/**
 * Pure transition pausing the buffer (for Q&A raise-hand or manual pause).
 * @param state - current live beat buffer state.
 * @param reason - active pause reason to record.
 * @returns updated paused live beat buffer state.
 */
export declare function pauseLiveBeatBuffer(state: LiveBeatBufferState, reason: ActiveLiveBeatPauseReason): LiveBeatBufferState;
/**
 * Pure transition resuming the buffer from pause.
 * @param state - current live beat buffer state.
 * @returns updated resumed live beat buffer state.
 */
export declare function resumeLiveBeatBuffer(state: LiveBeatBufferState): LiveBeatBufferState;
/**
 * Pure transition jumping immediately to the latest committed beat frame.
 * @param state - current live beat buffer state.
 * @returns updated live beat buffer state positioned at the latest frame.
 */
export declare function jumpLiveBeatBufferToLatest(state: LiveBeatBufferState): LiveBeatBufferState;
/**
 * Pure transition scrubbing the Live beat buffer to an explicit committed frame index.
 * When playback is active (or `options.play` is `true`), resumes playback from that beat;
 * when paused or already settled at tail idle, keeps the stage paused in review mode at
 * `index` so learners can inspect earlier boards without unexpected audio or auto-snap.
 * @param state - current immutable buffer state.
 * @param index - zero-based target frame index (clamped to `[0, frames.length - 1]`).
 * @param options - optional playback override (`play: true` starts speaking immediately).
 * @returns updated immutable buffer state.
 */
export declare function seekLiveBeatBufferTo(state: LiveBeatBufferState, index: number, options?: {
    readonly play?: boolean | undefined;
}): LiveBeatBufferState;
/**
 * Slice a Host `CourseState` projection back to a buffered {@link CourseBeatFrame}
 * when visual playback is still behind the latest beat (`displayIndex < frames.length - 1`).
 * - When `frame === null` (legacy projection without `beatFrames`) or `isLatest === true`,
 *   returns `projection` untouched so latest live state and checkpoints are fully visible.
 * - When strictly behind latest, slices Math steps, Code files/highlights, Sim mount/params,
 *   active pane, beat captions, and holds back future checkpoints until their beat arrives.
 * @param projection - latest Host `CourseState`.
 * @param frame - buffered beat frame currently being presented, or `null`.
 * @param isLatest - whether `frame` is the final frame in `projection.beatFrames`.
 * @param cache - optional historical revision cache collected while projections streamed in.
 * @returns sliced `CourseState` representing the exact stage at `frame`.
 */
export declare function sliceProjectionToBeatFrame(projection: CourseState, frame: CourseBeatFrame | null, isLatest: boolean, cache?: LiveVisualSnapshotCache): CourseState;
/**
 * Stateful, framework-agnostic coordinator coupling {@link reconcileLiveBeatBuffer}
 * and {@link sliceProjectionToBeatFrame} with a {@link TtsQueue}.
 */
export declare class LiveBeatBufferController {
    private readonly ttsQueue;
    private readonly options;
    private readonly unspokenHoldTimeoutMs;
    private readonly qaPendingTimeoutMs;
    private readonly mathCache;
    private readonly codeCache;
    private readonly simCache;
    private readonly stageModuleCache;
    private readonly listeners;
    private state;
    private rawProjection;
    private snapshotCache;
    private unspokenHoldKey;
    private unspokenHoldReleasedKey;
    private unspokenHoldTimer;
    private qaPendingTimer;
    private disposed;
    /**
     * @param ttsQueue - beat audio/timer queue whose `onBeatStart`/`onQueueComplete` drive advancement.
     * @param options - optional historical-skip and hold/recovery timeout configuration.
     */
    constructor(ttsQueue: TtsQueue, options?: LiveBeatBufferOptions);
    /**
     * Subscribe to snapshot updates.
     * @param listener - callback invoked when the buffer snapshot changes.
     * @returns unsubscribe disposer.
     */
    subscribe(listener: () => void): () => void;
    private resolvePrimaryModuleAhead;
    private resolveTailUnspokenHoldKey;
    private clearUnspokenHoldTimer;
    private syncUnspokenVisualHoldTimer;
    private clearQaPendingTimer;
    private syncQaPendingTimer;
    private pruneStageModuleCache;
    private resumeQueueAt;
    /**
     * Read the current immutable buffer snapshot (cached for React `useSyncExternalStore`).
     * @returns current live beat buffer snapshot.
     */
    getSnapshot(): LiveBeatBufferSnapshot;
    /**
     * Feed the latest Host `'course'` projection into the buffer, caching intermediate
     * code/sim revisions and synchronizing `TtsQueue` without disrupting active playback.
     * @param projection - latest Host projection or null/undefined.
     */
    ingestProjection(projection: CourseState | null | undefined): void;
    /**
     * Called from `TtsQueue` `onBeatStart(index)` to advance displayed visuals in lockstep with audio.
     * @param index - zero-based beat index whose playback started.
     */
    handleQueueBeatStart(index: number): void;
    /** Called from `TtsQueue` `onQueueComplete()` when the final buffered beat finishes playing. */
    handleQueueComplete(): void;
    /** Immediately pause live playback and abort `N+1` prefetch when the learner raises a hand. */
    pauseForQa(): void;
    /** Resume live playback from the current beat after leaving raised-hand Q&A (or when raise-hand RPC fails). */
    resumeFromQa(): void;
    /** Toggle manual pause/resume in the Live stage toolbar. */
    toggleManualPause(): void;
    /** Jump immediately to the latest committed beat frame, skipping intermediate buffered beats. */
    jumpToLatest(): void;
    /**
     * Scrub directly to any delivered beat frame (`0 .. frames.length - 1`) for live review.
     * Ignored while paused for Q&A so the active Q&A anchor stays stable.
     * @param index - zero-based beat frame index.
     * @param options - optional `{ play: true }` to start audio from the target beat immediately.
     */
    seekToBeat(index: number, options?: {
        readonly play?: boolean | undefined;
    }): void;
    /** Step one beat backward in the delivered live beat history. */
    stepPrevious(): void;
    /** Step one beat forward in the delivered live beat history. */
    stepNext(): void;
    /**
     * Replay the currently displayed beat on explicit user request ("Replay beat"),
     * even when that beat was skipped as historical on attach or already completed.
     */
    replayCurrentBeat(): void;
    /** Stop active playback when leaving live mode (e.g. switching to Mock demo). */
    suspend(): void;
    /** Permanently dispose listeners, timers, and all cached snapshots. */
    dispose(): void;
    private emit;
}
