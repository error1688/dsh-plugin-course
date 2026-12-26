/**
 * Dedicated visual sub-views for {@link CourseStageView}:
 * - {@link CourseIdleHero}: centered course-launch landing view with topic input,
 *   recommended topic pills, and an explicit link into the Pendulum Mock Demo.
 * - {@link CoursePlanningCard}: centered preparation card showing planning goal,
 *   target level tag, three-step verification progress, and cancel action.
 * - {@link CourseCheckpointCard}: bottom-docked checkpoint panel below the stage
 *   surface (collapsible to a compact bar so learners can maximize stage space).
 * @module @deepseek-ai/dsh-course/client/stage/CoursePanels
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode, SyntheticEvent } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular,
  IconChevronUpOutlineRegular,
  IconCloseOutlineRegular,
  IconLightOutlineRegular,
  IconSearchOutlineRegular,
  IconSendOutlineRegular,
  IconSparkleMedium,
  MarkdownText,
  type MarkdownLabels,
  Pill,
  StateDot,
  type StateDotState,
  Tag,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  ActiveCheckpoint,
  CheckpointKind,
  CourseOutlineChapter,
  CourseStartMode,
  PedagogyMode,
  VerifiedArtifact,
} from '../../types.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import { CourseVoiceButton, type CourseVoiceTranscriber } from './CourseVoiceButton.tsx'
import { formatElapsedSeconds } from './stage-helpers.ts'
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
  'stage.topicSuggestion5',
  'stage.topicSuggestion6',
]

/** Optional quick-start preferences selected on the Idle Hero. */
export interface CourseStartPreferences {
  readonly targetLevel?: string | undefined
  readonly outlineGoal?: string | undefined
  readonly startMode?: CourseStartMode | undefined
  readonly pedagogyMode?: PedagogyMode | undefined
}

const LEVEL_OPTIONS: readonly { readonly id: string; readonly labelKey: CourseLocaleKey }[] = [
  { id: 'beginner', labelKey: 'stage.prefLevelBeginner' },
  { id: 'intermediate', labelKey: 'stage.prefLevelIntermediate' },
  { id: 'advanced', labelKey: 'stage.prefLevelAdvanced' },
]

function localizeTargetLevel(level: string, t: PropsLocale<typeof NS>['t']): string {
  const normalized = level.trim().toLowerCase()
  const matched = LEVEL_OPTIONS.find(option => option.id === normalized)
  return matched === undefined ? level : t(matched.labelKey)
}

const STYLE_OPTIONS: readonly {
  readonly id: string
  readonly mode: PedagogyMode
  readonly labelKey: CourseLocaleKey
}[] = [
  { id: 'lecture', mode: 'lecture', labelKey: 'stage.prefStyleLecture' },
  { id: 'socratic', mode: 'socratic', labelKey: 'stage.prefStyleSocratic' },
  { id: 'handson', mode: 'workshop', labelKey: 'stage.prefStyleHandsOn' },
  { id: 'feynman', mode: 'feynman', labelKey: 'mode.feynman' },
  { id: 'roleplay', mode: 'roleplay', labelKey: 'mode.roleplay' },
  { id: 'podcast', mode: 'podcast', labelKey: 'mode.podcast' },
]

const PACE_OPTIONS: readonly { readonly id: string; readonly labelKey: CourseLocaleKey }[] = [
  { id: 'quick', labelKey: 'stage.prefPaceQuick' },
  { id: 'deep', labelKey: 'stage.prefPaceDeep' },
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

function PreferencePill({
  id,
  label,
  active,
  testId,
  onToggle,
}: {
  readonly id: string
  readonly label: string
  readonly active: boolean
  readonly testId: string
  readonly onToggle: (id: string) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onToggle(id)
  }, [id, onToggle])
  return (
    <Pill
      active={active}
      className={clsx(css.prefPill, active && css.prefPillActive)}
      data-testid={testId}
      onClick={handleClick}
    >
      {label}
    </Pill>
  )
}

/** Inputs of {@link CourseIdleHero}. */
export interface CourseIdleHeroProps extends PropsLocale<typeof NS> {
  readonly onStartCourse?: ((
    topic: string,
    preferences?: CourseStartPreferences,
  ) => void | Promise<void>) | undefined
  readonly onOpenDemo: () => void
  readonly completedSummary?: string | null | undefined
  readonly prefillTopic?: {
    readonly topic: string
    readonly revision: number
    readonly predatesCourse?: boolean | undefined
  } | null | undefined
  readonly onReturnToCurrentLesson?: (() => void) | undefined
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
  prefillTopic = null,
  onReturnToCurrentLesson,
  t,
}: CourseIdleHeroProps): ReactNode {
  const [topic, setTopic] = useState('')
  const [selectedLevel, setSelectedLevel] = useState<string | null>(null)
  const [selectedStyle, setSelectedStyle] = useState<string | null>(null)
  const [selectedPace, setSelectedPace] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (prefillTopic === null || prefillTopic.topic.length === 0) return
    setTopic(prefillTopic.topic)
    inputRef.current?.focus()
  }, [prefillTopic])

  const handleSubmit = useCallback(
    async (event: SyntheticEvent<HTMLFormElement>) => {
      event.preventDefault()
      const trimmed = topic.trim()
      if (trimmed.length === 0 || submitting || onStartCourse === undefined) return
      const goalParts: string[] = []
      const selectedStyleOption = selectedStyle === null
        ? undefined
        : STYLE_OPTIONS.find(item => item.id === selectedStyle)
      if (selectedStyleOption !== undefined) {
        goalParts.push(t('stage.prefGoalStyle', { value: t(selectedStyleOption.labelKey) }))
      }
      if (selectedPace !== null) {
        const option = PACE_OPTIONS.find(item => item.id === selectedPace)
        /* v8 ignore next -- selectedPace is always a member of PACE_OPTIONS */
        if (option !== undefined) goalParts.push(t('stage.prefGoalPace', { value: t(option.labelKey) }))
      }
      const levelOption = selectedLevel === null
        ? undefined
        : LEVEL_OPTIONS.find(item => item.id === selectedLevel)
      const targetLevel = levelOption === undefined ? undefined : t(levelOption.labelKey)
      const outlineGoal = goalParts.length > 0 ? goalParts.join(' · ') : undefined
      const pedagogyMode = selectedStyleOption?.mode
      const startMode: CourseStartMode | undefined = selectedPace === 'quick'
        ? 'instant'
        : selectedPace === 'deep'
          ? 'planned'
          : undefined
      const preferences: CourseStartPreferences | undefined =
        targetLevel !== undefined
        || outlineGoal !== undefined
        || startMode !== undefined
        || pedagogyMode !== undefined
          ? {
            ...(targetLevel === undefined ? {} : { targetLevel }),
            ...(outlineGoal === undefined ? {} : { outlineGoal }),
            ...(startMode === undefined ? {} : { startMode }),
            ...(pedagogyMode === undefined ? {} : { pedagogyMode }),
          }
          : undefined
      setSubmitting(true)
      try {
        await (preferences === undefined ? onStartCourse(trimmed) : onStartCourse(trimmed, preferences))
        setTopic('')
      } finally {
        setSubmitting(false)
      }
    },
    [topic, selectedLevel, selectedStyle, selectedPace, submitting, onStartCourse, t],
  )

  const handleSelectSuggestion = useCallback((suggestion: string) => {
    setTopic(suggestion)
    inputRef.current?.focus()
  }, [])

  const handleToggleLevel = useCallback((id: string) => {
    setSelectedLevel(prev => (prev === id ? null : id))
  }, [])

  const handleToggleStyle = useCallback((id: string) => {
    setSelectedStyle(prev => (prev === id ? null : id))
  }, [])

  const handleTogglePace = useCallback((id: string) => {
    setSelectedPace(prev => (prev === id ? null : id))
  }, [])

  return (
    <div className={css.idleHero} data-testid="course-quick-start">
      {prefillTopic?.predatesCourse === true && (
        <div className={css.selectionNotice} role="status" data-testid="course-selection-predates-notice">
          <StateDot state="warning" size={8} />
          <span className={css.bannerText}>{t('stage.selectionPredatesHint')}</span>
          {onReturnToCurrentLesson !== undefined && (
            <Button variant="ghost" size="sm" onClick={onReturnToCurrentLesson}>
              {t('stage.historicalReturnCurrent')}
            </Button>
          )}
        </div>
      )}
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

            <div className={css.prefRow} data-testid="course-idle-preferences">
              <div className={css.prefGroup} role="group" aria-label={t('stage.prefLevelGroup')}>
                {LEVEL_OPTIONS.map(option => (
                  <PreferencePill
                    key={option.id}
                    id={option.id}
                    label={t(option.labelKey)}
                    active={selectedLevel === option.id}
                    testId={`course-pref-level-${option.id}`}
                    onToggle={handleToggleLevel}
                  />
                ))}
              </div>
              <div className={css.prefGroup} role="group" aria-label={t('stage.prefStyleGroup')}>
                {STYLE_OPTIONS.map(option => (
                  <PreferencePill
                    key={option.id}
                    id={option.id}
                    label={t(option.labelKey)}
                    active={selectedStyle === option.id}
                    testId={`course-pref-style-${option.id}`}
                    onToggle={handleToggleStyle}
                  />
                ))}
              </div>
              <div className={css.prefGroup} role="group" aria-label={t('stage.prefPaceGroup')}>
                {PACE_OPTIONS.map(option => (
                  <PreferencePill
                    key={option.id}
                    id={option.id}
                    label={t(option.labelKey)}
                    active={selectedPace === option.id}
                    testId={`course-pref-pace-${option.id}`}
                    onToggle={handleTogglePace}
                  />
                ))}
              </div>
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
  readonly plannedBeatsCount?: number | null | undefined
  readonly elapsedSeconds?: number | undefined
  readonly verifiedArtifacts: readonly VerifiedArtifact[]
  readonly chapters?: readonly CourseOutlineChapter[] | undefined
  readonly onUpdateOutlineChapters?: ((
    chapters: readonly CourseOutlineChapter[],
    confirm: boolean,
  ) => void | Promise<void>) | undefined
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

const GENERIC_PLANNING_STEPS: readonly {
  readonly id: string
  readonly labelKey: CourseLocaleKey
}[] = [
  { id: 'outline', labelKey: 'stage.planningStepOutline' },
  { id: 'ready', labelKey: 'stage.planningStepReady' },
]

function OutlineChapterRow({
  chapter,
  disabled,
  onToggle,
  t,
}: {
  readonly chapter: CourseOutlineChapter
  readonly disabled: boolean
  readonly onToggle: (chapterId: string, included: boolean) => void
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const handleChange = useCallback(
    (checked: boolean) => {
      onToggle(chapter.chapterId, checked)
    },
    [chapter.chapterId, onToggle],
  )
  return (
    <li
      className={clsx(css.chapterItem, !chapter.included && css.chapterItemExcluded)}
      data-chapter-id={chapter.chapterId}
    >
      <input
        type="checkbox"
        className={css.chapterCheckbox}
        aria-label={chapter.title}
        checked={chapter.included}
        disabled={disabled}
        onChange={(event) => { handleChange(event.target.checked) }}
      />
      <div className={css.chapterBody}>
        <div className={css.chapterTitleRow}>
          <span className={css.chapterTitle}>{chapter.title}</span>
          {chapter.estimatedBeats !== undefined && (
            <Tag tone="quiet">
              {t('stage.planningBeatsEstimate', { count: String(chapter.estimatedBeats) })}
            </Tag>
          )}
        </div>
        {chapter.summary !== undefined && chapter.summary.length > 0 && (
          <span className={css.chapterSummary}>{chapter.summary}</span>
        )}
      </div>
    </li>
  )
}

/**
 * Render the centered lesson-preparation card during `PLANNING`, hiding empty
 * teaching panes until the outline commits, and supporting collaborative
 * syllabus chapter review when `chapters` are proposed.
 * @param props - topic, planning goal, target level, verified artifacts, editable chapters, and callbacks.
 * @returns planning progress card element.
 */
export function CoursePlanningCard({
  topic,
  goal,
  targetLevel,
  plannedBeatsCount = null,
  elapsedSeconds,
  verifiedArtifacts,
  chapters,
  onUpdateOutlineChapters,
  onAbortCourse,
  t,
}: CoursePlanningCardProps): ReactNode {
  const [chapterEdit, setChapterEdit] = useState<{
    readonly base: readonly CourseOutlineChapter[] | undefined
    readonly list: readonly CourseOutlineChapter[]
  } | null>(null)
  const [confirmingOutline, setConfirmingOutline] = useState(false)

  const draftChapters = chapterEdit !== null && chapterEdit.base === chapters
    ? chapterEdit.list
    : chapters

  const handleAbortClick = useCallback(() => {
    void onAbortCourse?.()
  }, [onAbortCourse])

  const handleToggleChapter = useCallback(
    (chapterId: string, included: boolean) => {
      /* v8 ignore next -- chapter toggles only mount when draftChapters is defined */
      if (draftChapters === undefined) return
      const next = draftChapters.map(ch => (ch.chapterId === chapterId ? { ...ch, included } : ch))
      setChapterEdit({ base: chapters, list: next })
      void onUpdateOutlineChapters?.(next, false)
    },
    [draftChapters, chapters, onUpdateOutlineChapters],
  )

  const handleConfirmOutline = useCallback(async () => {
    /* v8 ignore next -- confirm button only mounts when draftChapters/onUpdateOutlineChapters exist and is disabled while confirming */
    if (draftChapters === undefined || onUpdateOutlineChapters === undefined || confirmingOutline) return
    /* v8 ignore next -- confirm button is disabled when no chapter is included */
    if (!draftChapters.some(ch => ch.included)) return
    setConfirmingOutline(true)
    try {
      await onUpdateOutlineChapters(draftChapters, true)
    } finally {
      setConfirmingOutline(false)
    }
  }, [draftChapters, onUpdateOutlineChapters, confirmingOutline])

  const handleConfirmClick = useCallback(() => {
    void handleConfirmOutline()
  }, [handleConfirmOutline])

  const firstPendingIndex = PLANNING_STEPS.findIndex(
    step => !verifiedArtifacts.some(item => item.kind === step.kind),
  )
  const extraArtifacts = verifiedArtifacts.filter(
    item => item.kind !== 'math' && item.kind !== 'code' && item.kind !== 'sim',
  )
  const hasChapters = draftChapters !== undefined && draftChapters.length > 0
  const hasStemArtifacts = verifiedArtifacts.some(
    item => item.kind === 'math' || item.kind === 'code' || item.kind === 'sim',
  )
  const includedCount = draftChapters?.filter(ch => ch.included).length ?? 0

  return (
    <div className={css.planningWrap} role="status" data-testid="course-planning-card">
      <section className={css.planningCard}>
        <div className={css.planningHeader}>
          <div className={css.planningStatusRow}>
            <StateDot state={hasChapters ? 'idle' : 'ongoing'} size={16} />
            <span className={css.planningStatusLabel}>
              {hasChapters ? t('stage.planningAwaitingConfirm') : t('stage.planningTitle')}
            </span>
          </div>
          <div className={css.planningMetaTags}>
            {elapsedSeconds !== undefined && elapsedSeconds > 0 && (
              <span data-testid="course-preparing-elapsed">
                <Tag tone="quiet">
                  {t('stage.preparingElapsed', { elapsed: formatElapsedSeconds(elapsedSeconds) })}
                </Tag>
              </span>
            )}
            {plannedBeatsCount !== null && plannedBeatsCount > 0 && (
              <Tag tone="quiet">
                {t('stage.planningBeatsEstimate', { count: String(plannedBeatsCount) })}
              </Tag>
            )}
            {targetLevel !== null && targetLevel.length > 0 && (
              <Tag tone="neutral">{localizeTargetLevel(targetLevel, t)}</Tag>
            )}
          </div>
        </div>

        <h3 className={css.planningTopic}>{topic}</h3>
        {goal !== null && goal.length > 0 && (
          <p className={css.planningGoal}>{goal}</p>
        )}

        {hasChapters && (
          <div className={css.chaptersBox} data-testid="course-outline-chapters">
            <div className={css.chaptersHeader}>
              <span className={css.chaptersTitle}>{t('stage.outlineChaptersTitle')}</span>
              <span className={css.chaptersHint}>{t('stage.outlineChaptersHint')}</span>
            </div>
            <ul className={css.chaptersList}>
              {draftChapters.map(chapter => (
                <OutlineChapterRow
                  key={chapter.chapterId}
                  chapter={chapter}
                  disabled={confirmingOutline || onUpdateOutlineChapters === undefined}
                  onToggle={handleToggleChapter}
                  t={t}
                />
              ))}
            </ul>
          </div>
        )}

        {(!hasChapters || verifiedArtifacts.length > 0) && (
          <ul className={css.planningChecklist}>
            {hasStemArtifacts
              ? PLANNING_STEPS.map((step, index) => {
                const matches = verifiedArtifacts.filter(item => item.kind === step.kind)
                const done = matches.length > 0
                let dotState: StateDotState = 'idle'
                if (done) {
                  dotState = 'done'
                } else if (index === firstPendingIndex) {
                  dotState = 'ongoing'
                }
                return (
                  <li
                    key={step.kind}
                    className={css.planningItem}
                    data-planning-step={step.kind}
                    data-step-state={dotState}
                  >
                    <StateDot
                      appearance="step"
                      state={dotState}
                      size={16}
                      className={css.planningDot}
                    />
                    <div className={css.planningItemBody}>
                      <span
                        className={clsx(
                          css.planningItemLabel,
                          done && css.planningItemDone,
                          dotState === 'ongoing' && css.planningItemActive,
                        )}
                      >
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
              })
              : (!hasChapters && GENERIC_PLANNING_STEPS.map((step, index) => {
                const dotState: StateDotState = index === 0 ? 'ongoing' : 'idle'
                return (
                  <li
                    key={step.id}
                    className={css.planningItem}
                    data-planning-step={step.id}
                    data-step-state={dotState}
                  >
                    <StateDot
                      appearance="step"
                      state={dotState}
                      size={16}
                      className={css.planningDot}
                    />
                    <div className={css.planningItemBody}>
                      <span
                        className={clsx(
                          css.planningItemLabel,
                          dotState === 'ongoing' && css.planningItemActive,
                        )}
                      >
                        {t(step.labelKey)}
                      </span>
                    </div>
                  </li>
                )
              }))}
            {extraArtifacts.map(artifact => (
              <li
                key={`${artifact.kind}-${artifact.label}`}
                className={css.planningItem}
                data-planning-step={artifact.kind}
                data-step-state="done"
              >
                <StateDot appearance="step" state="done" size={16} className={css.planningDot} />
                <div className={css.planningItemBody}>
                  <span className={clsx(css.planningItemLabel, css.planningItemDone)}>
                    {artifact.label}
                  </span>
                  {artifact.summary !== undefined && artifact.summary.length > 0 && (
                    <span className={css.planningArtifact}>{artifact.summary}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {(onAbortCourse !== undefined || (hasChapters && onUpdateOutlineChapters !== undefined)) && (
          <div className={css.planningFooter}>
            {onAbortCourse !== undefined && (
              <Button
                variant="ghost"
                size="sm"
                data-testid="course-abort-button"
                onClick={handleAbortClick}
              >
                {t('stage.planningCancel')}
              </Button>
            )}
            {hasChapters && onUpdateOutlineChapters !== undefined && (
              <Button
                variant="primary"
                size="sm"
                disabled={confirmingOutline || includedCount === 0}
                data-testid="course-confirm-outline-button"
                onClick={handleConfirmClick}
              >
                {t('stage.outlineConfirmStart')}
              </Button>
            )}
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
  readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined
  readonly hostSttAvailable?: boolean | undefined
}

/**
 * Render the active interactive checkpoint as a bottom-docked panel below the stage
 * (`single_choice`, `short_answer`, or `predict_sim`) so it never overlaps stage
 * inputs or footers, and can collapse to a compact bar to maximize stage height.
 * @param props - active checkpoint metadata, current sim readout summary, and callbacks.
 * @returns docked checkpoint panel element.
 */
export function CourseCheckpointCard({
  checkpoint,
  simSnapshotSummary,
  onSubmitCheckpoint,
  onSkipCheckpoint,
  onTranscribeVoice,
  hostSttAvailable,
  t,
}: CourseCheckpointCardProps): ReactNode {
  const [selectedOption, setSelectedOption] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [revealedHints, setRevealedHints] = useState(0)
  const openedAtRef = useRef<number>(Date.now())

  useEffect(() => {
    setSelectedOption(null)
    setDraft('')
    setSubmitting(false)
    setCollapsed(false)
    setRevealedHints(0)
    openedAtRef.current = Date.now()
  }, [checkpoint.checkpointId])

  const hints = checkpoint.hints ?? []
  const handleRevealNextHint = useCallback(() => {
    setRevealedHints(prev => Math.min(hints.length, prev + 1))
  }, [hints.length])

  const handleVoiceDraft = useCallback((text: string) => {
    setDraft(prev => (prev.trim().length === 0 ? text : `${prev.trim()} ${text}`))
  }, [])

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
    /* v8 ignore next -- skip button only mounts when allowSkip/onSkipCheckpoint hold and is disabled while submitting */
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
    /* v8 ignore next -- attach button only mounts when simSnapshotSummary is non-empty */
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
  const markdownLabels = useMemo<MarkdownLabels>(() => ({
    code: {
      copyLabel: t('code.copyCode'),
      copiedLabel: t('math.copied'),
    },
    footnotes: t('stage.markdownFootnotes'),
  }), [t])

  return (
    <div
      className={clsx(css.checkpointDock, collapsed && css.checkpointDockCollapsed)}
      data-testid="course-checkpoint-dock"
    >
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
            <div className={css.checkpointQuestion} data-testid="course-checkpoint-question">
              <MarkdownText text={checkpoint.question} labels={markdownLabels} variant="compact" />
            </div>
            {hints.length > 0 && (
              <div className={css.checkpointHintSection} data-testid="course-checkpoint-hints">
                {revealedHints > 0 && (
                  <ol className={css.checkpointHintList}>
                    {hints.slice(0, revealedHints).map((hint, idx) => (
                      <li
                        key={idx}
                        className={css.checkpointHintItem}
                        data-testid={`course-checkpoint-hint-${idx + 1}`}
                      >
                        <Tag tone="info">{t('stage.checkpointHintLevel', { level: String(idx + 1) })}</Tag>
                        <span className={css.checkpointHintText}>{hint}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {revealedHints < hints.length && (
                  <button
                    type="button"
                    className={css.checkpointHintBtn}
                    data-testid="course-checkpoint-reveal-hint"
                    onClick={handleRevealNextHint}
                  >
                    <IconLightOutlineRegular size={13} />
                    <span>
                      {revealedHints === hints.length - 1
                        ? t('stage.checkpointRevealHintFinal', {
                          next: String(revealedHints + 1),
                          total: String(hints.length),
                        })
                        : t('stage.checkpointRevealHint', {
                          next: String(revealedHints + 1),
                          total: String(hints.length),
                        })}
                    </span>
                  </button>
                )}
              </div>
            )}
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
                        <span className={css.checkpointOptionLabel}>
                          <MarkdownText text={option.label} labels={markdownLabels} variant="compact" />
                        </span>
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
                <div className={css.checkpointInputRow}>
                  <textarea
                    className={css.checkpointInput}
                    rows={2}
                    aria-label={t('stage.checkpointAnswerLabel')}
                    placeholder={placeholder}
                    value={draft}
                    disabled={submitting || onSubmitCheckpoint === undefined}
                    onChange={(event) => { setDraft(event.target.value) }}
                  />
                  <CourseVoiceButton
                    onTranscript={handleVoiceDraft}
                    onTranscribeVoice={onTranscribeVoice}
                    hostSttAvailable={hostSttAvailable}
                    disabled={submitting || onSubmitCheckpoint === undefined}
                    testId="course-checkpoint-voice-btn"
                    t={t}
                  />
                </div>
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
    </div>
  )
}

/** One narration entry listed inside {@link CourseTranscriptDrawer}. */
export interface TranscriptBeatItem {
  readonly index: number
  readonly beatId: string
  readonly spokenScript: string
}

/** Inputs of {@link CourseTranscriptDrawer}. */
export interface CourseTranscriptDrawerProps extends PropsLocale<typeof NS> {
  readonly beats: readonly TranscriptBeatItem[]
  readonly activeIndex: number
  readonly onSelectBeat: (index: number) => void
  readonly onClose: () => void
}

/**
 * Searchable docked narration transcript drawer allowing learners to review,
 * filter, and jump straight to any delivered beat's exact stage snapshot.
 * @param props - delivered beat list, active beat index, selection handler, close callback, and translator.
 * @returns transcript drawer section element.
 */
export function CourseTranscriptDrawer({
  beats,
  activeIndex,
  onSelectBeat,
  onClose,
  t,
}: CourseTranscriptDrawerProps): ReactNode {
  const [query, setQuery] = useState('')
  const listRef = useRef<HTMLDivElement | null>(null)

  const trimmedQuery = query.trim().toLowerCase()
  const filteredBeats = useMemo(() => {
    if (trimmedQuery.length === 0) return beats
    return beats.filter((item) => {
      const numText = String(item.index + 1)
      return item.spokenScript.toLowerCase().includes(trimmedQuery) || numText === trimmedQuery
    })
  }, [beats, trimmedQuery])

  useEffect(() => {
    const container = listRef.current
    /* v8 ignore next -- transcript list container is always mounted */
    if (container === null) return
    const activeEl = container.querySelector<HTMLButtonElement>('button[data-active="true"]')
    if (activeEl !== null && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex, trimmedQuery])

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
    }
  }, [onClose])

  return (
    <section
      className={css.transcriptDrawer}
      aria-label={t('stage.transcriptTitle', { count: String(beats.length) })}
      data-testid="course-transcript-drawer"
      onKeyDown={handleKeyDown}
    >
      <div className={css.transcriptHeader}>
        <span className={css.transcriptTitle}>
          {t('stage.transcriptTitle', { count: String(beats.length) })}
        </span>
        <div className={css.transcriptSearchBox}>
          <IconSearchOutlineRegular size={13} className={css.transcriptSearchIcon} />
          <input
            type="search"
            className={css.transcriptSearchInput}
            aria-label={t('stage.transcriptSearchPlaceholder')}
            placeholder={t('stage.transcriptSearchPlaceholder')}
            data-testid="course-transcript-search"
            value={query}
            onChange={(event) => { setQuery(event.target.value) }}
          />
        </div>
        <Tooltip label={t('stage.transcriptClose')} side="top" portal>
          <button
            type="button"
            className={css.iconBtn}
            aria-label={t('stage.transcriptClose')}
            data-testid="course-transcript-close"
            onClick={onClose}
          >
            <IconCloseOutlineRegular size={14} />
          </button>
        </Tooltip>
      </div>

      <div ref={listRef} className={css.transcriptList} role="list">
        {filteredBeats.length === 0 ? (
          <div className={css.transcriptEmpty}>{t('stage.transcriptNoMatch')}</div>
        ) : (
          filteredBeats.map((item) => {
            const isActive = item.index === activeIndex
            return (
              <button
                key={`${item.beatId}-${item.index}`}
                type="button"
                role="listitem"
                className={clsx(css.transcriptItem, isActive && css.transcriptItemActive)}
                data-beat-index={String(item.index)}
                data-active={isActive ? 'true' : 'false'}
                aria-current={isActive ? 'step' : undefined}
                onClick={() => { onSelectBeat(item.index) }}
              >
                <span className={css.transcriptIndex}>{item.index + 1}</span>
                <span className={css.transcriptText}>{item.spokenScript}</span>
              </button>
            )
          })
        )}
      </div>
    </section>
  )
}

/** Quick intent chip definition inside {@link CourseRaiseHandPopover}. */
const QA_INTENT_CHIPS: readonly {
  readonly id: 'explain' | 'analogy' | 'counterexample' | 'practice'
  readonly labelKey: CourseLocaleKey
  readonly promptKey: CourseLocaleKey
}[] = [
  { id: 'explain', labelKey: 'qa.intentExplain', promptKey: 'qa.intentExplainPrompt' },
  { id: 'analogy', labelKey: 'qa.intentAnalogy', promptKey: 'qa.intentAnalogyPrompt' },
  { id: 'counterexample', labelKey: 'qa.intentCounterexample', promptKey: 'qa.intentCounterexamplePrompt' },
  { id: 'practice', labelKey: 'qa.intentPractice', promptKey: 'qa.intentPracticePrompt' },
]

function QaIntentChipPill({
  id,
  label,
  prompt,
  onSelect,
}: {
  readonly id: string
  readonly label: string
  readonly prompt: string
  readonly onSelect: (question: string) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelect(prompt)
  }, [prompt, onSelect])
  return (
    <Pill
      className={css.intentChip}
      data-testid={`course-qa-intent-${id}`}
      onClick={handleClick}
    >
      {label}
    </Pill>
  )
}

/** Inputs of {@link CourseRaiseHandPopover}. */
export interface CourseRaiseHandPopoverProps extends PropsLocale<typeof NS> {
  readonly anchorLabel: string
  readonly onSubmit: (question: string) => void
  readonly onCancel: () => void
  readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined
  readonly hostSttAvailable?: boolean | undefined
}

/**
 * Lightweight anchored raise-hand composer shown before forking a Q&A child session:
 * offers four one-click intent chips plus a free-form input so learners control
 * what gets asked instead of firing a hardcoded template immediately.
 * @param props - target anchor label, submit handler, cancel handler, and translator.
 * @returns floating raise-hand composer sheet.
 */
export function CourseRaiseHandPopover({
  anchorLabel,
  onSubmit,
  onCancel,
  onTranscribeVoice,
  hostSttAvailable,
  t,
}: CourseRaiseHandPopoverProps): ReactNode {
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  const handleVoiceQuestion = useCallback((text: string) => {
    setDraft(prev => (prev.trim().length === 0 ? text : `${prev.trim()} ${text}`))
  }, [])

  useEffect(() => {
    inputRef.current?.focus()
  }, [anchorLabel])

  const handleSubmit = useCallback(
    (event: SyntheticEvent<HTMLFormElement>) => {
      event.preventDefault()
      const trimmed = draft.trim()
      const question = trimmed.length > 0
        ? trimmed
        : t('qa.intentExplainPrompt', { target: anchorLabel })
      onSubmit(question)
    },
    [draft, anchorLabel, onSubmit, t],
  )

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onCancel()
    }
  }, [onCancel])

  return (
    <section
      className={css.raiseHandPopover}
      aria-label={t('qa.popoverTitle')}
      data-testid="course-raise-hand-popover"
      onKeyDown={handleKeyDown}
    >
      <div className={css.raiseHandHeader}>
        <div className={css.raiseHandTitleRow}>
          <span className={css.raiseHandTitle}>{t('qa.popoverTitle')}</span>
          <span className={css.raiseHandAnchor} title={anchorLabel}>{anchorLabel}</span>
        </div>
        <Tooltip label={t('stage.qaDismiss')} side="top" portal>
          <button
            type="button"
            className={css.iconBtn}
            aria-label={t('stage.qaDismiss')}
            data-testid="course-raise-hand-cancel"
            onClick={onCancel}
          >
            <IconCloseOutlineRegular size={14} />
          </button>
        </Tooltip>
      </div>

      <div className={css.intentChipRow}>
        {QA_INTENT_CHIPS.map(chip => (
          <QaIntentChipPill
            key={chip.id}
            id={chip.id}
            label={t(chip.labelKey)}
            prompt={t(chip.promptKey, { target: anchorLabel })}
            onSelect={onSubmit}
          />
        ))}
      </div>

      <form className={css.raiseHandForm} onSubmit={handleSubmit}>
        <input
          ref={inputRef}
          type="text"
          className={css.raiseHandInput}
          aria-label={t('qa.questionLabel')}
          placeholder={t('qa.popoverPlaceholder')}
          data-testid="course-raise-hand-input"
          value={draft}
          onChange={(event) => { setDraft(event.target.value) }}
        />
        <CourseVoiceButton
          onTranscript={handleVoiceQuestion}
          onTranscribeVoice={onTranscribeVoice}
          hostSttAvailable={hostSttAvailable}
          testId="course-raise-hand-voice-btn"
          t={t}
        />
        <Button
          type="submit"
          variant="primary"
          size="sm"
          icon={<IconSendOutlineRegular size={14} />}
          data-testid="course-raise-hand-submit"
        >
          {t('qa.askSubmit')}
        </Button>
      </form>
    </section>
  )
}

/** Inputs of {@link CourseStalledCard}. */
export interface CourseStalledCardProps extends PropsLocale<typeof NS> {
  readonly topic: string
  readonly elapsedSeconds?: number | undefined
  readonly resuming: boolean
  readonly onContinue?: (() => void | Promise<void>) | undefined
  readonly onAbortCourse?: (() => void | Promise<void>) | undefined
}

/**
 * Recovery card replacing the infinite preparing spinner when a lesson enters
 * `TEACHING` with 0 beats and the tutor agent has been idle beyond the grace window.
 * @param props - course topic, elapsed seconds, resume state, and action callbacks.
 * @returns stalled-lesson recovery card.
 */
export function CourseStalledCard({
  topic,
  elapsedSeconds,
  resuming,
  onContinue,
  onAbortCourse,
  t,
}: CourseStalledCardProps): ReactNode {
  const handleContinueClick = useCallback(() => {
    void onContinue?.()
  }, [onContinue])
  const handleAbortClick = useCallback(() => {
    void onAbortCourse?.()
  }, [onAbortCourse])

  return (
    <div className={css.planningWrap} role="alert" data-testid="course-stalled-card">
      <section className={css.stalledCard}>
        <div className={css.planningHeader}>
          <div className={css.planningStatusRow}>
            <StateDot state="warning" size={14} />
            <span className={css.planningStatusLabel}>{t('stage.stalledTitle')}</span>
          </div>
          {elapsedSeconds !== undefined && elapsedSeconds > 0 && (
            <Tag tone="quiet">
              {t('stage.preparingElapsed', { elapsed: formatElapsedSeconds(elapsedSeconds) })}
            </Tag>
          )}
        </div>
        <h3 className={css.planningTopic}>{topic}</h3>
        <p className={css.planningGoal}>{t('stage.stalledDescription')}</p>
        <div className={css.stalledActions}>
          {onAbortCourse !== undefined && (
            <Button
              variant="ghost"
              size="sm"
              disabled={resuming}
              data-testid="course-stalled-abort-btn"
              onClick={handleAbortClick}
            >
              {t('stage.planningCancel')}
            </Button>
          )}
          {onContinue !== undefined && (
            <Button
              variant="primary"
              size="sm"
              disabled={resuming}
              data-testid="course-stalled-continue-btn"
              onClick={handleContinueClick}
            >
              {resuming ? t('stage.stalledContinuing') : t('stage.stalledContinue')}
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}

/** User-confirmed Co-Study LiveShare options (safe defaults: `allowsFork: false`, `ttlMinutes: 120`). */
export interface CourseCoStudyShareOptions {
  readonly allowsFork: boolean
  readonly ttlMinutes: number
}

/** Inputs of {@link CourseCoStudySharePopover}. */
export interface CourseCoStudySharePopoverProps extends PropsLocale<typeof NS> {
  readonly sharing: boolean
  readonly onConfirm: (options: CourseCoStudyShareOptions) => void
  readonly onCancel: () => void
}

const COSTUDY_TTL_OPTIONS: readonly number[] = [60, 120, 240]

/**
 * Confirmation popover disclosing what a Co-Study LiveShare link reveals and
 * enforcing explicit opt-in for session forking (`allowsFork: false` default)
 * plus a bounded default expiry (`120` minutes).
 * @param props - busy flag, confirm callback, cancel callback, and translator.
 * @returns co-study confirmation sheet.
 */
export function CourseCoStudySharePopover({
  sharing,
  onConfirm,
  onCancel,
  t,
}: CourseCoStudySharePopoverProps): ReactNode {
  const [allowsFork, setAllowsFork] = useState(false)
  const [ttlMinutes, setTtlMinutes] = useState(120)

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onCancel()
    }
  }, [onCancel])

  const handleConfirm = useCallback(() => {
    onConfirm({ allowsFork, ttlMinutes })
  }, [allowsFork, ttlMinutes, onConfirm])

  return (
    <section
      className={css.coStudyPopover}
      role="dialog"
      aria-label={t('costudy.confirmTitle')}
      data-testid="course-costudy-popover"
      onKeyDown={handleKeyDown}
    >
      <div className={css.coStudyHeader}>
        <h3 className={css.coStudyTitle}>{t('costudy.confirmTitle')}</h3>
        <button
          type="button"
          className={css.iconBtn}
          aria-label={t('costudy.cancelBtn')}
          onClick={onCancel}
        >
          <IconCloseOutlineRegular size={14} />
        </button>
      </div>
      <p className={css.coStudyIntro}>{t('costudy.disclosureIntro')}</p>
      <ul className={css.coStudyList}>
        <li>{t('costudy.disclosureTranscript')}</li>
        <li>{t('costudy.disclosureLab')}</li>
        <li>{t('costudy.disclosureContext')}</li>
      </ul>
      <p className={css.coStudyWarning}>{t('costudy.disclosureEndpointWarning')}</p>
      <div className={css.coStudyOptions}>
        <label className={css.coStudyCheckbox}>
          <input
            type="checkbox"
            checked={allowsFork}
            disabled={sharing}
            data-testid="course-costudy-allows-fork"
            onChange={(event) => { setAllowsFork(event.target.checked) }}
          />
          <span>{t('costudy.allowsForkLabel')}</span>
        </label>
        <label className={css.coStudyTtlRow}>
          <span>{t('costudy.ttlLabel')}</span>
          <select
            className={css.coStudySelect}
            value={String(ttlMinutes)}
            disabled={sharing}
            data-testid="course-costudy-ttl"
            onChange={(event) => {
              const parsed = Number(event.target.value)
              if (Number.isFinite(parsed) && parsed > 0) setTtlMinutes(parsed)
            }}
          >
            {COSTUDY_TTL_OPTIONS.map(mins => (
              <option key={mins} value={String(mins)}>
                {mins % 60 === 0
                  ? t('costudy.ttlOptionHours', { hours: String(mins / 60) })
                  : t('costudy.ttlOptionMinutes', { minutes: String(mins) })}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={css.coStudyActions}>
        <Button
          variant="ghost"
          size="sm"
          disabled={sharing}
          data-testid="course-costudy-cancel"
          onClick={onCancel}
        >
          {t('costudy.cancelBtn')}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={sharing}
          data-testid="course-costudy-confirm"
          onClick={handleConfirm}
        >
          {t('costudy.confirmShareBtn')}
        </Button>
      </div>
    </section>
  )
}
