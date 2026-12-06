/**
 * Auxiliary right-Sidebar slot views for `@deepseek-ai/dsh-course`:
 * - {@link CourseQaConversation}: embeds DSH's native Conversation UI inside the
 *   `QaOverlay` via `renderFactorySlot('conversation.content', ...)`, mirroring
 *   `client-ui-sidechat`'s `SidechatConversation`.
 * - {@link CourseStageTabTitle}: live right-Sidebar chip title showing the active
 *   course topic with the sparkle glyph, falling back to the localized tab title.
 * @module @deepseek-ai/dsh-course/client/stage/CourseSlotViews
 */

import type { ReactNode } from 'react'
import { IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConversationViewsProps, WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '../qa-live-session.ts'
import type { NS } from '../locales.ts'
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
