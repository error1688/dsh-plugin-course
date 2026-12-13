/**
 * Lightweight browser Web Worker runner for JavaScript snippets in hands-on
 * Course Lab modules when Host `ctx.shell` execution is unavailable.
 * Terminates the worker immediately on completion or after {@link WORKER_RUN_TIMEOUT_MS}.
 * @module @deepseek-ai/dsh-course/client/stage/lab-worker-runner
 */

import type { CodeRunOutput } from '../../types.ts'

/** Maximum runtime (ms) allowed for a single browser-worker JavaScript run. */
export const WORKER_RUN_TIMEOUT_MS = 3000

const WORKER_BOOTSTRAP_SOURCE = `
self.onmessage = async function (event) {
  var code = String((event && event.data && event.data.code) || '');
  var stdout = [];
  var stderr = [];
  function fmt(args) {
    return Array.prototype.slice.call(args).map(function (item) {
      if (typeof item === 'string') return item;
      try { return JSON.stringify(item); } catch (_) { return String(item); }
    }).join(' ');
  }
  var sandboxConsole = {
    log: function () { stdout.push(fmt(arguments)); },
    info: function () { stdout.push(fmt(arguments)); },
    warn: function () { stderr.push(fmt(arguments)); },
    error: function () { stderr.push(fmt(arguments)); }
  };
  try {
    var fn = new Function('console', 'return (async () => {\\n' + code + '\\n})();');
    var result = await fn(sandboxConsole);
    if (result !== undefined && stdout.length === 0) {
      stdout.push(typeof result === 'string' ? result : JSON.stringify(result));
    }
    self.postMessage({ stdout: stdout.join('\\n'), stderr: stderr.join('\\n'), exit_code: 0 });
  } catch (err) {
    stderr.push(err && err.stack ? String(err.stack) : String(err));
    self.postMessage({ stdout: stdout.join('\\n'), stderr: stderr.join('\\n'), exit_code: 1 });
  }
};
`

/**
 * Check whether the browser worker runner can execute the given language locally.
 * @param language - logical language name.
 * @returns true for plain JavaScript dialects.
 */
export function canRunInBrowserWorker(language: string): boolean {
  const normalized = language.trim().toLowerCase()
  return normalized === 'javascript' || normalized === 'js' || normalized === 'mjs'
}

/**
 * Execute JavaScript code inside an isolated Blob Web Worker with a hard timeout.
 * @param code - JavaScript source string.
 * @param timeoutMs - deadline in milliseconds (defaults to {@link WORKER_RUN_TIMEOUT_MS}).
 * @returns captured stdout, stderr, and exit code.
 */
export function runJavaScriptInWorker(
  code: string,
  timeoutMs: number = WORKER_RUN_TIMEOUT_MS,
): Promise<CodeRunOutput> {
  if (
    typeof globalThis.Worker === 'undefined'
    || typeof globalThis.Blob === 'undefined'
    || typeof URL.createObjectURL !== 'function'
  ) {
    return Promise.resolve({
      command: 'browser-worker',
      stdout: '',
      stderr: 'Browser worker runtime is unavailable in this environment.',
      exit_code: 1,
    })
  }

  const blob = new Blob([WORKER_BOOTSTRAP_SOURCE], { type: 'text/javascript' })
  const blobUrl = URL.createObjectURL(blob)
  let worker: Worker
  try {
    worker = new Worker(blobUrl)
  } catch (error) {
    URL.revokeObjectURL(blobUrl)
    return Promise.resolve({
      command: 'browser-worker',
      stdout: '',
      stderr: error instanceof Error ? error.message : String(error),
      exit_code: 1,
    })
  }

  return new Promise<CodeRunOutput>((resolve) => {
    let settled = false
    const finish = (output: CodeRunOutput): void => {
      if (settled) return
      settled = true
      globalThis.clearTimeout(timer)
      worker.terminate()
      URL.revokeObjectURL(blobUrl)
      resolve(output)
    }

    const timer = globalThis.setTimeout(() => {
      finish({
        command: 'browser-worker',
        stdout: '',
        stderr: `Execution timed out after ${timeoutMs} ms.`,
        exit_code: 124,
      })
    }, timeoutMs)

    worker.onmessage = (event: MessageEvent<{ stdout?: string; stderr?: string; exit_code?: number } | null | undefined>) => {
      const data = event.data
      finish({
        command: 'browser-worker',
        stdout: typeof data?.stdout === 'string' ? data.stdout : '',
        stderr: typeof data?.stderr === 'string' ? data.stderr : '',
        exit_code: typeof data?.exit_code === 'number' ? data.exit_code : 0,
      })
    }

    worker.onerror = (event: ErrorEvent) => {
      finish({
        command: 'browser-worker',
        stdout: '',
        stderr: event.message || 'Worker execution error',
        exit_code: 1,
      })
    }

    worker.postMessage({ code })
  })
}
