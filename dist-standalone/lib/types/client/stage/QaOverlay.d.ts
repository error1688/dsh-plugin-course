/**
 * Raised-hand Q&A side-session overlay: displays the forked child session id,
 * circled context snapshot (`math` / `code` / `sim`), either the live embedded
 * DSH native Conversation (`SessionProvider` + `conversation.content`, Decision 2-A)
 * or the standalone Mock follow-up form, an auto-extracted `summaryNote` candidate
 * after the child session's `turn/end`, and the "Back to class" control.
 * @module @deepseek-ai/dsh-course/client/stage/QaOverlay
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { QaAnswerStatus } from '../../types.ts';
import type { NS } from '../locales.ts';
import { type LiveQaHost } from '../qa-live-session.ts';
/** Inputs of {@link QaOverlay}. */
export interface QaOverlayProps extends PropsLocale<typeof NS> {
    readonly qaSessionId: string;
    readonly contextTitle: string;
    readonly serializedContext: string;
    readonly question: string;
    readonly answerStatus: QaAnswerStatus;
    readonly answerText: string;
    readonly resumeBeatLabel: string;
    /** When provided, embeds the live forked child Session using `SessionProvider` + `conversation.content`. */
    readonly liveSession?: LiveQaHost | undefined;
    readonly onSubmitQuestion?: ((question: string) => void) | undefined;
    readonly onBackToClass: (summaryNote?: string) => void;
}
/**
 * Render the isolated Q&A side-session overlay card.
 * @param props - child session metadata, circled context, optional live embedded host, and back-to-class handler.
 * @returns Q&A overlay element.
 */
export declare function QaOverlay({ qaSessionId, contextTitle, serializedContext, question, answerStatus, answerText, resumeBeatLabel, liveSession, onSubmitQuestion, onBackToClass, t, }: QaOverlayProps): ReactNode;
