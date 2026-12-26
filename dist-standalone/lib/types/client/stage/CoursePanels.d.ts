/**
 * Dedicated visual sub-views for {@link CourseStageView}:
 * - {@link CourseIdleHero}: centered course-launch landing view with topic input,
 *   recommended topic pills, and an explicit link into the Pendulum Mock Demo.
 * - {@link CoursePlanningCard}: centered preparation card showing planning goal,
 *   target level tag, three-step verification progress, and cancel action.
 * - {@link CourseCheckpointCard}: bottom-docked checkpoint panel below the stage
 *   surface (collapsible to a compact bar so learners can maximize stage space).
 * @module @deepseek-ai/dsh-course/client/stage/CoursePanels
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ActiveCheckpoint, CourseOutlineChapter, CourseStartMode, PedagogyMode, VerifiedArtifact } from '../../types.ts';
import type { NS } from '../locales.ts';
import { type CourseVoiceTranscriber } from './CourseVoiceButton.tsx';
/** Optional quick-start preferences selected on the Idle Hero. */
export interface CourseStartPreferences {
    readonly targetLevel?: string | undefined;
    readonly outlineGoal?: string | undefined;
    readonly startMode?: CourseStartMode | undefined;
    readonly pedagogyMode?: PedagogyMode | undefined;
}
/** Inputs of {@link CourseIdleHero}. */
export interface CourseIdleHeroProps extends PropsLocale<typeof NS> {
    readonly onStartCourse?: ((topic: string, preferences?: CourseStartPreferences) => void | Promise<void>) | undefined;
    readonly onOpenDemo: () => void;
    readonly completedSummary?: string | null | undefined;
    readonly prefillTopic?: {
        readonly topic: string;
        readonly revision: number;
        readonly predatesCourse?: boolean | undefined;
    } | null | undefined;
    readonly onReturnToCurrentLesson?: (() => void) | undefined;
}
/**
 * Render the centered Idle landing screen so the empty course tab invites
 * starting a real lesson while keeping the 5-beat pendulum demo one click away.
 * @param props - start callback, demo launcher, optional completed-course summary, and translator.
 * @returns centered idle hero element.
 */
export declare function CourseIdleHero({ onStartCourse, onOpenDemo, completedSummary, prefillTopic, onReturnToCurrentLesson, t, }: CourseIdleHeroProps): ReactNode;
/** Inputs of {@link CoursePlanningCard}. */
export interface CoursePlanningCardProps extends PropsLocale<typeof NS> {
    readonly topic: string;
    readonly goal: string | null;
    readonly targetLevel: string | null;
    readonly plannedBeatsCount?: number | null | undefined;
    readonly elapsedSeconds?: number | undefined;
    readonly verifiedArtifacts: readonly VerifiedArtifact[];
    readonly chapters?: readonly CourseOutlineChapter[] | undefined;
    readonly onUpdateOutlineChapters?: ((chapters: readonly CourseOutlineChapter[], confirm: boolean) => void | Promise<void>) | undefined;
    readonly onAbortCourse?: (() => void | Promise<void>) | undefined;
}
/**
 * Render the centered lesson-preparation card during `PLANNING`, hiding empty
 * teaching panes until the outline commits, and supporting collaborative
 * syllabus chapter review when `chapters` are proposed.
 * @param props - topic, planning goal, target level, verified artifacts, editable chapters, and callbacks.
 * @returns planning progress card element.
 */
export declare function CoursePlanningCard({ topic, goal, targetLevel, plannedBeatsCount, elapsedSeconds, verifiedArtifacts, chapters, onUpdateOutlineChapters, onAbortCourse, t, }: CoursePlanningCardProps): ReactNode;
/** Inputs of {@link CourseCheckpointCard}. */
export interface CourseCheckpointCardProps extends PropsLocale<typeof NS> {
    readonly checkpoint: ActiveCheckpoint;
    readonly simSnapshotSummary: string;
    readonly onSubmitCheckpoint?: ((checkpointId: string, answer: string, elapsedMs: number) => void | Promise<void>) | undefined;
    readonly onSkipCheckpoint?: ((checkpointId: string) => void | Promise<void>) | undefined;
    readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined;
    readonly hostSttAvailable?: boolean | undefined;
}
/**
 * Render the active interactive checkpoint as a bottom-docked panel below the stage
 * (`single_choice`, `short_answer`, or `predict_sim`) so it never overlaps stage
 * inputs or footers, and can collapse to a compact bar to maximize stage height.
 * @param props - active checkpoint metadata, current sim readout summary, and callbacks.
 * @returns docked checkpoint panel element.
 */
export declare function CourseCheckpointCard({ checkpoint, simSnapshotSummary, onSubmitCheckpoint, onSkipCheckpoint, onTranscribeVoice, hostSttAvailable, t, }: CourseCheckpointCardProps): ReactNode;
/** One narration entry listed inside {@link CourseTranscriptDrawer}. */
export interface TranscriptBeatItem {
    readonly index: number;
    readonly beatId: string;
    readonly spokenScript: string;
}
/** Inputs of {@link CourseTranscriptDrawer}. */
export interface CourseTranscriptDrawerProps extends PropsLocale<typeof NS> {
    readonly beats: readonly TranscriptBeatItem[];
    readonly activeIndex: number;
    readonly onSelectBeat: (index: number) => void;
    readonly onClose: () => void;
}
/**
 * Searchable docked narration transcript drawer allowing learners to review,
 * filter, and jump straight to any delivered beat's exact stage snapshot.
 * @param props - delivered beat list, active beat index, selection handler, close callback, and translator.
 * @returns transcript drawer section element.
 */
export declare function CourseTranscriptDrawer({ beats, activeIndex, onSelectBeat, onClose, t, }: CourseTranscriptDrawerProps): ReactNode;
/** Inputs of {@link CourseRaiseHandPopover}. */
export interface CourseRaiseHandPopoverProps extends PropsLocale<typeof NS> {
    readonly anchorLabel: string;
    readonly onSubmit: (question: string) => void;
    readonly onCancel: () => void;
    readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined;
    readonly hostSttAvailable?: boolean | undefined;
}
/**
 * Lightweight anchored raise-hand composer shown before forking a Q&A child session:
 * offers four one-click intent chips plus a free-form input so learners control
 * what gets asked instead of firing a hardcoded template immediately.
 * @param props - target anchor label, submit handler, cancel handler, and translator.
 * @returns floating raise-hand composer sheet.
 */
export declare function CourseRaiseHandPopover({ anchorLabel, onSubmit, onCancel, onTranscribeVoice, hostSttAvailable, t, }: CourseRaiseHandPopoverProps): ReactNode;
/** Inputs of {@link CourseStalledCard}. */
export interface CourseStalledCardProps extends PropsLocale<typeof NS> {
    readonly topic: string;
    readonly elapsedSeconds?: number | undefined;
    readonly resuming: boolean;
    readonly onContinue?: (() => void | Promise<void>) | undefined;
    readonly onAbortCourse?: (() => void | Promise<void>) | undefined;
}
/**
 * Recovery card replacing the infinite preparing spinner when a lesson enters
 * `TEACHING` with 0 beats and the tutor agent has been idle beyond the grace window.
 * @param props - course topic, elapsed seconds, resume state, and action callbacks.
 * @returns stalled-lesson recovery card.
 */
export declare function CourseStalledCard({ topic, elapsedSeconds, resuming, onContinue, onAbortCourse, t, }: CourseStalledCardProps): ReactNode;
/** User-confirmed Co-Study LiveShare options (safe defaults: `allowsFork: false`, `ttlMinutes: 120`). */
export interface CourseCoStudyShareOptions {
    readonly allowsFork: boolean;
    readonly ttlMinutes: number;
}
/** Inputs of {@link CourseCoStudySharePopover}. */
export interface CourseCoStudySharePopoverProps extends PropsLocale<typeof NS> {
    readonly sharing: boolean;
    readonly onConfirm: (options: CourseCoStudyShareOptions) => void;
    readonly onCancel: () => void;
}
/**
 * Confirmation popover disclosing what a Co-Study LiveShare link reveals and
 * enforcing explicit opt-in for session forking (`allowsFork: false` default)
 * plus a bounded default expiry (`120` minutes).
 * @param props - busy flag, confirm callback, cancel callback, and translator.
 * @returns co-study confirmation sheet.
 */
export declare function CourseCoStudySharePopover({ sharing, onConfirm, onCancel, t, }: CourseCoStudySharePopoverProps): ReactNode;
