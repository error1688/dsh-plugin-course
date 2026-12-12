/**
 * Focused sub-panels extracted from {@link CourseStageView}: the interactive
 * comprehension checkpoint card and the idle quick-start lesson launcher card.
 * @module @deepseek-ai/dsh-course/client/stage/CoursePanels
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ActiveCheckpoint, CheckpointKind } from '../../types.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import css from './CourseStage.module.css'

function checkpointKindLocaleKey(kind: CheckpointKind): CourseLocaleKey {
  switch (kind) {
    case 'single_choice': return 'stage.checkpointKindSingleChoice'
    case 'short_answer': return 'stage.checkpointKindShortAnswer'
    case 'predict_sim': return 'stage.checkpointKindPredictSim'
  }
}

/** Inputs of {@link CourseQuickStartCard}. */
export interface CourseQuickStartCardProps extends PropsLocale<typeof NS> {
  readonly onStartCourse: (topic: string) => void | Promise<void>
}

/**
 * Render an inline lesson-launch card when the course stage opens on an idle Session
 * so learners can start a live interactive course directly from the stage.
 * @param props - start callback and localized translator.
 * @returns quick-start card element.
 */
export function CourseQuickStartCard({ onStartCourse, t }: CourseQuickStartCardProps): ReactNode {
  const [topic, setTopic] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = useCallback(
    async (event: SyntheticEvent<HTMLFormElement>) => {
      event.preventDefault()
      const trimmed = topic.trim()
      if (trimmed.length === 0 || submitting) return
      setSubmitting(true)
      try {
        await onStartCourse(trimmed)
        setTopic('')
      } finally {
        setSubmitting(false)
      }
    },
    [topic, submitting, onStartCourse],
  )

  return (
    <section className={css.quickStartCard} data-testid="course-quick-start">
      <span className={css.quickStartTitle}>{t('stage.quickStartTitle')}</span>
      <form className={css.quickStartForm} onSubmit={(event) => { void handleSubmit(event) }}>
        <input
          type="text"
          className={css.quickStartInput}
          aria-label={t('stage.quickStartTitle')}
          placeholder={t('stage.quickStartPlaceholder')}
          value={topic}
          disabled={submitting}
          onChange={(event) => { setTopic(event.target.value) }}
        />
        <button
          type="submit"
          className={`${css.btn} ${css.btnPrimary}`}
          disabled={submitting || topic.trim().length === 0}
        >
          {t('stage.quickStartButton')}
        </button>
      </form>
      <span className={css.quickStartHint}>{t('stage.quickStartHint')}</span>
    </section>
  )
}

/** Inputs of {@link CourseCheckpointCard}. */
export interface CourseCheckpointCardProps extends PropsLocale<typeof NS> {
  readonly checkpoint: ActiveCheckpoint
  readonly simSnapshotSummary: string
  readonly onSubmitCheckpoint?: ((
    checkpointId: string,
    answer: string,
    elapsedMs: number,
  ) => void | Promise<void>) | undefined
  readonly onSkipCheckpoint?: ((checkpointId: string) => void | Promise<void>) | undefined
}

/**
 * Render the active interactive checkpoint card (`single_choice`, `short_answer`,
 * or `predict_sim`) with elapsed-time tracking, simulation parameter attachment,
 * and optional skip control.
 * @param props - active checkpoint metadata, current sim readout summary, and callbacks.
 * @returns checkpoint card element.
 */
export function CourseCheckpointCard({
  checkpoint,
  simSnapshotSummary,
  onSubmitCheckpoint,
  onSkipCheckpoint,
  t,
}: CourseCheckpointCardProps): ReactNode {
  const [selectedOption, setSelectedOption] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const openedAtRef = useRef<number>(Date.now())

  useEffect(() => {
    setSelectedOption(null)
    setDraft('')
    setSubmitting(false)
    openedAtRef.current = Date.now()
  }, [checkpoint.checkpointId])

  const hasAnswer = checkpoint.kind === 'single_choice'
    ? selectedOption !== null
    : draft.trim().length > 0
  const canSubmit = onSubmitCheckpoint !== undefined && !submitting && hasAnswer

  const handleSubmit = useCallback(
    async (event: SyntheticEvent<HTMLFormElement>) => {
      event.preventDefault()
      if (onSubmitCheckpoint === undefined || submitting) return
      const rawAnswer = checkpoint.kind === 'single_choice'
        ? (selectedOption ?? '')
        : draft.trim()
      if (rawAnswer.length === 0) return
      const elapsedMs = Math.max(0, Date.now() - openedAtRef.current)
      setSubmitting(true)
      try {
        await onSubmitCheckpoint(checkpoint.checkpointId, rawAnswer, elapsedMs)
      } finally {
        setSubmitting(false)
      }
    },
    [checkpoint, onSubmitCheckpoint, submitting, selectedOption, draft],
  )

  const handleSkip = useCallback(async () => {
    if (!checkpoint.allowSkip || onSkipCheckpoint === undefined || submitting) return
    setSubmitting(true)
    try {
      await onSkipCheckpoint(checkpoint.checkpointId)
    } finally {
      setSubmitting(false)
    }
  }, [checkpoint, onSkipCheckpoint, submitting])

  const handleAttachSimSnapshot = useCallback(() => {
    if (simSnapshotSummary.length === 0) return
    setDraft((prev) => {
      const trimmed = prev.trim()
      if (trimmed.length > 0) return `${trimmed} (${simSnapshotSummary})`
      return simSnapshotSummary
    })
  }, [simSnapshotSummary])

  const placeholder = checkpoint.kind === 'predict_sim'
    ? t('stage.checkpointPredictPlaceholder')
    : t('stage.checkpointShortAnswerPlaceholder')
  const submitLabel = submitting ? t('stage.checkpointSubmitting') : t('stage.checkpointSubmit')

  return (
    <section
      className={css.checkpointCard}
      aria-label={t('stage.phaseCheckpoint')}
      data-testid="course-checkpoint-card"
      data-checkpoint-kind={checkpoint.kind}
    >
      <div className={css.checkpointHeader}>
        <span>
          {t('stage.checkpointTitle', {
            kind: t(checkpointKindLocaleKey(checkpoint.kind)),
          })}
        </span>
        <span>
          {checkpoint.allowSkip ? t('stage.checkpointAllowSkip') : t('stage.checkpointNoSkip')}
        </span>
      </div>
      <p className={css.checkpointQuestion}>{checkpoint.question}</p>
      <form onSubmit={(event) => { void handleSubmit(event) }}>
        {checkpoint.kind === 'single_choice' && checkpoint.options !== undefined && checkpoint.options.length > 0 && (
          <div className={css.checkpointOptions} role="radiogroup" aria-label={t('stage.checkpointAnswerLabel')}>
            {checkpoint.options.map((option) => {
              const selected = selectedOption === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={submitting || onSubmitCheckpoint === undefined}
                  className={selected ? `${css.checkpointOption} ${css.checkpointOptionSelected}` : css.checkpointOption}
                  onClick={() => { setSelectedOption(option.id) }}
                >
                  <span className={css.checkpointOptionId}>{option.id}.</span>
                  <span>{option.label}</span>
                </button>
              )
            })}
          </div>
        )}

        {checkpoint.kind === 'predict_sim' && simSnapshotSummary.length > 0 && (
          <div className={css.checkpointSimBar}>
            <span>{t('stage.checkpointSimSnapshot', { snapshot: simSnapshotSummary })}</span>
            <button
              type="button"
              className={css.btn}
              disabled={submitting}
              onClick={handleAttachSimSnapshot}
            >
              {t('stage.checkpointAttachSimSnapshot')}
            </button>
          </div>
        )}

        {(checkpoint.kind === 'short_answer' || checkpoint.kind === 'predict_sim') && (
          <textarea
            className={css.checkpointInput}
            rows={2}
            aria-label={t('stage.checkpointAnswerLabel')}
            placeholder={placeholder}
            value={draft}
            disabled={submitting || onSubmitCheckpoint === undefined}
            onChange={(event) => { setDraft(event.target.value) }}
          />
        )}

        <div className={css.checkpointActions}>
          <span className={css.checkpointFooter}>{t('stage.checkpointWaiting')}</span>
          {(onSubmitCheckpoint !== undefined || (checkpoint.allowSkip && onSkipCheckpoint !== undefined)) && (
            <div className={css.checkpointButtons}>
              {checkpoint.allowSkip && onSkipCheckpoint !== undefined && (
                <button
                  type="button"
                  className={css.btn}
                  disabled={submitting}
                  onClick={() => { void handleSkip() }}
                >
                  {t('stage.checkpointSkip')}
                </button>
              )}
              {onSubmitCheckpoint !== undefined && (
                <button
                  type="submit"
                  className={`${css.btn} ${css.btnPrimary}`}
                  disabled={!canSubmit}
                >
                  {submitLabel}
                </button>
              )}
            </div>
          )}
        </div>
      </form>
    </section>
  )
}
