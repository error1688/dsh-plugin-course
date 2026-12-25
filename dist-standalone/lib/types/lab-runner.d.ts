/**
 * Sandboxed Host lab-code runner backed by optional `ctx.shell`.
 * Passes learner source code strictly via `stdin` to fixed per-language command
 * templates so filenames or code contents can never inject shell arguments.
 * @module @deepseek-ai/dsh-course/lab-runner
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Session } from '@deepseek-ai/dsh-session';
import type { ShellExecRequest } from '@deepseek-ai/dsh-shell';
import type { CourseRunLabValue } from './types.ts';
/** Hard execution timeout (ms) for interactive learner lab runs. */
export declare const LAB_RUN_TIMEOUT_MS = 10000;
/** Captured stdout/stderr budget (bytes) for interactive learner lab runs. */
export declare const LAB_RUN_MAX_OUTPUT_BYTES = 32768;
interface LabCommandSpec {
    readonly command: string;
    readonly displayCommand: string;
}
/**
 * Normalize a lab language alias into its canonical host-runner key.
 * Shell languages (`bash`, `sh`, `shell`) are intentionally excluded so the
 * interactive lab runner never acts as an unapproved host shell primitive.
 * @param language - logical language name or alias.
 * @returns canonical language identifier, or `null` when unsupported for host execution.
 */
export declare function canonicalLabLanguage(language: string): string | null;
/**
 * Resolve a fixed, stdin-driven sandbox command for the requested language.
 * @param language - logical language name (e.g. `python`, `sql`, `rust`, `typescript`).
 * @returns fixed command template, or `null` when the language is unsupported.
 */
export declare function resolveLabCommand(language: string): LabCommandSpec | null;
/**
 * Execute learner code in a hands-on course lab through Host `ctx.shell` when available.
 * @param ctx - Host Cordis context carrying optional `shell`.
 * @param input - language, source code, optional working directory, byte cap, and abort signal.
 * @returns captured execution output and runner classification.
 */
export declare function executeCourseLabCode(ctx: Context, input: {
    readonly language: string;
    readonly content: string;
    readonly maxCodeBytes: number;
    readonly timeoutMs?: number | undefined;
    readonly maxOutputBytes?: number | undefined;
    readonly session?: Session | undefined;
    readonly workdir?: string | undefined;
    readonly sandboxPolicy?: ShellExecRequest['sandboxPolicy'];
    readonly signal?: AbortSignal | undefined;
}): Promise<CourseRunLabValue>;
export {};
