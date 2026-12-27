/**
 * Explicit deterministic state machine for `CourseService`.
 * @module @deepseek-ai/dsh-course/state-machine
 */

import { assertNever } from './assert-never.ts'
import { CourseError } from './errors.ts'
import { validateSimParamMap } from './sim-protocol.ts'
import type {
  ActiveCheckpoint,
  AnnotatedBlock,
  BeatEntry,
  CanvasStageModule,
  CodeFileState,
  CourseBeatFrame,
  CourseConfig,
  CourseEvent,
  CoursePane,
  CoursePhase,
  CourseState,
  CourseTransitionResult,
  LabStageModule,
  MathStep,
  ResumeCursor,
  SimStageState,
  SourceStageModule,
  StageModule,
  StageModuleKind,
  StageMutationEvent,
  StageSceneState,
  StudioStageModule,
  WidgetStageModule,
} from './types.ts'
import {
  applyCodeHunks,
  requireNonEmptyString,
  splitCodeLines,
  utf8ByteLength,
  validateAnnotatedBlocks,
  validateOutlineChapters,
  validateReferenceImages,
  validateSafeMediaUrl,
  validateSafeSourceUri,
  validateSimControls,
  validateSpokenScript,
} from './validators.ts'
import { applyAndValidateWidgetPatch, validateWidgetSpec } from './widget-schemas.ts'

/** Default configuration ceilings for course payloads when no override is configured. */
export const DEFAULT_COURSE_CONFIG: CourseConfig = {
  maxLatexBytes: 8 * 1024,
  maxCodeBytes: 256 * 1024,
  maxSimBundleBytes: 256 * 1024,
  maxSpokenScriptChars: 600,
  sttMaxWavBytes: 10 * 1024 * 1024,
  sttMaxDurationSeconds: 120,
  sttRateLimitMaxRequests: 20,
  sttRateLimitWindowMs: 60_000,
  labRunTimeoutMs: 10_000,
  labRunMaxOutputBytes: 32_768,
  widgetSnapshotMaxBytes: 1_500_000,
  coStudyDefaultTtlMinutes: 120,
  enableLegacyStemTools: true,
  customSkillsDir: '',
  latexCompileTimeoutMs: 15_000,
  maxTikzBytes: 32_768,
  maxLatexOutputBytes: 5_242_880,
  enableLatexCompiler: true,
}

/**
 * Authoritative transition table mapping `(currentPhase, eventType)` to allowed target phase(s).
 * Any pair absent from this table is an illegal transition and fails loud with `COURSE_INVALID_TRANSITION`.
 */
export const COURSE_TRANSITIONS: Readonly<
  Record<CoursePhase, Readonly<Partial<Record<CourseEvent['type'], readonly CoursePhase[]>>>>
> = {
  IDLE: {
    START_PLANNING: ['PLANNING'],
    START_INSTANT_TEACHING: ['TEACHING'],
  },
  PLANNING: {
    REPORT_PLANNING_PROGRESS: ['PLANNING'],
    PROPOSE_OUTLINE_CHAPTERS: ['PLANNING'],
    UPDATE_OUTLINE_CHAPTERS: ['PLANNING'],
    SET_PEDAGOGY_MODE: ['PLANNING'],
    COMMIT_OUTLINE: ['TEACHING'],
    ABORT_COURSE: ['IDLE'],
  },
  TEACHING: {
    STAGE_MUTATION: ['TEACHING'],
    SPEAK_BEAT: ['TEACHING'],
    ENTER_CHECKPOINT: ['CHECKPOINT'],
    RAISE_HAND: ['PAUSED_QA'],
    WIDGET_USER_ACTION: ['TEACHING'],
    SET_PEDAGOGY_MODE: ['TEACHING'],
    STEER_COURSE: ['TEACHING'],
    COMPLETE_COURSE: ['COMPLETED'],
    ABORT_COURSE: ['IDLE'],
  },
  CHECKPOINT: {
    SUBMIT_CHECKPOINT: ['TEACHING'],
    SKIP_CHECKPOINT: ['TEACHING'],
    RAISE_HAND: ['PAUSED_QA'],
    WIDGET_USER_ACTION: ['CHECKPOINT'],
    SET_PEDAGOGY_MODE: ['CHECKPOINT'],
    STEER_COURSE: ['CHECKPOINT'],
    ABORT_COURSE: ['IDLE'],
  },
  PAUSED_QA: {
    UPDATE_QA_STATUS: ['PAUSED_QA'],
    RESUME_FROM_QA: ['TEACHING', 'CHECKPOINT', 'COMPLETED'],
    ABORT_COURSE: ['IDLE'],
  },
  COMPLETED: {
    START_PLANNING: ['PLANNING'],
    START_INSTANT_TEACHING: ['TEACHING'],
    RAISE_HAND: ['PAUSED_QA'],
    WIDGET_USER_ACTION: ['COMPLETED'],
    SET_PEDAGOGY_MODE: ['COMPLETED'],
    STEER_COURSE: ['COMPLETED'],
    ABORT_COURSE: ['IDLE'],
  },
}

/**
 * Check whether an event type is admitted from the given course phase.
 * @param phase - current course phase.
 * @param eventType - incoming state-machine event discriminant.
 * @returns whether `(phase, eventType)` appears in {@link COURSE_TRANSITIONS}.
 */
export function canTransition(phase: CoursePhase, eventType: CourseEvent['type']): boolean {
  const targets = COURSE_TRANSITIONS[phase][eventType]
  return targets !== undefined && targets.length > 0
}

/**
 * Construct the initial empty `IDLE` course state.
 * @param lastSummary - optional summary preserved after a completed course.
 * @returns fresh immutable `CourseState` in `IDLE`.
 */
export function createInitialCourseState(lastSummary: string | null = null): CourseState {
  return {
    phase: 'IDLE',
    planningTopic: null,
    planningGoal: null,
    planningTargetLevel: null,
    planningBeatsCount: null,
    outline: null,
    activePane: 'math',
    math: { steps: [], highlightedStepId: null },
    code: { activeFilePath: null, files: {} },
    sim: null,
    beats: [],
    beatFrames: [],
    activeCheckpoint: null,
    settledCheckpoints: [],
    activeQa: null,
    lastSummary,
  }
}

/** Throw a diagnostic `COURSE_INVALID_TRANSITION` error listing allowed events for the current phase. */
function rejectTransition(phase: CoursePhase, eventType: CourseEvent['type']): never {
  const allowed = Object.keys(COURSE_TRANSITIONS[phase]).join(', ')
  throw new CourseError(
    `illegal course transition: event "${eventType}" is not allowed in phase "${phase}" (allowed: ${allowed})`,
    'COURSE_INVALID_TRANSITION',
  )
}

/** Normalize finite numbers so negative zero never enters durable JSON logs. */
function normalizeZero(value: number): number {
  return value === 0 ? 0 : value
}

/** Validate 1-based positive integer line arrays (optional upper bound). */
function normalizePositiveLines(
  lines: readonly number[] | undefined,
  field: string,
  maxLine?: number,
): readonly number[] {
  if (lines === undefined) return []
  const normalized: number[] = []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (line === undefined || !Number.isInteger(line) || line < 1) {
      throw new CourseError(`${field}[${index}] must be an integer >= 1`, 'COURSE_INVALID_INPUT')
    }
    if (maxLine !== undefined && line > maxLine) {
      throw new CourseError(
        `${field}[${index}] (${line}) exceeds file line count (${maxLine})`,
        'COURSE_INVALID_INPUT',
      )
    }
    normalized.push(line)
  }
  return [...new Set(normalized)].sort((left, right) => left - right)
}

/** Map a universal stage module kind onto its backward-compatible legacy pane anchor. */
function paneForModuleKind(kind: StageModuleKind): CoursePane {
  switch (kind) {
    case 'lab': return 'code'
    case 'studio': return 'sim'
    case 'canvas':
    case 'source':
    case 'widget':
      return 'math'
  }
}

function emptyStageScene(): StageSceneState {
  return {
    layout: 'focus',
    activeModuleIds: [],
    moduleOrder: [],
    modules: {},
  }
}

function requirePositiveInt(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new CourseError(`${field} must be an integer >= 1`, 'COURSE_INVALID_INPUT')
  }
  return value
}

/** Apply one visual stage mutation inside `TEACHING`. */
function applyStageMutation(
  state: CourseState,
  event: StageMutationEvent,
  config: CourseConfig,
): { state: CourseState; changedLines?: readonly number[]; bundleBytes?: number } {
  switch (event.tool) {
    case 'math_append_step': {
      const payload = event.payload
      const beatId = requireNonEmptyString(payload.beatId, 'beat_id')
      const stepId = requireNonEmptyString(payload.stepId, 'step_id')
      const latex = requireNonEmptyString(payload.latex, 'latex', config.maxLatexBytes)
      const baseSteps = payload.clearBoard === true ? [] : state.math.steps

      if (baseSteps.some(step => step.stepId === stepId)) {
        throw new CourseError(
          `math step "${stepId}" already exists on the current Math Board`,
          'COURSE_INVALID_INPUT',
        )
      }
      const existingIds = new Set(baseSteps.map(step => step.stepId))
      const derivedFrom: string[] = []
      for (const ref of payload.derivedFrom ?? []) {
        const normalizedRef = requireNonEmptyString(ref, 'derived_from[]')
        if (!existingIds.has(normalizedRef)) {
          throw new CourseError(
            `derived_from references unknown math step "${normalizedRef}"`,
            'COURSE_INVALID_INPUT',
          )
        }
        derivedFrom.push(normalizedRef)
      }
      const step: MathStep = {
        stepId,
        beatId,
        latex,
        ...(payload.label === undefined ? {} : { label: payload.label.trim() }),
        displayMode: payload.displayMode ?? true,
        derivedFrom,
      }
      const nextSteps = [...baseSteps, step]
      const shouldHighlight = payload.highlight ?? true
      const highlightedStepId = shouldHighlight
        ? stepId
        : payload.clearBoard === true
          ? null
          : state.math.highlightedStepId

      return {
        state: {
          ...state,
          activePane: 'math',
          math: {
            steps: nextSteps,
            highlightedStepId,
          },
        },
      }
    }

    case 'code_apply_patch': {
      const payload = event.payload
      requireNonEmptyString(payload.beatId, 'beat_id')
      const filePath = requireNonEmptyString(payload.filePath, 'file_path')
      const language = requireNonEmptyString(payload.language, 'language')
      const existing = state.code.files[filePath]
      const currentRevision = existing?.revision ?? 0

      if (payload.baseRevision !== undefined && payload.baseRevision !== currentRevision) {
        throw new CourseError(
          `code patch revision conflict on "${filePath}": expected base_revision ${currentRevision}, got ${payload.baseRevision}`,
          'COURSE_PATCH_CONFLICT',
        )
      }

      let nextContent: string
      let changedLines: readonly number[]
      let lastAnnotations: readonly { readonly line: number; readonly text: string }[]

      if (payload.mode === 'replace') {
        if (payload.fullContent === undefined) {
          throw new CourseError('full_content is required when mode is "replace"', 'COURSE_INVALID_INPUT')
        }
        nextContent = payload.fullContent
        const lines = splitCodeLines(nextContent)
        changedLines = lines.map((_, index) => index + 1)
        lastAnnotations = []
      } else {
        if (payload.hunks === undefined) {
          throw new CourseError('hunks is required when mode is "hunks"', 'COURSE_INVALID_INPUT')
        }
        const applied = applyCodeHunks(existing?.content ?? '', payload.hunks)
        nextContent = applied.content
        changedLines = applied.changedLines
        lastAnnotations = applied.annotations
      }

      if (utf8ByteLength(nextContent) > config.maxCodeBytes) {
        throw new CourseError(
          `code buffer "${filePath}" exceeds maximum size of ${config.maxCodeBytes} bytes`,
          'COURSE_INVALID_INPUT',
        )
      }

      const lineCount = splitCodeLines(nextContent).length
      const highlightLines = normalizePositiveLines(payload.highlightLines, 'highlight_lines', lineCount)
      const resolvedPreviousContent = payload.previousContent ?? existing?.content
      const resolvedLabMode = payload.labMode ?? existing?.mode
      const resolvedStarterContent = payload.starterContent ?? existing?.starterContent
      const resolvedRunnable = payload.runnable ?? existing?.runnable
      const resolvedLocalPath = payload.localPath?.trim() || existing?.localPath
      const nextFile: CodeFileState = {
        filePath,
        language,
        content: nextContent,
        revision: currentRevision + 1,
        highlightLines,
        lastAnnotations,
        runOutput: payload.runOutput ?? existing?.runOutput ?? null,
        ...(resolvedLabMode === undefined ? {} : { mode: resolvedLabMode }),
        ...(resolvedPreviousContent === undefined ? {} : { previousContent: resolvedPreviousContent }),
        ...(resolvedStarterContent === undefined ? {} : { starterContent: resolvedStarterContent }),
        ...(resolvedRunnable === undefined ? {} : { runnable: resolvedRunnable }),
        ...(resolvedLocalPath === undefined ? {} : { localPath: resolvedLocalPath }),
      }

      return {
        state: {
          ...state,
          activePane: 'code',
          code: {
            activeFilePath: filePath,
            files: {
              ...state.code.files,
              [filePath]: nextFile,
            },
          },
        },
        changedLines,
      }
    }

    case 'stage_mount_sim': {
      const payload = event.payload
      const beatId = requireNonEmptyString(payload.beatId, 'beat_id')
      const simId = requireNonEmptyString(payload.simId, 'sim_id')
      const title = requireNonEmptyString(payload.title, 'title')
      requireNonEmptyString(payload.htmlBundle, 'html_bundle', config.maxSimBundleBytes, 'COURSE_SIM_LIMIT_EXCEEDED')
      const bundleBytes = utf8ByteLength(payload.htmlBundle)
      const { initialParams } = validateSimControls(payload.controls)
      const referenceImages = validateReferenceImages(payload.referenceImages)

      const nextSim: SimStageState = {
        simId,
        beatId,
        title,
        renderer: payload.renderer,
        htmlBundle: payload.htmlBundle,
        controls: payload.controls,
        params: initialParams,
        autoPlay: payload.autoPlay ?? true,
        aspectRatio: payload.aspectRatio ?? '16:9',
        ...(payload.scrollable === undefined ? {} : { scrollable: payload.scrollable }),
        ...(referenceImages === undefined ? {} : { referenceImages }),
        mountRevision: (state.sim?.mountRevision ?? 0) + 1,
      }

      return {
        state: {
          ...state,
          activePane: 'sim',
          sim: nextSim,
        },
        bundleBytes,
      }
    }

    case 'stage_present': {
      const payload = event.payload
      const beatId = requireNonEmptyString(payload.beatId, 'beat_id')
      const moduleId = requireNonEmptyString(payload.moduleId, 'module_id')
      const title = requireNonEmptyString(payload.title, 'title')
      const prevScene = state.stage ?? emptyStageScene()
      const existing = prevScene.modules[moduleId]
      const nextRevision = (existing?.revision ?? 0) + 1
      let nextModule: StageModule
      let bundleBytes: number | undefined

      switch (payload.kind) {
        case 'canvas': {
          const markdown = payload.markdown?.trim()
          if (markdown !== undefined && markdown.length > 0 && utf8ByteLength(markdown) > config.maxCodeBytes) {
            throw new CourseError(
              `canvas markdown exceeds maximum size of ${config.maxCodeBytes} bytes`,
              'COURSE_INVALID_INPUT',
            )
          }
          const blocks = validateAnnotatedBlocks(payload.blocks ?? [], config.maxCodeBytes)
          if ((markdown === undefined || markdown.length === 0) && blocks.length === 0) {
            throw new CourseError('canvas module requires non-empty markdown or at least one block', 'COURSE_INVALID_INPUT')
          }
          const highlightedBlockId = payload.highlightedBlockId ?? (blocks[0]?.blockId ?? null)
          if (highlightedBlockId !== null && !blocks.some(block => block.blockId === highlightedBlockId)) {
            throw new CourseError(
              `highlighted_block_id "${highlightedBlockId}" does not exist on canvas "${moduleId}"`,
              'COURSE_INVALID_INPUT',
            )
          }
          const subtitle = payload.subtitle?.trim()
          const canvasModule: CanvasStageModule = {
            kind: 'canvas',
            moduleId,
            beatId,
            title,
            ...(subtitle === undefined || subtitle.length === 0 ? {} : { subtitle }),
            ...(markdown === undefined || markdown.length === 0 ? {} : { markdown }),
            blocks,
            highlightedBlockId,
            revision: nextRevision,
          }
          nextModule = canvasModule
          break
        }

        case 'lab': {
          const filePath = requireNonEmptyString(payload.filePath ?? '', 'file_path')
          const language = requireNonEmptyString(payload.language ?? '', 'language')
          if (payload.content === undefined) {
            throw new CourseError('content is required when presenting a lab module', 'COURSE_INVALID_INPUT')
          }
          if (utf8ByteLength(payload.content) > config.maxCodeBytes) {
            throw new CourseError(
              `lab file "${filePath}" exceeds maximum size of ${config.maxCodeBytes} bytes`,
              'COURSE_INVALID_INPUT',
            )
          }
          const existingLab = existing?.kind === 'lab' ? existing : undefined
          const existingFile = existingLab?.files[filePath]
          const lineCount = splitCodeLines(payload.content).length
          const highlightLines = normalizePositiveLines(payload.highlightLines, 'highlight_lines', lineCount)
          const labMode = payload.labMode ?? existingLab?.mode ?? 'editable'
          const runnable = payload.runnable ?? existingLab?.runnable ?? true
          const starterContent = payload.starterContent ?? existingFile?.starterContent ?? payload.content
          const previousContent = payload.previousContent ?? existingFile?.content
          const localPath = payload.localPath?.trim() || existingFile?.localPath
          const nextFile: CodeFileState = {
            filePath,
            language,
            content: payload.content,
            revision: (existingFile?.revision ?? 0) + 1,
            highlightLines,
            lastAnnotations: [],
            runOutput: payload.runOutput ?? existingFile?.runOutput ?? null,
            mode: labMode,
            starterContent,
            ...(previousContent === undefined ? {} : { previousContent }),
            runnable,
            ...(localPath === undefined ? {} : { localPath }),
          }
          const labModule: LabStageModule = {
            kind: 'lab',
            moduleId,
            beatId,
            title,
            activeFilePath: filePath,
            files: {
              ...(existingLab?.files ?? {}),
              [filePath]: nextFile,
            },
            mode: labMode,
            runnable,
            revision: nextRevision,
          }
          nextModule = labModule
          break
        }

        case 'studio': {
          const renderer = payload.renderer
          if (renderer === undefined) {
            throw new CourseError('renderer is required when presenting a studio module', 'COURSE_INVALID_INPUT')
          }
          if (payload.htmlBundle === undefined) {
            throw new CourseError('html_bundle is required when presenting a studio module', 'COURSE_INVALID_INPUT')
          }
          requireNonEmptyString(payload.htmlBundle, 'html_bundle', config.maxSimBundleBytes, 'COURSE_SIM_LIMIT_EXCEEDED')
          bundleBytes = utf8ByteLength(payload.htmlBundle)
          const controls = payload.controls ?? []
          const { initialParams } = validateSimControls(controls)
          const referenceImages = validateReferenceImages(payload.referenceImages)
          const existingStudio = existing?.kind === 'studio' ? existing : undefined
          const nextSim: SimStageState = {
            simId: moduleId,
            beatId,
            title,
            renderer,
            htmlBundle: payload.htmlBundle,
            controls,
            params: initialParams,
            autoPlay: payload.autoPlay ?? true,
            aspectRatio: payload.aspectRatio ?? (renderer === 'html' ? 'auto' : '16:9'),
            ...(payload.scrollable === undefined ? {} : { scrollable: payload.scrollable }),
            ...(referenceImages === undefined ? {} : { referenceImages }),
            mountRevision: (existingStudio?.sim.mountRevision ?? 0) + 1,
          }
          const studioModule: StudioStageModule = {
            kind: 'studio',
            moduleId,
            beatId,
            title,
            sim: nextSim,
            revision: nextRevision,
          }
          nextModule = studioModule
          break
        }

        case 'source': {
          const sourceKind = payload.sourceKind
          if (sourceKind === undefined) {
            throw new CourseError('source_kind is required when presenting a source module', 'COURSE_INVALID_INPUT')
          }
          const uri = validateSafeSourceUri(payload.uri ?? '', sourceKind, 'uri')
          const previewImageUrl = payload.previewImageUrl === undefined
            ? undefined
            : validateSafeMediaUrl(payload.previewImageUrl, 'preview_image_url')
          const page = payload.page === undefined ? undefined : requirePositiveInt(payload.page, 'page')
          const totalPages = payload.totalPages === undefined
            ? undefined
            : requirePositiveInt(payload.totalPages, 'total_pages')
          if (page !== undefined && totalPages !== undefined && page > totalPages) {
            throw new CourseError(`page (${page}) cannot exceed total_pages (${totalPages})`, 'COURSE_INVALID_INPUT')
          }
          const excerpt = payload.excerpt?.trim()
          const caption = payload.caption?.trim()
          const sourceModule: SourceStageModule = {
            kind: 'source',
            moduleId,
            beatId,
            title,
            sourceKind,
            uri,
            ...(previewImageUrl === undefined ? {} : { previewImageUrl }),
            ...(page === undefined ? {} : { page }),
            ...(totalPages === undefined ? {} : { totalPages }),
            ...(excerpt === undefined || excerpt.length === 0 ? {} : { excerpt }),
            ...(caption === undefined || caption.length === 0 ? {} : { caption }),
            revision: nextRevision,
          }
          nextModule = sourceModule
          break
        }

        case 'widget': {
          const widgetType = requireNonEmptyString(payload.widgetType ?? '', 'widget_type')
          const spec = validateWidgetSpec(widgetType, payload.spec ?? {})
          const widgetModule: WidgetStageModule = {
            kind: 'widget',
            moduleId,
            beatId,
            title,
            widgetType,
            spec,
            revision: nextRevision,
          }
          nextModule = widgetModule
          break
        }

        /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all StageModuleKind variants */
        default:
          return assertNever(payload.kind, 'StageModuleKind')
      }

      const nextOrder = prevScene.moduleOrder.includes(moduleId)
        ? prevScene.moduleOrder
        : [...prevScene.moduleOrder, moduleId]
      const keepExisting = payload.keepExisting ?? false
      let nextLayout = payload.layout ?? prevScene.layout
      let nextActiveIds: readonly string[]
      if (keepExisting) {
        if (payload.layout === 'focus') {
          nextActiveIds = [moduleId, ...prevScene.activeModuleIds.filter(id => id !== moduleId)]
        } else {
          nextActiveIds = prevScene.activeModuleIds.includes(moduleId)
            ? prevScene.activeModuleIds
            : [...prevScene.activeModuleIds, moduleId]
          if (payload.layout === undefined && nextActiveIds.length >= 2 && nextLayout === 'focus') {
            nextLayout = 'split-horizontal'
          }
        }
      } else if (nextLayout === 'gallery') {
        nextActiveIds = nextOrder
      } else if (nextLayout === 'split-horizontal' || nextLayout === 'split-vertical') {
        const companion = prevScene.activeModuleIds.find(id => id !== moduleId)
        nextActiveIds = companion === undefined ? [moduleId] : [companion, moduleId]
      } else {
        nextActiveIds = [moduleId]
      }

      return {
        state: {
          ...state,
          activePane: paneForModuleKind(payload.kind),
          stage: {
            layout: nextLayout,
            activeModuleIds: nextActiveIds,
            moduleOrder: nextOrder,
            modules: {
              ...prevScene.modules,
              [moduleId]: nextModule,
            },
          },
        },
        ...(bundleBytes === undefined ? {} : { bundleBytes }),
      }
    }

    case 'stage_patch': {
      const payload = event.payload
      const beatId = requireNonEmptyString(payload.beatId, 'beat_id')
      const moduleId = requireNonEmptyString(payload.moduleId, 'module_id')
      const prevScene = state.stage
      const existing = prevScene?.modules[moduleId]
      if (prevScene === undefined || existing === undefined) {
        throw new CourseError(
          `stage module "${moduleId}" does not exist; present it first with stage_present`,
          'COURSE_INVALID_INPUT',
        )
      }
      const nextTitle = payload.title?.trim() || existing.title
      let nextModule: StageModule
      let changedLines: readonly number[] | undefined

      switch (existing.kind) {
        case 'canvas': {
          let nextBlocks: readonly AnnotatedBlock[] = existing.blocks
          if (payload.replaceBlocks !== undefined) {
            nextBlocks = validateAnnotatedBlocks(payload.replaceBlocks, config.maxCodeBytes)
          } else {
            let working = [...existing.blocks]
            if (payload.updateBlock !== undefined) {
              const idx = working.findIndex(item => item.blockId === payload.updateBlock?.blockId)
              if (idx < 0) {
                throw new CourseError(
                  `canvas block "${payload.updateBlock.blockId}" not found on module "${moduleId}"`,
                  'COURSE_INVALID_INPUT',
                )
              }
              working[idx] = payload.updateBlock
            }
            if (payload.appendBlocks !== undefined && payload.appendBlocks.length > 0) {
              working = [...working, ...payload.appendBlocks]
            }
            nextBlocks = validateAnnotatedBlocks(working, config.maxCodeBytes)
          }
          const nextMarkdown = payload.markdown !== undefined ? payload.markdown.trim() : existing.markdown
          if (nextMarkdown !== undefined && utf8ByteLength(nextMarkdown) > config.maxCodeBytes) {
            throw new CourseError(
              `canvas markdown exceeds maximum size of ${config.maxCodeBytes} bytes`,
              'COURSE_INVALID_INPUT',
            )
          }
          const nextHighlighted = payload.highlightedBlockId !== undefined
            ? payload.highlightedBlockId
            : (payload.appendBlocks?.at(-1)?.blockId ?? existing.highlightedBlockId)
          if (nextHighlighted !== null && !nextBlocks.some(block => block.blockId === nextHighlighted)) {
            throw new CourseError(
              `highlighted_block_id "${nextHighlighted}" does not exist on canvas "${moduleId}"`,
              'COURSE_INVALID_INPUT',
            )
          }
          nextModule = {
            ...existing,
            beatId,
            title: nextTitle,
            ...(nextMarkdown === undefined || nextMarkdown.length === 0 ? {} : { markdown: nextMarkdown }),
            blocks: nextBlocks,
            highlightedBlockId: nextHighlighted,
            revision: existing.revision + 1,
          }
          break
        }

        case 'lab': {
          const targetFilePath = payload.filePath?.trim() || existing.activeFilePath
          if (targetFilePath === null || targetFilePath.length === 0) {
            throw new CourseError(`lab module "${moduleId}" has no target file_path to patch`, 'COURSE_INVALID_INPUT')
          }
          const existingFile = existing.files[targetFilePath]
          const language = payload.language?.trim() || existingFile?.language
          if (language === undefined || language.length === 0) {
            throw new CourseError(`language is required when adding a new file "${targetFilePath}" to lab "${moduleId}"`, 'COURSE_INVALID_INPUT')
          }
          const currentRevision = existingFile?.revision ?? 0
          if (payload.baseRevision !== undefined && payload.baseRevision !== currentRevision) {
            throw new CourseError(
              `lab patch revision conflict on "${targetFilePath}": expected base_revision ${currentRevision}, got ${payload.baseRevision}`,
              'COURSE_PATCH_CONFLICT',
            )
          }
          let nextContent = existingFile?.content ?? ''
          let lastAnnotations = existingFile?.lastAnnotations ?? []
          let contentUpdated = false
          if (payload.patchMode === 'replace' || payload.fullContent !== undefined) {
            if (payload.fullContent === undefined) {
              throw new CourseError('full_content is required when patch_mode is "replace"', 'COURSE_INVALID_INPUT')
            }
            nextContent = payload.fullContent
            changedLines = splitCodeLines(nextContent).map((_, idx) => idx + 1)
            lastAnnotations = []
            contentUpdated = true
          } else if (payload.patchMode === 'hunks' || payload.hunks !== undefined) {
            if (payload.hunks === undefined) {
              throw new CourseError('hunks is required when patch_mode is "hunks"', 'COURSE_INVALID_INPUT')
            }
            const applied = applyCodeHunks(existingFile?.content ?? '', payload.hunks)
            nextContent = applied.content
            changedLines = applied.changedLines
            lastAnnotations = applied.annotations
            contentUpdated = true
          }
          if (utf8ByteLength(nextContent) > config.maxCodeBytes) {
            throw new CourseError(
              `lab file "${targetFilePath}" exceeds maximum size of ${config.maxCodeBytes} bytes`,
              'COURSE_INVALID_INPUT',
            )
          }
          const lineCount = splitCodeLines(nextContent).length
          const highlightLines = payload.highlightLines !== undefined
            ? normalizePositiveLines(payload.highlightLines, 'highlight_lines', lineCount)
            : (existingFile?.highlightLines ?? [])
          const nextLabMode = payload.labMode ?? existingFile?.mode ?? existing.mode
          const nextRunnable = payload.runnable ?? existingFile?.runnable ?? existing.runnable
          const nextPreviousContent = payload.previousContent
            ?? (contentUpdated ? existingFile?.content : existingFile?.previousContent)
          const nextStarterContent = payload.starterContent ?? existingFile?.starterContent ?? nextContent
          const nextLocalPath = payload.localPath?.trim() || existingFile?.localPath
          const nextFile: CodeFileState = {
            filePath: targetFilePath,
            language,
            content: nextContent,
            revision: currentRevision + 1,
            highlightLines,
            lastAnnotations,
            runOutput: payload.runOutput ?? existingFile?.runOutput ?? null,
            mode: nextLabMode,
            starterContent: nextStarterContent,
            ...(nextPreviousContent === undefined ? {} : { previousContent: nextPreviousContent }),
            runnable: nextRunnable,
            ...(nextLocalPath === undefined ? {} : { localPath: nextLocalPath }),
          }
          const nextActiveFilePath =
            payload.filePath !== undefined
            && existingFile === undefined
            && existing.activeFilePath !== null
              ? existing.activeFilePath
              : targetFilePath
          nextModule = {
            ...existing,
            beatId,
            title: nextTitle,
            activeFilePath: nextActiveFilePath,
            files: {
              ...existing.files,
              [targetFilePath]: nextFile,
            },
            mode: payload.labMode ?? existing.mode,
            runnable: payload.runnable ?? existing.runnable,
            revision: existing.revision + 1,
          }
          break
        }

        case 'studio': {
          let nextParams = existing.sim.params
          if (payload.params !== undefined) {
            const check = validateSimParamMap(payload.params, existing.sim.controls)
            if (!check.ok) {
              throw new CourseError(
                `invalid studio parameter patch on "${moduleId}": ${check.detail}`,
                'COURSE_INVALID_INPUT',
              )
            }
            nextParams = { ...existing.sim.params, ...check.params }
          }
          const nextReferenceImages = payload.referenceImages !== undefined
            ? validateReferenceImages(payload.referenceImages)
            : existing.sim.referenceImages
          nextModule = {
            ...existing,
            beatId,
            title: nextTitle,
            sim: {
              ...existing.sim,
              beatId,
              title: nextTitle,
              params: nextParams,
              ...(nextReferenceImages === undefined ? {} : { referenceImages: nextReferenceImages }),
            },
            revision: existing.revision + 1,
          }
          break
        }

        case 'source': {
          const nextPage = payload.page === undefined
            ? existing.page
            : requirePositiveInt(payload.page, 'page')
          const nextTotalPages = payload.totalPages === undefined
            ? existing.totalPages
            : requirePositiveInt(payload.totalPages, 'total_pages')
          if (nextPage !== undefined && nextTotalPages !== undefined && nextPage > nextTotalPages) {
            throw new CourseError(
              `page (${nextPage}) cannot exceed total_pages (${nextTotalPages})`,
              'COURSE_INVALID_INPUT',
            )
          }
          const nextPreviewImageUrl = payload.previewImageUrl === undefined
            ? existing.previewImageUrl
            : validateSafeMediaUrl(payload.previewImageUrl, 'preview_image_url')
          const nextExcerpt = payload.excerpt !== undefined ? payload.excerpt.trim() : existing.excerpt
          const nextCaption = payload.caption !== undefined ? payload.caption.trim() : existing.caption
          nextModule = {
            ...existing,
            beatId,
            title: nextTitle,
            ...(nextPreviewImageUrl === undefined ? {} : { previewImageUrl: nextPreviewImageUrl }),
            ...(nextPage === undefined ? {} : { page: nextPage }),
            ...(nextTotalPages === undefined ? {} : { totalPages: nextTotalPages }),
            ...(nextExcerpt === undefined || nextExcerpt.length === 0 ? {} : { excerpt: nextExcerpt }),
            ...(nextCaption === undefined || nextCaption.length === 0 ? {} : { caption: nextCaption }),
            revision: existing.revision + 1,
          }
          break
        }

        case 'widget': {
          let nextSpec = existing.spec
          if (payload.specPatch !== undefined) {
            const mutableSpec = { ...applyAndValidateWidgetPatch(existing.widgetType, existing.spec, payload.specPatch) }
            if (existing.widgetType === 'tikz_diagram') {
              if (mutableSpec['renderStatus'] === 'compiled' && payload.specPatch['renderNotice'] === undefined) {
                delete mutableSpec['renderNotice']
              }
              if (mutableSpec['renderStatus'] === 'source-only' && payload.specPatch['usedCtex'] === undefined) {
                delete mutableSpec['usedCtex']
              }
            }
            nextSpec = mutableSpec
          }
          nextModule = {
            ...existing,
            beatId,
            title: nextTitle,
            spec: nextSpec,
            revision: existing.revision + 1,
          }
          break
        }

        /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all StageModule variants */
        default:
          return assertNever(existing, 'StageModule')
      }

      return {
        state: {
          ...state,
          activePane: paneForModuleKind(existing.kind),
          stage: {
            ...prevScene,
            modules: {
              ...prevScene.modules,
              [moduleId]: nextModule,
            },
          },
        },
        ...(changedLines === undefined ? {} : { changedLines }),
      }
    }

    case 'stage_layout': {
      const payload = event.payload
      const prevScene = state.stage
      if (prevScene === undefined || prevScene.moduleOrder.length === 0) {
        throw new CourseError(
          'stage_layout requires at least one mounted stage module; call stage_present first',
          'COURSE_INVALID_INPUT',
        )
      }
      let nextActiveIds: readonly string[]
      if (payload.activeModuleIds !== undefined) {
        if (payload.activeModuleIds.length === 0) {
          throw new CourseError('active_module_ids must contain at least one mounted module_id', 'COURSE_INVALID_INPUT')
        }
        const unique: string[] = []
        for (const id of payload.activeModuleIds) {
          const normalizedId = requireNonEmptyString(id, 'active_module_ids[]')
          if (prevScene.modules[normalizedId] === undefined) {
            throw new CourseError(`unknown stage module_id "${normalizedId}"`, 'COURSE_INVALID_INPUT')
          }
          if (!unique.includes(normalizedId)) unique.push(normalizedId)
        }
        nextActiveIds = unique
      } else if (payload.layout === 'gallery') {
        nextActiveIds = prevScene.moduleOrder
      } else if (payload.layout === 'focus') {
        nextActiveIds = prevScene.activeModuleIds.length > 0
          ? prevScene.activeModuleIds.slice(0, 1)
          : prevScene.moduleOrder.slice(0, 1)
      } else {
        const base = prevScene.activeModuleIds.length >= 2
          ? prevScene.activeModuleIds.slice(0, 2)
          : prevScene.moduleOrder.slice(0, 2)
        nextActiveIds = base
      }
      return {
        state: {
          ...state,
          stage: {
            ...prevScene,
            layout: payload.layout,
            activeModuleIds: nextActiveIds,
          },
        },
      }
    }

    /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all StageMutationEvent tools */
    default:
      return assertNever(event, 'StageMutationEvent')
  }
}

/**
 * Execute one deterministic transition on the course state machine.
 * Enforces {@link COURSE_TRANSITIONS} and every domain guard before returning the next state.
 * @param state - current immutable course state.
 * @param event - triggering event.
 * @param config - configured size and script limits.
 * @returns next immutable state and transition metadata.
 * @throws {CourseError} on illegal transitions or guard violations.
 */
export function transitionCourseState(
  state: CourseState,
  event: CourseEvent,
  config: CourseConfig = DEFAULT_COURSE_CONFIG,
): CourseTransitionResult {
  if (!canTransition(state.phase, event.type)) {
    rejectTransition(state.phase, event.type)
  }

  const previousPhase = state.phase

  switch (event.type) {
    case 'START_PLANNING': {
      const topic = requireNonEmptyString(event.topic, 'topic')
      if (
        event.plannedBeatsCount !== undefined
        && (!Number.isInteger(event.plannedBeatsCount) || event.plannedBeatsCount < 1)
      ) {
        throw new CourseError('planned_beats_count must be an integer >= 1', 'COURSE_INVALID_INPUT')
      }
      const chapters = event.chapters === undefined ? undefined : validateOutlineChapters(event.chapters)
      const next: CourseState = {
        ...createInitialCourseState(state.lastSummary),
        phase: 'PLANNING',
        ...(event.startedAtSeq === undefined ? {} : { startedAtSeq: event.startedAtSeq }),
        startMode: 'planned',
        ...(event.pedagogyMode === undefined ? {} : { pedagogyMode: event.pedagogyMode }),
        planningTopic: topic,
        planningGoal: event.outlineGoal?.trim() || null,
        planningTargetLevel: event.targetLevel?.trim() || null,
        planningBeatsCount: event.plannedBeatsCount ?? null,
        ...(chapters === undefined || chapters.length === 0 ? {} : { planningChapters: chapters }),
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'START_INSTANT_TEACHING': {
      const topic = requireNonEmptyString(event.topic, 'topic')
      if (
        event.plannedBeatsCount !== undefined
        && (!Number.isInteger(event.plannedBeatsCount) || event.plannedBeatsCount < 1)
      ) {
        throw new CourseError('planned_beats_count must be an integer >= 1', 'COURSE_INVALID_INPUT')
      }
      const title = event.title?.trim() || topic
      const courseId = event.courseId?.trim() || `instant-${topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`
      const targetLevel = event.targetLevel?.trim()
      const next: CourseState = {
        ...createInitialCourseState(state.lastSummary),
        phase: 'TEACHING',
        ...(event.startedAtSeq === undefined ? {} : { startedAtSeq: event.startedAtSeq }),
        ...(event.teachingStartedAt === undefined ? {} : { teachingStartedAt: event.teachingStartedAt }),
        startMode: 'instant',
        ...(event.pedagogyMode === undefined ? {} : { pedagogyMode: event.pedagogyMode }),
        planningTopic: topic,
        planningGoal: event.outlineGoal?.trim() || null,
        planningTargetLevel: targetLevel || null,
        planningBeatsCount: event.plannedBeatsCount ?? null,
        outline: {
          courseId,
          title,
          topic,
          ...(targetLevel === undefined || targetLevel.length === 0 ? {} : { targetLevel }),
          beatsCount: event.plannedBeatsCount ?? 4,
          verifiedArtifacts: [],
        },
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'PROPOSE_OUTLINE_CHAPTERS':
    case 'UPDATE_OUTLINE_CHAPTERS': {
      const chapters = validateOutlineChapters(event.chapters)
      if (chapters.length === 0) {
        throw new CourseError('chapters must contain at least one chapter', 'COURSE_INVALID_INPUT')
      }
      const included = chapters.filter(chapter => chapter.included)
      let estimatedTotal: number | null | undefined = state.planningBeatsCount
      if (included.length > 0) {
        let sum = 0
        let allEstimated = true
        for (const ch of included) {
          if (ch.estimatedBeats === undefined) {
            allEstimated = false
            break
          }
          sum += ch.estimatedBeats
        }
        if (allEstimated) estimatedTotal = sum
      }
      const next: CourseState = {
        ...state,
        planningChapters: chapters,
        planningBeatsCount: estimatedTotal,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'REPORT_PLANNING_PROGRESS': {
      const label = requireNonEmptyString(event.artifact.label, 'artifact.label')
      const summary = event.artifact.summary?.trim()
      const normalizedArtifact = {
        kind: event.artifact.kind,
        label,
        ...(summary === undefined || summary.length === 0 ? {} : { summary }),
      }
      const existing = state.planningArtifacts ?? []
      const filtered = existing.filter(
        item => !(item.kind === normalizedArtifact.kind && item.label === normalizedArtifact.label),
      )
      const next: CourseState = {
        ...state,
        planningArtifacts: [...filtered, normalizedArtifact],
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'COMMIT_OUTLINE': {
      const courseId = requireNonEmptyString(event.courseId, 'courseId')
      const title = requireNonEmptyString(event.title, 'title')
      if (!Number.isInteger(event.beatsCount) || event.beatsCount < 1) {
        throw new CourseError('beatsCount must be an integer >= 1', 'COURSE_INVALID_INPUT')
      }
      const verifiedArtifacts = event.verifiedArtifacts !== undefined && event.verifiedArtifacts.length > 0
        ? event.verifiedArtifacts
        : (state.planningArtifacts ?? [])
      const chapters = event.chapters !== undefined
        ? validateOutlineChapters(event.chapters)
        : state.planningChapters
      const resolvedPedagogyMode = event.pedagogyMode ?? state.pedagogyMode
      const next: CourseState = {
        ...createInitialCourseState(state.lastSummary),
        phase: 'TEACHING',
        ...(state.startedAtSeq === undefined ? {} : { startedAtSeq: state.startedAtSeq }),
        ...(event.teachingStartedAt === undefined ? {} : { teachingStartedAt: event.teachingStartedAt }),
        startMode: state.startMode ?? 'planned',
        ...(resolvedPedagogyMode === undefined ? {} : { pedagogyMode: resolvedPedagogyMode }),
        outline: {
          courseId,
          title,
          topic: state.planningTopic ?? title,
          ...(state.planningTargetLevel === null ? {} : { targetLevel: state.planningTargetLevel }),
          beatsCount: event.beatsCount,
          verifiedArtifacts,
          ...(chapters === undefined || chapters.length === 0 ? {} : { chapters }),
        },
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'STAGE_MUTATION': {
      const applied = applyStageMutation(state, event, config)
      const nextState: CourseState = {
        ...applied.state,
        unspokenVisualCount: (state.unspokenVisualCount ?? 0) + 1,
      }
      return {
        state: nextState,
        previousPhase,
        nextPhase: nextState.phase,
        eventType: event.type,
        ...(applied.changedLines === undefined ? {} : { changedLines: applied.changedLines }),
        ...(applied.bundleBytes === undefined ? {} : { bundleBytes: applied.bundleBytes }),
      }
    }

    case 'SPEAK_BEAT': {
      const beatId = requireNonEmptyString(event.beatId, 'beat_id')
      const spokenScript = validateSpokenScript(event.spokenScript, config.maxSpokenScriptChars)
      const speechRate = event.speechRate ?? 1
      if (!Number.isFinite(speechRate) || speechRate < 0.7 || speechRate > 1.5) {
        throw new CourseError('speech_rate must be a finite number in [0.7, 1.5]', 'COURSE_INVALID_INPUT')
      }
      const pauseAfterMs = normalizeZero(event.pauseAfterMs ?? 300)
      if (!Number.isInteger(pauseAfterMs) || pauseAfterMs < 0 || pauseAfterMs > 3000) {
        throw new CourseError('pause_after_ms must be an integer in [0, 3000]', 'COURSE_INVALID_INPUT')
      }
      const normalizedSyncTarget = event.syncTarget === undefined
        ? undefined
        : {
          pane: event.syncTarget.pane,
          ...(event.syncTarget.mathStepId === undefined ? {} : { mathStepId: event.syncTarget.mathStepId }),
          ...(event.syncTarget.codeLines === undefined
            ? {}
            : { codeLines: normalizePositiveLines(event.syncTarget.codeLines, 'sync_target.code_lines') }),
          ...(event.syncTarget.simId === undefined ? {} : { simId: event.syncTarget.simId }),
          ...(event.syncTarget.moduleId === undefined ? {} : { moduleId: event.syncTarget.moduleId }),
          ...(event.syncTarget.blockId === undefined ? {} : { blockId: event.syncTarget.blockId }),
        }
      let nextStage = state.stage
      if (normalizedSyncTarget?.moduleId !== undefined && nextStage !== undefined) {
        const targetMod = nextStage.modules[normalizedSyncTarget.moduleId]
        if (targetMod !== undefined) {
          let updatedModules = nextStage.modules
          if (
            targetMod.kind === 'canvas'
            && normalizedSyncTarget.blockId !== undefined
            && targetMod.blocks.some(block => block.blockId === normalizedSyncTarget.blockId)
          ) {
            updatedModules = {
              ...nextStage.modules,
              [targetMod.moduleId]: {
                ...targetMod,
                highlightedBlockId: normalizedSyncTarget.blockId,
              },
            }
          }
          let updatedActive: readonly string[]
          if (nextStage.layout === 'focus') {
            updatedActive = [targetMod.moduleId]
          } else if (nextStage.layout === 'split-horizontal' || nextStage.layout === 'split-vertical') {
            const existingIndex = nextStage.activeModuleIds.indexOf(targetMod.moduleId)
            if (existingIndex === 0 || existingIndex === 1) {
              updatedActive = nextStage.activeModuleIds
            } else if (nextStage.activeModuleIds.length < 2) {
              updatedActive = [...nextStage.activeModuleIds, targetMod.moduleId]
            } else {
              const firstActive = nextStage.activeModuleIds[0]
              updatedActive = firstActive === undefined
                ? [targetMod.moduleId]
                : [
                  firstActive,
                  targetMod.moduleId,
                  ...nextStage.activeModuleIds.slice(1).filter(id => id !== targetMod.moduleId),
                ]
            }
          } else {
            updatedActive = nextStage.activeModuleIds.includes(targetMod.moduleId)
              ? nextStage.activeModuleIds
              : [...nextStage.activeModuleIds, targetMod.moduleId]
          }
          nextStage = {
            ...nextStage,
            activeModuleIds: updatedActive,
            modules: updatedModules,
          }
        }
      }
      const nextBeat: BeatEntry = {
        beatId,
        beatSeq: state.beats.length + 1,
        spokenScript,
        ...(normalizedSyncTarget === undefined ? {} : { syncTarget: normalizedSyncTarget }),
        speechRate: normalizeZero(speechRate),
        pauseAfterMs,
        ...(event.prefetchHint === undefined ? {} : { prefetchHint: event.prefetchHint }),
        ...(event.speaker === undefined ? {} : { speaker: event.speaker }),
      }
      const activePane = event.syncTarget?.pane ?? state.activePane
      const codeFileRevisions: Record<string, number> = {}
      for (const [path, file] of Object.entries(state.code.files)) {
        codeFileRevisions[path] = file.revision
      }
      const activeCodeFile = state.code.activeFilePath === null
        ? undefined
        : state.code.files[state.code.activeFilePath]
      let stageFrameFields: Pick<
        CourseBeatFrame,
        'stageLayout' | 'activeModuleIds' | 'moduleRevisions' | 'highlightedBlocks'
      > = {}
      if (nextStage !== undefined && nextStage.moduleOrder.length > 0) {
        const moduleRevisions: Record<string, number> = {}
        const highlightedBlocks: Record<string, string | null> = {}
        for (const [modId, mod] of Object.entries(nextStage.modules)) {
          moduleRevisions[modId] = mod.revision
          if (mod.kind === 'canvas') {
            highlightedBlocks[modId] = mod.highlightedBlockId
          }
        }
        stageFrameFields = {
          stageLayout: nextStage.layout,
          activeModuleIds: nextStage.activeModuleIds,
          moduleRevisions,
          ...(Object.keys(highlightedBlocks).length === 0 ? {} : { highlightedBlocks }),
        }
      }
      const nextFrame: CourseBeatFrame = {
        beatSeq: nextBeat.beatSeq,
        beatId: nextBeat.beatId,
        spokenScript: nextBeat.spokenScript,
        speechRate: nextBeat.speechRate,
        pauseAfterMs: nextBeat.pauseAfterMs,
        activePane,
        mathStepIds: state.math.steps.map(step => step.stepId),
        highlightedMathStepId: normalizedSyncTarget?.mathStepId ?? state.math.highlightedStepId,
        codeActiveFilePath: state.code.activeFilePath,
        codeFileRevisions,
        codeHighlightLines: normalizedSyncTarget?.codeLines ?? activeCodeFile?.highlightLines ?? [],
        simId: state.sim?.simId ?? null,
        simMountRevision: state.sim?.mountRevision ?? null,
        simParams: state.sim === null ? {} : { ...state.sim.params },
        ...(normalizedSyncTarget === undefined ? {} : { syncTarget: normalizedSyncTarget }),
        ...(event.speaker === undefined ? {} : { speaker: event.speaker }),
        ...stageFrameFields,
      }
      const next: CourseState = {
        ...state,
        activePane,
        ...(nextStage === undefined ? {} : { stage: nextStage }),
        beats: [...state.beats, nextBeat],
        beatFrames: [...state.beatFrames, nextFrame],
        unspokenVisualCount: 0,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'ENTER_CHECKPOINT': {
      if (state.activeCheckpoint !== null) {
        throw new CourseError(
          `cannot open checkpoint "${event.checkpointId}" while checkpoint "${state.activeCheckpoint.checkpointId}" is still active`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const checkpointId = requireNonEmptyString(event.checkpointId, 'checkpoint_id')
      const beatId = requireNonEmptyString(event.beatId, 'beat_id')
      const question = requireNonEmptyString(event.question, 'question')
      const spokenPrompt = event.spokenPrompt === undefined
        ? undefined
        : validateSpokenScript(event.spokenPrompt, config.maxSpokenScriptChars, 'spoken_prompt')

      let validatedOptions: ActiveCheckpoint['options']
      if (event.kind === 'single_choice') {
        if (event.options === undefined || event.options.length < 2) {
          throw new CourseError(
            'single_choice checkpoint requires at least 2 options',
            'COURSE_INVALID_INPUT',
          )
        }
        const seenOptionIds = new Set<string>()
        validatedOptions = event.options.map((option, index) => {
          const id = requireNonEmptyString(option.id, `options[${index}].id`)
          const label = requireNonEmptyString(option.label, `options[${index}].label`)
          if (seenOptionIds.has(id)) {
            throw new CourseError(`duplicate checkpoint option id "${id}"`, 'COURSE_INVALID_INPUT')
          }
          seenOptionIds.add(id)
          return { id, label }
        })
      }

      let validatedHints: readonly string[] | undefined
      if (event.hints !== undefined) {
        if (event.hints.length > 3) {
          throw new CourseError('checkpoint hints support at most 3 progressive levels', 'COURSE_INVALID_INPUT')
        }
        const cleaned = event.hints.map((hint, index) => requireNonEmptyString(hint, `hints[${index}]`))
        if (cleaned.length > 0) {
          validatedHints = cleaned
        }
      }

      const activeCheckpoint: ActiveCheckpoint = {
        checkpointId,
        beatId,
        kind: event.kind,
        question,
        ...(spokenPrompt === undefined ? {} : { spokenPrompt }),
        ...(validatedOptions === undefined ? {} : { options: validatedOptions }),
        ...(event.anchor === undefined ? {} : { anchor: event.anchor }),
        allowSkip: event.allowSkip ?? true,
        ...(validatedHints === undefined ? {} : { hints: validatedHints }),
      }
      const next: CourseState = {
        ...state,
        phase: 'CHECKPOINT',
        activeCheckpoint,
        unspokenVisualCount: 0,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'SUBMIT_CHECKPOINT': {
      const current = state.activeCheckpoint
      if (current === null || current.checkpointId !== event.checkpointId) {
        throw new CourseError(
          `checkpoint "${event.checkpointId}" does not match active checkpoint "${current?.checkpointId ?? 'none'}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const answer = requireNonEmptyString(event.answer, 'answer')
      const elapsedMs = normalizeZero(event.elapsedMs)
      if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
        throw new CourseError('elapsedMs must be a non-negative finite number', 'COURSE_INVALID_INPUT')
      }
      if (current.kind === 'single_choice' && current.options !== undefined) {
        if (!current.options.some(option => option.id === answer)) {
          throw new CourseError(
            `answer "${answer}" is not a declared option of checkpoint "${current.checkpointId}"`,
            'COURSE_INVALID_INPUT',
          )
        }
      }
      const next: CourseState = {
        ...state,
        phase: 'TEACHING',
        activeCheckpoint: null,
        settledCheckpoints: [
          ...state.settledCheckpoints,
          {
            checkpointId: current.checkpointId,
            beatId: current.beatId,
            question: current.question,
            status: 'submitted',
            answer,
            elapsedMs,
          },
        ],
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'SKIP_CHECKPOINT': {
      const current = state.activeCheckpoint
      if (current === null || current.checkpointId !== event.checkpointId) {
        throw new CourseError(
          `checkpoint "${event.checkpointId}" does not match active checkpoint "${current?.checkpointId ?? 'none'}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      if (!current.allowSkip) {
        throw new CourseError(
          `checkpoint "${current.checkpointId}" does not allow skipping`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const next: CourseState = {
        ...state,
        phase: 'TEACHING',
        activeCheckpoint: null,
        settledCheckpoints: [
          ...state.settledCheckpoints,
          {
            checkpointId: current.checkpointId,
            beatId: current.beatId,
            status: 'skipped',
            ...(event.reason === undefined ? {} : { skipReason: event.reason }),
          },
        ],
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'RAISE_HAND': {
      const audioOffsetMs = normalizeZero(event.audioOffsetMs)
      if (!Number.isFinite(audioOffsetMs) || audioOffsetMs < 0) {
        throw new CourseError('audioOffsetMs must be a non-negative finite number', 'COURSE_INVALID_INPUT')
      }
      const normalizedAnchor = {
        pane: event.anchor.pane,
        ...(event.anchor.refId === undefined ? {} : { refId: event.anchor.refId }),
        ...(event.anchor.excerpt === undefined ? {} : { excerpt: event.anchor.excerpt }),
        ...(event.anchor.lines === undefined
          ? {}
          : { lines: normalizePositiveLines(event.anchor.lines, 'anchor.lines') }),
        ...(event.anchor.moduleId === undefined ? {} : { moduleId: event.anchor.moduleId }),
        ...(event.anchor.moduleKind === undefined ? {} : { moduleKind: event.anchor.moduleKind }),
      }
      const activeFile = state.code.activeFilePath === null
        ? undefined
        : state.code.files[state.code.activeFilePath]
      const requestedBeatId = event.beatId?.trim()
      const resolvedBeatId = requestedBeatId !== undefined
        && requestedBeatId.length > 0
        && state.beats.some(beat => beat.beatId === requestedBeatId)
        ? requestedBeatId
        : (state.beats.at(-1)?.beatId ?? null)
      const resumeCursor: ResumeCursor = {
        returnState: state.phase as ResumeCursor['returnState'],
        beatId: resolvedBeatId,
        activePane: state.activePane,
        mathStepId: state.math.highlightedStepId,
        codeFilePath: state.code.activeFilePath,
        codeRevision: activeFile?.revision ?? null,
        simParams: event.simParamsSnapshot !== undefined
          ? { ...event.simParamsSnapshot }
          : (state.sim === null ? {} : { ...state.sim.params }),
        audioOffsetMs,
      }
      const next: CourseState = {
        ...state,
        phase: 'PAUSED_QA',
        activeQa: {
          qaSessionId: event.qaSessionId,
          anchor: normalizedAnchor,
          ...(event.question === undefined ? {} : { question: event.question }),
          ...(event.serializedContext === undefined ? {} : { serializedContext: event.serializedContext }),
          answerStatus: event.answerStatus ?? 'streaming',
          resumeCursor,
          ...(event.interruptedPresentModuleId === undefined
            ? {}
            : { interruptedPresentModuleId: event.interruptedPresentModuleId }),
        },
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'UPDATE_QA_STATUS': {
      const currentQa = state.activeQa
      if (currentQa === null || currentQa.qaSessionId !== event.qaSessionId) {
        throw new CourseError(
          `qaSessionId "${event.qaSessionId}" does not match active QA session "${currentQa?.qaSessionId ?? 'none'}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const next: CourseState = {
        ...state,
        activeQa: {
          ...currentQa,
          answerStatus: event.answerStatus,
          ...(event.answerText === undefined ? {} : { answerText: event.answerText }),
        },
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'RESUME_FROM_QA': {
      const currentQa = state.activeQa
      if (currentQa === null || currentQa.qaSessionId !== event.qaSessionId) {
        throw new CourseError(
          `qaSessionId "${event.qaSessionId}" does not match active QA session "${currentQa?.qaSessionId ?? 'none'}"`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const cursor = currentQa.resumeCursor
      const targetPhase = cursor.returnState
      const next: CourseState = {
        ...state,
        phase: targetPhase,
        activePane: cursor.activePane,
        math: {
          ...state.math,
          highlightedStepId: cursor.mathStepId,
        },
        code: {
          ...state.code,
          activeFilePath: cursor.codeFilePath,
        },
        sim: state.sim === null
          ? null
          : {
            ...state.sim,
            params: { ...cursor.simParams },
          },
        activeQa: null,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'WIDGET_USER_ACTION': {
      const moduleId = requireNonEmptyString(event.moduleId, 'moduleId')
      requireNonEmptyString(event.summary, 'summary')
      const scene = state.stage
      const existing = scene?.modules[moduleId]
      if (scene === undefined || existing === undefined || existing.kind !== 'widget') {
        return { state, previousPhase, nextPhase: state.phase, eventType: event.type }
      }
      if (event.specPatch === undefined) {
        return { state, previousPhase, nextPhase: state.phase, eventType: event.type }
      }
      const nextSpec = applyAndValidateWidgetPatch(existing.widgetType, existing.spec, event.specPatch)
      const nextModule: WidgetStageModule = {
        ...existing,
        spec: nextSpec,
        revision: existing.revision + 1,
      }
      const next: CourseState = {
        ...state,
        stage: {
          ...scene,
          modules: {
            ...scene.modules,
            [moduleId]: nextModule,
          },
        },
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'SET_PEDAGOGY_MODE': {
      const next: CourseState = {
        ...state,
        pedagogyMode: event.mode,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'STEER_COURSE': {
      const note = event.note?.trim()
      const entry = {
        signal: event.signal,
        atBeatIndex: state.beats.length,
        ...(note === undefined || note.length === 0 ? {} : { note }),
      }
      const nextHistory = [...(state.steeringHistory ?? []), entry].slice(-12)
      const next: CourseState = {
        ...state,
        steeringHistory: nextHistory,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'COMPLETE_COURSE': {
      if (state.activeCheckpoint !== null) {
        throw new CourseError(
          `cannot complete course while checkpoint "${state.activeCheckpoint.checkpointId}" is unsettled`,
          'COURSE_INVALID_TRANSITION',
        )
      }
      const summary = event.summary?.trim() || null
      const next: CourseState = {
        ...state,
        phase: 'COMPLETED',
        activeCheckpoint: null,
        activeQa: null,
        lastSummary: summary,
        unspokenVisualCount: 0,
      }
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    case 'ABORT_COURSE': {
      requireNonEmptyString(event.reason, 'reason')
      const next = createInitialCourseState(state.lastSummary)
      return { state: next, previousPhase, nextPhase: next.phase, eventType: event.type }
    }

    /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all CourseEvent variants */
    default:
      return assertNever(event, 'CourseEvent')
  }
}
