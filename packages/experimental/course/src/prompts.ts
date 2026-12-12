/**
 * Phase-scoped system prompt sections, Teaching Assistant Q&A prompt, and bundled
 * `interactive-course` skill registration for `@deepseek-ai/dsh-course`.
 * @module @deepseek-ai/dsh-course/prompts
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { assertNever } from './assert-never.ts'
import { CourseError } from './errors.ts'
import type { CourseService } from './index.ts'
import type { CourseState } from './types.ts'

/** SystemPrompt section name for dynamic phase-scoped course instructions. */
export const COURSE_PROMPT_SECTION_NAME = 'course:phase-guidance' as const

/** SystemPrompt section name injected inside forked Q&A Teaching Assistant child sessions. */
export const COURSE_QA_TUTOR_SECTION_NAME = 'course:qa-tutor' as const

/** Bundled skill name registered on `ctx.skills` for on-demand course guidance. */
export const COURSE_SKILL_NAME = 'interactive-course' as const

/** Parsed frontmatter + body of the bundled `skills/interactive-course.md` file. */
export interface ParsedCourseSkill {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string | undefined
  readonly content: string
}

/**
 * Resolve the absolute filesystem path of the packaged `skills/interactive-course.md` file.
 * Works identically from both source-plane `src/prompts.ts` and built `lib/index.js`.
 * @returns absolute file path to `skills/interactive-course.md`.
 */
export function resolveCourseSkillPath(): string {
  return fileURLToPath(new URL('../skills/interactive-course.md', import.meta.url))
}

/**
 * Parse YAML frontmatter (`name`, `description`, optional `whenToUse`) and Markdown body
 * from a bundled course skill file.
 * @param raw - raw UTF-8 Markdown content starting with `---` frontmatter.
 * @returns parsed skill metadata and body content.
 * @throws {CourseError} if frontmatter or required metadata fields are missing.
 */
export function parseCourseSkillMarkdown(raw: string): ParsedCourseSkill {
  const normalized = raw.replace(/\r\n/g, '\n')
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(normalized)
  if (match === null) {
    throw new CourseError('course skill markdown is missing YAML frontmatter', 'COURSE_INVALID_INPUT')
  }
  const frontmatterText = match[1] ?? ''
  const body = (match[2] ?? '').trim()
  const fields: Record<string, string> = {}
  for (const line of frontmatterText.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue
    const sep = trimmed.indexOf(':')
    if (sep <= 0) continue
    const key = trimmed.slice(0, sep).trim()
    const rawValue = trimmed.slice(sep + 1).trim()
    fields[key] = rawValue.replace(/^["']|["']$/g, '')
  }
  const name = fields['name']?.trim() ?? ''
  const description = fields['description']?.trim() ?? ''
  const whenToUse = fields['whenToUse']?.trim()
  if (name.length === 0 || description.length === 0 || body.length === 0) {
    throw new CourseError(
      'course skill markdown requires non-empty name, description, and body',
      'COURSE_INVALID_INPUT',
    )
  }
  return {
    name,
    description,
    ...(whenToUse === undefined || whenToUse.length === 0 ? {} : { whenToUse }),
    content: body,
  }
}

/**
 * Load and parse the bundled `interactive-course` skill Markdown from disk.
 * @param skillPath - optional override path; defaults to {@link resolveCourseSkillPath}.
 * @returns resolved file path and parsed skill definition.
 */
export function loadCourseSkillMarkdown(
  skillPath: string = resolveCourseSkillPath(),
): { readonly path: string; readonly skill: ParsedCourseSkill } {
  const raw = readFileSync(skillPath, 'utf8')
  return {
    path: skillPath,
    skill: parseCourseSkillMarkdown(raw),
  }
}

/**
 * Render concise phase-scoped course instructions for the current Session state.
 * Returns `''` in `IDLE` and for forked side/subagent sessions so normal non-course
 * chats incur zero system-prompt and KV-cache overhead.
 * @param state - current projected {@link CourseState} of the Session.
 * @param sessionOrigin - Session header origin (`'side'` / `'subagent'` suppress main-course guidance).
 * @returns phase guidance text, or empty string when inactive.
 */
export function renderCoursePhasePrompt(
  state: CourseState,
  sessionOrigin?: SessionHeader['origin'],
): string {
  if (sessionOrigin === 'side' || sessionOrigin === 'subagent') {
    return ''
  }

  switch (state.phase) {
    case 'IDLE':
      return ''

    case 'PLANNING': {
      const details: string[] = []
      if (state.planningTopic !== null) details.push(`Topic: ${state.planningTopic}`)
      if (state.planningGoal !== null) details.push(`Goal: ${state.planningGoal}`)
      if (state.planningTargetLevel !== null) details.push(`Level: ${state.planningTargetLevel}`)
      if (state.planningBeatsCount !== null && state.planningBeatsCount !== undefined) {
        details.push(`Planned beats: ${state.planningBeatsCount}`)
      }
      const header = details.length > 0 ? ` (${details.join('; ')})` : ''
      return [
        `[Course Phase: PLANNING${header}]`,
        'Teaching stage tools are locked until you verify every artifact and call `course_commit_outline`.',
        'Before calling `course_commit_outline`:',
        '1. Use `bash` / Python to verify mathematical derivations and numeric values (if no shell tool is available, verify analytically and do not stall).',
        '2. Run all example code snippets to confirm they execute without error.',
        '3. Ensure any interactive simulation HTML is self-contained (zero external URLs), compact (<= 4 KB / 4096 bytes), and implements the `dsh-course-sim/v1` handshake (`HOST_INIT` -> `SIM_INIT_ACK`).',
        '4. Call `course_commit_outline` with the lesson title, beat count, and `verified_artifacts` to enter TEACHING.',
      ].join('\n')
    }

    case 'TEACHING': {
      const outline = state.outline
      const progress = outline === null
        ? ''
        : ` (${outline.title}; beat ${state.beats.length}/${outline.beatsCount})`
      return [
        `[Course Phase: TEACHING${progress}]`,
        'Follow these strict beat-pacing and narration rules:',
        '- Strictly alternate 1 visual stage action (`math_append_step`, `code_apply_patch`, or `stage_mount_sim`) -> 1 `speak_beat` sharing the same `beat_id`. NEVER call 2+ consecutive `math_append_step` or visual tools silently before speaking one long narration.',
        '- Emit 1 to 3 beats per turn; keep each `speak_beat.spoken_script` concise (~60-150 CJK characters or ~35-70 English words).',
        '- Insert `checkpoint_prompt` at key conceptual turns to check learner understanding.',
        '- `speak_beat.spoken_script` MUST be pure natural spoken language matching the learner\'s language: NEVER include `$`, LaTeX commands (`\\frac`, `\\sqrt`), backticks, Markdown (`**`, `#`, code fences), HTML tags, or bare ASCII variable/Greek tokens inside CJK text (`omega`, `k`, `m`, `x`, `t`). Pronounce variables and Greek letters naturally in the learner\'s language (e.g. ω -> "欧米伽"/"角频率" or "omega", k -> "劲度系数" or "spring stiffness", m -> "质量" or "mass").',
        '- Any `stage_mount_sim.html_bundle` MUST be self-contained, compact (<= 4 KB / 4096 bytes), and use `window.DshSim` (or implement `dsh-course-sim/v1` with `SIM_INIT_ACK`).',
        '- When the lesson is finished, call `course_complete` with a concise `summary`.',
      ].join('\n')
    }

    case 'CHECKPOINT': {
      const cp = state.activeCheckpoint
      const label = cp === null ? 'active checkpoint' : `checkpoint "${cp.checkpointId}"`
      return [
        '[Course Phase: CHECKPOINT]',
        `Waiting for the learner to submit or skip ${label}. Do not call course stage or lifecycle tools until the checkpoint is settled.`,
      ].join('\n')
    }

    case 'PAUSED_QA':
      return [
        '[Course Phase: PAUSED_QA]',
        'The main lesson is paused while the learner asks a question in a forked Q&A side session. Wait until the learner returns to class before continuing.',
      ].join('\n')

    /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all CoursePhase variants */
    default:
      return assertNever(state.phase, 'CoursePhase')
  }
}

/**
 * Build the scoped Teaching Assistant system prompt injected into a forked Q&A side Session.
 * @param serializedContext - structured stage anchor context captured when raising a hand.
 * @returns concise tutor guidance keeping the side session focused on the circled anchor.
 */
export function buildCourseQaTutorPrompt(serializedContext: string): string {
  const focusPreview = serializedContext.trim()
  return [
    '[Course Q&A Teaching Assistant]',
    'You are answering a learner who paused an interactive lesson to ask about a specific circled item on the Course Stage.',
    '- Focus directly on the circled anchor and the learner\'s question; go straight to the core insight in 150-300 Chinese characters unless the learner explicitly asks for a full derivation.',
    '- Write crisp plain paragraphs (math notation allowed); avoid multi-level headings (`##`/`###`), horizontal dividers (`---`), or long essay outlines.',
    '- NEVER call main-course lifecycle or stage tools (`course_start_planning`, `course_commit_outline`, `course_complete`, `math_append_step`, `code_apply_patch`, `stage_mount_sim`, `speak_beat`, `checkpoint_prompt`).',
    ...(focusPreview.length === 0 ? [] : ['', 'Captured stage context:', focusPreview]),
  ].join('\n')
}

/**
 * Register the dynamic phase-scoped course prompt section on `ctx.systemPrompt`.
 * Produces zero text while a Session is `IDLE` (no KV-cache overhead for normal chats).
 * @param ctx - plugin context providing `systemPrompt`.
 * @param service - authoritative {@link CourseService} instance.
 * @returns Cordis effect disposer removing the prompt section.
 */
export function registerCoursePrompts(ctx: Context, service: CourseService): () => void {
  const order = ctx.systemPrompt.getSectionOrder('PLAN_POLICY') + 20
  return ctx.systemPrompt.section({
    name: COURSE_PROMPT_SECTION_NAME,
    order,
    interpolate: false,
    retirement: 'Interactive course mode is no longer active; course-phase instructions no longer apply.',
    text: (context) => {
      if (context.agent === undefined) return ''
      const session = context.agent.session
      const state = service.getState(session)
      return renderCoursePhasePrompt(state, session.header.origin)
    },
  })
}

/**
 * Register the Teaching Assistant tutor prompt section scoped to one forked Q&A child agent.
 * @param agentCtx - child agent Cordis context providing `systemPrompt`.
 * @param qaSessionId - child Q&A SessionId used as an extra guard against cross-session leakage.
 * @param serializedContext - serialized circled anchor context captured on raise-hand.
 * @returns Cordis effect disposer removing the tutor section.
 */
export function registerCourseQaTutorPrompt(
  agentCtx: Context,
  qaSessionId: SessionId,
  serializedContext: string,
): () => void {
  const systemPrompt = agentCtx.get('systemPrompt')
  if (systemPrompt === undefined) {
    return () => {}
  }
  const order = systemPrompt.getSectionOrder('PLAN_POLICY') + 25
  const promptText = buildCourseQaTutorPrompt(serializedContext)
  return systemPrompt.section({
    name: COURSE_QA_TUTOR_SECTION_NAME,
    order,
    interpolate: false,
    text: (context) => {
      if (context.agent?.session.id !== qaSessionId) return ''
      return promptText
    },
  })
}

/**
 * Register the bundled `interactive-course` skill (`skills/interactive-course.md`) on `ctx.skills`.
 * @param ctx - plugin context providing `skills`.
 * @param skillPath - optional override path to the skill Markdown file.
 * @returns Cordis effect disposer removing the registered skill.
 */
export function registerCourseSkill(ctx: Context, skillPath?: string): () => void {
  const { path, skill } = loadCourseSkillMarkdown(skillPath)
  return ctx.skills.register({
    name: skill.name,
    description: skill.description,
    ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
    content: skill.content,
    source: 'bundled',
    path,
    provider: 'dsh-course',
    invocation: {
      modelInvocable: true,
      userInvocable: true,
    },
  })
}
