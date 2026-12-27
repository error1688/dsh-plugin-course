/**
 * Shared observable user preferences for Course audio narration:
 * voice mode (`dual | stella | tide`), pitch-preserving WSOLA speed (`0.75x–1.75x`),
 * and silent text-only mode. Persisted safely in `localStorage` when available.
 * @module @deepseek-ai/dsh-course/client/audio/audio-preferences
 */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import { type CoursePlaybackRate } from './wsola.ts';
/** Default byte budget (32 MiB) for the in-memory TTS replay LRU cache. */
export declare const DEFAULT_TTS_CACHE_MAX_BYTES: number;
/** User-selectable TTS voice mode (`'dual'` alternates per speaker, or a provider voice id). */
export type CourseVoiceMode = 'dual' | (string & {});
/** Snapshot of persistent Course audio preferences. */
export interface CourseAudioPreferences {
    readonly voiceMode: CourseVoiceMode;
    readonly playbackRate: CoursePlaybackRate;
    readonly silentMode: boolean;
    /** Optional byte cap for in-memory TTS audio caching (`0` disables caching; defaults to {@link DEFAULT_TTS_CACHE_MAX_BYTES}). */
    readonly maxCacheBytes?: number | undefined;
}
/** Default audio preferences (dual-voice enabled, 1.0x pitch-preserved speed, audio enabled). */
export declare const DEFAULT_COURSE_AUDIO_PREFERENCES: CourseAudioPreferences;
/**
 * Resolve a configured TTS cache byte budget into a validated non-negative integer.
 * @param value - candidate byte cap from options or persisted preferences.
 * @param fallback - fallback budget used when `value` is absent or invalid (defaults to 32 MiB).
 * @returns non-negative integer byte limit (`0` disables caching).
 */
export declare function resolveTtsCacheMaxBytes(value: unknown, fallback?: number): number;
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
    /**
     * Subscribe to preference changes.
     * @param listener - callback invoked when preferences change.
     * @returns unsubscribe disposer.
     */
    subscribe(listener: () => void): () => void;
    /**
     * Apply a partial preference update and notify all subscribers.
     * @param patch - subset of preference fields to update.
     * @returns updated immutable preferences snapshot.
     */
    update(patch: Partial<CourseAudioPreferences>): CourseAudioPreferences;
    /** Reset preferences to {@link DEFAULT_COURSE_AUDIO_PREFERENCES}. */
    reset(): void;
}
