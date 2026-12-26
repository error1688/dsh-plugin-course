/**
 * Plugin Manager bundle settings card (`plugins.bundle.config` for
 * `@deepseek-ai/dsh-course-bundle`) offering dynamic Host voice selection
 * (`dual` plus reported TTS voices), sign-in CTA when required, live sample
 * auditioning, pitch-preserving WSOLA default speed (`0.75x–1.75x`), silent
 * text-only mode toggle, and cloud TTS billing/language disclosure.
 * @module @deepseek-ai/dsh-course/client/stage/CourseBundleSettings
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconPlayOutlineRegular,
  IconStopFillRegular,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CourseBeatAudioFrame, CourseSttStatus, CourseTtsStatus } from '../../types.ts'
import type { CourseAudioPreferences, CourseVoiceMode } from '../audio/audio-preferences.ts'
import type { CourseAudioOutput } from '../audio/pcm-stream-player.ts'
import { decodeBase64Pcm } from '../audio/pcm-stream-player.ts'
import { COURSE_PLAYBACK_RATES, type CoursePlaybackRate } from '../audio/wsola.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import css from './CourseBundleSettings.module.css'

/** Host sample stream callback injected into {@link CourseBundleSettings}. */
export type CourseSampleSynthesizer = (
  voice: string,
  language: string,
  signal: AbortSignal,
) => AsyncIterable<CourseBeatAudioFrame> & { dispose?(): void }

/** Injected contract supplied by `mountCourse` for `'plugins.bundle.config'`. */
export interface CourseBundleSettingsInjected {
  readonly hooks: {
    readonly audioPreferences: ObservableSnapshot<CourseAudioPreferences>
    readonly ttsStatus: ObservableSnapshot<CourseTtsStatus>
    readonly sttStatus: ObservableSnapshot<CourseSttStatus>
    /** Whether the account sign-in service is present; the sign-in button renders only while it is. */
    readonly accountSignIn: ObservableSnapshot<boolean>
  }
  readonly updatePreferences: (patch: Partial<CourseAudioPreferences>) => void
  /** Persist a Host default TTS voice via `course.configureVoice`. */
  readonly configureVoice?: ((voice: string) => Promise<void>) | undefined
  /** Open the DeepSeek account sign-in flow when `ttsStatus.state === 'sign-in-required'`. */
  readonly signIn?: (() => void) | undefined
  readonly synthesizeSample?: CourseSampleSynthesizer | undefined
  readonly audioOutput: CourseAudioOutput
}

/** Composed props for {@link CourseBundleSettings}. */
export type CourseBundleSettingsProps =
  & Partial<InjectFace<CourseBundleSettingsInjected>>
  & PropsLocale<typeof NS>

const KNOWN_VOICE_KEYS: ReadonlyMap<string, CourseLocaleKey> = new Map<string, CourseLocaleKey>([
  ['stella', 'settings.voiceStella'],
  ['tide', 'settings.voiceTide'],
])

const FALLBACK_VOICES: readonly string[] = ['stella', 'tide']

interface SegmentedOption<Value extends string | number> {
  readonly value: Value
  readonly label: string
}

function SegmentedOptionButton<Value extends string | number>({
  id,
  option,
  active,
  onSelect,
  onKeyDown,
}: {
  readonly id: string
  readonly option: SegmentedOption<Value>
  readonly active: boolean
  readonly onSelect: (value: Value) => void
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    if (!active) onSelect(option.value)
  }, [active, onSelect, option.value])
  return (
    <button
      id={id}
      type="button"
      aria-pressed={active}
      className={clsx(css.segmentedBtn, active && css.segmentedBtnActive)}
      onClick={handleClick}
      onKeyDown={onKeyDown}
    >
      {option.label}
    </button>
  )
}

/**
 * Accessible preference selector rendered as an `aria-pressed` button group
 * without WAI-ARIA `role="tab"` / `aria-controls` panel references.
 */
function SegmentedOptionGroup<Value extends string | number>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  readonly id: string
  readonly label: string
  readonly value: Value
  readonly options: readonly SegmentedOption<Value>[]
  readonly onChange: (next: Value) => void
}): ReactNode {
  const groupRef = useRef<HTMLDivElement | null>(null)
  const selectedIndex = Math.max(0, options.findIndex(option => option.value === value))

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>) => {
    const count = options.length
    if (count <= 1) return
    let nextIndex = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (selectedIndex + 1) % count
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (selectedIndex - 1 + count) % count
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = count - 1
    } else {
      return
    }
    const target = options[nextIndex]
    if (target === undefined) return
    event.preventDefault()
    if (target.value !== value) onChange(target.value)
    const buttons = groupRef.current === null
      ? []
      : Array.from(groupRef.current.querySelectorAll<HTMLButtonElement>('button'))
    buttons.at(nextIndex)?.focus()
  }, [options, selectedIndex, value, onChange])

  const indicatorStyle = {
    '--course-segment-count': String(options.length),
    '--course-segment-index': String(selectedIndex),
  } as CSSProperties

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label={label}
      className={css.segmentedGroup}
      style={indicatorStyle}
    >
      <span aria-hidden="true" className={css.segmentedIndicator} />
      {options.map(option => (
        <SegmentedOptionButton
          key={String(option.value)}
          id={`${id}-${String(option.value)}`}
          option={option}
          active={option.value === value}
          onSelect={onChange}
          onKeyDown={handleKeyDown}
        />
      ))}
    </div>
  )
}

/**
 * Interactive Course plugin settings panel displayed inside DSH's Plugin Manager
 * under `@deepseek-ai/dsh-course-bundle`.
 * @param props - injected preference/status hooks, preference updater, sample synthesizer, and translator.
 * @returns plugin settings panel section.
 */
export function CourseBundleSettings({
  useAudioPreferences,
  useTtsStatus,
  useSttStatus,
  useAccountSignIn,
  updatePreferences,
  configureVoice,
  signIn,
  synthesizeSample,
  audioOutput,
  t,
}: CourseBundleSettingsProps): ReactNode {
  const prefs = typeof useAudioPreferences === 'function'
    ? useAudioPreferences(s => s)
    : { voiceMode: 'dual' as const, playbackRate: 1 as const, silentMode: false }
  const ttsStatus = typeof useTtsStatus === 'function'
    ? useTtsStatus(s => s)
    : { state: 'unavailable' as const }
  const sttStatus = typeof useSttStatus === 'function'
    ? useSttStatus(s => s)
    : { available: false, languages: [] }
  const canSignIn = typeof useAccountSignIn === 'function'
    ? useAccountSignIn(present => present)
    : false

  const [sampling, setSampling] = useState(false)
  const [sampleError, setSampleError] = useState<string | null>(null)
  const [voiceFailed, setVoiceFailed] = useState(false)
  const sampleAbortRef = useRef<AbortController | null>(null)

  const stopSample = useCallback(() => {
    sampleAbortRef.current?.abort()
    sampleAbortRef.current = null
    setSampling(false)
  }, [])

  useEffect(() => () => {
    stopSample()
  }, [stopSample])

  const reportedVoices = ttsStatus.synthesis?.voices
  const voiceOptions = useMemo<readonly { readonly value: CourseVoiceMode; readonly label: string }[]>(() => {
    const rawVoices = reportedVoices !== undefined && reportedVoices.length > 0
      ? reportedVoices
      : FALLBACK_VOICES
    const seen = new Set<string>(['dual'])
    const options: { readonly value: CourseVoiceMode; readonly label: string }[] = [
      { value: 'dual', label: t('settings.voiceDual') },
    ]
    for (const voice of rawVoices) {
      if (seen.has(voice)) continue
      seen.add(voice)
      const localeKey = KNOWN_VOICE_KEYS.get(voice)
      options.push({
        value: voice,
        label: localeKey === undefined ? voice : t(localeKey),
      })
    }
    return options
  }, [reportedVoices, t])

  const rateOptions = useMemo<readonly SegmentedOption<CoursePlaybackRate>[]>(
    () => COURSE_PLAYBACK_RATES.map(rate => ({
      value: rate,
      label: t('stage.speedBadge', { rate: String(rate) }),
    })),
    [t],
  )

  const handleVoiceChange = useCallback((mode: CourseVoiceMode) => {
    setVoiceFailed(false)
    updatePreferences?.({ voiceMode: mode })
    if (mode !== 'dual' && configureVoice !== undefined) {
      void configureVoice(mode).catch((_refused: unknown) => {
        setVoiceFailed(true)
      })
    }
  }, [updatePreferences, configureVoice])

  const handleRateChange = useCallback((rate: CoursePlaybackRate) => {
    updatePreferences?.({ playbackRate: rate })
  }, [updatePreferences])

  const handleSilentChange = useCallback((checked: boolean) => {
    updatePreferences?.({ silentMode: checked })
  }, [updatePreferences])

  const handleToggleSample = useCallback(async () => {
    if (sampling) {
      stopSample()
      return
    }
    /* v8 ignore next -- sample button only renders when synthesizeSample and audioOutput are provided */
    if (synthesizeSample === undefined || audioOutput === undefined) return
    setSampleError(null)
    void audioOutput.unlock()
    const ac = new AbortController()
    sampleAbortRef.current = ac
    setSampling(true)
    try {
      const stream = synthesizeSample(prefs.voiceMode, t('settings.sampleLanguage'), ac.signal)
      async function* decodeFrames() {
        try {
          for await (const frame of stream) {
            /* v8 ignore next -- playPcmStream closes the iterator on abort */
            if (ac.signal.aborted) break
            const pcmBytes = decodeBase64Pcm(frame.pcm)
            if (pcmBytes.byteLength >= 2) {
              yield { pcmBytes, sampleRate: frame.sampleRate }
            }
          }
        } finally {
          stream.dispose?.()
        }
      }
      const handle = audioOutput.playPcmStream(decodeFrames(), 3200, ac.signal, prefs.playbackRate)
      await handle.finished
    } catch (err: unknown) {
      /* v8 ignore next -- playPcmStream resolves instead of rejecting on abort */
      if (!ac.signal.aborted) {
        setSampleError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (sampleAbortRef.current === ac) sampleAbortRef.current = null
      setSampling(false)
    }
  }, [sampling, stopSample, synthesizeSample, audioOutput, prefs.voiceMode, prefs.playbackRate, t])

  const handleSampleClick = useCallback(() => {
    void handleToggleSample()
  }, [handleToggleSample])

  const ttsReady = ttsStatus.state === 'ready'
  /* v8 ignore next -- voiceOptions always includes the "dual" option */
  const fallbackVoice = voiceOptions[0]?.value ?? 'dual'
  const effectiveVoice = voiceOptions.some(opt => opt.value === prefs.voiceMode)
    ? prefs.voiceMode
    : fallbackVoice

  return (
    <section className={css.root} data-testid="course-bundle-settings">
      <div className={css.headingRow}>
        <h3 className={css.heading}>{t('settings.title')}</h3>
        <div className={css.statusTags}>
          <Tag tone={ttsReady ? 'success' : 'quiet'} data-testid="course-settings-tts-tag">
            {ttsReady ? t('settings.ttsReady') : t('settings.ttsFallback')}
          </Tag>
          <Tag tone={sttStatus.available ? 'info' : 'quiet'} data-testid="course-settings-stt-tag">
            {sttStatus.available ? t('settings.sttReady') : t('settings.sttBrowser')}
          </Tag>
        </div>
      </div>

      {ttsStatus.state === 'sign-in-required' && (
        <p className={css.signInRow} role="status" data-testid="course-settings-signin-banner">
          <span>{t('settings.signInRequired')}</span>
          {canSignIn && signIn !== undefined && (
            <Button size="sm" data-testid="course-settings-signin-btn" onClick={signIn}>
              {t('settings.signIn')}
            </Button>
          )}
        </p>
      )}

      <div className={css.fieldRow}>
        <div className={css.fieldText}>
          <span className={css.fieldLabel}>{t('settings.voiceLabel')}</span>
          <span className={css.fieldHint}>{t('settings.voiceHint')}</span>
        </div>
        <div className={css.controls}>
          <SegmentedOptionGroup
            id="course-settings-voice"
            label={t('settings.voiceLabel')}
            value={effectiveVoice}
            options={voiceOptions}
            onChange={handleVoiceChange}
          />
          {synthesizeSample !== undefined && (
            <Button
              variant="outline"
              size="sm"
              disabled={!ttsReady || prefs.silentMode}
              data-testid="course-settings-sample-btn"
              onClick={handleSampleClick}
            >
              {sampling ? <IconStopFillRegular size={12} /> : <IconPlayOutlineRegular size={12} />}
              <span>{sampling ? t('settings.stopSample') : t('settings.previewVoice')}</span>
            </Button>
          )}
        </div>
      </div>

      {voiceFailed && (
        <p className={css.errorText} role="alert" data-testid="course-settings-voice-error">
          {t('settings.voiceFailed')}
        </p>
      )}

      <div className={css.fieldRow}>
        <div className={css.fieldText}>
          <span className={css.fieldLabel}>{t('settings.speedLabel')}</span>
          <span className={css.fieldHint}>{t('settings.speedHint')}</span>
        </div>
        <SegmentedOptionGroup
          id="course-settings-speed"
          label={t('settings.speedLabel')}
          value={prefs.playbackRate}
          options={rateOptions}
          onChange={handleRateChange}
        />
      </div>

      <div className={css.fieldRow}>
        <div className={css.fieldText}>
          <span className={css.fieldLabel}>{t('settings.silentModeLabel')}</span>
          <span className={css.fieldHint}>{t('settings.silentModeHint')}</span>
        </div>
        <Switch
          checked={prefs.silentMode}
          label={t('settings.silentModeLabel')}
          onChange={handleSilentChange}
        />
      </div>

      {sampleError !== null && (
        <p className={css.errorText} role="alert">{sampleError}</p>
      )}

      <p className={css.billing} data-testid="course-settings-billing">
        <span>{t('settings.billing')}</span>
        <span>{t('settings.languages')}</span>
        <a
          className={css.link}
          href={t('settings.guideUrl')}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('settings.guide')}
        </a>
      </p>
    </section>
  )
}
