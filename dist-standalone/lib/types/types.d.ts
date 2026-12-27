/**
 * Pure type contracts for `@deepseek-ai/dsh-course` (no runtime code).
 * @module @deepseek-ai/dsh-course/types
 */
import type { Branded } from '@deepseek-ai/dsh-brand';
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types';
import type { SynthesisFailureCode } from '@deepseek-ai/dsh-text-to-speech/types';
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
import type { FsrsCard, FsrsRating } from './fsrs.ts';
import type { WidgetActionType, WidgetSnapshotImage } from './widget-protocol.ts';
/** Explicit lifecycle phases of a course session. */
export type CoursePhase = 'IDLE' | 'PLANNING' | 'TEACHING' | 'PAUSED_QA' | 'CHECKPOINT' | 'COMPLETED';
/** Sub-panes of the three-in-one course blackboard stage. */
export type CoursePane = 'math' | 'code' | 'sim';
/** Branded identifier for a course instance. */
export type CourseId = Branded<'CourseId'>;
/** Branded identifier for a narrated course beat. */
export type BeatId = Branded<'BeatId'>;
/** Branded identifier for a course stage module. */
export type ModuleId = Branded<'ModuleId'>;
/** Branded identifier for a course comprehension checkpoint. */
export type CheckpointId = Branded<'CheckpointId'>;
/** Branded identifier for a Math Board derivation step. */
export type MathStepId = Branded<'MathStepId'>;
/** Branded identifier for an interactive simulation bundle. */
export type SimId = Branded<'SimId'>;
/** Branded identifier for an FSRS spaced-repetition flashcard. */
export type CardId = Branded<'CardId'>;
/** Branded identifier for a knowledge-graph mastery concept. */
export type ConceptId = Branded<'ConceptId'>;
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
    /** Maximum decoded WAV byte length accepted by `course.transcribeVoice`. */
    readonly sttMaxWavBytes: number;
    /** Maximum WAV recording duration in seconds accepted by `course.transcribeVoice`. */
    readonly sttMaxDurationSeconds: number;
    /** Maximum `course.transcribeVoice` requests permitted per sliding rate-limit window. */
    readonly sttRateLimitMaxRequests: number;
    /** Sliding rate-limit window duration in milliseconds for `course.transcribeVoice`. */
    readonly sttRateLimitWindowMs: number;
    /** Execution timeout in milliseconds for Host `ctx.shell` lab runs. */
    readonly labRunTimeoutMs: number;
    /** Maximum captured stdout/stderr bytes for Host `ctx.shell` lab runs. */
    readonly labRunMaxOutputBytes: number;
    /** Maximum decoded image bytes accepted for widget visual snapshots. */
    readonly widgetSnapshotMaxBytes: number;
    /** Default time-to-live in minutes for newly created LiveShare co-study links. */
    readonly coStudyDefaultTtlMinutes: number;
    /** Whether to disclose legacy STEM stage tools (`math_append_step`, `code_apply_patch`, `stage_mount_sim`) during teaching. */
    readonly enableLegacyStemTools: boolean;
    /** Optional filesystem directory containing user-authored Markdown pedagogy skills (empty string disables). */
    readonly customSkillsDir: string;
    /** Execution timeout in milliseconds for Host LuaLaTeX compilation. */
    readonly latexCompileTimeoutMs: number;
    /** Maximum UTF-8 byte size for one TikZ snippet. */
    readonly maxTikzBytes: number;
    /** Maximum byte size for compiled LuaLaTeX SVG or PDF output. */
    readonly maxLatexOutputBytes: number;
    /** Whether Host LuaLaTeX/TikZ compilation and PDF export are enabled. */
    readonly enableLatexCompiler: boolean;
}
/** Artifact category verified or prepared before teaching begins. */
export type VerifiedArtifactKind = 'math' | 'code' | 'sim' | 'canvas' | 'lab' | 'studio' | 'source' | 'widget' | 'general';
/** One verified artifact produced during the PLANNING phase. */
export interface VerifiedArtifact {
    readonly kind: VerifiedArtifactKind;
    readonly label: string;
    readonly summary?: string | undefined;
}
/** Launch mode for a course: full planning or instant beat-1 teaching. */
export type CourseStartMode = 'planned' | 'instant';
/** Supported interactive pedagogy modes switchable before or during a lesson. */
export type PedagogyMode = 'lecture' | 'socratic' | 'workshop' | 'feynman' | 'roleplay' | 'podcast' | 'deep_read' | 'drill';
/** Dual-voice speaker role routing spoken beats to primary (`stella`) or secondary (`tide`) TTS voices. */
export type BeatSpeaker = 'host' | 'cohost' | 'character_a' | 'character_b';
/** Lightweight ambient learner steering cues adjusting pacing or teaching style mid-lesson. */
export type CourseSteeringSignal = 'slower' | 'faster' | 'analogy' | 'hands_on';
/** Recorded ambient steering event applied during a course session. */
export interface CourseSteeringEntry {
    readonly signal: CourseSteeringSignal;
    readonly atBeatIndex: number;
    readonly note?: string | undefined;
}
/** Exportable take-away artifact formats generated from a course projection. */
export type CourseExportFormat = 'markdown' | 'anki_csv' | 'offline_html' | 'latex_tex' | 'latex_pdf';
/** Switchable multi-view projections over the same course session event stream. */
export type CourseStageViewMode = 'theater' | 'notes' | 'mindmap' | 'audio' | 'flashcards';
/** Editable syllabus chapter reviewed collaboratively during PLANNING. */
export interface CourseOutlineChapter {
    readonly chapterId: string;
    readonly title: string;
    readonly summary?: string | undefined;
    readonly estimatedBeats?: number | undefined;
    readonly included: boolean;
}
/** Committed outline that transitions a course from PLANNING to TEACHING. */
export interface CourseOutline {
    readonly courseId: string;
    readonly title: string;
    readonly topic: string;
    readonly targetLevel?: string | undefined;
    readonly beatsCount: number;
    readonly verifiedArtifacts: readonly VerifiedArtifact[];
    readonly chapters?: readonly CourseOutlineChapter[] | undefined;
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
/** Interactive editing and visualization mode of a Lab / Code Stage buffer. */
export type LabMode = 'observe' | 'editable' | 'fill-blank' | 'diff';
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
    readonly mode?: LabMode | undefined;
    readonly previousContent?: string | undefined;
    readonly starterContent?: string | undefined;
    readonly runnable?: boolean | undefined;
    readonly localPath?: string | undefined;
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
/** Action button control that increments its numeric trigger count on each click. */
export interface SimControlButton {
    readonly kind: 'button';
    readonly name: string;
    readonly label: string;
    readonly default_value: number;
}
/** Named parameter bundle option for a {@link SimControlPreset}. */
export interface SimPresetOption {
    readonly id: string;
    readonly label: string;
    readonly values: Readonly<Record<string, SimParamValue>>;
}
/** Preset selector applying a named bundle of parameter values in one click. */
export interface SimControlPreset {
    readonly kind: 'preset';
    readonly name: string;
    readonly label: string;
    readonly presets: readonly SimPresetOption[];
    readonly default_value: string;
}
/** Interactive 2D coordinate pad encoded canonically as `"x,y"`. */
export interface SimControlXyPad {
    readonly kind: 'xy_pad';
    readonly name: string;
    readonly label: string;
    readonly min_x: number;
    readonly max_x: number;
    readonly min_y: number;
    readonly max_y: number;
    readonly default_value: string;
}
/** Single-line text parameter control. */
export interface SimControlText {
    readonly kind: 'text';
    readonly name: string;
    readonly label: string;
    readonly placeholder?: string | undefined;
    readonly max_length?: number | undefined;
    readonly default_value: string;
}
/** Hex color swatch control (`#rrggbb`). */
export interface SimControlColor {
    readonly kind: 'color';
    readonly name: string;
    readonly label: string;
    readonly default_value: string;
}
/** One bidirectional parameter control declared by `stage_mount_sim` or a `studio` stage module. */
export type SimControl = SimControlSlider | SimControlToggle | SimControlSelect | SimControlButton | SimControlPreset | SimControlXyPad | SimControlText | SimControlColor;
/** Primitive value accepted for a simulation parameter. */
export type SimParamValue = number | boolean | string;
/** Drawing surface kind of an interactive simulation or Creative Studio scene. */
export type SimRenderer = 'canvas' | 'svg' | 'html' | 'webgl' | 'audio';
/** Aspect ratio hint of an interactive simulation or Creative Studio viewport. */
export type SimAspectRatio = '16:9' | '4:3' | '1:1' | 'auto' | 'full';
/** Safe `data:image/...` or `blob:` reference image injected into Creative Studio. */
export interface SimReferenceImage {
    readonly id: string;
    readonly label: string;
    readonly dataUrl: string;
}
/** Complete state of the Interactive Sim / Creative Studio pane. */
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
    readonly scrollable?: boolean | undefined;
    readonly referenceImages?: readonly SimReferenceImage[] | undefined;
    readonly mountRevision: number;
}
/** Dynamic layout arrangements for the universal course stage. */
export type StageLayout = 'focus' | 'split-horizontal' | 'split-vertical' | 'gallery';
/** Polymorphic module categories mountable on the universal course stage. */
export type StageModuleKind = 'canvas' | 'lab' | 'widget' | 'studio' | 'source';
/** Interactive term or phrase annotation attached to an {@link AnnotatedBlock}. */
export interface AnnotatedTerm {
    readonly term: string;
    readonly reading?: string | undefined;
    readonly tag?: string | undefined;
    readonly note: string;
}
/** Structural block variants supported by {@link CanvasStageModule}. */
export type CanvasBlockKind = 'heading' | 'prose' | 'comparison' | 'callout' | 'quote' | 'media';
/** One structured study, translation, commentary, or media block on an Annotated Canvas. */
export interface AnnotatedBlock {
    readonly blockId: string;
    readonly kind: CanvasBlockKind;
    readonly title?: string | undefined;
    readonly content: string;
    readonly parallelContent?: string | undefined;
    readonly parallelLabel?: string | undefined;
    readonly badge?: string | undefined;
    readonly imageUrl?: string | undefined;
    readonly imageAlt?: string | undefined;
    readonly annotations?: readonly AnnotatedTerm[] | undefined;
}
/** General-purpose Markdown + KaTeX + close-reading annotated board module. */
export interface CanvasStageModule {
    readonly kind: 'canvas';
    readonly moduleId: string;
    readonly beatId: string;
    readonly title: string;
    readonly subtitle?: string | undefined;
    readonly markdown?: string | undefined;
    readonly blocks: readonly AnnotatedBlock[];
    readonly highlightedBlockId: string | null;
    readonly revision: number;
}
/** Multi-language editable/diff/runnable hands-on coding lab module. */
export interface LabStageModule {
    readonly kind: 'lab';
    readonly moduleId: string;
    readonly beatId: string;
    readonly title: string;
    readonly activeFilePath: string | null;
    readonly files: Readonly<Record<string, CodeFileState>>;
    readonly mode: LabMode;
    readonly runnable: boolean;
    readonly revision: number;
}
/** Open Creative Studio sandboxed HTML/Canvas/SVG/WebGL/Audio module. */
export interface StudioStageModule {
    readonly kind: 'studio';
    readonly moduleId: string;
    readonly beatId: string;
    readonly title: string;
    readonly sim: SimStageState;
    readonly revision: number;
}
/** Source material category rendered alongside teaching modules. */
export type SourceKind = 'document' | 'image' | 'web';
/** Grounded source material module (PDF/Office document, homework photo, or web reference). */
export interface SourceStageModule {
    readonly kind: 'source';
    readonly moduleId: string;
    readonly beatId: string;
    readonly title: string;
    readonly sourceKind: SourceKind;
    readonly uri: string;
    readonly previewImageUrl?: string | undefined;
    readonly page?: number | undefined;
    readonly totalPages?: number | undefined;
    readonly excerpt?: string | undefined;
    readonly caption?: string | undefined;
    readonly revision: number;
}
/** Declarative micro-widget host module (extensible for Phase C suites). */
export interface WidgetStageModule {
    readonly kind: 'widget';
    readonly moduleId: string;
    readonly beatId: string;
    readonly title: string;
    readonly widgetType: string;
    readonly spec: Readonly<Record<string, JsonValue>>;
    readonly revision: number;
}
/** Discriminated union of all universal stage modules. */
export type StageModule = CanvasStageModule | LabStageModule | StudioStageModule | SourceStageModule | WidgetStageModule;
/** Complete dynamic scene composed by `stage_present`, `stage_patch`, and `stage_layout`. */
export interface StageSceneState {
    readonly layout: StageLayout;
    readonly activeModuleIds: readonly string[];
    readonly moduleOrder: readonly string[];
    readonly modules: Readonly<Record<string, StageModule>>;
}
/** Visual focus target synchronized with a spoken beat. */
export interface BeatSyncTarget {
    readonly pane: CoursePane;
    readonly mathStepId?: string | undefined;
    readonly codeLines?: readonly number[] | undefined;
    readonly simId?: string | undefined;
    readonly moduleId?: string | undefined;
    readonly blockId?: string | undefined;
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
    /** Optional speaker persona routing dual-voice synthesis (`host`/`character_a` vs `cohost`/`character_b`). */
    readonly speaker?: BeatSpeaker | undefined;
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
    readonly stageLayout?: StageLayout | undefined;
    readonly activeModuleIds?: readonly string[] | undefined;
    readonly moduleRevisions?: Readonly<Record<string, number>> | undefined;
    readonly highlightedBlocks?: Readonly<Record<string, string | null>> | undefined;
    readonly speaker?: BeatSpeaker | undefined;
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
    /** Up to three progressive hints (level 1 direction -> level 2 key step -> level 3 partial demo). */
    readonly hints?: readonly string[] | undefined;
}
/** Settled checkpoint record retained in session state. */
export interface SettledCheckpoint {
    readonly checkpointId: string;
    readonly beatId: string;
    readonly question?: string | undefined;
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
    readonly moduleId?: string | undefined;
    readonly moduleKind?: StageModuleKind | undefined;
}
/** Immutable snapshot captured upon entering PAUSED_QA so teaching resumes seamlessly. */
export interface ResumeCursor {
    readonly returnState: 'TEACHING' | 'CHECKPOINT' | 'COMPLETED';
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
    /** Optional module id of an in-flight `stage_present` interrupted when raising a hand. */
    readonly interruptedPresentModuleId?: string | undefined;
}
/** Complete JSON-serializable state of one course Session. */
export interface CourseState {
    readonly phase: CoursePhase;
    /** Session event sequence number where the active course started (`START_PLANNING` / `START_INSTANT_TEACHING`). */
    readonly startedAtSeq?: number | undefined;
    /** UTC epoch milliseconds when the active course entered `TEACHING` (used for stalled-start detection). */
    readonly teachingStartedAt?: number | undefined;
    readonly planningTopic: string | null;
    readonly planningGoal: string | null;
    readonly planningTargetLevel: string | null;
    readonly planningBeatsCount?: number | null | undefined;
    /** Artifacts verified incrementally during `PLANNING` before `COMMIT_OUTLINE`. */
    readonly planningArtifacts?: readonly VerifiedArtifact[] | undefined;
    /** Collaborative syllabus chapters editable by the learner during `PLANNING`. */
    readonly planningChapters?: readonly CourseOutlineChapter[] | undefined;
    /** Whether the lesson started via instant fast-launch or structured planning. */
    readonly startMode?: CourseStartMode | undefined;
    /** Active pedagogy mode governing tutor style and turn rhythm. */
    readonly pedagogyMode?: PedagogyMode | undefined;
    /** Recent ambient learner steering cues (`slower`, `faster`, `analogy`, `hands_on`). */
    readonly steeringHistory?: readonly CourseSteeringEntry[] | undefined;
    readonly outline: CourseOutline | null;
    readonly activePane: CoursePane;
    readonly math: MathBoardState;
    readonly code: CodeStageState;
    readonly sim: SimStageState | null;
    /** Optional dynamic multi-module stage composed by `stage_present`/`stage_patch`/`stage_layout`. */
    readonly stage?: StageSceneState | undefined;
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
/** Shared optional code/lab patch metadata carried by both `code_apply_patch` and `stage_patch`. */
export interface LabFileOverlayFields {
    readonly baseRevision?: number;
    readonly fullContent?: string;
    readonly hunks?: readonly CodeHunk[];
    readonly highlightLines?: readonly number[];
    readonly runOutput?: CodeRunOutput;
    readonly labMode?: LabMode;
    readonly previousContent?: string;
    readonly starterContent?: string;
    readonly runnable?: boolean;
    readonly localPath?: string;
}
/** Payload for `code_apply_patch` stage mutation. */
export interface CodeApplyPatchPayload extends LabFileOverlayFields {
    readonly beatId: string;
    readonly filePath: string;
    readonly language: string;
    readonly mode: 'replace' | 'hunks';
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
    readonly scrollable?: boolean;
    readonly referenceImages?: readonly SimReferenceImage[];
}
/** Payload for `stage_present` polymorphic stage mounting. */
export interface StagePresentPayload {
    readonly beatId: string;
    readonly moduleId: string;
    readonly kind: StageModuleKind;
    readonly title: string;
    readonly layout?: StageLayout;
    readonly keepExisting?: boolean;
    /** Canvas module fields. */
    readonly subtitle?: string;
    readonly markdown?: string;
    readonly blocks?: readonly AnnotatedBlock[];
    readonly highlightedBlockId?: string | null;
    /** Lab module fields. */
    readonly filePath?: string;
    readonly language?: string;
    readonly content?: string;
    readonly previousContent?: string;
    readonly starterContent?: string;
    readonly labMode?: LabMode;
    readonly highlightLines?: readonly number[];
    readonly runOutput?: CodeRunOutput;
    readonly runnable?: boolean;
    readonly localPath?: string;
    /** Studio module fields. */
    readonly renderer?: SimRenderer;
    readonly htmlBundle?: string;
    readonly controls?: readonly SimControl[];
    readonly autoPlay?: boolean;
    readonly aspectRatio?: SimAspectRatio;
    readonly scrollable?: boolean;
    readonly referenceImages?: readonly SimReferenceImage[];
    /** Source module fields. */
    readonly sourceKind?: SourceKind;
    readonly uri?: string;
    readonly previewImageUrl?: string;
    readonly page?: number;
    readonly totalPages?: number;
    readonly excerpt?: string;
    readonly caption?: string;
    /** Widget module fields. */
    readonly widgetType?: string;
    readonly spec?: Readonly<Record<string, JsonValue>>;
}
/** Payload for `stage_patch` surgical incremental updates on an existing module. */
export interface StagePatchPayload extends LabFileOverlayFields {
    readonly beatId: string;
    readonly moduleId: string;
    readonly title?: string;
    /** Canvas patch fields. */
    readonly markdown?: string;
    readonly appendBlocks?: readonly AnnotatedBlock[];
    readonly replaceBlocks?: readonly AnnotatedBlock[];
    readonly updateBlock?: AnnotatedBlock;
    readonly highlightedBlockId?: string | null;
    /** Lab patch fields. */
    readonly filePath?: string;
    readonly language?: string;
    readonly patchMode?: 'replace' | 'hunks';
    /** Studio hot-update patch fields (preserves running iframe state). */
    readonly params?: Readonly<Record<string, SimParamValue>>;
    readonly referenceImages?: readonly SimReferenceImage[];
    /** Source patch fields. */
    readonly page?: number;
    readonly totalPages?: number;
    readonly excerpt?: string;
    readonly caption?: string;
    readonly previewImageUrl?: string;
    /** Widget spec shallow merge patch. */
    readonly specPatch?: Readonly<Record<string, JsonValue>>;
}
/** Payload for `stage_layout` arrangement changes across mounted modules. */
export interface StageLayoutPayload {
    readonly layout: StageLayout;
    readonly activeModuleIds?: readonly string[];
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
} | {
    readonly type: 'STAGE_MUTATION';
    readonly tool: 'stage_present';
    readonly payload: StagePresentPayload;
} | {
    readonly type: 'STAGE_MUTATION';
    readonly tool: 'stage_patch';
    readonly payload: StagePatchPayload;
} | {
    readonly type: 'STAGE_MUTATION';
    readonly tool: 'stage_layout';
    readonly payload: StageLayoutPayload;
};
/** All explicit events accepted by the CourseService state machine. */
export type CourseEvent = {
    readonly type: 'START_PLANNING';
    readonly topic: string;
    readonly outlineGoal?: string;
    readonly targetLevel?: string;
    readonly plannedBeatsCount?: number;
    readonly chapters?: readonly CourseOutlineChapter[];
    readonly pedagogyMode?: PedagogyMode;
    readonly startedAtSeq?: number;
} | {
    readonly type: 'START_INSTANT_TEACHING';
    readonly topic: string;
    readonly courseId?: string;
    readonly title?: string;
    readonly outlineGoal?: string;
    readonly targetLevel?: string;
    readonly plannedBeatsCount?: number;
    readonly pedagogyMode?: PedagogyMode;
    readonly startedAtSeq?: number;
    readonly teachingStartedAt?: number;
} | {
    readonly type: 'PROPOSE_OUTLINE_CHAPTERS';
    readonly chapters: readonly CourseOutlineChapter[];
} | {
    readonly type: 'UPDATE_OUTLINE_CHAPTERS';
    readonly chapters: readonly CourseOutlineChapter[];
} | {
    readonly type: 'REPORT_PLANNING_PROGRESS';
    readonly artifact: VerifiedArtifact;
} | {
    readonly type: 'COMMIT_OUTLINE';
    readonly courseId: string;
    readonly title: string;
    readonly beatsCount: number;
    readonly verifiedArtifacts?: readonly VerifiedArtifact[];
    readonly chapters?: readonly CourseOutlineChapter[];
    readonly pedagogyMode?: PedagogyMode;
    readonly teachingStartedAt?: number;
} | StageMutationEvent | {
    readonly type: 'SPEAK_BEAT';
    readonly beatId: string;
    readonly spokenScript: string;
    readonly syncTarget?: BeatSyncTarget;
    readonly speechRate?: number;
    readonly pauseAfterMs?: number;
    readonly prefetchHint?: string;
    readonly speaker?: BeatSpeaker;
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
    readonly hints?: readonly string[];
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
    readonly beatId?: string | undefined;
    readonly question?: string;
    readonly serializedContext?: string;
    readonly answerStatus?: QaAnswerStatus;
    readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>;
    readonly audioOffsetMs: number;
    readonly interruptedPresentModuleId?: string | undefined;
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
    readonly type: 'WIDGET_USER_ACTION';
    readonly moduleId: string;
    readonly actionType: WidgetActionType;
    readonly summary: string;
    readonly specPatch?: Readonly<Record<string, JsonValue>>;
} | {
    readonly type: 'SET_PEDAGOGY_MODE';
    readonly mode: PedagogyMode;
} | {
    readonly type: 'STEER_COURSE';
    readonly signal: CourseSteeringSignal;
    readonly note?: string;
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
    /** Committed Session log sequence number when dispatched against a live Session. */
    readonly eventSeq?: SessionSeq | undefined;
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
/** Compact persisted canvas module where `markdown: null` inherits the unchanged prior revision markdown. */
export type CompactCanvasStageModule = Omit<CanvasStageModule, 'markdown'> & {
    readonly markdown?: string | null | undefined;
};
/** Compact persisted lab module deduplicating unchanged file contents. */
export type CompactLabStageModule = Omit<LabStageModule, 'files'> & {
    readonly files: Readonly<Record<string, CompactCodeFileState>>;
};
/** Compact persisted studio module deduplicating unchanged HTML bundle text. */
export type CompactStudioStageModule = Omit<StudioStageModule, 'sim'> & {
    readonly sim: CompactSimStageState;
};
/** Compact persisted stage module union for v2 session records. */
export type CompactStageModule = CompactCanvasStageModule | CompactLabStageModule | CompactStudioStageModule | SourceStageModule | WidgetStageModule;
/** Compact persisted dynamic stage scene for v2 session records. */
export interface CompactStageSceneState {
    readonly layout: StageLayout;
    readonly activeModuleIds: readonly string[];
    readonly moduleOrder: readonly string[];
    readonly modules: Readonly<Record<string, CompactStageModule>>;
}
/** Compact persisted course state snapshot deduplicating unchanged heavy payloads across transitions. */
export type CompactCourseState = Omit<CourseState, 'math' | 'code' | 'sim' | 'stage' | 'beats' | 'beatFrames'> & {
    readonly math: {
        readonly steps: readonly MathStep[] | null;
        readonly highlightedStepId: string | null;
    };
    readonly code: {
        readonly activeFilePath: string | null;
        readonly files: Readonly<Record<string, CompactCodeFileState>>;
    };
    readonly sim: CompactSimStageState | null;
    readonly stage?: CompactStageSceneState | undefined;
    readonly beats: readonly BeatEntry[] | null;
    readonly beatFrames?: readonly CourseBeatFrame[] | null | undefined;
};
/** Internal projection recovery state separating bounded idempotency tracking from the client wire view. */
export interface CourseProjectionUnitState {
    readonly state: CourseState | null;
    /** Bounded list of recently committed tool callIds for idempotent retry handling. */
    readonly handledCallIds: readonly string[];
}
/** Durable experimental plugin record committed to the Session log (v1 full snapshot or v2 payload-deduplicated). */
export type CourseRecordPayload = {
    readonly version: 1;
    readonly eventType: CourseEvent['type'];
    readonly state: CourseState;
} | {
    readonly version: 2;
    readonly eventType: CourseEvent['type'];
    readonly state: CompactCourseState;
    readonly callId?: string | undefined;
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
    readonly moduleId?: string;
    readonly moduleKind?: StageModuleKind;
}
/** Wire request for `course.startCourse`. */
export interface CourseStartRequest {
    readonly sessionId: SessionId;
    readonly topic: string;
    readonly outlineGoal?: string;
    readonly targetLevel?: string;
    readonly startMode?: CourseStartMode;
    readonly pedagogyMode?: PedagogyMode;
}
/** Wire request for `course.setPedagogyMode`. */
export interface CourseSetPedagogyModeRequest {
    readonly sessionId: SessionId;
    readonly mode: PedagogyMode;
}
/** Wire request for `course.steerCourse`. */
export interface CourseSteerRequest {
    readonly sessionId: SessionId;
    readonly signal: CourseSteeringSignal;
    readonly note?: string;
}
/** Wire request for `course.exportCourse`. */
export interface CourseExportRequest {
    readonly sessionId: SessionId;
    readonly format: CourseExportFormat;
    readonly language?: string;
    /** Optional historical courseId when exporting a prior course from a multi-course Session. */
    readonly courseId?: string;
}
/** One flashcard entry bundled inside a historical after-class course snapshot. */
export interface CourseSnapshotFlashcard {
    readonly id: string;
    readonly front: string;
    readonly back: string;
    readonly reading?: string | undefined;
    readonly tags: readonly string[];
}
/** Wire request for `course.getCourseSnapshot` retrieving a specific course's after-class view. */
export interface CourseGetSnapshotRequest {
    readonly sessionId: SessionId;
    readonly courseId: string;
}
/** Historical or active course after-class snapshot returned by `course.getCourseSnapshot`. */
export interface CourseHistoricalSnapshot {
    readonly found: boolean;
    readonly sessionId: SessionId;
    readonly courseId: string;
    /** True when the requested course differs from the Session's currently active course. */
    readonly isHistorical: boolean;
    /** Compact `CourseState` ready for `CourseMultiView` (notes, mindmap, audio, flashcards) and export. */
    readonly state?: CourseState;
    /** Study flashcards associated with this course. */
    readonly flashcards: readonly CourseSnapshotFlashcard[];
    /** Matching indexed library entry when present. */
    readonly entry?: CourseLibraryEntry;
}
/** Wire request for `course.nudgeStalledCourse` prompting an idle tutor that has not yet started beat 1. */
export interface CourseNudgeStalledRequest {
    readonly sessionId: SessionId;
}
/** Wire response from `course.nudgeStalledCourse`. */
export interface CourseNudgeStalledValue {
    readonly nudged: boolean;
    readonly phase: CoursePhase;
    readonly reason?: 'agent-unavailable' | 'agent-running' | 'not-stalled';
}
/** Wire response for `course.exportCourse`. */
export interface CourseExportValue {
    readonly filename: string;
    readonly mimeType: string;
    readonly content: string;
    /** Content encoding of `content` (`utf8` when omitted). */
    readonly encoding?: 'utf8' | 'base64';
}
/** Host LuaLaTeX/TikZ toolchain availability snapshot reported to the Course Client. */
export interface CourseLatexStatus {
    readonly enabled: boolean;
    readonly available: boolean;
    readonly lualatex: boolean;
    readonly ctex: boolean;
    readonly txfonts: boolean;
    readonly tikz: boolean;
    readonly pgfplots: boolean;
    readonly svgConverter: 'pdftocairo' | 'dvisvgm' | null;
    readonly missingComponents: readonly string[];
}
/** Wire status snapshot reporting Host `ctx.speechToText` availability to the Course Client. */
export interface CourseSttStatus {
    readonly available: boolean;
    readonly languages: readonly string[];
    readonly providerName?: string;
}
/** Wire request for `course.transcribeVoice` forwarding recorded WAV audio to Host `ctx.speechToText`. */
export interface CourseTranscribeVoiceRequest {
    /** Base64-encoded 16-bit mono WAV bytes. */
    readonly audioBase64: string;
    /** Optional language hint (`auto`, `zh`, `en`, `ja`, `ko`, `yue`, etc.). */
    readonly language?: string;
}
/** Wire response for `course.transcribeVoice`. */
export interface CourseTranscribeVoiceValue {
    readonly text: string;
    readonly audioSeconds: number;
    readonly inferenceSeconds: number;
}
/** Wire request for `course.synthesizeSample` previewing one TTS voice in plugin settings. */
/** Wire request for `course.synthesizeSample` previewing a TTS voice using a Host-owned sentence. */
export interface CourseSynthesizeSampleRequest {
    readonly voice: string;
    /** Optional language tag (`zh`, `en`, `ja`, etc.) selecting the Host-owned sample sentence. */
    readonly language?: string;
}
/** Wire request for `course.configureVoice` persisting the preferred Host TTS voice. */
export interface CourseConfigureVoiceRequest {
    readonly voice: string;
}
/** Persistent learner profile & personal analogy library stored in `course-brain`. */
export interface LearnerProfile {
    readonly displayName: string;
    readonly background: string;
    readonly preferredLanguage: string;
    readonly defaultPedagogyMode: PedagogyMode;
    readonly analogies: readonly string[];
    /** Persisted Host schedule id of the plugin-managed daily review reminder. */
    readonly reviewScheduleId?: string | undefined;
    /** All persisted Host schedule ids created by this plugin for safe listing and cancellation. */
    readonly reviewScheduleIds?: readonly string[] | undefined;
    readonly updatedAt: string;
}
/** One concept node in the learner's cross-session Knowledge Star Map. */
export interface MasteryNode {
    readonly conceptId: string;
    readonly label: string;
    readonly domain: string;
    /** Optional node role distinguishing normal concepts from course grouping nodes. */
    readonly kind?: 'concept' | 'course' | undefined;
    /** Estimated mastery score in `[0, 1]`. */
    readonly score: number;
    readonly attempts: number;
    readonly lastReviewedAt: string;
    readonly notes?: string | undefined;
    readonly sourceSessionId?: SessionId | undefined;
}
/** Directed conceptual relation in the learner's cross-session Knowledge Star Map. */
export interface MasteryEdge {
    readonly edgeId: string;
    readonly fromConceptId: string;
    readonly toConceptId: string;
    readonly relation: 'prerequisite' | 'related' | 'part_of';
}
/** Indexed course session entry displayed in the left-sidebar Learning Hub Library. */
export interface CourseLibraryEntry {
    readonly sessionId: SessionId;
    readonly courseId: string;
    readonly title: string;
    readonly topic: string;
    readonly phase: CoursePhase;
    readonly pedagogyMode?: PedagogyMode | undefined;
    readonly beatsCompleted: number;
    readonly totalBeats: number;
    readonly summary?: string | undefined;
    readonly errorNotes: readonly string[];
    readonly updatedAt: string;
}
/** Complete JSON-safe snapshot of the Personal Learning Brain (`course-brain`). */
export interface CourseBrainSnapshot {
    /** Monotonic revision counter incremented on every brain mutation. */
    readonly version: number;
    readonly profile: LearnerProfile;
    readonly masteryNodes: readonly MasteryNode[];
    readonly masteryEdges: readonly MasteryEdge[];
    readonly courses: readonly CourseLibraryEntry[];
    readonly cards: readonly FsrsCard[];
    readonly dueCount: number;
}
/** Wire request updating learner profile fields and personal analogy preferences. */
export interface CourseUpdateProfileRequest {
    readonly displayName?: string;
    readonly background?: string;
    readonly preferredLanguage?: string;
    readonly defaultPedagogyMode?: PedagogyMode;
    readonly analogies?: readonly string[];
}
/** Wire request upserting one concept node into the Knowledge Star Map. */
export interface CourseUpsertMasteryRequest {
    readonly conceptId?: string;
    readonly label: string;
    readonly domain?: string;
    readonly score: number;
    readonly notes?: string;
    readonly sourceSessionId?: SessionId;
    readonly prerequisiteIds?: readonly string[];
}
/** Wire request deleting a single entry from Personal Learning Brain (`course-brain`). */
export type CourseDeleteBrainEntryRequest = {
    readonly kind: 'analogy';
    readonly value: string;
} | {
    readonly kind: 'errorNote';
    readonly sessionId: SessionId;
    readonly courseId: string;
    readonly note: string;
} | {
    readonly kind: 'flashcard';
    readonly cardId: string;
} | {
    readonly kind: 'masteryNode';
    readonly conceptId: string;
} | {
    readonly kind: 'course';
    readonly sessionId: SessionId;
    readonly courseId: string;
};
/** Wire response from `course.deleteBrainEntry`. */
export interface CourseDeleteBrainEntryValue {
    readonly deleted: boolean;
    readonly kind: CourseDeleteBrainEntryRequest['kind'];
}
/** Wire response from `course.clearBrain`. */
export interface CourseClearBrainValue {
    readonly cleared: boolean;
    readonly cancelledSchedules: number;
}
/** Wire request recording one FSRS flashcard review rating (`1=Again..4=Easy`). */
export interface CourseReviewCardRequest {
    readonly cardId: string;
    readonly rating: FsrsRating;
}
/** Wire response after applying an FSRS review rating. */
export interface CourseReviewCardValue {
    readonly card: FsrsCard;
    readonly intervalDays: number;
    readonly retrievability: number;
    readonly dueCount: number;
}
/** Wire request scheduling a spaced-repetition micro-review reminder via Host `ctx.schedule`. */
export interface CourseScheduleReviewRequest {
    /** Optional custom reminder title. */
    readonly title?: string;
    /** Optional explicit RFC 3339 UTC timestamp for a one-shot review; omits to use next due card or +24h. */
    readonly scheduledAt?: string;
    /** Optional daily local time (`HH:mm`, e.g. `"20:00"`) for a recurring daily review habit. */
    readonly dailyTime?: string;
    /** IANA timezone (e.g. `"Asia/Shanghai"` or `"UTC"`) paired with `dailyTime`. */
    readonly timeZone?: string;
    /** Optional source course SessionId whose context & error notes should be attached. */
    readonly sourceSessionId?: SessionId;
}
/** Wire response from `course.scheduleReview`. */
export interface CourseScheduleReviewValue {
    readonly scheduled: boolean;
    readonly scheduleId?: string;
    readonly scheduledAt?: string;
    readonly title: string;
    readonly dueCardCount: number;
    readonly alreadyExists?: boolean;
    /** True when an existing plugin-managed daily schedule was updated in place. */
    readonly updated?: boolean;
    readonly reason?: 'schedule-unavailable';
}
/** Summary of one plugin-managed spaced-repetition review schedule. */
export interface CourseReviewScheduleItem {
    readonly scheduleId: string;
    readonly title: string;
    readonly kind: 'daily' | 'at' | 'other';
    /** Local wall-clock time (`HH:mm`) when `kind === 'daily'`. */
    readonly dailyTime?: string;
    /** IANA timezone when `kind === 'daily'`. */
    readonly timeZone?: string;
    /** Next scheduled UTC occurrence (RFC 3339). */
    readonly scheduledAt: string;
    readonly status: 'active' | 'paused' | 'ended';
    readonly sourceSessionId?: SessionId;
}
/** Wire response from `course.listReviewSchedules`. */
export interface CourseListReviewSchedulesValue {
    readonly available: boolean;
    readonly schedules: readonly CourseReviewScheduleItem[];
}
/** Wire request for `course.cancelReviewSchedule`. */
export interface CourseCancelReviewScheduleRequest {
    readonly scheduleId: string;
}
/** Wire response from `course.cancelReviewSchedule`. */
export interface CourseCancelReviewScheduleValue {
    readonly cancelled: boolean;
    readonly scheduleId: string;
    readonly reason?: 'schedule-unavailable' | 'not-found';
}
/** One active LiveShare classroom share linked to a course Session. */
export interface CourseCoStudyShareInfo {
    readonly shareId: string;
    readonly link: string;
    readonly sessionId: string;
    readonly allowsFork: boolean;
    readonly sessionMode: 'view' | 'write';
    readonly online: boolean;
}
/** Host LiveShare availability and active classroom shares for one course Session. */
export interface CourseCoStudyStatus {
    readonly available: boolean;
    readonly activeShares: readonly CourseCoStudyShareInfo[];
}
/** Wire request requesting active Co-Study LiveShare status for a Session. */
export interface CourseGetCoStudyStatusRequest {
    readonly sessionId: SessionId;
}
/** Wire request publishing a live classroom share via optional `ctx.liveshareShares`. */
export interface CourseShareCoStudyRequest {
    readonly sessionId: SessionId;
    readonly title?: string;
    readonly ttlMinutes?: number;
    /** Explicit opt-in allowing viewers to fork the shared session (defaults to `false`). */
    readonly allowsFork?: boolean;
}
/** Wire request for `course.updateOutlineChapters`. */
export interface CourseUpdateOutlineChaptersRequest {
    readonly sessionId: SessionId;
    readonly chapters: readonly CourseOutlineChapter[];
    readonly confirm?: boolean;
}
/** Wire request for `course.runLabCode` executing a hands-on lab buffer in Host `ctx.shell`. */
export interface CourseRunLabRequest {
    readonly sessionId: SessionId;
    readonly filePath: string;
    readonly language: string;
    readonly content: string;
    readonly moduleId?: string;
}
/** Wire response for `course.runLabCode`. */
export interface CourseRunLabValue {
    readonly runOutput: CodeRunOutput;
    readonly runner: 'host-shell' | 'unavailable';
}
/** Wire request for `course.submitLabWork` sending edited learner code and run output back to the tutor. */
export interface CourseSubmitLabRequest {
    readonly sessionId: SessionId;
    readonly filePath: string;
    readonly language: string;
    readonly content: string;
    readonly moduleId?: string;
    readonly runOutput?: CodeRunOutput;
    readonly note?: string;
}
/** Wire request for `course.submitWidgetAction` sending learner micro-widget actions and optional visual snapshots to Host. */
export interface CourseSubmitWidgetActionRequest {
    readonly sessionId: SessionId;
    readonly moduleId: string;
    readonly widgetType: string;
    readonly actionType: WidgetActionType;
    readonly summary: string;
    readonly payload?: Readonly<Record<string, JsonValue>>;
    readonly snapshotImage?: WidgetSnapshotImage;
}
/** Wire response for `course.submitWidgetAction`. */
export interface CourseSubmitWidgetActionValue {
    readonly previousPhase: CoursePhase;
    readonly nextPhase: CoursePhase;
    readonly eventType: CourseEvent['type'];
    readonly imageAttached: boolean;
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
    readonly beatId?: string;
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
        /** A privileged or owner-scoped course Remote method was invoked by a non-owner principal. */
        'course/owner-only': {
            readonly method: string;
        };
        /** Rate limit exceeded on a billable or resource-intensive course Remote method. */
        'course/rate-limited': {
            readonly retryAfterMs: number;
            readonly reason: string;
        };
        /** Host LuaLaTeX compilation failed or the toolchain is unavailable. */
        'course/latex-failed': {
            readonly code: string;
            readonly reason: string;
        };
    }
}
declare module '@deepseek-ai/dsh-llm/types' {
    interface MessageSourceMap {
        /** Course lifecycle follow-up or injected context message. */
        course: {
            readonly kind: 'course';
            readonly reason: 'course-start' | 'checkpoint-answer' | 'checkpoint-skip' | 'qa-question' | 'qa-resume' | 'lab-submission' | 'widget-action' | 'outline-confirmed' | 'pedagogy-mode' | 'steering' | 'stalled-nudge';
        };
    }
}
