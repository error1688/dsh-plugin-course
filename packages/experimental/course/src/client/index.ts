/**
 * Browser client entry for `@deepseek-ai/dsh-course`: registers the `course`
 * locale dictionaries, the `course-stage` right-Sidebar tab type (`keepMounted: true`),
 * and the `sidebar.right.pane.tab` three-in-one course stage body.
 * @module @deepseek-ai/dsh-course/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import { COURSE_STAGE_ID, courseStageTabDefinition } from './course-tab-definition.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh, type CourseLocaleKey } from './locales.ts'
import { CourseStageTab } from './stage/CourseStage.tsx'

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
  SpokenScriptCheckResult,
  TtsBackend,
  TtsBackendKind,
  TtsPreparedAudio,
  TtsSynthesizeRequest,
} from '../tts-types.ts'
export {
  createBrowserAudioPlayer,
  createBrowserSpeechSynthesisBackend,
  createHostRpcTtsBackend,
  createPausableTimerHandle,
  createSilentTimerBackend,
} from './audio/tts-backends.ts'
export type {
  BrowserSpeechBackendOptions,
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
export { CourseStageTab, CourseStageView } from './stage/CourseStage.tsx'
export type { CourseStageTabProps, CourseStageViewProps } from './stage/CourseStage.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Interactive three-in-one course stage copy. */
    'course': CourseLocaleKey
  }
}

/** Required client services for locale, right-Sidebar tab registry, and slot mounting. */
export const inject = ['slots', 'locale', 'sidebarRightTabs']

/**
 * Client plugin body: register dictionaries, the `course-stage` right-Sidebar tab
 * type (`keepMounted: true`), and its `sidebar.right.pane.tab` body component.
 * @param ctx - client root Cordis context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'dsh-course: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.sidebarRightTabs.register(courseStageTabDefinition(t)), 'dsh-course: sidebar-right tab type')
  ctx.effect(
    () => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
      { name: 'sidebar.right.pane.tab', key: COURSE_STAGE_ID, locale: NS },
      CourseStageTab,
    )),
    'dsh-course: sidebar-right tab body',
  )
}
