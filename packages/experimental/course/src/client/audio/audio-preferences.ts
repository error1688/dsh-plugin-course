/**
 * Shared observable user preferences for Course audio narration:
 * voice mode (`dual | stella | tide`), pitch-preserving WSOLA speed (`0.75x–1.75x`),
 * and silent text-only mode. Persisted safely in `localStorage` when available.
 * @module @deepseek-ai/dsh-course/client/audio/audio-preferences
 */

import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { isCoursePlaybackRate, type CoursePlaybackRate } from './wsola.ts'

/** User-selectable TTS voice mode (`dual` alternates `stella` and `tide` per beat speaker). */
export type CourseVoiceMode = 'dual' | 'stella' | 'tide'

/** Snapshot of persistent Course audio preferences. */
export interface CourseAudioPreferences {
  readonly voiceMode: CourseVoiceMode
  readonly playbackRate: CoursePlaybackRate
  readonly silentMode: boolean
}

const STORAGE_KEY = 'dsh-course:audio-prefs:v1'

/** Default audio preferences (dual-voice enabled, 1.0x pitch-preserved speed, audio enabled). */
export const DEFAULT_COURSE_AUDIO_PREFERENCES: CourseAudioPreferences = {
  voiceMode: 'dual',
  playbackRate: 1,
  silentMode: false,
}

function isVoiceMode(value: unknown): value is CourseVoiceMode {
  return value === 'dual' || value === 'stella' || value === 'tide'
}

function loadPersistedPreferences(): CourseAudioPreferences {
  try {
    if (typeof globalThis.localStorage === 'undefined') return DEFAULT_COURSE_AUDIO_PREFERENCES
    const raw = globalThis.localStorage.getItem(STORAGE_KEY)
    if (raw === null) return DEFAULT_COURSE_AUDIO_PREFERENCES
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return DEFAULT_COURSE_AUDIO_PREFERENCES
    const obj = parsed as Record<string, unknown>
    return {
      voiceMode: isVoiceMode(obj['voiceMode']) ? obj['voiceMode'] : DEFAULT_COURSE_AUDIO_PREFERENCES.voiceMode,
      playbackRate: isCoursePlaybackRate(obj['playbackRate'])
        ? obj['playbackRate']
        : DEFAULT_COURSE_AUDIO_PREFERENCES.playbackRate,
      silentMode: typeof obj['silentMode'] === 'boolean'
        ? obj['silentMode']
        : DEFAULT_COURSE_AUDIO_PREFERENCES.silentMode,
    }
  } catch (_storageErr) {
    // Restricted storage or malformed JSON falls back safely to defaults.
    return DEFAULT_COURSE_AUDIO_PREFERENCES
  }
}

function savePersistedPreferences(prefs: CourseAudioPreferences): void {
  try {
    if (typeof globalThis.localStorage === 'undefined') return
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch (_storageErr) {
    // Ignore storage quota or private-browsing persistence failures.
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
    this.current = {
      voiceMode: initial?.voiceMode ?? base.voiceMode,
      playbackRate: initial?.playbackRate ?? base.playbackRate,
      silentMode: initial?.silentMode ?? base.silentMode,
    }
  }

  /** Read the current immutable preferences snapshot. */
  getSnapshot(): CourseAudioPreferences {
    return this.current
  }

  /** Subscribe to preference changes. Returns an unsubscribe disposer. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Apply a partial preference update and notify all subscribers. */
  update(patch: Partial<CourseAudioPreferences>): CourseAudioPreferences {
    const next: CourseAudioPreferences = {
      voiceMode: patch.voiceMode ?? this.current.voiceMode,
      playbackRate: patch.playbackRate ?? this.current.playbackRate,
      silentMode: patch.silentMode ?? this.current.silentMode,
    }
    if (
      next.voiceMode === this.current.voiceMode
      && next.playbackRate === this.current.playbackRate
      && next.silentMode === this.current.silentMode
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
    this.update(DEFAULT_COURSE_AUDIO_PREFERENCES)
  }
}

let sharedPreferencesStore: CourseAudioPreferencesStore | null = null

/** Return the browser-wide singleton {@link CourseAudioPreferencesStore}. */
export function getSharedCourseAudioPreferences(): CourseAudioPreferencesStore {
  sharedPreferencesStore ??= new CourseAudioPreferencesStore()
  return sharedPreferencesStore
}

/** Reset the shared preferences store singleton (intended for unit tests). */
export function resetSharedCourseAudioPreferences(): void {
  sharedPreferencesStore = null
}
