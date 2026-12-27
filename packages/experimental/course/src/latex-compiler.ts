/**
 * Sandboxed Host LuaLaTeX + TikZ + PGFPlots compiler and toolchain probe.
 * Converts validated TikZ bodies to tight-cropped vector SVG and compiles
 * self-contained LaTeX handouts to PDF without invoking a shell.
 * @module @deepseek-ai/dsh-course/latex-compiler
 */

import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CourseError } from './errors.ts'
import type { CourseLatexStatus } from './types.ts'
import { utf8ByteLength } from './validators.ts'
import { TIKZ_ALLOWED_LIBRARIES, type TikzAllowedLibrary } from './widget-protocol.ts'

const CJK_TEXT_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/
const TIKZ_ENV_RE = /\\begin\s*\{\s*tikzpicture\s*\}/
const PGFPLOTS_USAGE_RE = /\\begin\s*\{\s*(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis)\s*\}|\\addplot(?![a-zA-Z])/
const DOC_CTEX_USAGE_RE = /\\documentclass(?:\[[^\]]*\])?\s*\{\s*ctex(?:art|rep|book)\s*\}|\\usepackage(?:\[[^\]]*\])?\s*\{\s*ctex\s*\}/
const DOC_LUAOTFLOAD_USEPACKAGE_RE = /\\usepackage(?:\[[^\]]*\])?\s*\{([^}]*)\}/g
const LUAOTFLOAD_PACKAGES: ReadonlySet<string> = new Set([
  'ctex',
  'fontspec',
  'luatexja',
  'luatexja-fontspec',
])
const DOC_PGFPLOTS_USAGE_RE = /\\usepackage(?:\[[^\]]*\])?\s*\{\s*pgfplots\s*\}/
const DOC_RERUN_SOURCE_RE = /\\tableofcontents(?![a-zA-Z])|\\eqref(?![a-zA-Z])/
const DOC_RERUN_LOG_RE = /Rerun to get (?:cross-references|outlines|citations) right|Label\(s\) may have changed/i
const LATEX_WARNING_RE = /^(?:LaTeX|Package\s+\S+|Class\s+\S+)\s+Warning:.*$/gm

const ALLOWED_LIBRARY_SET: ReadonlySet<string> = new Set(TIKZ_ALLOWED_LIBRARIES)

const SAFE_LUALATEX_ENV: Readonly<Record<string, string>> = {
  openin_any: 'r',
  openout_any: 'p',
  shell_escape: 'f',
  max_print_line: '1000',
}

const DEFAULT_BORDER_PT = 6
const MAX_BORDER_PT = 48
const MIN_LOG_BUFFER_BYTES = 4 * 1024 * 1024
const MIN_DOC_INPUT_BYTES = 512 * 1024
const MAX_ERROR_SUMMARY_CHARS = 500
const MAX_WARNINGS = 20

const FORBIDDEN_DOC_COMMANDS: ReadonlySet<string> = new Set([
  'directlua',
  'latelua',
  'write',
  'immediate',
  'openin',
  'openout',
  'closein',
  'closeout',
  'read',
  'readline',
  'newwrite',
  'newread',
  'input',
  '@@input',
  'include',
  'includeonly',
  'endinput',
  'catcode',
  'csname',
  'scantokens',
  'special',
  'shellescape',
  'pdfobj',
  'pdffilemoddate',
  'pdfmdfivesum',
  'dump',
])

const FORBIDDEN_TIKZ_COMMANDS: ReadonlySet<string> = new Set([
  ...FORBIDDEN_DOC_COMMANDS,
  'documentclass',
  'usepackage',
  'requirepackage',
])

const FORBIDDEN_DOC_ENVS: ReadonlySet<string> = new Set([
  'filecontents',
  'filecontents*',
  'luacode',
  'luacode*',
  'luacodestar',
])
const FORBIDDEN_TIKZ_ENVS: ReadonlySet<string> = new Set([
  'document',
  'filecontents',
  'filecontents*',
  'luacode',
  'luacode*',
  'luacodestar',
])

/** Options for wrapping a TikZ body inside a standalone LuaLaTeX source file. */
export interface BuildStandaloneTikzTexOptions {
  readonly tikzCode: string
  readonly libraries?: readonly string[] | undefined
  readonly usePgfplots?: boolean | undefined
  readonly borderPt?: number | undefined
  readonly includeCtex?: boolean | undefined
}

/** Result of sanitizing a compiled SVG document. */
export interface SanitizedSvgResult {
  readonly svg: string
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly dataUrl: string
}

/** Captured subprocess result from a {@link LatexCommandRunner}. */
export interface LatexCommandExecutionResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut: boolean
  readonly aborted: boolean
  readonly errorCode?: string | undefined
  readonly errorMessage?: string | undefined
}

/** Invocation options passed to a {@link LatexCommandRunner}. */
export interface LatexCommandRunnerOptions {
  readonly cwd?: string | undefined
  readonly env?: NodeJS.ProcessEnv | undefined
  readonly timeoutMs: number
  readonly maxBufferBytes: number
  readonly signal?: AbortSignal | undefined
}

/** Injectable non-shell command runner used by {@link CourseLatexCompiler}. */
export type LatexCommandRunner = (
  command: string,
  args: readonly string[],
  options: LatexCommandRunnerOptions,
) => Promise<LatexCommandExecutionResult>

/** Configuration options for constructing a {@link CourseLatexCompiler}. */
export interface CourseLatexCompilerOptions {
  readonly enabled: boolean
  readonly timeoutMs: number
  readonly maxTikzBytes: number
  readonly maxLatexOutputBytes: number
  readonly runner?: LatexCommandRunner | undefined
  readonly tempDirBase?: string | undefined
}

/** Input payload for compiling one TikZ/PGFPlots diagram to SVG. */
export interface CompileTikzInput {
  readonly tikzCode: string
  readonly libraries?: readonly string[] | undefined
  readonly usePgfplots?: boolean | undefined
  readonly borderPt?: number | undefined
  readonly includeCtex?: boolean | undefined
}

/** Output artifact returned by {@link CourseLatexCompiler.compileTikzToSvg}. */
export interface CompileTikzResult {
  readonly svg: string
  readonly dataUrl: string
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly texSource: string
  readonly usedCtex: boolean
  readonly usedPgfplots: boolean
  readonly byteLength: number
}

/** Options for {@link CourseLatexCompiler.compileLatexDocumentToPdf}. */
export interface CompileLatexPdfOptions {
  readonly signal?: AbortSignal | undefined
  readonly requireCtex?: boolean | undefined
}

/** Output artifact returned by {@link CourseLatexCompiler.compileLatexDocumentToPdf}. */
export interface CompileLatexPdfResult {
  readonly pdfBase64: string
  readonly byteLength: number
  readonly usedCtex: boolean
  readonly warnings: readonly string[]
}

/**
 * Strip unescaped `%` line comments while preserving newlines and `\%` literals.
 * @param source - raw TeX source text.
 * @returns source with comment bodies removed.
 */
function stripTexLineComments(source: string): string {
  const out: string[] = []
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    if (ch === '\\') {
      let end = i
      while (end < source.length && source[end] === '\\') end += 1
      out.push(source.slice(i, end))
      if ((end - i) % 2 === 1 && source[end] === '%') {
        out.push('%')
        i = end + 1
      } else {
        i = end
      }
      continue
    }
    if (ch === '%') {
      while (i < source.length && source[i] !== '\n') i += 1
      continue
    }
    if (ch !== undefined) {
      out.push(ch)
    }
    i += 1
  }
  return out.join('')
}

function findForbiddenTexToken(
  uncommented: string,
  forbiddenCommands: ReadonlySet<string>,
  forbiddenEnvs: ReadonlySet<string>,
  blockPdfPrefix: boolean,
): string | null {
  if (uncommented.includes('^^')) {
    return '^^'
  }
  let i = 0
  while (i < uncommented.length) {
    if (uncommented[i] !== '\\') {
      i += 1
      continue
    }
    let end = i
    while (end < uncommented.length && uncommented[end] === '\\') end += 1
    const slashCount = end - i
    // An even run of backslashes represents literal `\\` line breaks, not a command prefix.
    if (slashCount % 2 === 0) {
      i = end
      continue
    }
    let nameEnd = end
    while (nameEnd < uncommented.length && /[a-zA-Z@]/.test(uncommented[nameEnd] ?? '')) {
      nameEnd += 1
    }
    const rawName = uncommented.slice(end, nameEnd)
    const lowerName = rawName.toLowerCase()
    if (lowerName === 'write') {
      const tail = uncommented.slice(nameEnd).match(/^\s*18(?![0-9])/)
      if (tail !== null) {
        return '\\write18'
      }
      if (forbiddenCommands.has('write')) {
        return '\\write'
      }
    }
    if (forbiddenCommands.has(lowerName) || lowerName.startsWith('lua')) {
      return `\\${rawName}`
    }
    if (blockPdfPrefix && lowerName.startsWith('pdf')) {
      return `\\${rawName}`
    }
    if (lowerName === 'begin' || lowerName === 'end') {
      const envMatch = uncommented.slice(nameEnd).match(/^\s*\{\s*([a-zA-Z*]+)\s*\}/)
      const envRaw = envMatch?.[1]
      const envName = envRaw?.toLowerCase()
      if (envRaw !== undefined && envName !== undefined && forbiddenEnvs.has(envName)) {
        return `\\${rawName}{${envRaw}}`
      }
    }
    i = nameEnd > end ? nameEnd : end + 1
  }
  return null
}

function requiresLuaOtfLoad(uncommented: string, usesCtex: boolean): boolean {
  if (usesCtex || DOC_CTEX_USAGE_RE.test(uncommented)) {
    return true
  }
  for (const match of uncommented.matchAll(DOC_LUAOTFLOAD_USEPACKAGE_RE)) {
    const pkgList = match[1]
    if (pkgList === undefined) continue
    for (const rawPkg of pkgList.split(',')) {
      if (LUAOTFLOAD_PACKAGES.has(rawPkg.trim())) {
        return true
      }
    }
  }
  return false
}

function clampBorderPt(borderPt: number | undefined): number {
  if (borderPt === undefined || !Number.isFinite(borderPt)) {
    return DEFAULT_BORDER_PT
  }
  return Math.max(0, Math.min(MAX_BORDER_PT, Number(borderPt.toFixed(2))))
}

function parseSvgDimension(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined
  const match = raw.match(/^\s*([0-9]+(?:\.[0-9]+)?)/)
  const digits = match?.[1]
  if (digits === undefined) return undefined
  const value = Number.parseFloat(digits)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function isSignalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

function isAbortLikeError(error: unknown, signal: AbortSignal | undefined): boolean {
  if (isSignalAborted(signal)) return true
  if (error === null || typeof error !== 'object') return false
  const candidate = error as { readonly code?: unknown; readonly name?: unknown }
  return candidate.code === 'ABORT_ERR' || candidate.name === 'AbortError'
}

/**
 * Default non-shell subprocess runner backed by `node:child_process.execFile`.
 * @param command - executable name or path.
 * @param args - argv array passed directly without shell interpolation.
 * @param options - working directory, environment, timeout, buffer cap, and abort signal.
 * @returns captured exit status, stdout, stderr, and timeout/abort flags.
 */
function defaultCommandRunner(
  command: string,
  args: readonly string[],
  options: LatexCommandRunnerOptions,
): Promise<LatexCommandExecutionResult> {
  return new Promise((resolve) => {
    execFile(
      command,
      [...args],
      {
        shell: false,
        windowsHide: true,
        encoding: 'utf8',
        timeout: options.timeoutMs,
        maxBuffer: options.maxBufferBytes,
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        ...(options.env === undefined ? {} : { env: options.env }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({
            exitCode: 0,
            stdout,
            stderr,
            timedOut: false,
            aborted: false,
          })
          return
        }
        const err = error as NodeJS.ErrnoException & { readonly killed?: boolean }
        const aborted = isAbortLikeError(error, options.signal)
        const timedOut = !aborted && err.killed === true
        const numericExit = typeof err.code === 'number' ? err.code : null
        const stringCode = typeof err.code === 'string' ? err.code : undefined
        resolve({
          exitCode: numericExit,
          stdout,
          stderr,
          timedOut,
          aborted,
          ...(stringCode === undefined ? {} : { errorCode: stringCode }),
          errorMessage: error.message,
        })
      },
    )
  })
}

async function readOptionalUtf8(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8')
  } catch (err) {
    // Log file may not be created when lualatex fails before opening it.
    void err
    return ''
  }
}

function formatRunFailure(label: string, result: LatexCommandExecutionResult, timeoutMs: number): string {
  if (result.aborted) return `${label} was aborted.`
  if (result.timedOut) return `${label} timed out after ${timeoutMs} ms.`
  if (result.errorCode === 'ENOENT') return `${label} executable was not found.`
  const combined = `${result.stdout}\n${result.stderr}`.trim()
  if (combined.length > 0) return extractLatexErrorSummary(combined)
  return result.errorMessage ?? `${label} failed with exit code ${result.exitCode ?? 'unknown'}.`
}

function extractWarnings(logOutput: string): readonly string[] {
  const seen = new Set<string>()
  const warnings: string[] = []
  for (const match of logOutput.matchAll(LATEX_WARNING_RE)) {
    const line = match[0].trim()
    if (line.length === 0 || seen.has(line)) continue
    seen.add(line)
    warnings.push(line)
    if (warnings.length >= MAX_WARNINGS) break
  }
  return warnings
}

/**
 * Detect whether text contains CJK ideographs, kana, Hangul, or CJK punctuation.
 * @param text - input string to inspect.
 * @returns `true` when CJK typesetting support (such as `ctex`) is needed.
 */
export function containsCjkText(text: string): boolean {
  return CJK_TEXT_RE.test(text)
}

/**
 * Validate a TikZ/PGFPlots snippet for size limits and disallowed TeX/LuaTeX escape primitives.
 * Comments starting with unescaped `%` are ignored during primitive scanning.
 * @param source - raw TikZ body or `tikzpicture` environment.
 * @param maxBytes - maximum allowed UTF-8 byte length.
 * @returns trimmed TikZ source when valid.
 * @throws {CourseError} with `COURSE_INVALID_INPUT` for empty/oversized input or `COURSE_LATEX_COMPILE_ERROR` for forbidden primitives.
 */
export function validateTikzSource(source: string, maxBytes: number): string {
  if (source.includes('\u0000')) {
    throw new CourseError('TikZ source must not contain null bytes.', 'COURSE_INVALID_INPUT')
  }
  const trimmed = source.trim()
  if (trimmed.length === 0) {
    throw new CourseError('TikZ source must not be empty.', 'COURSE_INVALID_INPUT')
  }
  const bytes = utf8ByteLength(trimmed)
  if (bytes > maxBytes) {
    throw new CourseError(
      `TikZ source (${bytes} bytes) exceeds maximum allowed size (${maxBytes} bytes).`,
      'COURSE_INVALID_INPUT',
    )
  }
  const uncommented = stripTexLineComments(trimmed)
  const forbidden = findForbiddenTexToken(
    uncommented,
    FORBIDDEN_TIKZ_COMMANDS,
    FORBIDDEN_TIKZ_ENVS,
    true,
  )
  if (forbidden !== null) {
    throw new CourseError(
      `TikZ source contains forbidden TeX/LuaTeX primitive "${forbidden}".`,
      'COURSE_LATEX_COMPILE_ERROR',
    )
  }
  return trimmed
}

function validateLatexDocumentSource(texSource: string, maxBytes: number): string {
  if (texSource.includes('\u0000')) {
    throw new CourseError('LaTeX source must not contain null bytes.', 'COURSE_INVALID_INPUT')
  }
  const trimmed = texSource.trim()
  if (trimmed.length === 0) {
    throw new CourseError('LaTeX document source must not be empty.', 'COURSE_INVALID_INPUT')
  }
  const bytes = utf8ByteLength(trimmed)
  if (bytes > maxBytes) {
    throw new CourseError(
      `LaTeX document source (${bytes} bytes) exceeds maximum allowed size (${maxBytes} bytes).`,
      'COURSE_INVALID_INPUT',
    )
  }
  const uncommented = stripTexLineComments(trimmed)
  const forbidden = findForbiddenTexToken(
    uncommented,
    FORBIDDEN_DOC_COMMANDS,
    FORBIDDEN_DOC_ENVS,
    false,
  )
  if (forbidden !== null) {
    throw new CourseError(
      `LaTeX document contains forbidden TeX/LuaTeX primitive "${forbidden}".`,
      'COURSE_LATEX_COMPILE_ERROR',
    )
  }
  return trimmed
}

/**
 * Validate and deduplicate requested TikZ libraries against {@link TIKZ_ALLOWED_LIBRARIES}.
 * @param libraries - optional list of requested TikZ library names.
 * @returns deduplicated allowlisted libraries preserving caller order.
 * @throws {CourseError} with `COURSE_INVALID_INPUT` when any library is empty or unsupported.
 */
export function normalizeTikzLibraries(
  libraries: readonly string[] | undefined,
): readonly TikzAllowedLibrary[] {
  if (libraries === undefined || libraries.length === 0) {
    return []
  }
  const seen = new Set<TikzAllowedLibrary>()
  const result: TikzAllowedLibrary[] = []
  for (const raw of libraries) {
    const trimmed = raw.trim()
    if (!ALLOWED_LIBRARY_SET.has(trimmed)) {
      throw new CourseError(
        `Unsupported TikZ library "${raw}". Only allowlisted libraries may be loaded.`,
        'COURSE_INVALID_INPUT',
      )
    }
    const lib = trimmed as TikzAllowedLibrary
    if (!seen.has(lib)) {
      seen.add(lib)
      result.push(lib)
    }
  }
  return result
}

/**
 * Wrap a TikZ/PGFPlots body inside a tight-cropped LuaLaTeX `article` document.
 * Uses `amsmath` before `txfonts` (without `amssymb`) and avoids `standalone.cls`
 * so compilation succeeds under LuaHBTeX without `luatex85.sty`.
 * @param options - TikZ body, libraries, PGFPlots toggle, border width, and `ctex` toggle.
 * @returns complete standalone `.tex` source targeting LuaLaTeX.
 */
export function buildStandaloneTikzTex(options: BuildStandaloneTikzTexOptions): string {
  const libraries = normalizeTikzLibraries(options.libraries)
  const borderPt = clampBorderPt(options.borderPt)
  const body = options.tikzCode.trim()
  const uncommented = stripTexLineComments(body)
  const hasWrapper = TIKZ_ENV_RE.test(uncommented)
  const usedPgfplots = options.usePgfplots === true || PGFPLOTS_USAGE_RE.test(uncommented)
  const includeCtex = options.includeCtex === true

  const preamble: string[] = ['% !TEX program = lualatex']
  if (includeCtex) {
    preamble.push('\\PassOptionsToPackage{no-math}{fontspec}')
  }
  preamble.push('\\documentclass{article}')
  if (includeCtex) {
    preamble.push('\\usepackage[UTF8,scheme=plain]{ctex}')
  }
  preamble.push('\\usepackage{amsmath}')
  if (includeCtex) {
    // Preserve ctex/fontspec TU text families while letting txfonts supply Times math fonts.
    preamble.push(
      '\\let\\dshSavedRmDefault\\rmdefault',
      '\\let\\dshSavedSfDefault\\sfdefault',
      '\\let\\dshSavedTtDefault\\ttdefault',
      '\\usepackage{txfonts}',
      '\\let\\rmdefault\\dshSavedRmDefault',
      '\\let\\sfdefault\\dshSavedSfDefault',
      '\\let\\ttdefault\\dshSavedTtDefault',
      '\\IfFontExistsTF{Times New Roman}{%',
      '  \\setmainfont{Times New Roman}%',
      '}{%',
      '  \\IfFontExistsTF{TeX Gyre Termes}{%',
      '    \\setmainfont{TeX Gyre Termes}%',
      '  }{%',
      '    \\IfFontExistsTF{Nimbus Roman}{%',
      '      \\setmainfont{Nimbus Roman}%',
      '    }{}%',
      '  }%',
      '}',
    )
  } else {
    preamble.push('\\usepackage{txfonts}')
  }
  preamble.push('\\usepackage{xcolor}')
  preamble.push('\\usepackage{tikz}')
  if (usedPgfplots) {
    preamble.push('\\usepackage{pgfplots}')
    preamble.push('\\pgfplotsset{compat=1.18}')
  }
  if (libraries.length > 0) {
    preamble.push(`\\usetikzlibrary{${libraries.join(',')}}`)
  }
  preamble.push(
    '\\pagestyle{empty}',
    '\\newsavebox{\\dshfigbox}',
    '\\begin{document}',
    '\\begin{lrbox}{\\dshfigbox}%',
  )
  const wrappedBody = hasWrapper
    ? body
    : `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`
  preamble.push(
    `${wrappedBody}%`,
    '\\end{lrbox}%',
    `\\edef\\dshborder{${borderPt}pt}`,
    '\\pagewidth=\\dimexpr\\wd\\dshfigbox+2\\dimexpr\\dshborder\\relax\\relax',
    '\\pageheight=\\dimexpr\\ht\\dshfigbox+\\dp\\dshfigbox+2\\dimexpr\\dshborder\\relax\\relax',
    '\\pdfvariable horigin=0pt',
    '\\pdfvariable vorigin=0pt',
    '\\shipout\\vbox{\\kern\\dimexpr\\dshborder\\relax\\hbox{\\kern\\dimexpr\\dshborder\\relax\\box\\dshfigbox\\kern\\dimexpr\\dshborder\\relax}\\kern\\dimexpr\\dshborder\\relax}',
    '\\end{document}',
  )
  return `${preamble.join('\n')}\n`
}

function unwrapSvgPageSet(svg: string): string {
  if (!/<(?:pageSet|page)\b/i.test(svg)) {
    return svg
  }
  const pickFirstNonEmptyPage = (fragment: string): string => {
    const pageRe = /<page\b(?![^>]*\/>)[^>]*>([\s\S]*?)<\/page\s*>/gi
    for (const match of fragment.matchAll(pageRe)) {
      const inner = match[1] ?? ''
      if (inner.trim().length > 0) {
        return inner
      }
    }
    return ''
  }

  let unwrapped = svg.replace(
    /<pageSet\b(?![^>]*\/>)[^>]*>([\s\S]*?)<\/pageSet\s*>/gi,
    (_match, inner: string) => pickFirstNonEmptyPage(inner),
  )

  if (/<page\b/i.test(unwrapped)) {
    let keptFirst = false
    unwrapped = unwrapped.replace(
      /<page\b(?![^>]*\/>)[^>]*>([\s\S]*?)<\/page\s*>/gi,
      (_match, inner: string) => {
        if (!keptFirst && inner.trim().length > 0) {
          keptFirst = true
          return inner
        }
        return ''
      },
    )
  }

  return unwrapped
    .replace(/<\/?pageSet\b[^>]*\/?>/gi, '')
    .replace(/<\/?page\b[^>]*\/?>/gi, '')
}

/**
 * Sanitize compiled SVG output by stripping comments, active elements, event handlers,
 * `javascript:` URLs, external `href`/`xlink:href` references, and SVG 1.2
 * `<pageSet>`/`<page>` wrappers (keeping the first non-empty page) while preserving
 * internal fragment refs (`#glyph-...`, `#clip-...`).
 * @param rawSvg - raw SVG string emitted by `pdftocairo` or `dvisvgm`.
 * @param maxBytes - maximum allowed UTF-8 byte length.
 * @returns sanitized SVG markup, parsed dimensions when present, and base64 data URL.
 * @throws {CourseError} with `COURSE_LATEX_COMPILE_ERROR` when oversized or missing `<svg>...</svg>`.
 */
export function sanitizeCompiledSvg(rawSvg: string, maxBytes: number): SanitizedSvgResult {
  if (utf8ByteLength(rawSvg) > maxBytes) {
    throw new CourseError(
      `Compiled SVG exceeds maximum allowed size (${maxBytes} bytes).`,
      'COURSE_LATEX_COMPILE_ERROR',
    )
  }
  const withoutComments = rawSvg.replace(/<!--[\s\S]*?-->/g, '')
  const startMatch = withoutComments.match(/<svg\b/i)
  const endIndex = withoutComments.toLowerCase().lastIndexOf('</svg>')
  if (startMatch?.index === undefined || endIndex === -1 || endIndex < startMatch.index) {
    throw new CourseError(
      'Compiled SVG output does not contain a valid <svg> root element.',
      'COURSE_LATEX_COMPILE_ERROR',
    )
  }
  let svg = withoutComments.slice(startMatch.index, endIndex + '</svg>'.length)
  svg = svg
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/<foreignObject\b[^>]*\/>/gi, '')
  svg = unwrapSvgPageSet(svg)
  svg = svg
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, (match, dq?: string, sq?: string, bare?: string) => {
      const value = (dq ?? sq ?? bare ?? '').trim()
      if (value.startsWith('#')) return match
      return ''
    })
    .replace(/javascript\s*:/gi, '')
    .replace(/url\s*\(\s*(?:"\s*(?:https?:|\/\/|data:)[^"]*"|'\s*(?:https?:|\/\/|data:)[^']*'|(?:https?:|\/\/|data:)[^)]*)\s*\)/gi, 'none')

  const sanitizedBytes = utf8ByteLength(svg)
  if (sanitizedBytes > maxBytes) {
    throw new CourseError(
      `Sanitized SVG (${sanitizedBytes} bytes) exceeds maximum allowed size (${maxBytes} bytes).`,
      'COURSE_LATEX_COMPILE_ERROR',
    )
  }

  const openTagMatch = svg.match(/^<svg\b[^>]*>/i)
  const openTag = openTagMatch?.[0] ?? ''
  let width: number | undefined
  let height: number | undefined
  const viewBoxMatch = openTag.match(/\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
  const viewBoxRaw = viewBoxMatch?.[1] ?? viewBoxMatch?.[2]
  if (viewBoxRaw !== undefined) {
    const parts = viewBoxRaw.trim().split(/[\s,]+/).map(Number)
    const vbWidth = parts[2]
    const vbHeight = parts[3]
    if (
      parts.length === 4
      && parts.every(n => Number.isFinite(n))
      && vbWidth !== undefined
      && vbHeight !== undefined
      && vbWidth > 0
      && vbHeight > 0
    ) {
      width = vbWidth
      height = vbHeight
    }
  }
  if (width === undefined) {
    const widthAttr = openTag.match(/\bwidth\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
    width = parseSvgDimension(widthAttr?.[1] ?? widthAttr?.[2])
  }
  if (height === undefined) {
    const heightAttr = openTag.match(/\bheight\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
    height = parseSvgDimension(heightAttr?.[1] ?? heightAttr?.[2])
  }

  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`
  return {
    svg,
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    dataUrl,
  }
}

/**
 * Extract a concise, actionable LaTeX error summary with nearby source line context.
 * @param logOutput - stdout, stderr, or `.log` contents produced by `lualatex`.
 * @returns compact single-paragraph diagnostic truncated to a safe prompt budget.
 */
export function extractLatexErrorSummary(logOutput: string): string {
  const lines = logOutput.replace(/\r\n?/g, '\n').split('\n')
  const bangIndex = lines.findIndex(line => line.startsWith('! '))
  if (bangIndex !== -1) {
    const bangLine = lines[bangIndex]
    const snippet: string[] = bangLine === undefined ? [] : [bangLine.trim()]
    for (let i = bangIndex + 1; i < Math.min(lines.length, bangIndex + 5); i += 1) {
      const candidate = (lines[i] ?? '').trim()
      if (candidate.length === 0) continue
      if (candidate.startsWith('Type  H <return>') || candidate.startsWith('See the ')) break
      snippet.push(candidate)
      if (/^l\.\d+/.test(candidate)) break
    }
    return snippet.join(' | ').slice(0, MAX_ERROR_SUMMARY_CHARS)
  }
  const fallback = lines.find(line => /(?:Fatal error|Emergency stop|LaTeX Error:|Error:)/i.test(line))
  if (fallback !== undefined) {
    return fallback.trim().slice(0, MAX_ERROR_SUMMARY_CHARS)
  }
  const tail = lines.map(line => line.trim()).filter(line => line.length > 0).slice(-3)
  if (tail.length > 0) {
    return tail.join(' | ').slice(0, MAX_ERROR_SUMMARY_CHARS)
  }
  return 'Unknown LaTeX compilation failure.'
}

/**
 * Instance-scoped LuaLaTeX + TikZ/PGFPlots compiler with coalesced toolchain probing
 * and isolated temporary directory cleanup.
 */
export class CourseLatexCompiler {
  private readonly enabled: boolean
  private readonly timeoutMs: number
  private readonly maxTikzBytes: number
  private readonly maxLatexOutputBytes: number
  private readonly runner: LatexCommandRunner
  private readonly tempDirBase: string | undefined
  private cachedStatus: CourseLatexStatus | null = null
  private inFlightProbe: Promise<CourseLatexStatus> | null = null

  /**
   * @param options - compiler enablement, timeout, size limits, and optional test runner.
   */
  constructor(options: CourseLatexCompilerOptions) {
    this.enabled = options.enabled
    this.timeoutMs = options.timeoutMs
    this.maxTikzBytes = options.maxTikzBytes
    this.maxLatexOutputBytes = options.maxLatexOutputBytes
    this.runner = options.runner ?? defaultCommandRunner
    this.tempDirBase = options.tempDirBase
  }

  /**
   * Probe local `lualatex`, TeX packages, and SVG converters, caching the result per instance.
   * @param signal - optional cancellation signal checked before starting or awaiting the probe.
   * @returns detected toolchain availability and missing components.
   */
  async probe(signal?: AbortSignal): Promise<CourseLatexStatus> {
    if (!this.enabled) {
      return {
        enabled: false,
        available: false,
        lualatex: false,
        ctex: false,
        txfonts: false,
        tikz: false,
        pgfplots: false,
        svgConverter: null,
        missingComponents: [],
      }
    }
    if (isSignalAborted(signal)) {
      throw new CourseError('LaTeX toolchain probe aborted.', 'COURSE_LATEX_UNAVAILABLE')
    }
    if (this.cachedStatus !== null) {
      return this.cachedStatus
    }
    if (this.inFlightProbe === null) {
      // Do not bind a single caller's AbortSignal to the shared probe promise.
      const pending = this.runProbe().then((status) => {
        this.cachedStatus = status
        return status
      }).finally(() => {
        this.inFlightProbe = null
      })
      this.inFlightProbe = pending
    }
    const status = await this.inFlightProbe
    if (isSignalAborted(signal)) {
      throw new CourseError('LaTeX toolchain probe aborted.', 'COURSE_LATEX_UNAVAILABLE')
    }
    return status
  }

  private async runProbe(): Promise<CourseLatexStatus> {
    const probeTimeoutMs = Math.min(this.timeoutMs, 10_000)
    const runCheck = async (command: string, args: readonly string[]): Promise<LatexCommandExecutionResult> =>
      this.runner(command, args, {
        timeoutMs: probeTimeoutMs,
        maxBufferBytes: 256 * 1024,
      })

    const hasPackage = async (fileName: string): Promise<boolean> => {
      const res = await runCheck('kpsewhich', [fileName])
      return res.exitCode === 0 && res.stdout.trim().length > 0
    }

    const [
      lualatexRes,
      ctexSty,
      ctexArtCls,
      txfonts,
      tikz,
      pgfplots,
      pdftocairoRes,
      dvisvgmRes,
    ] = await Promise.all([
      runCheck('lualatex', ['--version']),
      hasPackage('ctex.sty'),
      hasPackage('ctexart.cls'),
      hasPackage('txfonts.sty'),
      hasPackage('tikz.sty'),
      hasPackage('pgfplots.sty'),
      runCheck('pdftocairo', ['-v']),
      runCheck('dvisvgm', ['--version']),
    ])

    const lualatex = lualatexRes.exitCode === 0
    const ctex = ctexSty && ctexArtCls
    const svgConverter: 'pdftocairo' | 'dvisvgm' | null =
      pdftocairoRes.exitCode === 0
        ? 'pdftocairo'
        : dvisvgmRes.exitCode === 0
          ? 'dvisvgm'
          : null

    const missingComponents: string[] = []
    if (!lualatex) missingComponents.push('lualatex')
    if (!txfonts) missingComponents.push('txfonts')
    if (!tikz) missingComponents.push('tikz')
    if (svgConverter === null) missingComponents.push('pdftocairo/dvisvgm')
    if (!pgfplots) missingComponents.push('pgfplots')
    if (!ctex) missingComponents.push('ctex')

    const available = lualatex && txfonts && tikz && svgConverter !== null
    return {
      enabled: true,
      available,
      lualatex,
      ctex,
      txfonts,
      tikz,
      pgfplots,
      svgConverter,
      missingComponents,
    }
  }

  private async runLualatex(
    tempDir: string,
    texFileName: string,
    needsLuaOtfLoad: boolean,
    signal?: AbortSignal,
  ): Promise<{ readonly result: LatexCommandExecutionResult; readonly combinedLog: string }> {
    const args = [
      // `--safer` disables Lua `lfs`/`io` required by `luaotfload`/`luatexja`/`ctex`;
      // `--no-shell-escape`, `SAFE_LUALATEX_ENV`, temp-dir isolation, and static validation remain active.
      ...(needsLuaOtfLoad ? [] : ['--safer']),
      '--no-shell-escape',
      '--interaction=nonstopmode',
      '--halt-on-error',
      texFileName,
    ]
    const result = await this.runner(
      'lualatex',
      args,
      {
        cwd: tempDir,
        env: { ...process.env, ...SAFE_LUALATEX_ENV },
        timeoutMs: this.timeoutMs,
        maxBufferBytes: Math.max(MIN_LOG_BUFFER_BYTES, this.maxLatexOutputBytes),
        ...(signal === undefined ? {} : { signal }),
      },
    )
    const logPath = join(tempDir, texFileName.replace(/\.tex$/i, '.log'))
    const logFile = await readOptionalUtf8(logPath)
    const combinedLog = `${result.stdout}\n${result.stderr}\n${logFile}`
    return { result, combinedLog }
  }

  /**
   * Validate and compile a TikZ/PGFPlots diagram to a sanitized, tight-cropped vector SVG.
   * @param input - TikZ body, optional allowlisted libraries, PGFPlots flag, border width, and `ctex` option.
   * @param signal - optional abort signal forwarded to subprocess execution.
   * @returns sanitized SVG, data URL, dimensions, generated `.tex` source, and compilation metadata.
   */
  async compileTikzToSvg(input: CompileTikzInput, signal?: AbortSignal): Promise<CompileTikzResult> {
    if (!this.enabled) {
      throw new CourseError('LaTeX compiler is disabled by configuration.', 'COURSE_LATEX_UNAVAILABLE')
    }
    const status = await this.probe(signal)
    if (!status.available || status.svgConverter === null) {
      const missing = status.missingComponents.length > 0
        ? ` (missing: ${status.missingComponents.join(', ')})`
        : ''
      throw new CourseError(
        `LuaLaTeX / TikZ toolchain is unavailable on this host${missing}.`,
        'COURSE_LATEX_UNAVAILABLE',
      )
    }

    const validatedSource = validateTikzSource(input.tikzCode, this.maxTikzBytes)
    const libraries = normalizeTikzLibraries(input.libraries)
    const uncommented = stripTexLineComments(validatedSource)
    const usedPgfplots = input.usePgfplots === true || PGFPLOTS_USAGE_RE.test(uncommented)
    if (usedPgfplots && !status.pgfplots) {
      throw new CourseError(
        'TikZ diagram requires the LaTeX pgfplots package, which is not installed on this host.',
        'COURSE_LATEX_UNAVAILABLE',
      )
    }

    if (containsCjkText(validatedSource) && !status.ctex) {
      throw new CourseError(
        'TikZ diagram contains Chinese/CJK characters, which requires the LaTeX ctex package (texlive-lang-chinese) on this host.',
        'COURSE_LATEX_UNAVAILABLE',
      )
    }
    if (input.includeCtex === true && !status.ctex) {
      throw new CourseError(
        'TikZ compilation requested ctex, which requires the LaTeX ctex package (texlive-lang-chinese) on this host.',
        'COURSE_LATEX_UNAVAILABLE',
      )
    }
    const usedCtex = input.includeCtex ?? status.ctex
    const texSource = buildStandaloneTikzTex({
      tikzCode: validatedSource,
      libraries,
      usePgfplots: usedPgfplots,
      borderPt: input.borderPt,
      includeCtex: usedCtex,
    })

    if (signal?.aborted === true) {
      throw new CourseError('TikZ compilation was aborted.', 'COURSE_LATEX_COMPILE_ERROR')
    }

    const tempDir = await mkdtemp(join(this.tempDirBase ?? tmpdir(), 'dsh-course-tikz-'))
    try {
      const texPath = join(tempDir, 'figure.tex')
      const pdfPath = join(tempDir, 'figure.pdf')
      const svgPath = join(tempDir, 'figure.svg')
      await writeFile(texPath, texSource, 'utf8')

      const latexRun = await this.runLualatex(
        tempDir,
        'figure.tex',
        requiresLuaOtfLoad(uncommented, usedCtex),
        signal,
      )
      if (latexRun.result.exitCode !== 0 || latexRun.result.timedOut || latexRun.result.aborted) {
        const message = latexRun.result.timedOut || latexRun.result.aborted
          ? formatRunFailure('LuaLaTeX', latexRun.result, this.timeoutMs)
          : extractLatexErrorSummary(latexRun.combinedLog)
        throw new CourseError(`TikZ compilation failed: ${message}`, 'COURSE_LATEX_COMPILE_ERROR')
      }

      const converterArgs = status.svgConverter === 'pdftocairo'
        ? ['-svg', '-f', '1', '-l', '1', 'figure.pdf', 'figure.svg']
        : ['--pdf', '--no-fonts', '-o', 'figure.svg', 'figure.pdf']
      const convertRun = await this.runner(status.svgConverter, converterArgs, {
        cwd: tempDir,
        timeoutMs: this.timeoutMs,
        maxBufferBytes: MIN_LOG_BUFFER_BYTES,
        ...(signal === undefined ? {} : { signal }),
      })
      if (convertRun.exitCode !== 0 || convertRun.timedOut || convertRun.aborted) {
        const detail = formatRunFailure(status.svgConverter, convertRun, this.timeoutMs)
        throw new CourseError(`SVG conversion failed: ${detail}`, 'COURSE_LATEX_COMPILE_ERROR')
      }

      let rawSvg: string
      try {
        await readFile(pdfPath)
        rawSvg = await readFile(svgPath, 'utf8')
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        throw new CourseError(`Compiled SVG artifact could not be read: ${detail}`, 'COURSE_LATEX_COMPILE_ERROR', { cause: err })
      }

      const sanitized = sanitizeCompiledSvg(rawSvg, this.maxLatexOutputBytes)
      return {
        svg: sanitized.svg,
        dataUrl: sanitized.dataUrl,
        ...(sanitized.width === undefined ? {} : { width: sanitized.width }),
        ...(sanitized.height === undefined ? {} : { height: sanitized.height }),
        texSource,
        usedCtex,
        usedPgfplots,
        byteLength: utf8ByteLength(sanitized.svg),
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  }

  /**
   * Validate and compile a self-contained LaTeX document to a base64-encoded PDF handout.
   * Runs a second pass automatically when cross-references or tables of contents require it.
   * @param texSource - complete LaTeX document source.
   * @param options - optional abort signal and `ctex` requirement flag.
   * @returns base64 PDF payload, byte count, `ctex` usage flag, and extracted warnings.
   */
  async compileLatexDocumentToPdf(
    texSource: string,
    options?: CompileLatexPdfOptions,
  ): Promise<CompileLatexPdfResult> {
    if (!this.enabled) {
      throw new CourseError('LaTeX compiler is disabled by configuration.', 'COURSE_LATEX_UNAVAILABLE')
    }
    const signal = options?.signal
    const status = await this.probe(signal)
    const missingPdfDeps: string[] = []
    if (!status.lualatex) missingPdfDeps.push('lualatex')
    if (!status.txfonts) missingPdfDeps.push('txfonts')
    if (!status.tikz) missingPdfDeps.push('tikz')
    if (missingPdfDeps.length > 0) {
      throw new CourseError(
        `LuaLaTeX PDF toolchain is unavailable on this host (missing: ${missingPdfDeps.join(', ')}).`,
        'COURSE_LATEX_UNAVAILABLE',
      )
    }

    const maxDocInputBytes = Math.max(this.maxTikzBytes * 16, MIN_DOC_INPUT_BYTES)
    const validatedSource = validateLatexDocumentSource(texSource, maxDocInputBytes)
    const uncommented = stripTexLineComments(validatedSource)
    const sourceUsesCtex = DOC_CTEX_USAGE_RE.test(uncommented)
    const needsLuaOtfLoad = requiresLuaOtfLoad(uncommented, sourceUsesCtex)
    if ((options?.requireCtex === true || sourceUsesCtex) && !status.ctex) {
      throw new CourseError(
        'This LaTeX document requires the ctex package (texlive-lang-chinese), which is not installed on this host.',
        'COURSE_LATEX_UNAVAILABLE',
      )
    }
    if (DOC_PGFPLOTS_USAGE_RE.test(uncommented) && !status.pgfplots) {
      throw new CourseError(
        'This LaTeX document requires the pgfplots package, which is not installed on this host.',
        'COURSE_LATEX_UNAVAILABLE',
      )
    }
    if (signal?.aborted === true) {
      throw new CourseError('LaTeX PDF compilation was aborted.', 'COURSE_LATEX_COMPILE_ERROR')
    }

    const tempDir = await mkdtemp(join(this.tempDirBase ?? tmpdir(), 'dsh-course-pdf-'))
    try {
      const texPath = join(tempDir, 'handout.tex')
      const pdfPath = join(tempDir, 'handout.pdf')
      await writeFile(texPath, validatedSource, 'utf8')

      let latexRun = await this.runLualatex(tempDir, 'handout.tex', needsLuaOtfLoad, signal)
      if (latexRun.result.exitCode !== 0 || latexRun.result.timedOut || latexRun.result.aborted) {
        const message = latexRun.result.timedOut || latexRun.result.aborted
          ? formatRunFailure('LuaLaTeX', latexRun.result, this.timeoutMs)
          : extractLatexErrorSummary(latexRun.combinedLog)
        throw new CourseError(`LaTeX PDF compilation failed: ${message}`, 'COURSE_LATEX_COMPILE_ERROR')
      }

      if (DOC_RERUN_SOURCE_RE.test(uncommented) || DOC_RERUN_LOG_RE.test(latexRun.combinedLog)) {
        latexRun = await this.runLualatex(tempDir, 'handout.tex', needsLuaOtfLoad, signal)
        if (latexRun.result.exitCode !== 0 || latexRun.result.timedOut || latexRun.result.aborted) {
          const message = latexRun.result.timedOut || latexRun.result.aborted
            ? formatRunFailure('LuaLaTeX (second pass)', latexRun.result, this.timeoutMs)
            : extractLatexErrorSummary(latexRun.combinedLog)
          throw new CourseError(`LaTeX PDF compilation failed: ${message}`, 'COURSE_LATEX_COMPILE_ERROR')
        }
      }

      let pdfBuffer: Buffer
      try {
        pdfBuffer = await readFile(pdfPath)
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        throw new CourseError(`Compiled PDF artifact could not be read: ${detail}`, 'COURSE_LATEX_COMPILE_ERROR', { cause: err })
      }

      if (pdfBuffer.byteLength === 0 || !pdfBuffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
        throw new CourseError('Compiled output is not a valid PDF file.', 'COURSE_LATEX_COMPILE_ERROR')
      }
      if (pdfBuffer.byteLength > this.maxLatexOutputBytes) {
        throw new CourseError(
          `Compiled PDF (${pdfBuffer.byteLength} bytes) exceeds maximum allowed size (${this.maxLatexOutputBytes} bytes).`,
          'COURSE_LATEX_COMPILE_ERROR',
        )
      }

      return {
        pdfBase64: pdfBuffer.toString('base64'),
        byteLength: pdfBuffer.byteLength,
        usedCtex: sourceUsesCtex,
        warnings: extractWarnings(latexRun.combinedLog),
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  }
}
