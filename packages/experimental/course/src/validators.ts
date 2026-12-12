/**
 * Pure runtime validators for spoken scripts, code patches, and simulation controls.
 * @module @deepseek-ai/dsh-course/validators
 */

import { assertNever } from './assert-never.ts'
import { CourseError } from './errors.ts'
import type { CodeHunk, SimControl, SimParamValue } from './types.ts'

/** Patterns forbidden in pure spoken audio tracks (LaTeX commands, Markdown code, HTML tags). */
const FORBIDDEN_SPOKEN_PATTERNS: readonly { readonly pattern: RegExp; readonly label: string }[] = [
  { pattern: /\$/, label: 'LaTeX "$" delimiter' },
  { pattern: /\\[a-zA-Z]+/, label: 'LaTeX backslash command' },
  { pattern: /```/, label: 'Markdown fenced code block' },
  { pattern: /`[^`]*`/, label: 'Markdown inline code' },
  { pattern: /\*\*|__/, label: 'Markdown emphasis markers' },
  { pattern: /<\/?[a-zA-Z][^>]*>/, label: 'HTML/XML tag' },
]

const UTF8_ENCODER = new TextEncoder()

/**
 * Compute exact UTF-8 byte length of a string.
 * @param value - text to measure.
 * @returns UTF-8 byte count.
 */
export function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).byteLength
}

/**
 * Validate a non-empty trimmed string within an optional UTF-8 byte ceiling.
 * @param value - candidate string.
 * @param field - field name for diagnostics.
 * @param maxBytes - optional UTF-8 byte ceiling.
 * @param overflowCode - optional error code when `maxBytes` is exceeded.
 * @returns trimmed string when valid.
 */
export function requireNonEmptyString(
  value: string,
  field: string,
  maxBytes?: number,
  overflowCode: 'COURSE_INVALID_INPUT' | 'COURSE_SIM_LIMIT_EXCEEDED' = 'COURSE_INVALID_INPUT',
): string {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new CourseError(`${field} must be a non-empty string`, 'COURSE_INVALID_INPUT')
  }
  if (maxBytes !== undefined && utf8ByteLength(value) > maxBytes) {
    throw new CourseError(`${field} exceeds maximum size of ${maxBytes} bytes`, overflowCode)
  }
  return trimmed
}

/**
 * Enforce strict separation between visual LaTeX/code and pure spoken Chinese narration.
 * @param script - candidate spoken script.
 * @param maxChars - configured character ceiling.
 * @param field - field name for diagnostics.
 * @returns trimmed spoken script.
 */
export function validateSpokenScript(script: string, maxChars: number, field = 'spoken_script'): string {
  const trimmed = script.trim()
  if (trimmed.length === 0) {
    throw new CourseError(`${field} must be a non-empty spoken narration`, 'COURSE_INVALID_SPOKEN_SCRIPT')
  }
  if (trimmed.length > maxChars) {
    throw new CourseError(
      `${field} length ${trimmed.length} exceeds limit of ${maxChars} characters`,
      'COURSE_INVALID_SPOKEN_SCRIPT',
    )
  }
  for (const { pattern, label } of FORBIDDEN_SPOKEN_PATTERNS) {
    if (pattern.test(trimmed)) {
      throw new CourseError(
        `${field} must contain pure spoken narration without ${label}`,
        'COURSE_INVALID_SPOKEN_SCRIPT',
      )
    }
  }
  return trimmed
}

/** Soft advisory ceiling (chars) for a single `speak_beat.spoken_script`. */
export const SPOKEN_SCRIPT_ADVISORY_MAX_CHARS = 250

/** Soft advisory ceiling (bytes) for `stage_mount_sim.html_bundle`. */
export const SIM_BUNDLE_ADVISORY_MAX_BYTES = 4096

/** Consecutive visual stage mutations without `speak_beat` before emitting a pacing reminder. */
export const CONSECUTIVE_VISUAL_ADVISORY_THRESHOLD = 2

const CJK_CHARACTER_PATTERN = /[\u4e00-\u9fff]/
const BARE_VARIABLE_OR_GREEK_PATTERN =
  /(?<!\w)([a-z]|omega|alpha|beta|gamma|delta|theta|lambda|sigma|phi|psi|pi|tau|rho|mu|nu|epsilon|eta|zeta)(?!\w)/gi
const CJK_LABEL_PREFIX_PATTERN = /(?:选项|选择|方案|条件|问题|模型|工具|阶段|步骤|部分|版本|类型|模式|级别|编号|第|图|表|类)\s*$/
const CJK_NOUN_SUFFIX_PATTERN = /^\s*(?:语言|站|端|盘|区|项|类|级|型|组|版|段|套|卷|题)/

/**
 * Collect non-blocking quality advisories for an already-valid `speak_beat.spoken_script`.
 * Flags overly long beats (> {@link SPOKEN_SCRIPT_ADVISORY_MAX_CHARS} chars) and bare ASCII
 * variable/Greek tokens embedded inside CJK narration (while ignoring ordinary CJK+letter
 * phrases such as "选项 A", "C 语言", "B 站", or "第 N 项") so the model self-corrects on later beats.
 * @param spokenScript - trimmed, hard-validated spoken script.
 * @returns zero or more actionable advisory strings (never throws).
 */
export function collectSpokenScriptAdvisories(spokenScript: string): readonly string[] {
  const advisories: string[] = []
  if (spokenScript.length > SPOKEN_SCRIPT_ADVISORY_MAX_CHARS) {
    advisories.push(
      `spoken_script is ${spokenScript.length} chars (> ${SPOKEN_SCRIPT_ADVISORY_MAX_CHARS}); aim for 60-150 chars per beat for crisp audio pacing.`,
    )
  }
  if (CJK_CHARACTER_PATTERN.test(spokenScript)) {
    const seen = new Set<string>()
    for (const match of spokenScript.matchAll(BARE_VARIABLE_OR_GREEK_PATTERN)) {
      const token = match[1]
      if (token === undefined) continue
      if (token.length === 1 && token >= 'A' && token <= 'Z') {
        const idx = match.index
        const before = spokenScript.slice(Math.max(0, idx - 4), idx)
        const after = spokenScript.slice(idx + 1, idx + 4)
        if (CJK_LABEL_PREFIX_PATTERN.test(before) || CJK_NOUN_SUFFIX_PATTERN.test(after)) {
          continue
        }
      }
      seen.add(token)
    }
    if (seen.size > 0) {
      const samples = [...seen].slice(0, 6).join(', ')
      advisories.push(
        `spoken_script contains bare ASCII variable/Greek token(s) (${samples}); pronounce variables and Greek letters naturally for clear TTS.`,
      )
    }
  }
  return advisories
}

/**
 * Collect non-blocking size advisories when `stage_mount_sim.html_bundle` exceeds 4 KB.
 * @param bundleBytes - UTF-8 byte length of the mounted `html_bundle`.
 * @returns zero or one advisory string (never throws).
 */
export function collectSimBundleAdvisories(bundleBytes: number): readonly string[] {
  if (bundleBytes <= SIM_BUNDLE_ADVISORY_MAX_BYTES) return []
  return [
    `html_bundle is ${bundleBytes} bytes (> ${SIM_BUNDLE_ADVISORY_MAX_BYTES} bytes); keep interactive simulations compact (<= 4 KB) to avoid output truncation.`,
  ]
}

/**
 * Collect a non-blocking pacing reminder when consecutive visual stage actions occur without `speak_beat`.
 * @param consecutiveVisualCount - number of visual mutations since the last `speak_beat`.
 * @returns zero or one advisory string (never throws).
 */
export function collectConsecutiveVisualAdvisories(consecutiveVisualCount: number): readonly string[] {
  if (consecutiveVisualCount < CONSECUTIVE_VISUAL_ADVISORY_THRESHOLD) return []
  return [
    `${consecutiveVisualCount} consecutive visual stage actions without speak_beat; alternate 1 visual action + 1 speak_beat instead of batching silent visual updates.`,
  ]
}

/** Result of applying deterministic 1-based line hunks to a code buffer. */
export interface CodePatchApplication {
  readonly content: string
  readonly lineCount: number
  readonly changedLines: readonly number[]
  readonly annotations: readonly { readonly line: number; readonly text: string }[]
}

/**
 * Split a code buffer into lines, treating an empty string as zero lines.
 * @param content - raw code buffer.
 * @returns ordered array of lines without line terminators.
 */
export function splitCodeLines(content: string): string[] {
  if (content.length === 0) return []
  return content.split('\n')
}

/**
 * Apply ordered, non-overlapping 1-based line hunks to an existing code buffer.
 * @param currentContent - current code text before patching.
 * @param hunks - non-empty list of 1-based line-range edits.
 * @returns updated content, line count, affected 1-based lines, and anchored annotations.
 */
export function applyCodeHunks(currentContent: string, hunks: readonly CodeHunk[]): CodePatchApplication {
  if (hunks.length === 0) {
    throw new CourseError('hunks must be a non-empty array when mode is "hunks"', 'COURSE_INVALID_INPUT')
  }
  const sourceLines = splitCodeLines(currentContent)
  const sorted = [...hunks].sort((left, right) => left.start_line - right.start_line)

  let previousEndExclusive = 1
  for (let index = 0; index < sorted.length; index++) {
    const hunk = sorted[index]
    if (hunk === undefined) continue
    if (!Number.isInteger(hunk.start_line) || hunk.start_line < 1) {
      throw new CourseError(`hunks[${index}].start_line must be an integer >= 1`, 'COURSE_PATCH_CONFLICT')
    }
    if (!Number.isInteger(hunk.delete_count) || hunk.delete_count < 0) {
      throw new CourseError(`hunks[${index}].delete_count must be an integer >= 0`, 'COURSE_PATCH_CONFLICT')
    }
    if (hunk.start_line > sourceLines.length + 1) {
      throw new CourseError(
        `hunks[${index}].start_line (${hunk.start_line}) exceeds file length + 1 (${sourceLines.length + 1})`,
        'COURSE_PATCH_CONFLICT',
      )
    }
    const endExclusive = hunk.start_line + hunk.delete_count
    if (endExclusive - 1 > sourceLines.length) {
      throw new CourseError(
        `hunks[${index}] deletes past end of file (start_line=${hunk.start_line}, delete_count=${hunk.delete_count}, line_count=${sourceLines.length})`,
        'COURSE_PATCH_CONFLICT',
      )
    }
    if (index > 0 && sorted[index - 1]?.start_line === hunk.start_line) {
      throw new CourseError(
        `hunks[${index}] duplicates start_line ${hunk.start_line}`,
        'COURSE_PATCH_CONFLICT',
      )
    }
    if (hunk.start_line < previousEndExclusive) {
      throw new CourseError(
        `hunks[${index}] overlaps a previous hunk at line ${hunk.start_line}`,
        'COURSE_PATCH_CONFLICT',
      )
    }
    previousEndExclusive = endExclusive
  }

  const nextLines: string[] = []
  const changedLines: number[] = []
  const annotations: { readonly line: number; readonly text: string }[] = []
  let sourceCursor = 1 // 1-based index into sourceLines

  for (const hunk of sorted) {
    while (sourceCursor < hunk.start_line) {
      const preserved = sourceLines[sourceCursor - 1]
      if (preserved !== undefined) nextLines.push(preserved)
      sourceCursor += 1
    }
    const targetStartLine = nextLines.length + 1
    for (const inserted of hunk.insert_lines) {
      nextLines.push(inserted)
      changedLines.push(nextLines.length)
    }
    if (hunk.insert_lines.length === 0 && hunk.delete_count > 0) {
      changedLines.push(Math.min(targetStartLine, Math.max(1, nextLines.length)))
    }
    if (hunk.annotation !== undefined && hunk.annotation.trim().length > 0) {
      annotations.push({ line: targetStartLine, text: hunk.annotation.trim() })
    }
    sourceCursor += hunk.delete_count
  }

  while (sourceCursor <= sourceLines.length) {
    const trailing = sourceLines[sourceCursor - 1]
    if (trailing !== undefined) nextLines.push(trailing)
    sourceCursor += 1
  }

  return {
    content: nextLines.join('\n'),
    lineCount: nextLines.length,
    changedLines: [...new Set(changedLines)].sort((left, right) => left - right),
    annotations,
  }
}

/** Validated simulation control names and initial parameter map. */
export interface ValidatedSimControls {
  readonly controlNames: readonly string[]
  readonly initialParams: Readonly<Record<string, SimParamValue>>
}

/**
 * Validate simulation parameter controls and build initial parameter defaults.
 * @param controls - declared controls from `stage_mount_sim`.
 * @returns unique control names and validated initial parameter values.
 */
export function validateSimControls(controls: readonly SimControl[]): ValidatedSimControls {
  const seen = new Set<string>()
  const controlNames: string[] = []
  const initialParams: Record<string, SimParamValue> = {}

  for (let index = 0; index < controls.length; index++) {
    const control = controls[index]
    if (control === undefined) continue
    const name = requireNonEmptyString(control.name, `controls[${index}].name`)
    requireNonEmptyString(control.label, `controls[${index}].label`)
    if (seen.has(name)) {
      throw new CourseError(`duplicate simulation control name "${name}"`, 'COURSE_INVALID_INPUT')
    }
    seen.add(name)
    controlNames.push(name)

    switch (control.kind) {
      case 'slider': {
        if (!Number.isFinite(control.min) || !Number.isFinite(control.max) || !Number.isFinite(control.step)
          || !Number.isFinite(control.default_value)) {
          throw new CourseError(`slider control "${name}" numeric fields must be finite`, 'COURSE_INVALID_INPUT')
        }
        if (control.min >= control.max) {
          throw new CourseError(`slider control "${name}" requires min < max`, 'COURSE_INVALID_INPUT')
        }
        if (control.step <= 0) {
          throw new CourseError(`slider control "${name}" requires step > 0`, 'COURSE_INVALID_INPUT')
        }
        if (control.default_value < control.min || control.default_value > control.max) {
          throw new CourseError(
            `slider control "${name}" default_value (${control.default_value}) must fall within [${control.min}, ${control.max}]`,
            'COURSE_INVALID_INPUT',
          )
        }
        initialParams[name] = control.default_value
        break
      }
      case 'toggle': {
        initialParams[name] = control.default_value
        break
      }
      case 'select': {
        if (control.options.length === 0) {
          throw new CourseError(`select control "${name}" must provide at least one option`, 'COURSE_INVALID_INPUT')
        }
        if (!control.options.includes(control.default_value)) {
          throw new CourseError(
            `select control "${name}" default_value "${control.default_value}" must appear in options`,
            'COURSE_INVALID_INPUT',
          )
        }
        initialParams[name] = control.default_value
        break
      }
      /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all SimControl variants */
      default:
        assertNever(control, 'SimControl')
    }
  }

  return { controlNames, initialParams }
}
