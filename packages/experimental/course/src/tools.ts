/**
 * Registration of the course lifecycle and teaching tools on `ctx.tools`.
 * All parameter and output schemas adhere strictly to `dsh-tools`'s enforced JSON Schema subset.
 * @module @deepseek-ai/dsh-course/tools
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { CourseError } from './errors.ts'
import type { CourseService } from './index.ts'
import { validateSimHtmlBundleProtocol } from './sim-protocol.ts'
import type {
  BeatSyncTarget,
  CheckpointAnchor,
  CodeHunk,
  CodeRunOutput,
  CoursePhase,
  SimControl,
  VerifiedArtifact,
} from './types.ts'
import {
  collectConsecutiveVisualAdvisories,
  collectSimBundleAdvisories,
  collectSpokenScriptAdvisories,
  requireNonEmptyString,
} from './validators.ts'

/** Lifecycle tool names gating `IDLE -> PLANNING -> TEACHING -> IDLE` transitions. */
export const COURSE_LIFECYCLE_TOOL_NAMES = [
  'course_start_planning',
  'course_commit_outline',
  'course_complete',
] as const

/** Teaching-stage tool names unlocked exclusively during `TEACHING`. */
export const COURSE_TEACHING_TOOL_NAMES = [
  'math_append_step',
  'code_apply_patch',
  'stage_mount_sim',
  'speak_beat',
  'checkpoint_prompt',
] as const

/** All tool names registered by `@deepseek-ai/dsh-course`. */
export const COURSE_TOOL_NAMES = [
  ...COURSE_LIFECYCLE_TOOL_NAMES,
  ...COURSE_TEACHING_TOOL_NAMES,
] as const

function requireSession(toolName: string, exec: ToolRunContext): Session {
  if (exec.agent === undefined) {
    throw new ToolContextUnavailableError(`${toolName} requires an Agent-backed Session`)
  }
  return exec.agent.session
}

function assertAllowedPhase(
  toolName: string,
  service: CourseService,
  session: Session,
  expectedPhase: CoursePhase,
): void {
  if (session.header.origin === 'side' || session.header.origin === 'subagent') {
    throw new CourseError(
      `tool "${toolName}" is forbidden inside a ${session.header.origin} session`,
      'COURSE_TOOL_FORBIDDEN_IN_STATE',
    )
  }
  const { phase } = service.getState(session)
  if (phase !== expectedPhase) {
    throw new CourseError(
      `tool "${toolName}" is only allowed in phase "${expectedPhase}" (current phase: "${phase}")`,
      'COURSE_TOOL_FORBIDDEN_IN_STATE',
    )
  }
}

function formatAdvisorySuffix(advisories: readonly string[] | undefined): string {
  if (advisories === undefined || advisories.length === 0) return ''
  return `\n[Advisory] ${advisories.join(' ')}`
}

/**
 * Register all course lifecycle and teaching tools on `ctx.tools` within one composite Cordis effect.
 * Disposing the returned function or unloading the fiber removes every tool atomically.
 * @param ctx - owning plugin context.
 * @param service - authoritative {@link CourseService} instance.
 * @returns disposer that unregisters all course tools.
 */
export function registerCourseTools(ctx: Context, service: CourseService): () => void {
  const unspokenVisualCounts = new WeakMap<Session, number>()

  function recordVisualAndCollectAdvisories(
    session: Session,
    extra: readonly string[] = [],
  ): readonly string[] {
    const nextCount = (unspokenVisualCounts.get(session) ?? 0) + 1
    unspokenVisualCounts.set(session, nextCount)
    return [...collectConsecutiveVisualAdvisories(nextCount), ...extra]
  }

  function resetUnspokenVisualCount(session: Session): void {
    unspokenVisualCounts.set(session, 0)
  }
  const courseStartPlanning = defineTool({
    name: 'course_start_planning',
    environment: 'independent',
    description:
      'Enter course PLANNING phase from IDLE for a requested topic. '
      + 'Records the topic, learning goal, target level, and estimated beat count before verification.',
    parameters: {
      topic: {
        type: 'string',
        required: true,
        description: 'Topic of the interactive course to prepare.',
      },
      outline_goal: {
        type: 'string',
        description: 'Concise learning objectives the learner should master by the end of the lesson.',
      },
      target_level: {
        type: 'string',
        description: 'Target audience background or difficulty level (e.g. "high-school", "undergraduate").',
      },
      planned_beats_count: {
        type: 'integer',
        description: 'Estimated number of teaching beats (>= 1) planned for the lesson.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          state: { type: 'string', const: 'PLANNING', required: true },
          topic: { type: 'string', required: true },
          planned_beats_count: { type: 'integer' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: `Course planning started for "${value.topic}" (state: PLANNING${
            value.planned_beats_count === undefined ? '' : `, planned beats: ${value.planned_beats_count}`
          }). Verify formulas, code, and simulation HTML before calling course_commit_outline.`,
        },
      ],
      presentationMeta: (_args, value) => ({
        courseTool: 'course_start_planning',
        topic: value.topic,
        ...(value.planned_beats_count === undefined ? {} : { plannedBeatsCount: value.planned_beats_count }),
      }),
    },
    isConcurrencySafe: () => false,
    execute(args, exec) {
      const session = requireSession('course_start_planning', exec)
      assertAllowedPhase('course_start_planning', service, session, 'IDLE')
      const result = service.startPlanning(session, {
        topic: args.topic,
        ...(args.outline_goal === undefined ? {} : { outlineGoal: args.outline_goal }),
        ...(args.target_level === undefined ? {} : { targetLevel: args.target_level }),
        ...(args.planned_beats_count === undefined ? {} : { plannedBeatsCount: args.planned_beats_count }),
      })
      resetUnspokenVisualCount(session)
      const plannedBeats = result.state.planningBeatsCount
      return Promise.resolve({
        ok: true,
        state: 'PLANNING' as const,
        topic: result.state.planningTopic ?? args.topic.trim(),
        ...(plannedBeats === null || plannedBeats === undefined ? {} : { planned_beats_count: plannedBeats }),
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: `Start course planning: ${args.topic}`,
      kind: 'other',
      rawInput: args.topic,
    }),
  })

  const courseCommitOutline = defineTool({
    name: 'course_commit_outline',
    environment: 'independent',
    description:
      'Commit the verified lesson outline and artifacts during PLANNING, transitioning PLANNING -> TEACHING '
      + 'and unlocking the 5 teaching stage tools.',
    parameters: {
      course_id: {
        type: 'string',
        description: 'Optional stable course identifier; generated automatically when omitted.',
      },
      title: {
        type: 'string',
        required: true,
        description: 'Lesson title displayed on the Course Stage header.',
      },
      beats_count: {
        type: 'integer',
        required: true,
        description: 'Total planned number of teaching beats (>= 1).',
      },
      verified_artifacts: {
        type: 'array',
        description: 'List of math, code, or simulation artifacts verified during PLANNING.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: {
              type: 'string',
              required: true,
              enum: ['math', 'code', 'sim'],
              description: 'Course stage pane for the verified artifact.',
            },
            label: {
              type: 'string',
              required: true,
              description: 'Short artifact identifier or title.',
            },
            summary: {
              type: 'string',
              description: 'Brief verification result (e.g. checked formula identity or script output).',
            },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          state: { type: 'string', const: 'TEACHING', required: true },
          course_id: { type: 'string', required: true },
          title: { type: 'string', required: true },
          beats_count: { type: 'integer', required: true },
          verified_artifacts_count: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: `Course outline "${value.title}" committed (${value.beats_count} beats, ${value.verified_artifacts_count} verified artifacts). Teaching tools are now unlocked.`,
        },
      ],
      presentationMeta: (_args, value) => ({
        courseTool: 'course_commit_outline',
        courseId: value.course_id,
        title: value.title,
        beatsCount: value.beats_count,
        verifiedArtifactsCount: value.verified_artifacts_count,
      }),
    },
    isConcurrencySafe: () => false,
    execute(args, exec) {
      const session = requireSession('course_commit_outline', exec)
      assertAllowedPhase('course_commit_outline', service, session, 'PLANNING')
      const verifiedArtifacts: readonly VerifiedArtifact[] | undefined = args.verified_artifacts?.map(
        (artifact, index) => {
          const label = requireNonEmptyString(artifact.label, `verified_artifacts[${index}].label`)
          return {
            kind: artifact.kind,
            label,
            ...(artifact.summary === undefined ? {} : { summary: artifact.summary.trim() }),
          }
        },
      )
      const courseId = args.course_id !== undefined && args.course_id.trim().length > 0
        ? args.course_id
        : `course-${randomUUID().slice(0, 8)}`
      const result = service.commitOutline(session, {
        courseId,
        title: args.title,
        beatsCount: args.beats_count,
        ...(verifiedArtifacts === undefined ? {} : { verifiedArtifacts }),
      })
      resetUnspokenVisualCount(session)
      const outline = result.state.outline
      return Promise.resolve({
        ok: true,
        state: 'TEACHING' as const,
        course_id: outline?.courseId ?? courseId.trim(),
        title: outline?.title ?? args.title.trim(),
        beats_count: outline?.beatsCount ?? args.beats_count,
        verified_artifacts_count: outline?.verifiedArtifacts.length ?? 0,
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: `Commit course outline: ${args.title}`,
      kind: 'other',
      rawInput: `${args.title} (${args.beats_count} beats)`,
    }),
  })

  const courseComplete = defineTool({
    name: 'course_complete',
    environment: 'independent',
    description:
      'Conclude the active interactive course during TEACHING with a summary, transitioning TEACHING -> IDLE.',
    parameters: {
      summary: {
        type: 'string',
        required: true,
        description: 'Concise recap of key concepts, takeaways, and next practice suggestions.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          state: { type: 'string', const: 'IDLE', required: true },
          summary: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        { type: 'text', text: `Course completed (state: IDLE). Summary: ${value.summary}` },
      ],
      presentationMeta: (_args, value) => ({
        courseTool: 'course_complete',
        summary: value.summary,
      }),
    },
    isConcurrencySafe: () => false,
    execute(args, exec) {
      const session = requireSession('course_complete', exec)
      assertAllowedPhase('course_complete', service, session, 'TEACHING')
      const summary = requireNonEmptyString(args.summary, 'summary')
      const result = service.completeCourse(session, summary)
      resetUnspokenVisualCount(session)
      return Promise.resolve({
        ok: true,
        state: 'IDLE' as const,
        summary: result.state.lastSummary ?? summary,
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Complete course',
      kind: 'other',
      rawInput: args.summary,
    }),
  })

  const mathAppendStep = defineTool({
    name: 'math_append_step',
    environment: 'independent',
    description:
      'Append one KaTeX derivation step to the Math Board during TEACHING. '
      + 'Keep latex strictly symbolic (no surrounding $ or $$ delimiters); put spoken explanation in speak_beat.',
    parameters: {
      beat_id: {
        type: 'string',
        required: true,
        description: 'Teaching beat identifier aligning this step with speak_beat.',
      },
      step_id: {
        type: 'string',
        required: true,
        description: 'Unique step identifier on the current Math Board (e.g. "step-1").',
      },
      latex: {
        type: 'string',
        required: true,
        description: 'Rigorous LaTeX expression without outer $ or $$ delimiters.',
      },
      label: {
        type: 'string',
        description: 'Short step title or derivation justification (e.g. "Differentiate both sides").',
      },
      display_mode: {
        type: 'boolean',
        default: true,
        description: 'True for centered display equation block; false for inline math.',
      },
      highlight: {
        type: 'boolean',
        default: true,
        description: 'Whether to immediately focus and highlight this step.',
      },
      derived_from: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional list of earlier step_id values this step derives from.',
      },
      clear_board: {
        type: 'boolean',
        default: false,
        description: 'Set true to clear existing Math Board steps before appending this step.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          step_id: { type: 'string', required: true },
          step_index: { type: 'integer', required: true },
          total_steps: { type: 'integer', required: true },
          advisories: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: `Math step "${value.step_id}" appended (index ${value.step_index}, total ${value.total_steps}).${formatAdvisorySuffix(value.advisories)}`,
        },
      ],
      presentationMeta: (args, value) => ({
        courseTool: 'math_append_step',
        beatId: args.beat_id,
        stepId: value.step_id,
        stepIndex: value.step_index,
        totalSteps: value.total_steps,
      }),
    },
    isConcurrencySafe: () => false,
    execute(args, exec) {
      const session = requireSession('math_append_step', exec)
      assertAllowedPhase('math_append_step', service, session, 'TEACHING')
      const result = service.applyMathStep(session, {
        beatId: args.beat_id,
        stepId: args.step_id,
        latex: args.latex,
        ...(args.label === undefined ? {} : { label: args.label }),
        ...(args.display_mode === undefined ? {} : { displayMode: args.display_mode }),
        ...(args.highlight === undefined ? {} : { highlight: args.highlight }),
        ...(args.derived_from === undefined ? {} : { derivedFrom: args.derived_from }),
        ...(args.clear_board === undefined ? {} : { clearBoard: args.clear_board }),
      })
      const steps = result.state.math.steps
      const advisories = recordVisualAndCollectAdvisories(session)
      return Promise.resolve({
        ok: true,
        step_id: args.step_id.trim(),
        step_index: steps.length - 1,
        total_steps: steps.length,
        ...(advisories.length === 0 ? {} : { advisories: [...advisories] }),
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: args.label ? `Math step: ${args.label}` : `Math step: ${args.step_id}`,
      kind: 'other',
      rawInput: args.latex,
    }),
  })

  const codeApplyPatch = defineTool({
    name: 'code_apply_patch',
    environment: 'independent',
    description:
      'Initialize or incrementally patch a code buffer on the Code Stage during TEACHING, '
      + 'with optional 1-based line highlights and verified execution output.',
    parameters: {
      beat_id: {
        type: 'string',
        required: true,
        description: 'Teaching beat identifier.',
      },
      file_path: {
        type: 'string',
        required: true,
        description: 'Logical file name or relative path on the Code Stage (e.g. "main.py").',
      },
      language: {
        type: 'string',
        required: true,
        description: 'Language identifier for Code Stage highlighting (e.g. "python", "typescript", "cpp").',
      },
      mode: {
        type: 'string',
        required: true,
        enum: ['replace', 'hunks'],
        description: '"replace" writes full_content; "hunks" applies non-overlapping 1-based line hunks.',
      },
      base_revision: {
        type: 'integer',
        description: 'Optional optimistic concurrency revision; mismatches fail with COURSE_PATCH_CONFLICT.',
      },
      full_content: {
        type: 'string',
        description: 'Complete file content, required when mode is "replace".',
      },
      hunks: {
        type: 'array',
        description: 'Ordered non-overlapping 1-based line edits, required when mode is "hunks".',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            start_line: {
              type: 'integer',
              required: true,
              description: '1-based start line (may equal line_count + 1 to append).',
            },
            delete_count: {
              type: 'integer',
              required: true,
              description: 'Number of existing lines deleted starting at start_line (>= 0).',
            },
            insert_lines: {
              type: 'array',
              required: true,
              items: { type: 'string' },
              description: 'Lines inserted at start_line.',
            },
            annotation: {
              type: 'string',
              description: 'Short teaching annotation anchored to this hunk.',
            },
          },
        },
      },
      highlight_lines: {
        type: 'array',
        items: { type: 'integer' },
        description: '1-based line numbers to highlight for the current explanation.',
      },
      run_output: {
        type: 'object',
        additionalProperties: false,
        description: 'Optional sandbox execution output to display beside the code.',
        properties: {
          command: { type: 'string', description: 'Executed command string.' },
          stdout: { type: 'string', required: true, description: 'Captured standard output.' },
          stderr: { type: 'string', required: true, description: 'Captured standard error.' },
          exit_code: { type: 'integer', required: true, description: 'Process exit code (0 on success).' },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          file_path: { type: 'string', required: true },
          revision: { type: 'integer', required: true },
          line_count: { type: 'integer', required: true },
          changed_lines: { type: 'array', required: true, items: { type: 'integer' } },
          advisories: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: `Code buffer "${value.file_path}" updated to rev ${value.revision} (${value.line_count} lines).${formatAdvisorySuffix(value.advisories)}`,
        },
      ],
      presentationMeta: (args, value) => ({
        courseTool: 'code_apply_patch',
        beatId: args.beat_id,
        filePath: value.file_path,
        revision: value.revision,
        changedLines: value.changed_lines,
      }),
    },
    isConcurrencySafe: () => false,
    execute(args, exec) {
      const session = requireSession('code_apply_patch', exec)
      assertAllowedPhase('code_apply_patch', service, session, 'TEACHING')
      const hunks: readonly CodeHunk[] | undefined = args.hunks?.map(hunk => ({
        start_line: hunk.start_line,
        delete_count: hunk.delete_count,
        insert_lines: hunk.insert_lines,
        ...(hunk.annotation === undefined ? {} : { annotation: hunk.annotation }),
      }))
      const runOutput: CodeRunOutput | undefined = args.run_output === undefined
        ? undefined
        : {
          ...(args.run_output.command === undefined ? {} : { command: args.run_output.command }),
          stdout: args.run_output.stdout,
          stderr: args.run_output.stderr,
          exit_code: args.run_output.exit_code,
        }

      const result = service.applyCodePatch(session, {
        beatId: args.beat_id,
        filePath: args.file_path,
        language: args.language,
        mode: args.mode,
        ...(args.base_revision === undefined ? {} : { baseRevision: args.base_revision }),
        ...(args.full_content === undefined ? {} : { fullContent: args.full_content }),
        ...(hunks === undefined ? {} : { hunks }),
        ...(args.highlight_lines === undefined ? {} : { highlightLines: args.highlight_lines }),
        ...(runOutput === undefined ? {} : { runOutput }),
      })

      const normalizedPath = args.file_path.trim()
      const file = result.state.code.files[normalizedPath]
      const lineCount = file === undefined || file.content.length === 0 ? 0 : file.content.split('\n').length
      const advisories = recordVisualAndCollectAdvisories(session)
      return Promise.resolve({
        ok: true,
        file_path: normalizedPath,
        revision: file?.revision ?? 1,
        line_count: lineCount,
        changed_lines: [...(result.changedLines ?? [])],
        ...(advisories.length === 0 ? {} : { advisories: [...advisories] }),
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: `Code ${args.mode}: ${args.file_path}`,
      kind: 'edit',
      rawInput: args.file_path,
    }),
  })

  const stageMountSim = defineTool({
    name: 'stage_mount_sim',
    environment: 'independent',
    description:
      'Mount a self-contained Canvas or SVG interactive simulation onto the Interactive Sim stage during TEACHING, '
      + 'along with bidirectional parameter controls synced over postMessage.',
    parameters: {
      beat_id: {
        type: 'string',
        required: true,
        description: 'Teaching beat identifier.',
      },
      sim_id: {
        type: 'string',
        required: true,
        description: 'Simulation identifier; remounting the same sim_id recreates the sandboxed iframe.',
      },
      title: {
        type: 'string',
        required: true,
        description: 'Simulation panel title.',
      },
      renderer: {
        type: 'string',
        required: true,
        enum: ['canvas', 'svg'],
        description: 'Primary rendering surface of the simulation.',
      },
      html_bundle: {
        type: 'string',
        required: true,
        description: 'Self-contained HTML/JS/CSS simulation bundle (no external network requests).',
      },
      controls: {
        type: 'array',
        required: true,
        description: 'Host-rendered interactive parameter controls synchronized with the simulation.',
        items: {
          oneOf: [
            {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: { type: 'string', const: 'slider', required: true },
                name: { type: 'string', required: true, description: 'Parameter key.' },
                label: { type: 'string', required: true, description: 'Control label.' },
                unit: { type: 'string', description: 'Optional physical unit.' },
                min: { type: 'number', required: true },
                max: { type: 'number', required: true },
                step: { type: 'number', required: true },
                default_value: { type: 'number', required: true },
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: { type: 'string', const: 'toggle', required: true },
                name: { type: 'string', required: true },
                label: { type: 'string', required: true },
                default_value: { type: 'boolean', required: true },
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: { type: 'string', const: 'select', required: true },
                name: { type: 'string', required: true },
                label: { type: 'string', required: true },
                options: { type: 'array', required: true, items: { type: 'string' } },
                default_value: { type: 'string', required: true },
              },
            },
          ],
        },
      },
      auto_play: {
        type: 'boolean',
        default: true,
        description: 'Whether to start animation immediately after iframe handshake.',
      },
      aspect_ratio: {
        type: 'string',
        enum: ['16:9', '4:3', '1:1'],
        default: '16:9',
        description: 'Recommended simulation viewport aspect ratio.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          sim_id: { type: 'string', required: true },
          control_names: { type: 'array', required: true, items: { type: 'string' } },
          bundle_bytes: { type: 'integer', required: true },
          advisories: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: `Simulation "${value.sim_id}" mounted (${value.bundle_bytes} bytes, controls: ${value.control_names.join(', ') || 'none'}).${formatAdvisorySuffix(value.advisories)}`,
        },
      ],
      presentationMeta: (args, value) => ({
        courseTool: 'stage_mount_sim',
        beatId: args.beat_id,
        simId: value.sim_id,
        title: args.title,
        controlNames: value.control_names,
      }),
    },
    isConcurrencySafe: () => false,
    execute(args, exec) {
      const session = requireSession('stage_mount_sim', exec)
      assertAllowedPhase('stage_mount_sim', service, session, 'TEACHING')
      const protocolCheck = validateSimHtmlBundleProtocol(args.html_bundle)
      if (!protocolCheck.ok) {
        throw new CourseError(protocolCheck.message, 'COURSE_INVALID_INPUT')
      }
      const controls: SimControl[] = args.controls.map((control) => {
        if (control.kind === 'slider') {
          return {
            kind: 'slider',
            name: control.name,
            label: control.label,
            ...(control.unit === undefined ? {} : { unit: control.unit }),
            min: control.min,
            max: control.max,
            step: control.step,
            default_value: control.default_value,
          }
        }
        if (control.kind === 'toggle') {
          return {
            kind: 'toggle',
            name: control.name,
            label: control.label,
            default_value: control.default_value,
          }
        }
        return {
          kind: 'select',
          name: control.name,
          label: control.label,
          options: control.options,
          default_value: control.default_value,
        }
      })

      const result = service.mountSim(session, {
        beatId: args.beat_id,
        simId: args.sim_id,
        title: args.title,
        renderer: args.renderer,
        htmlBundle: args.html_bundle,
        controls,
        ...(args.auto_play === undefined ? {} : { autoPlay: args.auto_play }),
        ...(args.aspect_ratio === undefined ? {} : { aspectRatio: args.aspect_ratio }),
      })

      const bundleBytes = result.bundleBytes ?? Buffer.byteLength(args.html_bundle, 'utf8')
      const advisories = recordVisualAndCollectAdvisories(session, collectSimBundleAdvisories(bundleBytes))
      return Promise.resolve({
        ok: true,
        sim_id: args.sim_id.trim(),
        control_names: controls.map(control => control.name.trim()),
        bundle_bytes: bundleBytes,
        ...(advisories.length === 0 ? {} : { advisories: [...advisories] }),
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: `Mount simulation: ${args.title}`,
      kind: 'other',
      rawInput: args.sim_id,
    }),
  })

  const speakBeat = defineTool({
    name: 'speak_beat',
    environment: 'independent',
    description:
      'Emit the pure spoken Chinese narration for one teaching beat during TEACHING. '
      + 'spoken_script must contain natural spoken words only—no LaTeX ($ or \\commands), Markdown code, or HTML tags.',
    parameters: {
      beat_id: {
        type: 'string',
        required: true,
        description: 'Beat identifier matching visual stage updates in this beat.',
      },
      spoken_script: {
        type: 'string',
        required: true,
        description: 'Pure spoken Chinese narration without LaTeX commands, Markdown syntax, or raw code tokens.',
      },
      sync_target: {
        type: 'object',
        additionalProperties: false,
        description: 'Optional visual focus target synchronized when this beat plays.',
        properties: {
          pane: {
            type: 'string',
            required: true,
            enum: ['math', 'code', 'sim'],
            description: 'Stage pane to focus.',
          },
          math_step_id: { type: 'string', description: 'Math step_id to highlight when pane is "math".' },
          code_lines: {
            type: 'array',
            items: { type: 'integer' },
            description: '1-based code lines to highlight when pane is "code".',
          },
          sim_id: { type: 'string', description: 'Simulation id to focus when pane is "sim".' },
        },
      },
      speech_rate: {
        type: 'number',
        default: 1,
        description: 'Relative speech rate multiplier (runtime range [0.7, 1.5]).',
      },
      pause_after_ms: {
        type: 'integer',
        default: 300,
        description: 'Pause duration after this beat in milliseconds (runtime range [0, 3000]).',
      },
      prefetch_hint: {
        type: 'string',
        description: 'Optional brief hint of the next beat for client prefetch display.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          beat_id: { type: 'string', required: true },
          beat_seq: { type: 'integer', required: true },
          char_count: { type: 'integer', required: true },
          advisories: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: `Beat "${value.beat_id}" queued (#${value.beat_seq}, ${value.char_count} chars).${formatAdvisorySuffix(value.advisories)}`,
        },
      ],
      presentationMeta: (_args, value) => ({
        courseTool: 'speak_beat',
        beatId: value.beat_id,
        beatSeq: value.beat_seq,
        charCount: value.char_count,
      }),
    },
    isConcurrencySafe: () => false,
    execute(args, exec) {
      const session = requireSession('speak_beat', exec)
      assertAllowedPhase('speak_beat', service, session, 'TEACHING')
      const syncTarget: BeatSyncTarget | undefined = args.sync_target === undefined
        ? undefined
        : {
          pane: args.sync_target.pane,
          ...(args.sync_target.math_step_id === undefined ? {} : { mathStepId: args.sync_target.math_step_id }),
          ...(args.sync_target.code_lines === undefined ? {} : { codeLines: args.sync_target.code_lines }),
          ...(args.sync_target.sim_id === undefined ? {} : { simId: args.sync_target.sim_id }),
        }

      const result = service.speakBeat(session, {
        beatId: args.beat_id,
        spokenScript: args.spoken_script,
        ...(syncTarget === undefined ? {} : { syncTarget }),
        ...(args.speech_rate === undefined ? {} : { speechRate: args.speech_rate }),
        ...(args.pause_after_ms === undefined ? {} : { pauseAfterMs: args.pause_after_ms }),
        ...(args.prefetch_hint === undefined ? {} : { prefetchHint: args.prefetch_hint }),
      })

      const committed = result.state.beats.at(-1)
      resetUnspokenVisualCount(session)
      const spokenText = committed?.spokenScript ?? args.spoken_script.trim()
      const advisories = collectSpokenScriptAdvisories(spokenText)
      return Promise.resolve({
        ok: true,
        beat_id: committed?.beatId ?? args.beat_id.trim(),
        beat_seq: committed?.beatSeq ?? result.state.beats.length,
        char_count: spokenText.length,
        ...(advisories.length === 0 ? {} : { advisories: [...advisories] }),
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: `Speak beat: ${args.beat_id}`,
      kind: 'other',
      rawInput: args.spoken_script,
    }),
  })

  const checkpointPrompt = defineTool({
    name: 'checkpoint_prompt',
    environment: 'independent',
    description:
      'Open an interactive comprehension checkpoint during TEACHING. Transitions the course to CHECKPOINT '
      + 'and concludes the current turn until the student submits an answer or skips.',
    parameters: {
      beat_id: {
        type: 'string',
        required: true,
        description: 'Teaching beat identifier that triggered this checkpoint.',
      },
      checkpoint_id: {
        type: 'string',
        required: true,
        description: 'Unique identifier for this checkpoint (e.g. "cp-1").',
      },
      kind: {
        type: 'string',
        required: true,
        enum: ['single_choice', 'short_answer', 'predict_sim'],
        description: 'Checkpoint interaction format.',
      },
      question: {
        type: 'string',
        required: true,
        description: 'Prompt text shown to the student (Markdown and LaTeX allowed).',
      },
      spoken_prompt: {
        type: 'string',
        description: 'Optional pure spoken Chinese narration introducing the checkpoint.',
      },
      options: {
        type: 'array',
        description: 'Selectable options, required (at least 2) when kind is "single_choice".',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true, description: 'Option key (e.g. "A", "B").' },
            label: { type: 'string', required: true, description: 'Option display text.' },
          },
        },
      },
      anchor: {
        type: 'object',
        additionalProperties: false,
        description: 'Optional stage anchor tied to this checkpoint.',
        properties: {
          pane: { type: 'string', required: true, enum: ['math', 'code', 'sim'] },
          ref_id: { type: 'string', description: 'Referenced step_id, file_path, or sim_id.' },
        },
      },
      allow_skip: {
        type: 'boolean',
        default: true,
        description: 'Whether the student may skip this checkpoint.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          checkpoint_id: { type: 'string', required: true },
          state: { type: 'string', const: 'CHECKPOINT', required: true },
        },
      },
      render: (_args, value) => [
        { type: 'text', text: `Checkpoint "${value.checkpoint_id}" opened; waiting for student response.` },
      ],
      presentationMeta: (args, value) => ({
        courseTool: 'checkpoint_prompt',
        beatId: args.beat_id,
        checkpointId: value.checkpoint_id,
        kind: args.kind,
      }),
    },
    isConcurrencySafe: () => false,
    execute(args, exec) {
      const session = requireSession('checkpoint_prompt', exec)
      assertAllowedPhase('checkpoint_prompt', service, session, 'TEACHING')
      const anchor: CheckpointAnchor | undefined = args.anchor === undefined
        ? undefined
        : {
          pane: args.anchor.pane,
          ...(args.anchor.ref_id === undefined ? {} : { refId: args.anchor.ref_id }),
        }

      service.enterCheckpoint(session, {
        checkpointId: args.checkpoint_id,
        beatId: args.beat_id,
        kind: args.kind,
        question: args.question,
        ...(args.spoken_prompt === undefined ? {} : { spokenPrompt: args.spoken_prompt }),
        ...(args.options === undefined ? {} : { options: args.options }),
        ...(anchor === undefined ? {} : { anchor }),
        ...(args.allow_skip === undefined ? {} : { allowSkip: args.allow_skip }),
      })

      resetUnspokenVisualCount(session)
      exec.concludeTurn()
      return Promise.resolve({
        ok: true,
        checkpoint_id: args.checkpoint_id.trim(),
        state: 'CHECKPOINT' as const,
      })
    },
    presentCall: args => ({
      card: 'generic',
      title: `Checkpoint: ${args.checkpoint_id}`,
      kind: 'other',
      rawInput: args.question,
    }),
  })

  // oxlint-disable-next-line typescript/no-misused-promises -- synchronous cleanup preserves Cordis disposer identity
  return ctx.effect(function* () {
    yield ctx.tools.register(courseStartPlanning)
    yield ctx.tools.register(courseCommitOutline)
    yield ctx.tools.register(courseComplete)
    yield ctx.tools.register(mathAppendStep)
    yield ctx.tools.register(codeApplyPatch)
    yield ctx.tools.register(stageMountSim)
    yield ctx.tools.register(speakBeat)
    yield ctx.tools.register(checkpointPrompt)
  }, 'course: tools')
}
