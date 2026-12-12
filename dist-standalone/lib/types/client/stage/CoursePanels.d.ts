/**
 * Dedicated visual sub-views for {@link CourseStageView}:
 * - {@link CourseIdleHero}: centered course-launch landing view with topic input,
 *   recommended topic pills, and an explicit link into the Pendulum Mock Demo.
 * - {@link CoursePlanningCard}: centered preparation card showing planning goal,
 *   target level tag, three-step verification progress, and cancel action.
 * - {@link CourseCheckpointCard}: elevated floating bottom card (collapsible to a
 *   single-line bar so learners can inspect/drag the simulation behind it).
 * @module @deepseek-ai/dsh-course/client/stage/CoursePanels
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ActiveCheckpoint, VerifiedArtifact } from '../../types.ts';
import type { NS } from '../locales.ts';
/** Inputs of {@link CourseIdleHero}. */
export interface CourseIdleHeroProps extends PropsLocale<typeof NS> {
    readonly onStartCourse?: ((topic: string) => void | Promise<void>) | undefined;
    readonly onOpenDemo: () => void;
    readonly completedSummary?: string | null | undefined;
}
/**
 * Render the centered Idle landing screen so the empty course tab invites
 * starting a real lesson while keeping the 5-beat pendulum demo one click away.
 * @param props - start callback, demo launcher, optional completed-course summary, and translator.
 * @returns centered idle hero element.
 */
export declare function CourseIdleHero({ onStartCourse, onOpenDemo, completedSummary, t, }: CourseIdleHeroProps): ReactNode;
/** Inputs of {@link CoursePlanningCard}. */
export interface CoursePlanningCardProps extends PropsLocale<typeof NS> {
    readonly topic: string;
    readonly goal: string | null;
    readonly targetLevel: string | null;
    readonly verifiedArtifacts: readonly VerifiedArtifact[];
    readonly onAbortCourse?: (() => void | Promise<void>) | undefined;
}
/**
 * Render the centered lesson-preparation card during `PLANNING`, hiding empty
 * teaching panes until the outline commits.
 * @param props - topic, planning goal, optional target level, verified artifacts, and abort callback.
 * @returns planning progress card element.
 */
export declare function CoursePlanningCard({ topic, goal, targetLevel, verifiedArtifacts, onAbortCourse, t, }: CoursePlanningCardProps): ReactNode;
/** Inputs of {@link CourseCheckpointCard}. */
export interface CourseCheckpointCardProps extends PropsLocale<typeof NS> {
    readonly checkpoint: ActiveCheckpoint;
    readonly simSnapshotSummary: string;
    readonly onSubmitCheckpoint?: ((checkpointId: string, answer: string, elapsedMs: number) => void | Promise<void>) | undefined;
    readonly onSkipCheckpoint?: ((checkpointId: string) => void | Promise<void>) | undefined;
}
/**
 * Render the active interactive checkpoint as an elevated floating bottom card
 * (`single_choice`, `short_answer`, or `predict_sim`) that can collapse to a
 * single bar so learners can freely inspect or drag the stage behind it.
 * @param props - active checkpoint metadata, current sim readout summary, and callbacks.
 * @returns floating checkpoint sheet element.
 */
export declare function CourseCheckpointCard({ checkpoint, simSnapshotSummary, onSubmitCheckpoint, onSkipCheckpoint, t, }: CourseCheckpointCardProps): ReactNode;
