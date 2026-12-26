/**
 * Host `/course [topic]` slash command registration (`ctx.commands`):
 * supports opening the interactive stage on bare `/course`, or launching a
 * lesson on any topic with optional composer attachments (PDFs, images, files).
 * Returns `sourceEventSeq` when a course starts so client `conversation.chat.commandview`
 * renders localized copy in the UI locale instead of Host script-regex guessing.
 * @module @deepseek-ai/dsh-course/command
 */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-commands'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { CoursePhase } from './types.ts'
import type { CourseService } from './index.ts'

/** Stable plugin-namespaced identity for the Host `/course` command definition. */
export const COURSE_COMMAND_DEFINITION_ID = brandString<CommandDefinitionId>('@deepseek-ai/dsh-course')

function formatCoursePhaseEnglish(phase: CoursePhase): string {
  switch (phase) {
    case 'IDLE': return 'idle'
    case 'PLANNING': return 'planning'
    case 'TEACHING': return 'teaching'
    case 'PAUSED_QA': return 'paused for Q&A'
    case 'CHECKPOINT': return 'checkpoint'
    case 'COMPLETED': return 'completed'
  }
}

function preferChineseModelFallback(service: CourseService): boolean {
  const lang = service.brain.getSnapshot().profile.preferredLanguage.trim().toLowerCase()
  return lang.startsWith('zh')
}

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
      const current = service.getState(agent.session)

      if (topic.length === 0 && attachments.length === 0) {
        return {
          kind: 'success',
          text: 'Opened interactive course stage.',
        }
      }

      if (current.phase !== 'IDLE' && current.phase !== 'COMPLETED') {
        const phaseLabel = formatCoursePhaseEnglish(current.phase)
        return {
          kind: 'success',
          text: `A course is already active (${phaseLabel}). Finish or end it before starting a new topic.`,
        }
      }

      const preferZh = preferChineseModelFallback(service)
      const effectiveTopic = topic.length > 0
        ? topic
        : (preferZh ? '附件学习资料' : 'Attached study material')
      const outlineGoal = attachments.length > 0
        ? (preferZh
          ? `结合 ${attachments.length} 份附件学习资料进行互动精讲`
          : `Teach interactively grounded in the ${attachments.length} attached study item(s).`)
        : undefined

      const transition = isInstant
        ? service.startInstantTeaching(agent.session, {
          topic: effectiveTopic,
          ...(outlineGoal === undefined ? {} : { outlineGoal }),
        })
        : service.startPlanning(agent.session, {
          topic: effectiveTopic,
          ...(outlineGoal === undefined ? {} : { outlineGoal }),
        })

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
        ...(transition.eventSeq === undefined ? {} : { sourceEventSeq: transition.eventSeq }),
        text: `Starting interactive course: ${effectiveTopic}`,
      }
    },
  })
}
