/**
 * Lightweight synchronous CodeMirror 6 `StreamLanguage` tokenizers for common
 * teaching languages beyond JavaScript/TypeScript and Python.
 * Replaces `@codemirror/language-data` (~1.5 MB of legacy modes) so the lazy
 * `CodeMirrorEditor` chunk stays compact while still highlighting SQL, Rust,
 * Go, C/C++, Java, Shell, JSON, HTML/XML, CSS, YAML, and Markdown.
 * @module @deepseek-ai/dsh-course/client/stage/codemirror-stream-langs
 */
import type { Extension } from '@codemirror/state';
/**
 * Resolve a lightweight synchronous `StreamLanguage` extension for a normalized
 * language key or file extension.
 * @param languageKey - normalized lowercase language name.
 * @param filePath - active file path used as extension fallback.
 * @returns CodeMirror extension or `null` when no stream grammar matches.
 */
export declare function createStreamLanguageExtension(languageKey: string, filePath: string): Extension | null;
