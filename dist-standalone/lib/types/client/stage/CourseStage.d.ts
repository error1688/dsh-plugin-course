/**
 * Three-in-one Interactive Course Stage shell: subscribes to Host `CourseService`
 * Session Projections (`useProjection('course')`) and DSH's active theme
 * (`useTheme(s => s.active)`), presenting an app-like three-tier Classroom Canvas
 * (minimal 44px header, adaptive Focus / Smart Asymmetric Split main canvas, and
 * docked bottom caption + playback bar) with distinct Idle, Planning, Teaching,
 * Checkpoint, and Q&A visual states.
 * @module @deepseek-ai/dsh-course/client/stage/CourseStage
 */
import type { ReactNode } from 'react';
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { CodeRunOutput, CourseCoStudyShareInfo, CourseCoStudyStatus, CourseExportFormat, CourseExportValue, CourseOutlineChapter, CourseState, CourseSteeringSignal, CourseSttStatus, CourseTtsStatus, PedagogyMode, QaAnchor, SimParamValue } from '../../types.ts';
import type { WidgetActionEvent } from '../../widget-protocol.ts';
import type { MockCourseScript } from '../beat-player.ts';
import { type TtsPlaybackEngine } from '../audio/tts-backends.ts';
import { type CourseAudioOutput } from '../audio/pcm-stream-player.ts';
import { type CourseAudioPreferencesStore } from '../audio/audio-preferences.ts';
import type { TtsBackend, TtsBackendKind } from '../../tts-types.ts';
import type { StageSourcePreference } from '../projection-stage.ts';
import type { CourseStageTabParams } from '../course-tab-definition.ts';
import type { NS } from '../locales.ts';
import { type CourseStageTabInjected, type LiveQaHost } from '../qa-live-session.ts';
import type { CourseVoiceTranscriber } from './CourseVoiceButton.tsx';
import { type SimHostTheme } from './SimStage.tsx';
import { type CourseStartPreferences } from './CoursePanels.tsx';
/** Standalone props for {@link CourseStageView}. */
export interface CourseStageViewProps extends PropsLocale<typeof NS> {
    /** Live backend projection from `useProjection('course')`; absent/null shows the Idle landing view. */
    readonly projection?: CourseState | null | undefined;
    /** Initial data source preference (`'auto'` uses live projection when active, else Idle hero). */
    readonly initialSourcePreference?: StageSourcePreference | undefined;
    /** Mock course script played in Mock demo mode; defaults to {@link MOCK_PENDULUM_COURSE_SCRIPT}. */
    readonly script?: MockCourseScript | undefined;
    /** Resolved host theme slice forwarded from `useTheme(s => s.active)` for Sim iframe syncing. */
    readonly theme?: SimHostTheme | undefined;
    /** Optional controlled voice toggle; omit to manage voice state internally. */
    readonly voiceEnabled?: boolean | undefined;
    /** Initial internal voice toggle when `voiceEnabled` is uncontrolled (defaults to `true`). */
    readonly initialVoiceEnabled?: boolean | undefined;
    /** Optional callback when the user toggles voice inside the stage dock. */
    readonly onVoiceEnabledChange?: ((enabled: boolean) => void) | undefined;
    /** Optional primary TTS backend (e.g. Host `ctx.textToSpeech` transport); falls back to browser `speechSynthesis`. */
    readonly ttsBackend?: TtsBackend | undefined;
    /** Optional audio playback engine override for deterministic testing of beat queues. */
    readonly ttsPlayer?: TtsPlaybackEngine | undefined;
    /** Optional shared singleton `CourseAudioOutput` for Autoplay unlock and PCM streaming. */
    readonly audioOutput?: CourseAudioOutput | undefined;
    /** Optional Host TTS availability status mirrored from `course.followTtsStatus`. */
    readonly hostTtsStatus?: CourseTtsStatus | undefined;
    /** Optional Host STT availability mirrored from `course.followSttStatus`. */
    readonly hostSttStatus?: CourseSttStatus | undefined;
    /** Optional Host STT voice transcription callback (`course.transcribeVoice`). */
    readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined;
    /** Optional shared audio preferences store (voice mode, WSOLA speed, silent mode). */
    readonly audioPreferences?: CourseAudioPreferencesStore | undefined;
    /** Optional callback switching the active pedagogy mode on the Host. */
    readonly onSetPedagogyMode?: ((mode: PedagogyMode) => void | Promise<void>) | undefined;
    /** Optional callback sending a mid-lesson ambient learner steering cue to the Host. */
    readonly onSteerCourse?: ((signal: CourseSteeringSignal, note?: string) => void | Promise<void>) | undefined;
    /** Optional callback exporting the course via Host `course.exportCourse`. */
    readonly onExportCourse?: ((format: CourseExportFormat) => Promise<CourseExportValue>) | undefined;
    /** Optional LiveShare Co-Study availability & active classroom share links. */
    readonly coStudyStatus?: CourseCoStudyStatus | undefined;
    /** Optional callback publishing a LiveShare Co-Study classroom link. */
    readonly onShareCoStudy?: (() => Promise<CourseCoStudyShareInfo | null>) | undefined;
    /** Optional callback opening the account sign-in / settings dialog on `sign-in-required`. */
    readonly onSignInForTts?: (() => void) | undefined;
    /**
     * Skip auto-playing historical beats already present in the first Live projection
     * observed on mount (prevents spurious audio replay on page refresh). Defaults to `true`.
     */
    readonly skipHistoricalOnAttach?: boolean | undefined;
    /** Optional external hook invoked when the learner submits a topic from the idle hero. */
    readonly onStartCourse?: ((topic: string, preferences?: CourseStartPreferences) => void | Promise<void>) | undefined;
    /** Optional external hook invoked when the learner ends/cancels an active course in Live mode. */
    readonly onAbortCourse?: (() => void | Promise<void>) | undefined;
    /** Optional external hook invoked whenever the learner raises a hand on a math step, code line, sim, or dock. */
    readonly onRaiseHand?: ((anchor: QaAnchor, detail?: {
        readonly question?: string | undefined;
        readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>>;
        readonly audioOffsetMs: number;
    }) => void | boolean | Promise<void | boolean>) | undefined;
    /** Optional external hook invoked when the learner clicks Back to class in Live mode. */
    readonly onResumeFromQa?: ((qaSessionId: string, summaryNote?: string) => void | Promise<void>) | undefined;
    /** Optional external hook invoked when the learner submits an answer on an active checkpoint. */
    readonly onSubmitCheckpoint?: ((checkpointId: string, answer: string, elapsedMs: number) => void | Promise<void>) | undefined;
    /** Optional external hook invoked when the learner skips an active skippable checkpoint. */
    readonly onSkipCheckpoint?: ((checkpointId: string) => void | Promise<void>) | undefined;
    /** Optional external hook persisting or confirming learner-edited outline chapters during `PLANNING`. */
    readonly onUpdateOutlineChapters?: ((chapters: readonly CourseOutlineChapter[], confirm: boolean) => void | Promise<void>) | undefined;
    /** Optional external hook running learner code in an editable Lab module via Host `ctx.shell`. */
    readonly onRunLabCode?: ((request: {
        readonly moduleId?: string | undefined;
        readonly filePath: string;
        readonly language: string;
        readonly content: string;
    }) => Promise<CodeRunOutput>) | undefined;
    /** Optional external hook submitting learner lab code and output back to the live tutor. */
    readonly onSubmitLabWork?: ((request: {
        readonly moduleId?: string | undefined;
        readonly filePath: string;
        readonly language: string;
        readonly content: string;
        readonly runOutput?: CodeRunOutput | undefined;
    }) => void | Promise<void>) | undefined;
    /** Optional callback opening a workspace document/file inside right-Sidebar Document Preview. */
    readonly onOpenDocument?: ((uri: string, page?: number) => void) | undefined;
    /** Optional callback opening a web URL inside right-Sidebar Browser. */
    readonly onOpenWeb?: ((url: string) => void) | undefined;
    /** Optional callback opening a right-Sidebar Terminal tab beside the Lab. */
    readonly onOpenTerminal?: (() => void) | undefined;
    /** Optional external hook sending interactive micro-widget events (and optional visual snapshots) to Host. */
    readonly onWidgetAction?: ((event: WidgetActionEvent) => void | Promise<void>) | undefined;
    /** Optional live Q&A embedded conversation host (`SessionProvider` + `retainSession` + slot renderer). */
    readonly liveQaHost?: LiveQaHost | undefined;
    /** Optional remote action error message displayed above the stage. */
    readonly remoteError?: string | null | undefined;
    /** Optional callback to clear `remoteError`. */
    readonly onDismissRemoteError?: (() => void) | undefined;
    /** Whether the hosting right Sidebar is currently presenting in fullscreen mode. */
    readonly isFullscreen?: boolean | undefined;
    /** Optional callback toggling fullscreen stage presentation. */
    readonly onToggleFullscreen?: (() => void) | undefined;
    /** Whether the hosting tab is currently detached in a floating panel. */
    readonly isFloating?: boolean | undefined;
    /** Optional callback toggling floating vs. docked placement for the stage tab. */
    readonly onToggleFloat?: (() => void) | undefined;
    /** Optional navigation request delivered when jumping from chat tool cards or text selections. */
    readonly navigationRequest?: {
        readonly revision: number;
        readonly params: CourseStageTabParams;
    } | undefined;
}
/** Composed right-Sidebar tab props for {@link CourseStageTab}. */
export type CourseStageTabProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderSlots<'course.qa.conversation'> & Partial<InjectFace<CourseStageTabInjected>> & PropsLocale<typeof NS>;
/**
 * Resolve which TTS backend is active for status reporting
 * (`'host-text-to-speech' | 'browser-speech-synthesis' | 'silent-timer'`).
 * @param params - voice toggle, autoplay state, active queue backend, Host status, and local capabilities.
 * @returns resolved backend kind for status presentation.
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
 * Projection, the clean Idle landing screen, or the optional Pendulum Mock Demo.
 * @param props - optional backend projection, mock script, host theme, localized translator, and callbacks.
 * @returns interactive classroom stage shell.
 */
export declare function CourseStageView({ projection, initialSourcePreference, script, theme, voiceEnabled: controlledVoiceEnabled, initialVoiceEnabled, onVoiceEnabledChange, ttsBackend, ttsPlayer, audioOutput, hostTtsStatus, hostSttStatus, onTranscribeVoice, audioPreferences, onSetPedagogyMode, onSteerCourse, onExportCourse, coStudyStatus, onShareCoStudy, onSignInForTts, skipHistoricalOnAttach, onStartCourse, onAbortCourse, onRaiseHand, onResumeFromQa, onSubmitCheckpoint, onSkipCheckpoint, onUpdateOutlineChapters, onRunLabCode, onSubmitLabWork, onOpenDocument, onOpenWeb, onOpenTerminal, onWidgetAction, liveQaHost, remoteError, onDismissRemoteError, isFullscreen, onToggleFullscreen, isFloating, onToggleFloat, navigationRequest, t, }: CourseStageViewProps): ReactNode;
/**
 * Right-Sidebar tab body registered under `sidebar.right.pane.tab` with key
 * `@deepseek-ai/dsh-course`. Subscribes to the Session's `'course'` projection
 * via `useProjection('course')` and the active DSH theme via `useTheme(s => s.active)`,
 * wiring live `course` Remote actions and the embedded native Q&A child-session host.
 * @param props - composed slot runtime, Session projection hook, theme hook, remote actions, and locale props.
 * @returns three-in-one course stage tab body.
 */
export declare function CourseStageTab({ useProjection, useTheme, useTabInfo, SessionProvider, renderSlot, courseActions, retainQaSession, audioOutput, ttsStatus, sttStatus, audioPreferences, accountSignInAvailable, openAccountSignIn, toggleFullscreen, toggleFloat, onStageVisibilityChange, openDocumentResource, openWebInBrowser, openTerminal, t, }: CourseStageTabProps): ReactNode;
