/**
 * Pure runtime validators for spoken scripts, code patches, and simulation controls.
 * @module @deepseek-ai/dsh-course/validators
 */
import type { CodeHunk, SimControl, SimParamValue } from './types.ts';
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
 * Flags overly long beats (> {@link SPOKEN_SCRIPT_ADVISORY_MAX_CHARS} chars) and bare ASCII
 * variable/Greek tokens embedded inside CJK narration (while ignoring ordinary CJK+letter
 * phrases such as "选项 A", "C 语言", "B 站", or "第 N 项") so the model self-corrects on later beats.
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
/** Validated simulation control names and initial parameter map. */
export interface ValidatedSimControls {
    readonly controlNames: readonly string[];
    readonly initialParams: Readonly<Record<string, SimParamValue>>;
}
/**
 * Validate simulation parameter controls and build initial parameter defaults.
 * @param controls - declared controls from `stage_mount_sim`.
 * @returns unique control names and validated initial parameter values.
 */
export declare function validateSimControls(controls: readonly SimControl[]): ValidatedSimControls;
