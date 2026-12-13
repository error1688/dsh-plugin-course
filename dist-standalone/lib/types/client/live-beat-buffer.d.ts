/**
 * Pure ordered per-beat visual buffering queue (Decision 5-A):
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
 * Why automatic live beat advancement is currently paused:
 * - `'qa-pending'`: learner clicked raise-hand locally; waiting for Host projection to enter `PAUSED_QA`.
 * - `'qa'`: Host projection is in `PAUSED_QA`; leaving `PAUSED_QA` automatically resumes.
 * - `'manual'`: learner clicked Pause in the Live toolbar.
 */
export type LiveBeatPauseReason = 'qa-pending' | 'qa' | 'manual' | null;
/** Pure immutable state of the ordered per-beat visual buffer. */
export interface LiveBeatBufferState {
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
    /** Whether automatic beat advancement is paused. */
    readonly paused: boolean;
    /** Pause ownership so returning from Q&A resumes without clobbering manual pause. */
    readonly pauseReason: LiveBeatPauseReason;
    /** True once playback finished the final known beat and is idle waiting for new beats. */
    readonly atTailIdle: boolean;
}
/** Configuration options for {@link reconcileLiveBeatBuffer} and {@link LiveBeatBufferController}. */
export interface LiveBeatBufferOptions {
    /**
     * Skip auto-playing historical beats already committed before the stage attached
     * (e.g. browser refresh or switching back to an in-progress session). Defaults to `true`.
     */
    readonly skipHistoricalOnAttach?: boolean | undefined;
}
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
/** Create the initial idle state of {@link LiveBeatBufferState}. */
export declare function createLiveBeatBufferState(): LiveBeatBufferState;
/** Build a stable cache key for a code file at a specific revision. */
export declare function codeSnapshotKey(filePath: string, revision: number): string;
/** Build a stable cache key for a mounted simulation revision. */
export declare function simSnapshotKey(simId: string, mountRevision: number): string;
/** Build a stable cache key for a dynamic stage module revision. */
export declare function stageModuleSnapshotKey(moduleId: string, revision: number): string;
/** Convert ordered {@link CourseBeatFrame} records into {@link TtsQueueBeat} entries. */
export declare function beatFramesToTtsBeats(frames: readonly CourseBeatFrame[]): readonly TtsQueueBeat[];
/**
 * Pure reducer reconciling an incoming Host `CourseState` projection into the
 * ordered visual buffer state and returning the corresponding `TtsQueue` action.
 * - Legacy projections (`beatFrames.length === 0`) keep `displayIndex = -1` and stop playback.
 * - Multiple beats arriving together start at the first newly arrived beat (never skipping).
 * - Entering `PAUSED_QA` pauses in place; leaving `PAUSED_QA` resumes from `displayIndex`.
 * @param prev - previous buffer state.
 * @param projection - latest Host `'course'` projection (or null/undefined).
 * @returns next immutable buffer state and queue action.
 */
export declare function reconcileLiveBeatBuffer(prev: LiveBeatBufferState, projection: CourseState | null | undefined, options?: LiveBeatBufferOptions): ReconcileLiveBeatBufferResult;
/** Pure transition when `TtsQueue` begins playing beat `index`. */
export declare function advanceLiveBeatBufferTo(state: LiveBeatBufferState, index: number): LiveBeatBufferState;
/** Pure transition when `TtsQueue` completes the last buffered beat. */
export declare function markLiveBeatBufferTailIdle(state: LiveBeatBufferState): LiveBeatBufferState;
/** Pure transition pausing the buffer (for Q&A raise-hand or manual pause). */
export declare function pauseLiveBeatBuffer(state: LiveBeatBufferState, reason: 'qa-pending' | 'qa' | 'manual'): LiveBeatBufferState;
/** Pure transition resuming the buffer from pause. */
export declare function resumeLiveBeatBuffer(state: LiveBeatBufferState): LiveBeatBufferState;
/** Pure transition jumping immediately to the latest committed beat frame. */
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
    private readonly mathCache;
    private readonly codeCache;
    private readonly simCache;
    private readonly stageModuleCache;
    private readonly listeners;
    private state;
    private rawProjection;
    private snapshotCache;
    private disposed;
    /**
     * @param ttsQueue - beat audio/timer queue whose `onBeatStart`/`onQueueComplete` drive advancement.
     * @param options - optional historical-skip configuration (defaults to `{ skipHistoricalOnAttach: true }`).
     */
    constructor(ttsQueue: TtsQueue, options?: LiveBeatBufferOptions);
    /** Subscribe to snapshot updates. Returns an unsubscribe disposer. */
    subscribe(listener: () => void): () => void;
    /** Read the current immutable buffer snapshot (cached for React `useSyncExternalStore`). */
    getSnapshot(): LiveBeatBufferSnapshot;
    /**
     * Feed the latest Host `'course'` projection into the buffer, caching intermediate
     * code/sim revisions and synchronizing `TtsQueue` without disrupting active playback.
     * @param projection - latest Host projection or null/undefined.
     */
    ingestProjection(projection: CourseState | null | undefined): void;
    /** Called from `TtsQueue` `onBeatStart(index)` to advance displayed visuals in lockstep with audio. */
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
    /** Permanently dispose listeners and cached snapshots. */
    dispose(): void;
    private emit;
}
