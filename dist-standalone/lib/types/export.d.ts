/**
 * Pure multi-view projection builders and take-away course exporters
 * (`markdown`, `anki_csv`, zero-network self-contained `offline_html`, and `latex_tex`).
 * Zero Node or DOM dependencies so Host exports and Client multi-view tabs share one truth.
 * @module @deepseek-ai/dsh-course/export
 */
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
import type { CourseExportFormat, CourseExportValue, CourseState } from './types.ts';
export { convertMarkdownToLatex, escapeLatexText, exportCourseLatex, type CourseLatexExportOptions, } from './latex-export.ts';
/** One study flashcard extracted from a course session for review or Anki export. */
export interface CourseStudyCard {
    readonly id: string;
    readonly front: string;
    readonly back: string;
    readonly reading?: string | undefined;
    readonly tags: readonly string[];
}
/**
 * Render a LaTeX expression into self-contained, escaped native MathML markup.
 * @param latex - raw LaTeX expression.
 * @param displayMode - whether to emit block display math.
 * @returns XSS-safe `<math>` HTML string.
 */
export declare function renderLatexToSafeMathMl(latex: string, displayMode: boolean): string;
/**
 * Extract a deduplicated deck of review flashcards from all course state surfaces
 * (Annotated Canvas terms, Math steps, Practice Cards, Timeline milestones, Roleplay
 * phrasebooks, Mindmap concepts, checkpoints with question text, optional saved session
 * flashcards from `course-brain`, and beat takeaways as fallback).
 * @param state - projected course state.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns extracted flashcards ready for the Flashcards view, FSRS scheduling, or Anki export.
 */
export declare function extractCourseFlashcards(state: CourseState, extraCards?: readonly CourseStudyCard[]): readonly CourseStudyCard[];
/**
 * Convert extracted study cards into a `practice_cards` widget spec for the Flashcards stage view.
 * @param state - projected course state.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns declarative JSON spec accepted by `PracticeCardsWidget`.
 */
export declare function buildCourseFlashcardsWidgetSpec(state: CourseState, extraCards?: readonly CourseStudyCard[]): Readonly<Record<string, JsonValue>>;
/**
 * Synthesize a concept-centric `mindmap` widget spec representing the lesson knowledge
 * (title -> included chapters, mindmap widget concept trees, canvas annotated terms,
 * timeline milestones, and STEM artifacts) for the Mindmap view.
 * @param state - projected course state.
 * @param language - optional BCP-47 language tag for localized section labels.
 * @returns declarative JSON spec accepted by `MindmapWidget`.
 */
export declare function synthesizeCourseMindmapSpec(state: CourseState, language?: string): Readonly<Record<string, JsonValue>>;
/**
 * Render the entire course session as clean illustrated Markdown study notes.
 * @param state - projected course state.
 * @param language - optional BCP-47 language code for localized headings and labels.
 * @returns UTF-8 Markdown document.
 */
export declare function exportCourseMarkdown(state: CourseState, language?: string): string;
/**
 * Render extracted course flashcards as an Anki-importable UTF-8 CSV file with
 * BOM, import directives (`#separator`, `#html`, `#tags column`), MathJax math
 * delimiters, HTML escaping, `<br>` line breaks, and formula-injection protection.
 * @param state - projected course state.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns Anki-compatible CSV text.
 */
export declare function exportCourseAnkiCsv(state: CourseState, extraCards?: readonly CourseStudyCard[]): string;
/**
 * Render a 100% self-contained single-file offline interactive HTML courseware bundle
 * (zero network dependencies, strict SHA-256 CSP, data-URI-only images, structured notes
 * with native MathML, transcript, and interactive flip flashcards).
 * @param state - projected course state.
 * @param language - optional BCP-47 language code; auto-detects Chinese vs English from content when omitted.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns complete HTML5 document string.
 */
export declare function exportCourseOfflineHtml(state: CourseState, language?: string, extraCards?: readonly CourseStudyCard[]): string;
/**
 * Build a complete take-away export artifact in the requested format (`markdown`, `anki_csv`, `offline_html`, or `latex_tex`).
 * `latex_pdf` requires Host LuaLaTeX compilation and throws `CourseError` with `COURSE_LATEX_UNAVAILABLE` synchronously.
 * @param state - projected course state.
 * @param format - target export format.
 * @param language - optional BCP-47 language code for localized notes and offline HTML chrome.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns filename, MIME type, encoding, and serialized file contents.
 */
export declare function buildCourseExportArtifact(state: CourseState, format: CourseExportFormat, language?: string, extraCards?: readonly CourseStudyCard[]): CourseExportValue;
