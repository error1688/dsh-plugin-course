/**
 * Pure formatting, guard, and browser-download helpers shared by
 * {@link CourseStageView} and {@link CourseStageTab}.
 * @module @deepseek-ai/dsh-course/client/stage/stage-helpers
 */
import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client';
import type { CourseExportValue, CoursePhase, CourseRemoteQaAnchor, CourseStageViewMode, CourseSteeringSignal, CourseTtsStatus, PedagogyMode, QaAnchor } from '../../types.ts';
import type { FsrsCard } from '../../fsrs.ts';
import type { TtsBackendKind } from '../../tts-types.ts';
import type { CourseStageTabParams } from '../course-tab-definition.ts';
import type { CourseLocaleKey } from '../locales.ts';
/**
 * Convert a client {@link QaAnchor} into a wire-clean {@link CourseRemoteQaAnchor}.
 * @param anchor - client Q&A anchor metadata.
 * @returns wire-serializable remote Q&A anchor.
 */
export declare function toRemoteQaAnchor(anchor: QaAnchor): CourseRemoteQaAnchor;
/**
 * Map a {@link CoursePhase} to a DSH {@link StateDotState} indicator.
 * @param phase - current course phase, or `null` when absent.
 * @returns corresponding state dot indicator value.
 */
export declare function phaseDotState(phase: CoursePhase | null): StateDotState;
/**
 * Map an active TTS backend kind to its localized label key.
 * @param kind - active TTS backend kind, or `null` when inactive.
 * @returns locale key for the backend label, or `null`.
 */
export declare function audioBackendLocaleKey(kind: TtsBackendKind | null): CourseLocaleKey | null;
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
 * Return `true` when keyboard events target an input, textarea, select, or editor.
 * @param target - keyboard event target.
 * @returns true when global shortcuts should yield to text editing.
 */
export declare function isEditableShortcutTarget(target: EventTarget | null): boolean;
/**
 * Map a {@link CoursePhase} to its localized label key.
 * @param phase - course lifecycle phase.
 * @returns locale key for the phase label.
 */
export declare function coursePhaseLocaleKey(phase: CoursePhase): CourseLocaleKey;
/**
 * Format a non-negative elapsed duration in seconds as `m:ss`.
 * @param totalSeconds - elapsed duration in seconds.
 * @returns formatted `m:ss` duration string.
 */
export declare function formatElapsedSeconds(totalSeconds: number): string;
/**
 * Compute milliseconds until the next scheduled FSRS card becomes due, capped at
 * 60 seconds so long idle tabs stay synchronized despite timer throttling or clock drift.
 * Returns `null` when no future card is waiting to become due.
 * @param cards - learner FSRS cards.
 * @param nowMs - current epoch ms.
 * @returns delay in ms for the next refresh timer, or `null` if no future due cards exist.
 */
export declare function computeNextDueDelayMs(cards: readonly FsrsCard[], nowMs?: number): number | null;
/**
 * Runtime guard validating sidebar tab navigation parameters for the course stage.
 * @param value - candidate parameter object.
 * @returns true when `value` carries valid {@link CourseStageTabParams} fields.
 */
export declare function isCourseStageTabParams(value: unknown): value is CourseStageTabParams;
/** Ordered list of selectable pedagogy modes and their locale keys. */
export declare const PEDAGOGY_MODES: readonly {
    readonly id: PedagogyMode;
    readonly labelKey: CourseLocaleKey;
}[];
/** Ordered list of ambient mid-lesson steering chips and their locale keys. */
export declare const STEERING_SIGNALS: readonly {
    readonly id: CourseSteeringSignal;
    readonly labelKey: CourseLocaleKey;
}[];
/** Ordered list of course multi-view tabs and their locale keys. */
export declare const STAGE_VIEW_TABS: readonly {
    readonly id: CourseStageViewMode;
    readonly labelKey: CourseLocaleKey;
}[];
/**
 * Resolve the localized label key for a {@link PedagogyMode}.
 * @param mode - pedagogy mode identifier.
 * @returns locale key for the mode label.
 */
export declare function pedagogyModeLabelKey(mode: PedagogyMode): CourseLocaleKey;
/**
 * Trigger an immediate browser file download for an exported course artifact.
 * Decodes `encoding: 'base64'` payloads into binary bytes so PDF/SVG downloads remain valid.
 * @param artifact - exported file content, MIME type, encoding, and filename.
 */
export declare function triggerBrowserDownload(artifact: CourseExportValue): void;
