/**
 * Live Q&A child-session retention, embedded Conversation slot contract, and
 * `turn/end` summary candidate extraction for Decision 2-A.
 * @module @deepseek-ai/dsh-course/client/qa-live-session
 */
import type { ReactNode } from 'react';
import type { ISessions, SessionEventLikeEntry, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import type { UiConversation } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { SessionProviderComponent } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { AssistantMessage } from '@deepseek-ai/dsh-llm/types';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { RemoteResult, RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol';
import type { CourseBeatAudioFrame, CourseRaiseHandRequest, CourseRaiseHandValue, CourseRemoteTransitionValue, CourseStartRequest, CourseSynthesizeBeatRequest, CourseTtsStatus } from '../types.ts';
import type { CourseAudioOutput } from './audio/pcm-stream-player.ts';
/** Child slot name rendered inside `<SessionProvider>` to mount the native Conversation UI. */
export declare const COURSE_QA_CONVERSATION_SLOT = "course.qa.conversation";
/** Maximum character length of an auto-extracted Q&A takeaway candidate. */
export declare const QA_SUMMARY_MAX_CHARS = 240;
declare module '@deepseek-ai/dsh-api-session-controller/client' {
    interface SessionReferenceSourceMap {
        /** Isolated raised-hand Q&A child Session retained by the Course Stage overlay. */
        courseQa: unknown;
    }
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface SlotMap {
        /** Embedded native Conversation body for a forked Course Q&A child Session. */
        'course.qa.conversation': {
            kind: 'single';
            scope: 'session';
        };
    }
}
/** Bound Host `course` Remote actions scoped to one live Session. */
export interface CourseStageRemoteActions {
    readonly startCourse: (request: Omit<CourseStartRequest, 'sessionId'>) => Promise<RemoteResult<CourseRemoteTransitionValue>>;
    readonly abortCourse: (reason: string) => Promise<RemoteResult<CourseRemoteTransitionValue>>;
    readonly raiseHand: (request: Omit<CourseRaiseHandRequest, 'sessionId'>, signal?: AbortSignal) => Promise<RemoteResult<CourseRaiseHandValue>>;
    readonly resumeFromQa: (qaSessionId: SessionId, summaryNote?: string) => Promise<RemoteResult<CourseRemoteTransitionValue>>;
    readonly submitCheckpoint: (checkpointId: string, answer: string, elapsedMs: number) => Promise<RemoteResult<CourseRemoteTransitionValue>>;
    readonly skipCheckpoint: (checkpointId: string, reason?: string) => Promise<RemoteResult<CourseRemoteTransitionValue>>;
    readonly synthesizeBeat?: (request: Omit<CourseSynthesizeBeatRequest, 'sessionId'>, signal?: AbortSignal) => RemoteStreamHandle<CourseBeatAudioFrame, never>;
}
/** Live embedded-session host wiring supplied by `CourseStageTab` to {@link QaOverlay}. */
export interface LiveQaHost {
    /** Retain the forked child Session with `{ facets: { conversation: true } }` until `signal` aborts. */
    readonly retainSession: (qaSessionId: SessionId, signal: AbortSignal) => Promise<SessionReference>;
    /** Framework SessionProvider seat received from the `sidebar.right.pane.tab` slot runtime. */
    readonly SessionProvider: SessionProviderComponent;
    /** Renders the `'course.qa.conversation'` child slot inside `<SessionProvider>`. */
    readonly renderConversation: () => ReactNode;
}
/** Injected props supplied by `mountCourse` to `CourseStageTab`. */
export interface CourseStageTabInjected {
    readonly courseActions: CourseStageRemoteActions;
    readonly retainQaSession: (qaSessionId: SessionId, signal: AbortSignal) => Promise<SessionReference>;
    readonly audioOutput?: CourseAudioOutput | undefined;
    /** Observable Host TTS availability & voice status mirrored from `course.followTtsStatus`. */
    readonly ttsStatus?: ObservableSnapshot<CourseTtsStatus> | undefined;
    /** Whether the account sign-in dialog service (`ctx.accountSignIn`) is currently available. */
    readonly accountSignInAvailable?: ObservableSnapshot<boolean> | undefined;
    /** Open the account sign-in / settings dialog synchronously from a user click. */
    readonly openAccountSignIn?: (() => void) | undefined;
}
/**
 * Extract plain text blocks from a durable {@link AssistantMessage}.
 * @param message - persisted assistant message.
 * @returns concatenated text blocks, trimmed.
 */
export declare function extractAssistantMessageText(message: AssistantMessage): string;
/**
 * Whether the Q&A child Session event window contains at least one settled
 * non-forked `'turn/end'` (ignoring synthetic `{ kind: 'forked' }` fork-boundary closers).
 * @param entries - contiguous Session event entries from `binding.eventSource`.
 * @returns true once at least one Q&A turn has ended.
 */
export declare function hasQaTurnEnded(entries: readonly SessionEventLikeEntry[]): boolean;
/**
 * Extract a concise `summaryNote` candidate from the forked Q&A child Session once
 * at least one `'turn/end'` event has settled. Returns `null` while the first turn
 * is still streaming or when no assistant text exists.
 * @param entries - contiguous Session event entries from `binding.eventSource`.
 * @param maxChars - optional maximum character bound (defaults to {@link QA_SUMMARY_MAX_CHARS}).
 * @returns condensed takeaway text, or `null` before `'turn/end'`.
 */
export declare function extractQaSummaryCandidate(entries: readonly SessionEventLikeEntry[], maxChars?: number): string | null;
/**
 * Wait until `sessionId` appears in the Client Session list, because the Host's
 * child-session announcement travels on its own stream without ordering against
 * the `raiseHand` RPC response. Mirrors `SidechatControl.listed`.
 * @param list - observable Session catalog (`ctx.sessions.list`).
 * @param sessionId - forked child Session id to wait for.
 * @param signal - cancellation signal.
 * @returns resolves once the child Session is catalogued.
 */
export declare function waitForSessionListed(list: ISessions['list'], sessionId: SessionId, signal: AbortSignal): Promise<void>;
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
export declare function retainCourseQaSession(sessions: Pick<ISessions, 'retain' | 'list'>, uiConversation: Pick<UiConversation, 'binding'>, qaSessionId: SessionId, signal: AbortSignal): Promise<SessionReference>;
