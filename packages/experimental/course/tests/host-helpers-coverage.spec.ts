/**
 * Focused coverage tests for `tts-types`, `command`, `fsrs`, `widget-schemas`,
 * `widget-vision`, and `lab-runner`.
 */

import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import { CommandRuntime } from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import CourseService from '../src/index.ts'
import {
  computeFsrsIntervalDays,
  createFsrsCard,
  isFsrsCardDue,
  masteryTierOfScore,
  scheduleFsrsReview,
} from '../src/fsrs.ts'
import { executeCourseLabCode, resolveLabCommand } from '../src/lab-runner.ts'
import { clampSpeechRate, estimateSpokenDurationMs } from '../src/tts-types.ts'
import { validateWidgetSpec } from '../src/widget-schemas.ts'
import { decodeWidgetSnapshotImage } from '../src/widget-vision.ts'
import { makeStubAgent, MemoryTestSessionDataService } from './helpers.ts'

describe('tts-types', () => {
  it('handles CJK, Latin, whitespace-only, empty narration durations, and rate clamping', () => {
    expect(clampSpeechRate(undefined)).toBe(1)
    expect(clampSpeechRate(Number.NaN)).toBe(1)
    expect(clampSpeechRate(3)).toBe(1.75)
    expect(estimateSpokenDurationMs('')).toBe(800)
    expect(estimateSpokenDurationMs('   ')).toBe(800)
    expect(estimateSpokenDurationMs('你好世界 hello   \t world')).toBeGreaterThan(800)
  })
})

describe('fsrs', () => {
  it('covers zero stability, optional reading, invalid lastReviewedAt, due date, and mastery tiers', () => {
    expect(computeFsrsIntervalDays(0)).toBe(1)
    expect(computeFsrsIntervalDays(10)).toBeGreaterThan(1)

    const card = createFsrsCard({
      cardId: ' c1 ',
      front: ' Q ',
      back: ' A ',
      reading: '  ',
      tags: ['tag1', ' ', 'tag1'],
      sourceSessionId: 's1',
      sourceCourseTitle: 'T',
    }, 1000)
    expect(card.reading).toBeUndefined()
    expect(createFsrsCard({ cardId: 'c2', front: 'Q', back: 'A', reading: 'shi' }, 1000).reading).toBe('shi')
    expect(card.tags).toEqual(['tag1'])
    expect(isFsrsCardDue(card, 1000)).toBe(true)
    expect(isFsrsCardDue({ ...card, dueAt: 'not-a-date' }, 1000)).toBe(true)
    expect(isFsrsCardDue({ ...card, dueAt: new Date(9999).toISOString() }, 1000)).toBe(false)

    // Invalid lastReviewedAt falls back to elapsedDays=0; state==='new' resets stability cleanly.
    const r1 = scheduleFsrsReview({ ...card, state: 'review', stability: 5, lastReviewedAt: 'invalid' }, 2, 5000)
    expect(r1.card.state).toBe('review')
    const r2 = scheduleFsrsReview({ ...card, state: 'review', stability: 5, lastReviewedAt: new Date(1000).toISOString() }, 4, 86_400_000)
    expect(r2.card.stability).toBeGreaterThan(5)
    const r3 = scheduleFsrsReview({ ...card, state: 'review', stability: 5, lastReviewedAt: new Date(1000).toISOString() }, 1, 86_400_000)
    expect(r3.card.state).toBe('relearning')
    expect(r3.card.lapses).toBe(1)
    const r4 = scheduleFsrsReview(card, 1, 1000)
    expect(r4.card.state).toBe('learning')

    expect(masteryTierOfScore(0.9)).toBe('mastered')
    expect(masteryTierOfScore(0.5)).toBe('learning')
    expect(masteryTierOfScore(0.2)).toBe('needs_review')
  })
})

describe('widget-schemas', () => {
  it('accepts safe backdropImageUrl on roleplay_stage and rejects unsafe URLs', () => {
    const baseSpec = {
      sceneTitle: 'Cafe',
      setting: 'Tokyo cafe',
      learnerRole: { name: 'Alex', role: 'Customer' },
      partnerRole: { name: 'Ken', role: 'Barista' },
      turns: [],
    }
    const valid = validateWidgetSpec('roleplay_stage', {
      ...baseSpec,
      backdropImageUrl: 'data:image/png;base64,iVBORw0KGgo=',
    })
    expect(valid['sceneTitle']).toBe('Cafe')
    expect(() => validateWidgetSpec('roleplay_stage', {
      ...baseSpec,
      backdropImageUrl: 'javascript:alert(1)',
    })).toThrow(/https|data|url|unsafe|scheme/i)

    // cloze_matrix requires either template or non-empty rows
    expect(validateWidgetSpec('practice_cards', {
      cards: [{
        id: 'cm-1',
        kind: 'cloze_matrix',
        prompt: 'Fill in table',
        rows: [{ id: 'r1', label: 'Row 1', cells: ['A'] }],
      }],
    })).toBeDefined()
    expect(() => validateWidgetSpec('practice_cards', {
      cards: [{ id: 'cm-bad', kind: 'cloze_matrix', prompt: 'Invalid', rows: [] }],
    })).toThrow(/template or non-empty rows/)
    // Root-level unrecognized key exercises the empty-path "spec" fallback in issue formatting.
    expect(() => validateWidgetSpec('roleplay_stage', {
      ...baseSpec,
      unexpectedRootKey: true,
    })).toThrow(/spec: Unrecognized key/)
  })
})

describe('widget-vision', () => {
  it('validates media types, encoded size caps, canonical base64, and PNG/JPEG/WebP magic bytes', () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])
    const webpBytes = Buffer.from('RIFF\x04\x00\x00\x00WEBPextra', 'latin1')

    expect(decodeWidgetSnapshotImage({ mediaType: 'image/png', dataBase64: pngBytes.toString('base64') }).name)
      .toBe('whiteboard-snapshot.png')
    expect(decodeWidgetSnapshotImage({ mediaType: 'image/jpeg', dataBase64: jpegBytes.toString('base64'), name: 'shot.jpg' }).name)
      .toBe('shot.jpg')
    expect(decodeWidgetSnapshotImage({ mediaType: 'image/webp', dataBase64: webpBytes.toString('base64') }).name)
      .toBe('whiteboard-snapshot.webp')
    expect(decodeWidgetSnapshotImage({
      mediaType: 'image/png',
      dataBase64: `data:image/png;base64,${pngBytes.toString('base64')}`,
    }).bytes.byteLength).toBe(pngBytes.byteLength)

    expect(() => decodeWidgetSnapshotImage({
      mediaType: 'image/gif' as 'image/png',
      dataBase64: pngBytes.toString('base64'),
    })).toThrow(/unsupported widget snapshot media type/)

    expect(() => decodeWidgetSnapshotImage({
      mediaType: 'image/png',
      dataBase64: pngBytes.toString('base64'),
    }, 4)).toThrow(/encoded payload exceeds limit/)

    expect(() => decodeWidgetSnapshotImage({
      mediaType: 'image/png',
      dataBase64: '!!!',
    })).toThrow(/valid base64/)

    // Non-canonical base64 (non-zero unused trailing padding bits)
    expect(() => decodeWidgetSnapshotImage({
      mediaType: 'image/png',
      dataBase64: 'AB==',
    })).toThrow(/canonical base64/)

    // Exact decoded byte cap exceeded after passing encoded length cap
    const tenBytes = Buffer.concat([pngBytes, Buffer.from([1, 2])])
    expect(() => decodeWidgetSnapshotImage({
      mediaType: 'image/png',
      dataBase64: tenBytes.toString('base64'),
    }, 10)).toThrow(/exceeds limit/)

    // Wrong magic bytes for png, jpeg, webp
    expect(() => decodeWidgetSnapshotImage({
      mediaType: 'image/png',
      dataBase64: Buffer.from([1, 2, 3, 4]).toString('base64'),
    })).toThrow(/do not match declared media type/)
    expect(() => decodeWidgetSnapshotImage({
      mediaType: 'image/jpeg',
      dataBase64: pngBytes.toString('base64'),
    })).toThrow(/do not match declared media type/)
    expect(() => decodeWidgetSnapshotImage({
      mediaType: 'image/webp',
      dataBase64: pngBytes.toString('base64'),
    })).toThrow(/do not match declared media type/)
  })
})

describe('lab-runner', () => {
  it('resolves every supported language alias and handles oversize, unsupported, unavailable shell, timeout, and abort', async () => {
    for (const lang of ['python', 'py', 'javascript', 'js', 'mjs', 'jsx', 'typescript', 'ts', 'tsx', 'sql', 'sqlite', 'rust', 'rs', 'go', 'golang', 'c', 'cpp', 'c++', 'cc', 'cxx']) {
      expect(resolveLabCommand(lang)).not.toBeNull()
    }
    for (const disallowed of ['bash', 'sh', 'shell', 'brainfuck']) {
      expect(resolveLabCommand(disallowed)).toBeNull()
    }

    const ctx = new Context()
    const oversize = await executeCourseLabCode(ctx, { language: 'js', content: '12345', maxCodeBytes: 3 })
    expect(oversize.runner).toBe('unavailable')
    expect(oversize.runOutput.stderr).toContain('maximum size')

    const unsupported = await executeCourseLabCode(ctx, { language: 'brainfuck', content: '+++', maxCodeBytes: 100 })
    expect(unsupported.runner).toBe('unavailable')
    expect(unsupported.runOutput.stderr).toContain('not configured')

    const noShell = await executeCourseLabCode(ctx, { language: 'js', content: '1', maxCodeBytes: 100 })
    expect(noShell.runner).toBe('unavailable')
    expect(noShell.runOutput.stderr).toContain('unavailable')

    // Mock shell returning timedOut (with & without existing stderr) and aborted (with & without existing stderr)
    const runWithResult = async (result: Record<string, unknown>) => {
      const mockCtx = new Context()
      const resolve = vi.fn((req: unknown) => req)
      mockCtx.provide('shell', {
        resolve,
        execute: vi.fn(async () => ({ result: async () => result })),
      } as never)
      const out = await executeCourseLabCode(mockCtx, {
        language: 'js',
        content: 'console.log(1)',
        maxCodeBytes: 100,
        timeoutMs: 500,
        maxOutputBytes: 2048,
        workdir: '/tmp',
        signal: new AbortController().signal,
      })
      return { out, resolve }
    }

    const t1 = await runWithResult({ stdout: { text: '' }, stderr: { text: 'boom' }, exitCode: null, timedOut: true, timeoutMs: 500, aborted: false })
    expect(t1.out.runOutput.exit_code).toBe(124)
    expect(t1.out.runOutput.stderr).toBe('boom\nExecution timed out after 500 ms.')

    const t2 = await runWithResult({ stdout: { text: '' }, stderr: { text: '' }, exitCode: null, timedOut: true, timeoutMs: 500, aborted: false })
    expect(t2.out.runOutput.stderr).toBe('Execution timed out after 500 ms.')

    const a1 = await runWithResult({ stdout: { text: '' }, stderr: { text: 'partial' }, exitCode: null, timedOut: false, timeoutMs: 500, aborted: true })
    expect(a1.out.runOutput.exit_code).toBe(1)
    expect(a1.out.runOutput.stderr).toBe('partial\nExecution aborted.')

    const a2 = await runWithResult({ stdout: { text: '' }, stderr: { text: '' }, exitCode: null, timedOut: false, timeoutMs: 500, aborted: true })
    expect(a2.out.runOutput.stderr).toBe('Execution aborted.')

    // Enforce maxOutputBytes truncation on stderr as well as stdout
    const huge = await runWithResult({ stdout: { text: 'a'.repeat(3000) }, stderr: { text: 'e'.repeat(3000) }, exitCode: 1, timedOut: false, timeoutMs: 500, aborted: false })
    expect(huge.out.runOutput.stdout).toContain('output truncated to 2048 bytes')
    expect(huge.out.runOutput.stderr).toContain('output truncated to 2048 bytes')

    // Exercise default timeoutMs/maxOutputBytes and session fallback without workingDirectory/sandboxPolicy services
    const sessionCtx = new Context()
    const resolveSession = vi.fn((req: unknown) => req)
    sessionCtx.provide('shell', {
      resolve: resolveSession,
      execute: vi.fn(async () => ({
        result: async () => ({ stdout: { text: 'ok' }, stderr: { text: '' }, exitCode: 0, timedOut: false, timeoutMs: 10000, aborted: false }),
      })),
    } as never)
    const fakeSession = { header: { cwd: '/session-cwd' } } as never
    const s1 = await executeCourseLabCode(sessionCtx, {
      language: 'js',
      content: '1',
      maxCodeBytes: 100,
      session: fakeSession,
    })
    expect(s1.runOutput.exit_code).toBe(0)
    expect(resolveSession).toHaveBeenCalledWith(expect.objectContaining({ workdir: '/session-cwd' }))
    const s2 = await executeCourseLabCode(sessionCtx, {
      language: 'js',
      content: '1',
      maxCodeBytes: 100,
    })
    expect(s2.runOutput.exit_code).toBe(0)
  })
})

describe('command', () => {
  it('handles instant launch and attachment-only launch cleanly', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(MemoryTestSessionDataService)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CommandRuntime)
    await ctx.plugin(CourseService)

    const data = await ctx.sessionData.create(SessionId('cmd-cov'), {})
    const session = (ctx.sessions as SessionStore).prepare(data, { mode: 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)
    const stub = makeStubAgent(ctx, session, 'idle')

    const courseCmd = ctx.commands.find(stub.agent, 'course')
    expect(courseCmd).toBeDefined()
    const res = await courseCmd!.handler({
      agent: stub.agent,
      rawInput: '--instant',
      attachments: [{ type: 'text', text: 'doc' }],
      signal: new AbortController().signal,
    } as never)
    expect(res.kind).toBe('success')
    expect(ctx.course.getState(session).phase).toBe('TEACHING')
  })
})
