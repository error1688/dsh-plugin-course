/**
 * Right-Sidebar tab container (`CourseStageTab`) connecting Host Session
 * Projections, DSH theme/tab hooks, and remote course RPC actions to
 * {@link CourseStageView}.
 * @module @deepseek-ai/dsh-course/client/stage/CourseStageTab
 */
import type { ReactNode } from 'react';
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { NS } from '../locales.ts';
import { type CourseStageTabInjected } from '../qa-live-session.ts';
/** Composed right-Sidebar tab props for {@link CourseStageTab}. */
export type CourseStageTabProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderSlots<'course.qa.conversation'> & Partial<InjectFace<CourseStageTabInjected>> & PropsLocale<typeof NS>;
/**
 * Right-Sidebar tab body registered under `sidebar.right.pane.tab` with key
 * `@deepseek-ai/dsh-course`. Subscribes to the Session's `'course'` projection
 * via `useProjection('course')`, Session running state via `useSession` / `useSessions`,
 * and the active DSH theme via `useTheme(s => s.active)`, wiring live `course`
 * Remote actions and the embedded native Q&A child-session host.
 * @param props - composed slot runtime, Session projection hook, theme hook, remote actions, and locale props.
 * @returns three-in-one course stage tab body.
 */
export declare function CourseStageTab({ useProjection, useSession, useSessions, useTheme, useTabInfo, SessionProvider, renderSlot, sessionId, courseActions, retainQaSession, brain, audioOutput, ttsStatus, sttStatus, audioPreferences, accountSignInAvailable, openAccountSignIn, toggleFullscreen, toggleFloat, onStageVisibilityChange, openDocumentResource, openWebInBrowser, openTerminal, t, }: CourseStageTabProps): ReactNode;
