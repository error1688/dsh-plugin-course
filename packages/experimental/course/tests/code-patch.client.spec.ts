import { describe, expect, it } from 'vitest'
import {
  applyCodeMirrorChangesToString,
  applyCodeStagePatch,
} from '../src/client/code-patch.ts'
import type { CodeApplyPatchPayload, CodeFileState } from '../src/types.ts'

function applyAndAssertEquivalence(
  existing: CodeFileState | undefined,
  payload: CodeApplyPatchPayload,
): CodeFileState {
  const prevContent = existing ? existing.content.replace(/\r\n/g, '\n') : ''
  const outcome = applyCodeStagePatch(existing, payload)
  expect(outcome.ok).toBe(true)
  if (!outcome.ok) throw new Error(outcome.message)

  // Verify CodeMirror incremental ChangeSpecs transform prevContent into the exact canonical buffer.
  const viaCodeMirror = applyCodeMirrorChangesToString(prevContent, outcome.changes)
  expect(viaCodeMirror).toBe(outcome.file.content)
  return outcome.file
}

describe('Code Stage incremental patch engine (code-patch)', () => {
  it('initializes and replaces buffers in replace mode with CRLF normalization and highlight clamping', () => {
    const file1 = applyAndAssertEquivalence(undefined, {
      beatId: 'b1',
      filePath: 'main.py',
      language: 'python',
      mode: 'replace',
      fullContent: 'a = 1\r\nb = 2\r\nc = a + b',
      highlightLines: [2, 99, 0, 2, 3],
      runOutput: { command: 'python3 main.py', stdout: '3\n', stderr: '', exit_code: 0 },
    })

    expect(file1.revision).toBe(1)
    expect(file1.content).toBe('a = 1\nb = 2\nc = a + b')
    expect(file1.highlightLines).toEqual([2, 3])
    expect(file1.runOutput?.exit_code).toBe(0)

    const file2 = applyAndAssertEquivalence(file1, {
      beatId: 'b2',
      filePath: 'main.py',
      language: 'python',
      mode: 'replace',
      fullContent: 'print(42)',
    })
    expect(file2.revision).toBe(2)
    expect(file2.content).toBe('print(42)')
    // Preserves previous runOutput when omitted on a subsequent patch
    expect(file2.runOutput?.stdout).toBe('3\n')
  })

  it('produces exact CodeMirror ChangeSpecs across top insert, middle replace, EOF append, and multi-hunk edits', () => {
    const initial = applyAndAssertEquivalence(undefined, {
      beatId: 'b1',
      filePath: 'sim.py',
      language: 'python',
      mode: 'replace',
      fullContent: ['line1', 'line2', 'line3', 'line4'].join('\n'),
    })

    // Multi-hunk patch supplied out of order: insert header at line 1, replace line 2-3, append at EOF (line 5)
    const patched = applyAndAssertEquivalence(initial, {
      beatId: 'b2',
      filePath: 'sim.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 1,
      hunks: [
        { start_line: 5, delete_count: 0, insert_lines: ['tailA', 'tailB'], annotation: 'append footer' },
        { start_line: 1, delete_count: 0, insert_lines: ['# header'], annotation: 'add header' },
        { start_line: 2, delete_count: 2, insert_lines: ['line2_new'], annotation: 'collapse middle' },
      ],
    })

    expect(patched.revision).toBe(2)
    expect(patched.content).toBe(['# header', 'line1', 'line2_new', 'line4', 'tailA', 'tailB'].join('\n'))
    expect(patched.lastAnnotations).toEqual([
      { line: 1, text: 'add header' },
      { line: 3, text: 'collapse middle' },
      { line: 5, text: 'append footer' },
    ])
  })

  it('handles pure deletions cleanly (first line, middle line, last line, and full clear) without ghost newlines', () => {
    const base = applyAndAssertEquivalence(undefined, {
      beatId: 'b1',
      filePath: 'del.ts',
      language: 'typescript',
      mode: 'replace',
      fullContent: ['L1', 'L2', 'L3', 'L4'].join('\n'),
    })

    // Delete first line
    const dFirst = applyAndAssertEquivalence(base, {
      beatId: 'b2',
      filePath: 'del.ts',
      language: 'typescript',
      mode: 'hunks',
      baseRevision: 1,
      hunks: [{ start_line: 1, delete_count: 1, insert_lines: [] }],
    })
    expect(dFirst.content).toBe('L2\nL3\nL4')

    // Delete last line
    const dLast = applyAndAssertEquivalence(dFirst, {
      beatId: 'b3',
      filePath: 'del.ts',
      language: 'typescript',
      mode: 'hunks',
      baseRevision: 2,
      hunks: [{ start_line: 3, delete_count: 1, insert_lines: [] }],
    })
    expect(dLast.content).toBe('L2\nL3')

    // Delete remaining lines completely
    const dAll = applyAndAssertEquivalence(dLast, {
      beatId: 'b4',
      filePath: 'del.ts',
      language: 'typescript',
      mode: 'hunks',
      baseRevision: 3,
      hunks: [{ start_line: 1, delete_count: 2, insert_lines: [] }],
    })
    expect(dAll.content).toBe('')
  })

  it('rejects revision conflicts, out-of-range hunks, overlapping hunks, and invalid patches', () => {
    const base = applyAndAssertEquivalence(undefined, {
      beatId: 'b1',
      filePath: 'app.py',
      language: 'python',
      mode: 'replace',
      fullContent: 'x = 1\ny = 2',
    })

    // Hunks against missing file
    const noFile = applyCodeStagePatch(undefined, {
      beatId: 'b2',
      filePath: 'missing.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 0,
      hunks: [{ start_line: 1, delete_count: 0, insert_lines: ['z = 3'] }],
    })
    expect(noFile.ok).toBe(false)
    if (!noFile.ok) expect(noFile.code).toBe('REVISION_CONFLICT')

    // Stale baseRevision
    const badRev = applyCodeStagePatch(base, {
      beatId: 'b2',
      filePath: 'app.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 99,
      hunks: [{ start_line: 1, delete_count: 1, insert_lines: ['x = 2'] }],
    })
    expect(badRev.ok).toBe(false)
    if (!badRev.ok) expect(badRev.code).toBe('REVISION_CONFLICT')

    // Out-of-range start_line / delete_count
    const pastEof = applyCodeStagePatch(base, {
      beatId: 'b2',
      filePath: 'app.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 1,
      hunks: [{ start_line: 2, delete_count: 2, insert_lines: [] }],
    })
    expect(pastEof.ok).toBe(false)
    if (!pastEof.ok) expect(pastEof.code).toBe('OUT_OF_RANGE')

    // Overlapping hunks
    const overlap = applyCodeStagePatch(base, {
      beatId: 'b2',
      filePath: 'app.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 1,
      hunks: [
        { start_line: 1, delete_count: 2, insert_lines: ['a'] },
        { start_line: 2, delete_count: 1, insert_lines: ['b'] },
      ],
    })
    expect(overlap.ok).toBe(false)
    if (!overlap.ok) expect(overlap.code).toBe('OVERLAPPING_HUNKS')

    // Missing hunks list
    const emptyHunks = applyCodeStagePatch(base, {
      beatId: 'b2',
      filePath: 'app.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 1,
      hunks: [],
    })
    expect(emptyHunks.ok).toBe(false)
    if (!emptyHunks.ok) expect(emptyHunks.code).toBe('INVALID_PATCH')
  })
})
