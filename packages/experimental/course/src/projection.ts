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
import type { CourseRecordPayload, CourseState } from './types.ts'

/** Plugin record type written to the Session log after every committed transition. */
export const COURSE_STATE_RECORD = 'plugin:course/state' as const

const sessionIdSchema = z.string().min(1).transform(value => SessionId(value))
const coursePhaseSchema = z.enum(['IDLE', 'PLANNING', 'TEACHING', 'PAUSED_QA', 'CHECKPOINT'])
const coursePaneSchema = z.enum(['math', 'code', 'sim'])
const simParamValueSchema = z.union([z.number(), z.boolean(), z.string()])

const verifiedArtifactSchema = z.object({
  kind: coursePaneSchema,
  label: z.string(),
  summary: z.string().optional(),
}).strict()

const courseOutlineSchema = z.object({
  courseId: z.string(),
  title: z.string(),
  topic: z.string(),
  targetLevel: z.string().optional(),
  beatsCount: z.number().int().positive(),
  verifiedArtifacts: z.array(verifiedArtifactSchema),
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
}).strict()

const codeStageStateSchema = z.object({
  activeFilePath: z.string().nullable(),
  files: z.record(z.string(), codeFileStateSchema),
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
])

const simStageStateSchema = z.object({
  simId: z.string(),
  beatId: z.string(),
  title: z.string(),
  renderer: z.enum(['canvas', 'svg']),
  htmlBundle: z.string(),
  controls: z.array(simControlSchema),
  params: z.record(z.string(), simParamValueSchema),
  autoPlay: z.boolean(),
  aspectRatio: z.enum(['16:9', '4:3', '1:1']),
  mountRevision: z.number().int().positive(),
}).strict()

const beatSyncTargetSchema = z.object({
  pane: coursePaneSchema,
  mathStepId: z.string().optional(),
  codeLines: z.array(z.number().int().positive()).optional(),
  simId: z.string().optional(),
}).strict()

const beatEntrySchema = z.object({
  beatId: z.string(),
  beatSeq: z.number().int().positive(),
  spokenScript: z.string(),
  syncTarget: beatSyncTargetSchema.optional(),
  speechRate: z.number(),
  pauseAfterMs: z.number().int().nonnegative(),
  prefetchHint: z.string().optional(),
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
}).strict()

const resumeCursorSchema = z.object({
  returnState: z.enum(['TEACHING', 'CHECKPOINT']),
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

/** Zod schema validating persisted and projected `CourseState` values. */
export const courseStateSchema: z.ZodType<CourseState> = z.object({
  phase: coursePhaseSchema,
  planningTopic: z.string().nullable(),
  planningGoal: z.string().nullable(),
  planningTargetLevel: z.string().nullable(),
  planningBeatsCount: z.number().int().positive().nullable().optional(),
  outline: courseOutlineSchema.nullable(),
  activePane: coursePaneSchema,
  math: mathBoardStateSchema,
  code: codeStageStateSchema,
  sim: simStageStateSchema.nullable(),
  beats: z.array(beatEntrySchema),
  beatFrames: z.array(courseBeatFrameSchema).default([]),
  activeCheckpoint: activeCheckpointSchema.nullable(),
  settledCheckpoints: z.array(settledCheckpointSchema),
  activeQa: activeQaStateSchema.nullable(),
  lastSummary: z.string().nullable(),
}).strict()

const courseEventTypeSchema = z.enum([
  'START_PLANNING',
  'COMMIT_OUTLINE',
  'STAGE_MUTATION',
  'SPEAK_BEAT',
  'ENTER_CHECKPOINT',
  'SUBMIT_CHECKPOINT',
  'SKIP_CHECKPOINT',
  'RAISE_HAND',
  'UPDATE_QA_STATUS',
  'RESUME_FROM_QA',
  'COMPLETE_COURSE',
  'ABORT_COURSE',
])

/** Zod schema validating one committed `plugin:course/state` record payload. */
export const courseRecordSchema: z.ZodType<CourseRecordPayload> = z.object({
  version: z.literal(1),
  eventType: courseEventTypeSchema,
  state: courseStateSchema,
}).strict()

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
      return parsed.data.state
    },
  }
}
