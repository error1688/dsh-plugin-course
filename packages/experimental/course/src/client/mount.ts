/**
 * Client-side lifecycle wiring for `@deepseek-ai/dsh-course`:
 * mounts the generated `course` Typert Remote, registers locale dictionaries,
 * the `/course` slash command, the `course-stage` right-Sidebar tab type/body/title,
 * the embedded Q&A Conversation child slot, refreshes projections on already-retained
 * Sessions after hot-enable, and auto-opens the `course-stage` tab the first time the
 * active Session enters `PLANNING` or `TEACHING`.
 * @module @deepseek-ai/dsh-course/client/mount
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-commands/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-course/remote'
import type { CoursePhase, CourseState, CourseTtsStatus } from '../types.ts'
import { COURSE_STAGE_ID, COURSE_STAGE_KIND, courseStageTabDefinition } from './course-tab-definition.ts'
import { CourseAudioOutput } from './audio/pcm-stream-player.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import {
  COURSE_QA_CONVERSATION_SLOT,
  retainCourseQaSession,
  type CourseStageRemoteActions,
  type CourseStageTabInjected,
} from './qa-live-session.ts'
import { CourseQaConversation, CourseStageTabTitle } from './stage/CourseSlotViews.tsx'
import { CourseStageTab } from './stage/CourseStage.tsx'

/** Client services required by `@deepseek-ai/dsh-course`; the UI also waits for `remote.course`. */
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
    if (phase === 'IDLE') {
      autoOpened.delete(sessionId)
      return
    }
    if (isCourseAutoOpenPhase(phase) && !autoOpened.has(sessionId)) {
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
    ...(typeof ctx.remote.course.synthesizeBeat === 'function'
      ? {
        synthesizeBeat: (request, signal) => ctx.remote.course.synthesizeBeat({
          sessionId,
          ...request,
        }, signal),
      }
      : {}),
  }
}

/**
 * Mirror Host `course.followTtsStatus` into a shared observable snapshot store
 * (mirrors `packages/experimental/client-ui-read-aloud/src/client/status.ts`).
 * Falls back cleanly to `{ state: 'unavailable' }` if the stream ends or is absent.
 * @param ctx - Client Cordis context owning `remote.course`.
 * @returns observable status store and disposer cancelling the stream.
 */
export function observeCourseTtsStatus(ctx: Context): {
  readonly state: ObservableSnapshot<CourseTtsStatus>
  readonly dispose: () => void
} {
  const store = createSnapshotStore<CourseTtsStatus>({ state: 'unavailable' })
  if (typeof ctx.remote.course.followTtsStatus !== 'function') {
    return { state: store, dispose: () => {} }
  }
  const abort = new AbortController()
  let handle: { dispose?(): void } | undefined
  void (async () => {
    try {
      const stream = ctx.remote.course.followTtsStatus(abort.signal)
      handle = stream
      for await (const status of stream) {
        if (abort.signal.aborted) break
        store.set(status)
      }
    } catch (_streamErr) {
      // Stream error or cancellation falls back to unavailable status until next connection.
      if (!abort.signal.aborted) store.set({ state: 'unavailable' })
    }
  })()
  return {
    state: store,
    dispose: () => {
      abort.abort()
      try {
        handle?.dispose?.()
      } catch (_disposeErr) {
        // Ignore already-closed stream handle on plugin teardown.
      }
    },
  }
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

function createCourseStageTabInjected(
  ctx: Context,
  sessionId: SessionId,
  audioOutput: CourseAudioOutput,
  ttsStatus: ObservableSnapshot<CourseTtsStatus>,
  accountSignInAvailable: ObservableSnapshot<boolean>,
): CourseStageTabInjected {
  return {
    courseActions: createCourseStageActions(ctx, sessionId, audioOutput),
    retainQaSession: (qaSessionId, signal) => retainCourseQaSession(
      ctx.sessions,
      ctx.uiConversation,
      qaSessionId,
      signal,
    ),
    audioOutput,
    ttsStatus,
    accountSignInAvailable,
    openAccountSignIn: () => {
      resolveAccountSignIn(ctx)?.open()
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
  const ui = ctx.inject(['remote.course', ...inject.slice(1)], registerUi)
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

  const ttsStatus = observeCourseTtsStatus(ctx)
  ctx.effect(() => () => { ttsStatus.dispose() }, 'dsh-course: tts status stream')

  // Mirror `client-ui-read-aloud/src/client/mount.ts`: observe optional `accountSignIn`
  // presence without requiring it as a hard plugin dependency.
  const accountSignInAvailable = createSnapshotStore(false)
  ctx.inject(['accountSignIn'], (scope: Context) => {
    scope.effect(() => {
      accountSignInAvailable.set(true)
      return () => { accountSignInAvailable.set(false) }
    }, 'dsh-course: account sign-in presence')
  })

  ctx.effect(() => ctx.commandUi.register({
    name: 'course',
    label: () => t('command.course'),
    description: () => t('command.courseDescription'),
    icon: IconSparkleRegular,
    available: () => true,
    ui: {
      kind: 'action',
      run: (session) => {
        void audioOutput.unlock()
        ctx.sidebarRight.openTabIn(session.sessionId, COURSE_STAGE_KIND)
      },
    },
  }), 'dsh-course: /course command')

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
        ttsStatus.state,
        accountSignInAvailable,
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
