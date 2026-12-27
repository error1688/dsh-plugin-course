/**
 * Shared declarative Micro-Widget protocol, Wave 1 widget specifications,
 * zero-dependency runtime parsers, incremental `stage_patch` mergers, and
 * standardized Client -> Host `WidgetActionEvent` contracts.
 * Zero Node, DOM, Zod, or Cordis dependencies so Host and Client bundles stay pure.
 * @module @deepseek-ai/dsh-course/widget-protocol
 */

import type { JsonValue } from '@deepseek-ai/dsh-util-values'

type JsonRecord = Readonly<Record<string, JsonValue>>

/** Wave 1 built-in declarative micro-widget identifiers. */
export const COURSE_WAVE1_WIDGET_TYPES = [
  'whiteboard',
  'mindmap',
  'timeline',
  'practice_cards',
  'roleplay_stage',
  'tikz_diagram',
] as const

/** Union of built-in Wave 1 micro-widget identifiers. */
export type CourseWidgetType = (typeof COURSE_WAVE1_WIDGET_TYPES)[number]

/** Maximum UTF-8 byte length for a base64-encoded widget snapshot image (4 MiB). */
export const WIDGET_SNAPSHOT_MAX_BYTES = 4 * 1024 * 1024

/** Supported image MIME types for vision-channel widget snapshots. */
export type WidgetSnapshotMediaType = 'image/png' | 'image/jpeg' | 'image/webp'

/** Supported Client -> Host interactive widget actions. */
export type WidgetActionType =
  | 'whiteboard_submit_snapshot'
  | 'mindmap_select_node'
  | 'mindmap_fill_node'
  | 'timeline_submit_order'
  | 'practice_submit_result'
  | 'roleplay_send_reply'
  | 'widget_custom_action'

/** Cropped or full-canvas region coordinates on a whiteboard snapshot. */
export interface WidgetSnapshotRegion {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Encoded raster snapshot attached to a widget action for vision-model critique. */
export interface WidgetSnapshotImage {
  readonly mediaType: WidgetSnapshotMediaType
  readonly dataBase64: string
  readonly name?: string | undefined
  readonly region?: WidgetSnapshotRegion | undefined
}

/** Standardized interactive event emitted by any Micro-Widget back to Host and Tutor. */
export interface WidgetActionEvent {
  readonly moduleId: string
  readonly widgetType: string
  readonly actionType: WidgetActionType
  readonly summary: string
  readonly payload?: Readonly<Record<string, JsonValue>> | undefined
  readonly snapshotImage?: WidgetSnapshotImage | undefined
}

// ---------------------------------------------------------------------------
// 1. Whiteboard & Guided Tracing Canvas (`whiteboard`)
// ---------------------------------------------------------------------------

/** Auxiliary composition/practice grid overlay on a whiteboard. */
export type WhiteboardGridKind =
  | 'none'
  | 'dots'
  | 'square'
  | 'rule-of-thirds'
  | 'perspective'
  | 'calligraphy'

/** Background paper tone of a whiteboard. */
export type WhiteboardBackground = 'light' | 'dark' | 'paper'

/** Vector primitive kinds rendered in AI animated step playback. */
export type WhiteboardStrokeKind = 'path' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text'

/** One AI-authored vector annotation or stroke-order primitive on the whiteboard. */
export interface WhiteboardStroke {
  readonly id: string
  readonly kind: WhiteboardStrokeKind
  readonly points?: readonly (readonly [number, number])[] | undefined
  readonly x?: number | undefined
  readonly y?: number | undefined
  readonly x2?: number | undefined
  readonly y2?: number | undefined
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly text?: string | undefined
  readonly color?: string | undefined
  readonly strokeWidth?: number | undefined
  readonly opacity?: number | undefined
  readonly step?: number | undefined
  readonly label?: string | undefined
}

/** Declarative specification for the `whiteboard` widget. */
export interface WhiteboardWidgetSpec {
  readonly width: number
  readonly height: number
  readonly grid: WhiteboardGridKind
  readonly background: WhiteboardBackground
  readonly referenceImageUrl?: string | undefined
  readonly referenceOpacity: number
  readonly prompt?: string | undefined
  readonly strokes: readonly WhiteboardStroke[]
  readonly activeStep?: number | undefined
  readonly allowDrawing: boolean
}

// ---------------------------------------------------------------------------
// 2. Interactive Mindmap & Concept Graph (`mindmap`)
// ---------------------------------------------------------------------------

/** Structural layout mode for the mindmap renderer. */
export type MindmapLayout = 'tree-right' | 'tree-down' | 'radial'

/** One concept node in a mindmap hierarchy. */
export interface MindmapNode {
  readonly id: string
  readonly label: string
  readonly parentId?: string | null | undefined
  readonly summary?: string | undefined
  readonly color?: string | undefined
  readonly badge?: string | undefined
  readonly collapsed?: boolean | undefined
  readonly missing?: boolean | undefined
  readonly hint?: string | undefined
}

/** Optional cross-branch relation edge between two mindmap nodes. */
export interface MindmapEdge {
  readonly id?: string | undefined
  readonly from: string
  readonly to: string
  readonly label?: string | undefined
  readonly dashed?: boolean | undefined
}

/** Declarative specification for the `mindmap` widget. */
export interface MindmapWidgetSpec {
  readonly rootId: string
  readonly layout: MindmapLayout
  readonly nodes: readonly MindmapNode[]
  readonly edges: readonly MindmapEdge[]
  readonly activeNodeId?: string | undefined
  readonly highlightedPath: readonly string[]
}

// ---------------------------------------------------------------------------
// 3. Multi-Track Causal Timeline (`timeline`)
// ---------------------------------------------------------------------------

/** Parallel lane in a multi-track comparison timeline. */
export interface TimelineTrack {
  readonly id: string
  readonly label: string
  readonly color?: string | undefined
}

/** Era filter bucket in a timeline. */
export interface TimelineEra {
  readonly id: string
  readonly label: string
  readonly range?: string | undefined
}

/** One dated or ordered event card on a timeline. */
export interface TimelineEvent {
  readonly id: string
  readonly date: string
  readonly title: string
  readonly summary: string
  readonly detail?: string | undefined
  readonly trackId?: string | undefined
  readonly eraId?: string | undefined
  readonly tags?: readonly string[] | undefined
  readonly order?: number | undefined
}

/** Directed causal arrow between two timeline events. */
export interface TimelineCausalLink {
  readonly fromId: string
  readonly toId: string
  readonly label?: string | undefined
}

/** Declarative specification for the `timeline` widget. */
export interface TimelineWidgetSpec {
  readonly orientation: 'horizontal' | 'vertical'
  readonly tracks: readonly TimelineTrack[]
  readonly eras: readonly TimelineEra[]
  readonly events: readonly TimelineEvent[]
  readonly causalLinks: readonly TimelineCausalLink[]
  readonly activeEventId?: string | undefined
  readonly quizMode: 'explore' | 'sort'
}

// ---------------------------------------------------------------------------
// 4. Cognitive Practice Cards (`practice_cards`)
// ---------------------------------------------------------------------------

/** Flip flashcard with optional reading/IPA and hint. */
export interface FlashcardPracticeCard {
  readonly id: string
  readonly kind: 'flashcard'
  readonly front: string
  readonly back: string
  readonly reading?: string | undefined
  readonly hint?: string | undefined
  readonly tags?: readonly string[] | undefined
}

/** Reorderable sequence card (drag-sort or step buttons). */
export interface DragSortPracticeCard {
  readonly id: string
  readonly kind: 'drag_sort'
  readonly prompt: string
  readonly items: readonly { readonly id: string; readonly label: string }[]
  readonly correctOrder: readonly string[]
  readonly hint?: string | undefined
  readonly explanation?: string | undefined
}

/** Bidirectional term-to-meaning matching card. */
export interface MatchingPracticeCard {
  readonly id: string
  readonly kind: 'matching'
  readonly prompt: string
  readonly pairs: readonly { readonly id: string; readonly left: string; readonly right: string }[]
  readonly hint?: string | undefined
  readonly explanation?: string | undefined
}

/** Category bucket assignment card. */
export interface CategorizePracticeCard {
  readonly id: string
  readonly kind: 'categorize'
  readonly prompt: string
  readonly buckets: readonly { readonly id: string; readonly label: string }[]
  readonly items: readonly { readonly id: string; readonly label: string; readonly bucketId: string }[]
  readonly hint?: string | undefined
  readonly explanation?: string | undefined
}

/** Cloze fill-in-the-blank specification item. */
export interface ClozeBlankSpec {
  readonly id: string
  readonly answer: string
  readonly accepted?: readonly string[] | undefined
  readonly placeholder?: string | undefined
}

/** Comparison matrix row specification. */
export interface MatrixRowSpec {
  readonly id: string
  readonly label: string
  readonly cells: readonly string[]
  readonly blankCols?: readonly number[] | undefined
}

/** Combined cloze-passage and/or comparison-matrix fill-in card. */
export interface ClozeMatrixPracticeCard {
  readonly id: string
  readonly kind: 'cloze_matrix'
  readonly prompt: string
  readonly template?: string | undefined
  readonly blanks?: readonly ClozeBlankSpec[] | undefined
  readonly columns?: readonly string[] | undefined
  readonly rows?: readonly MatrixRowSpec[] | undefined
  readonly hint?: string | undefined
  readonly explanation?: string | undefined
}

/** Discriminated union of all five cognitive practice card variants. */
export type PracticeCard =
  | FlashcardPracticeCard
  | DragSortPracticeCard
  | MatchingPracticeCard
  | CategorizePracticeCard
  | ClozeMatrixPracticeCard

/** Declarative specification for the `practice_cards` widget. */
export interface PracticeCardsWidgetSpec {
  readonly deckTitle?: string | undefined
  readonly prompt?: string | undefined
  readonly activeCardId?: string | undefined
  readonly revealCardId?: string | undefined
  readonly cards: readonly PracticeCard[]
}

// ---------------------------------------------------------------------------
// 5. Roleplay Dialogue Theater (`roleplay_stage`)
// ---------------------------------------------------------------------------

/** Atmospheric backdrop theme for a roleplay scenario. */
export type RoleplayBackdropStyle =
  | 'cafe'
  | 'office'
  | 'airport'
  | 'clinic'
  | 'stage'
  | 'study'
  | 'custom'

/** Participant identity card in a roleplay scenario. */
export interface RoleplayRole {
  readonly name: string
  readonly role: string
  readonly avatarLabel?: string | undefined
  readonly goal?: string | undefined
  readonly persona?: string | undefined
}

/** One dialogue turn or stage direction in a roleplay transcript. */
export interface RoleplayTurn {
  readonly id: string
  readonly speaker: 'partner' | 'learner' | 'narrator'
  readonly text: string
  readonly translation?: string | undefined
  readonly reading?: string | undefined
  readonly feedback?: string | undefined
  readonly highlight?: boolean | undefined
}

/** Reusable idiom or expression card in the roleplay phrasebook drawer. */
export interface RoleplayPhrase {
  readonly phrase: string
  readonly reading?: string | undefined
  readonly meaning: string
  readonly usage?: string | undefined
}

/** One trackable communication goal in the roleplay checklist. */
export interface RoleplayObjective {
  readonly id: string
  readonly label: string
  readonly done: boolean
}

/** Declarative specification for the `roleplay_stage` widget. */
export interface RoleplayWidgetSpec {
  readonly sceneTitle: string
  readonly setting: string
  readonly backdropStyle: RoleplayBackdropStyle
  readonly backdropImageUrl?: string | undefined
  readonly learnerRole: RoleplayRole
  readonly partnerRole: RoleplayRole
  readonly turns: readonly RoleplayTurn[]
  readonly hideTranslations: boolean
  readonly phrasebook: readonly RoleplayPhrase[]
  readonly objectives: readonly RoleplayObjective[]
  readonly suggestedReplies: readonly string[]
}

// ---------------------------------------------------------------------------
// 6. LuaLaTeX / TikZ Vector Diagram (`tikz_diagram`)
// ---------------------------------------------------------------------------

/** Safe TikZ library identifiers permitted inside `\usetikzlibrary{...}`. */
export const TIKZ_ALLOWED_LIBRARIES = [
  'arrows.meta',
  'arrows',
  'calc',
  'angles',
  'quotes',
  'positioning',
  'decorations.markings',
  'decorations.pathreplacing',
  'decorations.pathmorphing',
  'patterns',
  'patterns.meta',
  'intersections',
  'shapes.geometric',
  'shapes.arrows',
  'shapes.misc',
  'backgrounds',
  'fit',
  'matrix',
  'trees',
  'graphs',
  'mindmap',
  'shadows',
  'bending',
  '3d',
  'babel',
  'math',
  'fpu',
  'spy',
  'circuits.ee.IEC',
  'circuits.logic.US',
  'automata',
  'petri',
  'datavisualization',
] as const

/** Union of allow-listed TikZ library identifiers. */
export type TikzAllowedLibrary = (typeof TIKZ_ALLOWED_LIBRARIES)[number]

/** Compilation outcome status for a `tikz_diagram` widget. */
export type TikzRenderStatus = 'compiled' | 'source-only' | 'error'

/** One coordinate or conceptual callout attached to a TikZ diagram. */
export interface TikzAnnotation {
  readonly id: string
  readonly label: string
  readonly coordinate?: string | undefined
  readonly equation?: string | undefined
  readonly note?: string | undefined
}

/** Declarative specification for the `tikz_diagram` widget. */
export interface TikzDiagramWidgetSpec {
  readonly tikzCode: string
  readonly libraries: readonly string[]
  readonly usePgfplots: boolean
  readonly borderPt: number
  readonly caption?: string | undefined
  readonly equations: readonly string[]
  readonly annotations: readonly TikzAnnotation[]
  readonly highlightAnnotationId?: string | undefined
  readonly compiledSvgDataUrl?: string | undefined
  readonly svgWidth?: number | undefined
  readonly svgHeight?: number | undefined
  readonly renderStatus: TikzRenderStatus
  readonly renderNotice?: string | undefined
  readonly usedCtex?: boolean | undefined
}

const TIKZ_ALLOWED_LIBRARY_SET: ReadonlySet<string> = new Set(TIKZ_ALLOWED_LIBRARIES)
const SVG_DATA_URL_PREFIX = 'data:image/svg+xml;base64,'

// ---------------------------------------------------------------------------
// Runtime type guards & zero-dependency parsers
// ---------------------------------------------------------------------------

/**
 * Check whether a widget type string is one of the built-in Wave 1 micro-widgets.
 * @param value - candidate widget type identifier.
 * @returns true when `value` is a built-in Wave 1 widget type.
 */
export function isCourseWave1WidgetType(value: string): value is CourseWidgetType {
  return (COURSE_WAVE1_WIDGET_TYPES as readonly string[]).includes(value)
}

function isJsonRecord(value: JsonValue | undefined): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readString(obj: JsonRecord, key: string): string | undefined {
  const value = obj[key]
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function readNumber(obj: JsonRecord, key: string): number | undefined {
  const value = obj[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function readBoolean(obj: JsonRecord, key: string): boolean | undefined {
  const value = obj[key]
  return typeof value === 'boolean' ? value : undefined
}

function readStringArray(obj: JsonRecord, key: string): readonly string[] {
  const raw = obj[key]
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  for (const item of raw) {
    if (typeof item === 'string' && item.trim().length > 0) result.push(item)
  }
  return result
}

function readPoints(value: JsonValue | undefined): readonly (readonly [number, number])[] | undefined {
  if (!Array.isArray(value)) return undefined
  const pts: [number, number][] = []
  for (const pair of value) {
    if (
      Array.isArray(pair)
      && pair.length >= 2
      && typeof pair[0] === 'number'
      && Number.isFinite(pair[0])
      && typeof pair[1] === 'number'
      && Number.isFinite(pair[1])
    ) {
      pts.push([pair[0], pair[1]])
    }
  }
  return pts.length > 0 ? pts : undefined
}

function parseWhiteboardStroke(raw: JsonValue, fallbackIndex: number): WhiteboardStroke | null {
  if (!isJsonRecord(raw)) return null
  const kindRaw = raw['kind']
  const kind: WhiteboardStrokeKind =
    kindRaw === 'path' || kindRaw === 'line' || kindRaw === 'arrow'
    || kindRaw === 'rect' || kindRaw === 'ellipse' || kindRaw === 'text'
      ? kindRaw
      : 'path'
  const id = readString(raw, 'id') ?? `stroke-${fallbackIndex + 1}`
  const points = readPoints(raw['points'])
  const x = readNumber(raw, 'x')
  const y = readNumber(raw, 'y')
  const x2 = readNumber(raw, 'x2')
  const y2 = readNumber(raw, 'y2')
  const width = readNumber(raw, 'width')
  const height = readNumber(raw, 'height')
  const text = readString(raw, 'text')
  const color = readString(raw, 'color')
  const strokeWidth = readNumber(raw, 'strokeWidth')
  const opacity = readNumber(raw, 'opacity')
  const step = readNumber(raw, 'step')
  const label = readString(raw, 'label')
  return {
    id,
    kind,
    ...(points === undefined ? {} : { points }),
    ...(x === undefined ? {} : { x }),
    ...(y === undefined ? {} : { y }),
    ...(x2 === undefined ? {} : { x2 }),
    ...(y2 === undefined ? {} : { y2 }),
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...(text === undefined ? {} : { text }),
    ...(color === undefined ? {} : { color }),
    ...(strokeWidth === undefined ? {} : { strokeWidth }),
    ...(opacity === undefined ? {} : { opacity }),
    ...(step === undefined ? {} : { step }),
    ...(label === undefined ? {} : { label }),
  }
}

/**
 * Parse a raw JSON object into a normalized {@link WhiteboardWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized whiteboard specification with safe defaults.
 */
export function parseWhiteboardSpec(raw: Readonly<Record<string, JsonValue>>): WhiteboardWidgetSpec {
  const width = Math.max(240, Math.min(2000, Math.round(readNumber(raw, 'width') ?? 800)))
  const height = Math.max(180, Math.min(1600, Math.round(readNumber(raw, 'height') ?? 480)))
  const gridRaw = raw['grid']
  const grid: WhiteboardGridKind =
    gridRaw === 'dots' || gridRaw === 'square' || gridRaw === 'rule-of-thirds'
    || gridRaw === 'perspective' || gridRaw === 'calligraphy' || gridRaw === 'none'
      ? gridRaw
      : 'dots'
  const bgRaw = raw['background']
  const background: WhiteboardBackground = bgRaw === 'dark' || bgRaw === 'paper' || bgRaw === 'light'
    ? bgRaw
    : 'light'
  const refOpacityRaw = readNumber(raw, 'referenceOpacity') ?? 0.35
  const referenceOpacity = Math.max(0.05, Math.min(1, refOpacityRaw))
  const rawStrokes = Array.isArray(raw['strokes']) ? raw['strokes'] : []
  const strokes: WhiteboardStroke[] = []
  for (let i = 0; i < rawStrokes.length; i += 1) {
    const parsed = parseWhiteboardStroke(rawStrokes[i] as JsonValue, i)
    if (parsed !== null) strokes.push(parsed)
  }
  const referenceImageUrl = readString(raw, 'referenceImageUrl')
  const prompt = readString(raw, 'prompt')
  const activeStep = readNumber(raw, 'activeStep')
  const allowDrawing = readBoolean(raw, 'allowDrawing') ?? true
  return {
    width,
    height,
    grid,
    background,
    ...(referenceImageUrl === undefined ? {} : { referenceImageUrl }),
    referenceOpacity,
    ...(prompt === undefined ? {} : { prompt }),
    strokes,
    ...(activeStep === undefined ? {} : { activeStep }),
    allowDrawing,
  }
}

/**
 * Parse a raw JSON object into a normalized {@link MindmapWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized mindmap specification.
 */
export function parseMindmapSpec(raw: Readonly<Record<string, JsonValue>>): MindmapWidgetSpec {
  const layoutRaw = raw['layout']
  const layout: MindmapLayout = layoutRaw === 'tree-down' || layoutRaw === 'radial' || layoutRaw === 'tree-right'
    ? layoutRaw
    : 'tree-right'
  const rawNodes = Array.isArray(raw['nodes']) ? raw['nodes'] : []
  const nodes: MindmapNode[] = []
  for (const item of rawNodes) {
    if (!isJsonRecord(item)) continue
    const id = readString(item, 'id')
    const label = readString(item, 'label')
    if (id === undefined || label === undefined) continue
    const parentRaw = item['parentId']
    const parentId = typeof parentRaw === 'string' && parentRaw.trim().length > 0 ? parentRaw : null
    const summary = readString(item, 'summary')
    const color = readString(item, 'color')
    const badge = readString(item, 'badge')
    const collapsed = readBoolean(item, 'collapsed')
    const missing = readBoolean(item, 'missing')
    const hint = readString(item, 'hint')
    nodes.push({
      id,
      label,
      parentId,
      ...(summary === undefined ? {} : { summary }),
      ...(color === undefined ? {} : { color }),
      ...(badge === undefined ? {} : { badge }),
      ...(collapsed === undefined ? {} : { collapsed }),
      ...(missing === undefined ? {} : { missing }),
      ...(hint === undefined ? {} : { hint }),
    })
  }
  const rawEdges = Array.isArray(raw['edges']) ? raw['edges'] : []
  const edges: MindmapEdge[] = []
  for (const item of rawEdges) {
    if (!isJsonRecord(item)) continue
    const from = readString(item, 'from')
    const to = readString(item, 'to')
    if (from === undefined || to === undefined) continue
    const id = readString(item, 'id')
    const label = readString(item, 'label')
    const dashed = readBoolean(item, 'dashed')
    edges.push({
      ...(id === undefined ? {} : { id }),
      from,
      to,
      ...(label === undefined ? {} : { label }),
      ...(dashed === undefined ? {} : { dashed }),
    })
  }
  const explicitRoot = readString(raw, 'rootId')
  const fallbackRoot = nodes.find(node => node.parentId === null || node.parentId === undefined)?.id ?? nodes[0]?.id ?? 'root'
  const rootId = explicitRoot !== undefined && nodes.some(node => node.id === explicitRoot)
    ? explicitRoot
    : fallbackRoot
  const activeNodeId = readString(raw, 'activeNodeId')
  const highlightedPath = readStringArray(raw, 'highlightedPath')
  return {
    rootId,
    layout,
    nodes,
    edges,
    ...(activeNodeId === undefined ? {} : { activeNodeId }),
    highlightedPath,
  }
}

/**
 * Parse a raw JSON object into a normalized {@link TimelineWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized timeline specification.
 */
export function parseTimelineSpec(raw: Readonly<Record<string, JsonValue>>): TimelineWidgetSpec {
  const orientation = raw['orientation'] === 'vertical' ? 'vertical' : 'horizontal'
  const quizMode = raw['quizMode'] === 'sort' ? 'sort' : 'explore'
  const tracks: TimelineTrack[] = []
  if (Array.isArray(raw['tracks'])) {
    for (const item of raw['tracks']) {
      if (!isJsonRecord(item)) continue
      const id = readString(item, 'id')
      const label = readString(item, 'label')
      if (id === undefined || label === undefined) continue
      const color = readString(item, 'color')
      tracks.push({ id, label, ...(color === undefined ? {} : { color }) })
    }
  }
  const eras: TimelineEra[] = []
  if (Array.isArray(raw['eras'])) {
    for (const item of raw['eras']) {
      if (!isJsonRecord(item)) continue
      const id = readString(item, 'id')
      const label = readString(item, 'label')
      if (id === undefined || label === undefined) continue
      const range = readString(item, 'range')
      eras.push({ id, label, ...(range === undefined ? {} : { range }) })
    }
  }
  const events: TimelineEvent[] = []
  if (Array.isArray(raw['events'])) {
    for (const item of raw['events']) {
      if (!isJsonRecord(item)) continue
      const id = readString(item, 'id')
      const date = readString(item, 'date')
      const title = readString(item, 'title')
      const summary = readString(item, 'summary') ?? title
      if (id === undefined || date === undefined || title === undefined || summary === undefined) continue
      const detail = readString(item, 'detail')
      const trackId = readString(item, 'trackId')
      const eraId = readString(item, 'eraId')
      const tags = readStringArray(item, 'tags')
      const order = readNumber(item, 'order')
      events.push({
        id,
        date,
        title,
        summary,
        ...(detail === undefined ? {} : { detail }),
        ...(trackId === undefined ? {} : { trackId }),
        ...(eraId === undefined ? {} : { eraId }),
        ...(tags.length === 0 ? {} : { tags }),
        ...(order === undefined ? {} : { order }),
      })
    }
  }
  const causalLinks: TimelineCausalLink[] = []
  if (Array.isArray(raw['causalLinks'])) {
    for (const item of raw['causalLinks']) {
      if (!isJsonRecord(item)) continue
      const fromId = readString(item, 'fromId')
      const toId = readString(item, 'toId')
      if (fromId === undefined || toId === undefined) continue
      const label = readString(item, 'label')
      causalLinks.push({ fromId, toId, ...(label === undefined ? {} : { label }) })
    }
  }
  const activeEventId = readString(raw, 'activeEventId')
  return {
    orientation,
    tracks,
    eras,
    events,
    causalLinks,
    ...(activeEventId === undefined ? {} : { activeEventId }),
    quizMode,
  }
}

function parsePracticeCard(item: JsonValue): PracticeCard | null {
  if (!isJsonRecord(item)) return null
  const id = readString(item, 'id')
  const kind = item['kind']
  if (id === undefined || typeof kind !== 'string') return null
  const hint = readString(item, 'hint')
  const explanation = readString(item, 'explanation')

  switch (kind) {
    case 'flashcard': {
      const front = readString(item, 'front')
      const back = readString(item, 'back')
      if (front === undefined || back === undefined) return null
      const reading = readString(item, 'reading')
      const tags = readStringArray(item, 'tags')
      return {
        id,
        kind: 'flashcard',
        front,
        back,
        ...(reading === undefined ? {} : { reading }),
        ...(hint === undefined ? {} : { hint }),
        ...(tags.length === 0 ? {} : { tags }),
      }
    }
    case 'drag_sort': {
      const prompt = readString(item, 'prompt')
      const rawItems = Array.isArray(item['items']) ? item['items'] : []
      const items: { readonly id: string; readonly label: string }[] = []
      for (const entry of rawItems) {
        if (!isJsonRecord(entry)) continue
        const itemId = readString(entry, 'id')
        const label = readString(entry, 'label')
        if (itemId !== undefined && label !== undefined) items.push({ id: itemId, label })
      }
      const correctOrder = readStringArray(item, 'correctOrder')
      if (prompt === undefined || items.length < 2) return null
      return {
        id,
        kind: 'drag_sort',
        prompt,
        items,
        correctOrder: correctOrder.length === items.length ? correctOrder : items.map(e => e.id),
        ...(hint === undefined ? {} : { hint }),
        ...(explanation === undefined ? {} : { explanation }),
      }
    }
    case 'matching': {
      const prompt = readString(item, 'prompt')
      const rawPairs = Array.isArray(item['pairs']) ? item['pairs'] : []
      const pairs: { readonly id: string; readonly left: string; readonly right: string }[] = []
      for (const entry of rawPairs) {
        if (!isJsonRecord(entry)) continue
        const pairId = readString(entry, 'id')
        const left = readString(entry, 'left')
        const right = readString(entry, 'right')
        if (pairId !== undefined && left !== undefined && right !== undefined) {
          pairs.push({ id: pairId, left, right })
        }
      }
      if (prompt === undefined || pairs.length < 2) return null
      return {
        id,
        kind: 'matching',
        prompt,
        pairs,
        ...(hint === undefined ? {} : { hint }),
        ...(explanation === undefined ? {} : { explanation }),
      }
    }
    case 'categorize': {
      const prompt = readString(item, 'prompt')
      const rawBuckets = Array.isArray(item['buckets']) ? item['buckets'] : []
      const buckets: { readonly id: string; readonly label: string }[] = []
      for (const entry of rawBuckets) {
        if (!isJsonRecord(entry)) continue
        const bId = readString(entry, 'id')
        const label = readString(entry, 'label')
        if (bId !== undefined && label !== undefined) buckets.push({ id: bId, label })
      }
      const rawItems = Array.isArray(item['items']) ? item['items'] : []
      const items: { readonly id: string; readonly label: string; readonly bucketId: string }[] = []
      for (const entry of rawItems) {
        if (!isJsonRecord(entry)) continue
        const iId = readString(entry, 'id')
        const label = readString(entry, 'label')
        const bucketId = readString(entry, 'bucketId')
        if (iId !== undefined && label !== undefined && bucketId !== undefined) {
          items.push({ id: iId, label, bucketId })
        }
      }
      if (prompt === undefined || buckets.length < 2 || items.length === 0) return null
      return {
        id,
        kind: 'categorize',
        prompt,
        buckets,
        items,
        ...(hint === undefined ? {} : { hint }),
        ...(explanation === undefined ? {} : { explanation }),
      }
    }
    case 'cloze_matrix': {
      const prompt = readString(item, 'prompt')
      if (prompt === undefined) return null
      const template = readString(item, 'template')
      const blanks: ClozeBlankSpec[] = []
      if (Array.isArray(item['blanks'])) {
        for (const entry of item['blanks']) {
          if (!isJsonRecord(entry)) continue
          const bId = readString(entry, 'id')
          const answer = readString(entry, 'answer')
          if (bId === undefined || answer === undefined) continue
          const accepted = readStringArray(entry, 'accepted')
          const placeholder = readString(entry, 'placeholder')
          blanks.push({
            id: bId,
            answer,
            ...(accepted.length === 0 ? {} : { accepted }),
            ...(placeholder === undefined ? {} : { placeholder }),
          })
        }
      }
      const columns = readStringArray(item, 'columns')
      const rows: MatrixRowSpec[] = []
      if (Array.isArray(item['rows'])) {
        for (const entry of item['rows']) {
          if (!isJsonRecord(entry)) continue
          const rId = readString(entry, 'id')
          const label = readString(entry, 'label')
          const rawCells = Array.isArray(entry['cells']) ? entry['cells'] : []
          const cells = rawCells.filter((cell): cell is string => typeof cell === 'string')
          if (rId === undefined || label === undefined || cells.length === 0) continue
          const rawBlankCols = Array.isArray(entry['blankCols']) ? entry['blankCols'] : []
          const blankCols = rawBlankCols.filter(
            (col): col is number => typeof col === 'number' && Number.isInteger(col) && col >= 0,
          )
          rows.push({
            id: rId,
            label,
            cells,
            ...(blankCols.length === 0 ? {} : { blankCols }),
          })
        }
      }
      if (template === undefined && rows.length === 0) return null
      return {
        id,
        kind: 'cloze_matrix',
        prompt,
        ...(template === undefined ? {} : { template }),
        ...(blanks.length === 0 ? {} : { blanks }),
        ...(columns.length === 0 ? {} : { columns }),
        ...(rows.length === 0 ? {} : { rows }),
        ...(hint === undefined ? {} : { hint }),
        ...(explanation === undefined ? {} : { explanation }),
      }
    }
    default:
      return null
  }
}

/**
 * Parse a raw JSON object into a normalized {@link PracticeCardsWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized practice cards deck specification.
 */
export function parsePracticeCardsSpec(raw: Readonly<Record<string, JsonValue>>): PracticeCardsWidgetSpec {
  const deckTitle = readString(raw, 'deckTitle')
  const prompt = readString(raw, 'prompt')
  const activeCardId = readString(raw, 'activeCardId')
  const revealCardId = readString(raw, 'revealCardId')
  const rawCards = Array.isArray(raw['cards']) ? raw['cards'] : []
  const cards: PracticeCard[] = []
  for (const item of rawCards) {
    const parsed = parsePracticeCard(item)
    if (parsed !== null) cards.push(parsed)
  }
  return {
    ...(deckTitle === undefined ? {} : { deckTitle }),
    ...(prompt === undefined ? {} : { prompt }),
    ...(activeCardId === undefined ? {} : { activeCardId }),
    ...(revealCardId === undefined ? {} : { revealCardId }),
    cards,
  }
}

function parseRoleplayRole(value: JsonValue | undefined, fallbackName: string, fallbackRole: string): RoleplayRole {
  if (!isJsonRecord(value)) {
    return { name: fallbackName, role: fallbackRole }
  }
  const name = readString(value, 'name') ?? fallbackName
  const role = readString(value, 'role') ?? fallbackRole
  const avatarLabel = readString(value, 'avatarLabel')
  const goal = readString(value, 'goal')
  const persona = readString(value, 'persona')
  return {
    name,
    role,
    ...(avatarLabel === undefined ? {} : { avatarLabel }),
    ...(goal === undefined ? {} : { goal }),
    ...(persona === undefined ? {} : { persona }),
  }
}

/**
 * Parse a raw JSON object into a normalized {@link RoleplayWidgetSpec}.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized roleplay theater specification.
 */
export function parseRoleplaySpec(raw: Readonly<Record<string, JsonValue>>): RoleplayWidgetSpec {
  const sceneTitle = readString(raw, 'sceneTitle') ?? 'Roleplay Scene'
  const setting = readString(raw, 'setting') ?? ''
  const bgRaw = raw['backdropStyle']
  const backdropStyle: RoleplayBackdropStyle =
    bgRaw === 'cafe' || bgRaw === 'office' || bgRaw === 'airport'
    || bgRaw === 'clinic' || bgRaw === 'stage' || bgRaw === 'study' || bgRaw === 'custom'
      ? bgRaw
      : 'stage'
  const backdropImageUrl = readString(raw, 'backdropImageUrl')
  const learnerRole = parseRoleplayRole(raw['learnerRole'], 'You', 'Learner')
  const partnerRole = parseRoleplayRole(raw['partnerRole'], 'Partner', 'Guide')
  const hideTranslations = readBoolean(raw, 'hideTranslations') ?? false

  const turns: RoleplayTurn[] = []
  if (Array.isArray(raw['turns'])) {
    for (let i = 0; i < raw['turns'].length; i += 1) {
      const entry = raw['turns'][i]
      if (!isJsonRecord(entry)) continue
      const text = readString(entry, 'text')
      if (text === undefined) continue
      const speakerRaw = entry['speaker']
      const speaker: RoleplayTurn['speaker'] =
        speakerRaw === 'learner' || speakerRaw === 'narrator' || speakerRaw === 'partner'
          ? speakerRaw
          : 'partner'
      const id = readString(entry, 'id') ?? `turn-${i + 1}`
      const translation = readString(entry, 'translation')
      const reading = readString(entry, 'reading')
      const feedback = readString(entry, 'feedback')
      const highlight = readBoolean(entry, 'highlight')
      turns.push({
        id,
        speaker,
        text,
        ...(translation === undefined ? {} : { translation }),
        ...(reading === undefined ? {} : { reading }),
        ...(feedback === undefined ? {} : { feedback }),
        ...(highlight === undefined ? {} : { highlight }),
      })
    }
  }

  const phrasebook: RoleplayPhrase[] = []
  if (Array.isArray(raw['phrasebook'])) {
    for (const entry of raw['phrasebook']) {
      if (!isJsonRecord(entry)) continue
      const phrase = readString(entry, 'phrase')
      const meaning = readString(entry, 'meaning')
      if (phrase === undefined || meaning === undefined) continue
      const reading = readString(entry, 'reading')
      const usage = readString(entry, 'usage')
      phrasebook.push({
        phrase,
        meaning,
        ...(reading === undefined ? {} : { reading }),
        ...(usage === undefined ? {} : { usage }),
      })
    }
  }

  const objectives: RoleplayObjective[] = []
  if (Array.isArray(raw['objectives'])) {
    for (let i = 0; i < raw['objectives'].length; i += 1) {
      const entry = raw['objectives'][i]
      if (!isJsonRecord(entry)) continue
      const label = readString(entry, 'label')
      if (label === undefined) continue
      const id = readString(entry, 'id') ?? `obj-${i + 1}`
      const done = readBoolean(entry, 'done') ?? false
      objectives.push({ id, label, done })
    }
  }

  const suggestedReplies = readStringArray(raw, 'suggestedReplies')

  return {
    sceneTitle,
    setting,
    backdropStyle,
    ...(backdropImageUrl === undefined ? {} : { backdropImageUrl }),
    learnerRole,
    partnerRole,
    turns,
    hideTranslations,
    phrasebook,
    objectives,
    suggestedReplies,
  }
}

/**
 * Parse a raw JSON object into a normalized {@link TikzDiagramWidgetSpec}.
 * Filters `libraries` against {@link TIKZ_ALLOWED_LIBRARIES}, clamps `borderPt`
 * to `[0, 48]` (default `6`), and accepts `compiledSvgDataUrl` only when it starts
 * with `data:image/svg+xml;base64,`.
 * @param raw - raw JSON specification stored on a widget stage module.
 * @returns normalized TikZ diagram specification.
 */
export function parseTikzDiagramSpec(raw: Readonly<Record<string, JsonValue>>): TikzDiagramWidgetSpec {
  const tikzCode = readString(raw, 'tikzCode') ?? ''
  const libraries: string[] = []
  for (const lib of readStringArray(raw, 'libraries')) {
    if (TIKZ_ALLOWED_LIBRARY_SET.has(lib) && !libraries.includes(lib)) libraries.push(lib)
  }
  const usePgfplots = readBoolean(raw, 'usePgfplots') ?? false
  const borderPt = Math.max(0, Math.min(48, readNumber(raw, 'borderPt') ?? 6))
  const caption = readString(raw, 'caption')
  const equations = readStringArray(raw, 'equations')
  const annotations: TikzAnnotation[] = []
  if (Array.isArray(raw['annotations'])) {
    for (const item of raw['annotations']) {
      if (!isJsonRecord(item)) continue
      const id = readString(item, 'id')
      const label = readString(item, 'label')
      if (id === undefined || label === undefined) continue
      const coordinate = readString(item, 'coordinate')
      const equation = readString(item, 'equation')
      const note = readString(item, 'note')
      annotations.push({
        id,
        label,
        ...(coordinate === undefined ? {} : { coordinate }),
        ...(equation === undefined ? {} : { equation }),
        ...(note === undefined ? {} : { note }),
      })
    }
  }
  const highlightAnnotationId = readString(raw, 'highlightAnnotationId')
  const rawSvgDataUrl = raw['compiledSvgDataUrl']
  const compiledSvgDataUrl =
    typeof rawSvgDataUrl === 'string' && rawSvgDataUrl.startsWith(SVG_DATA_URL_PREFIX)
      ? rawSvgDataUrl
      : undefined
  const rawSvgWidth = readNumber(raw, 'svgWidth')
  const svgWidth = rawSvgWidth !== undefined && rawSvgWidth > 0 ? rawSvgWidth : undefined
  const rawSvgHeight = readNumber(raw, 'svgHeight')
  const svgHeight = rawSvgHeight !== undefined && rawSvgHeight > 0 ? rawSvgHeight : undefined
  const statusRaw = raw['renderStatus']
  const renderStatus: TikzRenderStatus =
    statusRaw === 'compiled' || statusRaw === 'source-only' || statusRaw === 'error'
      ? statusRaw
      : compiledSvgDataUrl !== undefined ? 'compiled' : 'source-only'
  const renderNotice = readString(raw, 'renderNotice')
  const usedCtex = readBoolean(raw, 'usedCtex')
  return {
    tikzCode,
    libraries,
    usePgfplots,
    borderPt,
    ...(caption === undefined ? {} : { caption }),
    equations,
    annotations,
    ...(highlightAnnotationId === undefined ? {} : { highlightAnnotationId }),
    ...(compiledSvgDataUrl === undefined ? {} : { compiledSvgDataUrl }),
    ...(svgWidth === undefined ? {} : { svgWidth }),
    ...(svgHeight === undefined ? {} : { svgHeight }),
    renderStatus,
    ...(renderNotice === undefined ? {} : { renderNotice }),
    ...(usedCtex === undefined ? {} : { usedCtex }),
  }
}

// ---------------------------------------------------------------------------
// Incremental `stage_patch` spec merging
// ---------------------------------------------------------------------------

function upsertObjectListById(
  existing: JsonValue | undefined,
  incoming: readonly JsonValue[],
): JsonValue[] {
  const baseList = Array.isArray(existing) ? existing.slice() : []
  const indexById = new Map<string, { index: number; record: Record<string, JsonValue> }>()
  for (const [index, entry] of baseList.entries()) {
    if (isJsonRecord(entry)) {
      const id = readString(entry, 'id')
      if (id !== undefined) indexById.set(id, { index, record: entry })
    }
  }
  for (const item of incoming) {
    if (isJsonRecord(item)) {
      const id = readString(item, 'id')
      if (id !== undefined) {
        const existingEntry = indexById.get(id)
        if (existingEntry !== undefined) {
          const mergedItem = { ...existingEntry.record, ...item }
          baseList[existingEntry.index] = mergedItem
          indexById.set(id, { index: existingEntry.index, record: mergedItem })
          continue
        }
        indexById.set(id, { index: baseList.length, record: item })
      }
    }
    baseList.push(item)
  }
  return baseList
}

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
export function mergeWidgetSpecPatch(
  widgetType: string,
  baseSpec: Readonly<Record<string, JsonValue>>,
  patch: Readonly<Record<string, JsonValue>>,
): Record<string, JsonValue> {
  const merged: Record<string, JsonValue> = { ...baseSpec }
  for (const [key, value] of Object.entries(patch)) {
    if (
      key === 'appendStrokes'
      || key === 'upsertNodes'
      || key === 'upsertEdges'
      || key === 'upsertEvents'
      || key === 'upsertCausalLinks'
      || key === 'upsertTracks'
      || key === 'upsertEras'
      || key === 'upsertCards'
      || key === 'appendTurns'
      || key === 'updateObjectives'
      || key === 'upsertAnnotations'
    ) {
      continue
    }
    merged[key] = value
  }

  if (widgetType === 'whiteboard' && Array.isArray(patch['appendStrokes'])) {
    merged['strokes'] = upsertObjectListById(merged['strokes'], patch['appendStrokes'])
  }

  if (widgetType === 'mindmap') {
    if (Array.isArray(patch['upsertNodes'])) {
      merged['nodes'] = upsertObjectListById(merged['nodes'], patch['upsertNodes'])
    }
    if (Array.isArray(patch['upsertEdges'])) {
      const baseEdges = Array.isArray(merged['edges']) ? merged['edges'].slice() : []
      merged['edges'] = [...baseEdges, ...patch['upsertEdges']]
    }
  }

  if (widgetType === 'timeline') {
    if (Array.isArray(patch['upsertTracks'])) {
      merged['tracks'] = upsertObjectListById(merged['tracks'], patch['upsertTracks'])
    }
    if (Array.isArray(patch['upsertEras'])) {
      merged['eras'] = upsertObjectListById(merged['eras'], patch['upsertEras'])
    }
    if (Array.isArray(patch['upsertEvents'])) {
      merged['events'] = upsertObjectListById(merged['events'], patch['upsertEvents'])
    }
    if (Array.isArray(patch['upsertCausalLinks'])) {
      const baseLinks = Array.isArray(merged['causalLinks']) ? merged['causalLinks'].slice() : []
      merged['causalLinks'] = [...baseLinks, ...patch['upsertCausalLinks']]
    }
  }

  if (widgetType === 'practice_cards' && Array.isArray(patch['upsertCards'])) {
    merged['cards'] = upsertObjectListById(merged['cards'], patch['upsertCards'])
  }

  if (widgetType === 'roleplay_stage') {
    if (Array.isArray(patch['appendTurns'])) {
      merged['turns'] = upsertObjectListById(merged['turns'], patch['appendTurns'])
    }
    if (Array.isArray(patch['updateObjectives']) && Array.isArray(merged['objectives'])) {
      const updates = new Map<string, boolean>()
      for (const item of patch['updateObjectives']) {
        if (!isJsonRecord(item)) continue
        const id = readString(item, 'id')
        const done = readBoolean(item, 'done')
        if (id !== undefined && done !== undefined) updates.set(id, done)
      }
      merged['objectives'] = merged['objectives'].map((entry) => {
        if (!isJsonRecord(entry)) return entry
        const id = readString(entry, 'id')
        const nextDone = id === undefined ? undefined : updates.get(id)
        if (nextDone !== undefined) {
          return { ...entry, done: nextDone }
        }
        return entry
      })
    }
  }

  if (widgetType === 'tikz_diagram') {
    if (Array.isArray(patch['upsertAnnotations'])) {
      merged['annotations'] = upsertObjectListById(merged['annotations'], patch['upsertAnnotations'])
    }
    const sourceChanged =
      patch['tikzCode'] !== undefined
      || patch['libraries'] !== undefined
      || patch['usePgfplots'] !== undefined
      || patch['borderPt'] !== undefined
    if (sourceChanged && patch['compiledSvgDataUrl'] === undefined) {
      delete merged['compiledSvgDataUrl']
      delete merged['svgWidth']
      delete merged['svgHeight']
    }
  }

  return merged
}

/**
 * Produce concise human-readable widget context lines for Q&A anchors (`qa-context.ts`).
 * @param widgetType - widget type identifier.
 * @param rawSpec - current widget specification object.
 * @param refId - optional focused item id (node id, event id, card id, or turn id).
 * @returns concise descriptive lines summarizing the widget state.
 */
export function summarizeWidgetForQa(
  widgetType: string,
  rawSpec: Readonly<Record<string, JsonValue>>,
  refId?: string,
): readonly string[] {
  switch (widgetType) {
    case 'whiteboard': {
      const spec = parseWhiteboardSpec(rawSpec)
      return [
        `Whiteboard grid: ${spec.grid} (${spec.width}x${spec.height}), AI strokes: ${spec.strokes.length}${spec.activeStep === undefined ? '' : ` (step ${spec.activeStep})`}`,
        ...(spec.prompt ? [`Task prompt: ${spec.prompt}`] : []),
      ]
    }
    case 'mindmap': {
      const spec = parseMindmapSpec(rawSpec)
      const targetId = refId ?? spec.activeNodeId ?? spec.rootId
      const target = spec.nodes.find(node => node.id === targetId)
      return [
        `Mindmap nodes: ${spec.nodes.length}, layout: ${spec.layout}`,
        ...(target === undefined ? [] : [`Focused node: ${target.label}${target.summary ? ` — ${target.summary}` : ''}`]),
      ]
    }
    case 'timeline': {
      const spec = parseTimelineSpec(rawSpec)
      const targetId = refId ?? spec.activeEventId
      const target = targetId === undefined ? undefined : spec.events.find(ev => ev.id === targetId)
      return [
        `Timeline events: ${spec.events.length}, mode: ${spec.quizMode}${spec.tracks.length > 0 ? `, tracks: ${spec.tracks.map(t => t.label).join(' / ')}` : ''}`,
        ...(target === undefined ? [] : [`Focused event: [${target.date}] ${target.title} — ${target.summary}`]),
      ]
    }
    case 'practice_cards': {
      const spec = parsePracticeCardsSpec(rawSpec)
      const targetId = refId ?? spec.activeCardId ?? spec.cards[0]?.id
      const target = targetId === undefined ? undefined : spec.cards.find(card => card.id === targetId)
      const cardLine = target === undefined
        ? undefined
        : target.kind === 'flashcard'
          ? `Active card (${target.kind}): ${target.front}`
          : `Active card (${target.kind}): ${target.prompt}`
      return [
        `Practice deck: ${spec.cards.length} cards`,
        ...(cardLine === undefined ? [] : [cardLine]),
      ]
    }
    case 'roleplay_stage': {
      const spec = parseRoleplaySpec(rawSpec)
      const doneCount = spec.objectives.filter(obj => obj.done).length
      const latestTurn = refId === undefined
        ? spec.turns[spec.turns.length - 1]
        : (spec.turns.find(turn => turn.id === refId) ?? spec.turns[spec.turns.length - 1])
      return [
        `Roleplay scene: ${spec.sceneTitle} (${spec.learnerRole.name} <-> ${spec.partnerRole.name}; objectives ${doneCount}/${spec.objectives.length})`,
        ...(latestTurn === undefined ? [] : [`Focused line (${latestTurn.speaker}): ${latestTurn.text}`]),
      ]
    }
    case 'tikz_diagram': {
      const spec = parseTikzDiagramSpec(rawSpec)
      const target = refId === undefined ? undefined : spec.annotations.find(ann => ann.id === refId)
      return [
        `TikZ diagram (${spec.renderStatus}): ${spec.caption ?? `${spec.equations.length} equations, ${spec.annotations.length} callouts`}`,
        ...(target === undefined ? [] : [`Focused callout: ${target.label}${target.equation ? ` (${target.equation})` : ''}`]),
      ]
    }
    default:
      return [`Widget type: ${widgetType}`]
  }
}

/** Structured parameters for {@link formatWidgetActionSummary}. */
export type WidgetActionSummaryInput =
  | { readonly kind: 'whiteboard_full'; readonly learnerStrokes: number; readonly aiStrokes: number }
  | { readonly kind: 'whiteboard_crop'; readonly width: number; readonly height: number; readonly x: number; readonly y: number }
  | { readonly kind: 'mindmap_select'; readonly label: string; readonly nodeId: string }
  | { readonly kind: 'mindmap_fill'; readonly nodeId: string; readonly label: string }
  | { readonly kind: 'timeline_order'; readonly correct: number; readonly total: number; readonly titles: readonly string[] }
  | { readonly kind: 'practice_summary'; readonly mastered: number; readonly total: number; readonly review: number }
  | { readonly kind: 'roleplay_reply'; readonly learnerName: string; readonly text: string }

/**
 * Format a canonical model-facing action summary string for a Client -> Host {@link WidgetActionEvent}.
 * Kept in the shared protocol layer so browser UI components contain only locale-owned product copy.
 * @param input - structured action facts.
 * @returns canonical English summary line sent to the tutor model.
 */
export function formatWidgetActionSummary(input: WidgetActionSummaryInput): string {
  switch (input.kind) {
    case 'whiteboard_full':
      return `Submitted full whiteboard canvas (${input.learnerStrokes} learner strokes, ${input.aiStrokes} guide strokes)`
    case 'whiteboard_crop':
      return `Circled whiteboard region (${Math.round(input.width)}x${Math.round(input.height)} at ${Math.round(input.x)},${Math.round(input.y)}) for visual critique`
    case 'mindmap_select':
      return `Selected concept node "${input.label}" (${input.nodeId})`
    case 'mindmap_fill':
      return `Filled missing mindmap node "${input.nodeId}" with "${input.label}"`
    case 'timeline_order':
      return `Timeline ordering attempt: ${input.correct}/${input.total} correct (${input.titles.join(' -> ')})`
    case 'practice_summary':
      return `Practice deck progress: ${input.mastered}/${input.total} mastered, ${input.review} marked for review`
    case 'roleplay_reply':
      return `Roleplay reply from ${input.learnerName}: ${input.text}`
  }
}
