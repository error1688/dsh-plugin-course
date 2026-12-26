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
/** Convert a client {@link QaAnchor} into a wire-clean {@link CourseRemoteQaAnchor}. */
export declare function toRemoteQaAnchor(anchor: QaAnchor): CourseRemoteQaAnchor;
/** Map a {@link CoursePhase} to a DSH {@link StateDotState} indicator. */
export declare function phaseDotState(phase: CoursePhase | null): StateDotState;
/** Map an active TTS backend kind to its localized label key. */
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
/** Return `true` when keyboard events target an input, textarea, select, or editor. */
export declare function isEditableShortcutTarget(target: EventTarget | null): boolean;
/** Map a {@link CoursePhase} to its localized label key. */
export declare function coursePhaseLocaleKey(phase: CoursePhase): CourseLocaleKey;
/** Format a non-negative elapsed duration in seconds as `m:ss`. */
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
/** Runtime guard validating sidebar tab navigation parameters for the course stage. */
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
/** Resolve the localized label key for a {@link PedagogyMode}. */
export declare function pedagogyModeLabelKey(mode: PedagogyMode): CourseLocaleKey;
/** Trigger an immediate browser file download for an exported course artifact. */
export declare function triggerBrowserDownload(artifact: CourseExportValue): void;
