/**
 * Opaque-origin sandboxed browser runner for JavaScript snippets in hands-on
 * Course Lab modules when Host `ctx.shell` execution is unavailable.
 * Executes learner code inside a hidden `sandbox="allow-scripts"` iframe
 * (without `allow-same-origin`) with a strict CSP and nested Worker so code
 * inherits an opaque `null` origin and cannot access DSH cookies, storage,
 * or same-origin network endpoints.
 * @module @deepseek-ai/dsh-course/client/stage/lab-worker-runner
 */
import type { CodeRunOutput } from '../../types.ts';
/** Maximum runtime (ms) allowed for a single browser-sandbox JavaScript run. */
export declare const WORKER_RUN_TIMEOUT_MS = 3000;
/** Content-Security-Policy enforced inside the opaque-origin JavaScript lab iframe. */
export declare const SANDBOXED_LAB_CSP: string;
/**
 * Build the complete `srcdoc` HTML document executed inside the opaque-origin
 * `sandbox="allow-scripts"` iframe.
 * @param nonce - per-run nonce authenticating handshake messages.
 * @returns self-contained HTML string with strict CSP and MessagePort bridge.
 */
export declare function buildSandboxedLabSrcdoc(nonce: string): string;
/**
 * Check whether the browser sandbox runner can execute the given language locally.
 * @param language - logical language name.
 * @returns true for plain JavaScript dialects.
 */
export declare function canRunInBrowserWorker(language: string): boolean;
/**
 * Execute JavaScript code inside an opaque-origin `sandbox="allow-scripts"` iframe
 * (never inheriting the host page's origin) with a hard timeout.
 * @param code - JavaScript source string.
 * @param timeoutMs - deadline in milliseconds (defaults to {@link WORKER_RUN_TIMEOUT_MS}).
 * @returns captured stdout, stderr, and exit code.
 */
export declare function runJavaScriptInWorker(code: string, timeoutMs?: number): Promise<CodeRunOutput>;
