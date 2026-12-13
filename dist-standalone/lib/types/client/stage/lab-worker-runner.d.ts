/**
 * Lightweight browser Web Worker runner for JavaScript snippets in hands-on
 * Course Lab modules when Host `ctx.shell` execution is unavailable.
 * Terminates the worker immediately on completion or after {@link WORKER_RUN_TIMEOUT_MS}.
 * @module @deepseek-ai/dsh-course/client/stage/lab-worker-runner
 */
import type { CodeRunOutput } from '../../types.ts';
/** Maximum runtime (ms) allowed for a single browser-worker JavaScript run. */
export declare const WORKER_RUN_TIMEOUT_MS = 3000;
/**
 * Check whether the browser worker runner can execute the given language locally.
 * @param language - logical language name.
 * @returns true for plain JavaScript dialects.
 */
export declare function canRunInBrowserWorker(language: string): boolean;
/**
 * Execute JavaScript code inside an isolated Blob Web Worker with a hard timeout.
 * @param code - JavaScript source string.
 * @param timeoutMs - deadline in milliseconds (defaults to {@link WORKER_RUN_TIMEOUT_MS}).
 * @returns captured stdout, stderr, and exit code.
 */
export declare function runJavaScriptInWorker(code: string, timeoutMs?: number): Promise<CodeRunOutput>;
