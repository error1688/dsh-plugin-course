/**
 * Sandboxed Host lab-code runner backed by optional `ctx.shell`.
 * Passes learner source code strictly via `stdin` to fixed per-language command
 * templates so filenames or code contents can never inject shell arguments.
 * @module @deepseek-ai/dsh-course/lab-runner
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ShellExecRequest } from '@deepseek-ai/dsh-shell'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { CourseRunLabValue } from './types.ts'
import { utf8ByteLength } from './validators.ts'

/** Hard execution timeout (ms) for interactive learner lab runs. */
export const LAB_RUN_TIMEOUT_MS = 10_000

/** Captured stdout/stderr budget (bytes) for interactive learner lab runs. */
export const LAB_RUN_MAX_OUTPUT_BYTES = 32_768

interface LabCommandSpec {
  readonly command: string
  readonly displayCommand: string
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, '\'\\\'\'')}'`
}

const PYTHON_SQLITE_DRIVER = [
  'import sqlite3, sys',
  'sql = sys.stdin.read()',
  'conn = sqlite3.connect(":memory:")',
  'cur = conn.cursor()',
  'def run_stmt(stmt):',
  '    try:',
  '        cur.execute(stmt)',
  '    except sqlite3.Error as exc:',
  '        sys.stderr.write(f"SQLite error: {exc}\\n")',
  '        if "____" in stmt:',
  '            sys.stderr.write("Hint: replace the ____ blank placeholder before running.\\n")',
  '        sys.exit(1)',
  '    if cur.description:',
  '        cols = [d[0] for d in cur.description]',
  '        print(" | ".join(cols))',
  '        print("-+-".join("-" * max(len(c), 3) for c in cols))',
  '        for row in cur.fetchall():',
  '            print(" | ".join("NULL" if v is None else str(v) for v in row))',
  'buf = ""',
  'for line in sql.splitlines(True):',
  '    buf += line',
  '    if sqlite3.complete_statement(buf):',
  '        stmt = buf.strip()',
  '        buf = ""',
  '        if stmt:',
  '            run_stmt(stmt)',
  'if buf.strip():',
  '    run_stmt(buf.strip())',
  'conn.commit()',
].join('\n')

/**
 * Normalize a lab language alias into its canonical host-runner key.
 * Shell languages (`bash`, `sh`, `shell`) are intentionally excluded so the
 * interactive lab runner never acts as an unapproved host shell primitive.
 * @param language - logical language name or alias.
 * @returns canonical language identifier, or `null` when unsupported for host execution.
 */
export function canonicalLabLanguage(language: string): string | null {
  switch (language.trim().toLowerCase()) {
    case 'python':
    case 'py':
      return 'python'
    case 'javascript':
    case 'js':
    case 'mjs':
    case 'jsx':
      return 'javascript'
    case 'typescript':
    case 'ts':
    case 'tsx':
      return 'typescript'
    case 'sql':
    case 'sqlite':
      return 'sql'
    case 'rust':
    case 'rs':
      return 'rust'
    case 'go':
    case 'golang':
      return 'go'
    case 'c':
      return 'c'
    case 'cpp':
    case 'c++':
    case 'cc':
    case 'cxx':
      return 'cpp'
    default:
      return null
  }
}

/**
 * Resolve a fixed, stdin-driven sandbox command for the requested language.
 * @param language - logical language name (e.g. `python`, `sql`, `rust`, `typescript`).
 * @returns fixed command template, or `null` when the language is unsupported.
 */
export function resolveLabCommand(language: string): LabCommandSpec | null {
  const canonical = canonicalLabLanguage(language)
  switch (canonical) {
    case 'python':
      return { command: 'python3 -', displayCommand: 'python3' }
    case 'javascript':
      return { command: 'node --input-type=module', displayCommand: 'node' }
    case 'typescript':
      return {
        command: 'node --experimental-strip-types --input-type=module-typescript',
        displayCommand: 'node --experimental-strip-types',
      }
    case 'sql':
      return {
        command: `python3 -c ${shellSingleQuote(PYTHON_SQLITE_DRIVER)}`,
        displayCommand: 'sqlite3 (in-memory)',
      }
    case 'rust':
      return {
        command: 'd=$(mktemp -d) && trap "rm -rf \\"$d\\"" EXIT && cat > "$d/main.rs" && rustc "$d/main.rs" -o "$d/main" && "$d/main"',
        displayCommand: 'rustc && ./main',
      }
    case 'go':
      return {
        command: 'd=$(mktemp -d) && trap "rm -rf \\"$d\\"" EXIT && cat > "$d/main.go" && go run "$d/main.go"',
        displayCommand: 'go run main.go',
      }
    case 'c':
      return {
        command: 'd=$(mktemp -d) && trap "rm -rf \\"$d\\"" EXIT && cat > "$d/main.c" && cc -std=c11 "$d/main.c" -lm -o "$d/main" && "$d/main"',
        displayCommand: 'cc && ./main',
      }
    case 'cpp':
      return {
        command: 'd=$(mktemp -d) && trap "rm -rf \\"$d\\"" EXIT && cat > "$d/main.cpp" && c++ -std=c++17 "$d/main.cpp" -o "$d/main" && "$d/main"',
        displayCommand: 'c++ && ./main',
      }
    default:
      return null
  }
}

function truncateUtf8ToBytes(text: string, maxBytes: number): string {
  if (utf8ByteLength(text) <= maxBytes) return text
  const truncated = Buffer.from(text, 'utf8').subarray(0, maxBytes).toString('utf8')
  return `${truncated}\n[output truncated to ${maxBytes} bytes]`
}

/**
 * Execute learner code in a hands-on course lab through Host `ctx.shell` when available.
 * @param ctx - Host Cordis context carrying optional `shell`.
 * @param input - language, source code, optional working directory, byte cap, and abort signal.
 * @returns captured execution output and runner classification.
 */
export async function executeCourseLabCode(
  ctx: Context,
  input: {
    readonly language: string
    readonly content: string
    readonly maxCodeBytes: number
    readonly timeoutMs?: number | undefined
    readonly maxOutputBytes?: number | undefined
    readonly session?: Session | undefined
    readonly workdir?: string | undefined
    readonly sandboxPolicy?: ShellExecRequest['sandboxPolicy']
    readonly signal?: AbortSignal | undefined
  },
): Promise<CourseRunLabValue> {
  if (utf8ByteLength(input.content) > input.maxCodeBytes) {
    return {
      runner: 'unavailable',
      runOutput: {
        stdout: '',
        stderr: `Code exceeds maximum size of ${input.maxCodeBytes} bytes.`,
        exit_code: 1,
      },
    }
  }

  const commandSpec = resolveLabCommand(input.language)
  if (commandSpec === null) {
    return {
      runner: 'unavailable',
      runOutput: {
        stdout: '',
        stderr: `Live execution is not configured for language "${input.language}".`,
        exit_code: 1,
      },
    }
  }

  const shell = ctx.get('shell')
  if (shell === undefined) {
    return {
      runner: 'unavailable',
      runOutput: {
        command: commandSpec.displayCommand,
        stdout: '',
        stderr: 'Host sandbox shell executor is unavailable in this environment.',
        exit_code: 1,
      },
    }
  }

  const workdir = input.workdir
    ?? (input.session === undefined
      ? undefined
      : (ctx.get('workingDirectory')?.get(input.session) ?? input.session.header.cwd))
  const resolvedSandboxPolicy = input.sandboxPolicy
    ?? (input.session === undefined
      ? undefined
      : ctx.get('sandboxPolicy')?.resolve({ session: input.session }))
  // Clamp workspace-write to read-only so interactive lab runs cannot mutate workspace files
  // while still honoring an explicit session-level danger-full-access grant when configured.
  const sandboxPolicy = resolvedSandboxPolicy?.mode === 'workspace-write'
    ? { ...resolvedSandboxPolicy, mode: 'read-only' as const }
    : resolvedSandboxPolicy
  const outputBudget = input.maxOutputBytes ?? LAB_RUN_MAX_OUTPUT_BYTES

  ctx.logger.info(
    `course: executing host lab (${commandSpec.displayCommand}, mode=${sandboxPolicy?.mode ?? 'default'}, session=${input.session?.id ?? 'unbound'})`,
  )

  const spec = shell.resolve({
    command: commandSpec.command,
    stdin: input.content,
    timeoutMs: input.timeoutMs ?? LAB_RUN_TIMEOUT_MS,
    onExpiry: 'kill',
    stdoutMaxBytes: outputBudget,
    ...(workdir === undefined ? {} : { workdir }),
    ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  })
  const execution = await shell.execute(spec)
  const result = await execution.result()
  let stderrText = truncateUtf8ToBytes(result.stderr.text, outputBudget)
  if (result.timedOut) {
    const suffix = `Execution timed out after ${result.timeoutMs} ms.`
    stderrText = stderrText.length > 0 ? `${stderrText}\n${suffix}` : suffix
  } else if (result.aborted) {
    const suffix = 'Execution aborted.'
    stderrText = stderrText.length > 0 ? `${stderrText}\n${suffix}` : suffix
  }
  return {
    runner: 'host-shell',
    runOutput: {
      command: commandSpec.displayCommand,
      stdout: truncateUtf8ToBytes(result.stdout.text, outputBudget),
      stderr: stderrText,
      exit_code: result.exitCode ?? (result.timedOut ? 124 : 1),
    },
  }
}
