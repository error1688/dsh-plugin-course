/**
 * Shared declarative Micro-Widget protocol, Wave 1 widget specifications,
 * zero-dependency runtime parsers, incremental `stage_patch` mergers, and
 * standardized Client -> Host `WidgetActionEvent` contracts.
 * Zero Node, DOM, Zod, or Cordis dependencies so Host and Client bundles stay pure.
 * @module @deepseek-ai/dsh-course/widget-protocol
 */
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
/** Wave 1 built-in declarative micro-widget identifiers. */
export declare const COURSE_WAVE1_WIDGET_TYPES: readonly ['whiteboard', 'mindmap', 'timeline', 'practice_cards', 'roleplay_stage', 'tikz_diagram'];
/** Union of built-in Wave 1 micro-widget identifiers. */
export type CourseWidgetType = (typeof COURSE_WAVE1_WIDGET_TYPES)[number];
/** Maximum UTF-8 byte length for a base64-encoded widget snapshot image (4 MiB). */
export declare const WIDGET_SNAPSHOT_MAX_BYTES: number;
/** Supported image MIME types for vision-channel widget snapshots. */
export type WidgetSnapshotMediaType = 'image/png' | 'image/jpeg' | 'image/webp';
/** Supported Client -> Host interactive widget actions. */
export type WidgetActionType = 'whiteboard_submit_snapshot' | 'mindmap_select_node' | 'mindmap_fill_node' | 'timeline_submit_order' | 'practice_submit_result' | 'roleplay_send_reply' | 'widget_custom_action';
/** Cropped or full-canvas region coordinates on a whiteboard snapshot. */
export interface WidgetSnapshotRegion {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}
/** Encoded raster snapshot attached to a widget action for vision-model critique. */
export interface WidgetSnapshotImage {
    readonly mediaType: WidgetSnapshotMediaType;
    readonly dataBase64: string;
    readonly name?: string | undefined;
    readonly region?: WidgetSnapshotRegion | undefined;
}
/** Standardized interactive event emitted by any Micro-Widget back to Host and Tutor. */
export interface WidgetActionEvent {
    readonly moduleId: string;
    readonly widgetType: string;
    readonly actionType: WidgetActionType;
    readonly summary: string;
    readonly payload?: Readonly<Record<string, JsonValue>> | undefined;
    readonly snapshotImage?: WidgetSnapshotImage | undefined;
}
/** Auxiliary composition/practice grid overlay on a whiteboard. */
export type WhiteboardGridKind = 'none' | 'dots' | 'square' | 'rule-of-thirds' | 'perspective' | 'calligraphy';
/** Background paper tone of a whiteboard. */
export type WhiteboardBackground = 'light' | 'dark' | 'paper';
/** Vector primitive kinds rendered in AI animated step playback. */
export type WhiteboardStrokeKind = 'path' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text';
/** One AI-authored vector annotation or stroke-order primitive on the whiteboard. */
export interface WhiteboardStroke {
    readonly id: string;
    readonly kind: WhiteboardStrokeKind;
    readonly points?: readonly (readonly [number, number])[] | undefined;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
    readonly x2?: number | undefined;
    readonly y2?: number | undefined;
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly text?: string | undefined;
    readonly color?: string | undefined;
    readonly strokeWidth?: number | undefined;
    readonly opacity?: number | undefined;
    readonly step?: number | undefined;
    readonly label?: string | undefined;
}
/** Declarative specification for the `whiteboard` widget. */
export interface WhiteboardWidgetSpec {
    readonly width: number;
    readonly height: number;
    readonly grid: WhiteboardGridKind;
    readonly background: WhiteboardBackground;
    readonly referenceImageUrl?: string | undefined;
    readonly referenceOpacity: number;
    readonly prompt?: string | undefined;
    readonly strokes: readonly WhiteboardStroke[];
    readonly activeStep?: number | undefined;
    readonly allowDrawing: boolean;
}
/** Structural layout mode for the mindmap renderer. */
export type MindmapLayout = 'tree-right' | 'tree-down' | 'radial';
/** One concept node in a mindmap hierarchy. */
export interface MindmapNode {
    readonly id: string;
    readonly label: string;
    readonly parentId?: string | null | undefined;
    readonly summary?: string | undefined;
    readonly color?: string | undefined;
    readonly badge?: string | undefined;
    readonly collapsed?: boolean | undefined;
    readonly missing?: boolean | undefined;
    readonly hint?: string | undefined;
}
/** Optional cross-branch relation edge between two mindmap nodes. */
export interface MindmapEdge {
    readonly id?: string | undefined;
    readonly from: string;
    readonly to: string;
    readonly label?: string | undefined;
    readonly dashed?: boolean | undefined;
}
/** Declarative specification for the `mindmap` widget. */
export interface MindmapWidgetSpec {
    readonly rootId: string;
    readonly layout: MindmapLayout;
    readonly nodes: readonly MindmapNode[];
    readonly edges: readonly MindmapEdge[];
    readonly activeNodeId?: string | undefined;
    readonly highlightedPath: readonly string[];
}
/** Parallel lane in a multi-track comparison timeline. */
export interface TimelineTrack {
    readonly id: string;
    readonly label: string;
    readonly color?: string | undefined;
}
/** Era filter bucket in a timeline. */
export interface TimelineEra {
    readonly id: string;
    readonly label: string;
    readonly range?: string | undefined;
}
/** One dated or ordered event card on a timeline. */
export interface TimelineEvent {
    readonly id: string;
    readonly date: string;
    readonly title: string;
    readonly summary: string;
    readonly detail?: string | undefined;
    readonly trackId?: string | undefined;
    readonly eraId?: string | undefined;
    readonly tags?: readonly string[] | undefined;
    readonly order?: number | undefined;
}
/** Directed causal arrow between two timeline events. */
export interface TimelineCausalLink {
    readonly fromId: string;
    readonly toId: string;
    readonly label?: string | undefined;
}
/** Declarative specification for the `timeline` widget. */
export interface TimelineWidgetSpec {
    readonly orientation: 'horizontal' | 'vertical';
    readonly tracks: readonly TimelineTrack[];
    readonly eras: readonly TimelineEra[];
    readonly events: readonly TimelineEvent[];
    readonly causalLinks: readonly TimelineCausalLink[];
    readonly activeEventId?: string | undefined;
    readonly quizMode: 'explore' | 'sort';
}
/** Flip flashcard with optional reading/IPA and hint. */
export interface FlashcardPracticeCard {
    readonly id: string;
    readonly kind: 'flashcard';
    readonly front: string;
    readonly back: string;
    readonly reading?: string | undefined;
    readonly hint?: string | undefined;
    readonly tags?: readonly string[] | undefined;
}
/** Reorderable sequence card (drag-sort or step buttons). */
export interface DragSortPracticeCard {
    readonly id: string;
    readonly kind: 'drag_sort';
    readonly prompt: string;
    readonly items: readonly {
        readonly id: string;
        readonly label: string;
    }[];
    readonly correctOrder: readonly string[];
    readonly hint?: string | undefined;
    readonly explanation?: string | undefined;
}
/** Bidirectional term-to-meaning matching card. */
export interface MatchingPracticeCard {
    readonly id: string;
    readonly kind: 'matching';
    readonly prompt: string;
    readonly pairs: readonly {
        readonly id: string;
        readonly left: string;
        readonly right: string;
    }[];
    readonly hint?: string | undefined;
    readonly explanation?: string | undefined;
}
/** Category bucket assignment card. */
export interface CategorizePracticeCard {
    readonly id: string;
    readonly kind: 'categorize';
    readonly prompt: string;
    readonly buckets: readonly {
        readonly id: string;
        readonly label: string;
    }[];
    readonly items: readonly {
        readonly id: string;
        readonly label: string;
        readonly bucketId: string;
    }[];
    readonly hint?: string | undefined;
    readonly explanation?: string | undefined;
}
/** Cloze fill-in-the-blank specification item. */
export interface ClozeBlankSpec {
    readonly id: string;
    readonly answer: string;
    readonly accepted?: readonly string[] | undefined;
    readonly placeholder?: string | undefined;
}
/** Comparison matrix row specification. */
export interface MatrixRowSpec {
    readonly id: string;
    readonly label: string;
    readonly cells: readonly string[];
    readonly blankCols?: readonly number[] | undefined;
}
/** Combined cloze-passage and/or comparison-matrix fill-in card. */
export interface ClozeMatrixPracticeCard {
    readonly id: string;
    readonly kind: 'cloze_matrix';
    readonly prompt: string;
    readonly template?: string | undefined;
    readonly blanks?: readonly ClozeBlankSpec[] | undefined;
    readonly columns?: readonly string[] | undefined;
    readonly rows?: readonly MatrixRowSpec[] | undefined;
    readonly hint?: string | undefined;
    readonly explanation?: string | undefined;
}
/** Discriminated union of all five cognitive practice card variants. */
export type PracticeCard = FlashcardPracticeCard | DragSortPracticeCard | MatchingPracticeCard | CategorizePracticeCard | ClozeMatrixPracticeCard;
/** Declarative specification for the `practice_cards` widget. */
export interface PracticeCardsWidgetSpec {
    readonly deckTitle?: string | undefined;
    readonly prompt?: string | undefined;
    readonly activeCardId?: string | undefined;
    readonly revealCardId?: string | undefined;
    readonly cards: readonly PracticeCard[];
}
/** Atmospheric backdrop theme for a roleplay scenario. */
export type RoleplayBackdropStyle = 'cafe' | 'office' | 'airport' | 'clinic' | 'stage' | 'study' | 'custom';
/** Participant identity card in a roleplay scenario. */
export interface RoleplayRole {
    readonly name: string;
    readonly role: string;
    readonly avatarLabel?: string | undefined;
    readonly goal?: string | undefined;
    readonly persona?: string | undefined;
}
/** One dialogue turn or stage direction in a roleplay transcript. */
export interface RoleplayTurn {
    readonly id: string;
    readonly speaker: 'partner' | 'learner' | 'narrator';
    readonly text: string;
    readonly translation?: string | undefined;
    readonly reading?: string | undefined;
    readonly feedback?: string | undefined;
    readonly highlight?: boolean | undefined;
}
/** Reusable idiom or expression card in the roleplay phrasebook drawer. */
export interface RoleplayPhrase {
    readonly phrase: string;
    readonly reading?: string | undefined;
    readonly meaning: string;
    readonly usage?: string | undefined;
}
/** One trackable communication goal in the roleplay checklist. */
export interface RoleplayObjective {
    readonly id: string;
    readonly label: string;
    readonly done: boolean;
}
/** Declarative specification for the `roleplay_stage` widget. */
export interface RoleplayWidgetSpec {
    readonly sceneTitle: string;
    readonly setting: string;
    readonly backdropStyle: RoleplayBackdropStyle;
    readonly backdropImageUrl?: string | undefined;
    readonly learnerRole: RoleplayRole;
    readonly partnerRole: RoleplayRole;
    readonly turns: readonly RoleplayTurn[];
    readonly hideTranslations: boolean;
    readonly phrasebook: readonly RoleplayPhrase[];
    readonly objectives: readonly RoleplayObjective[];
    readonly suggestedReplies: readonly string[];
}
/** Safe TikZ library identifiers permitted inside `\usetikzlibrary{...}`. */
export declare const TIKZ_ALLOWED_LIBRARIES: readonly ['arrows.meta', 'arrows', 'calc', 'angles', 'quotes', 'positioning', 'decorations.markings', 'decorations.pathreplacing', 'decorations.pathmorphing', 'patterns', 'patterns.meta', 'intersections', 'shapes.geometric', 'shapes.arrows', 'shapes.misc', 'backgrounds', 'fit', 'matrix', 'trees', 'graphs', 'mindmap', 'shadows', 'bending', '3d', 'babel', 'math', 'fpu', 'spy', 'circuits.ee.IEC', 'circuits.logic.US', 'automata', 'petri', 'datavisualization'];
/** Union of allow-listed TikZ library identifiers. */
export type TikzAllowedLibrary = (typeof TIKZ_ALLOWED_LIBRARIES)[number];
/** Compilation outcome status for a `tikz_diagram` widget. */
export type TikzRenderStatus = 'compiled' | 'source-only' | 'error';
/** One coordinate or conceptual callout attached to a TikZ diagram. */
export interface TikzAnnotation {
    readonly id: string;
    readonly label: string;
    readonly coordinate?: string | undefined;
    readonly equation?: string | undefined;
    readonly note?: string | undefined;
}
/** Declarative specification for the `tikz_diagram` widget. */
export interface TikzDiagramWidgetSpec {
    readonly tikzCode: string;
    readonly libraries: readonly string[];
    readonly usePgfplots: boolean;
    readonly borderPt: number;
    readonly caption?: string | undefined;
    readonly equations: readonly string[];
    readonly annotations: readonly TikzAnnotation[];
    readonly highlightAnnotationId?: string | undefined;
    readonly compiledSvgDataUrl?: string | undefined;
    readonly svgWidth?: number | undefined;
    readonly svgHeight?: number | undefined;
    readonly renderStatus: TikzRenderStatus;
    readonly renderNotice?: string | undefined;
    readonly usedCtex?: boolean | undefined;
}
/**
 * Check whether a widget type string is one of the built-in Wave 1 micro-widgets.
 * @param value - candidate widget type identifier.
 * @returns true when `value` is a built-in Wave 1 widget type.
 */
export declare function isCourseWave1WidgetType(value: string): value is CourseWidgetType;
/**
 * Parse a raw JSON object into a normalized {@link WhiteboardWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized whiteboard specification with safe defaults.
 */
export declare function parseWhiteboardSpec(raw: Readonly<Record<string, JsonValue>>): WhiteboardWidgetSpec;
/**
 * Parse a raw JSON object into a normalized {@link MindmapWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized mindmap specification.
 */
export declare function parseMindmapSpec(raw: Readonly<Record<string, JsonValue>>): MindmapWidgetSpec;
/**
 * Parse a raw JSON object into a normalized {@link TimelineWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized timeline specification.
 */
export declare function parseTimelineSpec(raw: Readonly<Record<string, JsonValue>>): TimelineWidgetSpec;
/**
 * Parse a raw JSON object into a normalized {@link PracticeCardsWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized practice cards deck specification.
 */
export declare function parsePracticeCardsSpec(raw: Readonly<Record<string, JsonValue>>): PracticeCardsWidgetSpec;
/**
 * Parse a raw JSON object into a normalized {@link RoleplayWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized roleplay theater specification.
 */
export declare function parseRoleplaySpec(raw: Readonly<Record<string, JsonValue>>): RoleplayWidgetSpec;
/**
 * Parse a raw JSON object into a normalized {@link TikzDiagramWidgetSpec}.
 * Filters `libraries` against {@link TIKZ_ALLOWED_LIBRARIES}, clamps `borderPt`
 * to `[0, 48]` (default `6`), and accepts `compiledSvgDataUrl` only when it starts
 * with `data:image/svg+xml;base64,`.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized TikZ diagram specification.
 */
export declare function parseTikzDiagramSpec(raw: Readonly<Record<string, JsonValue>>): TikzDiagramWidgetSpec;
/**
 * Merge a declarative `stage_patch` `specPatch` into an existing widget spec,
 * honoring incremental append/upsert verbs (`appendStrokes`, `upsertNodes`,
 * `upsertEdges`, `upsertEvents`, `upsertCausalLinks`, `upsertCards`,
 * `appendTurns`, `updateObjectives`, `upsertAnnotations`) without requiring callers
 * to resend the whole spec. For `tikz_diagram`, updating `tikzCode`, `libraries`,
 * `usePgfplots`, or `borderPt` without supplying a new `compiledSvgDataUrl` clears
 * stale `compiledSvgDataUrl`, `svgWidth`, and `svgHeight` so the Host recompiles.
 * @param widgetType - target widget type identifier.
 * @param baseSpec - current widget specification object.
 * @param patch - partial patch fields from `stage_patch.spec_patch`.
 * @returns merged JSON specification object.
 */
export declare function mergeWidgetSpecPatch(widgetType: string, baseSpec: Readonly<Record<string, JsonValue>>, patch: Readonly<Record<string, JsonValue>>): Record<string, JsonValue>;
/**
 * Produce concise human-readable widget context lines for Q&A anchors (`qa-context.ts`).
 * @param widgetType - widget type identifier.
 * @param rawSpec - current widget specification object.
 * @param refId - optional focused item id (node id, event id, card id, or turn id).
 * @returns concise descriptive lines summarizing the widget state.
 */
export declare function summarizeWidgetForQa(widgetType: string, rawSpec: Readonly<Record<string, JsonValue>>, refId?: string): readonly string[];
/** Structured parameters for {@link formatWidgetActionSummary}. */
export type WidgetActionSummaryInput = {
    readonly kind: 'whiteboard_full';
    readonly learnerStrokes: number;
    readonly aiStrokes: number;
} | {
    readonly kind: 'whiteboard_crop';
    readonly width: number;
    readonly height: number;
    readonly x: number;
    readonly y: number;
} | {
    readonly kind: 'mindmap_select';
    readonly label: string;
    readonly nodeId: string;
} | {
    readonly kind: 'mindmap_fill';
    readonly nodeId: string;
    readonly label: string;
} | {
    readonly kind: 'timeline_order';
    readonly correct: number;
    readonly total: number;
    readonly titles: readonly string[];
} | {
    readonly kind: 'practice_summary';
    readonly mastered: number;
    readonly total: number;
    readonly review: number;
} | {
    readonly kind: 'roleplay_reply';
    readonly learnerName: string;
    readonly text: string;
};
/**
 * Format a canonical model-facing action summary string for a Client -> Host {@link WidgetActionEvent}.
 * Kept in the shared protocol layer so browser UI components contain only locale-owned product copy.
 * @param input - structured action facts.
 * @returns canonical English summary line sent to the tutor model.
 */
export declare function formatWidgetActionSummary(input: WidgetActionSummaryInput): string;
