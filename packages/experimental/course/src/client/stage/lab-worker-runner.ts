/**
 * Opaque-origin sandboxed browser runner for JavaScript snippets in hands-on
 * Course Lab modules when Host `ctx.shell` execution is unavailable.
 * Executes learner code inside a hidden `sandbox="allow-scripts"` iframe
 * (without `allow-same-origin`) with a strict CSP and nested Worker so code
 * inherits an opaque `null` origin and cannot access DSH cookies, storage,
 * or same-origin network endpoints.
 * @module @deepseek-ai/dsh-course/client/stage/lab-worker-runner
 */

import type { CodeRunOutput } from '../../types.ts'

/** Maximum runtime (ms) allowed for a single browser-sandbox JavaScript run. */
export const WORKER_RUN_TIMEOUT_MS = 3000

/** Content-Security-Policy enforced inside the opaque-origin JavaScript lab iframe. */
export const SANDBOXED_LAB_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  'worker-src blob:',
  "connect-src 'none'",
  "img-src 'none'",
  "style-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const INNER_WORKER_SOURCE = [
  'self.onmessage = async function (event) {',
  "  var code = String((event && event.data && event.data.code) || '');",
  '  var stdout = [];',
  '  var stderr = [];',
  '  function fmt(args) {',
  '    return Array.prototype.slice.call(args).map(function (item) {',
  "      if (typeof item === 'string') return item;",
  '      try { return JSON.stringify(item); } catch (_) { return String(item); }',
  "    }).join(' ');",
  '  }',
  '  var sandboxConsole = {',
  '    log: function () { stdout.push(fmt(arguments)); },',
  '    info: function () { stdout.push(fmt(arguments)); },',
  '    warn: function () { stderr.push(fmt(arguments)); },',
  '    error: function () { stderr.push(fmt(arguments)); }',
  '  };',
  '  try {',
  "    var fn = new Function('console', 'return (async () => {\\n' + code + '\\n})();');",
  '    var result = await fn(sandboxConsole);',
  '    if (result !== undefined && stdout.length === 0) {',
  "      stdout.push(typeof result === 'string' ? result : JSON.stringify(result));",
  '    }',
  "    self.postMessage({ stdout: stdout.join('\\n'), stderr: stderr.join('\\n'), exit_code: 0 });",
  '  } catch (err) {',
  '    stderr.push(err && err.stack ? String(err.stack) : String(err));',
  "    self.postMessage({ stdout: stdout.join('\\n'), stderr: stderr.join('\\n'), exit_code: 1 });",
  '  }',
  '};',
].join('\n')

function createRunNonce(): string {
  if (typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `lab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Build the complete `srcdoc` HTML document executed inside the opaque-origin
 * `sandbox="allow-scripts"` iframe.
 * @param nonce - per-run nonce authenticating handshake messages.
 * @returns self-contained HTML string with strict CSP and MessagePort bridge.
 */
export function buildSandboxedLabSrcdoc(nonce: string): string {
  const safeNonce = JSON.stringify(nonce)
  const safeWorkerSrc = JSON.stringify(INNER_WORKER_SOURCE)
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SANDBOXED_LAB_CSP}">
</head>
<body>
<script>
(function () {
  var NONCE = ${safeNonce};
  var WORKER_SRC = ${safeWorkerSrc};
  function fmt(args) {
    return Array.prototype.slice.call(args).map(function (item) {
      if (typeof item === 'string') return item;
      try { return JSON.stringify(item); } catch (_) { return String(item); }
    }).join(' ');
  }
  async function runInline(code) {
    var stdout = [];
    var stderr = [];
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
      return { stdout: stdout.join('\\n'), stderr: stderr.join('\\n'), exit_code: 0 };
    } catch (err) {
      stderr.push(err && err.stack ? String(err.stack) : String(err));
      return { stdout: stdout.join('\\n'), stderr: stderr.join('\\n'), exit_code: 1 };
    }
  }
  function runWithOpaqueWorker(code, reply) {
    if (typeof Worker !== 'function' || typeof Blob !== 'function' || !URL || typeof URL.createObjectURL !== 'function') {
      runInline(code).then(reply);
      return;
    }
    var blobUrl = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    var worker;
    try {
      worker = new Worker(blobUrl);
    } catch (_) {
      URL.revokeObjectURL(blobUrl);
      runInline(code).then(reply);
      return;
    }
    var done = false;
    function finish(payload) {
      if (done) return;
      done = true;
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
      reply(payload);
    }
    worker.onmessage = function (ev) { finish(ev && ev.data ? ev.data : { stdout: '', stderr: '', exit_code: 0 }); };
    worker.onerror = function (ev) { finish({ stdout: '', stderr: (ev && ev.message) || 'Worker execution error', exit_code: 1 }); };
    worker.postMessage({ code: code });
  }
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.type !== 'COURSE_LAB_RUN' || data.nonce !== NONCE) return;
    var port = event.ports && event.ports[0];
    if (!port) return;
    runWithOpaqueWorker(String(data.code || ''), function (result) {
      port.postMessage({ type: 'COURSE_LAB_RESULT', nonce: NONCE, result: result });
    });
  });
  window.parent.postMessage({ type: 'COURSE_LAB_READY', nonce: NONCE }, '*');
})();
</script>
</body>
</html>`
}

/**
 * Check whether the browser sandbox runner can execute the given language locally.
 * @param language - logical language name.
 * @returns true for plain JavaScript dialects.
 */
export function canRunInBrowserWorker(language: string): boolean {
  const normalized = language.trim().toLowerCase()
  return normalized === 'javascript' || normalized === 'js' || normalized === 'mjs'
}

/**
 * Execute JavaScript code inside an opaque-origin `sandbox="allow-scripts"` iframe
 * (never inheriting the host page's origin) with a hard timeout.
 * @param code - JavaScript source string.
 * @param timeoutMs - deadline in milliseconds (defaults to {@link WORKER_RUN_TIMEOUT_MS}).
 * @returns captured stdout, stderr, and exit code.
 */
export function runJavaScriptInWorker(
  code: string,
  timeoutMs: number = WORKER_RUN_TIMEOUT_MS,
): Promise<CodeRunOutput> {
  if (
    typeof document === 'undefined'
    || typeof window === 'undefined'
    || typeof globalThis.MessageChannel !== 'function'
  ) {
    return Promise.resolve({
      command: 'browser-sandbox',
      stdout: '',
      stderr: 'Browser sandbox runtime is unavailable in this environment.',
      exit_code: 1,
    })
  }

  const nonce = createRunNonce()
  const channel = new globalThis.MessageChannel()
  const iframe = document.createElement('iframe')
  iframe.setAttribute('sandbox', 'allow-scripts')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.display = 'none'
  iframe.srcdoc = buildSandboxedLabSrcdoc(nonce)

  return new Promise<CodeRunOutput>((resolve) => {
    let settled = false
    let dispatched = false

    const finish = (output: CodeRunOutput): void => {
      if (settled) return
      settled = true
      globalThis.clearTimeout(timer)
      window.removeEventListener('message', onWindowMessage)
      channel.port1.onmessage = null
      channel.port1.close()
      iframe.remove()
      resolve(output)
    }

    const timer = globalThis.setTimeout(() => {
      finish({
        command: 'browser-sandbox',
        stdout: '',
        stderr: `Execution timed out after ${timeoutMs} ms.`,
        exit_code: 124,
      })
    }, timeoutMs)

    channel.port1.onmessage = (
      event: MessageEvent<{
        readonly type?: string
        readonly nonce?: string
        readonly result?: { readonly stdout?: string; readonly stderr?: string; readonly exit_code?: number }
      } | null | undefined>,
    ) => {
      const payload = event.data
      if (payload?.type !== 'COURSE_LAB_RESULT' || payload.nonce !== nonce) return
      const res = payload.result
      finish({
        command: 'browser-sandbox',
        stdout: typeof res?.stdout === 'string' ? res.stdout : '',
        stderr: typeof res?.stderr === 'string' ? res.stderr : '',
        exit_code: typeof res?.exit_code === 'number' ? res.exit_code : 0,
      })
    }

    const onWindowMessage = (event: MessageEvent<{ readonly type?: string; readonly nonce?: string } | null | undefined>) => {
      if (dispatched || event.source !== iframe.contentWindow) return
      if (event.data?.type !== 'COURSE_LAB_READY' || event.data.nonce !== nonce) return
      dispatched = true
      try {
        iframe.contentWindow?.postMessage(
          { type: 'COURSE_LAB_RUN', nonce, code },
          '*',
          [channel.port2],
        )
      } catch (error) {
        finish({
          command: 'browser-sandbox',
          stdout: '',
          stderr: error instanceof Error ? error.message : String(error),
          exit_code: 1,
        })
      }
    }

    window.addEventListener('message', onWindowMessage)
    document.body.appendChild(iframe)
  })
}
