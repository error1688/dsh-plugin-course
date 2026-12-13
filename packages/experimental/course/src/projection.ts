/**
 * Session projection for `@deepseek-ai/dsh-course`, folding committed
 * `plugin:course/state` records into the authoritative per-Session view.
 * @module @deepseek-ai/dsh-course/projection
 */

import { z } from 'zod'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { isJsonValue, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type {
  CodeFileState,
  CompactCodeFileState,
  CompactCourseState,
  CompactSimStageState,
  CompactStageModule,
  CompactStageSceneState,
  CourseRecordPayload,
  CourseState,
  SimStageState,
  StageModule,
  StageSceneState,
} from './types.ts'

/** Plugin record type written to the Session log after every committed transition. */
export const COURSE_STATE_RECORD = 'plugin:course/state' as const

const sessionIdSchema = z.string().min(1).transform(value => SessionId(value))
const coursePhaseSchema = z.enum(['IDLE', 'PLANNING', 'TEACHING', 'PAUSED_QA', 'CHECKPOINT', 'COMPLETED'])
const coursePaneSchema = z.enum(['math', 'code', 'sim'])
const verifiedArtifactKindSchema = z.enum([
  'math', 'code', 'sim', 'canvas', 'lab', 'studio', 'source', 'widget', 'general',
])
const courseStartModeSchema = z.enum(['planned', 'instant'])
const pedagogyModeSchema = z.enum([
  'lecture', 'socratic', 'workshop', 'feynman', 'roleplay', 'podcast', 'deep_read', 'drill',
])
const beatSpeakerSchema = z.enum(['host', 'cohost', 'character_a', 'character_b'])
const courseSteeringSignalSchema = z.enum(['slower', 'faster', 'analogy', 'hands_on'])
const courseSteeringEntrySchema = z.object({
  signal: courseSteeringSignalSchema,
  atBeatIndex: z.number().int().nonnegative(),
  note: z.string().optional(),
}).strict()
const labModeSchema = z.enum(['observe', 'editable', 'fill-blank', 'diff'])
const simRendererSchema = z.enum(['canvas', 'svg', 'html', 'webgl', 'audio'])
const simAspectRatioSchema = z.enum(['16:9', '4:3', '1:1', 'auto', 'full'])
const stageLayoutSchema = z.enum(['focus', 'split-horizontal', 'split-vertical', 'gallery'])
const stageModuleKindSchema = z.enum(['canvas', 'lab', 'widget', 'studio', 'source'])
const sourceKindSchema = z.enum(['document', 'image', 'web'])
const simParamValueSchema = z.union([z.number(), z.boolean(), z.string()])

const verifiedArtifactSchema = z.object({
  kind: verifiedArtifactKindSchema,
  label: z.string(),
  summary: z.string().optional(),
}).strict()

const courseOutlineChapterSchema = z.object({
  chapterId: z.string(),
  title: z.string(),
  summary: z.string().optional(),
  estimatedBeats: z.number().int().positive().optional(),
  included: z.boolean(),
}).strict()

const courseOutlineSchema = z.object({
  courseId: z.string(),
  title: z.string(),
  topic: z.string(),
  targetLevel: z.string().optional(),
  beatsCount: z.number().int().positive(),
  verifiedArtifacts: z.array(verifiedArtifactSchema),
  chapters: z.array(courseOutlineChapterSchema).optional(),
}).strict()

const mathStepSchema = z.object({
  stepId: z.string(),
  beatId: z.string(),
  latex: z.string(),
  label: z.string().optional(),
  displayMode: z.boolean(),
  derivedFrom: z.array(z.string()),
}).strict()

const mathBoardStateSchema = z.object({
  steps: z.array(mathStepSchema),
  highlightedStepId: z.string().nullable(),
}).strict()

const codeRunOutputSchema = z.object({
  command: z.string().optional(),
  stdout: z.string(),
  stderr: z.string(),
  exit_code: z.number().int(),
}).strict()

const codeFileStateSchema = z.object({
  filePath: z.string(),
  language: z.string(),
  content: z.string(),
  revision: z.number().int().nonnegative(),
  highlightLines: z.array(z.number().int().positive()),
  lastAnnotations: z.array(z.object({ line: z.number().int().positive(), text: z.string() }).strict()),
  runOutput: codeRunOutputSchema.nullable(),
  mode: labModeSchema.optional(),
  previousContent: z.string().optional(),
  starterContent: z.string().optional(),
  runnable: z.boolean().optional(),
  localPath: z.string().optional(),
}).strict()

const codeStageStateSchema = z.object({
  activeFilePath: z.string().nullable(),
  files: z.record(z.string(), codeFileStateSchema),
}).strict()

const simPresetOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  values: z.record(z.string(), simParamValueSchema),
}).strict()

const simControlSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('slider'),
    name: z.string(),
    label: z.string(),
    unit: z.string().optional(),
    min: z.number(),
    max: z.number(),
    step: z.number(),
    default_value: z.number(),
  }).strict(),
  z.object({
    kind: z.literal('toggle'),
    name: z.string(),
    label: z.string(),
    default_value: z.boolean(),
  }).strict(),
  z.object({
    kind: z.literal('select'),
    name: z.string(),
    label: z.string(),
    options: z.array(z.string()),
    default_value: z.string(),
  }).strict(),
  z.object({
    kind: z.literal('button'),
    name: z.string(),
    label: z.string(),
    default_value: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    kind: z.literal('preset'),
    name: z.string(),
    label: z.string(),
    presets: z.array(simPresetOptionSchema),
    default_value: z.string(),
  }).strict(),
  z.object({
    kind: z.literal('xy_pad'),
    name: z.string(),
    label: z.string(),
    min_x: z.number(),
    max_x: z.number(),
    min_y: z.number(),
    max_y: z.number(),
    default_value: z.string(),
  }).strict(),
  z.object({
    kind: z.literal('text'),
    name: z.string(),
    label: z.string(),
    placeholder: z.string().optional(),
    max_length: z.number().int().positive().optional(),
    default_value: z.string(),
  }).strict(),
  z.object({
    kind: z.literal('color'),
    name: z.string(),
    label: z.string(),
    default_value: z.string(),
  }).strict(),
])

const simReferenceImageSchema = z.object({
  id: z.string(),
  label: z.string(),
  dataUrl: z.string(),
}).strict()

const simStageStateSchema = z.object({
  simId: z.string(),
  beatId: z.string(),
  title: z.string(),
  renderer: simRendererSchema,
  htmlBundle: z.string(),
  controls: z.array(simControlSchema),
  params: z.record(z.string(), simParamValueSchema),
  autoPlay: z.boolean(),
  aspectRatio: simAspectRatioSchema,
  scrollable: z.boolean().optional(),
  referenceImages: z.array(simReferenceImageSchema).optional(),
  mountRevision: z.number().int().positive(),
}).strict()

const annotatedTermSchema = z.object({
  term: z.string(),
  reading: z.string().optional(),
  tag: z.string().optional(),
  note: z.string(),
}).strict()

const annotatedBlockSchema = z.object({
  blockId: z.string(),
  kind: z.enum(['heading', 'prose', 'comparison', 'callout', 'quote', 'media']),
  title: z.string().optional(),
  content: z.string(),
  parallelContent: z.string().optional(),
  parallelLabel: z.string().optional(),
  badge: z.string().optional(),
  imageUrl: z.string().optional(),
  imageAlt: z.string().optional(),
  annotations: z.array(annotatedTermSchema).optional(),
}).strict()

const canvasStageModuleSchema = z.object({
  kind: z.literal('canvas'),
  moduleId: z.string(),
  beatId: z.string(),
  title: z.string(),
  subtitle: z.string().optional(),
  markdown: z.string().optional(),
  blocks: z.array(annotatedBlockSchema),
  highlightedBlockId: z.string().nullable(),
  revision: z.number().int().positive(),
}).strict()

const labStageModuleSchema = z.object({
  kind: z.literal('lab'),
  moduleId: z.string(),
  beatId: z.string(),
  title: z.string(),
  activeFilePath: z.string().nullable(),
  files: z.record(z.string(), codeFileStateSchema),
  mode: labModeSchema,
  runnable: z.boolean(),
  revision: z.number().int().positive(),
}).strict()

const studioStageModuleSchema = z.object({
  kind: z.literal('studio'),
  moduleId: z.string(),
  beatId: z.string(),
  title: z.string(),
  sim: simStageStateSchema,
  revision: z.number().int().positive(),
}).strict()

const sourceStageModuleSchema = z.object({
  kind: z.literal('source'),
  moduleId: z.string(),
  beatId: z.string(),
  title: z.string(),
  sourceKind: sourceKindSchema,
  uri: z.string(),
  previewImageUrl: z.string().optional(),
  page: z.number().int().positive().optional(),
  totalPages: z.number().int().positive().optional(),
  excerpt: z.string().optional(),
  caption: z.string().optional(),
  revision: z.number().int().positive(),
}).strict()

const jsonValueSchema: z.ZodType<JsonValue> = z.custom<JsonValue>(
  value => isJsonValue(value),
  { message: 'value must be lossless JSON' },
)

const widgetStageModuleSchema = z.object({
  kind: z.literal('widget'),
  moduleId: z.string(),
  beatId: z.string(),
  title: z.string(),
  widgetType: z.string(),
  spec: z.record(z.string(), jsonValueSchema),
  revision: z.number().int().positive(),
}).strict()

const stageModuleSchema = z.discriminatedUnion('kind', [
  canvasStageModuleSchema,
  labStageModuleSchema,
  studioStageModuleSchema,
  sourceStageModuleSchema,
  widgetStageModuleSchema,
])

const stageSceneStateSchema = z.object({
  layout: stageLayoutSchema,
  activeModuleIds: z.array(z.string()),
  moduleOrder: z.array(z.string()),
  modules: z.record(z.string(), stageModuleSchema),
}).strict()

const beatSyncTargetSchema = z.object({
  pane: coursePaneSchema,
  mathStepId: z.string().optional(),
  codeLines: z.array(z.number().int().positive()).optional(),
  simId: z.string().optional(),
  moduleId: z.string().optional(),
  blockId: z.string().optional(),
}).strict()

const beatEntrySchema = z.object({
  beatId: z.string(),
  beatSeq: z.number().int().positive(),
  spokenScript: z.string(),
  syncTarget: beatSyncTargetSchema.optional(),
  speechRate: z.number(),
  pauseAfterMs: z.number().int().nonnegative(),
  prefetchHint: z.string().optional(),
  speaker: beatSpeakerSchema.optional(),
}).strict()

const courseBeatFrameSchema = z.object({
  beatSeq: z.number().int().positive(),
  beatId: z.string(),
  spokenScript: z.string(),
  speechRate: z.number(),
  pauseAfterMs: z.number().int().nonnegative(),
  activePane: coursePaneSchema,
  mathStepIds: z.array(z.string()),
  highlightedMathStepId: z.string().nullable(),
  codeActiveFilePath: z.string().nullable(),
  codeFileRevisions: z.record(z.string(), z.number().int().nonnegative()),
  codeHighlightLines: z.array(z.number().int().positive()),
  simId: z.string().nullable(),
  simMountRevision: z.number().int().positive().nullable(),
  simParams: z.record(z.string(), simParamValueSchema),
  syncTarget: beatSyncTargetSchema.optional(),
  stageLayout: stageLayoutSchema.optional(),
  activeModuleIds: z.array(z.string()).optional(),
  moduleRevisions: z.record(z.string(), z.number().int().positive()).optional(),
  highlightedBlocks: z.record(z.string(), z.string().nullable()).optional(),
  speaker: beatSpeakerSchema.optional(),
}).strict()

const checkpointOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
}).strict()

const checkpointAnchorSchema = z.object({
  pane: coursePaneSchema,
  refId: z.string().optional(),
}).strict()

const activeCheckpointSchema = z.object({
  checkpointId: z.string(),
  beatId: z.string(),
  kind: z.enum(['single_choice', 'short_answer', 'predict_sim']),
  question: z.string(),
  spokenPrompt: z.string().optional(),
  options: z.array(checkpointOptionSchema).optional(),
  anchor: checkpointAnchorSchema.optional(),
  allowSkip: z.boolean(),
  hints: z.array(z.string()).max(3).optional(),
}).strict()

const settledCheckpointSchema = z.object({
  checkpointId: z.string(),
  beatId: z.string(),
  status: z.enum(['submitted', 'skipped']),
  answer: z.string().optional(),
  elapsedMs: z.number().nonnegative().optional(),
  skipReason: z.string().optional(),
}).strict()

const qaAnchorSchema = z.object({
  pane: coursePaneSchema,
  refId: z.string().optional(),
  excerpt: z.string().optional(),
  lines: z.array(z.number().int().positive()).optional(),
  moduleId: z.string().optional(),
  moduleKind: stageModuleKindSchema.optional(),
}).strict()

const resumeCursorSchema = z.object({
  returnState: z.enum(['TEACHING', 'CHECKPOINT', 'COMPLETED']),
  beatId: z.string().nullable(),
  activePane: coursePaneSchema,
  mathStepId: z.string().nullable(),
  codeFilePath: z.string().nullable(),
  codeRevision: z.number().int().nonnegative().nullable(),
  simParams: z.record(z.string(), simParamValueSchema),
  audioOffsetMs: z.number().nonnegative(),
}).strict()

const qaAnswerStatusSchema = z.enum(['idle', 'streaming', 'completed', 'error'])

const activeQaStateSchema = z.object({
  qaSessionId: sessionIdSchema,
  anchor: qaAnchorSchema,
  question: z.string().optional(),
  serializedContext: z.string().optional(),
  answerStatus: qaAnswerStatusSchema.default('idle'),
  answerText: z.string().optional(),
  resumeCursor: resumeCursorSchema,
}).strict()

const courseStateBaseFields = {
  phase: coursePhaseSchema,
  planningTopic: z.string().nullable(),
  planningGoal: z.string().nullable(),
  planningTargetLevel: z.string().nullable(),
  planningBeatsCount: z.number().int().positive().nullable().optional(),
  planningArtifacts: z.array(verifiedArtifactSchema).optional(),
  planningChapters: z.array(courseOutlineChapterSchema).optional(),
  startMode: courseStartModeSchema.optional(),
  pedagogyMode: pedagogyModeSchema.optional(),
  steeringHistory: z.array(courseSteeringEntrySchema).optional(),
  outline: courseOutlineSchema.nullable(),
  activePane: coursePaneSchema,
  math: mathBoardStateSchema,
  beats: z.array(beatEntrySchema),
  beatFrames: z.array(courseBeatFrameSchema).default([]),
  activeCheckpoint: activeCheckpointSchema.nullable(),
  settledCheckpoints: z.array(settledCheckpointSchema),
  activeQa: activeQaStateSchema.nullable(),
  lastSummary: z.string().nullable(),
  unspokenVisualCount: z.number().int().nonnegative().optional(),
}

/** Zod schema validating persisted and projected `CourseState` values. */
export const courseStateSchema: z.ZodType<CourseState> = z.object({
  ...courseStateBaseFields,
  code: codeStageStateSchema,
  sim: simStageStateSchema.nullable(),
  stage: stageSceneStateSchema.optional(),
}).strict()

const courseEventTypeSchema = z.enum([
  'START_PLANNING',
  'START_INSTANT_TEACHING',
  'PROPOSE_OUTLINE_CHAPTERS',
  'UPDATE_OUTLINE_CHAPTERS',
  'REPORT_PLANNING_PROGRESS',
  'COMMIT_OUTLINE',
  'STAGE_MUTATION',
  'SPEAK_BEAT',
  'ENTER_CHECKPOINT',
  'SUBMIT_CHECKPOINT',
  'SKIP_CHECKPOINT',
  'RAISE_HAND',
  'UPDATE_QA_STATUS',
  'RESUME_FROM_QA',
  'WIDGET_USER_ACTION',
  'SET_PEDAGOGY_MODE',
  'STEER_COURSE',
  'COMPLETE_COURSE',
  'ABORT_COURSE',
])

const compactCodeFileStateSchema = z.object({
  filePath: z.string(),
  language: z.string(),
  content: z.string().nullable(),
  revision: z.number().int().nonnegative(),
  highlightLines: z.array(z.number().int().positive()),
  lastAnnotations: z.array(z.object({ line: z.number().int().positive(), text: z.string() }).strict()),
  runOutput: codeRunOutputSchema.nullable(),
  mode: labModeSchema.optional(),
  previousContent: z.string().optional(),
  starterContent: z.string().optional(),
  runnable: z.boolean().optional(),
  localPath: z.string().optional(),
}).strict()

const compactCodeStageStateSchema = z.object({
  activeFilePath: z.string().nullable(),
  files: z.record(z.string(), compactCodeFileStateSchema),
}).strict()

const compactSimStageStateSchema = z.object({
  simId: z.string(),
  beatId: z.string(),
  title: z.string(),
  renderer: simRendererSchema,
  htmlBundle: z.string().nullable(),
  controls: z.array(simControlSchema),
  params: z.record(z.string(), simParamValueSchema),
  autoPlay: z.boolean(),
  aspectRatio: simAspectRatioSchema,
  scrollable: z.boolean().optional(),
  referenceImages: z.array(simReferenceImageSchema).optional(),
  mountRevision: z.number().int().positive(),
}).strict()

const compactCanvasStageModuleSchema = z.object({
  kind: z.literal('canvas'),
  moduleId: z.string(),
  beatId: z.string(),
  title: z.string(),
  subtitle: z.string().optional(),
  markdown: z.string().nullable().optional(),
  blocks: z.array(annotatedBlockSchema),
  highlightedBlockId: z.string().nullable(),
  revision: z.number().int().positive(),
}).strict()

const compactLabStageModuleSchema = z.object({
  kind: z.literal('lab'),
  moduleId: z.string(),
  beatId: z.string(),
  title: z.string(),
  activeFilePath: z.string().nullable(),
  files: z.record(z.string(), compactCodeFileStateSchema),
  mode: labModeSchema,
  runnable: z.boolean(),
  revision: z.number().int().positive(),
}).strict()

const compactStudioStageModuleSchema = z.object({
  kind: z.literal('studio'),
  moduleId: z.string(),
  beatId: z.string(),
  title: z.string(),
  sim: compactSimStageStateSchema,
  revision: z.number().int().positive(),
}).strict()

const compactStageModuleSchema = z.discriminatedUnion('kind', [
  compactCanvasStageModuleSchema,
  compactLabStageModuleSchema,
  compactStudioStageModuleSchema,
  sourceStageModuleSchema,
  widgetStageModuleSchema,
])

const compactStageSceneStateSchema = z.object({
  layout: stageLayoutSchema,
  activeModuleIds: z.array(z.string()),
  moduleOrder: z.array(z.string()),
  modules: z.record(z.string(), compactStageModuleSchema),
}).strict()

const compactCourseStateSchema: z.ZodType<CompactCourseState> = z.object({
  ...courseStateBaseFields,
  code: compactCodeStageStateSchema,
  sim: compactSimStageStateSchema.nullable(),
  stage: compactStageSceneStateSchema.optional(),
}).strict()

/** Zod schema validating one committed `plugin:course/state` record payload (v1 full or v2 deduplicated). */
export const courseRecordSchema: z.ZodType<CourseRecordPayload> = z.discriminatedUnion('version', [
  z.object({
    version: z.literal(1),
    eventType: courseEventTypeSchema,
    state: courseStateSchema,
  }).strict(),
  z.object({
    version: z.literal(2),
    eventType: courseEventTypeSchema,
    state: compactCourseStateSchema,
  }).strict(),
])

/**
 * Deduplicate unchanged heavy fields (`sim.htmlBundle` and unchanged `code.files[*].content`)
 * against the prior committed state before appending a `plugin:course/state` v2 record.
 * @param previous - previously committed course state, or `null` for the first record.
 * @param next - new post-transition course state.
 * @returns compact course state safe to re-hydrate in {@link createCourseProjection}.
 */
export function compactCourseStateForRecord(
  previous: CourseState | null,
  next: CourseState,
): CompactCourseState {
  const compactFiles: Record<string, CompactCodeFileState> = {}
  for (const [path, file] of Object.entries(next.code.files)) {
    const prevFile = previous?.code.files[path]
    const unchangedContent = prevFile !== undefined
      && prevFile.revision === file.revision
      && prevFile.content === file.content
    compactFiles[path] = unchangedContent ? { ...file, content: null } : file
  }

  let compactSim: CompactSimStageState | null = null
  if (next.sim !== null) {
    const prevSim = previous?.sim ?? null
    const unchangedBundle = prevSim !== null
      && prevSim.simId === next.sim.simId
      && prevSim.mountRevision === next.sim.mountRevision
      && prevSim.htmlBundle === next.sim.htmlBundle
    compactSim = unchangedBundle ? { ...next.sim, htmlBundle: null } : next.sim
  }

  let compactStage: CompactStageSceneState | undefined
  if (next.stage !== undefined) {
    const compactModules: Record<string, CompactStageModule> = {}
    for (const [modId, mod] of Object.entries(next.stage.modules)) {
      const prevMod = previous?.stage?.modules[modId]
      if (mod.kind === 'canvas') {
        const unchangedMarkdown = prevMod?.kind === 'canvas'
          && prevMod.revision === mod.revision
          && prevMod.markdown !== undefined
          && prevMod.markdown === mod.markdown
        compactModules[modId] = unchangedMarkdown ? { ...mod, markdown: null } : mod
      } else if (mod.kind === 'lab') {
        const labFiles: Record<string, CompactCodeFileState> = {}
        for (const [filePath, file] of Object.entries(mod.files)) {
          const prevLabFile = prevMod?.kind === 'lab' ? prevMod.files[filePath] : undefined
          const unchanged = prevLabFile !== undefined
            && prevLabFile.revision === file.revision
            && prevLabFile.content === file.content
          labFiles[filePath] = unchanged ? { ...file, content: null } : file
        }
        compactModules[modId] = { ...mod, files: labFiles }
      } else if (mod.kind === 'studio') {
        const prevStudioSim = prevMod?.kind === 'studio' ? prevMod.sim : undefined
        const unchangedBundle = prevStudioSim !== undefined
          && prevStudioSim.simId === mod.sim.simId
          && prevStudioSim.mountRevision === mod.sim.mountRevision
          && prevStudioSim.htmlBundle === mod.sim.htmlBundle
        compactModules[modId] = {
          ...mod,
          sim: unchangedBundle ? { ...mod.sim, htmlBundle: null } : mod.sim,
        }
      } else {
        compactModules[modId] = mod
      }
    }
    compactStage = {
      layout: next.stage.layout,
      activeModuleIds: next.stage.activeModuleIds,
      moduleOrder: next.stage.moduleOrder,
      modules: compactModules,
    }
  }

  return {
    ...next,
    code: {
      activeFilePath: next.code.activeFilePath,
      files: compactFiles,
    },
    sim: compactSim,
    ...(compactStage === undefined ? {} : { stage: compactStage }),
  }
}

function hydrateCompactStage(
  previous: CourseState | null,
  compactStage: CompactStageSceneState,
): StageSceneState | null {
  const modules: Record<string, StageModule> = {}
  for (const [modId, mod] of Object.entries(compactStage.modules)) {
    const prevMod = previous?.stage?.modules[modId]
    if (mod.kind === 'canvas') {
      const { markdown, ...canvasRest } = mod
      if (markdown === null) {
        if (prevMod?.kind !== 'canvas' || prevMod.markdown === undefined) return null
        modules[modId] = { ...canvasRest, markdown: prevMod.markdown }
      } else {
        modules[modId] = {
          ...canvasRest,
          ...(markdown === undefined ? {} : { markdown }),
        }
      }
    } else if (mod.kind === 'lab') {
      const files: Record<string, CodeFileState> = {}
      for (const [filePath, file] of Object.entries(mod.files)) {
        if (file.content !== null) {
          files[filePath] = { ...file, content: file.content }
          continue
        }
        const prevFile = prevMod?.kind === 'lab' ? prevMod.files[filePath] : undefined
        if (prevFile === undefined || prevFile.revision !== file.revision) return null
        files[filePath] = { ...file, content: prevFile.content }
      }
      modules[modId] = { ...mod, files }
    } else if (mod.kind === 'studio') {
      if (mod.sim.htmlBundle !== null) {
        modules[modId] = { ...mod, sim: { ...mod.sim, htmlBundle: mod.sim.htmlBundle } }
      } else {
        const prevSim = prevMod?.kind === 'studio' ? prevMod.sim : undefined
        if (
          prevSim === undefined
          || prevSim.simId !== mod.sim.simId
          || prevSim.mountRevision !== mod.sim.mountRevision
        ) {
          return null
        }
        modules[modId] = { ...mod, sim: { ...mod.sim, htmlBundle: prevSim.htmlBundle } }
      }
    } else {
      modules[modId] = mod
    }
  }
  return {
    layout: compactStage.layout,
    activeModuleIds: compactStage.activeModuleIds,
    moduleOrder: compactStage.moduleOrder,
    modules,
  }
}

function hydrateCompactCourseState(
  previous: CourseState | null,
  compact: CompactCourseState,
): CourseState | null {
  const files: Record<string, CodeFileState> = {}
  for (const [path, file] of Object.entries(compact.code.files)) {
    if (file.content !== null) {
      files[path] = { ...file, content: file.content }
      continue
    }
    const prevFile = previous?.code.files[path]
    if (prevFile === undefined || prevFile.revision !== file.revision) {
      return null
    }
    files[path] = { ...file, content: prevFile.content }
  }

  let sim: SimStageState | null = null
  if (compact.sim !== null) {
    if (compact.sim.htmlBundle !== null) {
      sim = { ...compact.sim, htmlBundle: compact.sim.htmlBundle }
    } else {
      const prevSim = previous?.sim ?? null
      if (
        prevSim === null
        || prevSim.simId !== compact.sim.simId
        || prevSim.mountRevision !== compact.sim.mountRevision
      ) {
        return null
      }
      sim = { ...compact.sim, htmlBundle: prevSim.htmlBundle }
    }
  }

  let hydratedStage: StageSceneState | undefined
  if (compact.stage !== undefined) {
    const resolved = hydrateCompactStage(previous, compact.stage)
    if (resolved === null) return null
    hydratedStage = resolved
  }

  const { stage: _compactStage, ...compactRest } = compact
  return {
    ...compactRest,
    code: {
      activeFilePath: compact.code.activeFilePath,
      files,
    },
    sim,
    ...(hydratedStage === undefined ? {} : { stage: hydratedStage }),
  }
}

type CourseProjection = ProjectionDefinition<'course', CourseState | null>

/**
 * Create the `course` Session projection definition registered on `ctx.sessionProjections`.
 * A forked child session clears live QA/checkpoint locks at its inherited cut so Q&A branches
 * remain read-only snapshots of the parent stage without inheriting the parent's pause lock.
 * @returns complete projection definition with client wire view excluded from Session summaries.
 */
export function createCourseProjection(): CourseProjection & {
  wire: NonNullable<CourseProjection['wire']>
} {
  return {
    key: 'course',
    stateVersion: 1,
    stateSchema: courseStateSchema.nullable(),
    wire: {
      viewSchema: courseStateSchema.nullable(),
      view: state => state,
      summary: false,
    },
    init: (_header: SessionHeader): CourseState | null => null,
    apply: (state: CourseState | null, event: SessionEvent): CourseState | null => {
      if (event.type === 'session/end-seed' && event.data.inherited === true) {
        if (state === null) return null
        return {
          ...state,
          phase: 'IDLE',
          activeCheckpoint: null,
          activeQa: null,
        }
      }
      const record = pluginRecordOf(event)
      if (record?.type !== COURSE_STATE_RECORD) return state
      const parsed = courseRecordSchema.safeParse(record.data)
      if (!parsed.success) return state
      if (parsed.data.version === 1) return parsed.data.state
      return hydrateCompactCourseState(state, parsed.data.state) ?? state
    },
  }
}
