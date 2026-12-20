/**
 * Click-to-record learner voice input button bridging microphone capture to Host
 * `ctx.speechToText` (`course.transcribeVoice`), with automatic browser
 * `SpeechRecognition` fallback when Host STT is unavailable.
 * @module @deepseek-ai/dsh-course/client/stage/CourseVoiceButton
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconLoadingOutlineRegular,
  IconMicrophoneOutlineRegular,
  IconStopFillRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CourseTranscribeVoiceRequest, CourseTranscribeVoiceValue } from '../../types.ts'
import {
  isBrowserSpeechRecognitionSupported,
  isMicRecordingSupported,
  startBrowserSpeechRecognition,
  startMicWavRecording,
  type VoiceRecordingHandle,
} from '../audio/voice-recorder.ts'
import type { NS } from '../locales.ts'
import css from './CourseVoiceButton.module.css'

/** Host STT transcription callback injected from `CourseStageTab` / `CourseStageView`. */
export type CourseVoiceTranscriber = (
  request: CourseTranscribeVoiceRequest,
  signal: AbortSignal,
) => Promise<CourseTranscribeVoiceValue>

/** Inputs of {@link CourseVoiceButton}. */
export interface CourseVoiceButtonProps extends PropsLocale<typeof NS> {
  /** Called with non-empty recognized speech text. */
  readonly onTranscript: (text: string) => void
  /** Optional Host `course.transcribeVoice` bridge; falls back to browser SpeechRecognition when absent. */
  readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined
  /** Whether Host `ctx.speechToText` reports ready/standby availability. */
  readonly hostSttAvailable?: boolean | undefined
  /** Optional language hint (`auto`, `zh`, `en`, `ja`, etc.). */
  readonly language?: string | undefined
  readonly disabled?: boolean | undefined
  readonly testId?: string | undefined
}

type VoicePhase = 'idle' | 'recording' | 'transcribing'

/**
 * Compact click-to-record microphone button usable inside Raise-Hand popovers,
 * Checkpoint short-answer / Feynman teach-back inputs, and Roleplay Stage composers.
 * @param props - transcript sink, optional Host STT bridge, availability flags, and translator.
 * @returns accessible microphone input button.
 */
export function CourseVoiceButton({
  onTranscript,
  onTranscribeVoice,
  hostSttAvailable = false,
  language,
  disabled = false,
  testId = 'course-voice-input-btn',
  t,
}: CourseVoiceButtonProps): ReactNode {
  const [phase, setPhase] = useState<VoicePhase>('idle')
  const [errorText, setErrorText] = useState<string | null>(null)
  const micHandleRef = useRef<VoiceRecordingHandle | null>(null)
  const recognitionRef = useRef<{ stop(): void; cancel(): void } | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const canUseHostStt = hostSttAvailable && onTranscribeVoice !== undefined && isMicRecordingSupported()
  const canUseBrowserStt = isBrowserSpeechRecognitionSupported()
  const canRecord = canUseHostStt || canUseBrowserStt

  useEffect(() => () => {
    abortRef.current?.abort()
    micHandleRef.current?.cancel()
    recognitionRef.current?.cancel()
  }, [])

  const handleToggle = useCallback(async () => {
    /* v8 ignore next -- button is disabled when disabled || !canRecord */
    if (disabled || !canRecord) return
    setErrorText(null)

    if (phase === 'recording') {
      if (micHandleRef.current !== null && onTranscribeVoice !== undefined) {
        const handle = micHandleRef.current
        micHandleRef.current = null
        setPhase('transcribing')
        const ac = new AbortController()
        abortRef.current = ac
        try {
          const clip = await handle.stop()
          const result = await onTranscribeVoice(
            {
              audioBase64: clip.audioBase64,
              ...(language === undefined ? {} : { language }),
            },
            ac.signal,
          )
          const text = result.text.trim()
          if (text.length > 0) {
            onTranscript(text)
          }
        } catch (err: unknown) {
          if (!ac.signal.aborted) {
            setErrorText(err instanceof Error ? err.message : String(err))
          }
        } finally {
          /* v8 ignore next -- only one transcription runs at a time while button is disabled */
          if (abortRef.current === ac) abortRef.current = null
          setPhase('idle')
        }
        return
      }
      /* v8 ignore next -- recognitionRef is active in browser STT recording mode */
      if (recognitionRef.current !== null) {
        recognitionRef.current.stop()
      }
      return
    }

    /* v8 ignore next -- button is disabled while transcribing and recording returned above */
    if (phase !== 'idle') return

    if (canUseHostStt) {
      try {
        const handle = await startMicWavRecording()
        micHandleRef.current = handle
        setPhase('recording')
      } catch (err: unknown) {
        setErrorText(err instanceof Error ? err.message : String(err))
        setPhase('idle')
      }
      return
    }

    const ac = new AbortController()
    abortRef.current = ac
    setPhase('recording')
    const rec = startBrowserSpeechRecognition({ lang: language, signal: ac.signal })
    recognitionRef.current = rec
    try {
      const transcript = await rec.finished
      if (transcript.length > 0) {
        onTranscript(transcript)
      }
    } catch (err: unknown) {
      /* v8 ignore next -- startBrowserSpeechRecognition resolves on abort and wraps failures as Error */
      if (!ac.signal.aborted) {
        /* v8 ignore next -- startBrowserSpeechRecognition rejects only with Error instances */
        setErrorText(err instanceof Error ? err.message : String(err))
      }
    } finally {
      /* v8 ignore next -- only one recognition runs at a time while recording */
      if (recognitionRef.current === rec) recognitionRef.current = null
      /* v8 ignore next -- only one recognition runs at a time while recording */
      if (abortRef.current === ac) abortRef.current = null
      setPhase('idle')
    }
  }, [disabled, canRecord, phase, onTranscribeVoice, language, onTranscript, canUseHostStt])

  const handleClick = useCallback(() => {
    void handleToggle()
  }, [handleToggle])

  const label = phase === 'recording'
    ? t('voice.stopRecording')
    : phase === 'transcribing'
      ? t('voice.transcribing')
      : canRecord
        ? t('voice.startRecording')
        : t('voice.unavailable')

  return (
    <>
      <Tooltip label={label} side="top" portal>
        <button
          type="button"
          className={clsx(
            css.voiceBtn,
            phase === 'recording' && css.voiceBtnRecording,
            phase === 'transcribing' && css.voiceBtnTranscribing,
          )}
          aria-label={label}
          aria-pressed={phase === 'recording'}
          disabled={disabled || !canRecord || phase === 'transcribing'}
          data-testid={testId}
          data-voice-phase={phase}
          onClick={handleClick}
        >
          {phase === 'recording' ? (
            <IconStopFillRegular size={13} />
          ) : phase === 'transcribing' ? (
            <IconLoadingOutlineRegular size={13} className={css.spinner} />
          ) : (
            <IconMicrophoneOutlineRegular size={14} />
          )}
        </button>
      </Tooltip>
      {errorText !== null && (
        <span className={css.errorNote} role="status" data-testid={`${testId}-error`}>
          {errorText}
        </span>
      )}
    </>
  )
}
