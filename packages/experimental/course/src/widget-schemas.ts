/**
 * Host-side strict Zod v4 schemas and patch validators for Wave 1 declarative
 * Micro-Widgets (`whiteboard`, `mindmap`, `timeline`, `practice_cards`, `roleplay_stage`, `tikz_diagram`).
 * Kept Host-only so the browser Client bundle never pulls in Zod runtime overhead.
 * @module @deepseek-ai/dsh-course/widget-schemas
 */

import { z } from 'zod'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { CourseError } from './errors.ts'
import { validateSafeMediaUrl } from './validators.ts'
import {
  TIKZ_ALLOWED_LIBRARIES,
  isCourseWave1WidgetType,
  mergeWidgetSpecPatch,
  type CourseWidgetType,
} from './widget-protocol.ts'

/** Advisory compact byte budget encouraging concise declarative widget specs. */
export const WIDGET_SPEC_ADVISORY_MAX_BYTES = 2048

const nonEmptyText = z.string().trim().min(1)

const whiteboardPointSchema = z.tuple([z.number(), z.number()])

const whiteboardStrokeSchema = z.object({
  id: nonEmptyText,
  kind: z.enum(['path', 'line', 'arrow', 'rect', 'ellipse', 'text']),
  points: z.array(whiteboardPointSchema).max(500).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  x2: z.number().optional(),
  y2: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  text: z.string().max(400).optional(),
  color: z.string().trim().min(1).max(40).optional(),
  strokeWidth: z.number().min(0.5).max(40).optional(),
  opacity: z.number().min(0.05).max(1).optional(),
  step: z.number().int().min(1).optional(),
  label: z.string().max(120).optional(),
}).strict()

/** Strict Zod v4 schema for `whiteboard` widget specs. */
export const whiteboardSpecSchema = z.object({
  width: z.number().int().min(240).max(2000).optional(),
  height: z.number().int().min(180).max(1600).optional(),
  grid: z.enum(['none', 'dots', 'square', 'rule-of-thirds', 'perspective', 'calligraphy']).optional(),
  background: z.enum(['light', 'dark', 'paper']).optional(),
  referenceImageUrl: z.string().trim().min(1).optional(),
  referenceOpacity: z.number().min(0.05).max(1).optional(),
  prompt: z.string().max(600).optional(),
  strokes: z.array(whiteboardStrokeSchema).max(200).optional(),
  activeStep: z.number().int().min(0).optional(),
  allowDrawing: z.boolean().optional(),
}).strict()

const mindmapNodeSchema = z.object({
  id: nonEmptyText,
  label: nonEmptyText,
  parentId: z.string().trim().min(1).nullable().optional(),
  summary: z.string().max(500).optional(),
  color: z.string().trim().min(1).max(40).optional(),
  badge: z.string().trim().min(1).max(40).optional(),
  collapsed: z.boolean().optional(),
  missing: z.boolean().optional(),
  hint: z.string().max(300).optional(),
}).strict()

const mindmapEdgeSchema = z.object({
  id: nonEmptyText.optional(),
  from: nonEmptyText,
  to: nonEmptyText,
  label: z.string().max(120).optional(),
  dashed: z.boolean().optional(),
}).strict()

/** Strict Zod v4 schema for `mindmap` widget specs. */
export const mindmapSpecSchema = z.object({
  rootId: nonEmptyText,
  layout: z.enum(['tree-right', 'tree-down', 'radial']).optional(),
  nodes: z.array(mindmapNodeSchema).min(1).max(120),
  edges: z.array(mindmapEdgeSchema).max(160).optional(),
  activeNodeId: nonEmptyText.optional(),
  highlightedPath: z.array(nonEmptyText).max(64).optional(),
}).strict()

const timelineTrackSchema = z.object({
  id: nonEmptyText,
  label: nonEmptyText,
  color: z.string().trim().min(1).max(40).optional(),
}).strict()

const timelineEraSchema = z.object({
  id: nonEmptyText,
  label: nonEmptyText,
  range: z.string().max(80).optional(),
}).strict()

const timelineEventSchema = z.object({
  id: nonEmptyText,
  date: nonEmptyText,
  title: nonEmptyText,
  summary: nonEmptyText,
  detail: z.string().max(1200).optional(),
  trackId: nonEmptyText.optional(),
  eraId: nonEmptyText.optional(),
  tags: z.array(nonEmptyText).max(12).optional(),
  order: z.number().int().optional(),
}).strict()

const timelineCausalLinkSchema = z.object({
  fromId: nonEmptyText,
  toId: nonEmptyText,
  label: z.string().max(120).optional(),
}).strict()

/** Strict Zod v4 schema for `timeline` widget specs. */
export const timelineSpecSchema = z.object({
  orientation: z.enum(['horizontal', 'vertical']).optional(),
  tracks: z.array(timelineTrackSchema).max(8).optional(),
  eras: z.array(timelineEraSchema).max(16).optional(),
  events: z.array(timelineEventSchema).min(1).max(80),
  causalLinks: z.array(timelineCausalLinkSchema).max(80).optional(),
  activeEventId: nonEmptyText.optional(),
  quizMode: z.enum(['explore', 'sort']).optional(),
}).strict()

const flashcardSchema = z.object({
  id: nonEmptyText,
  kind: z.literal('flashcard'),
  front: nonEmptyText,
  back: nonEmptyText,
  reading: z.string().max(240).optional(),
  hint: z.string().max(300).optional(),
  tags: z.array(nonEmptyText).max(10).optional(),
}).strict()

const dragSortSchema = z.object({
  id: nonEmptyText,
  kind: z.literal('drag_sort'),
  prompt: nonEmptyText,
  items: z.array(z.object({ id: nonEmptyText, label: nonEmptyText }).strict()).min(2).max(12),
  correctOrder: z.array(nonEmptyText).min(2).max(12),
  hint: z.string().max(300).optional(),
  explanation: z.string().max(600).optional(),
}).strict()

const matchingSchema = z.object({
  id: nonEmptyText,
  kind: z.literal('matching'),
  prompt: nonEmptyText,
  pairs: z.array(z.object({ id: nonEmptyText, left: nonEmptyText, right: nonEmptyText }).strict()).min(2).max(10),
  hint: z.string().max(300).optional(),
  explanation: z.string().max(600).optional(),
}).strict()

const categorizeSchema = z.object({
  id: nonEmptyText,
  kind: z.literal('categorize'),
  prompt: nonEmptyText,
  buckets: z.array(z.object({ id: nonEmptyText, label: nonEmptyText }).strict()).min(2).max(6),
  items: z.array(z.object({ id: nonEmptyText, label: nonEmptyText, bucketId: nonEmptyText }).strict()).min(1).max(24),
  hint: z.string().max(300).optional(),
  explanation: z.string().max(600).optional(),
}).strict()

const clozeBlankSchema = z.object({
  id: nonEmptyText,
  answer: nonEmptyText,
  accepted: z.array(nonEmptyText).max(12).optional(),
  placeholder: z.string().max(80).optional(),
}).strict()

const matrixRowSchema = z.object({
  id: nonEmptyText,
  label: nonEmptyText,
  cells: z.array(z.string()).min(1).max(8),
  blankCols: z.array(z.number().int().min(0)).max(8).optional(),
}).strict()

const clozeMatrixSchema = z.object({
  id: nonEmptyText,
  kind: z.literal('cloze_matrix'),
  prompt: nonEmptyText,
  template: z.string().min(1).optional(),
  blanks: z.array(clozeBlankSchema).max(20).optional(),
  columns: z.array(nonEmptyText).max(8).optional(),
  rows: z.array(matrixRowSchema).max(12).optional(),
  hint: z.string().max(300).optional(),
  explanation: z.string().max(600).optional(),
}).strict().refine(
  data => data.template !== undefined || (data.rows !== undefined && data.rows.length > 0),
  { message: 'cloze_matrix card requires either template or non-empty rows' },
)

const practiceCardSchema = z.discriminatedUnion('kind', [
  flashcardSchema,
  dragSortSchema,
  matchingSchema,
  categorizeSchema,
  clozeMatrixSchema,
])

/** Strict Zod v4 schema for `practice_cards` widget specs. */
export const practiceCardsSpecSchema = z.object({
  deckTitle: z.string().max(160).optional(),
  prompt: z.string().max(500).optional(),
  activeCardId: nonEmptyText.optional(),
  revealCardId: nonEmptyText.optional(),
  cards: z.array(practiceCardSchema).min(1).max(40),
}).strict()

const roleplayRoleSchema = z.object({
  name: nonEmptyText,
  role: nonEmptyText,
  avatarLabel: z.string().max(8).optional(),
  goal: z.string().max(300).optional(),
  persona: z.string().max(300).optional(),
}).strict()

const roleplayTurnSchema = z.object({
  id: nonEmptyText,
  speaker: z.enum(['partner', 'learner', 'narrator']),
  text: nonEmptyText,
  translation: z.string().max(600).optional(),
  reading: z.string().max(600).optional(),
  feedback: z.string().max(600).optional(),
  highlight: z.boolean().optional(),
}).strict()

const roleplayPhraseSchema = z.object({
  phrase: nonEmptyText,
  reading: z.string().max(240).optional(),
  meaning: nonEmptyText,
  usage: z.string().max(300).optional(),
}).strict()

const roleplayObjectiveSchema = z.object({
  id: nonEmptyText,
  label: nonEmptyText,
  done: z.boolean().optional(),
}).strict()

/** Strict Zod v4 schema for `roleplay_stage` widget specs. */
export const roleplaySpecSchema = z.object({
  sceneTitle: nonEmptyText,
  setting: z.string().max(500),
  backdropStyle: z.enum(['cafe', 'office', 'airport', 'clinic', 'stage', 'study', 'custom']).optional(),
  backdropImageUrl: z.string().trim().min(1).optional(),
  learnerRole: roleplayRoleSchema,
  partnerRole: roleplayRoleSchema,
  turns: z.array(roleplayTurnSchema).max(120),
  hideTranslations: z.boolean().optional(),
  phrasebook: z.array(roleplayPhraseSchema).max(30).optional(),
  objectives: z.array(roleplayObjectiveSchema).max(12).optional(),
  suggestedReplies: z.array(nonEmptyText).max(8).optional(),
}).strict()

const tikzAnnotationSchema = z.object({
  id: nonEmptyText,
  label: nonEmptyText.max(160),
  coordinate: z.string().max(80).optional(),
  equation: z.string().max(300).optional(),
  note: z.string().max(500).optional(),
}).strict()

/** Strict Zod v4 schema for `tikz_diagram` widget specs. */
export const tikzDiagramSpecSchema = z.object({
  tikzCode: nonEmptyText.max(32768),
  libraries: z.array(z.enum(TIKZ_ALLOWED_LIBRARIES)).max(20).optional(),
  usePgfplots: z.boolean().optional(),
  borderPt: z.number().min(0).max(48).optional(),
  caption: z.string().max(600).optional(),
  equations: z.array(nonEmptyText.max(600)).max(12).optional(),
  annotations: z.array(tikzAnnotationSchema).max(24).optional(),
  highlightAnnotationId: nonEmptyText.optional(),
  compiledSvgDataUrl: z.string().regex(/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/).optional(),
  svgWidth: z.number().positive().optional(),
  svgHeight: z.number().positive().optional(),
  renderStatus: z.enum(['compiled', 'source-only', 'error']).optional(),
  renderNotice: z.string().max(1000).optional(),
  usedCtex: z.boolean().optional(),
}).strict()

const WAVE1_SCHEMAS: Readonly<Record<CourseWidgetType, z.ZodType>> = {
  whiteboard: whiteboardSpecSchema,
  mindmap: mindmapSpecSchema,
  timeline: timelineSpecSchema,
  practice_cards: practiceCardsSpecSchema,
  roleplay_stage: roleplaySpecSchema,
  tikz_diagram: tikzDiagramSpecSchema,
}

function formatZodIssue(issue: { readonly path: readonly PropertyKey[]; readonly message: string }): string {
  const path = issue.path.map(String).join('.') || 'spec'
  return `${path}: ${issue.message}`
}

/**
 * Strictly validate a widget specification on the Host when `widgetType` is one of
 * the Wave 1 built-in micro-widgets. Unknown future widget types pass through as valid
 * JSON objects so Wave 2 or custom plugins remain forward-compatible.
 * @param widgetType - declared widget type identifier.
 * @param rawSpec - declarative JSON specification object.
 * @returns validated specification record.
 * @throws {CourseError} with code `COURSE_INVALID_INPUT` when validation fails.
 */
export function validateWidgetSpec(
  widgetType: string,
  rawSpec: Readonly<Record<string, JsonValue>>,
): Record<string, JsonValue> {
  if (!isCourseWave1WidgetType(widgetType)) {
    return { ...rawSpec }
  }
  const schema = WAVE1_SCHEMAS[widgetType]
  const parsed = schema.safeParse(rawSpec)
  if (!parsed.success) {
    const details = parsed.error.issues.slice(0, 4).map(formatZodIssue).join('; ')
    throw new CourseError(
      `invalid "${widgetType}" widget spec: ${details}`,
      'COURSE_INVALID_INPUT',
    )
  }

  // Enforce safe media URLs on image fields.
  if (widgetType === 'whiteboard' && typeof rawSpec['referenceImageUrl'] === 'string') {
    validateSafeMediaUrl(rawSpec['referenceImageUrl'], 'spec.referenceImageUrl')
  }
  if (widgetType === 'roleplay_stage' && typeof rawSpec['backdropImageUrl'] === 'string') {
    validateSafeMediaUrl(rawSpec['backdropImageUrl'], 'spec.backdropImageUrl')
  }

  // Cross-field referential sanity for mindmap rootId.
  if (widgetType === 'mindmap') {
    const { rootId, nodes } = mindmapSpecSchema.parse(rawSpec)
    if (!nodes.some(node => node.id === rootId)) {
      throw new CourseError(
        `invalid "mindmap" widget spec: rootId "${rootId}" does not match any entry in nodes`,
        'COURSE_INVALID_INPUT',
      )
    }
  }

  return { ...rawSpec }
}

/**
 * Merge a `stage_patch` `specPatch` into an existing widget spec and validate the result.
 * @param widgetType - widget type identifier.
 * @param existingSpec - prior committed widget spec.
 * @param specPatch - incoming partial patch fields.
 * @returns merged and validated specification record.
 */
export function applyAndValidateWidgetPatch(
  widgetType: string,
  existingSpec: Readonly<Record<string, JsonValue>>,
  specPatch: Readonly<Record<string, JsonValue>>,
): Record<string, JsonValue> {
  const merged = mergeWidgetSpecPatch(widgetType, existingSpec, specPatch)
  return validateWidgetSpec(widgetType, merged)
}
