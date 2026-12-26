/**
 * Pure runtime validators for spoken scripts, code patches, and simulation controls.
 * @module @deepseek-ai/dsh-course/validators
 */
import { isValidHexColor, parseXyPadValue } from './sim-protocol.ts';
import type { AnnotatedBlock, CodeHunk, CourseOutlineChapter, SimControl, SimParamValue, SimReferenceImage, SourceKind } from './types.ts';
/**
 * Sanitize untrusted learner-brain text before persisting or injecting into prompts:
 * removes ASCII control characters, strips backticks (preventing Markdown/fence breakout),
 * neutralizes `<learner_data>` boundary tags, normalizes whitespace, and enforces `maxChars`.
 * @param raw - untrusted string from tool arguments, user input, or course state.
 * @param maxChars - positive maximum character length ceiling.
 * @param options - pass `{ allowNewlines: true }` for multiline study fields such as flashcards.
 * @returns sanitized string of length `<= maxChars`.
 */
export declare function sanitizeBrainText(raw: string, maxChars: number, options?: {
    readonly allowNewlines?: boolean;
}): string;
/**
 * Compute exact UTF-8 byte length of a string.
 * @param value - text to measure.
 * @returns UTF-8 byte count.
 */
export declare function utf8ByteLength(value: string): number;
/**
 * Validate a non-empty trimmed string within an optional UTF-8 byte ceiling.
 * @param value - candidate string.
 * @param field - field name for diagnostics.
 * @param maxBytes - optional UTF-8 byte ceiling.
 * @param overflowCode - optional error code when `maxBytes` is exceeded.
 * @returns trimmed string when valid.
 */
export declare function requireNonEmptyString(value: string, field: string, maxBytes?: number, overflowCode?: 'COURSE_INVALID_INPUT' | 'COURSE_SIM_LIMIT_EXCEEDED'): string;
/**
 * Enforce strict separation between visual LaTeX/code and pure spoken Chinese narration.
 * @param script - candidate spoken script.
 * @param maxChars - configured character ceiling.
 * @param field - field name for diagnostics.
 * @returns trimmed spoken script.
 */
export declare function validateSpokenScript(script: string, maxChars: number, field?: string): string;
/** Soft advisory ceiling (chars) for a single `speak_beat.spoken_script`. */
export declare const SPOKEN_SCRIPT_ADVISORY_MAX_CHARS = 250;
/** Soft advisory ceiling (bytes) for `stage_mount_sim.html_bundle`. */
export declare const SIM_BUNDLE_ADVISORY_MAX_BYTES = 4096;
/** Consecutive visual stage mutations without `speak_beat` before emitting a pacing reminder. */
export declare const CONSECUTIVE_VISUAL_ADVISORY_THRESHOLD = 2;
/**
 * Collect non-blocking quality advisories for an already-valid `speak_beat.spoken_script`.
 * Keeps multilingual narration (foreign words, music notes like C/G/F, chemical symbols,
 * chess coordinates, and domain identifiers) free of false positives while flagging overly
 * long beats (> {@link SPOKEN_SCRIPT_ADVISORY_MAX_CHARS} chars) and unpronounceable raw
 * URLs, Markdown links, or ASCII formula operators (`x^2`, `a_n`, `<=`, `>=`, `!=`).
 * @param spokenScript - trimmed, hard-validated spoken script.
 * @returns zero or more actionable advisory strings (never throws).
 */
export declare function collectSpokenScriptAdvisories(spokenScript: string): readonly string[];
/**
 * Collect non-blocking size advisories when `stage_mount_sim.html_bundle` exceeds 4 KB.
 * @param bundleBytes - UTF-8 byte length of the mounted `html_bundle`.
 * @returns zero or one advisory string (never throws).
 */
export declare function collectSimBundleAdvisories(bundleBytes: number): readonly string[];
/**
 * Collect a non-blocking pacing reminder when consecutive visual stage actions occur without `speak_beat`.
 * @param consecutiveVisualCount - number of visual mutations since the last `speak_beat`.
 * @returns zero or one advisory string (never throws).
 */
export declare function collectConsecutiveVisualAdvisories(consecutiveVisualCount: number): readonly string[];
/** Result of applying deterministic 1-based line hunks to a code buffer. */
export interface CodePatchApplication {
    readonly content: string;
    readonly lineCount: number;
    readonly changedLines: readonly number[];
    readonly annotations: readonly {
        readonly line: number;
        readonly text: string;
    }[];
}
/**
 * Split a code buffer into lines, treating an empty string as zero lines.
 * @param content - raw code buffer.
 * @returns ordered array of lines without line terminators.
 */
export declare function splitCodeLines(content: string): string[];
/**
 * Apply ordered, non-overlapping 1-based line hunks to an existing code buffer.
 * @param currentContent - current code text before patching.
 * @param hunks - non-empty list of 1-based line-range edits.
 * @returns updated content, line count, affected 1-based lines, and anchored annotations.
 */
export declare function applyCodeHunks(currentContent: string, hunks: readonly CodeHunk[]): CodePatchApplication;
export { isValidHexColor, parseXyPadValue };
/**
 * Validate an image data/blob URL safe for sandboxed `img-src data: blob:` contexts.
 * @param url - candidate image URL.
 * @param field - field name for error reporting.
 * @returns trimmed safe URL.
 */
export declare function validateSafeMediaUrl(url: string, field: string): string;
/**
 * Validate a reference-image list injected into Creative Studio `HOST_INIT`.
 * @param images - candidate reference images.
 * @returns normalized reference images with unique ids.
 */
export declare function validateReferenceImages(images: readonly SimReferenceImage[] | undefined): readonly SimReferenceImage[] | undefined;
/**
 * Validate a grounded source URI (`document`, `image`, or `web`) and reject scriptable schemes.
 * @param uri - candidate file path, `dsh-resource://` address, media URL, or web URL.
 * @param sourceKind - declared source kind.
 * @param field - field name for diagnostics.
 * @returns trimmed safe URI.
 */
export declare function validateSafeSourceUri(uri: string, sourceKind: SourceKind, field?: string): string;
/**
 * Validate structured Annotated Canvas blocks (unique ids, non-empty content, safe media URLs).
 * @param blocks - candidate blocks.
 * @param maxBytes - UTF-8 byte ceiling across all block content.
 * @returns normalized immutable blocks.
 */
export declare function validateAnnotatedBlocks(blocks: readonly AnnotatedBlock[], maxBytes: number): readonly AnnotatedBlock[];
/**
 * Validate collaborative outline chapters reviewed during `PLANNING`.
 * @param chapters - candidate outline chapters.
 * @returns normalized chapters with unique ids.
 */
export declare function validateOutlineChapters(chapters: readonly CourseOutlineChapter[]): readonly CourseOutlineChapter[];
/** Validated simulation control names and initial parameter map. */
export interface ValidatedSimControls {
    readonly controlNames: readonly string[];
    readonly initialParams: Readonly<Record<string, SimParamValue>>;
}
/**
 * Validate simulation parameter controls and build initial parameter defaults.
 * @param controls - declared controls from `stage_mount_sim` or a `studio` module.
 * @returns unique control names and validated initial parameter values.
 */
export declare function validateSimControls(controls: readonly SimControl[]): ValidatedSimControls;
