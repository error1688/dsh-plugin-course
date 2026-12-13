/**
 * Browser client entry for `@deepseek-ai/dsh-course`: registers the `course`
 * locale dictionaries, the `course-stage` right-Sidebar tab type (`keepMounted: true`),
 * and the `sidebar.right.pane.tab` three-in-one course stage body.
 * @module @deepseek-ai/dsh-course/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-course/remote'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CourseLocaleKey } from './locales.ts'
import { mountCourse } from './mount.ts'
export {
  COURSE_OPEN_STAGE_SHORTCUT_ID,
  inject,
  isCourseAutoOpenPhase,
  mountCourse,
  observeCourseAutoOpen,
  observeCourseBrain,
  observeCourseSttStatus,
  observeCourseTtsStatus,
} from './mount.ts'
export {
  COURSE_QA_CONVERSATION_SLOT,
  extractAssistantMessageText,
  extractQaSummaryCandidate,
  hasQaTurnEnded,
  QA_SUMMARY_MAX_CHARS,
  retainCourseQaSession,
  waitForSessionListed,
} from './qa-live-session.ts'
export type {
  CourseStageRemoteActions,
  CourseStageTabInjected,
  LiveQaHost,
} from './qa-live-session.ts'
export { CourseQaConversation, CourseStageTabTitle } from './stage/CourseSlotViews.tsx'

export {
  COURSE_STAGE_DEMO_ADDRESS,
  COURSE_STAGE_ID,
  COURSE_STAGE_KIND,
  courseStageTabDefinition,
} from './course-tab-definition.ts'
export type { CourseStageTabParams } from './course-tab-definition.ts'
export { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
export type { CourseLocaleKey } from './locales.ts'
export {
  applyCodeMirrorChangesToString,
  applyCodeStagePatch,
  splitBufferLines,
} from './code-patch.ts'
export type {
  CodeMirrorChangeSpec,
  CodePatchErrorCode,
  CodeStagePatchOutcome,
} from './code-patch.ts'
export {
  clearStageQuestion,
  createBeatPlayerState,
  highlightMathStep,
  raiseStageQuestion,
  resetBeatPlayer,
  resumeFromMockQa,
  seekBeat,
  selectCodeFile,
  setStageActivePane,
  setStageLayoutMode,
  stepBeatBackward,
  stepBeatForward,
  toggleBeatPlayback,
  updateMockQaSession,
  updateStageSimParams,
} from './beat-player.ts'
export type {
  BeatPlayerState,
  LatestCodePatchEffect,
  MockCourseBeat,
  MockCourseScript,
  MockCourseStageAction,
  MockQaResumeCursor,
  MockQaSessionState,
  RaisedStageQuestion,
  StageLayoutMode,
} from './beat-player.ts'
export {
  buildMockQaAnswerChunks,
  serializeQaAnchorContext,
} from '../qa-context.ts'
export type {
  QaContextStageSnapshot,
  SerializedQaContext,
} from '../qa-context.ts'
export { MOCK_PENDULUM_COURSE_SCRIPT, PENDULUM_SIM_HTML_BUNDLE } from './mock-course.ts'
export {
  advanceLiveBeatBufferTo,
  beatFramesToTtsBeats,
  codeSnapshotKey,
  createLiveBeatBufferState,
  jumpLiveBeatBufferToLatest,
  LiveBeatBufferController,
  markLiveBeatBufferTailIdle,
  pauseLiveBeatBuffer,
  reconcileLiveBeatBuffer,
  resumeLiveBeatBuffer,
  seekLiveBeatBufferTo,
  simSnapshotKey,
  sliceProjectionToBeatFrame,
  stageModuleSnapshotKey,
} from './live-beat-buffer.ts'
export type {
  LiveBeatBufferOptions,
  LiveBeatBufferSnapshot,
  LiveBeatBufferState,
  LiveBeatPauseReason,
  LiveVisualSnapshotCache,
  ReconcileLiveBeatBufferResult,
} from './live-beat-buffer.ts'
export {
  computeIncrementalCodePatchFromProjections,
  computeMinimalTextChange,
  createLiveStageUiState,
  hasActiveCourseProjection,
  mergeLiveSimParamOverrides,
  projectCourseStateToStage,
  resolveEffectiveStageSource,
  simMountKeyOf,
} from './projection-stage.ts'
export type {
  EffectiveStageSource,
  LiveStageUiState,
  ProjectedCourseStageView,
  ProjectedQaView,
  StageSourcePreference,
} from './projection-stage.ts'
export {
  computeSimMountKey,
  createSimControlMessage,
  createSimParamSetMessage,
  createSimThemeUpdateMessage,
  reconcileSimMount,
} from './sim-lifecycle.ts'
export type {
  SimMountDescriptor,
  SimMountReconciliation,
} from './sim-lifecycle.ts'
export {
  checkPureSpokenScript,
  clampSpeechRate,
  estimateSpokenDurationMs,
} from '../tts-types.ts'
export type {
  PcmAudioChunk,
  SpokenScriptCheckResult,
  TtsBackend,
  TtsBackendKind,
  TtsPreparedAudio,
  TtsSynthesizeRequest,
} from '../tts-types.ts'
export {
  CourseAudioOutput,
  decodeBase64Pcm,
  getSharedCourseAudioOutput,
  PCM_INT16_RANGE,
  PCM_LEAD_SECONDS,
  resetSharedCourseAudioOutput,
} from './audio/pcm-stream-player.ts'
export {
  COURSE_PLAYBACK_RATES,
  isCoursePlaybackRate,
  StreamingWsolaTimeScaler,
  timeScalePcmWsola,
} from './audio/wsola.ts'
export type { CoursePlaybackRate } from './audio/wsola.ts'
export {
  CourseAudioPreferencesStore,
  DEFAULT_COURSE_AUDIO_PREFERENCES,
  getSharedCourseAudioPreferences,
  resetSharedCourseAudioPreferences,
} from './audio/audio-preferences.ts'
export type {
  CourseAudioPreferences,
  CourseVoiceMode,
} from './audio/audio-preferences.ts'
export {
  bytesToBase64,
  downsampleFloat32,
  encodeWavPcm16,
  isBrowserSpeechRecognitionSupported,
  isMicRecordingSupported,
  startBrowserSpeechRecognition,
  startMicWavRecording,
  VOICE_RECORDING_SAMPLE_RATE,
} from './audio/voice-recorder.ts'
export type {
  BrowserSpeechRecognitionLike,
  RecordedWavAudio,
  VoiceRecordingHandle,
} from './audio/voice-recorder.ts'
export type {
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AutoplayGateState,
  CourseAudioOutputOptions,
  CourseAudioOutputSnapshot,
} from './audio/pcm-stream-player.ts'
export {
  createBrowserAudioPlayer,
  createBrowserSpeechSynthesisBackend,
  createHostStreamTtsBackend,
  createPausableTimerHandle,
  createSilentTimerBackend,
} from './audio/tts-backends.ts'
export type {
  BrowserSpeechBackendOptions,
  HostBeatPcmStream,
  HostStreamTtsTransport,
  SpeechSynthesisLike,
  TtsPlaybackEngine,
  TtsPlaybackHandle,
} from './audio/tts-backends.ts'
export { TtsQueue } from './audio/tts-queue.ts'
export type {
  TtsPrefetchStatus,
  TtsQueueBeat,
  TtsQueueCallbacks,
  TtsQueueOptions,
  TtsQueueSnapshot,
  TtsQueueStatus,
} from './audio/tts-queue.ts'
export { MathBoard } from './stage/MathBoard.tsx'
export type { MathBoardProps } from './stage/MathBoard.tsx'
export { AnnotatedCanvas } from './stage/AnnotatedCanvas.tsx'
export type { AnnotatedCanvasProps } from './stage/AnnotatedCanvas.tsx'
export { SourceStage } from './stage/SourceStage.tsx'
export type { SourceStageProps } from './stage/SourceStage.tsx'
export { DynamicStageSurface } from './stage/DynamicStageSurface.tsx'
export type { DynamicStageSurfaceProps } from './stage/DynamicStageSurface.tsx'
export { WidgetRegistry } from './widgets/WidgetRegistry.tsx'
export type { CourseWidgetComponentProps } from './widgets/WidgetRegistry.tsx'
export {
  canRunInBrowserWorker,
  runJavaScriptInWorker,
  WORKER_RUN_TIMEOUT_MS,
} from './stage/lab-worker-runner.ts'
export { CodeStage } from './stage/CodeStage.tsx'
export type { CodeStageProps } from './stage/CodeStage.tsx'
export { SimStage } from './stage/SimStage.tsx'
export type { SimStageProps } from './stage/SimStage.tsx'
export { QaOverlay } from './stage/QaOverlay.tsx'
export type { QaOverlayProps } from './stage/QaOverlay.tsx'
export { CourseStageTab, CourseStageView, resolveDisplayedTtsBackend } from './stage/CourseStage.tsx'
export type { CourseStageTabProps, CourseStageViewProps } from './stage/CourseStage.tsx'
export { CourseMultiView } from './stage/CourseMultiView.tsx'
export type { CourseMultiViewProps } from './stage/CourseMultiView.tsx'
export { CourseVoiceButton } from './stage/CourseVoiceButton.tsx'
export type { CourseVoiceButtonProps, CourseVoiceTranscriber } from './stage/CourseVoiceButton.tsx'
export {
  CourseBundleSettings,
} from './stage/CourseBundleSettings.tsx'
export type {
  CourseBundleSettingsInjected,
  CourseBundleSettingsProps,
  CourseSampleSynthesizer,
} from './stage/CourseBundleSettings.tsx'
export {
  LEARNING_HUB_PANEL_ID,
  LearningHubDueBadge,
  LearningHubIcon,
  LearningHubPage,
} from './hub/LearningHub.tsx'
export type {
  LearningHubBadgeInjected,
  LearningHubDueBadgeProps,
  LearningHubPageInjected,
  LearningHubPageProps,
  LearningHubTab,
} from './hub/LearningHub.tsx'
export {
  computeFsrsIntervalDays,
  computeFsrsRetrievability,
  createFsrsCard,
  isFsrsCardDue,
  masteryTierOfScore,
  scheduleFsrsReview,
} from '../fsrs.ts'
export type {
  CreateFsrsCardInput,
  FsrsCard,
  FsrsCardState,
  FsrsRating,
  FsrsReviewOutcome,
} from '../fsrs.ts'
export { CourseRaiseHandPopover, CourseTranscriptDrawer } from './stage/CoursePanels.tsx'
export type {
  CourseRaiseHandPopoverProps,
  CourseStartPreferences,
  CourseTranscriptDrawerProps,
  TranscriptBeatItem,
} from './stage/CoursePanels.tsx'
export {
  COURSE_CLIENT_TOOL_NAMES,
  CourseInputDock,
  CourseSelectionAction,
  CourseToolCard,
} from './stage/CourseWorkspaceViews.tsx'
export type {
  CourseInputDockInjected,
  CourseInputDockProps,
  CourseSelectionActionInjected,
  CourseSelectionActionProps,
  CourseToolCardInjected,
  CourseToolCardProps,
} from './stage/CourseWorkspaceViews.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Interactive three-in-one course stage copy. */
    'course': CourseLocaleKey
  }
}

/**
 * Client plugin body: mount the generated `course` Remote and register the
 * dictionaries, `/course` command, right-Sidebar tab type/body/title, embedded
 * Q&A conversation slot, hot-enable projection refresh, and auto-open observer.
 * @param ctx - client root Cordis context.
 * @returns disposer withdrawing the UI and then the Remote.
 */
export async function apply(ctx: ClientContext): Promise<() => Promise<void>> {
  return await mountCourse(ctx, remote)
}
