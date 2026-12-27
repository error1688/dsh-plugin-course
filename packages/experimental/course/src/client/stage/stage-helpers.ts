/**
 * Pure formatting, guard, and browser-download helpers shared by
 * {@link CourseStageView} and {@link CourseStageTab}.
 * @module @deepseek-ai/dsh-course/client/stage/stage-helpers
 */

import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CourseExportValue,
  CoursePhase,
  CourseRemoteQaAnchor,
  CourseStageViewMode,
  CourseSteeringSignal,
  CourseTtsStatus,
  PedagogyMode,
  QaAnchor,
} from '../../types.ts'
import type { FsrsCard } from '../../fsrs.ts'
import type { TtsBackendKind } from '../../tts-types.ts'
import type { CourseStageTabParams } from '../course-tab-definition.ts'
import type { CourseLocaleKey } from '../locales.ts'

/**
 * Convert a client {@link QaAnchor} into a wire-clean {@link CourseRemoteQaAnchor}.
 * @param anchor - client Q&A anchor metadata.
 * @returns wire-serializable remote Q&A anchor.
 */
export function toRemoteQaAnchor(anchor: QaAnchor): CourseRemoteQaAnchor {
  return {
    pane: anchor.pane,
    ...(anchor.refId === undefined ? {} : { refId: anchor.refId }),
    ...(anchor.lines === undefined ? {} : { lines: anchor.lines }),
    ...(anchor.excerpt === undefined ? {} : { excerpt: anchor.excerpt }),
    ...(anchor.moduleId === undefined ? {} : { moduleId: anchor.moduleId }),
    ...(anchor.moduleKind === undefined ? {} : { moduleKind: anchor.moduleKind }),
  }
}

/**
 * Map a {@link CoursePhase} to a DSH {@link StateDotState} indicator.
 * @param phase - current course phase, or `null` when absent.
 * @returns corresponding state dot indicator value.
 */
export function phaseDotState(phase: CoursePhase | null): StateDotState {
  switch (phase) {
    case 'PLANNING': return 'ongoing'
    case 'TEACHING':
    case 'COMPLETED': return 'done'
    case 'CHECKPOINT':
    case 'PAUSED_QA': return 'warning'
    case 'IDLE':
    case null: return 'idle'
  }
}

/**
 * Map an active TTS backend kind to its localized label key.
 * @param kind - active TTS backend kind, or `null` when inactive.
 * @returns locale key for the backend label, or `null`.
 */
export function audioBackendLocaleKey(kind: TtsBackendKind | null): CourseLocaleKey | null {
  switch (kind) {
    case 'host-text-to-speech': return 'stage.audioBackendHost'
    case 'browser-speech-synthesis': return 'stage.audioBackendSpeech'
    case 'silent-timer': return 'stage.audioBackendSilent'
    case null: return null
  }
}

/**
 * Resolve which TTS backend is active for status reporting
 * (`'host-text-to-speech' | 'browser-speech-synthesis' | 'silent-timer'`).
 * @param params - voice toggle, autoplay state, active queue backend, Host status, and local capabilities.
 * @returns resolved backend kind for status presentation.
 */
export function resolveDisplayedTtsBackend(params: {
  readonly voiceEnabled: boolean
  readonly autoplaySilentFallback: boolean
  readonly activeBackend: TtsBackendKind | null
  readonly hostTtsStatus: CourseTtsStatus | undefined
  readonly primaryBackendAvailable: boolean
  readonly browserSpeechAvailable: boolean
}): TtsBackendKind {
  if (!params.voiceEnabled || params.autoplaySilentFallback) {
    return 'silent-timer'
  }
  if (params.activeBackend !== null) {
    return params.activeBackend
  }
  if (params.hostTtsStatus !== undefined) {
    if (params.hostTtsStatus.state === 'ready') return 'host-text-to-speech'
    return params.browserSpeechAvailable ? 'browser-speech-synthesis' : 'silent-timer'
  }
  if (params.primaryBackendAvailable) {
    return 'host-text-to-speech'
  }
  return params.browserSpeechAvailable ? 'browser-speech-synthesis' : 'silent-timer'
}

/**
 * Return `true` when keyboard events target an input, textarea, select, or editor.
 * @param target - keyboard event target.
 * @returns true when global shortcuts should yield to text editing.
 */
export function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  if (target.closest('[contenteditable="true"], .cm-editor') !== null) return true
  return false
}

/**
 * Map a {@link CoursePhase} to its localized label key.
 * @param phase - course lifecycle phase.
 * @returns locale key for the phase label.
 */
export function coursePhaseLocaleKey(phase: CoursePhase): CourseLocaleKey {
  switch (phase) {
    case 'IDLE': return 'stage.phaseIdle'
    case 'PLANNING': return 'stage.phasePlanning'
    case 'TEACHING': return 'stage.phaseTeaching'
    case 'PAUSED_QA': return 'stage.phasePausedQa'
    case 'CHECKPOINT': return 'stage.phaseCheckpoint'
    case 'COMPLETED': return 'stage.phaseCompleted'
  }
}

/**
 * Format a non-negative elapsed duration in seconds as `m:ss`.
 * @param totalSeconds - elapsed duration in seconds.
 * @returns formatted `m:ss` duration string.
 */
export function formatElapsedSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/**
 * Compute milliseconds until the next scheduled FSRS card becomes due, capped at
 * 60 seconds so long idle tabs stay synchronized despite timer throttling or clock drift.
 * Returns `null` when no future card is waiting to become due.
 * @param cards - learner FSRS cards.
 * @param nowMs - current epoch ms.
 * @returns delay in ms for the next refresh timer, or `null` if no future due cards exist.
 */
export function computeNextDueDelayMs(cards: readonly FsrsCard[], nowMs: number = Date.now()): number | null {
  let earliestFutureMs = Number.POSITIVE_INFINITY
  for (const card of cards) {
    const dueMs = Date.parse(card.dueAt)
    if (Number.isFinite(dueMs) && dueMs > nowMs && dueMs < earliestFutureMs) {
      earliestFutureMs = dueMs
    }
  }
  if (!Number.isFinite(earliestFutureMs)) return null
  return Math.min(Math.max(100, earliestFutureMs - nowMs + 50), 60_000)
}

/**
 * Runtime guard validating sidebar tab navigation parameters for the course stage.
 * @param value - candidate parameter object.
 * @returns true when `value` carries valid {@link CourseStageTabParams} fields.
 */
export function isCourseStageTabParams(value: unknown): value is CourseStageTabParams {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.courseId !== undefined && typeof record.courseId !== 'string') return false
  if (record.beatId !== undefined && typeof record.beatId !== 'string') return false
  if (
    record.pane !== undefined
    && record.pane !== 'math'
    && record.pane !== 'code'
    && record.pane !== 'sim'
  ) {
    return false
  }
  if (record.moduleId !== undefined && typeof record.moduleId !== 'string') return false
  if (record.pendingSelectionExcerpt !== undefined && typeof record.pendingSelectionExcerpt !== 'string') {
    return false
  }
  if (record.selectionPredatesCourse !== undefined && typeof record.selectionPredatesCourse !== 'boolean') {
    return false
  }
  return (
    record.courseId !== undefined
    || record.beatId !== undefined
    || record.pane !== undefined
    || record.moduleId !== undefined
    || record.pendingSelectionExcerpt !== undefined
  )
}

/** Ordered list of selectable pedagogy modes and their locale keys. */
export const PEDAGOGY_MODES: readonly { readonly id: PedagogyMode; readonly labelKey: CourseLocaleKey }[] = [
  { id: 'lecture', labelKey: 'mode.lecture' },
  { id: 'socratic', labelKey: 'mode.socratic' },
  { id: 'workshop', labelKey: 'mode.workshop' },
  { id: 'feynman', labelKey: 'mode.feynman' },
  { id: 'roleplay', labelKey: 'mode.roleplay' },
  { id: 'podcast', labelKey: 'mode.podcast' },
  { id: 'deep_read', labelKey: 'mode.deepRead' },
  { id: 'drill', labelKey: 'mode.drill' },
]

/** Ordered list of ambient mid-lesson steering chips and their locale keys. */
export const STEERING_SIGNALS: readonly {
  readonly id: CourseSteeringSignal
  readonly labelKey: CourseLocaleKey
}[] = [
  { id: 'slower', labelKey: 'steer.slower' },
  { id: 'faster', labelKey: 'steer.faster' },
  { id: 'analogy', labelKey: 'steer.analogy' },
  { id: 'hands_on', labelKey: 'steer.handsOn' },
]

/** Ordered list of course multi-view tabs and their locale keys. */
export const STAGE_VIEW_TABS: readonly {
  readonly id: CourseStageViewMode
  readonly labelKey: CourseLocaleKey
}[] = [
  { id: 'theater', labelKey: 'view.theater' },
  { id: 'notes', labelKey: 'view.notes' },
  { id: 'mindmap', labelKey: 'view.mindmap' },
  { id: 'audio', labelKey: 'view.audio' },
  { id: 'flashcards', labelKey: 'view.flashcards' },
]

/**
 * Resolve the localized label key for a {@link PedagogyMode}.
 * @param mode - pedagogy mode identifier.
 * @returns locale key for the mode label.
 */
export function pedagogyModeLabelKey(mode: PedagogyMode): CourseLocaleKey {
  return PEDAGOGY_MODES.find(item => item.id === mode)?.labelKey ?? 'mode.lecture'
}

function decodeBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = globalThis.atob(base64.replace(/\s+/g, ''))
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

/**
 * Trigger an immediate browser file download for an exported course artifact.
 * Decodes `encoding: 'base64'` payloads into binary bytes so PDF/SVG downloads remain valid.
 * @param artifact - exported file content, MIME type, encoding, and filename.
 */
export function triggerBrowserDownload(artifact: CourseExportValue): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return
  }
  const payload = artifact.encoding === 'base64'
    ? decodeBase64ToBytes(artifact.content)
    : artifact.content
  const blob = new Blob([payload], { type: artifact.mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = artifact.filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
