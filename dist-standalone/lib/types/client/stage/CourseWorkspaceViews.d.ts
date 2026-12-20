/**
 * Workspace-integrated Client slot views for `@deepseek-ai/dsh-course`:
 * - {@link CourseToolCard}: compact `tool.call.toolview` cards for all 8 course
 *   tools with one-click navigation directly into the target beat and pane.
 * - {@link CourseInputDock}: persistent `conversation.input.dock` lesson status
 *   strip shown above the composer whenever a course is active and the stage
 *   tab is not currently visible on screen.
 * - {@link CourseSelectionAction}: floating `conversation.chat.selection-actions`
 *   button sending highlighted chat passages straight to the course stage.
 * @module @deepseek-ai/dsh-course/client/stage/CourseWorkspaceViews
 */
import type { ReactNode } from 'react';
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { CourseStageTabParams } from '../course-tab-definition.ts';
import type { NS } from '../locales.ts';
/** Wire names of all course tools rendered with {@link CourseToolCard}. */
export declare const COURSE_CLIENT_TOOL_NAMES: readonly ['course_start_planning', 'course_commit_outline', 'course_complete', 'math_append_step', 'code_apply_patch', 'stage_mount_sim', 'stage_present', 'stage_patch', 'stage_layout', 'speak_beat', 'checkpoint_prompt', 'learner_memory'];
/** Injected navigation handler supplied to {@link CourseToolCard}. */
export interface CourseToolCardInjected {
    readonly openStage: (params?: CourseStageTabParams) => void;
}
/** Composed props for {@link CourseToolCard}. */
export type CourseToolCardProps = ToolCallViewProps & PropsLocale<typeof NS> & InjectFace<CourseToolCardInjected>;
/**
 * Compact `tool.call.toolview` card for course lifecycle and teaching tools.
 * Replaces raw JSON walls in the Chat timeline with a localized summary row
 * and a direct button that opens the right-Sidebar stage at the target beat and pane.
 * @param props - tool call stage/block, disclosure hook, stage opener, inspect callback, and translator.
 * @returns disclosure row for one course tool call.
 */
export declare function CourseToolCard({ toolName, phase, block, useDisclosure, openStage, inspect, t, }: CourseToolCardProps): ReactNode;
/** Injected store and open action supplied to {@link CourseInputDock}. */
export interface CourseInputDockInjected {
    readonly hooks: {
        readonly stageVisible: ObservableSnapshot<ReadonlySet<SessionId>>;
    };
    readonly openStage: () => void;
}
/** Composed props for {@link CourseInputDock}. */
export type CourseInputDockProps = PropsRuntime<'conversation.input.dock'> & PropsLocale<typeof NS> & InjectFace<CourseInputDockInjected>;
/**
 * Compact composer-docked lesson status bar registered on `conversation.input.dock`.
 * Renders only while a course is non-`IDLE` AND the right-Sidebar `course-stage` tab
 * is hidden or collapsed, giving learners one-click return to the active stage.
 * @param props - session id, projection hook, stage visibility hook, open callback, and translator.
 * @returns compact course status dock or `null` when idle or already visible.
 */
export declare function CourseInputDock({ sessionId, useProjection, useStageVisible, openStage, t, }: CourseInputDockProps): ReactNode;
/** Injected callback sending highlighted chat text to the Course Stage. */
export interface CourseSelectionActionInjected {
    readonly teachSelectionOnStage: (sessionId: SessionId, excerpt: string) => void;
}
/** Composed props for {@link CourseSelectionAction}. */
export type CourseSelectionActionProps = PropsRuntime<'conversation.chat.selection-actions'> & InjectFace<CourseSelectionActionInjected> & PropsLocale<typeof NS>;
/**
 * Floating chat selection-pill action offered in main conversations (`origin !== 'side'`
 * and `origin !== 'subagent'`): sends the highlighted passage to the interactive course
 * stage (opening a pre-anchored raise-hand prompt during a lesson or pre-filling the
 * idle topic composer before one begins).
 * @param props - session id, selection helpers, session selector, stage handler, and translator.
 * @returns floating selection pill button, or `null` inside side/subagent Sessions.
 */
export declare function CourseSelectionAction({ sessionId, readText, clearSelection, dismiss, useSessions, teachSelectionOnStage, t, }: CourseSelectionActionProps): ReactNode;
