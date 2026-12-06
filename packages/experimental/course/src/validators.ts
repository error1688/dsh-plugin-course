/**
 * Pure runtime validators for spoken scripts, code patches, and simulation controls.
 * @module @deepseek-ai/dsh-course/validators
 */

import { assertNever } from '@deepseek-ai/dsh-util-values'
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

/**
 * Compute exact UTF-8 byte length of a string.
 * @param value - text to measure.
 * @returns UTF-8 byte count.
 */
export function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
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
      default:
        assertNever(control, 'SimControl')
    }
  }

  return { controlNames, initialParams }
}
