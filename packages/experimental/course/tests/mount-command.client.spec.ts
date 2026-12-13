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
import type { CommandDecoration } from '@deepseek-ai/dsh-client-ui-commands/client'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { COURSE_STAGE_ID, COURSE_STAGE_KIND } from '../src/client/course-tab-definition.ts'
import { en, type CourseLocaleKey } from '../src/client/locales.ts'
import {
  COURSE_OPEN_STAGE_SHORTCUT_ID,
  inject,
  isCourseAutoOpenPhase,
  mountCourse,
  observeCourseAutoOpen,
} from '../src/client/mount.ts'
import { COURSE_QA_CONVERSATION_SLOT, type CourseStageTabInjected } from '../src/client/qa-live-session.ts'
import { CourseStageTabTitle } from '../src/client/stage/CourseSlotViews.tsx'
import {
  COURSE_CLIENT_TOOL_NAMES,
  type CourseInputDockInjected,
  type CourseSelectionActionInjected,
  type CourseToolCardInjected,
} from '../src/client/stage/CourseWorkspaceViews.tsx'
import type { CourseState } from '../src/types.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.ts'

installJsdomResizeObserverFallback()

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

    interface SlotRegOption {
      name: string
      key?: string
      id?: string
      children?: Record<string, unknown>
      inject?: (id: SessionId) => object
    }
    const slotRecords = new Map<string, SlotRegOption>()
    ctx.provide('slots', {
      inject: (_name: string, register: () => () => void) => ctx.effect(register),
      register: (options: SlotRegOption) => {
        const slotKey = options.key ?? options.id
        const mapKey = slotKey === undefined ? options.name : `${options.name}:${slotKey}`
        slotRecords.set(mapKey, options)
        return () => { slotRecords.delete(mapKey) }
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
    let fullscreenState = false
    const enterFullscreen = vi.fn(() => { fullscreenState = true })
    const exitFullscreen = vi.fn(() => { fullscreenState = false })
    const floatTab = vi.fn()
    const dockPane = vi.fn()
    let commandTargetValue: { readonly sessionId: SessionId } | undefined = { sessionId: SessionId('held') }
    ctx.provide('sidebarRight', {
      mounted: mountedStore,
      openTabIn,
      isFullscreen: () => fullscreenState,
      enterFullscreen,
      exitFullscreen,
      float: floatTab,
      dock: dockPane,
      commandTarget: () => commandTargetValue,
    } as never)

    let commandDecoration: CommandDecoration | undefined
    const unregisterCommand = vi.fn()
    ctx.provide('commandUi', {
      decorate: (value: CommandDecoration) => { commandDecoration = value; return unregisterCommand },
    } as never)

    interface ShortcutReg {
      readonly id: string
      readonly label: () => string
      readonly defaults: Record<string, unknown>
      readonly resolve: (args: { target: Element | null }) => { status: 'blocked'; reason: string } | { status: 'handled'; run: () => void }
    }
    let registeredShortcut: ShortcutReg | undefined
    const unregisterShortcut = vi.fn()
    ctx.provide('shortcuts' as never, {
      register: (def: ShortcutReg) => { registeredShortcut = def; return unregisterShortcut },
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

    // 2. /course command decoration opens course-stage tab for invoking session,
    //    and `command/executed` opens the stage on Host `/course <topic>` success only.
    expect(commandDecoration!.name).toBe('course')
    expect(commandDecoration!.available({ sessionId: SessionId('held') })).toBe(true)
    expect(commandDecoration!.ui.kind).toBe('action')
    if (commandDecoration!.ui.kind === 'action') {
      commandDecoration!.ui.run({ sessionId: SessionId('held') })
    }
    expect(openTabIn).toHaveBeenCalledTimes(1)
    expect(openTabIn).toHaveBeenLastCalledWith(SessionId('held'), COURSE_STAGE_KIND)

    ctx.emit('command/executed' as never, SessionId('held'), 'other', { kind: 'success', text: 'ok' })
    ctx.emit('command/executed' as never, SessionId('held'), 'course', { kind: 'error', text: 'busy' })
    expect(openTabIn).toHaveBeenCalledTimes(1)
    ctx.emit('command/executed' as never, SessionId('held'), 'course', { kind: 'success', text: 'started' })
    expect(openTabIn).toHaveBeenCalledTimes(2)
    expect(openTabIn).toHaveBeenLastCalledWith(SessionId('held'), COURSE_STAGE_KIND)

    // 2b. Optional global shortcut registration (web:linux intentionally omitted)
    expect(registeredShortcut?.id).toBe(COURSE_OPEN_STAGE_SHORTCUT_ID)
    expect(registeredShortcut?.label()).toBe('stage.shortcutOpenStage')
    expect(registeredShortcut?.defaults).not.toHaveProperty('web:linux')
    commandTargetValue = undefined
    expect(registeredShortcut?.resolve({ target: null })).toEqual({ status: 'blocked', reason: 'stage.shortcutNoSession' })
    commandTargetValue = { sessionId: SessionId('held') }
    const handledShortcut = registeredShortcut?.resolve({ target: null })
    expect(handledShortcut?.status).toBe('handled')
    if (handledShortcut?.status === 'handled') handledShortcut.run()
    expect(openTabIn).toHaveBeenCalledTimes(3)

    // 3. Slots, workspace integrations, and tab definition registered
    expect(tabDefinition!.id).toBe(COURSE_STAGE_ID)
    expect(tabDefinition!.kind).toBe(COURSE_STAGE_KIND)
    const tabBodySlot = slotRecords.get(`sidebar.right.pane.tab:${COURSE_STAGE_ID}`)!
    expect(tabBodySlot).toBeDefined()
    expect(tabBodySlot.children).toEqual({
      [COURSE_QA_CONVERSATION_SLOT]: { kind: 'single', scope: 'session' },
    })
    expect(slotRecords.has(COURSE_QA_CONVERSATION_SLOT)).toBe(true)
    expect(slotRecords.has(`sidebar.right.pane.tab.title:${COURSE_STAGE_ID}`)).toBe(true)
    for (const toolName of COURSE_CLIENT_TOOL_NAMES) {
      expect(slotRecords.has(`tool.call.toolview:${toolName}`)).toBe(true)
    }
    expect(slotRecords.has('conversation.input.dock:course')).toBe(true)
    expect(slotRecords.has('conversation.chat.selection-actions:course.selection')).toBe(true)

    // 3b. Exercise injected workspace slot callbacks (toolview, input dock visibility, selection action)
    const toolViewInjected = slotRecords.get('tool.call.toolview:speak_beat')!.inject!(SessionId('held')) as CourseToolCardInjected
    toolViewInjected.openStage({ beatId: 'b2', pane: 'code' })
    expect(openTabIn).toHaveBeenLastCalledWith(SessionId('held'), COURSE_STAGE_KIND, { params: { beatId: 'b2', pane: 'code' } })
    toolViewInjected.openStage()
    expect(openTabIn).toHaveBeenLastCalledWith(SessionId('held'), COURSE_STAGE_KIND, undefined)

    const dockInjected = slotRecords.get('conversation.input.dock:course')!.inject!(SessionId('held')) as CourseInputDockInjected
    expect(dockInjected.hooks.stageVisible.getSnapshot().has(SessionId('held'))).toBe(false)
    dockInjected.openStage()
    expect(openTabIn).toHaveBeenLastCalledWith(SessionId('held'), COURSE_STAGE_KIND)

    const selInjected = slotRecords.get('conversation.chat.selection-actions:course.selection')!.inject!(SessionId('held')) as CourseSelectionActionInjected
    selInjected.teachSelectionOnStage(SessionId('held'), 'Selected concept')
    expect(openTabIn).toHaveBeenLastCalledWith(SessionId('held'), COURSE_STAGE_KIND, {
      params: { pendingSelectionExcerpt: 'Selected concept' },
    })

    // 4. Injected CourseStageRemoteActions & presentation controls forward cleanly with bound sessionId
    const injected = tabBodySlot.inject!(SessionId('held')) as CourseStageTabInjected
    injected.onStageVisibilityChange?.(true)
    expect(dockInjected.hooks.stageVisible.getSnapshot().has(SessionId('held'))).toBe(true)
    injected.onStageVisibilityChange?.(true)
    injected.onStageVisibilityChange?.(false)
    expect(dockInjected.hooks.stageVisible.getSnapshot().has(SessionId('held'))).toBe(false)

    injected.toggleFullscreen?.()
    expect(enterFullscreen).toHaveBeenCalledOnce()
    injected.toggleFullscreen?.()
    expect(exitFullscreen).toHaveBeenCalledOnce()
    injected.toggleFloat?.('tab-1' as TabId, 'pane-1' as PaneId, false)
    expect(floatTab).toHaveBeenCalledWith('tab-1')
    injected.toggleFloat?.('tab-1' as TabId, 'pane-1' as PaneId, true)
    expect(dockPane).toHaveBeenCalledWith('pane-1')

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
    expect(unregisterShortcut).toHaveBeenCalledOnce()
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

    // Completing a course to COMPLETED also resets the latch so starting a subsequent lesson opens again
    s1Course.set({ phase: 'COMPLETED' })
    s1Course.set({ phase: 'PLANNING' })
    expect(openTabIn).toHaveBeenCalledTimes(3)

    // Switching mounted session to s2 (already TEACHING in list projections) opens for s2 once
    mountedStore.set(s2)
    expect(openTabIn).toHaveBeenCalledTimes(4)
    expect(openTabIn).toHaveBeenLastCalledWith(s2, COURSE_STAGE_KIND)

    stop()
    s1Course.set({ phase: 'IDLE' })
    s1Course.set({ phase: 'PLANNING' })
    mountedStore.set(s1)
    expect(openTabIn).toHaveBeenCalledTimes(4)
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
    ctx.provide('sidebarRightTabs', { register: () => () => {} } as never)
    ctx.provide('commandUi', { decorate: () => () => {} } as never)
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
