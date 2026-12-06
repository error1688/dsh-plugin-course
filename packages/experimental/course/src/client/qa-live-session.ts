/**
 * Live Q&A child-session retention, embedded Conversation slot contract, and
 * `turn/end` summary candidate extraction for Decision 2-A.
 * @module @deepseek-ai/dsh-course/client/qa-live-session
 */

import type { ReactNode } from 'react'
import type {
  ISessions,
  SessionEventLikeEntry,
  SessionReference,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { UiConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionProviderComponent } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AssistantMessage } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult, RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CourseBeatAudioFrame,
  CourseRaiseHandRequest,
  CourseRaiseHandValue,
  CourseRemoteTransitionValue,
  CourseStartRequest,
  CourseSynthesizeBeatRequest,
  CourseTtsStatus,
} from '../types.ts'
import type { CourseAudioOutput } from './audio/pcm-stream-player.ts'

/** Child slot name rendered inside `<SessionProvider>` to mount the native Conversation UI. */
export const COURSE_QA_CONVERSATION_SLOT = 'course.qa.conversation'

/** Maximum character length of an auto-extracted Q&A takeaway candidate. */
export const QA_SUMMARY_MAX_CHARS = 240

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** Isolated raised-hand Q&A child Session retained by the Course Stage overlay. */
    courseQa: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Embedded native Conversation body for a forked Course Q&A child Session. */
    'course.qa.conversation': { kind: 'single'; scope: 'session' }
  }
}

/** Bound Host `course` Remote actions scoped to one live Session. */
export interface CourseStageRemoteActions {
  readonly startCourse: (
    request: Omit<CourseStartRequest, 'sessionId'>,
  ) => Promise<RemoteResult<CourseRemoteTransitionValue>>
  readonly abortCourse: (reason: string) => Promise<RemoteResult<CourseRemoteTransitionValue>>
  readonly raiseHand: (
    request: Omit<CourseRaiseHandRequest, 'sessionId'>,
    signal?: AbortSignal,
  ) => Promise<RemoteResult<CourseRaiseHandValue>>
  readonly resumeFromQa: (
    qaSessionId: SessionId,
    summaryNote?: string,
  ) => Promise<RemoteResult<CourseRemoteTransitionValue>>
  readonly submitCheckpoint: (
    checkpointId: string,
    answer: string,
    elapsedMs: number,
  ) => Promise<RemoteResult<CourseRemoteTransitionValue>>
  readonly skipCheckpoint: (
    checkpointId: string,
    reason?: string,
  ) => Promise<RemoteResult<CourseRemoteTransitionValue>>
  readonly synthesizeBeat?: (
    request: Omit<CourseSynthesizeBeatRequest, 'sessionId'>,
    signal?: AbortSignal,
  ) => RemoteStreamHandle<CourseBeatAudioFrame, never>
}

/** Live embedded-session host wiring supplied by `CourseStageTab` to {@link QaOverlay}. */
export interface LiveQaHost {
  /** Retain the forked child Session with `{ facets: { conversation: true } }` until `signal` aborts. */
  readonly retainSession: (qaSessionId: SessionId, signal: AbortSignal) => Promise<SessionReference>
  /** Framework SessionProvider seat received from the `sidebar.right.pane.tab` slot runtime. */
  readonly SessionProvider: SessionProviderComponent
  /** Renders the `'course.qa.conversation'` child slot inside `<SessionProvider>`. */
  readonly renderConversation: () => ReactNode
}

/** Injected props supplied by `mountCourse` to `CourseStageTab`. */
export interface CourseStageTabInjected {
  readonly courseActions: CourseStageRemoteActions
  readonly retainQaSession: (qaSessionId: SessionId, signal: AbortSignal) => Promise<SessionReference>
  readonly audioOutput?: CourseAudioOutput | undefined
  /** Observable Host TTS availability & voice status mirrored from `course.followTtsStatus`. */
  readonly ttsStatus?: ObservableSnapshot<CourseTtsStatus> | undefined
  /** Whether the account sign-in dialog service (`ctx.accountSignIn`) is currently available. */
  readonly accountSignInAvailable?: ObservableSnapshot<boolean> | undefined
  /** Open the account sign-in / settings dialog synchronously from a user click. */
  readonly openAccountSignIn?: (() => void) | undefined
}

/**
 * Extract plain text blocks from a durable {@link AssistantMessage}.
 * @param message - persisted assistant message.
 * @returns concatenated text blocks, trimmed.
 */
export function extractAssistantMessageText(message: AssistantMessage): string {
  const parts: string[] = []
  for (const block of message.content) {
    if (block.type === 'text' && block.text.trim().length > 0) {
      parts.push(block.text.trim())
    }
  }
  return parts.join('\n').trim()
}

/**
 * Whether the Q&A child Session event window contains at least one settled
 * non-forked `'turn/end'` (ignoring synthetic `{ kind: 'forked' }` fork-boundary closers).
 * @param entries - contiguous Session event entries from `binding.eventSource`.
 * @returns true once at least one Q&A turn has ended.
 */
export function hasQaTurnEnded(entries: readonly SessionEventLikeEntry[]): boolean {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]
    if (entry?.type === 'event' && entry.event.type === 'turn/end' && entry.event.data.reason.kind !== 'forked') {
      return true
    }
  }
  return false
}

function condenseTakeaway(raw: string, maxChars: number): string | null {
  const normalized = raw
    .split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (normalized.length === 0) return null
  if (normalized.length <= maxChars) return normalized
  return `${normalized.slice(0, maxChars - 1)}…`
}

/**
 * Extract a concise `summaryNote` candidate from the forked Q&A child Session once
 * at least one `'turn/end'` event has settled. Returns `null` while the first turn
 * is still streaming or when no assistant text exists.
 * @param entries - contiguous Session event entries from `binding.eventSource`.
 * @param maxChars - optional maximum character bound (defaults to {@link QA_SUMMARY_MAX_CHARS}).
 * @returns condensed takeaway text, or `null` before `'turn/end'`.
 */
export function extractQaSummaryCandidate(
  entries: readonly SessionEventLikeEntry[],
  maxChars: number = QA_SUMMARY_MAX_CHARS,
): string | null {
  let lastTurnEndIndex = -1
  let lastTurnNumber: number | null = null
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]
    if (entry?.type === 'event' && entry.event.type === 'turn/end' && entry.event.data.reason.kind !== 'forked') {
      lastTurnEndIndex = i
      lastTurnNumber = entry.event.data.turn
      break
    }
  }
  if (lastTurnEndIndex < 0 || lastTurnNumber === null) return null

  let fallbackText: string | null = null
  for (let i = lastTurnEndIndex; i >= 0; i -= 1) {
    const entry = entries[i]
    if (entry?.type !== 'event' || entry.event.type !== 'assistant/message') continue
    const text = extractAssistantMessageText(entry.event.data.message)
    if (text.length === 0) continue
    if (entry.event.data.turn === lastTurnNumber) {
      return condenseTakeaway(text, maxChars)
    }
    if (fallbackText === null) {
      fallbackText = text
    }
  }
  return fallbackText === null ? null : condenseTakeaway(fallbackText, maxChars)
}

/**
 * Wait until `sessionId` appears in the Client Session list, because the Host's
 * child-session announcement travels on its own stream without ordering against
 * the `raiseHand` RPC response. Mirrors `SidechatControl.listed`.
 * @param list - observable Session catalog (`ctx.sessions.list`).
 * @param sessionId - forked child Session id to wait for.
 * @param signal - cancellation signal.
 * @returns resolves once the child Session is catalogued.
 */
export function waitForSessionListed(
  list: ISessions['list'],
  sessionId: SessionId,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
  }
  if (list.getSnapshot().byId[sessionId] !== undefined) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      unsubscribe()
      signal.removeEventListener('abort', onAbort)
    }
    const onAbort = (): void => {
      cleanup()
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
    }
    const unsubscribe = list.subscribe(() => {
      if (list.getSnapshot().byId[sessionId] !== undefined) {
        cleanup()
        resolve()
      }
    })
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Retain a forked Q&A child Session with its `conversation` facet and fold its
 * inherited course history for the overlay's lifetime. Mirrors `sidechatResourceProvider`:
 * aborting `signal` unfolds inherited history before releasing the reference so any
 * concurrent view sees clean state.
 * @param sessions - Client sessions service (`retain` and `list`).
 * @param uiConversation - Conversation binding owner used to fold inherited history.
 * @param qaSessionId - forked Q&A child Session id.
 * @param signal - overlay lifetime abort signal.
 * @returns retained {@link SessionReference} whose `release()` is idempotent.
 */
export async function retainCourseQaSession(
  sessions: Pick<ISessions, 'retain' | 'list'>,
  uiConversation: Pick<UiConversation, 'binding'>,
  qaSessionId: SessionId,
  signal: AbortSignal,
): Promise<SessionReference> {
  await waitForSessionListed(sessions.list, qaSessionId, signal)
  if (signal.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error('aborted')
  }
  const reference = sessions.retain(qaSessionId, {
    source: 'courseQa',
    facets: { conversation: true },
    signal,
  })
  const conversation = uiConversation.binding(reference.binding)
  let released = false
  const teardown = (): void => {
    if (released) return
    released = true
    conversation.setInheritedHistoryFolded(false)
    reference.release()
  }
  signal.addEventListener('abort', teardown, { once: true })
  conversation.setInheritedHistoryFolded(true)
  return {
    get sessionId() { return reference.sessionId },
    get binding() { return reference.binding },
    get ready() { return reference.ready },
    release() {
      signal.removeEventListener('abort', teardown)
      teardown()
    },
    [Symbol.dispose]() {
      signal.removeEventListener('abort', teardown)
      teardown()
    },
  }
}
