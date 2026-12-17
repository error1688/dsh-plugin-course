/**
 * Pure multi-view projection builders and take-away course exporters
 * (`markdown`, `anki_csv`, and zero-network self-contained `offline_html`).
 * Zero Node or DOM dependencies so Host exports and Client multi-view tabs share one truth.
 * @module @deepseek-ai/dsh-course/export
 */
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
import type { CourseExportFormat, CourseExportValue, CourseState } from './types.ts';
/** One study flashcard extracted from a course session for review or Anki export. */
export interface CourseStudyCard {
    readonly id: string;
    readonly front: string;
    readonly back: string;
    readonly reading?: string | undefined;
    readonly tags: readonly string[];
}
/**
 * Extract a deduplicated deck of review flashcards from all course state surfaces
 * (Annotated Canvas terms, Math steps, Practice Cards, Timeline milestones, Roleplay
 * phrasebooks, checkpoints, and beat takeaways).
 * @param state - projected course state.
 * @returns extracted flashcards ready for the Flashcards view, FSRS scheduling, or Anki export.
 */
export declare function extractCourseFlashcards(state: CourseState): readonly CourseStudyCard[];
/**
 * Convert extracted study cards into a `practice_cards` widget spec for the Flashcards stage view.
 * @param state - projected course state.
 * @returns declarative JSON spec accepted by `PracticeCardsWidget`.
 */
export declare function buildCourseFlashcardsWidgetSpec(state: CourseState): Readonly<Record<string, JsonValue>>;
/**
 * Synthesize a panoramic `mindmap` widget spec representing the full lesson structure
 * (title -> chapters / stage modules / math steps / code files / beats) for the Mindmap view.
 * @param state - projected course state.
 * @returns declarative JSON spec accepted by `MindmapWidget`.
 */
export declare function synthesizeCourseMindmapSpec(state: CourseState): Readonly<Record<string, JsonValue>>;
/**
 * Render the entire course session as clean illustrated Markdown study notes.
 * @param state - projected course state.
 * @returns UTF-8 Markdown document.
 */
export declare function exportCourseMarkdown(state: CourseState): string;
/**
 * Render extracted course flashcards as an Anki-importable CSV file.
 * @param state - projected course state.
 * @returns RFC 4180 CSV text with header `Front,Back,Tags`.
 */
export declare function exportCourseAnkiCsv(state: CourseState): string;
/**
 * Render a 100% self-contained single-file offline interactive HTML courseware bundle
 * (zero network dependencies, tabbed Notes / Timeline & Outline / Interactive Flip Flashcards).
 * @param state - projected course state.
 * @param language - optional BCP-47 language code; auto-detects Chinese vs English from content when omitted.
 * @returns complete HTML5 document string.
 */
export declare function exportCourseOfflineHtml(state: CourseState, language?: string): string;
/**
 * Build a complete take-away export artifact in the requested format (`markdown`, `anki_csv`, or `offline_html`).
 * @param state - projected course state.
 * @param format - target export format.
 * @param language - optional BCP-47 language code for localized offline HTML chrome.
 * @returns filename, MIME type, and serialized file contents.
 */
export declare function buildCourseExportArtifact(state: CourseState, format: CourseExportFormat, language?: string): CourseExportValue;
