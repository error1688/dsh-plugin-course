/**
 * Multi-view renderer projecting one {@link CourseState} event stream into four
 * alternative study modes alongside the main Theater view:
 * - `notes`: unified Markdown + KaTeX reading sheet with one-click copy & export
 * - `mindmap`: panoramic concept graph synthesized over the course's structure
 * - `audio`: dual-voice Podcast Player view with speaker badges & click-to-seek
 * - `flashcards`: instant practice-cards review deck with Anki CSV export
 * @module @deepseek-ai/dsh-course/client/stage/CourseMultiView
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import { type CourseStudyCard } from '../../export.ts';
import type { CourseExportFormat, CourseStageViewMode, CourseState, QaAnchor } from '../../types.ts';
import type { WidgetActionEvent } from '../../widget-protocol.ts';
import type { NS } from '../locales.ts';
/** Inputs of {@link CourseMultiView}. */
export interface CourseMultiViewProps extends PropsLocale<typeof NS> {
    readonly viewMode: Exclude<CourseStageViewMode, 'theater'>;
    readonly courseState: CourseState;
    readonly extraFlashcards?: readonly CourseStudyCard[] | undefined;
    readonly activeBeatIndex: number;
    readonly isPlaying: boolean;
    readonly playbackRate: number;
    readonly onSelectBeat: (index: number) => void;
    readonly onTogglePlay: () => void;
    readonly onAskAnchor: (anchor: QaAnchor, label: string) => void;
    readonly onWidgetAction?: ((event: WidgetActionEvent) => void | Promise<void>) | undefined;
    readonly onExport?: ((format: CourseExportFormat) => void | Promise<void>) | undefined;
    /** Whether Host LuaLaTeX PDF export is available for the current stage view. */
    readonly canExportPdf?: boolean | undefined;
}
/**
 * Render the selected non-theater projection (`notes`, `mindmap`, `audio`, or `flashcards`)
 * directly over the live or mock {@link CourseState}.
 * @param props - view mode, course state, playback controls, export callback, and translator.
 * @returns projected multi-view panel.
 */
export declare function CourseMultiView({ viewMode, courseState, extraFlashcards, activeBeatIndex, isPlaying, playbackRate, onSelectBeat, onTogglePlay, onAskAnchor, onWidgetAction, onExport, canExportPdf, t, }: CourseMultiViewProps): ReactNode;
