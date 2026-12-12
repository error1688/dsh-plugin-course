// @vitest-environment jsdom
/**
 * Client lifecycle tests for `mountCourse(ctx, contribution)`:
 * - mounts the `course` Typert Remote and withdraws everything on disposal (or UI failure);
 * - registers `/course` command (`ctx.commandUi.register`), tab type/body/title, and Q&A conversation child slot;
 * - refreshes projections on already-retained Sessions when hot-enabled;
 * - watches the on-screen Session's `'course'` projection and auto-opens `course-stage` once on entering `PLANNING`/`TEACHING`.
 */

import { createElement } from 'react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { CommandContribution } from '@deepseek-ai/dsh-client-ui-commands/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { COURSE_STAGE_ID, COURSE_STAGE_KIND } from '../src/client/course-tab-definition.ts'
import { en, type CourseLocaleKey } from '../src/client/locales.ts'
import { inject, isCourseAutoOpenPhase, mountCourse, observeCourseAutoOpen } from '../src/client/mount.ts'
import { COURSE_QA_CONVERSATION_SLOT, type CourseStageTabInjected } from '../src/client/qa-live-session.ts'
import { CourseStageTabTitle } from '../src/client/stage/CourseSlotViews.tsx'
import type { CourseState } from '../src/types.ts'

afterEach(cleanup)

const contribution: TypertRemoteContribution = {
  package: '@deepseek-ai/dsh-course',
  descriptors: [],
}

const tEn = (key: CourseLocaleKey): string => en[key]

function installMountingRemote(ctx: Context, namespaces: Record<string, object>): {
  readonly mounted: ReturnType<typeof vi.fn>
  readonly unmounted: ReturnType<typeof vi.fn<() => Promise<void>>>
} {
  const mounted = vi.fn()
  const unmounted = vi.fn<() => Promise<void>>(async () => {})
  const remoteObj: Record<string, unknown> = {
    ...namespaces,
    $mount: (value?: TypertRemoteContribution) => {
      mounted(value)
      return Promise.resolve(unmounted)
    },
  }
  ctx.provide('remote', remoteObj as never)
  for (const [name, ns] of Object.entries(namespaces)) {
    ctx.provide(`remote.${name}` as never, ns as never)
  }
  return { mounted, unmounted }
}

describe('mountCourse, /course command, hot-enable projection refresh, and tab title', () => {
  it('mounts Remote, registers /course + slots + title, refreshes retained sessions, wires actions, and disposes cleanly', async () => {
    expect(inject).toEqual(expect.arrayContaining([
      'remote', 'slots', 'locale', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'commandUi', 'uiConversation', 'theme',
    ]))

    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    const courseRemoteStub = {
      startCourse: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'IDLE', nextPhase: 'PLANNING', eventType: 'course/start_planning' } })),
      abortCourse: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING', nextPhase: 'IDLE', eventType: 'course/abort' } })),
      raiseHand: vi.fn(async () => ({ ok: true as const, value: { qaSessionId: SessionId('qa-1'), phase: 'PAUSED_QA', serializedContext: 'ctx' } })),
      resumeFromQa: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'PAUSED_QA', nextPhase: 'TEACHING', eventType: 'course/qa_resumed' } })),
      submitCheckpoint: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'CHECKPOINT', nextPhase: 'TEACHING', eventType: 'course/checkpoint_response' } })),
      skipCheckpoint: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'CHECKPOINT', nextPhase: 'TEACHING', eventType: 'course/checkpoint_response' } })),
    }
    const remote = installMountingRemote(ctx, { course: courseRemoteStub })

    const slotRecords = new Map<string, {
      name: string
      key?: string
      children?: Record<string, unknown>
      inject?: (id: SessionId) => object
    }>()
    ctx.provide('slots', {
      inject: (_name: string, register: () => () => void) => ctx.effect(register),
      register: (options: { name: string; key?: string; children?: Record<string, unknown>; inject?: (id: SessionId) => object }) => {
        slotRecords.set(options.name, options)
        return () => { slotRecords.delete(options.name) }
      },
    } as never)

    const unregisterLocale = vi.fn()
    ctx.provide('locale', { register: () => unregisterLocale, bind: () => (key: string) => key } as never)

    const byId = {
      held: { id: SessionId('held'), retainedBy: { mainView: 1 } },
      listed: { id: SessionId('listed'), retainedBy: {} },
      failing: { id: SessionId('failing'), retainedBy: { mainView: 1 } },
    }
    const listStore = createSnapshotStore({ ids: Object.keys(byId), byId, projectionsBySession: {} })
    const refreshProjections = vi.fn((id: string) =>
      id === 'failing' ? Promise.reject(new Error('offline')) : Promise.resolve())
    ctx.provide('sessions', {
      list: listStore,
      refreshProjections,
      binding: () => undefined,
      retain: vi.fn(),
    } as never)
    ctx.provide('uiConversation', { binding: vi.fn() } as never)
    ctx.provide('theme', {} as never)

    let tabDefinition: { id: string; kind: string; title: () => string } | undefined
    const unregisterTabs = vi.fn()
    ctx.provide('sidebarRightTabs', {
      register: (value: typeof tabDefinition) => { tabDefinition = value; return unregisterTabs },
    } as never)

    const mountedStore = createSnapshotStore<SessionId | undefined>(SessionId('held'))
    const openTabIn = vi.fn()
    ctx.provide('sidebarRight', { mounted: mountedStore, openTabIn } as never)

    let command: CommandContribution | undefined
    const unregisterCommand = vi.fn()
    ctx.provide('commandUi', {
      register: (value: CommandContribution) => { command = value; return unregisterCommand },
    } as never)

    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})

    const fiber = ctx.plugin({
      inject: [...inject],
      apply: (child: Context) => mountCourse(child, contribution),
    })
    await fiber.await()

    // 1. Remote mounted and hot-enable refreshProjections ran only for retained sessions
    expect(remote.mounted).toHaveBeenCalledExactlyOnceWith(contribution)
    expect(refreshProjections.mock.calls.map(([id]) => id)).toEqual(['held', 'failing'])
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('reading the projections of "failing" failed: Error: offline'))
    })

    // 2. /course command opens course-stage tab for invoking session
    expect(command!.name).toBe('course')
    expect(command!.label?.()).toBe('command.course')
    expect(command!.description?.()).toBe('command.courseDescription')
    expect(command!.available({ sessionId: SessionId('held') })).toBe(true)
    expect(command!.ui.kind).toBe('action')
    if (command!.ui.kind === 'action') {
      command!.ui.run({ sessionId: SessionId('held') })
    }
    expect(openTabIn).toHaveBeenCalledExactlyOnceWith(SessionId('held'), COURSE_STAGE_KIND)

    // 3. Slots and tab definition registered
    expect(tabDefinition!.id).toBe(COURSE_STAGE_ID)
    expect(tabDefinition!.kind).toBe(COURSE_STAGE_KIND)
    expect(slotRecords.has('sidebar.right.pane.tab')).toBe(true)
    expect(slotRecords.get('sidebar.right.pane.tab')!.children).toEqual({
      [COURSE_QA_CONVERSATION_SLOT]: { kind: 'single', scope: 'session' },
    })
    expect(slotRecords.has(COURSE_QA_CONVERSATION_SLOT)).toBe(true)
    expect(slotRecords.has('sidebar.right.pane.tab.title')).toBe(true)

    // 4. Injected CourseStageRemoteActions forward cleanly with bound sessionId
    const injected = slotRecords.get('sidebar.right.pane.tab')!.inject!(SessionId('held')) as CourseStageTabInjected
    await injected.courseActions.raiseHand({ anchor: { pane: 'math', refId: 'step-1' }, audioOffsetMs: 120 })
    expect(courseRemoteStub.raiseHand).toHaveBeenCalledWith(
      { sessionId: SessionId('held'), anchor: { pane: 'math', refId: 'step-1' }, audioOffsetMs: 120 },
      undefined,
    )
    await injected.courseActions.resumeFromQa(SessionId('qa-1'), 'Key takeaway')
    expect(courseRemoteStub.resumeFromQa).toHaveBeenCalledWith({
      sessionId: SessionId('held'),
      qaSessionId: SessionId('qa-1'),
      summaryNote: 'Key takeaway',
    })
    await injected.courseActions.submitCheckpoint('cp-1', 'B', 420)
    expect(courseRemoteStub.submitCheckpoint).toHaveBeenCalledWith({
      sessionId: SessionId('held'),
      checkpointId: 'cp-1',
      answer: 'B',
      elapsedMs: 420,
    })
    await injected.courseActions.skipCheckpoint('cp-1')
    expect(courseRemoteStub.skipCheckpoint).toHaveBeenCalledWith({
      sessionId: SessionId('held'),
      checkpointId: 'cp-1',
    })

    // 5. Disposing withdraws every registration and unmounts the Remote
    await fiber.dispose()
    expect(slotRecords.size).toBe(0)
    expect(unregisterTabs).toHaveBeenCalledOnce()
    expect(unregisterCommand).toHaveBeenCalledOnce()
    expect(unregisterLocale).toHaveBeenCalledOnce()
    expect(remote.unmounted).toHaveBeenCalledOnce()
  })

  it('withdraws the Remote when UI registration fails', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    const remote = installMountingRemote(ctx, { course: {} })
    ctx.provide('locale', { register: () => { throw new Error('no dictionaries') }, bind: () => (key: string) => key } as never)
    for (const name of ['slots', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'commandUi', 'uiConversation', 'theme']) {
      ctx.provide(name, {} as never)
    }
    const fiber = ctx.plugin({
      inject: [...inject],
      apply: (child: Context) => mountCourse(child, contribution),
    })
    await expect(fiber.await()).rejects.toThrow('no dictionaries')
    expect(remote.unmounted).toHaveBeenCalledOnce()
  })

  it('auto-opens course-stage tab once on first entry to PLANNING/TEACHING and resets latch after IDLE', () => {
    expect(isCourseAutoOpenPhase('PLANNING')).toBe(true)
    expect(isCourseAutoOpenPhase('TEACHING')).toBe(true)
    expect(isCourseAutoOpenPhase('IDLE')).toBe(false)
    expect(isCourseAutoOpenPhase('CHECKPOINT')).toBe(false)

    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    const s1 = SessionId('sess-1')
    const s2 = SessionId('sess-2')
    const s1Course = createSnapshotStore<Partial<CourseState> | undefined>({ phase: 'IDLE' })
    const listStore = createSnapshotStore({
      ids: [s1, s2],
      byId: {},
      projectionsBySession: {
        [s2]: { values: { course: { phase: 'TEACHING' } }, state: 'ready', error: null },
      },
    })
    const mountedStore = createSnapshotStore<SessionId | undefined>(s1)
    const openTabIn = vi.fn()

    ctx.provide('sessions', {
      list: listStore,
      binding: (id: SessionId) => id === s1
        ? { session: { projections: { faceOf: () => s1Course } } }
        : undefined,
    } as never)
    ctx.provide('sidebarRight', { mounted: mountedStore, openTabIn } as never)

    const stop = observeCourseAutoOpen(ctx)
    expect(openTabIn).not.toHaveBeenCalled()

    // First entry into PLANNING opens course-stage once
    s1Course.set({ phase: 'PLANNING' })
    expect(openTabIn).toHaveBeenCalledTimes(1)
    expect(openTabIn).toHaveBeenLastCalledWith(s1, COURSE_STAGE_KIND)

    // Subsequent transitions within the same course run do NOT re-open
    s1Course.set({ phase: 'TEACHING' })
    s1Course.set({ phase: 'CHECKPOINT' })
    s1Course.set({ phase: 'TEACHING' })
    expect(openTabIn).toHaveBeenCalledTimes(1)

    // Returning to IDLE resets the latch so a new course opens again
    s1Course.set({ phase: 'IDLE' })
    s1Course.set({ phase: 'TEACHING' })
    expect(openTabIn).toHaveBeenCalledTimes(2)

    // Switching mounted session to s2 (already TEACHING in list projections) opens for s2 once
    mountedStore.set(s2)
    expect(openTabIn).toHaveBeenCalledTimes(3)
    expect(openTabIn).toHaveBeenLastCalledWith(s2, COURSE_STAGE_KIND)

    stop()
    s1Course.set({ phase: 'IDLE' })
    s1Course.set({ phase: 'PLANNING' })
    mountedStore.set(s1)
    expect(openTabIn).toHaveBeenCalledTimes(3)
  })

  it('renders live course title in CourseStageTabTitle and falls back to localized tab title when IDLE', () => {
    const view = render(
      createElement(CourseStageTabTitle, {
        useProjection: () => ({ phase: 'TEACHING', outline: { title: 'Pendulum Physics' }, planningTopic: null }),
        t: tEn,
      } as never),
    )
    expect(view.container.textContent).toBe('Pendulum Physics')

    view.rerender(
      createElement(CourseStageTabTitle, {
        useProjection: () => ({ phase: 'PLANNING', outline: null, planningTopic: 'Fourier Series' }),
        t: tEn,
      } as never),
    )
    expect(view.container.textContent).toBe('Fourier Series')

    view.rerender(
      createElement(CourseStageTabTitle, {
        useProjection: () => ({ phase: 'IDLE', outline: null, planningTopic: null }),
        t: tEn,
      } as never),
    )
    expect(view.container.textContent).toBe(en['tab.title'])
  })

  it('loads src/client/index.ts through its generated Remote contribution', async () => {
    vi.doMock('@deepseek-ai/dsh-course/remote', () => ({ default: contribution }))
    onTestFinished(() => { vi.doUnmock('@deepseek-ai/dsh-course/remote') })

    const browser = await import('../src/client/index.ts')
    expect(browser.inject).toEqual(inject)

    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    const remote = installMountingRemote(ctx, { course: {} })
    ctx.provide('slots', { inject: (_name: string, register: () => () => void) => ctx.effect(register), register: () => () => {} } as never)
    ctx.provide('locale', { register: () => () => {}, bind: () => (key: string) => key } as never)
    ctx.provide('sessions', { list: createSnapshotStore({ ids: [], byId: {}, projectionsBySession: {} }), binding: () => undefined } as never)
    for (const name of ['sidebarRightTabs', 'commandUi']) {
      ctx.provide(name, { register: () => () => {} } as never)
    }
    ctx.provide('sidebarRight', { mounted: createSnapshotStore(undefined), openTabIn: vi.fn() } as never)
    ctx.provide('uiConversation', {} as never)
    ctx.provide('theme', {} as never)

    const fiber = ctx.plugin({ inject: [...browser.inject], apply: browser.apply })
    await fiber.await()
    expect(remote.mounted).toHaveBeenCalledExactlyOnceWith(contribution)
    await fiber.dispose()
    expect(remote.unmounted).toHaveBeenCalledOnce()
  })
})
