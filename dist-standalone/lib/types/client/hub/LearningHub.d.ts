/**
 * Global Left-Sidebar Learning Hub (`course-hub` panel):
 * - {@link LearningHubIcon}: left-sidebar navigation icon (`sidebar.panellist`)
 * - {@link LearningHubDueBadge}: trailing FSRS due-review counter (`sidebar.panellist.trailing`)
 * - {@link LearningHubPage}: main panel (`main` slot) uniting Course Library,
 *   FSRS Spaced-Repetition Reviews (+ Host Schedule button), Knowledge Star Map
 *   (via `MindmapWidget`), and Learner Profile & Personal Analogy Library.
 * @module @deepseek-ai/dsh-course/client/hub/LearningHub
 */
import type { ReactNode } from 'react';
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client';
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { type FsrsRating } from '../../fsrs.ts';
import type { CourseBrainSnapshot, CourseCancelReviewScheduleValue, CourseClearBrainValue, CourseDeleteBrainEntryRequest, CourseDeleteBrainEntryValue, CourseListReviewSchedulesValue, CourseReviewCardValue, CourseScheduleReviewRequest, CourseScheduleReviewValue, CourseUpdateProfileRequest, CourseUpsertMasteryRequest } from '../../types.ts';
import type { NS } from '../locales.ts';
/** Main panel and left-sidebar entry identifier for the Course Learning Hub. */
export declare const LEARNING_HUB_PANEL_ID: MainPanelId;
/** Tab keys inside {@link LearningHubPage}. */
export type LearningHubTab = 'library' | 'reviews' | 'star_map' | 'profile';
/** Programmatic tab-focus request sent to {@link LearningHubPage} (e.g. from the narrow due badge). */
export interface LearningHubTabRequest {
    readonly tab: LearningHubTab;
    readonly seq: number;
}
/** Injected props for {@link LearningHubDueBadge}. */
export interface LearningHubBadgeInjected {
    readonly hooks: {
        readonly brain: ObservableSnapshot<CourseBrainSnapshot>;
    };
}
/** Injected props for {@link LearningHubPage}. */
export interface LearningHubPageInjected {
    readonly hooks: {
        readonly brain: ObservableSnapshot<CourseBrainSnapshot>;
        readonly requestedTab: ObservableSnapshot<LearningHubTabRequest | null>;
    };
    readonly onOpenCourseSession?: ((sessionId: SessionId, courseId: string) => void) | undefined;
    readonly onOpenStage?: (() => void) | undefined;
    readonly onAskConcept?: ((label: string, sourceSessionId?: SessionId) => void) | undefined;
    readonly onReviewCard?: ((cardId: string, rating: FsrsRating) => Promise<CourseReviewCardValue>) | undefined;
    readonly onScheduleReview?: ((request: CourseScheduleReviewRequest) => Promise<CourseScheduleReviewValue>) | undefined;
    readonly onListReviewSchedules?: (() => Promise<CourseListReviewSchedulesValue>) | undefined;
    readonly onCancelReviewSchedule?: ((scheduleId: string) => Promise<CourseCancelReviewScheduleValue>) | undefined;
    readonly onUpdateProfile?: ((patch: CourseUpdateProfileRequest) => Promise<void>) | undefined;
    readonly onUpsertMastery?: ((input: CourseUpsertMasteryRequest) => Promise<void>) | undefined;
    readonly onDeleteBrainEntry?: ((request: CourseDeleteBrainEntryRequest) => Promise<CourseDeleteBrainEntryValue>) | undefined;
    readonly onClearBrain?: (() => Promise<CourseClearBrainValue>) | undefined;
}
/** Composed props for {@link LearningHubDueBadge}. */
export type LearningHubDueBadgeProps = Pick<PropsRuntime<'sidebar.panellist.trailing'>, 'wide' | 'active'> & Partial<InjectFace<LearningHubBadgeInjected>> & PropsLocale<typeof NS>;
/** Composed props for {@link LearningHubPage}. */
export type LearningHubPageProps = Partial<InjectFace<LearningHubPageInjected>> & PropsLocale<typeof NS>;
/** Left-sidebar icon component registered into `'sidebar.panellist'`. */
export declare function LearningHubIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode;
/** Trailing due-review badge registered into `'sidebar.panellist.trailing'`. */
export declare function LearningHubDueBadge({ wide, useBrain, t, }: LearningHubDueBadgeProps): ReactNode;
export declare function LearningHubPage({ useBrain, useRequestedTab, onOpenCourseSession, onOpenStage, onAskConcept, onReviewCard, onScheduleReview, onListReviewSchedules, onCancelReviewSchedule, onUpdateProfile, onUpsertMastery, onDeleteBrainEntry, onClearBrain, t, }: LearningHubPageProps): ReactNode;
