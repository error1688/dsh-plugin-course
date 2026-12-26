/**
 * Auxiliary right-Sidebar and Chat slot views for `@deepseek-ai/dsh-course`:
 * - {@link CourseQaConversation}: embeds DSH's native Conversation UI inside the
 *   `QaOverlay` via `renderFactorySlot('conversation.content', ...)`, mirroring
 *   `client-ui-sidechat`'s `SidechatConversation`.
 * - {@link CourseStageTabTitle}: live right-Sidebar chip title showing the active
 *   course topic with the sparkle glyph, falling back to the localized tab title.
 * - {@link CourseCommandRow}: localized `conversation.chat.commandview` row for
 *   Host `/course` slash-command executions rendered in the active UI locale.
 * @module @deepseek-ai/dsh-course/client/stage/CourseSlotViews
 */

import { useCallback, useState, type ReactNode } from 'react'
import { DisclosureRow, IconSparkleRegular, TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationViewsProps, WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CoursePhase, CourseState } from '../../types.ts'
import type {} from '../qa-live-session.ts'
import type { NS } from '../locales.ts'
import { coursePhaseLocaleKey } from './stage-helpers.ts'
import css from './CourseSlotViews.module.css'

/** Fixed embedded Chat view inside the Q&A overlay. */
function CourseQaChatView({ renderSlot }: ConversationViewsProps): ReactNode {
  return <>{renderSlot('conversation.session', { view: 'chat' })}</>
}

/** A forked Q&A child session never renders the blank-session hero, so workspace picking is a no-op. */
const ignoreWorkspacePick: WorkspaceSelectedHandler = () => Promise.resolve()

/**
 * Render the shared native Conversation content (`variant: 'embedded'`, `hero: false`)
 * bound to the forked Q&A child Session scope. Mirrors `SidechatConversation`.
 * @param props - child Session snapshot hook and slot factory renderer.
 * @returns embedded Conversation element.
 */
export function CourseQaConversation({
  useSession,
  renderFactorySlot,
}: PropsRuntime<'course.qa.conversation'> & PropsRenderFactories): ReactNode {
  const phase = useSession(session => session.openState === 'loading' ? 'settling' : 'active')
  return renderFactorySlot(
    'conversation.content',
    { variant: 'embedded', phase, hero: false, onWorkspaceSelected: ignoreWorkspacePick },
    { slots: { views: CourseQaChatView } },
  )
}

/**
 * Live right-Sidebar tab title for `sidebar.right.pane.tab.title`: displays the
 * active course title (or planning topic) from the `'course'` Session projection,
 * falling back to the localized static tab title when idle.
 * @param props - session projection hook and namespace translator.
 * @returns tab chip icon and title text.
 */
export function CourseStageTabTitle({
  useProjection,
  t,
}: PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<typeof NS>): ReactNode {
  const projection = useProjection('course')
  const liveTitle = projection !== null && projection !== undefined && projection.phase !== 'IDLE'
    ? (projection.outline?.title ?? projection.planningTopic ?? '')
    : ''
  return (
    <>
      <IconSparkleRegular size={16} className={css.titleIcon} />
      {liveTitle.length > 0 ? liveTitle : t('tab.title')}
    </>
  )
}

/** Composed props for {@link CourseCommandRow}. */
export type CourseCommandRowProps = PropsRuntime<'conversation.chat.commandview'> & PropsLocale<typeof NS>

const COURSE_COMMAND_ICON = <IconSparkleRegular size={14} />

function extractCoursePhase(raw: string | undefined): CoursePhase | null {
  if (raw === undefined) return null
  const lower = raw.toLowerCase()
  if (lower.includes('planning') || raw.includes('备课')) return 'PLANNING'
  if (lower.includes('paused for q&a') || raw.includes('答疑')) return 'PAUSED_QA'
  if (lower.includes('checkpoint') || raw.includes('检查点')) return 'CHECKPOINT'
  if (lower.includes('teaching') || raw.includes('授课')) return 'TEACHING'
  return null
}

function extractCommandTopic(rawArgs: string | null): string {
  if (rawArgs === null) return ''
  const trimmed = rawArgs.trim()
  const quickMatch = /^--(?:quick|instant)\b\s*/i.exec(trimmed)
  return (quickMatch !== null ? trimmed.slice(quickMatch[0].length) : trimmed).trim()
}

function formatCourseCommandSummary(
  node: CourseCommandRowProps['node'],
  projection: CourseState | null | undefined,
  t: CourseCommandRowProps['t'],
): string {
  const outcome = node.outcome
  if (outcome === null) return t('command.running')
  if (outcome.kind === 'error') {
    const reason = outcome.text?.trim().split(/\r?\n/u)[0]
    return reason !== undefined && reason.length > 0
      ? t('command.failedReason', { reason })
      : t('command.failed')
  }
  if (outcome.sourceEventSeq !== undefined) {
    const topicFromArgs = extractCommandTopic(node.args)
    const fallbackTopic = projection?.planningTopic ?? projection?.outline?.title ?? ''
    const topic = topicFromArgs.length > 0
      ? topicFromArgs
      : (fallbackTopic.length > 0 ? fallbackTopic : t('command.attachedMaterial'))
    return t('command.starting', { topic })
  }
  const text = outcome.text ?? ''
  if (text.startsWith('A course is already active') || text.includes('当前已有进行中的课程')) {
    const phase = extractCoursePhase(text)
      ?? (projection !== null && projection !== undefined && projection.phase !== 'IDLE' && projection.phase !== 'COMPLETED'
        ? projection.phase
        : 'TEACHING')
    return t('command.alreadyActive', { phase: t(coursePhaseLocaleKey(phase)) })
  }
  const topicFromArgs = extractCommandTopic(node.args)
  if (topicFromArgs.length > 0 && (text.startsWith('Starting interactive course:') || text.includes('正在开启互动课程'))) {
    return t('command.starting', { topic: topicFromArgs })
  }
  return t('command.openedStage')
}

/**
 * Render recorded `/course` command outcomes localized in the active UI locale
 * rather than relying on Host-side language guessing.
 * @param props - folded command node, session projection hook, and course translator.
 * @returns localized command status disclosure row.
 */
export function CourseCommandRow({
  node,
  useProjection,
  t,
}: Pick<CourseCommandRowProps, 'node' | 't'> & Partial<Pick<CourseCommandRowProps, 'useProjection'>>): ReactNode {
  const [expanded, setExpanded] = useState(false)
  const projection = typeof useProjection === 'function' ? useProjection('course') : null
  const running = node.outcome === null
  const failed = node.outcome?.kind === 'error'
  const summary = formatCourseCommandSummary(node, projection, t)
  const body = node.outcome?.text
  const expandable = body !== undefined && body !== '' && (failed || body.includes('\n'))
  const toggleExpanded = useCallback(() => { setExpanded(value => !value) }, [])

  return (
    <div
      className={css.commandRoot}
      data-testid="course-command-row"
      data-course-command
      data-state={running ? 'running' : failed ? 'error' : 'ok'}
      aria-busy={running || undefined}
    >
      <DisclosureRow
        icon={COURSE_COMMAND_ICON}
        title={t('command.course')}
        titleClassName={css.commandTitle}
        running={running}
        open={expanded && expandable}
        expandable={expandable}
        expandOnRowClick
        keepContentWhenOpen
        onToggle={toggleExpanded}
        collapsedContent={(
          <>
            <span className={css.commandSeparator} data-shimmer-decoration aria-hidden />
            <span className={css.commandSummary} data-error={failed || undefined}>
              <TextShimmer>{summary}</TextShimmer>
            </span>
          </>
        )}
      >
        <pre className={css.commandBody} data-error={failed || undefined}>{body}</pre>
      </DisclosureRow>
    </div>
  )
}
