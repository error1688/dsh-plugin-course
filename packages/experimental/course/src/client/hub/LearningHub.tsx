/**
 * Global Left-Sidebar Learning Hub (`course-hub` panel):
 * - {@link LearningHubIcon}: left-sidebar navigation icon (`sidebar.panellist`)
 * - {@link LearningHubDueBadge}: trailing FSRS due-review counter (`sidebar.panellist.trailing`)
 * - {@link LearningHubPage}: main panel (`main` slot) uniting Course Library,
 *   FSRS Spaced-Repetition Reviews (+ Host Schedule button), Knowledge Star Map
 *   (via `MindmapWidget`), and Learner Profile & Personal Analogy Library.
 * @module @deepseek-ai/dsh-course/client/hub/LearningHub
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconAlarmClockOutlineRegular,
  IconCheckOutlineRegular,
  IconDeliverDocRegular,
  IconLayersOutlineRegular,
  IconSparkleRegular,
  IconUserOutlineRegular,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import {
  isFsrsCardDue,
  masteryTierOfScore,
  scheduleFsrsReview,
  type FsrsCard,
  type FsrsRating,
} from '../../fsrs.ts'
import type {
  CourseBrainSnapshot,
  CourseLibraryEntry,
  CoursePhase,
  CourseReviewCardValue,
  CourseScheduleReviewRequest,
  CourseScheduleReviewValue,
  CourseUpdateProfileRequest,
  CourseUpsertMasteryRequest,
  MasteryEdge,
  MasteryNode,
  PedagogyMode,
  QaAnchor,
  WidgetStageModule,
} from '../../types.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import { PEDAGOGY_MODES, pedagogyModeLabelKey } from '../stage/stage-helpers.ts'
import { WidgetRegistry } from '../widgets/WidgetRegistry.tsx'
import css from './LearningHub.module.css'

/** Main panel and left-sidebar entry identifier for the Course Learning Hub. */
export const LEARNING_HUB_PANEL_ID = 'course-hub' as MainPanelId

/** Tab keys inside {@link LearningHubPage}. */
export type LearningHubTab = 'library' | 'reviews' | 'star_map' | 'profile'

/** Injected props for {@link LearningHubDueBadge}. */
export interface LearningHubBadgeInjected {
  readonly hooks: {
    readonly brain: ObservableSnapshot<CourseBrainSnapshot>
  }
}

/** Injected props for {@link LearningHubPage}. */
export interface LearningHubPageInjected {
  readonly hooks: {
    readonly brain: ObservableSnapshot<CourseBrainSnapshot>
  }
  readonly onOpenCourseSession?: ((sessionId: string) => void) | undefined
  readonly onOpenStage?: (() => void) | undefined
  readonly onAskConcept?: ((label: string, sourceSessionId?: string) => void) | undefined
  readonly onReviewCard?: ((cardId: string, rating: FsrsRating) => Promise<CourseReviewCardValue>) | undefined
  readonly onScheduleReview?: ((request: CourseScheduleReviewRequest) => Promise<CourseScheduleReviewValue>) | undefined
  readonly onUpdateProfile?: ((patch: CourseUpdateProfileRequest) => Promise<void>) | undefined
  readonly onUpsertMastery?: ((input: CourseUpsertMasteryRequest) => Promise<void>) | undefined
}

/** Composed props for {@link LearningHubDueBadge}. */
export type LearningHubDueBadgeProps =
  & PropsRuntime<'sidebar.panellist.trailing'>
  & Partial<InjectFace<LearningHubBadgeInjected>>
  & PropsLocale<typeof NS>

/** Composed props for {@link LearningHubPage}. */
export type LearningHubPageProps =
  & Partial<InjectFace<LearningHubPageInjected>>
  & PropsLocale<typeof NS>

const EMPTY_BRAIN: CourseBrainSnapshot = {
  profile: {
    displayName: '',
    background: '',
    preferredLanguage: 'zh',
    defaultPedagogyMode: 'lecture',
    analogies: [],
    updatedAt: '',
  },
  masteryNodes: [],
  masteryEdges: [],
  courses: [],
  cards: [],
  dueCount: 0,
}

const FSRS_RATINGS: readonly { readonly rating: FsrsRating; readonly labelKey: CourseLocaleKey }[] = [
  { rating: 1, labelKey: 'hub.rateAgain' },
  { rating: 2, labelKey: 'hub.rateHard' },
  { rating: 3, labelKey: 'hub.rateGood' },
  { rating: 4, labelKey: 'hub.rateEasy' },
]

/** Left-sidebar icon component registered into `'sidebar.panellist'`. */
export function LearningHubIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconSparkleRegular size={size} />
}

/** Trailing due-review badge registered into `'sidebar.panellist.trailing'`. */
export function LearningHubDueBadge({
  wide,
  useBrain,
  t,
}: LearningHubDueBadgeProps): ReactNode {
  const dueCount = typeof useBrain === 'function' ? useBrain(s => s.dueCount) : 0
  if (dueCount <= 0) return null
  if (!wide) {
    return (
      <span
        className={css.dueDot}
        aria-label={t('hub.dueBadgeAria', { count: String(dueCount) })}
        data-testid="course-hub-due-dot"
      />
    )
  }
  return (
    <span
      className={css.dueBadge}
      aria-label={t('hub.dueBadgeAria', { count: String(dueCount) })}
      data-testid="course-hub-due-badge"
    >
      {dueCount > 99 ? '99+' : String(dueCount)}
    </span>
  )
}

function buildStarMapSpec(
  rootTitle: string,
  nodes: readonly MasteryNode[],
  edges: readonly MasteryEdge[],
): Readonly<Record<string, JsonValue>> {
  const nodeIds = new Set<string>(['brain-root', ...nodes.map(n => n.conceptId)])
  const primaryParent = new Map<string, string>()
  const extraEdges: JsonValue[] = []

  for (const edge of edges) {
    if (!nodeIds.has(edge.fromConceptId) || !nodeIds.has(edge.toConceptId)) continue
    if (edge.fromConceptId === edge.toConceptId) continue
    if (!primaryParent.has(edge.toConceptId)) {
      primaryParent.set(edge.toConceptId, edge.fromConceptId)
    } else {
      extraEdges.push({
        from: edge.fromConceptId,
        to: edge.toConceptId,
        label: edge.relation,
      })
    }
  }

  const mappedNodes: JsonValue[] = [{
    id: 'brain-root',
    label: rootTitle,
    badge: `${nodes.length}`,
    color: 'var(--dsw-alias-state-business-primary)',
  }]

  for (const node of nodes) {
    const tier = masteryTierOfScore(node.score)
    const color = tier === 'mastered'
      ? 'var(--dsw-alias-state-success-primary)'
      : tier === 'learning'
        ? 'var(--dsw-alias-state-business-primary)'
        : 'var(--dsw-alias-state-warn-primary)'
    mappedNodes.push({
      id: node.conceptId,
      label: node.label,
      parentId: primaryParent.get(node.conceptId) ?? 'brain-root',
      badge: `${Math.round(node.score * 100)}% · ${node.domain}`,
      color,
      ...(node.notes === undefined ? {} : { summary: node.notes }),
    })
  }

  return {
    rootId: 'brain-root',
    layout: 'tree-right',
    nodes: mappedNodes,
    edges: extraEdges,
  }
}

const PROFILE_LANGUAGE_OPTIONS: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'zh', label: '中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'ru', label: 'Русский' },
  { value: 'pt', label: 'Português' },
]

function phaseLocaleKey(phase: CoursePhase): CourseLocaleKey {
  switch (phase) {
    case 'IDLE': return 'stage.phaseIdle'
    case 'PLANNING': return 'stage.phasePlanning'
    case 'TEACHING': return 'stage.phaseTeaching'
    case 'PAUSED_QA': return 'stage.phasePausedQa'
    case 'CHECKPOINT': return 'stage.phaseCheckpoint'
    case 'COMPLETED': return 'stage.phaseCompleted'
  }
}

function CourseLibraryCard({
  entry,
  onOpen,
  t,
}: {
  readonly entry: CourseLibraryEntry
  readonly onOpen?: ((sessionId: string) => void) | undefined
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const handleOpen = useCallback(() => {
    onOpen?.(entry.sessionId)
  }, [entry.sessionId, onOpen])
  const pct = entry.totalBeats > 0
    ? Math.min(100, Math.round((entry.beatsCompleted / entry.totalBeats) * 100))
    : (entry.phase === 'COMPLETED' ? 100 : 0)

  return (
    <article className={css.courseCard} data-testid={`course-hub-item-${entry.courseId}`}>
      <div className={css.courseCardHead}>
        <h3 className={css.courseCardTitle}>{entry.title}</h3>
        <Tag tone={entry.phase === 'COMPLETED' ? 'success' : 'info'}>{t(phaseLocaleKey(entry.phase))}</Tag>
      </div>
      <div className={css.courseCardMeta}>
        <Tag tone="quiet">{entry.topic}</Tag>
        {entry.pedagogyMode !== undefined && <Tag tone="neutral">{t(pedagogyModeLabelKey(entry.pedagogyMode))}</Tag>}
      </div>
      {entry.summary !== undefined && entry.summary.length > 0 && (
        <p className={css.courseSummary}>{entry.summary}</p>
      )}
      <div className={css.progressWrap}>
        <div className={css.progressTrack}>
          <div className={css.progressFill} style={{ width: `${pct}%` }} />
        </div>
        <span className={css.progressCaption}>
          {t('hub.beatsProgress', { done: String(entry.beatsCompleted), total: String(entry.totalBeats) })}
        </span>
      </div>
      {onOpen !== undefined && (
        <div className={css.cardFooter}>
          <Button variant="outline" size="sm" onClick={handleOpen}>
            {t('hub.resumeCourse')}
          </Button>
        </div>
      )}
    </article>
  )
}

function FsrsRatingButton({
  card,
  rating,
  label,
  disabled,
  onRate,
  t,
}: {
  readonly card: FsrsCard
  readonly rating: FsrsRating
  readonly label: string
  readonly disabled: boolean
  readonly onRate: (rating: FsrsRating) => void
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const preview = useMemo(() => scheduleFsrsReview(card, rating), [card, rating])
  const handleClick = useCallback(() => {
    onRate(rating)
  }, [rating, onRate])
  const intervalLabel = preview.intervalDays < 1
    ? t('hub.intervalMinutes', { count: '10' })
    : t('hub.intervalDays', { count: String(Math.round(preview.intervalDays)) })

  return (
    <button
      type="button"
      className={css.ratingBtn}
      disabled={disabled}
      data-testid={`course-hub-rate-${rating}`}
      onClick={handleClick}
    >
      <span>{label}</span>
      <span className={css.ratingInterval}>{intervalLabel}</span>
    </button>
  )
}

function AnalogyChipItem({
  value,
  onRemove,
  removeLabel,
}: {
  readonly value: string
  readonly onRemove: (item: string) => void
  readonly removeLabel: string
}): ReactNode {
  const handleRemove = useCallback(() => {
    onRemove(value)
  }, [value, onRemove])
  return (
    <span className={css.analogyChip}>
      <span>{value}</span>
      <button
        type="button"
        className={css.removeChipBtn}
        aria-label={removeLabel}
        onClick={handleRemove}
      >
        ×
      </button>
    </span>
  )
}

/**
 * Full-page Learning Hub registered in DSH's `'main'` panel slot under `'course-hub'`.
 * @param props - reactive `course-brain` hook, review/schedule/profile/mastery mutations, and translator.
 * @returns Learning Hub workspace view.
 */
const SCHEDULE_TIME_STORAGE_KEY = 'dsh-course:schedule-time'

function readSavedScheduleTime(): string {
  try {
    const raw = globalThis.localStorage.getItem(SCHEDULE_TIME_STORAGE_KEY)
    return raw !== null && /^\d{2}:\d{2}$/.test(raw) ? raw : '20:00'
  } catch (_storageErr) {
    return '20:00'
  }
}

function saveScheduleTime(value: string): void {
  try {
    globalThis.localStorage.setItem(SCHEDULE_TIME_STORAGE_KEY, value)
  } catch (_storageErr) {
    // Storage may be unavailable in private browsing or test environments.
  }
}

export function LearningHubPage({
  useBrain,
  onOpenCourseSession,
  onOpenStage,
  onAskConcept,
  onReviewCard,
  onScheduleReview,
  onUpdateProfile,
  onUpsertMastery,
  t,
}: LearningHubPageProps): ReactNode {
  const brain = typeof useBrain === 'function' ? useBrain(s => s) : EMPTY_BRAIN
  const uiLanguage = t('settings.sampleLanguage')
  const isDefaultProfile =
    brain.profile.preferredLanguage === ''
    || brain.profile.updatedAt === ''
    || brain.profile.updatedAt === '1970-01-01T00:00:00.000Z'
  const [activeTab, setActiveTab] = useState<LearningHubTab>('library')
  const [flipped, setFlipped] = useState(false)
  const [busy, setBusy] = useState(false)
  const [scheduleTime, setScheduleTime] = useState(readSavedScheduleTime)
  const [scheduleReceipt, setScheduleReceipt] = useState<string | null>(null)
  const [profileSaved, setProfileSaved] = useState(false)
  const [profileDirty, setProfileDirty] = useState(false)

  // Editable learner profile form state synced only when clean and stored profile changes.
  const [displayName, setDisplayName] = useState(brain.profile.displayName)
  const [background, setBackground] = useState(brain.profile.background)
  const [preferredLanguage, setPreferredLanguage] = useState(
    isDefaultProfile ? uiLanguage : brain.profile.preferredLanguage,
  )
  const [defaultPedagogyMode, setDefaultPedagogyMode] = useState<PedagogyMode>(
    brain.profile.defaultPedagogyMode,
  )
  const [analogies, setAnalogies] = useState<readonly string[]>(brain.profile.analogies)
  const [newAnalogy, setNewAnalogy] = useState('')
  const [newConceptLabel, setNewConceptLabel] = useState('')
  const [newConceptDomain, setNewConceptDomain] = useState('')

  useEffect(() => {
    if (profileDirty) return
    setDisplayName(brain.profile.displayName)
    setBackground(brain.profile.background)
    setPreferredLanguage(isDefaultProfile ? uiLanguage : brain.profile.preferredLanguage)
    setDefaultPedagogyMode(brain.profile.defaultPedagogyMode)
    setAnalogies(brain.profile.analogies)
  }, [brain.profile.updatedAt, profileDirty, isDefaultProfile, uiLanguage])

  const dueCards = useMemo(
    () => brain.cards.filter(card => isFsrsCardDue(card)),
    [brain.cards],
  )
  const activeCard = dueCards[0] ?? null

  const starMapModule = useMemo<WidgetStageModule>(() => ({
    kind: 'widget',
    moduleId: 'course-hub-starmap',
    beatId: 'hub',
    title: t('hub.tabStarMap'),
    widgetType: 'mindmap',
    spec: buildStarMapSpec(t('hub.starMapRoot'), brain.masteryNodes, brain.masteryEdges),
    revision: brain.masteryNodes.length + brain.masteryEdges.length + 1,
  }), [brain.masteryNodes, brain.masteryEdges, t])

  const handleSelectLibrary = useCallback(() => { setActiveTab('library') }, [])
  const handleSelectReviews = useCallback(() => { setActiveTab('reviews') }, [])
  const handleSelectStarMap = useCallback(() => { setActiveTab('star_map') }, [])
  const handleSelectProfile = useCallback(() => { setActiveTab('profile') }, [])
  const handleFlipCard = useCallback(() => { setFlipped(prev => !prev) }, [])
  const handleEmptyStartClick = useCallback(() => {
    if (onOpenStage !== undefined) {
      onOpenStage()
      return
    }
    onAskConcept?.('')
  }, [onOpenStage, onAskConcept])
  const handleAskStarMapAnchor = useCallback((anchor: QaAnchor, label: string) => {
    const matchedNode = brain.masteryNodes.find(node =>
      node.conceptId === anchor.refId || node.label === label,
    )
    onAskConcept?.(label, matchedNode?.sourceSessionId)
  }, [brain.masteryNodes, onAskConcept])

  const handleRateCard = useCallback(async (rating: FsrsRating) => {
    /* v8 ignore next -- rating buttons only render for activeCard and disable when busy or callback absent */
    if (activeCard === null || onReviewCard === undefined || busy) return
    setBusy(true)
    try {
      await onReviewCard(activeCard.cardId, rating)
      setFlipped(false)
    } finally {
      setBusy(false)
    }
  }, [activeCard, onReviewCard, busy])

  const handleRateCardClick = useCallback((rating: FsrsRating) => {
    void handleRateCard(rating)
  }, [handleRateCard])

  const handleScheduleDaily = useCallback(async () => {
    /* v8 ignore next -- schedule button only renders when onScheduleReview is defined and disables while busy */
    if (onScheduleReview === undefined || busy || brain.cards.length === 0) return
    setBusy(true)
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      const normalized = /^\d{2}:\d{2}$/.test(scheduleTime) ? `${scheduleTime}:00` : '20:00:00'
      const result = await onScheduleReview({
        title: t('hub.scheduleDefaultTitle'),
        dailyTime: normalized,
        timeZone: tz,
      })
      setScheduleReceipt(
        !result.scheduled
          ? t('hub.scheduleUnavailable')
          : result.alreadyExists
            ? t('hub.scheduleAlreadyExists', { time: scheduleTime })
            : t('hub.scheduleCreated', { time: scheduleTime, count: String(result.dueCardCount) }),
      )
    } catch {
      setScheduleReceipt(t('hub.scheduleUnavailable'))
    } finally {
      setBusy(false)
    }
  }, [onScheduleReview, busy, brain.cards.length, scheduleTime, t])

  const handleScheduleDailyClick = useCallback(() => {
    void handleScheduleDaily()
  }, [handleScheduleDaily])

  const handleAddAnalogy = useCallback(() => {
    const trimmed = newAnalogy.trim()
    if (trimmed.length === 0) return
    if (!analogies.includes(trimmed)) {
      setAnalogies(prev => [...prev, trimmed])
      setProfileDirty(true)
      setProfileSaved(false)
    }
    setNewAnalogy('')
  }, [newAnalogy, analogies])

  const handleRemoveAnalogy = useCallback((item: string) => {
    setAnalogies(prev => prev.filter(x => x !== item))
    setProfileDirty(true)
    setProfileSaved(false)
  }, [])

  const handleSaveProfile = useCallback(async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault()
    /* v8 ignore next -- save button is disabled when busy or onUpdateProfile is absent */
    if (onUpdateProfile === undefined || busy) return
    setBusy(true)
    setProfileSaved(false)
    try {
      await onUpdateProfile({
        displayName,
        background,
        preferredLanguage,
        defaultPedagogyMode,
        analogies,
      })
      setProfileDirty(false)
      setProfileSaved(true)
    } finally {
      setBusy(false)
    }
  }, [onUpdateProfile, busy, displayName, background, preferredLanguage, defaultPedagogyMode, analogies])

  const handleProfileSubmit = useCallback((event: SyntheticEvent<HTMLFormElement>) => {
    void handleSaveProfile(event)
  }, [handleSaveProfile])

  const handleAddConcept = useCallback(async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = newConceptLabel.trim()
    if (trimmed.length === 0 || onUpsertMastery === undefined || busy) return
    const existing = brain.masteryNodes.find(
      node => node.label.trim().toLowerCase() === trimmed.toLowerCase(),
    )
    setBusy(true)
    try {
      await onUpsertMastery({
        ...(existing === undefined ? {} : { conceptId: existing.conceptId }),
        label: trimmed,
        domain: newConceptDomain.trim() || existing?.domain || 'general',
        score: existing?.score ?? 0.5,
      })
      setNewConceptLabel('')
      setNewConceptDomain('')
    } finally {
      setBusy(false)
    }
  }, [newConceptLabel, newConceptDomain, brain.masteryNodes, onUpsertMastery, busy])

  const handleAddConceptSubmit = useCallback((event: SyntheticEvent<HTMLFormElement>) => {
    void handleAddConcept(event)
  }, [handleAddConcept])

  return (
    <section className={css.page} data-testid="course-learning-hub">
      <header className={css.header}>
        <div className={css.headerMain}>
          <div className={css.titleRow}>
            <IconSparkleRegular size={18} />
            <h1 className={css.title}>{t('hub.panelTitle')}</h1>
          </div>
          <p className={css.subtitle}>{t('hub.panelSubtitle')}</p>
        </div>
        <div className={css.statsRow}>
          <Tag tone="quiet">
            {t(brain.courses.length === 1 ? 'hub.statCoursesOne' : 'hub.statCourses', {
              count: String(brain.courses.length),
            })}
          </Tag>
          <Tag tone="info">
            {t(brain.masteryNodes.length === 1 ? 'hub.statConceptsOne' : 'hub.statConcepts', {
              count: String(brain.masteryNodes.length),
            })}
          </Tag>
          <Tag tone={brain.dueCount > 0 ? 'warning' : 'success'}>
            {t('hub.statDue', { count: String(brain.dueCount) })}
          </Tag>
        </div>
      </header>

      <nav className={css.tabBar} role="tablist" aria-label={t('hub.tabsLabel')}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'library'}
          data-testid="course-hub-tab-library"
          className={clsx(css.tabBtn, activeTab === 'library' && css.tabBtnActive)}
          onClick={handleSelectLibrary}
        >
          <IconDeliverDocRegular size={14} />
          <span>{t('hub.tabLibrary')}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'reviews'}
          data-testid="course-hub-tab-reviews"
          className={clsx(css.tabBtn, activeTab === 'reviews' && css.tabBtnActive)}
          onClick={handleSelectReviews}
        >
          <IconAlarmClockOutlineRegular size={14} />
          <span>{t('hub.tabReviews', { count: String(dueCards.length) })}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'star_map'}
          data-testid="course-hub-tab-starmap"
          className={clsx(css.tabBtn, activeTab === 'star_map' && css.tabBtnActive)}
          onClick={handleSelectStarMap}
        >
          <IconLayersOutlineRegular size={14} />
          <span>{t('hub.tabStarMap')}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'profile'}
          data-testid="course-hub-tab-profile"
          className={clsx(css.tabBtn, activeTab === 'profile' && css.tabBtnActive)}
          onClick={handleSelectProfile}
        >
          <IconUserOutlineRegular size={14} />
          <span>{t('hub.tabProfile')}</span>
        </button>
      </nav>

      <div className={css.body}>
        {activeTab === 'library' && (
          brain.courses.length === 0 ? (
            <div className={css.emptyState} data-testid="course-hub-library-empty">
              <span>{t('hub.libraryEmpty')}</span>
              {(onOpenStage !== undefined || onAskConcept !== undefined) && (
                <div className={css.emptyActionRow}>
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid="course-hub-empty-start"
                    onClick={handleEmptyStartClick}
                  >
                    {t('hub.libraryEmptyAction')}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className={css.libraryGrid} data-testid="course-hub-library-grid">
              {brain.courses.map(entry => (
                <CourseLibraryCard
                  key={`${entry.sessionId}:${entry.courseId}`}
                  entry={entry}
                  onOpen={onOpenCourseSession}
                  t={t}
                />
              ))}
            </div>
          )
        )}

        {activeTab === 'reviews' && (
          <div className={css.reviewShell} data-testid="course-hub-reviews">
            <div className={css.scheduleBar}>
              <span className={css.scheduleInfo}>
                <IconAlarmClockOutlineRegular size={15} />
                <span>{t('hub.scheduleHint', { time: scheduleTime })}</span>
              </span>
              {onScheduleReview !== undefined && (
                <div className={css.scheduleControls}>
                  <label className={css.scheduleTimeWrap}>
                    <span className={css.srOnly}>{t('hub.scheduleTimeLabel')}</span>
                    <input
                      type="time"
                      className={css.timeInput}
                      aria-label={t('hub.scheduleTimeLabel')}
                      data-testid="course-hub-schedule-time"
                      value={scheduleTime}
                      disabled={busy}
                      onChange={(e) => {
                        const next = e.target.value
                        setScheduleTime(next)
                        if (/^\d{2}:\d{2}$/.test(next)) saveScheduleTime(next)
                      }}
                    />
                  </label>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || brain.cards.length === 0}
                    data-testid="course-hub-schedule-btn"
                    onClick={handleScheduleDailyClick}
                  >
                    {t('hub.scheduleDailyBtn')}
                  </Button>
                </div>
              )}
            </div>
            {scheduleReceipt !== null && (
              <span className={css.statusNotice} role="status" data-testid="course-hub-schedule-receipt">
                {scheduleReceipt}
              </span>
            )}

            {brain.cards.length === 0 ? (
              <div className={css.emptyState} data-testid="course-hub-reviews-no-cards">
                {t('hub.reviewsNoCards')}
              </div>
            ) : activeCard === null ? (
              <div className={css.emptyState} data-testid="course-hub-reviews-empty">
                {t('hub.reviewsAllDone')}
              </div>
            ) : (
              <>
                <div
                  role="button"
                  tabIndex={0}
                  className={css.reviewCard}
                  data-testid="course-hub-review-card"
                  onClick={handleFlipCard}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      handleFlipCard()
                    }
                  }}
                >
                  {activeCard.sourceCourseTitle !== undefined && (
                    <Tag tone="quiet">{activeCard.sourceCourseTitle}</Tag>
                  )}
                  <div className={css.reviewFront}>{activeCard.front}</div>
                  {activeCard.reading !== undefined && (
                    <div className={css.reviewReading}>{activeCard.reading}</div>
                  )}
                  {flipped ? (
                    <div className={css.reviewBack} data-testid="course-hub-review-back">
                      {activeCard.back}
                    </div>
                  ) : (
                    <span className={css.ratingInterval}>{t('hub.tapToReveal')}</span>
                  )}
                </div>

                <div className={css.ratingRow}>
                  {FSRS_RATINGS.map(item => (
                    <FsrsRatingButton
                      key={item.rating}
                      card={activeCard}
                      rating={item.rating}
                      label={t(item.labelKey)}
                      disabled={busy || onReviewCard === undefined}
                      onRate={handleRateCardClick}
                      t={t}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'star_map' && (
          <div className={css.starMapWrap} data-testid="course-hub-starmap">
            {onUpsertMastery !== undefined && (
              <form className={css.inlineForm} onSubmit={handleAddConceptSubmit}>
                <input
                  type="text"
                  className={css.textInput}
                  placeholder={t('hub.addConceptPlaceholder')}
                  value={newConceptLabel}
                  onChange={(e) => { setNewConceptLabel(e.target.value) }}
                />
                <input
                  type="text"
                  className={css.textInput}
                  placeholder={t('hub.addDomainPlaceholder')}
                  value={newConceptDomain}
                  onChange={(e) => { setNewConceptDomain(e.target.value) }}
                />
                <Button type="submit" variant="outline" size="sm" disabled={busy || newConceptLabel.trim().length === 0}>
                  {t('hub.addConceptBtn')}
                </Button>
              </form>
            )}
            {brain.masteryNodes.length === 0 ? (
              <div className={css.emptyState} data-testid="course-hub-starmap-empty">
                {t('hub.starMapEmpty')}
              </div>
            ) : (
              <div className={css.starMapCanvas}>
                <WidgetRegistry
                  module={starMapModule}
                  onAskAnchor={handleAskStarMapAnchor}
                  t={t}
                />
              </div>
            )}
          </div>
        )}

        {activeTab === 'profile' && (
          <form className={css.profileShell} data-testid="course-hub-profile" onSubmit={handleProfileSubmit}>
            <div className={css.fieldGroup}>
              <label className={css.fieldLabel} htmlFor="course-hub-name">{t('hub.profileName')}</label>
              <input
                id="course-hub-name"
                type="text"
                className={css.textInput}
                placeholder={t('hub.profileNamePlaceholder')}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value)
                  setProfileDirty(true)
                  setProfileSaved(false)
                }}
              />
            </div>

            <div className={css.fieldGrid}>
              <div className={css.fieldGroup}>
                <label className={css.fieldLabel} htmlFor="course-hub-lang">{t('hub.profileLanguage')}</label>
                <select
                  id="course-hub-lang"
                  className={css.textInput}
                  data-testid="course-hub-language-select"
                  value={preferredLanguage}
                  onChange={(e) => {
                    setPreferredLanguage(e.target.value)
                    setProfileDirty(true)
                    setProfileSaved(false)
                  }}
                >
                  {PROFILE_LANGUAGE_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div className={css.fieldGroup}>
                <label className={css.fieldLabel} htmlFor="course-hub-pedagogy">{t('hub.profilePedagogyMode')}</label>
                <select
                  id="course-hub-pedagogy"
                  className={css.textInput}
                  data-testid="course-hub-pedagogy-select"
                  value={defaultPedagogyMode}
                  onChange={(e) => {
                    setDefaultPedagogyMode(e.target.value as PedagogyMode)
                    setProfileDirty(true)
                    setProfileSaved(false)
                  }}
                >
                  {PEDAGOGY_MODES.map(mode => (
                    <option key={mode.id} value={mode.id}>{t(mode.labelKey)}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className={css.fieldGroup}>
              <label className={css.fieldLabel} htmlFor="course-hub-bg">{t('hub.profileBackground')}</label>
              <textarea
                id="course-hub-bg"
                className={css.textareaInput}
                placeholder={t('hub.profileBackgroundPlaceholder')}
                value={background}
                onChange={(e) => {
                  setBackground(e.target.value)
                  setProfileDirty(true)
                  setProfileSaved(false)
                }}
              />
            </div>

            <div className={css.fieldGroup}>
              <span className={css.fieldLabel}>{t('hub.profileAnalogies')}</span>
              <div className={css.chipList}>
                {analogies.map(item => (
                  <AnalogyChipItem
                    key={item}
                    value={item}
                    onRemove={handleRemoveAnalogy}
                    removeLabel={t('hub.removeAnalogy')}
                  />
                ))}
              </div>
              <div className={css.inlineForm}>
                <input
                  type="text"
                  className={css.textInput}
                  data-testid="course-hub-analogy-input"
                  placeholder={t('hub.profileAnalogyPlaceholder')}
                  value={newAnalogy}
                  onChange={(e) => { setNewAnalogy(e.target.value) }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      handleAddAnalogy()
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="course-hub-add-analogy"
                  onClick={handleAddAnalogy}
                >
                  {t('hub.addAnalogyBtn')}
                </Button>
              </div>
            </div>

            <div className={css.inlineForm}>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={busy || onUpdateProfile === undefined}
                data-testid="course-hub-save-profile"
              >
                <IconCheckOutlineRegular size={13} />
                <span>{t('hub.saveProfileBtn')}</span>
              </Button>
              {profileSaved && (
                <span className={css.statusNotice} role="status" data-testid="course-hub-profile-saved">
                  {t('hub.profileSaved')}
                </span>
              )}
            </div>
          </form>
        )}
      </div>
    </section>
  )
}
