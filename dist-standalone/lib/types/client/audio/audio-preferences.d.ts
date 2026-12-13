/**
 * Shared observable user preferences for Course audio narration:
 * voice mode (`dual | stella | tide`), pitch-preserving WSOLA speed (`0.75x–1.75x`),
 * and silent text-only mode. Persisted safely in `localStorage` when available.
 * @module @deepseek-ai/dsh-course/client/audio/audio-preferences
 */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import { type CoursePlaybackRate } from './wsola.ts';
/** User-selectable TTS voice mode (`dual` alternates `stella` and `tide` per beat speaker). */
export type CourseVoiceMode = 'dual' | 'stella' | 'tide';
/** Snapshot of persistent Course audio preferences. */
export interface CourseAudioPreferences {
    readonly voiceMode: CourseVoiceMode;
    readonly playbackRate: CoursePlaybackRate;
    readonly silentMode: boolean;
}
/** Default audio preferences (dual-voice enabled, 1.0x pitch-preserved speed, audio enabled). */
export declare const DEFAULT_COURSE_AUDIO_PREFERENCES: CourseAudioPreferences;
/**
 * Observable store synchronizing Course voice, speed, and silent-mode settings
 * across the plugin manager settings card (`plugins.bundle.config`) and live stages.
 */
export declare class CourseAudioPreferencesStore implements ObservableSnapshot<CourseAudioPreferences> {
    private current;
    private readonly listeners;
    private readonly persist;
    /** @param initial - optional explicit initial preferences; omits localStorage when `persist` is false. */
    constructor(initial?: Partial<CourseAudioPreferences>, persist?: boolean);
    /** Read the current immutable preferences snapshot. */
    getSnapshot(): CourseAudioPreferences;
    /** Subscribe to preference changes. Returns an unsubscribe disposer. */
    subscribe(listener: () => void): () => void;
    /** Apply a partial preference update and notify all subscribers. */
    update(patch: Partial<CourseAudioPreferences>): CourseAudioPreferences;
    /** Reset preferences to {@link DEFAULT_COURSE_AUDIO_PREFERENCES}. */
    reset(): void;
}
/** Return the browser-wide singleton {@link CourseAudioPreferencesStore}. */
export declare function getSharedCourseAudioPreferences(): CourseAudioPreferencesStore;
/** Reset the shared preferences store singleton (intended for unit tests). */
export declare function resetSharedCourseAudioPreferences(): void;
