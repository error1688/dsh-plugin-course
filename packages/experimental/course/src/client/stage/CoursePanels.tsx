/**
 * Dedicated visual sub-views for {@link CourseStageView}:
 * - {@link CourseIdleHero}: centered course-launch landing view with topic input,
 *   recommended topic pills, and an explicit link into the Pendulum Mock Demo.
 * - {@link CoursePlanningCard}: centered preparation card showing planning goal,
 *   target level tag, three-step verification progress, and cancel action.
 * - {@link CourseCheckpointCard}: elevated floating bottom card (collapsible to a
 *   single-line bar so learners can inspect/drag the simulation behind it).
 * @module @deepseek-ai/dsh-course/client/stage/CoursePanels
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular,
  IconChevronUpOutlineRegular,
  IconSparkleMedium,
  Pill,
  StateDot,
  Tag,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ActiveCheckpoint, CheckpointKind, VerifiedArtifact } from '../../types.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import css from './CourseStage.module.css'

function checkpointKindLocaleKey(kind: CheckpointKind): CourseLocaleKey {
  switch (kind) {
    case 'single_choice': return 'stage.checkpointKindSingleChoice'
    case 'short_answer': return 'stage.checkpointKindShortAnswer'
    case 'predict_sim': return 'stage.checkpointKindPredictSim'
  }
}

const TOPIC_SUGGESTION_KEYS: readonly CourseLocaleKey[] = [
  'stage.topicSuggestion1',
  'stage.topicSuggestion2',
  'stage.topicSuggestion3',
  'stage.topicSuggestion4',
]

function TopicSuggestionPill({
  label,
  onSelect,
}: {
  readonly label: string
  readonly onSelect: (topic: string) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelect(label)
  }, [label, onSelect])
  return (
    <Pill className={css.suggestionPill} onClick={handleClick}>
      {label}
    </Pill>
  )
}

/** Inputs of {@link CourseIdleHero}. */
export interface CourseIdleHeroProps extends PropsLocale<typeof NS> {
  readonly onStartCourse?: ((topic: string) => void | Promise<void>) | undefined
  readonly onOpenDemo: () => void
  readonly completedSummary?: string | null | undefined
}

/**
 * Render the centered Idle landing screen so the empty course tab invites
 * starting a real lesson while keeping the 5-beat pendulum demo one click away.
 * @param props - start callback, demo launcher, optional completed-course summary, and translator.
 * @returns centered idle hero element.
 */
export function CourseIdleHero({
  onStartCourse,
  onOpenDemo,
  completedSummary = null,
  t,
}: CourseIdleHeroProps): ReactNode {
  const [topic, setTopic] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const handleSubmit = useCallback(
    async (event: SyntheticEvent<HTMLFormElement>) => {
      event.preventDefault()
      const trimmed = topic.trim()
      if (trimmed.length === 0 || submitting || onStartCourse === undefined) return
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

  const handleSelectSuggestion = useCallback((suggestion: string) => {
    setTopic(suggestion)
    inputRef.current?.focus()
  }, [])

  return (
    <div className={css.idleHero} data-testid="course-quick-start">
      {completedSummary !== null && completedSummary.length > 0 && (
        <div className={css.completedCard} role="status">
          <StateDot state="done" size={10} />
          <span>{t('stage.completedNotice', { summary: completedSummary })}</span>
        </div>
      )}

      <div className={css.idleCenter}>
        <div className={css.idleIconTile} aria-hidden="true">
          <IconSparkleMedium size={24} />
        </div>
        <h2 className={css.idleTitle}>{t('stage.quickStartTitle')}</h2>
        <p className={css.idleSubtitle}>{t('stage.quickStartSubtitle')}</p>

        {onStartCourse !== undefined && (
          <>
            <form
              className={css.idleComposer}
              onSubmit={(event) => { void handleSubmit(event) }}
            >
              <input
                ref={inputRef}
                type="text"
                className={css.idleInput}
                aria-label={t('stage.quickStartTitle')}
                placeholder={t('stage.quickStartPlaceholder')}
                value={topic}
                disabled={submitting}
                onChange={(event) => { setTopic(event.target.value) }}
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={submitting || topic.trim().length === 0}
              >
                {t('stage.quickStartButton')}
              </Button>
            </form>

            <div className={css.suggestionRow}>
              {TOPIC_SUGGESTION_KEYS.map((key) => {
                const label = t(key)
                return (
                  <TopicSuggestionPill
                    key={key}
                    label={label}
                    onSelect={handleSelectSuggestion}
                  />
                )
              })}
            </div>

            <p className={css.idleHint}>{t('stage.quickStartHint')}</p>
          </>
        )}
      </div>

      <button
        type="button"
        className={css.demoLinkButton}
        data-testid="course-enter-demo"
        onClick={onOpenDemo}
      >
        <span>{t('stage.quickStartDemoLink')}</span>
        <IconChevronRightOutlineRegular size={14} />
      </button>
    </div>
  )
}

/** Inputs of {@link CoursePlanningCard}. */
export interface CoursePlanningCardProps extends PropsLocale<typeof NS> {
  readonly topic: string
  readonly goal: string | null
  readonly targetLevel: string | null
  readonly verifiedArtifacts: readonly VerifiedArtifact[]
  readonly onAbortCourse?: (() => void | Promise<void>) | undefined
}

const PLANNING_STEPS: readonly {
  readonly kind: VerifiedArtifact['kind']
  readonly labelKey: CourseLocaleKey
}[] = [
  { kind: 'math', labelKey: 'stage.planningStepMath' },
  { kind: 'code', labelKey: 'stage.planningStepCode' },
  { kind: 'sim', labelKey: 'stage.planningStepSim' },
]

/**
 * Render the centered lesson-preparation card during `PLANNING`, hiding empty
 * teaching panes until the outline commits.
 * @param props - topic, planning goal, optional target level, verified artifacts, and abort callback.
 * @returns planning progress card element.
 */
export function CoursePlanningCard({
  topic,
  goal,
  targetLevel,
  verifiedArtifacts,
  onAbortCourse,
  t,
}: CoursePlanningCardProps): ReactNode {
  const handleAbortClick = useCallback(() => {
    void onAbortCourse?.()
  }, [onAbortCourse])

  return (
    <div className={css.planningWrap} role="status" data-testid="course-planning-card">
      <section className={css.planningCard}>
        <div className={css.planningHeader}>
          <div className={css.planningStatusRow}>
            <StateDot state="ongoing" size={16} />
            <span className={css.planningStatusLabel}>{t('stage.planningTitle')}</span>
          </div>
          {targetLevel !== null && targetLevel.length > 0 && (
            <Tag tone="neutral">{targetLevel}</Tag>
          )}
        </div>

        <h3 className={css.planningTopic}>{topic}</h3>
        {goal !== null && goal.length > 0 && (
          <p className={css.planningGoal}>{goal}</p>
        )}

        <ul className={css.planningChecklist}>
          {PLANNING_STEPS.map((step) => {
            const matches = verifiedArtifacts.filter(item => item.kind === step.kind)
            const done = matches.length > 0
            return (
              <li key={step.kind} className={css.planningItem}>
                <StateDot
                  appearance="step"
                  state={done ? 'done' : 'idle'}
                  size={16}
                  className={css.planningDot}
                />
                <div className={css.planningItemBody}>
                  <span className={clsx(css.planningItemLabel, done && css.planningItemDone)}>
                    {t(step.labelKey)}
                  </span>
                  {matches.map(artifact => (
                    <span key={`${artifact.kind}-${artifact.label}`} className={css.planningArtifact}>
                      {artifact.summary ? `${artifact.label} · ${artifact.summary}` : artifact.label}
                    </span>
                  ))}
                </div>
              </li>
            )
          })}
        </ul>

        {onAbortCourse !== undefined && (
          <div className={css.planningFooter}>
            <Button
              variant="ghost"
              size="sm"
              data-testid="course-abort-button"
              onClick={handleAbortClick}
            >
              {t('stage.planningCancel')}
            </Button>
          </div>
        )}
      </section>
    </div>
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
 * Render the active interactive checkpoint as an elevated floating bottom card
 * (`single_choice`, `short_answer`, or `predict_sim`) that can collapse to a
 * single bar so learners can freely inspect or drag the stage behind it.
 * @param props - active checkpoint metadata, current sim readout summary, and callbacks.
 * @returns floating checkpoint sheet element.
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
  const [collapsed, setCollapsed] = useState(false)
  const openedAtRef = useRef<number>(Date.now())

  useEffect(() => {
    setSelectedOption(null)
    setDraft('')
    setSubmitting(false)
    setCollapsed(false)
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

  const handleSkipClick = useCallback(() => {
    void handleSkip()
  }, [handleSkip])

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
  const collapseLabel = collapsed ? t('stage.checkpointExpand') : t('stage.checkpointCollapse')

  return (
    <section
      className={clsx(css.checkpointSheet, collapsed && css.checkpointSheetCollapsed)}
      aria-label={t('stage.phaseCheckpoint')}
      data-testid="course-checkpoint-card"
      data-checkpoint-kind={checkpoint.kind}
    >
      <div className={css.checkpointHeader}>
        <div className={css.checkpointHeaderLeft}>
          <Tag tone="info">{t(checkpointKindLocaleKey(checkpoint.kind))}</Tag>
          {collapsed ? (
            <span className={css.checkpointCollapsedTitle}>{checkpoint.question}</span>
          ) : (
            <Tag tone="quiet">
              {checkpoint.allowSkip ? t('stage.checkpointAllowSkip') : t('stage.checkpointNoSkip')}
            </Tag>
          )}
        </div>
        <Tooltip label={collapseLabel} side="top" portal>
          <button
            type="button"
            className={css.iconBtn}
            aria-label={collapseLabel}
            aria-expanded={!collapsed}
            onClick={() => { setCollapsed(prev => !prev) }}
          >
            {collapsed
              ? <IconChevronUpOutlineRegular size={14} />
              : <IconChevronDownOutlineRegular size={14} />}
          </button>
        </Tooltip>
      </div>

      {!collapsed && (
        <>
          <p className={css.checkpointQuestion}>{checkpoint.question}</p>
          <form className={css.checkpointForm} onSubmit={(event) => { void handleSubmit(event) }}>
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
                      className={clsx(css.checkpointOption, selected && css.checkpointOptionSelected)}
                      onClick={() => { setSelectedOption(option.id) }}
                    >
                      <span className={clsx(css.radioCircle, selected && css.radioCircleSelected)} aria-hidden="true" />
                      <span className={css.checkpointOptionId}>{option.id}</span>
                      <span className={css.checkpointOptionLabel}>{option.label}</span>
                    </button>
                  )
                })}
              </div>
            )}

            {checkpoint.kind === 'predict_sim' && simSnapshotSummary.length > 0 && (
              <div className={css.checkpointSimBar}>
                <span className={css.checkpointSimText}>
                  {t('stage.checkpointSimSnapshot', { snapshot: simSnapshotSummary })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  onClick={handleAttachSimSnapshot}
                >
                  {t('stage.checkpointAttachSimSnapshot')}
                </Button>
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
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={submitting}
                      onClick={handleSkipClick}
                    >
                      {t('stage.checkpointSkip')}
                    </Button>
                  )}
                  {onSubmitCheckpoint !== undefined && (
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={!canSubmit}
                    >
                      {submitLabel}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </form>
        </>
      )}
    </section>
  )
}
