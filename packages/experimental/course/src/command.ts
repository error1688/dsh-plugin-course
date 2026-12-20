/**
 * Host `/course [topic]` slash command registration (`ctx.commands`):
 * supports opening the interactive stage on bare `/course`, or launching a
 * lesson on any topic with optional composer attachments (PDFs, images, files).
 * @module @deepseek-ai/dsh-course/command
 */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-commands'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { CourseService } from './index.ts'

/** Stable plugin-namespaced identity for the Host `/course` command definition. */
export const COURSE_COMMAND_DEFINITION_ID = brandString<CommandDefinitionId>('@deepseek-ai/dsh-course')

/**
 * Register the Host `/course [topic]` slash command on `ctx.commands`.
 * Accepts optional composer attachments (`input.attachments: true`) so learners
 * can drop PDFs, slides, homework photos, or code files straight into `/course`.
 * @param ctx - Host plugin context providing `commands`.
 * @param service - authoritative {@link CourseService} instance.
 * @returns Cordis effect disposer removing the `/course` command.
 */
export function registerCourseCommand(ctx: Context, service: CourseService): () => void {
  return ctx.commands.register({
    definitionId: COURSE_COMMAND_DEFINITION_ID,
    name: 'course',
    description: 'Open the interactive course stage or start a lesson on any topic (supports attachments)',
    input: { hint: '[topic]', attachments: true },
    handler: ({ agent, rawInput, attachments }) => {
      const trimmedInput = rawInput.trim()
      const quickMatch = /^--(?:quick|instant)\b\s*/i.exec(trimmedInput)
      const isInstant = quickMatch !== null
      const topic = (quickMatch !== null ? trimmedInput.slice(quickMatch[0].length) : trimmedInput).trim()
      if (topic.length === 0 && attachments.length === 0) {
        return { kind: 'success', text: 'Opened interactive course stage.' }
      }

      const current = service.getState(agent.session)
      if (current.phase !== 'IDLE' && current.phase !== 'COMPLETED') {
        return {
          kind: 'error',
          text: `A course is already active (phase: ${current.phase}). Finish or end it before starting a new topic.`,
        }
      }

      const effectiveTopic = topic.length > 0 ? topic : 'Attached study material'
      const outlineGoal = attachments.length > 0
        ? `Teach interactively grounded in the ${attachments.length} attached study item(s).`
        : undefined

      if (isInstant) {
        service.startInstantTeaching(agent.session, {
          topic: effectiveTopic,
          ...(outlineGoal === undefined ? {} : { outlineGoal }),
        })
      } else {
        service.startPlanning(agent.session, {
          topic: effectiveTopic,
          ...(outlineGoal === undefined ? {} : { outlineGoal }),
        })
      }

      const modeTag = isInstant
        ? ' (instant fast-launch: already in TEACHING; present beat 1 immediately)'
        : ''
      const instruction = topic.length > 0
        ? `[Course requested${modeTag}] Prepare and teach an interactive course on: ${topic}`
        : `[Course requested${modeTag}] Prepare and teach an interactive course based on the attached study material.`

      agent.followup(createUserMessage({
        content: [
          ...attachments,
          { type: 'text', text: instruction },
        ],
        source: { kind: 'course', reason: 'course-start' },
      }))

      return {
        kind: 'success',
        text: `Starting interactive course: ${effectiveTopic}`,
      }
    },
  })
}
