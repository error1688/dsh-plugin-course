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
  inject,
  isCourseAutoOpenPhase,
  mountCourse,
  observeCourseAutoOpen,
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
  simSnapshotKey,
  sliceProjectionToBeatFrame,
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
  reconcileSimMount,
} from './sim-lifecycle.ts'
export type {
  SimMountDescriptor,
  SimMountReconciliation,
} from './sim-lifecycle.ts'
export {
  checkPureSpokenScript,
  clampSpeechRate,
  createEdgeTtsStubBackend,
  DEFAULT_EDGE_TTS_CONFIG,
  estimateSpokenDurationMs,
} from '../tts-types.ts'
export type {
  EdgeTtsConfig,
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
  createHostRpcTtsBackend,
  createHostStreamTtsBackend,
  createPausableTimerHandle,
  createSilentTimerBackend,
} from './audio/tts-backends.ts'
export type {
  BrowserSpeechBackendOptions,
  HostBeatPcmStream,
  HostStreamTtsTransport,
  HostTtsTransport,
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
export { CodeStage } from './stage/CodeStage.tsx'
export type { CodeStageProps } from './stage/CodeStage.tsx'
export { SimStage } from './stage/SimStage.tsx'
export type { SimStageProps } from './stage/SimStage.tsx'
export { QaOverlay } from './stage/QaOverlay.tsx'
export type { QaOverlayProps } from './stage/QaOverlay.tsx'
export { CourseStageTab, CourseStageView, resolveDisplayedTtsBackend } from './stage/CourseStage.tsx'
export type { CourseStageTabProps, CourseStageViewProps } from './stage/CourseStage.tsx'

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
