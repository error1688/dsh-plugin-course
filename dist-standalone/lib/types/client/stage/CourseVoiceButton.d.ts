/**
 * Click-to-record learner voice input button bridging microphone capture to Host
 * `ctx.speechToText` (`course.transcribeVoice`), with automatic browser
 * `SpeechRecognition` fallback when Host STT is unavailable.
 * @module @deepseek-ai/dsh-course/client/stage/CourseVoiceButton
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { CourseTranscribeVoiceRequest, CourseTranscribeVoiceValue } from '../../types.ts';
import type { NS } from '../locales.ts';
/** Host STT transcription callback injected from `CourseStageTab` / `CourseStageView`. */
export type CourseVoiceTranscriber = (request: CourseTranscribeVoiceRequest, signal: AbortSignal) => Promise<CourseTranscribeVoiceValue>;
/** Inputs of {@link CourseVoiceButton}. */
export interface CourseVoiceButtonProps extends PropsLocale<typeof NS> {
    /** Called with non-empty recognized speech text. */
    readonly onTranscript: (text: string) => void;
    /** Optional Host `course.transcribeVoice` bridge; falls back to browser SpeechRecognition when absent. */
    readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined;
    /** Whether Host `ctx.speechToText` reports ready/standby availability. */
    readonly hostSttAvailable?: boolean | undefined;
    /** Optional language hint (`auto`, `zh`, `en`, `ja`, etc.). */
    readonly language?: string | undefined;
    readonly disabled?: boolean | undefined;
    readonly testId?: string | undefined;
}
/**
 * Compact click-to-record microphone button usable inside Raise-Hand popovers,
 * Checkpoint short-answer / Feynman teach-back inputs, and Roleplay Stage composers.
 * @param props - transcript sink, optional Host STT bridge, availability flags, and translator.
 * @returns accessible microphone input button.
 */
export declare function CourseVoiceButton({ onTranscript, onTranscribeVoice, hostSttAvailable, language, disabled, testId, t, }: CourseVoiceButtonProps): ReactNode;
