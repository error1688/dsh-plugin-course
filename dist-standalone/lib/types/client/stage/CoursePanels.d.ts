/**
 * Focused sub-panels extracted from {@link CourseStageView}: the interactive
 * comprehension checkpoint card and the idle quick-start lesson launcher card.
 * @module @deepseek-ai/dsh-course/client/stage/CoursePanels
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ActiveCheckpoint } from '../../types.ts';
import type { NS } from '../locales.ts';
/** Inputs of {@link CourseQuickStartCard}. */
export interface CourseQuickStartCardProps extends PropsLocale<typeof NS> {
    readonly onStartCourse: (topic: string) => void | Promise<void>;
}
/**
 * Render an inline lesson-launch card when the course stage opens on an idle Session
 * so learners can start a live interactive course directly from the stage.
 * @param props - start callback and localized translator.
 * @returns quick-start card element.
 */
export declare function CourseQuickStartCard({ onStartCourse, t }: CourseQuickStartCardProps): ReactNode;
/** Inputs of {@link CourseCheckpointCard}. */
export interface CourseCheckpointCardProps extends PropsLocale<typeof NS> {
    readonly checkpoint: ActiveCheckpoint;
    readonly simSnapshotSummary: string;
    readonly onSubmitCheckpoint?: ((checkpointId: string, answer: string, elapsedMs: number) => void | Promise<void>) | undefined;
    readonly onSkipCheckpoint?: ((checkpointId: string) => void | Promise<void>) | undefined;
}
/**
 * Render the active interactive checkpoint card (`single_choice`, `short_answer`,
 * or `predict_sim`) with elapsed-time tracking, simulation parameter attachment,
 * and optional skip control.
 * @param props - active checkpoint metadata, current sim readout summary, and callbacks.
 * @returns checkpoint card element.
 */
export declare function CourseCheckpointCard({ checkpoint, simSnapshotSummary, onSubmitCheckpoint, onSkipCheckpoint, t, }: CourseCheckpointCardProps): ReactNode;
