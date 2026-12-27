/**
 * Deterministic Mock Course Beat Player driving the three-in-one stage
 * (Math Board, Code Stage, Interactive Sim) without requiring a backend stream.
 * @module @deepseek-ai/dsh-course/client/beat-player
 */
import type { BeatSyncTarget, CodeApplyPatchPayload, CodeFileState, CoursePane, MathAppendStepPayload, MathStep, QaAnchor, QaAnswerStatus, SimParamValue, SimStageState, StageMountSimPayload } from '../types.ts';
import type { SerializedQaContext } from '../qa-context.ts';
import type { CodeMirrorChangeSpec } from './code-patch.ts';
/** One visual stage mutation executed within a mock teaching beat. */
export type MockCourseStageAction = {
    readonly tool: 'math_append_step';
    readonly payload: MathAppendStepPayload;
} | {
    readonly tool: 'code_apply_patch';
    readonly payload: CodeApplyPatchPayload;
} | {
    readonly tool: 'stage_mount_sim';
    readonly payload: StageMountSimPayload;
};
/** One beat in a mock course script: visual mutations paired with pure spoken narration. */
export interface MockCourseBeat {
    readonly beatId: string;
    readonly title: string;
    readonly spokenScript: string;
    /** Auto-advance dwell duration in milliseconds while playing. */
    readonly durationMs: number;
    readonly syncTarget?: BeatSyncTarget | undefined;
    readonly actions: readonly MockCourseStageAction[];
}
/** Complete self-contained mock course script played in Phase 2 Step 1. */
export interface MockCourseScript {
    readonly courseId: string;
    readonly title: string;
    readonly subtitle: string;
    readonly beats: readonly MockCourseBeat[];
}
/** Incremental CodeMirror change bundle produced by the most recent code patch. */
export interface LatestCodePatchEffect {
    readonly filePath: string;
    readonly revision: number;
    readonly changes: readonly CodeMirrorChangeSpec[];
}
/** Stage layout density mode: all three panes together or one focused pane at a time. */
export type StageLayoutMode = 'split' | 'tabs';
/** Mock raised-hand question payload produced when clicking a math step, code line, or sim control. */
export interface RaisedStageQuestion {
    readonly anchor: QaAnchor;
    readonly beatId: string | null;
    readonly label: string;
}
/** Saved playback & stage cursor captured when raising a hand in Mock mode. */
export interface MockQaResumeCursor {
    readonly beatIndex: number;
    readonly beatId: string | null;
    readonly wasPlaying: boolean;
    readonly activePane: CoursePane;
    readonly mathStepId: string | null;
    readonly codeFilePath: string | null;
    readonly simParams: Readonly<Record<string, SimParamValue>>;
}
/** Active Mock Q&A side-session overlay state (kept outside the main beat timeline). */
export interface MockQaSessionState {
    readonly qaSessionId: string;
    readonly anchor: QaAnchor;
    readonly serialized: SerializedQaContext;
    readonly question: string;
    readonly answerStatus: QaAnswerStatus;
    readonly answerText: string;
    readonly resumeCursor: MockQaResumeCursor;
}
/** Shared three-pane stage snapshot fields common to mock playback and live projections. */
export interface StagePaneSnapshotFields {
    readonly activePane: CoursePane;
    readonly mathSteps: readonly MathStep[];
    readonly highlightedMathStepId: string | null;
    readonly codeFiles: Readonly<Record<string, CodeFileState>>;
    readonly activeCodeFile: string | null;
    readonly latestCodePatch: LatestCodePatchEffect | null;
    readonly sim: SimStageState | null;
    readonly simParams: Readonly<Record<string, SimParamValue>>;
}
/** Complete immutable state of the Mock Beat Player and three-in-one stage. */
export interface BeatPlayerState extends StagePaneSnapshotFields {
    readonly script: MockCourseScript;
    /** Current beat index (`-1` before beat 0 starts; `0..beats.length-1` during playback). */
    readonly currentBeatIndex: number;
    readonly isPlaying: boolean;
    readonly layoutMode: StageLayoutMode;
    readonly currentBeat: MockCourseBeat | null;
    readonly raisedQuestion: RaisedStageQuestion | null;
    readonly activeQa: MockQaSessionState | null;
    readonly qaSeq: number;
    readonly lastError: string | null;
}
/**
 * Create an initial Beat Player state positioned on beat 0 (ready to inspect)
 * or at `-1` (empty stage) when `startAtFirstBeat` is false.
 * @param script - mock course script to play.
 * @param startAtFirstBeat - whether to immediately apply beat 0 (default `true`).
 * @returns initial immutable {@link BeatPlayerState}.
 */
export declare function createBeatPlayerState(script: MockCourseScript, startAtFirstBeat?: boolean): BeatPlayerState;
/**
 * Deterministically seek to any beat index (`-1` for empty stage, or `0..beats.length-1`).
 * Stepping forward by exactly 1 beat applies incrementally so CodeMirror 6 receives
 * minimal `ChangeSpec` deltas; seeking backward or jumping replays cleanly from `-1`.
 * @param state - current player state.
 * @param targetIndex - desired beat index (clamped to `[-1, beats.length - 1]`).
 * @returns updated immutable state.
 */
export declare function seekBeat(state: BeatPlayerState, targetIndex: number): BeatPlayerState;
/**
 * Advance by one beat; pauses playback automatically after reaching the final beat.
 * @param state - current player state.
 * @returns updated state.
 */
export declare function stepBeatForward(state: BeatPlayerState): BeatPlayerState;
/**
 * Step backward by one beat (stops auto-playback).
 * @param state - current player state.
 * @returns updated state.
 */
export declare function stepBeatBackward(state: BeatPlayerState): BeatPlayerState;
/**
 * Reset the player back to beat 0 and clear any raised-hand prompt.
 * @param state - current player state.
 * @returns reset state.
 */
export declare function resetBeatPlayer(state: BeatPlayerState): BeatPlayerState;
/**
 * Toggle auto-play. If already at the final beat, restarts from beat 0 while playing.
 * @param state - current player state.
 * @returns updated state.
 */
export declare function toggleBeatPlayback(state: BeatPlayerState): BeatPlayerState;
/**
 * Switch the focused pane in tab layout mode.
 * @param state - current beat player state.
 * @param pane - target course pane to focus.
 * @returns updated beat player state (unchanged when already focused).
 */
export declare function setStageActivePane(state: BeatPlayerState, pane: CoursePane): BeatPlayerState;
/**
 * Switch between tri-pane split view and single-pane focused tabs.
 * @param state - current beat player state.
 * @param layoutMode - target stage layout mode.
 * @returns updated beat player state (unchanged when already active).
 */
export declare function setStageLayoutMode(state: BeatPlayerState, layoutMode: StageLayoutMode): BeatPlayerState;
/**
 * Select a different open file tab on the Code Stage.
 * @param state - current beat player state.
 * @param filePath - path of the open file tab to activate.
 * @returns updated beat player state (unchanged if missing or already active).
 */
export declare function selectCodeFile(state: BeatPlayerState, filePath: string): BeatPlayerState;
/**
 * Highlight a specific step on the Math Board.
 * @param state - current beat player state.
 * @param stepId - math step identifier to highlight.
 * @returns updated beat player state (unchanged when `stepId` is absent).
 */
export declare function highlightMathStep(state: BeatPlayerState, stepId: string): BeatPlayerState;
/**
 * Merge updated simulation parameters (from host slider or iframe `PARAM_CHANGE`) without replacing `state.sim`.
 * @param state - current beat player state.
 * @param patch - simulation parameter updates to merge.
 * @returns updated beat player state (unchanged when no simulation is mounted).
 */
export declare function updateStageSimParams(state: BeatPlayerState, patch: Readonly<Record<string, SimParamValue>>): BeatPlayerState;
/**
 * Pause the Mock Beat Player, snapshot the immutable {@link MockQaResumeCursor},
 * serialize the circled anchor context, and open an isolated Mock Q&A side session.
 * @param state - current beat player state.
 * @param anchor - circled stage anchor (`math`, `code`, or `sim`).
 * @param label - concise display label (or explicit question override).
 * @param customQuestion - optional explicit initial question text.
 * @returns paused state with `activeQa` populated.
 */
export declare function raiseStageQuestion(state: BeatPlayerState, anchor: QaAnchor, label: string, customQuestion?: string): BeatPlayerState;
/**
 * Update the streaming answer text/status of the active Mock Q&A session without altering main-course beats.
 * @param state - current beat player state.
 * @param patch - updated Q&A status, text, and optional question.
 * @returns updated beat player state (unchanged when no Mock Q&A session is active).
 */
export declare function updateMockQaSession(state: BeatPlayerState, patch: {
    readonly question?: string | undefined;
    readonly answerStatus: QaAnswerStatus;
    readonly answerText: string;
}): BeatPlayerState;
/**
 * Exit the active Mock Q&A overlay and return to the exact captured beat cursor
 * (restoring `activePane`, `highlightedMathStepId`, `activeCodeFile`, `simParams`,
 * and prior `isPlaying` state) without appending Q&A dialogue to the main timeline.
 * @param state - paused state with `activeQa`.
 * @returns resumed main-course state.
 */
export declare function resumeFromMockQa(state: BeatPlayerState): BeatPlayerState;
/**
 * Dismiss the current mock raised-hand question banner and QA overlay without changing play state.
 * @param state - current beat player state.
 * @returns updated beat player state with question and Q&A overlay cleared.
 */
export declare function clearStageQuestion(state: BeatPlayerState): BeatPlayerState;
