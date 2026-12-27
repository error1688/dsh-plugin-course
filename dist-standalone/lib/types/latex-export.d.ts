/**
 * Pure LuaLaTeX course handout generator (`ctexart` for Chinese/CJK and `article`
 * for Latin/fallback compilation, paired with `amsmath`, `txfonts`, TikZ, and PGFPlots).
 * Zero Node or DOM dependencies so Host and browser Client bundles share one exporter.
 * @module @deepseek-ai/dsh-course/latex-export
 */
import type { CourseStudyCard } from './export.ts';
import type { CourseState } from './types.ts';
/** Options controlling LuaLaTeX handout generation. */
export interface CourseLatexExportOptions {
    /** Optional BCP-47 language tag; auto-detects Chinese vs English from `CourseState` when omitted. */
    readonly language?: string | undefined;
    /**
     * Document class strategy:
     * - `'auto'` (default): `ctexart` when CJK text is present or `language` is `zh`, else `article`.
     * - `'ctex'`: always emit `ctexart`.
     * - `'article'`: always emit `article` with `[T1]{fontenc}` for non-CJK Host fallback compilation.
     */
    readonly preambleMode?: 'auto' | 'ctex' | 'article' | undefined;
    /** Optional persisted session flashcards merged into the review section. */
    readonly extraCards?: readonly CourseStudyCard[] | undefined;
    /** Whether to include the numbered spoken transcript section (default `true`). */
    readonly includeTranscript?: boolean | undefined;
}
/**
 * Safely escape LaTeX special characters and common typographic Unicode symbols in plain text.
 * Uses a single pass so emitted LaTeX macros such as `$\cdot$` and `\ldots{}` are never double-escaped.
 * @param text - unescaped plain text string.
 * @returns LaTeX-safe text string compatible with both `T1` (`article`) and `TU` (`ctexart`).
 */
export declare function escapeLatexText(text: string): string;
/**
 * Convert Markdown content into safe LaTeX while preserving `$...$`, `$$...$$`,
 * `\(...\)`, and `\[...\]` math expressions untouched and escaping specials outside math.
 * @param markdown - Markdown source text.
 * @returns LaTeX fragment suitable for inclusion inside a document body.
 */
export declare function convertMarkdownToLatex(markdown: string): string;
/**
 * Generate a complete, publication-grade LuaLaTeX `.tex` course handout from `CourseState`.
 * Loads `amsmath` before `txfonts` and omits `amssymb` to avoid `\iint` and `\openbox` conflicts.
 * @param state - projected course state.
 * @param options - optional language, preamble mode, extra flashcards, and transcript toggle.
 * @returns complete UTF-8 LaTeX document ending with a single trailing newline.
 */
export declare function exportCourseLatex(state: CourseState, options?: CourseLatexExportOptions): string;
