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
import { type ReactNode } from 'react';
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { NS } from '../locales.ts';
/**
 * Render the shared native Conversation content (`variant: 'embedded'`, `hero: false`)
 * bound to the forked Q&A child Session scope. Mirrors `SidechatConversation`.
 * @param props - child Session snapshot hook and slot factory renderer.
 * @returns embedded Conversation element.
 */
export declare function CourseQaConversation({ useSession, renderFactorySlot, }: PropsRuntime<'course.qa.conversation'> & PropsRenderFactories): ReactNode;
/**
 * Live right-Sidebar tab title for `sidebar.right.pane.tab.title`: displays the
 * active course title (or planning topic) from the `'course'` Session projection,
 * falling back to the localized static tab title when idle.
 * @param props - session projection hook and namespace translator.
 * @returns tab chip icon and title text.
 */
export declare function CourseStageTabTitle({ useProjection, t, }: PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<typeof NS>): ReactNode;
/** Composed props for {@link CourseCommandRow}. */
export type CourseCommandRowProps = PropsRuntime<'conversation.chat.commandview'> & PropsLocale<typeof NS>;
/**
 * Render recorded `/course` command outcomes localized in the active UI locale
 * rather than relying on Host-side language guessing.
 * @param props - folded command node, session projection hook, and course translator.
 * @returns localized command status disclosure row.
 */
export declare function CourseCommandRow({ node, useProjection, t, }: Pick<CourseCommandRowProps, 'node' | 't'> & Partial<Pick<CourseCommandRowProps, 'useProjection'>>): ReactNode;
