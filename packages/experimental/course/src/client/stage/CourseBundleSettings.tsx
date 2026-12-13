/**
 * Plugin Manager bundle settings card (`plugins.bundle.config` for
 * `@deepseek-ai/dsh-course-bundle`) offering voice mode (`dual | stella | tide`),
 * live sample auditioning, pitch-preserving WSOLA default speed (`0.75x–1.75x`),
 * and silent text-only mode toggle.
 * @module @deepseek-ai/dsh-course/client/stage/CourseBundleSettings
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Button,
  IconPlayOutlineRegular,
  IconStopFillRegular,
  SegmentedControl,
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
import type { NS } from '../locales.ts'
import css from './CourseBundleSettings.module.css'

/** Host sample stream callback injected into {@link CourseBundleSettings}. */
export type CourseSampleSynthesizer = (
  voice: string,
  signal: AbortSignal,
) => AsyncIterable<CourseBeatAudioFrame> & { dispose?(): void }

/** Injected contract supplied by `mountCourse` for `'plugins.bundle.config'`. */
export interface CourseBundleSettingsInjected {
  readonly hooks: {
    readonly audioPreferences: ObservableSnapshot<CourseAudioPreferences>
    readonly ttsStatus: ObservableSnapshot<CourseTtsStatus>
    readonly sttStatus: ObservableSnapshot<CourseSttStatus>
  }
  readonly updatePreferences: (patch: Partial<CourseAudioPreferences>) => void
  readonly synthesizeSample?: CourseSampleSynthesizer | undefined
  readonly audioOutput: CourseAudioOutput
}

/** Composed props for {@link CourseBundleSettings}. */
export type CourseBundleSettingsProps =
  & Partial<InjectFace<CourseBundleSettingsInjected>>
  & PropsLocale<typeof NS>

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
  updatePreferences,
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

  const [sampling, setSampling] = useState(false)
  const [sampleError, setSampleError] = useState<string | null>(null)
  const sampleAbortRef = useRef<AbortController | null>(null)

  const stopSample = useCallback(() => {
    sampleAbortRef.current?.abort()
    sampleAbortRef.current = null
    setSampling(false)
  }, [])

  useEffect(() => () => {
    stopSample()
  }, [stopSample])

  const voiceOptions = useMemo<readonly { readonly value: CourseVoiceMode; readonly label: string }[]>(() => [
    { value: 'dual', label: t('settings.voiceDual') },
    { value: 'stella', label: t('settings.voiceStella') },
    { value: 'tide', label: t('settings.voiceTide') },
  ], [t])

  const rateOptions = useMemo<readonly { readonly value: string; readonly label: string }[]>(
    () => COURSE_PLAYBACK_RATES.map(rate => ({
      value: String(rate),
      label: t('stage.speedBadge', { rate: String(rate) }),
    })),
    [t],
  )

  const handleVoiceChange = useCallback((mode: CourseVoiceMode) => {
    updatePreferences?.({ voiceMode: mode })
  }, [updatePreferences])

  const handleRateChange = useCallback((raw: string) => {
    const num = Number(raw) as CoursePlaybackRate
    if ((COURSE_PLAYBACK_RATES as readonly number[]).includes(num)) {
      updatePreferences?.({ playbackRate: num })
    }
  }, [updatePreferences])

  const handleSilentChange = useCallback((checked: boolean) => {
    updatePreferences?.({ silentMode: checked })
  }, [updatePreferences])

  const handleToggleSample = useCallback(async () => {
    if (sampling) {
      stopSample()
      return
    }
    if (synthesizeSample === undefined || audioOutput === undefined) return
    setSampleError(null)
    void audioOutput.unlock()
    const ac = new AbortController()
    sampleAbortRef.current = ac
    setSampling(true)
    try {
      const stream = synthesizeSample(prefs.voiceMode, ac.signal)
      async function* decodeFrames() {
        try {
          for await (const frame of stream) {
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
      if (!ac.signal.aborted) {
        setSampleError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (sampleAbortRef.current === ac) sampleAbortRef.current = null
      setSampling(false)
    }
  }, [sampling, stopSample, synthesizeSample, audioOutput, prefs.voiceMode, prefs.playbackRate])

  const handleSampleClick = useCallback(() => {
    void handleToggleSample()
  }, [handleToggleSample])

  const ttsReady = ttsStatus.state === 'ready'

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

      <div className={css.fieldRow}>
        <div className={css.fieldText}>
          <span className={css.fieldLabel}>{t('settings.voiceLabel')}</span>
          <span className={css.fieldHint}>{t('settings.voiceHint')}</span>
        </div>
        <div className={css.controls}>
          <SegmentedControl
            id="course-settings-voice"
            label={t('settings.voiceLabel')}
            value={prefs.voiceMode}
            options={voiceOptions}
            onChange={handleVoiceChange}
          />
          {synthesizeSample !== undefined && (
            <Button
              variant="outline"
              size="sm"
              disabled={!ttsReady}
              data-testid="course-settings-sample-btn"
              onClick={handleSampleClick}
            >
              {sampling ? <IconStopFillRegular size={12} /> : <IconPlayOutlineRegular size={12} />}
              <span>{sampling ? t('settings.stopSample') : t('settings.previewVoice')}</span>
            </Button>
          )}
        </div>
      </div>

      <div className={css.fieldRow}>
        <div className={css.fieldText}>
          <span className={css.fieldLabel}>{t('settings.speedLabel')}</span>
          <span className={css.fieldHint}>{t('settings.speedHint')}</span>
        </div>
        <SegmentedControl
          id="course-settings-speed"
          label={t('settings.speedLabel')}
          value={String(prefs.playbackRate)}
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
    </section>
  )
}
