/**
 * Shared observable user preferences for Course audio narration:
 * voice mode (`dual | stella | tide`), pitch-preserving WSOLA speed (`0.75x–1.75x`),
 * and silent text-only mode. Persisted safely in `localStorage` when available.
 * @module @deepseek-ai/dsh-course/client/audio/audio-preferences
 */

import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { isCoursePlaybackRate, type CoursePlaybackRate } from './wsola.ts'

/** Default byte budget (32 MiB) for the in-memory TTS replay LRU cache. */
export const DEFAULT_TTS_CACHE_MAX_BYTES = 32 * 1024 * 1024

/** User-selectable TTS voice mode (`'dual'` alternates per speaker, or a provider voice id). */
export type CourseVoiceMode = 'dual' | (string & {})

/** Snapshot of persistent Course audio preferences. */
export interface CourseAudioPreferences {
  readonly voiceMode: CourseVoiceMode
  readonly playbackRate: CoursePlaybackRate
  readonly silentMode: boolean
  /** Optional byte cap for in-memory TTS audio caching (`0` disables caching; defaults to {@link DEFAULT_TTS_CACHE_MAX_BYTES}). */
  readonly maxCacheBytes?: number | undefined
}

const STORAGE_KEY = 'dsh-course:audio-prefs:v1'

/** Default audio preferences (dual-voice enabled, 1.0x pitch-preserved speed, audio enabled). */
export const DEFAULT_COURSE_AUDIO_PREFERENCES: CourseAudioPreferences = {
  voiceMode: 'dual',
  playbackRate: 1,
  silentMode: false,
}

function isVoiceMode(value: unknown): value is CourseVoiceMode {
  return typeof value === 'string' && value.trim().length > 0
}

function parseOptionalMaxCacheBytes(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined
  }
  return Math.trunc(value)
}

/**
 * Resolve a configured TTS cache byte budget into a validated non-negative integer.
 * @param value - candidate byte cap from options or persisted preferences.
 * @param fallback - fallback budget used when `value` is absent or invalid (defaults to 32 MiB).
 * @returns non-negative integer byte limit (`0` disables caching).
 */
export function resolveTtsCacheMaxBytes(
  value: unknown,
  fallback: number = DEFAULT_TTS_CACHE_MAX_BYTES,
): number {
  const parsed = parseOptionalMaxCacheBytes(value)
  if (parsed !== undefined) return parsed
  const safeFallback = parseOptionalMaxCacheBytes(fallback)
  return safeFallback ?? DEFAULT_TTS_CACHE_MAX_BYTES
}

function buildPreferences(
  voiceMode: CourseVoiceMode,
  playbackRate: CoursePlaybackRate,
  silentMode: boolean,
  maxCacheBytes: number | undefined,
): CourseAudioPreferences {
  if (maxCacheBytes === undefined) {
    return { voiceMode, playbackRate, silentMode }
  }
  return { voiceMode, playbackRate, silentMode, maxCacheBytes }
}

function loadPersistedPreferences(): CourseAudioPreferences {
  try {
    if (typeof globalThis.localStorage === 'undefined') return DEFAULT_COURSE_AUDIO_PREFERENCES
    const raw = globalThis.localStorage.getItem(STORAGE_KEY)
    if (raw === null) return DEFAULT_COURSE_AUDIO_PREFERENCES
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return DEFAULT_COURSE_AUDIO_PREFERENCES
    const obj = parsed as Record<string, unknown>
    return buildPreferences(
      isVoiceMode(obj['voiceMode']) ? obj['voiceMode'] : DEFAULT_COURSE_AUDIO_PREFERENCES.voiceMode,
      isCoursePlaybackRate(obj['playbackRate'])
        ? obj['playbackRate']
        : DEFAULT_COURSE_AUDIO_PREFERENCES.playbackRate,
      typeof obj['silentMode'] === 'boolean'
        ? obj['silentMode']
        : DEFAULT_COURSE_AUDIO_PREFERENCES.silentMode,
      parseOptionalMaxCacheBytes(obj['maxCacheBytes']),
    )
  } catch (_storageErr) {
    // Restricted storage or malformed JSON falls back safely to defaults.
    return DEFAULT_COURSE_AUDIO_PREFERENCES
  }
}

function savePersistedPreferences(prefs: CourseAudioPreferences): void {
  if (typeof globalThis.localStorage === 'undefined') return
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch (_storageErr) {
    // Storage quota or private-browsing failures do not invalidate in-memory preferences.
  }
}

/**
 * Observable store synchronizing Course voice, speed, and silent-mode settings
 * across the plugin manager settings card (`plugins.bundle.config`) and live stages.
 */
export class CourseAudioPreferencesStore implements ObservableSnapshot<CourseAudioPreferences> {
  private current: CourseAudioPreferences
  private readonly listeners = new Set<() => void>()
  private readonly persist: boolean

  /** @param initial - optional explicit initial preferences; omits localStorage when `persist` is false. */
  constructor(initial?: Partial<CourseAudioPreferences>, persist = true) {
    this.persist = persist
    const base = persist ? loadPersistedPreferences() : DEFAULT_COURSE_AUDIO_PREFERENCES
    const initialCacheBytes = initial !== undefined && 'maxCacheBytes' in initial
      ? parseOptionalMaxCacheBytes(initial.maxCacheBytes)
      : base.maxCacheBytes
    this.current = buildPreferences(
      initial?.voiceMode ?? base.voiceMode,
      initial?.playbackRate ?? base.playbackRate,
      initial?.silentMode ?? base.silentMode,
      initialCacheBytes,
    )
  }

  /** Read the current immutable preferences snapshot. */
  getSnapshot(): CourseAudioPreferences {
    return this.current
  }

  /**
   * Subscribe to preference changes.
   * @param listener - callback invoked when preferences change.
   * @returns unsubscribe disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Apply a partial preference update and notify all subscribers.
   * @param patch - subset of preference fields to update.
   * @returns updated immutable preferences snapshot.
   */
  update(patch: Partial<CourseAudioPreferences>): CourseAudioPreferences {
    const nextCacheBytes = 'maxCacheBytes' in patch
      ? parseOptionalMaxCacheBytes(patch.maxCacheBytes)
      : this.current.maxCacheBytes
    const next = buildPreferences(
      patch.voiceMode ?? this.current.voiceMode,
      patch.playbackRate ?? this.current.playbackRate,
      patch.silentMode ?? this.current.silentMode,
      nextCacheBytes,
    )
    if (
      next.voiceMode === this.current.voiceMode
      && next.playbackRate === this.current.playbackRate
      && next.silentMode === this.current.silentMode
      && next.maxCacheBytes === this.current.maxCacheBytes
    ) {
      return this.current
    }
    this.current = next
    if (this.persist) savePersistedPreferences(next)
    for (const listener of this.listeners) {
      listener()
    }
    return this.current
  }

  /** Reset preferences to {@link DEFAULT_COURSE_AUDIO_PREFERENCES}. */
  reset(): void {
    this.update({ ...DEFAULT_COURSE_AUDIO_PREFERENCES, maxCacheBytes: undefined })
  }
}
