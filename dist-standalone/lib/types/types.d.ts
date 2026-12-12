/**
 * Pure type contracts for `@deepseek-ai/dsh-course` (no runtime code).
 * @module @deepseek-ai/dsh-course/types
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { SynthesisFailureCode } from '@deepseek-ai/dsh-text-to-speech/types';
/** Explicit lifecycle phases of a course session. */
export type CoursePhase = 'IDLE' | 'PLANNING' | 'TEACHING' | 'PAUSED_QA' | 'CHECKPOINT';
/** Sub-panes of the three-in-one course blackboard stage. */
export type CoursePane = 'math' | 'code' | 'sim';
/** Configurable runtime bounds for course tools and state payloads. */
export interface CourseConfig {
    /** Maximum UTF-8 byte size for one LaTeX step. */
    readonly maxLatexBytes: number;
    /** Maximum UTF-8 byte size for one code buffer. */
    readonly maxCodeBytes: number;
    /** Maximum UTF-8 byte size for one interactive simulation HTML bundle. */
    readonly maxSimBundleBytes: number;
    /** Maximum character count for one spoken script beat. */
    readonly maxSpokenScriptChars: number;
}
/** One verified artifact produced during the PLANNING phase. */
export interface VerifiedArtifact {
    readonly kind: 'math' | 'code' | 'sim';
    readonly label: string;
    readonly summary?: string | undefined;
}
/** Committed outline that transitions a course from PLANNING to TEACHING. */
export interface CourseOutline {
    readonly courseId: string;
    readonly title: string;
    readonly topic: string;
    readonly targetLevel?: string | undefined;
    readonly beatsCount: number;
    readonly verifiedArtifacts: readonly VerifiedArtifact[];
}
/** One KaTeX derivation step on the Math Board. */
export interface MathStep {
    readonly stepId: string;
    readonly beatId: string;
    readonly latex: string;
    readonly label?: string | undefined;
    readonly displayMode: boolean;
    readonly derivedFrom: readonly string[];
}
/** Complete state of the Math Board pane. */
export interface MathBoardState {
    readonly steps: readonly MathStep[];
    readonly highlightedStepId: string | null;
}
/** One 1-based line-range hunk applied by `code_apply_patch`. */
export interface CodeHunk {
    readonly start_line: number;
    readonly delete_count: number;
    readonly insert_lines: readonly string[];
    readonly annotation?: string | undefined;
}
/** Optional sandbox execution output displayed alongside code. */
export interface CodeRunOutput {
    readonly command?: string | undefined;
    readonly stdout: string;
    readonly stderr: string;
    readonly exit_code: number;
}
/** State of one logical file buffer on the Code Stage. */
export interface CodeFileState {
    readonly filePath: string;
    readonly language: string;
    readonly content: string;
    readonly revision: number;
    readonly highlightLines: readonly number[];
    readonly lastAnnotations: readonly {
        readonly line: number;
        readonly text: string;
    }[];
    readonly runOutput: CodeRunOutput | null;
}
/** Complete state of the Code Stage pane. */
export interface CodeStageState {
    readonly activeFilePath: string | null;
    readonly files: Readonly<Record<string, CodeFileState>>;
}
/** Slider control specification for an interactive simulation. */
export interface SimControlSlider {
    readonly kind: 'slider';
    readonly name: string;
    readonly label: string;
    readonly unit?: string | undefined;
    readonly min: number;
    readonly max: number;
    readonly step: number;
    readonly default_value: number;
}
/** Boolean toggle control specification for an interactive simulation. */
export interface SimControlToggle {
    readonly kind: 'toggle';
    readonly name: string;
    readonly label: string;
    readonly default_value: boolean;
}
/** Enumerated select control specification for an interactive simulation. */
export interface SimControlSelect {
    readonly kind: 'select';
    readonly name: string;
    readonly label: string;
    readonly options: readonly string[];
    readonly default_value: string;
}
/** One bidirectional parameter control declared by `stage_mount_sim`. */
export type SimControl = SimControlSlider | SimControlToggle | SimControlSelect;
/** Primitive value accepted for a simulation parameter. */
export type SimParamValue = number | boolean | string;
/** Drawing surface kind of an interactive simulation. */
export type SimRenderer = 'canvas' | 'svg';
/** Aspect ratio hint of an interactive simulation canvas. */
export type SimAspectRatio = '16:9' | '4:3' | '1:1';
/** Complete state of the Interactive Sim pane. */
export interface SimStageState {
    readonly simId: string;
    readonly beatId: string;
    readonly title: string;
    readonly renderer: SimRenderer;
    readonly htmlBundle: string;
    readonly controls: readonly SimControl[];
    readonly params: Readonly<Record<string, SimParamValue>>;
    readonly autoPlay: boolean;
    readonly aspectRatio: SimAspectRatio;
    readonly mountRevision: number;
}
/** Visual focus target synchronized with a spoken beat. */
export interface BeatSyncTarget {
    readonly pane: CoursePane;
    readonly mathStepId?: string | undefined;
    readonly codeLines?: readonly number[] | undefined;
    readonly simId?: string | undefined;
}
/** One spoken beat appended to the audio track queue. */
export interface BeatEntry {
    readonly beatId: string;
    readonly beatSeq: number;
    readonly spokenScript: string;
    readonly syncTarget?: BeatSyncTarget | undefined;
    readonly speechRate: number;
    readonly pauseAfterMs: number;
    readonly prefetchHint?: string | undefined;
}
/**
 * Ordered visual + audio frame recorded when a `SPEAK_BEAT` commits so the Client
 * can buffer and advance visual stage state in lockstep with `TtsQueue` when one
 * model turn emits multiple beats.
 */
export interface CourseBeatFrame {
    readonly beatSeq: number;
    readonly beatId: string;
    readonly spokenScript: string;
    readonly speechRate: number;
    readonly pauseAfterMs: number;
    readonly activePane: CoursePane;
    readonly mathStepIds: readonly string[];
    readonly highlightedMathStepId: string | null;
    readonly codeActiveFilePath: string | null;
    readonly codeFileRevisions: Readonly<Record<string, number>>;
    readonly codeHighlightLines: readonly number[];
    readonly simId: string | null;
    readonly simMountRevision: number | null;
    readonly simParams: Readonly<Record<string, SimParamValue>>;
    readonly syncTarget?: BeatSyncTarget | undefined;
}
/** Checkpoint question kinds supported by `checkpoint_prompt`. */
export type CheckpointKind = 'single_choice' | 'short_answer' | 'predict_sim';
/** One selectable option in a `single_choice` checkpoint. */
export interface CheckpointOption {
    readonly id: string;
    readonly label: string;
}
/** Stage reference associated with a checkpoint question. */
export interface CheckpointAnchor {
    readonly pane: CoursePane;
    readonly refId?: string | undefined;
}
/** Currently open checkpoint awaiting a student submission or skip. */
export interface ActiveCheckpoint {
    readonly checkpointId: string;
    readonly beatId: string;
    readonly kind: CheckpointKind;
    readonly question: string;
    readonly spokenPrompt?: string | undefined;
    readonly options?: readonly CheckpointOption[] | undefined;
    readonly anchor?: CheckpointAnchor | undefined;
    readonly allowSkip: boolean;
}
/** Settled checkpoint record retained in session state. */
export interface SettledCheckpoint {
    readonly checkpointId: string;
    readonly beatId: string;
    readonly status: 'submitted' | 'skipped';
    readonly answer?: string | undefined;
    readonly elapsedMs?: number | undefined;
    readonly skipReason?: string | undefined;
}
/** Anchor identifying what the student circled or clicked when raising a hand. */
export interface QaAnchor {
    readonly pane: CoursePane;
    readonly refId?: string | undefined;
    readonly excerpt?: string | undefined;
    readonly lines?: readonly number[] | undefined;
}
/** Immutable snapshot captured upon entering PAUSED_QA so teaching resumes seamlessly. */
export interface ResumeCursor {
    readonly returnState: 'TEACHING' | 'CHECKPOINT';
    readonly beatId: string | null;
    readonly activePane: CoursePane;
    readonly mathStepId: string | null;
    readonly codeFilePath: string | null;
    readonly codeRevision: number | null;
    readonly simParams: Readonly<Record<string, SimParamValue>>;
    readonly audioOffsetMs: number;
}
/** Stream lifecycle status of an active Q&A side-session answer. */
export type QaAnswerStatus = 'idle' | 'streaming' | 'completed' | 'error';
/** Live metadata while the main course is paused for a forked Q&A side conversation. */
export interface ActiveQaState {
    readonly qaSessionId: SessionId;
    readonly anchor: QaAnchor;
    readonly question?: string | undefined;
    readonly serializedContext?: string | undefined;
    readonly answerStatus: QaAnswerStatus;
    readonly answerText?: string | undefined;
    readonly resumeCursor: ResumeCursor;
}
/** Complete JSON-serializable state of one course Session. */
export interface CourseState {
    readonly phase: CoursePhase;
    readonly planningTopic: string | null;
    readonly planningGoal: string | null;
    readonly planningTargetLevel: string | null;
    readonly planningBeatsCount?: number | null | undefined;
    readonly outline: CourseOutline | null;
    readonly activePane: CoursePane;
    readonly math: MathBoardState;
    readonly code: CodeStageState;
    readonly sim: SimStageState | null;
    readonly beats: readonly BeatEntry[];
    readonly beatFrames: readonly CourseBeatFrame[];
    readonly activeCheckpoint: ActiveCheckpoint | null;
    readonly settledCheckpoints: readonly SettledCheckpoint[];
    readonly activeQa: ActiveQaState | null;
    readonly lastSummary: string | null;
    /** Count of consecutive visual stage mutations since the last `SPEAK_BEAT` (durable across reload). */
    readonly unspokenVisualCount?: number | undefined;
}
/** Payload for `math_append_step` stage mutation. */
export interface MathAppendStepPayload {
    readonly beatId: string;
    readonly stepId: string;
    readonly latex: string;
    readonly label?: string;
    readonly displayMode?: boolean;
    readonly highlight?: boolean;
    readonly derivedFrom?: readonly string[];
    readonly clearBoard?: boolean;
}
/** Payload for `code_apply_patch` stage mutation. */
export interface CodeApplyPatchPayload {
    readonly beatId: string;
    readonly filePath: string;
    readonly language: string;
    readonly mode: 'replace' | 'hunks';
    readonly baseRevision?: number;
    readonly fullContent?: string;
    readonly hunks?: readonly CodeHunk[];
    readonly highlightLines?: readonly number[];
    readonly runOutput?: CodeRunOutput;
}
/** Payload for `stage_mount_sim` stage mutation. */
export interface StageMountSimPayload {
    readonly beatId: string;
    readonly simId: string;
    readonly title: string;
    readonly renderer: SimRenderer;
    readonly htmlBundle: string;
    readonly controls: readonly SimControl[];
    readonly autoPlay?: boolean;
    readonly aspectRatio?: SimAspectRatio;
}
/** Discriminated union of visual stage mutations inside TEACHING. */
export type StageMutationEvent = {
    readonly type: 'STAGE_MUTATION';
    readonly tool: 'math_append_step';
    readonly payload: MathAppendStepPayload;
} | {
    readonly type: 'STAGE_MUTATION';
    readonly tool: 'code_apply_patch';
    readonly payload: CodeApplyPatchPayload;
} | {
    readonly type: 'STAGE_MUTATION';
    readonly tool: 'stage_mount_sim';
    readonly payload: StageMountSimPayload;
};
/** All explicit events accepted by the CourseService state machine. */
export type CourseEvent = {
    readonly type: 'START_PLANNING';
    readonly topic: string;
    readonly outlineGoal?: string;
    readonly targetLevel?: string;
    readonly plannedBeatsCount?: number;
} | {
    readonly type: 'COMMIT_OUTLINE';
    readonly courseId: string;
    readonly title: string;
    readonly beatsCount: number;
    readonly verifiedArtifacts?: readonly VerifiedArtifact[];
} | StageMutationEvent | {
    readonly type: 'SPEAK_BEAT';
    readonly beatId: string;
    readonly spokenScript: string;
    readonly syncTarget?: BeatSyncTarget;
    readonly speechRate?: number;
    readonly pauseAfterMs?: number;
    readonly prefetchHint?: string;
} | {
    readonly type: 'ENTER_CHECKPOINT';
    readonly checkpointId: string;
    readonly beatId: string;
    readonly kind: CheckpointKind;
    readonly question: string;
    readonly spokenPrompt?: string;
    readonly options?: readonly CheckpointOption[];
    readonly anchor?: CheckpointAnchor;
    readonly allowSkip?: boolean;
} | {
    readonly type: 'SUBMIT_CHECKPOINT';
    readonly checkpointId: string;
    readonly answer: string;
    readonly elapsedMs: number;
} | {
    readonly type: 'SKIP_CHECKPOINT';
    readonly checkpointId: string;
    readonly reason?: string;
} | {
    readonly type: 'RAISE_HAND';
    readonly qaSessionId: SessionId;
    readonly anchor: QaAnchor;
    readonly question?: string;
    readonly serializedContext?: string;
    readonly answerStatus?: QaAnswerStatus;
    readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>;
    readonly audioOffsetMs: number;
} | {
    readonly type: 'UPDATE_QA_STATUS';
    readonly qaSessionId: SessionId;
    readonly answerStatus: QaAnswerStatus;
    readonly answerText?: string;
} | {
    readonly type: 'RESUME_FROM_QA';
    readonly qaSessionId: SessionId;
    readonly summaryNote?: string;
} | {
    readonly type: 'COMPLETE_COURSE';
    readonly summary?: string;
} | {
    readonly type: 'ABORT_COURSE';
    readonly reason: string;
};
/** Result of one pure course state-machine transition. */
export interface CourseTransitionResult {
    readonly state: CourseState;
    readonly previousPhase: CoursePhase;
    readonly nextPhase: CoursePhase;
    readonly eventType: CourseEvent['type'];
    readonly changedLines?: readonly number[];
    readonly bundleBytes?: number;
}
/** Compact persisted code-file state where `content: null` inherits the previous state's unchanged revision content. */
export type CompactCodeFileState = Omit<CodeFileState, 'content'> & {
    readonly content: string | null;
};
/** Compact persisted simulation state where `htmlBundle: null` inherits the previous state's unchanged mount bundle. */
export type CompactSimStageState = Omit<SimStageState, 'htmlBundle'> & {
    readonly htmlBundle: string | null;
};
/** Compact persisted course state snapshot deduplicating unchanged heavy payloads across transitions. */
export type CompactCourseState = Omit<CourseState, 'code' | 'sim'> & {
    readonly code: {
        readonly activeFilePath: string | null;
        readonly files: Readonly<Record<string, CompactCodeFileState>>;
    };
    readonly sim: CompactSimStageState | null;
};
/** Durable experimental plugin record committed to the Session log (v1 full snapshot or v2 payload-deduplicated). */
export type CourseRecordPayload = {
    readonly version: 1;
    readonly eventType: CourseEvent['type'];
    readonly state: CourseState;
} | {
    readonly version: 2;
    readonly eventType: CourseEvent['type'];
    readonly state: CompactCourseState;
};
declare module '@deepseek-ai/dsh-session/types' {
    interface PluginRecordMap {
        /** Complete post-transition state snapshot of the course state machine. */
        'plugin:course/state': CourseRecordPayload;
    }
}
declare module '@deepseek-ai/dsh-session-projection/types' {
    interface SessionProjectionMap {
        /** Projected course stage and state machine view for the active Session. */
        course: SessionProjectionSummaryExcluded<CourseState> | null;
    }
}
/** Pure JSON-safe stage anchor sent over `course.raiseHand`. */
export interface CourseRemoteQaAnchor {
    readonly pane: CoursePane;
    readonly refId?: string;
    readonly excerpt?: string;
    readonly lines?: readonly number[];
}
/** Wire request for `course.startCourse`. */
export interface CourseStartRequest {
    readonly sessionId: SessionId;
    readonly topic: string;
    readonly outlineGoal?: string;
    readonly targetLevel?: string;
}
/** Wire request for `course.abortCourse`. */
export interface CourseAbortRequest {
    readonly sessionId: SessionId;
    readonly reason: string;
}
/** Wire request for `course.submitCheckpoint`. */
export interface CourseSubmitCheckpointRequest {
    readonly sessionId: SessionId;
    readonly checkpointId: string;
    readonly answer: string;
    readonly elapsedMs: number;
}
/** Wire request for `course.skipCheckpoint`. */
export interface CourseSkipCheckpointRequest {
    readonly sessionId: SessionId;
    readonly checkpointId: string;
    readonly reason?: string;
}
/** Wire request for `course.raiseHand`. */
export interface CourseRaiseHandRequest {
    readonly sessionId: SessionId;
    readonly anchor: CourseRemoteQaAnchor;
    readonly question?: string;
    readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>;
    readonly audioOffsetMs: number;
}
/** Wire response for `course.raiseHand`. */
export interface CourseRaiseHandValue {
    readonly qaSessionId: SessionId;
    readonly phase: CoursePhase;
    readonly serializedContext: string;
}
/** Wire request for `course.resumeFromQa`. */
export interface CourseResumeFromQaRequest {
    readonly sessionId: SessionId;
    readonly qaSessionId: SessionId;
    readonly summaryNote?: string;
}
/** Compact JSON-safe summary returned by course Remote transition methods. */
export interface CourseRemoteTransitionValue {
    readonly previousPhase: CoursePhase;
    readonly nextPhase: CoursePhase;
    readonly eventType: CourseEvent['type'];
}
/** Voices and audio facts reported by Host `ctx.textToSpeech` to the Course Client. */
export interface CourseTtsSynthesisFacts {
    readonly voices: readonly string[];
    readonly voice: string;
    readonly sampleRate: number;
}
/**
 * Host speech synthesis availability for interactive courses.
 * `sign-in-required` indicates neither a DeepSeek account sign-in nor API key is ready;
 * `unavailable` indicates no speech synthesis service or configured provider is mounted.
 */
export interface CourseTtsStatus {
    readonly state: 'ready' | 'sign-in-required' | 'unavailable';
    readonly synthesis?: CourseTtsSynthesisFacts;
}
/** Wire request for `course.synthesizeBeat` (streamed 16-bit mono PCM). */
export interface CourseSynthesizeBeatRequest {
    readonly sessionId: SessionId;
    readonly beatId: string;
    readonly voice?: string;
    readonly speechRate?: number;
}
/** One whole-sample 16-bit little-endian mono PCM frame streamed by `course.synthesizeBeat`. */
export interface CourseBeatAudioFrame {
    /** Base64-encoded 16-bit signed little-endian mono PCM samples. */
    readonly pcm: string;
    /** Samples per second of the encoded PCM frame. */
    readonly sampleRate: number;
}
declare module '@deepseek-ai/dsh-typert-protocol' {
    interface RemoteErrorDetailsMap {
        /** The requested course transition or action is not allowed in the Session's current course phase. */
        'course/invalid-transition': {
            readonly code: string;
            readonly reason: string;
        };
        /** The requested beat identity does not exist in the Session's committed course beats. */
        'course/beat-not-found': {
            readonly beatId: string;
            readonly reason: string;
        };
        /** A course Remote argument or spoken script failed domain validation. */
        'course/invalid-argument': {
            readonly code: string;
            readonly reason: string;
        };
        /** Forking or starting the isolated Q&A child Session failed. */
        'course/fork-failed': {
            readonly reason: string;
        };
        /** Speech synthesis failed or no synthesis provider is available on the Host. */
        'course/synthesis-failed': {
            readonly reason: string;
            readonly code?: SynthesisFailureCode;
        };
    }
}
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        /** Course lifecycle follow-up or injected context message. */
        course: {
            readonly kind: 'course';
            readonly reason: 'course-start' | 'checkpoint-answer' | 'checkpoint-skip' | 'qa-question' | 'qa-resume';
        };
    }
}
