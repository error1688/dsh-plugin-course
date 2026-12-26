/**
 * Pure runtime validators for spoken scripts, code patches, and simulation controls.
 * @module @deepseek-ai/dsh-course/validators
 */

import { assertNever } from './assert-never.ts'
import { CourseError } from './errors.ts'
import { isValidHexColor, parseXyPadValue } from './sim-protocol.ts'
import type {
  AnnotatedBlock,
  CodeHunk,
  CourseOutlineChapter,
  SimControl,
  SimParamValue,
  SimReferenceImage,
  SourceKind,
} from './types.ts'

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

// Strip ASCII C0 control chars (except \n/\r/\t handled separately) and DEL.
const BRAIN_CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu
const BRAIN_BOUNDARY_TAG_RE = /<\/?learner_data\b[^>]*>/giu

/**
 * Sanitize untrusted learner-brain text before persisting or injecting into prompts:
 * removes ASCII control characters, strips backticks (preventing Markdown/fence breakout),
 * neutralizes `<learner_data>` boundary tags, normalizes whitespace, and enforces `maxChars`.
 * @param raw - untrusted string from tool arguments, user input, or course state.
 * @param maxChars - positive maximum character length ceiling.
 * @param options - pass `{ allowNewlines: true }` for multiline study fields such as flashcards.
 * @returns sanitized string of length `<= maxChars`.
 */
export function sanitizeBrainText(
  raw: string,
  maxChars: number,
  options: { readonly allowNewlines?: boolean } = {},
): string {
  let cleaned = raw
    .replace(BRAIN_CONTROL_CHARS_RE, '')
    .replace(/`/gu, '')
    .replace(BRAIN_BOUNDARY_TAG_RE, '')
  if (options.allowNewlines === true) {
    cleaned = cleaned.replace(/\r\n?/gu, '\n').replace(/\t/gu, ' ')
  } else {
    cleaned = cleaned.replace(/[\r\n\t]+/gu, ' ')
  }
  return cleaned.trim().slice(0, maxChars)
}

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

const RAW_URL_PATTERN = /\bhttps?:\/\/\S+|\bwww\.\S+/i
const MARKDOWN_LINK_PATTERN = /\[[^\]]+\]\([^)]+\)/
const ASCII_MATH_OPERATOR_PATTERN = /[a-zA-Z0-9]\^[a-zA-Z0-9({-]|[<>!=]=|\b[a-zA-Z]_[a-zA-Z0-9]/

/**
 * Collect non-blocking quality advisories for an already-valid `speak_beat.spoken_script`.
 * Keeps multilingual narration (foreign words, music notes like C/G/F, chemical symbols,
 * chess coordinates, and domain identifiers) free of false positives while flagging overly
 * long beats (> {@link SPOKEN_SCRIPT_ADVISORY_MAX_CHARS} chars) and unpronounceable raw
 * URLs, Markdown links, or ASCII formula operators (`x^2`, `a_n`, `<=`, `>=`, `!=`).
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
  if (RAW_URL_PATTERN.test(spokenScript)) {
    advisories.push(
      'spoken_script contains a raw URL; describe the resource in natural spoken words instead of reading URLs aloud.',
    )
  }
  if (MARKDOWN_LINK_PATTERN.test(spokenScript)) {
    advisories.push(
      'spoken_script contains Markdown link syntax; use plain spoken phrasing without [text](url) markup.',
    )
  }
  if (ASCII_MATH_OPERATOR_PATTERN.test(spokenScript)) {
    advisories.push(
      'spoken_script contains raw ASCII math/comparison operators (e.g. ^, _, <=, >=, !=); pronounce mathematical relations naturally for clear TTS.',
    )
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
  for (const [index, hunk] of sorted.entries()) {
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
    nextLines.push(...sourceLines.slice(sourceCursor - 1, hunk.start_line - 1))
    sourceCursor = hunk.start_line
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

  nextLines.push(...sourceLines.slice(sourceCursor - 1))

  return {
    content: nextLines.join('\n'),
    lineCount: nextLines.length,
    changedLines: [...new Set(changedLines)].sort((left, right) => left - right),
    annotations,
  }
}

const SAFE_IMAGE_MEDIA_URL_PATTERN = /^(?:data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+|blob:[^\s]+)$/
const UNSAFE_URI_SCHEME_PATTERN = /^\s*(?:javascript|vbscript|data:text\/html|data:application\/)/i
const HTTP_URL_PATTERN = /^https?:\/\/[^\s]+$/i

export { isValidHexColor, parseXyPadValue }

/**
 * Validate an image data/blob URL safe for sandboxed `img-src data: blob:` contexts.
 * @param url - candidate image URL.
 * @param field - field name for error reporting.
 * @returns trimmed safe URL.
 */
export function validateSafeMediaUrl(url: string, field: string): string {
  const trimmed = requireNonEmptyString(url, field)
  if (!SAFE_IMAGE_MEDIA_URL_PATTERN.test(trimmed)) {
    throw new CourseError(
      `${field} must be a safe data:image/...;base64,... or blob: URL`,
      'COURSE_INVALID_INPUT',
    )
  }
  return trimmed
}

/**
 * Validate a reference-image list injected into Creative Studio `HOST_INIT`.
 * @param images - candidate reference images.
 * @returns normalized reference images with unique ids.
 */
export function validateReferenceImages(
  images: readonly SimReferenceImage[] | undefined,
): readonly SimReferenceImage[] | undefined {
  if (images === undefined) return undefined
  const seen = new Set<string>()
  return images.map((item, index) => {
    const id = requireNonEmptyString(item.id, `reference_images[${index}].id`)
    if (seen.has(id)) {
      throw new CourseError(`duplicate reference image id "${id}"`, 'COURSE_INVALID_INPUT')
    }
    seen.add(id)
    const label = requireNonEmptyString(item.label, `reference_images[${index}].label`)
    const dataUrl = validateSafeMediaUrl(item.dataUrl, `reference_images[${index}].data_url`)
    return { id, label, dataUrl }
  })
}

/**
 * Validate a grounded source URI (`document`, `image`, or `web`) and reject scriptable schemes.
 * @param uri - candidate file path, `dsh-resource://` address, media URL, or web URL.
 * @param sourceKind - declared source kind.
 * @param field - field name for diagnostics.
 * @returns trimmed safe URI.
 */
export function validateSafeSourceUri(uri: string, sourceKind: SourceKind, field = 'uri'): string {
  const trimmed = requireNonEmptyString(uri, field)
  if (UNSAFE_URI_SCHEME_PATTERN.test(trimmed)) {
    throw new CourseError(`${field} uses a forbidden URI scheme`, 'COURSE_INVALID_INPUT')
  }
  if (sourceKind === 'web' && !HTTP_URL_PATTERN.test(trimmed)) {
    throw new CourseError(`${field} must be an http:// or https:// URL when source_kind is "web"`, 'COURSE_INVALID_INPUT')
  }
  return trimmed
}

/**
 * Validate structured Annotated Canvas blocks (unique ids, non-empty content, safe media URLs).
 * @param blocks - candidate blocks.
 * @param maxBytes - UTF-8 byte ceiling across all block content.
 * @returns normalized immutable blocks.
 */
export function validateAnnotatedBlocks(
  blocks: readonly AnnotatedBlock[],
  maxBytes: number,
): readonly AnnotatedBlock[] {
  const seen = new Set<string>()
  let totalBytes = 0
  return blocks.map((block, index) => {
    const blockId = requireNonEmptyString(block.blockId, `blocks[${index}].block_id`)
    if (seen.has(blockId)) {
      throw new CourseError(`duplicate canvas block_id "${blockId}"`, 'COURSE_INVALID_INPUT')
    }
    seen.add(blockId)
    const content = requireNonEmptyString(block.content, `blocks[${index}].content`)
    totalBytes += utf8ByteLength(content)
    const parallelContent = block.parallelContent === undefined
      ? undefined
      : requireNonEmptyString(block.parallelContent, `blocks[${index}].parallel_content`)
    if (parallelContent !== undefined) totalBytes += utf8ByteLength(parallelContent)
    if (totalBytes > maxBytes) {
      throw new CourseError(`canvas content exceeds maximum size of ${maxBytes} bytes`, 'COURSE_INVALID_INPUT')
    }
    const imageUrl = block.imageUrl === undefined
      ? undefined
      : validateSafeMediaUrl(block.imageUrl, `blocks[${index}].image_url`)
    const annotations = block.annotations?.map((item, termIndex) => {
      const term = requireNonEmptyString(item.term, `blocks[${index}].annotations[${termIndex}].term`)
      const note = requireNonEmptyString(item.note, `blocks[${index}].annotations[${termIndex}].note`)
      const reading = item.reading?.trim()
      const tag = item.tag?.trim()
      return {
        term,
        ...(reading === undefined || reading.length === 0 ? {} : { reading }),
        ...(tag === undefined || tag.length === 0 ? {} : { tag }),
        note,
      }
    })
    const title = block.title?.trim()
    const parallelLabel = block.parallelLabel?.trim()
    const badge = block.badge?.trim()
    const imageAlt = block.imageAlt?.trim()
    return {
      blockId,
      kind: block.kind,
      ...(title === undefined || title.length === 0 ? {} : { title }),
      content,
      ...(parallelContent === undefined ? {} : { parallelContent }),
      ...(parallelLabel === undefined || parallelLabel.length === 0 ? {} : { parallelLabel }),
      ...(badge === undefined || badge.length === 0 ? {} : { badge }),
      ...(imageUrl === undefined ? {} : { imageUrl }),
      ...(imageAlt === undefined || imageAlt.length === 0 ? {} : { imageAlt }),
      ...(annotations === undefined || annotations.length === 0 ? {} : { annotations }),
    }
  })
}

/**
 * Validate collaborative outline chapters reviewed during `PLANNING`.
 * @param chapters - candidate outline chapters.
 * @returns normalized chapters with unique ids.
 */
export function validateOutlineChapters(
  chapters: readonly CourseOutlineChapter[],
): readonly CourseOutlineChapter[] {
  const seen = new Set<string>()
  return chapters.map((chapter, index) => {
    const chapterId = requireNonEmptyString(chapter.chapterId, `chapters[${index}].chapter_id`)
    if (seen.has(chapterId)) {
      throw new CourseError(`duplicate outline chapter_id "${chapterId}"`, 'COURSE_INVALID_INPUT')
    }
    seen.add(chapterId)
    const title = requireNonEmptyString(chapter.title, `chapters[${index}].title`)
    if (
      chapter.estimatedBeats !== undefined
      && (!Number.isInteger(chapter.estimatedBeats) || chapter.estimatedBeats < 1)
    ) {
      throw new CourseError(`chapters[${index}].estimated_beats must be an integer >= 1`, 'COURSE_INVALID_INPUT')
    }
    const summary = chapter.summary?.trim()
    return {
      chapterId,
      title,
      ...(summary === undefined || summary.length === 0 ? {} : { summary }),
      ...(chapter.estimatedBeats === undefined ? {} : { estimatedBeats: chapter.estimatedBeats }),
      included: chapter.included,
    }
  })
}

/** Validated simulation control names and initial parameter map. */
export interface ValidatedSimControls {
  readonly controlNames: readonly string[]
  readonly initialParams: Readonly<Record<string, SimParamValue>>
}

/**
 * Validate simulation parameter controls and build initial parameter defaults.
 * @param controls - declared controls from `stage_mount_sim` or a `studio` module.
 * @returns unique control names and validated initial parameter values.
 */
export function validateSimControls(controls: readonly SimControl[]): ValidatedSimControls {
  const seen = new Set<string>()
  const controlNames: string[] = []
  const initialParams: Record<string, SimParamValue> = {}

  for (const [index, control] of controls.entries()) {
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
      case 'button': {
        if (!Number.isInteger(control.default_value) || control.default_value < 0) {
          throw new CourseError(`button control "${name}" default_value must be a non-negative integer`, 'COURSE_INVALID_INPUT')
        }
        initialParams[name] = control.default_value
        break
      }
      case 'preset': {
        if (control.presets.length === 0) {
          throw new CourseError(`preset control "${name}" must provide at least one preset`, 'COURSE_INVALID_INPUT')
        }
        const presetIds = new Set<string>()
        for (const [pIndex, preset] of control.presets.entries()) {
          const pid = requireNonEmptyString(preset.id, `controls[${index}].presets[${pIndex}].id`)
          requireNonEmptyString(preset.label, `controls[${index}].presets[${pIndex}].label`)
          if (presetIds.has(pid)) {
            throw new CourseError(`preset control "${name}" duplicates preset id "${pid}"`, 'COURSE_INVALID_INPUT')
          }
          presetIds.add(pid)
        }
        if (!presetIds.has(control.default_value)) {
          throw new CourseError(
            `preset control "${name}" default_value "${control.default_value}" must match a declared preset id`,
            'COURSE_INVALID_INPUT',
          )
        }
        initialParams[name] = control.default_value
        break
      }
      case 'xy_pad': {
        if (
          !Number.isFinite(control.min_x) || !Number.isFinite(control.max_x)
          || !Number.isFinite(control.min_y) || !Number.isFinite(control.max_y)
        ) {
          throw new CourseError(`xy_pad control "${name}" bounds must be finite numbers`, 'COURSE_INVALID_INPUT')
        }
        if (control.min_x >= control.max_x || control.min_y >= control.max_y) {
          throw new CourseError(`xy_pad control "${name}" requires min_x < max_x and min_y < max_y`, 'COURSE_INVALID_INPUT')
        }
        const coords = parseXyPadValue(control.default_value)
        if (
          coords === null
          || coords.x < control.min_x || coords.x > control.max_x
          || coords.y < control.min_y || coords.y > control.max_y
        ) {
          throw new CourseError(
            `xy_pad control "${name}" default_value "${control.default_value}" must be "x,y" within bounds`,
            'COURSE_INVALID_INPUT',
          )
        }
        initialParams[name] = `${coords.x},${coords.y}`
        break
      }
      case 'text': {
        if (control.max_length !== undefined && (!Number.isInteger(control.max_length) || control.max_length < 1)) {
          throw new CourseError(`text control "${name}" max_length must be an integer >= 1`, 'COURSE_INVALID_INPUT')
        }
        if (control.max_length !== undefined && control.default_value.length > control.max_length) {
          throw new CourseError(
            `text control "${name}" default_value exceeds max_length ${control.max_length}`,
            'COURSE_INVALID_INPUT',
          )
        }
        initialParams[name] = control.default_value
        break
      }
      case 'color': {
        if (!isValidHexColor(control.default_value)) {
          throw new CourseError(
            `color control "${name}" default_value "${control.default_value}" must be #rrggbb`,
            'COURSE_INVALID_INPUT',
          )
        }
        initialParams[name] = control.default_value.toLowerCase()
        break
      }
      /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all SimControl variants */
      default:
        assertNever(control, 'SimControl')
    }
  }

  return { controlNames, initialParams }
}
