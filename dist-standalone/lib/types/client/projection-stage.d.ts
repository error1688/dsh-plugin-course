/**
 * Pure projection-to-stage reduction logic: converts Host-committed
 * `CourseState` Session Projections (`useProjection('course')`) into the
 * three-in-one stage view model (Math Board, Code Stage with minimal incremental
 * CodeMirror diffs, Interactive Sim with mount-scoped local slider overrides,
 * latest spoken beat caption, and active Checkpoint card), plus clean fallback
 * selection between live backend projection and Mock demo mode.
 * @module @deepseek-ai/dsh-course/client/projection-stage
 */
import type { ActiveCheckpoint, ActiveQaState, BeatEntry, CodeFileState, CoursePane, CoursePhase, CourseState, MathStep, QaAnchor, QaAnswerStatus, ResumeCursor, SimParamValue, SimStageState, StageSceneState } from '../types.ts';
import type { LatestCodePatchEffect, RaisedStageQuestion, StageLayoutMode } from './beat-player.ts';
import type { CodeMirrorChangeSpec } from './code-patch.ts';
/** User-selectable stage data source preference. */
export type StageSourcePreference = 'auto' | 'live' | 'mock';
/** Effective data source driving the stage. */
export type EffectiveStageSource = 'live' | 'mock';
/** Ephemeral client-local UI choices layered on top of a live backend projection. */
export interface LiveStageUiState {
    readonly sourcePreference: StageSourcePreference;
    readonly layoutMode: StageLayoutMode;
    readonly paneOverride: CoursePane | null;
    readonly selectedCodeFile: string | null;
    readonly selectedMathStepId: string | null;
    readonly simParamOverrides: {
        readonly simKey: string;
        readonly params: Readonly<Record<string, SimParamValue>>;
    } | null;
    readonly raisedQuestion: RaisedStageQuestion | null;
}
/** Projected Q&A side-session view exposed to the client overlay. */
export interface ProjectedQaView {
    readonly qaSessionId: string;
    readonly anchor: QaAnchor;
    readonly question: string;
    readonly serializedContext?: string | undefined;
    readonly answerStatus: QaAnswerStatus;
    readonly answerText: string;
    readonly resumeCursor: ResumeCursor;
}
/** Complete three-in-one stage view model derived purely from a Host `CourseState` projection. */
export interface ProjectedCourseStageView {
    readonly phase: CoursePhase;
    readonly title: string;
    readonly subtitle: string;
    readonly activePane: CoursePane;
    readonly mathSteps: readonly MathStep[];
    readonly highlightedMathStepId: string | null;
    readonly codeFiles: Readonly<Record<string, CodeFileState>>;
    readonly activeCodeFile: string | null;
    readonly latestCodePatch: LatestCodePatchEffect | null;
    readonly sim: SimStageState | null;
    readonly simParams: Readonly<Record<string, SimParamValue>>;
    readonly stage: StageSceneState | null;
    readonly beats: readonly BeatEntry[];
    readonly latestBeat: BeatEntry | null;
    readonly plannedBeatsCount: number | null;
    readonly activeCheckpoint: ActiveCheckpoint | null;
    readonly settledCheckpointsCount: number;
    readonly activeQa: ActiveQaState | null;
    /** Flattened Q&A view (child session id, question, answer stream status/text, cursor). */
    readonly qa: ProjectedQaView | null;
    readonly lastSummary: string | null;
}
/** Create default ephemeral client UI state for the live projection stage. */
export declare function createLiveStageUiState(sourcePreference?: StageSourcePreference): LiveStageUiState;
/**
 * Compute the mount identity key of a simulation state so local slider overrides
 * automatically reset whenever `stage_mount_sim` mounts a new `simId` or bumps `mountRevision`.
 * @param sim - current simulation state.
 * @returns stable mount key string.
 */
export declare function simMountKeyOf(sim: SimStageState): string;
/**
 * Determine whether a Session's `'course'` projection carries an active or
 * populated backend course (as opposed to absent / untouched `IDLE`).
 * @param projection - raw value returned by `useProjection('course')`.
 * @returns `true` when the stage should prefer live backend state in `'auto'` mode.
 */
export declare function hasActiveCourseProjection(projection: CourseState | null | undefined): projection is CourseState;
/**
 * Resolve whether the stage renders live backend projection data or falls back to Mock mode.
 * @param projection - latest value from `useProjection('course')`.
 * @param preference - user/default mode preference (`'auto' | 'live' | 'mock'`).
 * @returns `'live'` when a live projection is selected and available, otherwise `'mock'`.
 */
export declare function resolveEffectiveStageSource(projection: CourseState | null | undefined, preference: StageSourcePreference): EffectiveStageSource;
/**
 * Compute a single minimal UTF-16 `ChangeSpec` between `prevText` and `nextText`
 * by trimming matching prefix and suffix spans. Keeps CodeMirror 6 updates
 * incremental when Host `CourseState` projections deliver whole file snapshots.
 * @param prevText - document string at revision `r`.
 * @param nextText - document string at revision `r + 1`.
 * @returns one minimal `ChangeSpec`, or an empty list when strings are identical.
 */
export declare function computeMinimalTextChange(prevText: string, nextText: string): readonly CodeMirrorChangeSpec[];
/**
 * Derive a CodeMirror 6 incremental `LatestCodePatchEffect` when a new backend
 * projection advances the active code file's revision by `+1`.
 * @param prevProjection - previously observed backend projection, if any.
 * @param nextProjection - current backend projection.
 * @returns incremental patch bundle, or `null` when no `+1` revision step occurred.
 */
export declare function computeIncrementalCodePatchFromProjections(prevProjection: CourseState | null | undefined, nextProjection: CourseState): LatestCodePatchEffect | null;
/**
 * Pure reducer mapping a Host `CourseState` projection plus ephemeral client UI
 * choices into the complete three-in-one stage view model.
 * @param projection - latest `CourseState` from `useProjection('course')`.
 * @param ui - ephemeral client-local UI choices.
 * @param prevProjection - optional previous `CourseState` for incremental CodeMirror diffing.
 * @returns immutable stage view model driving Math Board, Code Stage, Sim Stage, captions, and checkpoint card.
 */
export declare function projectCourseStateToStage(projection: CourseState, ui: LiveStageUiState, prevProjection?: CourseState | null): ProjectedCourseStageView;
/**
 * Record local simulation parameter overrides (from user slider drags or iframe
 * `PARAM_CHANGE`) scoped to the active simulation mount key.
 * @param ui - current client UI state.
 * @param sim - currently mounted simulation, or `null`.
 * @param patch - partial parameter overrides.
 * @returns updated UI state.
 */
export declare function mergeLiveSimParamOverrides(ui: LiveStageUiState, sim: SimStageState | null, patch: Readonly<Record<string, SimParamValue>>): LiveStageUiState;
