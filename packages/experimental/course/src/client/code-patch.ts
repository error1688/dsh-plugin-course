/**
 * Pure incremental patch engine for the CodeMirror 6 Code Stage.
 * Computes both the resulting `CodeFileState` and exact UTF-16 `ChangeSpec` ranges
 * so `EditorView.dispatch({ changes })` applies surgical incremental edits.
 * @module @deepseek-ai/dsh-course/client/code-patch
 */

import type { CodeApplyPatchPayload, CodeFileState, CodeHunk } from '../types.ts'

/** Minimal CodeMirror 6 `ChangeSpec` unit (pre-transaction UTF-16 offsets). */
export interface CodeMirrorChangeSpec {
  readonly from: number
  readonly to: number
  readonly insert: string
}

/** Machine-readable failure codes returned by {@link applyCodeStagePatch}. */
export type CodePatchErrorCode =
  | 'REVISION_CONFLICT'
  | 'OUT_OF_RANGE'
  | 'OVERLAPPING_HUNKS'
  | 'INVALID_PATCH'

/** Result of applying one `code_apply_patch` payload to a Code Stage file buffer. */
export type CodeStagePatchOutcome =
  | {
    readonly ok: true
    readonly file: CodeFileState
    /** Pre-transaction incremental changes applicable directly to CodeMirror 6. */
    readonly changes: readonly CodeMirrorChangeSpec[]
    /** 1-based line numbers affected by this patch. */
    readonly changedLines: readonly number[]
  }
  | {
    readonly ok: false
    readonly code: CodePatchErrorCode
    readonly message: string
  }

/**
 * Split normalized LF text into lines (empty string yields an empty array).
 * @param content - UTF-8 source buffer.
 * @returns array of lines without trailing line breaks.
 */
export function splitBufferLines(content: string): string[] {
  if (content.length === 0) return []
  return content.replace(/\r\n/g, '\n').split('\n')
}

/**
 * Apply a list of pre-transaction {@link CodeMirrorChangeSpec} edits to a plain
 * string in reverse offset order — matches CodeMirror 6's simultaneous change-set
 * semantics and lets headless tests verify incremental edit fidelity without a DOM.
 * @param source - pre-patch document string.
 * @param changes - non-overlapping changes referenced against `source` offsets.
 * @returns post-patch document string.
 */
export function applyCodeMirrorChangesToString(
  source: string,
  changes: readonly CodeMirrorChangeSpec[],
): string {
  const sorted = [...changes].sort((a, b) => b.from - a.from || b.to - a.to)
  let result = source
  for (const change of sorted) {
    result = result.slice(0, change.from) + change.insert + result.slice(change.to)
  }
  return result
}

/** Compute the UTF-16 starting offset of every 0-based line in a `\n`-joined document. */
function computeLineStarts(lines: readonly string[]): number[] {
  const starts: number[] = []
  let offset = 0
  for (const line of lines) {
    starts.push(offset)
    offset += line.length + 1
  }
  return starts
}

/**
 * Convert one validated 1-based line hunk into an exact UTF-16 change range
 * against the pre-patch line array.
 */
function hunkToChangeSpec(
  lines: readonly string[],
  lineStarts: readonly number[],
  sourceLength: number,
  hunk: CodeHunk,
): CodeMirrorChangeSpec {
  const startIdx = hunk.start_line - 1
  const deleteCount = hunk.delete_count
  const insertedText = hunk.insert_lines.join('\n')

  if (lines.length === 0) {
    return { from: 0, to: 0, insert: insertedText }
  }

  // Pure insertion at EOF (after the last line)
  if (startIdx === lines.length && deleteCount === 0) {
    return {
      from: sourceLength,
      to: sourceLength,
      insert: hunk.insert_lines.length === 0 ? '' : `\n${insertedText}`,
    }
  }

  /* v8 ignore next -- startIdx < lines.length is guaranteed by the EOF check above */
  const from = lineStarts[startIdx] ?? sourceLength

  // Pure insertion before an existing line
  if (deleteCount === 0) {
    return {
      from,
      to: from,
      insert: hunk.insert_lines.length === 0 ? '' : `${insertedText}\n`,
    }
  }

  const endIdx = startIdx + deleteCount // exclusive line index
  const lastDeletedIdx = endIdx - 1
  /* v8 ignore next -- lastDeletedIdx is within [0, lines.length - 1] */
  const lastDeletedEnd = (lineStarts[lastDeletedIdx] ?? sourceLength) + (lines[lastDeletedIdx]?.length ?? 0)

  // Deleting lines and replacing with >= 1 lines: keep existing surrounding newlines intact
  if (hunk.insert_lines.length > 0) {
    return { from, to: lastDeletedEnd, insert: insertedText }
  }

  // Pure deletion (insert_lines is empty): consume one adjacent newline so no blank ghost line remains
  if (endIdx < lines.length) {
    // Delete through the newline after the last deleted line
    return { from, to: lastDeletedEnd + 1, insert: '' }
  }
  if (startIdx > 0) {
    // Deleting a suffix of the file: consume the newline before startIdx
    return { from: from - 1, to: lastDeletedEnd, insert: '' }
  }
  // Deleting every line in the buffer
  return { from: 0, to: sourceLength, insert: '' }
}

/**
 * Apply one `code_apply_patch` payload (`replace` or `hunks`) to an optional
 * existing `CodeFileState`, returning the new immutable file state together with
 * exact CodeMirror 6 incremental `ChangeSpec` edits and 1-based changed line numbers.
 * @param existing - current file state, or `undefined` when creating a new buffer.
 * @param payload - patch payload from tool/mock script.
 * @returns discriminated success or structured failure.
 */
export function applyCodeStagePatch(
  existing: CodeFileState | undefined,
  payload: CodeApplyPatchPayload,
): CodeStagePatchOutcome {
  if (payload.filePath.trim().length === 0 || payload.language.trim().length === 0) {
    return { ok: false, code: 'INVALID_PATCH', message: 'filePath and language must be non-empty' }
  }

  const prevContent = existing ? existing.content.replace(/\r\n/g, '\n') : ''
  const prevRevision = existing?.revision ?? 0

  if (payload.mode === 'replace') {
    if (typeof payload.fullContent !== 'string') {
      return { ok: false, code: 'INVALID_PATCH', message: 'replace mode requires fullContent' }
    }
    const normalized = payload.fullContent.replace(/\r\n/g, '\n')
    const nextLines = splitBufferLines(normalized)
    const changedLines = Array.from({ length: nextLines.length }, (_, idx) => idx + 1)
    const highlightLines = sanitizeHighlightLines(payload.highlightLines, nextLines.length)

    const nextFile: CodeFileState = {
      filePath: payload.filePath,
      language: payload.language,
      content: normalized,
      revision: prevRevision + 1,
      highlightLines,
      lastAnnotations: [],
      runOutput: payload.runOutput ?? existing?.runOutput ?? null,
    }
    return {
      ok: true,
      file: nextFile,
      changes: [{ from: 0, to: prevContent.length, insert: normalized }],
      changedLines,
    }
  }

  // Incremental hunks mode
  if (existing === undefined) {
    return {
      ok: false,
      code: 'REVISION_CONFLICT',
      message: `cannot apply hunks to non-existent file "${payload.filePath}"`,
    }
  }
  if (payload.baseRevision !== prevRevision) {
    return {
      ok: false,
      code: 'REVISION_CONFLICT',
      message: `baseRevision ${String(payload.baseRevision)} does not match current revision ${prevRevision}`,
    }
  }
  const hunks = payload.hunks
  if (!hunks || hunks.length === 0) {
    return { ok: false, code: 'INVALID_PATCH', message: 'hunks mode requires at least one hunk' }
  }

  const prevLines = splitBufferLines(prevContent)
  const lineStarts = computeLineStarts(prevLines)

  // Validate ordering, non-overlap, and bounds before mutating anything
  const sorted = [...hunks].sort((a, b) => a.start_line - b.start_line)
  let minAllowedStart = 1
  for (const hunk of sorted) {
    if (!Number.isSafeInteger(hunk.start_line) || hunk.start_line < 1) {
      return { ok: false, code: 'OUT_OF_RANGE', message: `invalid start_line ${hunk.start_line}` }
    }
    if (!Number.isSafeInteger(hunk.delete_count) || hunk.delete_count < 0) {
      return { ok: false, code: 'OUT_OF_RANGE', message: `invalid delete_count ${hunk.delete_count}` }
    }
    if (hunk.start_line > prevLines.length + 1) {
      return {
        ok: false,
        code: 'OUT_OF_RANGE',
        message: `start_line ${hunk.start_line} exceeds buffer line count ${prevLines.length}`,
      }
    }
    if (hunk.start_line - 1 + hunk.delete_count > prevLines.length) {
      return {
        ok: false,
        code: 'OUT_OF_RANGE',
        message: `hunk at line ${hunk.start_line} deletes ${hunk.delete_count} lines past EOF (${prevLines.length})`,
      }
    }
    if (hunk.start_line < minAllowedStart) {
      return {
        ok: false,
        code: 'OVERLAPPING_HUNKS',
        message: `hunk at line ${hunk.start_line} overlaps previous hunk ending before line ${minAllowedStart}`,
      }
    }
    minAllowedStart = hunk.start_line + Math.max(hunk.delete_count, 1)
  }

  // Build CodeMirror incremental ChangeSpecs against original document offsets
  const changes: CodeMirrorChangeSpec[] = sorted.map(hunk =>
    hunkToChangeSpec(prevLines, lineStarts, prevContent.length, hunk),
  )

  // Apply hunks to produce the canonical post-patch line array, changed lines, and annotations
  const nextLines = [...prevLines]
  const changedSet = new Set<number>()
  const annotations: { readonly line: number; readonly text: string }[] = []
  let lineDelta = 0

  for (const hunk of sorted) {
    const adjustedStart = hunk.start_line - 1 + lineDelta
    nextLines.splice(adjustedStart, hunk.delete_count, ...hunk.insert_lines)
    const span = Math.max(hunk.insert_lines.length, 1)
    for (let i = 0; i < span; i += 1) {
      const lineNo = adjustedStart + 1 + i
      if (lineNo >= 1 && lineNo <= nextLines.length) changedSet.add(lineNo)
    }
    if (hunk.annotation !== undefined && hunk.annotation.trim().length > 0 && nextLines.length > 0) {
      const anchorLine = Math.min(adjustedStart + 1, nextLines.length)
      annotations.push({ line: anchorLine, text: hunk.annotation.trim() })
    }
    lineDelta += hunk.insert_lines.length - hunk.delete_count
  }

  const nextContent = nextLines.join('\n')
  const changedLines = [...changedSet].sort((a, b) => a - b)
  const highlightLines = payload.highlightLines !== undefined
    ? sanitizeHighlightLines(payload.highlightLines, nextLines.length)
    : changedLines

  const nextFile: CodeFileState = {
    filePath: payload.filePath,
    language: payload.language,
    content: nextContent,
    revision: prevRevision + 1,
    highlightLines,
    lastAnnotations: annotations,
    runOutput: payload.runOutput ?? existing.runOutput,
  }

  return {
    ok: true,
    file: nextFile,
    changes,
    changedLines,
  }
}

function sanitizeHighlightLines(lines: readonly number[] | undefined, totalLines: number): readonly number[] {
  if (!lines || totalLines === 0) return []
  const unique = new Set<number>()
  for (const line of lines) {
    if (Number.isSafeInteger(line) && line >= 1 && line <= totalLines) unique.add(line)
  }
  return [...unique].sort((a, b) => a - b)
}
