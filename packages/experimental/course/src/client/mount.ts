/**
 * Client-side lifecycle wiring for `@deepseek-ai/dsh-course`:
 * mounts the generated `course` Typert Remote, registers locale dictionaries,
 * decorates the Host `/course [topic]` command and listens to `command/executed`,
 * registers the `course-stage` right-Sidebar tab type/body/title, embedded Q&A
 * Conversation child slot, `tool.call.toolview` cards, `conversation.input.dock`,
 * `conversation.chat.selection-actions`, optional `ctx.shortcuts` binding,
 * refreshes projections on already-retained Sessions after hot-enable, and
 * auto-opens the `course-stage` tab the first time the active Session enters
 * `PLANNING` or `TEACHING`.
 * @module @deepseek-ai/dsh-course/client/mount
 */

import type { Context } from '@deepseek-ai/cordis'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-commands/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-message-quotes/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-course/remote'
import type {
  CourseBrainSnapshot,
  CoursePhase,
  CourseState,
  CourseSttStatus,
  CourseTtsStatus,
} from '../types.ts'
import { CourseAudioPreferencesStore } from './audio/audio-preferences.ts'
import {
  LEARNING_HUB_PANEL_ID,
  LearningHubDueBadge,
  LearningHubIcon,
  LearningHubPage,
  type LearningHubBadgeInjected,
  type LearningHubPageInjected,
} from './hub/LearningHub.tsx'
import {
  COURSE_STAGE_ID,
  COURSE_STAGE_KIND,
  courseStageTabDefinition,
  type CourseStageTabParams,
} from './course-tab-definition.ts'
import { CourseAudioOutput } from './audio/pcm-stream-player.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import {
  COURSE_QA_CONVERSATION_SLOT,
  retainCourseQaSession,
  type CourseStageRemoteActions,
  type CourseStageTabInjected,
} from './qa-live-session.ts'
import { CourseBundleSettings, type CourseBundleSettingsInjected } from './stage/CourseBundleSettings.tsx'
import { CourseQaConversation, CourseStageTabTitle } from './stage/CourseSlotViews.tsx'
import { CourseStageTab } from './stage/CourseStageTab.tsx'
import {
  COURSE_CLIENT_TOOL_NAMES,
  CourseInputDock,
  CourseSelectionAction,
  CourseToolCard,
  type CourseInputDockInjected,
  type CourseSelectionActionInjected,
  type CourseToolCardInjected,
} from './stage/CourseWorkspaceViews.tsx'

/** Package name of the optional course bundle carrying plugin-manager settings. */
const COURSE_BUNDLE_PACKAGE = '@deepseek-ai/dsh-course-bundle'

/** Leave the conversation visible when auto-opening the sidebar would overtake a narrow window. */
const SIDEBAR_AUTO_OPEN_QUERY = '(width > 768px)'

function isWideEnoughForAutoOpen(): boolean {
  if (typeof globalThis.matchMedia !== 'function') return true
  return globalThis.matchMedia(SIDEBAR_AUTO_OPEN_QUERY).matches
}

/** Global keyboard shortcut identifier opening the interactive course stage. */
export const COURSE_OPEN_STAGE_SHORTCUT_ID = 'course.openStage' as ShortcutCommandId

/** Client services required by `@deepseek-ai/dsh-course`; the UI also waits for `remote:course`. */
export const inject = [
  'remote',
  'slots',
  'locale',
  'sessions',
  'sidebarRight',
  'sidebarRightTabs',
  'commandUi',
  'uiConversation',
  'theme',
]

/**
 * Whether a course phase triggers automatic opening of the right-Sidebar `course-stage` tab
 * on first entry during a course run.
 * @param phase - observed course phase for the on-screen Session.
 * @returns true for `PLANNING` and `TEACHING`.
 */
export function isCourseAutoOpenPhase(phase: CoursePhase | undefined): boolean {
  return phase === 'PLANNING' || phase === 'TEACHING'
}

function readCoursePhase(value: unknown): CoursePhase | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const phase = (value as Partial<CourseState>).phase
  switch (phase) {
    case 'IDLE':
    case 'PLANNING':
    case 'TEACHING':
    case 'PAUSED_QA':
    case 'CHECKPOINT':
    case 'COMPLETED':
      return phase
    default:
      return undefined
  }
}

function resolveSessionCoursePhase(ctx: Context, sessionId: SessionId): CoursePhase | undefined {
  const binding = typeof ctx.sessions.binding === 'function' ? ctx.sessions.binding(sessionId) : undefined
  const fromBinding = readCoursePhase(binding?.session.projections.faceOf('course').getSnapshot())
  if (fromBinding !== undefined) return fromBinding
  const fromList = ctx.sessions.list.getSnapshot().projectionsBySession[sessionId]?.values.course
  return readCoursePhase(fromList)
}

/**
 * Observe the currently mounted Session's `'course'` projection and automatically
 * open the right-Sidebar `course-stage` tab the first time that Session enters
 * `PLANNING` or `TEACHING`. Returning to `IDLE` resets the latch so a subsequent
 * course in the same Session auto-opens again.
 * @param ctx - Client Cordis context carrying `sessions` and `sidebarRight`.
 * @returns cleanup function detaching all observers.
 */
export function observeCourseAutoOpen(ctx: Context): () => void {
  const autoOpened = new Set<SessionId>()
  let watchedSessionId: SessionId | undefined
  let unsubscribeProjection: (() => void) | undefined

  const detachProjection = (): void => {
    unsubscribeProjection?.()
    unsubscribeProjection = undefined
    watchedSessionId = undefined
  }

  const evaluate = (sessionId: SessionId): void => {
    const phase = resolveSessionCoursePhase(ctx, sessionId)
    if (phase === 'IDLE' || phase === 'COMPLETED') {
      autoOpened.delete(sessionId)
      return
    }
    if (isCourseAutoOpenPhase(phase) && !autoOpened.has(sessionId)) {
      if (!isWideEnoughForAutoOpen()) return
      autoOpened.add(sessionId)
      ctx.sidebarRight.openTabIn(sessionId, COURSE_STAGE_KIND)
    }
  }

  const attachFor = (sessionId: SessionId | undefined): void => {
    if (sessionId === undefined) {
      detachProjection()
      return
    }
    if (watchedSessionId !== sessionId) {
      detachProjection()
      watchedSessionId = sessionId
    }
    if (unsubscribeProjection === undefined && typeof ctx.sessions.binding === 'function') {
      const binding = ctx.sessions.binding(sessionId)
      if (binding !== undefined) {
        const face = binding.session.projections.faceOf('course')
        unsubscribeProjection = face.subscribe(() => { evaluate(sessionId) })
      }
    }
    evaluate(sessionId)
  }

  const syncMounted = (): void => {
    attachFor(ctx.sidebarRight.mounted.getSnapshot())
  }

  const unsubscribeMounted = ctx.sidebarRight.mounted.subscribe(syncMounted)
  const unsubscribeList = ctx.sessions.list.subscribe(() => {
    const current = ctx.sidebarRight.mounted.getSnapshot()
    if (current !== undefined) attachFor(current)
  })
  syncMounted()

  return () => {
    unsubscribeMounted()
    unsubscribeList()
    detachProjection()
  }
}

function createCourseStageActions(
  ctx: Context,
  sessionId: SessionId,
  audioOutput: CourseAudioOutput,
): CourseStageRemoteActions {
  return {
    startCourse: (request) => {
      void audioOutput.unlock()
      return ctx.remote.course.startCourse({ sessionId, ...request })
    },
    abortCourse: reason => ctx.remote.course.abortCourse({ sessionId, reason }),
    raiseHand: (request, signal) => ctx.remote.course.raiseHand({ sessionId, ...request }, signal),
    resumeFromQa: (qaSessionId, summaryNote) => {
      void audioOutput.unlock()
      return ctx.remote.course.resumeFromQa({
        sessionId,
        qaSessionId,
        ...(summaryNote === undefined ? {} : { summaryNote }),
      })
    },
    submitCheckpoint: (checkpointId, answer, elapsedMs) => ctx.remote.course.submitCheckpoint({
      sessionId,
      checkpointId,
      answer,
      elapsedMs,
    }),
    skipCheckpoint: (checkpointId, reason) => ctx.remote.course.skipCheckpoint({
      sessionId,
      checkpointId,
      ...(reason === undefined ? {} : { reason }),
    }),
    ...(typeof ctx.remote.course.updateOutlineChapters === 'function'
      ? {
        updateOutlineChapters: (chapters, confirm) => ctx.remote.course.updateOutlineChapters({
          sessionId,
          chapters,
          ...(confirm === undefined ? {} : { confirm }),
        }),
      }
      : {}),
    ...(typeof ctx.remote.course.runLabCode === 'function'
      ? {
        runLabCode: (request, signal) => ctx.remote.course.runLabCode({
          sessionId,
          ...request,
        }, signal),
      }
      : {}),
    ...(typeof ctx.remote.course.submitLabWork === 'function'
      ? {
        submitLabWork: request => ctx.remote.course.submitLabWork({
          sessionId,
          ...request,
        }),
      }
      : {}),
    ...(typeof ctx.remote.course.submitWidgetAction === 'function'
      ? {
        submitWidgetAction: request => ctx.remote.course.submitWidgetAction({
          sessionId,
          ...request,
        }),
      }
      : {}),
    ...(typeof ctx.remote.course.synthesizeBeat === 'function'
      ? {
        synthesizeBeat: (request, signal) => ctx.remote.course.synthesizeBeat({
          sessionId,
          ...request,
        }, signal),
      }
      : {}),
    ...(typeof ctx.remote.course.setPedagogyMode === 'function'
      ? {
        setPedagogyMode: mode => ctx.remote.course.setPedagogyMode({ sessionId, mode }),
      }
      : {}),
    ...(typeof ctx.remote.course.steerCourse === 'function'
      ? {
        steerCourse: (signal, note) => ctx.remote.course.steerCourse({
          sessionId,
          signal,
          ...(note === undefined ? {} : { note }),
        }),
      }
      : {}),
    ...(typeof ctx.remote.course.exportCourse === 'function'
      ? {
        exportCourse: (format, language) => ctx.remote.course.exportCourse({
          sessionId,
          format,
          ...(language === undefined ? {} : { language }),
        }),
      }
      : {}),
    ...(typeof ctx.remote.course.transcribeVoice === 'function'
      ? {
        transcribeVoice: (request, signal) => ctx.remote.course.transcribeVoice(request, signal),
      }
      : {}),
    ...(typeof ctx.remote.course.getCoStudyStatus === 'function'
      ? {
        getCoStudyStatus: () => ctx.remote.course.getCoStudyStatus({ sessionId }),
      }
      : {}),
    ...(typeof ctx.remote.course.shareCoStudyClassroom === 'function'
      ? {
        shareCoStudyClassroom: title => ctx.remote.course.shareCoStudyClassroom({
          sessionId,
          ...(title === undefined ? {} : { title }),
        }),
      }
      : {}),
  }
}

/**
 * Shared reconnecting Remote stream mirror backed by `ctx.remote.$stream` when available,
 * falling back cleanly to a single cancellable stream in minimal unit-test stubs.
 */
function observeRemoteCourseStream<T>(
  ctx: Context,
  options: {
    readonly name: string
    readonly initial: T
    readonly open: (signal: AbortSignal) => AsyncIterable<T> & { dispose?(): void }
    readonly onDownValue?: T | undefined
  },
): {
  readonly state: ObservableSnapshot<T>
  readonly dispose: () => Promise<void>
} {
  const store = createSnapshotStore<T>(options.initial)
  const onDown = () => {
    if (options.onDownValue !== undefined) {
      store.set(options.onDownValue)
    }
  }

  if (typeof ctx.remote.$stream === 'function') {
    const stream = ctx.remote.$stream<T>({
      name: options.name,
      open: options.open,
      ended: () => new RemoteStreamCarrierError(`${options.name} stream ended`),
      carrierFailed: onDown,
    })
    const following = (async () => {
      for await (const item of stream) {
        store.set(item.value)
        item.accept()
      }
    })().catch(onDown)
    return {
      state: store,
      dispose: async () => {
        await stream.dispose()
        await following
      },
    }
  }

  const abort = new AbortController()
  let handle: { dispose?(): void } | undefined
  const following = (async () => {
    try {
      const stream = options.open(abort.signal)
      handle = stream
      for await (const value of stream) {
        if (abort.signal.aborted) break
        store.set(value)
      }
    } catch (_streamErr) {
      // Stream error or cancellation falls back safely until next connection.
      if (!abort.signal.aborted) onDown()
    }
  })()
  return {
    state: store,
    dispose: async () => {
      abort.abort()
      try {
        handle?.dispose?.()
      } catch (_disposeErr) {
        // Ignore already-closed stream handle on plugin teardown.
      }
      await following
    },
  }
}

/**
 * Mirror Host `course.followTtsStatus` into a reconnecting observable snapshot store
 * (mirrors `packages/experimental/client-ui-read-aloud/src/client/status.ts`).
 * Falls back cleanly to `{ state: 'unavailable' }` if the stream drops or is absent.
 * @param ctx - Client Cordis context owning `remote.course`.
 * @returns observable status store and async disposer joining the stream.
 */
export function observeCourseTtsStatus(ctx: Context): {
  readonly state: ObservableSnapshot<CourseTtsStatus>
  readonly dispose: () => Promise<void>
} {
  const initial: CourseTtsStatus = { state: 'unavailable' }
  if (typeof ctx.remote.course.followTtsStatus !== 'function') {
    return { state: createSnapshotStore<CourseTtsStatus>(initial), dispose: () => Promise.resolve() }
  }
  return observeRemoteCourseStream<CourseTtsStatus>(ctx, {
    name: 'Course TTS status',
    initial,
    open: signal => ctx.remote.course.followTtsStatus(signal),
    onDownValue: { state: 'unavailable' },
  })
}

/**
 * Mirror Host `course.followSttStatus` into a reconnecting observable snapshot store.
 * Falls back cleanly to `{ available: false, languages: [] }` if the stream drops or is absent.
 * @param ctx - Client Cordis context owning `remote.course`.
 * @returns observable STT status store and async disposer joining the stream.
 */
export function observeCourseSttStatus(ctx: Context): {
  readonly state: ObservableSnapshot<CourseSttStatus>
  readonly dispose: () => Promise<void>
} {
  const initial: CourseSttStatus = { available: false, languages: [] }
  if (typeof ctx.remote.course.followSttStatus !== 'function') {
    return { state: createSnapshotStore<CourseSttStatus>(initial), dispose: () => Promise.resolve() }
  }
  return observeRemoteCourseStream<CourseSttStatus>(ctx, {
    name: 'Course STT status',
    initial,
    open: signal => ctx.remote.course.followSttStatus(signal),
    onDownValue: { available: false, languages: [] },
  })
}

/**
 * Mirror Host `course.followBrain` into a reconnecting observable store powering the
 * left-sidebar due-review badge and Learning Hub main panel.
 * @param ctx - Client Cordis context owning `remote.course`.
 * @returns observable brain store and async disposer joining the stream.
 */
export function observeCourseBrain(ctx: Context): {
  readonly state: ObservableSnapshot<CourseBrainSnapshot>
  readonly dispose: () => Promise<void>
} {
  const empty: CourseBrainSnapshot = {
    profile: {
      displayName: '',
      background: '',
      preferredLanguage: 'zh',
      defaultPedagogyMode: 'lecture',
      analogies: [],
      updatedAt: '',
    },
    masteryNodes: [],
    masteryEdges: [],
    courses: [],
    cards: [],
    dueCount: 0,
  }
  if (typeof ctx.remote.course.followBrain !== 'function') {
    return { state: createSnapshotStore<CourseBrainSnapshot>(empty), dispose: () => Promise.resolve() }
  }
  return observeRemoteCourseStream<CourseBrainSnapshot>(ctx, {
    name: 'Course brain snapshot',
    initial: empty,
    open: signal => ctx.remote.course.followBrain(signal),
  })
}

interface AccountSignInFace {
  open(): void
}

interface ContextWithAccountSignIn extends Context {
  readonly accountSignIn?: AccountSignInFace
}

function resolveAccountSignIn(ctx: Context): AccountSignInFace | undefined {
  const candidate = (ctx as ContextWithAccountSignIn).get('accountSignIn')
  if (candidate !== undefined && typeof candidate.open === 'function') {
    return candidate
  }
  return undefined
}

interface UiWorkspaceFace {
  openSession(target: SessionId): void
}

interface ContextWithUiWorkspace extends Context {
  readonly uiWorkspace?: UiWorkspaceFace
}

function resolveUiWorkspace(ctx: Context): UiWorkspaceFace | undefined {
  const candidate = (ctx as ContextWithUiWorkspace).get('uiWorkspace')
  if (candidate !== undefined && typeof candidate.openSession === 'function') {
    return candidate
  }
  return undefined
}

function createCourseStageTabInjected(
  ctx: Context,
  sessionId: SessionId,
  audioOutput: CourseAudioOutput,
  audioPreferences: CourseAudioPreferencesStore,
  brain: ObservableSnapshot<CourseBrainSnapshot>,
  ttsStatus: ObservableSnapshot<CourseTtsStatus>,
  sttStatus: ObservableSnapshot<CourseSttStatus>,
  accountSignInAvailable: ObservableSnapshot<boolean>,
  setStageVisibility: (sessionId: SessionId, visible: boolean) => void,
): CourseStageTabInjected {
  return {
    sessionId,
    courseActions: createCourseStageActions(ctx, sessionId, audioOutput),
    retainQaSession: (qaSessionId, signal) => retainCourseQaSession(
      ctx.sessions,
      ctx.uiConversation,
      qaSessionId,
      signal,
    ),
    brain,
    audioOutput,
    audioPreferences,
    ttsStatus,
    sttStatus,
    accountSignInAvailable,
    openAccountSignIn: () => {
      resolveAccountSignIn(ctx)?.open()
    },
    toggleFullscreen: () => {
      if (ctx.sidebarRight.isFullscreen()) {
        ctx.sidebarRight.exitFullscreen()
      } else {
        ctx.sidebarRight.enterFullscreen()
      }
    },
    toggleFloat: (tabId, paneId, isFloating) => {
      if (isFloating) {
        ctx.sidebarRight.dock(paneId)
      } else {
        ctx.sidebarRight.float(tabId)
      }
    },
    onStageVisibilityChange: (visible) => {
      setStageVisibility(sessionId, visible)
    },
    openDocumentResource: (uri) => {
      const normalized = uri.startsWith('dsh-resource://')
        ? uri
        : `dsh-resource://file/session/${encodeURIComponent(sessionId)}/${uri.replace(/^\/+/u, '').split('/').map(encodeURIComponent).join('/')}`
      try {
        ctx.sidebarRight.openResourceIn(sessionId, normalized)
      } catch (_openErr) {
        // Document preview tab type may not be mounted in minimal standalone profiles.
      }
    },
    openWebInBrowser: (url) => {
      try {
        ctx.sidebarRight.openTabIn(sessionId, 'browser')
      } catch (_browserErr) {
        if (typeof globalThis.open === 'function') {
          globalThis.open(url, '_blank', 'noopener,noreferrer')
        }
      }
    },
    openTerminal: () => {
      try {
        ctx.sidebarRight.openTabIn(sessionId, 'terminal')
      } catch (_termErr) {
        // Terminal sidebar tab type may not be mounted in browser-only profiles.
      }
    },
  }
}

/**
 * Mount the generated `course` Remote, then register the locale dictionaries,
 * `/course` command, right-Sidebar tab type/body/title, embedded Q&A Conversation
 * slot, hot-enable projection refreshes, and `PLANNING`/`TEACHING` auto-open watcher.
 * Follows `mountSidechat`: withdraws the UI before unmounting the Remote, and
 * rolls back the Remote if UI registration fails.
 * @param ctx - Client root Cordis context.
 * @param contribution - generated `course` Remote definitions from `@deepseek-ai/dsh-course/remote`.
 * @returns disposer that tears down the UI and then unmounts the Remote.
 */
export async function mountCourse(
  ctx: Context,
  contribution: TypertRemoteContribution,
): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote:course', ...inject.slice(1)], registerUi)
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await disposeRemote()
    throw error
  }
  return async () => {
    await ui.dispose()
    await disposeRemote()
  }
}

function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'dsh-course: dictionaries')
  const t = ctx.locale.bind(NS)

  const audioOutput = new CourseAudioOutput()
  ctx.effect(() => () => { audioOutput.dispose() }, 'dsh-course: audio output')

  const audioPreferences = new CourseAudioPreferencesStore()

  const ttsStatus = observeCourseTtsStatus(ctx)
  ctx.effect(() => () => ttsStatus.dispose(), 'dsh-course: tts status stream')

  const sttStatus = observeCourseSttStatus(ctx)
  ctx.effect(() => () => sttStatus.dispose(), 'dsh-course: stt status stream')

  const brainStream = observeCourseBrain(ctx)
  ctx.effect(() => () => brainStream.dispose(), 'dsh-course: brain status stream')

  // Mirror `client-ui-read-aloud/src/client/mount.ts`: observe optional `accountSignIn`
  // presence without requiring it as a hard plugin dependency.
  const accountSignInAvailable = createSnapshotStore(false)
  ctx.inject(['accountSignIn'], (scope: Context) => {
    scope.effect(() => {
      accountSignInAvailable.set(true)
      return () => { accountSignInAvailable.set(false) }
    }, 'dsh-course: account sign-in presence')
  })

  const visibleStageSessions = createSnapshotStore<ReadonlySet<SessionId>>(new Set())
  const setStageVisibility = (sessionId: SessionId, visible: boolean): void => {
    const prev = visibleStageSessions.getSnapshot()
    if (visible === prev.has(sessionId)) return
    const next = new Set(prev)
    if (visible) next.add(sessionId)
    else next.delete(sessionId)
    visibleStageSessions.set(next)
  }
  ctx.effect(() => () => { visibleStageSessions.set(new Set()) }, 'dsh-course: stage visibility')

  // Host `/course [topic]` accepts attachments (`input.attachments: true`), so do not
  // register a client `kind: 'action'` decoration that would swallow bare `/course` +
  // attachment submissions before they reach the Host. Reveal the stage on success.
  ctx.on('command/executed', (sessionId, name, result) => {
    if (name !== 'course' || result.kind !== 'success') return
    void audioOutput.unlock()
    ctx.sidebarRight.openTabIn(sessionId, COURSE_STAGE_KIND)
  })

  const defaultOpenShortcut = { code: 'KeyC', modifiers: ['primary', 'alt'] } as const
  ctx.inject(['shortcuts'], (scope: Context) => {
    scope.effect(() => scope.shortcuts.register({
      id: COURSE_OPEN_STAGE_SHORTCUT_ID,
      label: () => t('stage.shortcutOpenStage'),
      aliases: ['course', 'interactive course', 'stage'],
      regions: ['page', 'editable', 'terminal'],
      modals: [],
      // `dsh-client-shortcuts` restricts `web:linux` defaults to its three-combination browser set, so Linux Web leaves it unbound.
      defaults: {
        'desktop:macos': defaultOpenShortcut,
        'desktop:windows': defaultOpenShortcut,
        'desktop:linux': defaultOpenShortcut,
        'web:macos': defaultOpenShortcut,
        'web:windows': defaultOpenShortcut,
      },
      resolve: ({ target: element }) => {
        const target = ctx.sidebarRight.commandTarget(element)
        if (target === undefined) return { status: 'blocked', reason: t('stage.shortcutNoSession') }
        return {
          status: 'handled',
          run: () => {
            void audioOutput.unlock()
            ctx.sidebarRight.openTabIn(target.sessionId, COURSE_STAGE_KIND)
          },
        }
      },
    }), 'dsh-course: open stage shortcut')
  })

  ctx.effect(() => ctx.sidebarRightTabs.register(courseStageTabDefinition(t)), 'dsh-course: sidebar-right tab type')

  ctx.effect(
    () => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab',
      key: COURSE_STAGE_ID,
      locale: NS,
      children: { [COURSE_QA_CONVERSATION_SLOT]: { kind: 'single', scope: 'session' } },
      inject: (sessionId): CourseStageTabInjected => createCourseStageTabInjected(
        ctx,
        sessionId,
        audioOutput,
        audioPreferences,
        brainStream.state,
        ttsStatus.state,
        sttStatus.state,
        accountSignInAvailable,
        setStageVisibility,
      ),
    }, CourseStageTab)),
    'dsh-course: sidebar-right tab body',
  )

  ctx.effect(
    () => ctx.slots.inject(COURSE_QA_CONVERSATION_SLOT, () => ctx.slots.register({
      name: COURSE_QA_CONVERSATION_SLOT,
    }, CourseQaConversation)),
    'dsh-course: embedded Q&A conversation',
  )

  ctx.effect(
    () => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab.title',
      key: COURSE_STAGE_ID,
      locale: NS,
    }, CourseStageTabTitle)),
    'dsh-course: sidebar-right tab title',
  )

  for (const toolName of COURSE_CLIENT_TOOL_NAMES) {
    ctx.effect(
      () => ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
        name: 'tool.call.toolview',
        key: toolName,
        locale: NS,
        inject: (sessionId): CourseToolCardInjected => ({
          openStage: (params) => {
            void audioOutput.unlock()
            ctx.sidebarRight.openTabIn(
              sessionId,
              COURSE_STAGE_KIND,
              params === undefined ? undefined : { params },
            )
          },
        }),
      }, CourseToolCard)),
      `dsh-course: toolview ${toolName}`,
    )
  }

  ctx.effect(
    () => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock',
      id: 'course',
      order: 25,
      locale: NS,
      inject: (sessionId): CourseInputDockInjected => ({
        hooks: { stageVisible: visibleStageSessions },
        openStage: () => {
          void audioOutput.unlock()
          ctx.sidebarRight.openTabIn(sessionId, COURSE_STAGE_KIND)
        },
      }),
    }, CourseInputDock)),
    'dsh-course: conversation input dock',
  )

  ctx.effect(
    () => ctx.slots.inject('conversation.chat.selection-actions', () => ctx.slots.register({
      name: 'conversation.chat.selection-actions',
      id: 'course.selection',
      order: 110,
      locale: NS,
      inject: (): CourseSelectionActionInjected => ({
        teachSelectionOnStage: (sessionId, excerpt) => {
          void audioOutput.unlock()
          const params: CourseStageTabParams = { pendingSelectionExcerpt: excerpt }
          ctx.sidebarRight.openTabIn(sessionId, COURSE_STAGE_KIND, { params })
        },
      }),
    }, CourseSelectionAction)),
    'dsh-course: chat selection action',
  )

  const bundleSettings: CourseBundleSettingsInjected = {
    hooks: {
      audioPreferences,
      ttsStatus: ttsStatus.state,
      sttStatus: sttStatus.state,
      accountSignIn: accountSignInAvailable,
    },
    signIn: () => {
      resolveAccountSignIn(ctx)?.open()
    },
    updatePreferences: (patch) => {
      audioPreferences.update(patch)
    },
    ...(typeof ctx.remote.course.configureVoice === 'function'
      ? {
        configureVoice: async (voice) => {
          const res = await ctx.remote.course.configureVoice({ voice })
          if (!res.ok) throw res.error
        },
      }
      : {}),
    ...(typeof ctx.remote.course.synthesizeSample === 'function'
      ? {
        synthesizeSample: (voice, language, signal) => ctx.remote.course.synthesizeSample(
          { voice, language },
          signal,
        ),
      }
      : {}),
    audioOutput,
  }
  ctx.effect(
    () => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
      name: 'plugins.bundle.config',
      key: COURSE_BUNDLE_PACKAGE,
      locale: NS,
      inject: () => bundleSettings,
    }, CourseBundleSettings)),
    'dsh-course: bundle config panel',
  )

  const openCourseSession = (targetSessionId: string, params?: CourseStageTabParams): void => {
    const sid = targetSessionId as SessionId
    const workspace = resolveUiWorkspace(ctx)
    if (workspace !== undefined) {
      workspace.openSession(sid)
    } else {
      ctx.get('layout')?.selectPanel(null)
    }
    ctx.sidebarRight.openTabIn(sid, COURSE_STAGE_KIND, params === undefined ? undefined : { params })
  }

  const hubInjected: LearningHubPageInjected = {
    hooks: { brain: brainStream.state },
    onOpenCourseSession: (targetSessionId) => {
      openCourseSession(targetSessionId)
    },
    onOpenStage: () => {
      const targetSid = Object.keys(ctx.sessions.list.getSnapshot().byId)[0]
      if (targetSid !== undefined) {
        openCourseSession(targetSid)
      }
    },
    onAskConcept: (label, sourceSessionId) => {
      const targetSid = sourceSessionId
        ?? Object.keys(ctx.sessions.list.getSnapshot().byId)[0]
      if (targetSid !== undefined) {
        const trimmed = label.trim()
        openCourseSession(
          targetSid,
          trimmed.length > 0 ? { pendingSelectionExcerpt: trimmed } : undefined,
        )
      }
    },
    ...(typeof ctx.remote.course.reviewFlashcard === 'function'
      ? {
        onReviewCard: async (cardId, rating) => {
          const res = await ctx.remote.course.reviewFlashcard({ cardId, rating })
          if (!res.ok) throw res.error
          return res.value
        },
      }
      : {}),
    ...(typeof ctx.remote.course.scheduleReview === 'function'
      ? {
        onScheduleReview: async (request) => {
          const res = await ctx.remote.course.scheduleReview(request)
          if (!res.ok) throw res.error
          return res.value
        },
      }
      : {}),
    ...(typeof ctx.remote.course.updateLearnerProfile === 'function'
      ? {
        onUpdateProfile: async (patch) => {
          const res = await ctx.remote.course.updateLearnerProfile(patch)
          if (!res.ok) throw res.error
        },
      }
      : {}),
    ...(typeof ctx.remote.course.upsertMasteryNode === 'function'
      ? {
        onUpsertMastery: async (input) => {
          const res = await ctx.remote.course.upsertMasteryNode(input)
          if (!res.ok) throw res.error
        },
      }
      : {}),
  }

  ctx.effect(
    () => ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: LEARNING_HUB_PANEL_ID,
      locale: NS,
      inject: () => hubInjected,
    }, LearningHubPage)),
    'dsh-course: learning hub main panel',
  )

  ctx.effect(
    () => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: LEARNING_HUB_PANEL_ID,
      order: 25,
      locale: NS,
      label: () => t('hub.panelTitle'),
    }, LearningHubIcon)),
    'dsh-course: learning hub sidebar icon',
  )

  const badgeInjected: LearningHubBadgeInjected = {
    hooks: { brain: brainStream.state },
  }
  ctx.effect(
    () => ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
      name: 'sidebar.panellist.trailing',
      id: LEARNING_HUB_PANEL_ID,
      locale: NS,
      inject: () => badgeInjected,
    }, LearningHubDueBadge)),
    'dsh-course: learning hub due badge',
  )

  ctx.effect(() => observeCourseAutoOpen(ctx), 'dsh-course: auto-open on PLANNING/TEACHING')

  // Sessions retained before this plugin hot-enabled received their baseline
  // without the `course` projection; refresh each retained Session once.
  for (const row of Object.values(ctx.sessions.list.getSnapshot().byId)) {
    if (!Object.values(row.retainedBy).some(count => count > 0)) continue
    void ctx.sessions.refreshProjections(row.id).catch((error: unknown) => {
      ctx.logger.warn(`course: reading the projections of "${row.id}" failed: ${String(error)}`)
    })
  }
}
