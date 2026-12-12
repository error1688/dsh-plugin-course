/**
 * Raised-hand Q&A side-session overlay sheet: slides over the stage canvas
 * (bottom sheet on narrow panes, right drawer on wide panes) without unmounting
 * the underlying classroom or reloading simulation iframes. Displays a compact
 * collapsible circled-context strip, the native embedded DSH Conversation (or
 * Mock Q&A view), and an auto-expanding takeaway bar once `turn/end` settles.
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
 * Render the isolated Q&A slide-over sheet without disrupting the stage behind it.
 * @param props - child session metadata, circled context, optional live embedded host, and back-to-class handler.
 * @returns Q&A overlay sheet element.
 */
export declare function QaOverlay({ qaSessionId, contextTitle, serializedContext, question, answerStatus, answerText, resumeBeatLabel, liveSession, onSubmitQuestion, onBackToClass, t, }: QaOverlayProps): ReactNode;
