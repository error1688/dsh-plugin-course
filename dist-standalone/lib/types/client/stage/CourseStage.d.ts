/**
 * Three-in-one Interactive Course Stage shell: subscribes to Host `CourseService`
 * Session Projections (`useProjection('course')`) so backend tool calls
 * (`math_append_step`, `code_apply_patch`, `stage_mount_sim`, `speak_beat`,
 * `checkpoint_prompt`) drive Math Board, Code Stage, and Interactive Sim live,
 * with the local Mock Course Beat Player retained as an automatic fallback and
 * explicit demo switch when no backend course is active.
 * @module @deepseek-ai/dsh-course/client/stage/CourseStage
 */
import type { ReactNode } from 'react';
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { CourseState, CourseTtsStatus, QaAnchor, SimParamValue } from '../../types.ts';
import type { MockCourseScript } from '../beat-player.ts';
import { type TtsPlaybackEngine } from '../audio/tts-backends.ts';
import { type CourseAudioOutput } from '../audio/pcm-stream-player.ts';
import type { TtsBackend, TtsBackendKind } from '../../tts-types.ts';
import type { StageSourcePreference } from '../projection-stage.ts';
import type { NS } from '../locales.ts';
import { type CourseStageTabInjected, type LiveQaHost } from '../qa-live-session.ts';
/** Standalone props for {@link CourseStageView}. */
export interface CourseStageViewProps extends PropsLocale<typeof NS> {
    /** Live backend projection from `useProjection('course')`; absent/null falls back to Mock mode. */
    readonly projection?: CourseState | null | undefined;
    /** Initial data source preference (`'auto'` uses live projection when active, else Mock). */
    readonly initialSourcePreference?: StageSourcePreference | undefined;
    /** Mock course script played in Mock mode; defaults to {@link MOCK_PENDULUM_COURSE_SCRIPT}. */
    readonly script?: MockCourseScript | undefined;
    /** Optional controlled voice toggle; omit to manage voice state internally. */
    readonly voiceEnabled?: boolean | undefined;
    /** Initial internal voice toggle when `voiceEnabled` is uncontrolled (defaults to `true`). */
    readonly initialVoiceEnabled?: boolean | undefined;
    /** Optional callback when the user toggles voice inside the stage toolbar. */
    readonly onVoiceEnabledChange?: ((enabled: boolean) => void) | undefined;
    /** Optional primary TTS backend (e.g. Host `ctx.textToSpeech` transport); falls back to browser `speechSynthesis`. */
    readonly ttsBackend?: TtsBackend | undefined;
    /** Optional audio playback engine override for deterministic testing of beat queues. */
    readonly ttsPlayer?: TtsPlaybackEngine | undefined;
    /** Optional shared singleton `CourseAudioOutput` for Autoplay unlock and PCM streaming. */
    readonly audioOutput?: CourseAudioOutput | undefined;
    /** Optional Host TTS availability status mirrored from `course.followTtsStatus`. */
    readonly hostTtsStatus?: CourseTtsStatus | undefined;
    /** Optional callback opening the account sign-in / settings dialog on `sign-in-required`. */
    readonly onSignInForTts?: (() => void) | undefined;
    /**
     * Skip auto-playing historical beats already present in the first Live projection
     * observed on mount (prevents spurious audio replay on page refresh). Defaults to `true`.
     */
    readonly skipHistoricalOnAttach?: boolean | undefined;
    /** Optional external hook invoked when the learner submits a topic from the idle quick-start card. */
    readonly onStartCourse?: ((topic: string) => void | Promise<void>) | undefined;
    /** Optional external hook invoked when the learner clicks End course in Live mode. */
    readonly onAbortCourse?: (() => void | Promise<void>) | undefined;
    /** Optional external hook invoked whenever the learner clicks a math step, code line, or sim question button. */
    readonly onRaiseHand?: ((anchor: QaAnchor, detail?: {
        readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>;
        readonly audioOffsetMs: number;
    }) => void | boolean | Promise<void | boolean>) | undefined;
    /** Optional external hook invoked when the learner clicks Back to class in Live mode. */
    readonly onResumeFromQa?: ((qaSessionId: string, summaryNote?: string) => void | Promise<void>) | undefined;
    /** Optional external hook invoked when the learner submits an answer on an active checkpoint. */
    readonly onSubmitCheckpoint?: ((checkpointId: string, answer: string, elapsedMs: number) => void | Promise<void>) | undefined;
    /** Optional external hook invoked when the learner skips an active skippable checkpoint. */
    readonly onSkipCheckpoint?: ((checkpointId: string) => void | Promise<void>) | undefined;
    /** Optional live Q&A embedded conversation host (`SessionProvider` + `retainSession` + slot renderer). */
    readonly liveQaHost?: LiveQaHost | undefined;
    /** Optional remote action error message displayed above the stage. */
    readonly remoteError?: string | null | undefined;
    /** Optional callback to clear `remoteError`. */
    readonly onDismissRemoteError?: (() => void) | undefined;
}
/** Composed right-Sidebar tab props for {@link CourseStageTab}. */
export type CourseStageTabProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderSlots<'course.qa.conversation'> & Partial<InjectFace<CourseStageTabInjected>> & PropsLocale<typeof NS>;
/**
 * Resolve which TTS backend badge to display in the Live top status bar
 * (`'host-text-to-speech' | 'browser-speech-synthesis' | 'silent-timer'`).
 * @param params - voice toggle, autoplay state, active queue backend, Host status, and local capabilities.
 * @returns resolved backend kind for status-bar presentation.
 */
export declare function resolveDisplayedTtsBackend(params: {
    readonly voiceEnabled: boolean;
    readonly autoplaySilentFallback: boolean;
    readonly activeBackend: TtsBackendKind | null;
    readonly hostTtsStatus: CourseTtsStatus | undefined;
    readonly primaryBackendAvailable: boolean;
    readonly browserSpeechAvailable: boolean;
}): TtsBackendKind;
/**
 * Render the three-in-one course stage from either the live Host Session
 * Projection or the local Mock Course Beat Player fallback.
 * @param props - optional backend projection, mock script, localized translator, and ask callback.
 * @returns tri-pane course stage shell.
 */
export declare function CourseStageView({ projection, initialSourcePreference, script, voiceEnabled: controlledVoiceEnabled, initialVoiceEnabled, onVoiceEnabledChange, ttsBackend, ttsPlayer, audioOutput, hostTtsStatus, onSignInForTts, skipHistoricalOnAttach, onStartCourse, onAbortCourse, onRaiseHand, onResumeFromQa, onSubmitCheckpoint, onSkipCheckpoint, liveQaHost, remoteError, onDismissRemoteError, t, }: CourseStageViewProps): ReactNode;
/**
 * Right-Sidebar tab body registered under `sidebar.right.pane.tab` with key
 * `@deepseek-ai/dsh-course`. Subscribes to the Session's `'course'` projection
 * via `useProjection('course')`, wires live `course` Remote actions and the
 * embedded native Q&A child-session host when mounted inside DSH, and falls
 * back to the local Mock Beat Player whenever no backend course is active.
 * @param props - composed slot runtime, Session projection hook, injected remote actions, and locale props.
 * @returns three-in-one course stage tab body.
 */
export declare function CourseStageTab({ useProjection, SessionProvider, renderSlot, courseActions, retainQaSession, audioOutput, ttsStatus, accountSignInAvailable, openAccountSignIn, t, }: CourseStageTabProps): ReactNode;
