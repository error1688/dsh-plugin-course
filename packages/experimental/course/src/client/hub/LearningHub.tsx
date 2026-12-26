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
import type { SessionId } from '@deepseek-ai/dsh-session/types'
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
  CourseCancelReviewScheduleValue,
  CourseClearBrainValue,
  CourseDeleteBrainEntryRequest,
  CourseDeleteBrainEntryValue,
  CourseLibraryEntry,
  CourseListReviewSchedulesValue,
  CourseReviewCardValue,
  CourseReviewScheduleItem,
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
import {
  computeNextDueDelayMs,
  coursePhaseLocaleKey,
  PEDAGOGY_MODES,
  pedagogyModeLabelKey,
} from '../stage/stage-helpers.ts'
import { WidgetRegistry } from '../widgets/WidgetRegistry.tsx'
import css from './LearningHub.module.css'

/** Main panel and left-sidebar entry identifier for the Course Learning Hub. */
export const LEARNING_HUB_PANEL_ID = 'course-hub' as MainPanelId

/** Tab keys inside {@link LearningHubPage}. */
export type LearningHubTab = 'library' | 'reviews' | 'star_map' | 'profile'

/** Programmatic tab-focus request sent to {@link LearningHubPage} (e.g. from the narrow due badge). */
export interface LearningHubTabRequest {
  readonly tab: LearningHubTab
  readonly seq: number
}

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
    readonly requestedTab: ObservableSnapshot<LearningHubTabRequest | null>
  }
  readonly onOpenCourseSession?: ((sessionId: SessionId, courseId: string) => void) | undefined
  readonly onOpenStage?: (() => void) | undefined
  readonly onAskConcept?: ((label: string, sourceSessionId?: SessionId) => void) | undefined
  readonly onReviewCard?: ((cardId: string, rating: FsrsRating) => Promise<CourseReviewCardValue>) | undefined
  readonly onScheduleReview?: ((request: CourseScheduleReviewRequest) => Promise<CourseScheduleReviewValue>) | undefined
  readonly onListReviewSchedules?: (() => Promise<CourseListReviewSchedulesValue>) | undefined
  readonly onCancelReviewSchedule?: ((scheduleId: string) => Promise<CourseCancelReviewScheduleValue>) | undefined
  readonly onUpdateProfile?: ((patch: CourseUpdateProfileRequest) => Promise<void>) | undefined
  readonly onUpsertMastery?: ((input: CourseUpsertMasteryRequest) => Promise<void>) | undefined
  readonly onDeleteBrainEntry?: ((request: CourseDeleteBrainEntryRequest) => Promise<CourseDeleteBrainEntryValue>) | undefined
  readonly onClearBrain?: (() => Promise<CourseClearBrainValue>) | undefined
}

/** Composed props for {@link LearningHubDueBadge}. */
export type LearningHubDueBadgeProps =
  & Pick<PropsRuntime<'sidebar.panellist.trailing'>, 'wide' | 'active'>
  & Partial<InjectFace<LearningHubBadgeInjected>>
  & PropsLocale<typeof NS>

/** Composed props for {@link LearningHubPage}. */
export type LearningHubPageProps =
  & Partial<InjectFace<LearningHubPageInjected>>
  & PropsLocale<typeof NS>

const EMPTY_BRAIN: CourseBrainSnapshot = {
  version: 0,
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

function useLiveDueNow(cards: readonly FsrsCard[] | undefined): number {
  const [tickNowMs, setTickNowMs] = useState(() => Date.now())
  const currentNowMs = Math.max(tickNowMs, Date.now())
  useEffect(() => {
    if (cards === undefined || cards.length === 0) return
    const delay = computeNextDueDelayMs(cards, Date.now())
    if (delay === null) return
    const timer = globalThis.setTimeout(() => { setTickNowMs(Date.now()) }, delay)
    return () => { globalThis.clearTimeout(timer) }
  }, [cards, tickNowMs])
  return currentNowMs
}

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
  const brainCards = typeof useBrain === 'function' ? useBrain(s => s.cards) : undefined
  const fallbackDueCount = typeof useBrain === 'function' ? useBrain(s => s.dueCount) : 0
  const nowMs = useLiveDueNow(brainCards)
  const dueCount = useMemo(() => {
    if (brainCards !== undefined && brainCards.length > 0) {
      return brainCards.filter(card => isFsrsCardDue(card, nowMs)).length
    }
    return fallbackDueCount
  }, [brainCards, fallbackDueCount, nowMs])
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

const PROFILE_LANGUAGE_OPTIONS: readonly { readonly value: string; readonly labelKey: CourseLocaleKey }[] = [
  { value: 'zh', labelKey: 'hub.langZh' },
  { value: 'en', labelKey: 'hub.langEn' },
  { value: 'ja', labelKey: 'hub.langJa' },
  { value: 'es', labelKey: 'hub.langEs' },
  { value: 'fr', labelKey: 'hub.langFr' },
  { value: 'de', labelKey: 'hub.langDe' },
  { value: 'ru', labelKey: 'hub.langRu' },
  { value: 'pt', labelKey: 'hub.langPt' },
]

function CourseLibraryCard({
  entry,
  onOpen,
  t,
}: {
  readonly entry: CourseLibraryEntry
  readonly onOpen?: ((sessionId: SessionId, courseId: string) => void) | undefined
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const handleOpen = useCallback(() => {
    onOpen?.(entry.sessionId, entry.courseId)
  }, [entry.sessionId, entry.courseId, onOpen])
  const pct = entry.totalBeats > 0
    ? Math.min(100, Math.round((entry.beatsCompleted / entry.totalBeats) * 100))
    : (entry.phase === 'COMPLETED' ? 100 : 0)
  const isStalledTeaching = entry.phase === 'TEACHING' && entry.beatsCompleted === 0
  const statusTone = entry.phase === 'COMPLETED'
    ? 'success'
    : isStalledTeaching
      ? 'warning'
      : 'info'
  const statusLabel = isStalledTeaching
    ? t('hub.statusNotStarted')
    : t(coursePhaseLocaleKey(entry.phase))

  return (
    <article className={css.courseCard} data-testid={`course-hub-item-${entry.courseId}`}>
      <div className={css.courseCardHead}>
        <h3 className={css.courseCardTitle}>{entry.title}</h3>
        <Tag tone={statusTone}>{statusLabel}</Tag>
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
            {entry.phase === 'COMPLETED' ? t('hub.reviewCourse') : t('hub.resumeCourse')}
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

function ReviewScheduleItemRow({
  item,
  busy,
  onCancel,
  t,
}: {
  readonly item: CourseReviewScheduleItem
  readonly busy: boolean
  readonly onCancel?: ((scheduleId: string) => void) | undefined
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const handleCancelClick = useCallback(() => {
    onCancel?.(item.scheduleId)
  }, [item.scheduleId, onCancel])
  return (
    <div
      className={css.scheduleItem}
      data-testid={`course-hub-schedule-item-${item.scheduleId}`}
    >
      <div className={css.scheduleItemMain}>
        <span className={css.scheduleItemTitle}>{item.title}</span>
        <span className={css.scheduleItemMeta}>
          {item.dailyTime !== undefined
            ? `${item.dailyTime}${item.timeZone ? ` (${item.timeZone})` : ''}`
            : t('hub.scheduleNextRun', { time: item.scheduledAt })}
        </span>
      </div>
      {onCancel !== undefined && (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          data-testid={`course-hub-cancel-schedule-${item.scheduleId}`}
          onClick={handleCancelClick}
        >
          {t('hub.scheduleCancelBtn')}
        </Button>
      )}
    </div>
  )
}

function ErrorNoteMemoryRow({
  index,
  sessionId,
  courseId,
  courseTitle,
  note,
  busy,
  onDelete,
  deleteLabel,
}: {
  readonly index: number
  readonly sessionId: SessionId
  readonly courseId: string
  readonly courseTitle: string
  readonly note: string
  readonly busy: boolean
  readonly onDelete?: ((request: CourseDeleteBrainEntryRequest) => void) | undefined
  readonly deleteLabel: string
}): ReactNode {
  const handleDelete = useCallback(() => {
    onDelete?.({ kind: 'errorNote', sessionId, courseId, note })
  }, [onDelete, sessionId, courseId, note])
  return (
    <li className={css.memoryItem} data-testid={`course-hub-error-note-${index}`}>
      <div className={css.memoryItemBody}>
        <Tag tone="quiet">{courseTitle}</Tag>
        <span className={css.memoryItemText}>{note}</span>
      </div>
      {onDelete !== undefined && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          data-testid={`course-hub-delete-error-note-${index}`}
          onClick={handleDelete}
        >
          {deleteLabel}
        </Button>
      )}
    </li>
  )
}

function SavedAnalogyMemoryRow({
  index,
  value,
  busy,
  onDelete,
  deleteLabel,
}: {
  readonly index: number
  readonly value: string
  readonly busy: boolean
  readonly onDelete: (request: CourseDeleteBrainEntryRequest) => void
  readonly deleteLabel: string
}): ReactNode {
  const handleDelete = useCallback(() => {
    onDelete({ kind: 'analogy', value })
  }, [onDelete, value])
  return (
    <li className={css.memoryItem} data-testid={`course-hub-memory-analogy-${index}`}>
      <span className={css.memoryItemText}>{value}</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        data-testid={`course-hub-delete-analogy-${index}`}
        onClick={handleDelete}
      >
        {deleteLabel}
      </Button>
    </li>
  )
}

function MasteryMemoryRow({
  node,
  busy,
  onDelete,
  deleteLabel,
}: {
  readonly node: MasteryNode
  readonly busy: boolean
  readonly onDelete: (request: CourseDeleteBrainEntryRequest) => void
  readonly deleteLabel: string
}): ReactNode {
  const handleDelete = useCallback(() => {
    onDelete({ kind: 'masteryNode', conceptId: node.conceptId })
  }, [onDelete, node.conceptId])
  return (
    <li className={css.memoryItem} data-testid={`course-hub-memory-node-${node.conceptId}`}>
      <div className={css.memoryItemBody}>
        <span className={css.scheduleItemTitle}>{node.label}</span>
        {node.notes !== undefined && node.notes.length > 0 && (
          <span className={css.memoryItemText}>{node.notes}</span>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        data-testid={`course-hub-delete-node-${node.conceptId}`}
        onClick={handleDelete}
      >
        {deleteLabel}
      </Button>
    </li>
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
  useRequestedTab,
  onOpenCourseSession,
  onOpenStage,
  onAskConcept,
  onReviewCard,
  onScheduleReview,
  onListReviewSchedules,
  onCancelReviewSchedule,
  onUpdateProfile,
  onUpsertMastery,
  onDeleteBrainEntry,
  onClearBrain,
  t,
}: LearningHubPageProps): ReactNode {
  const brain = typeof useBrain === 'function' ? useBrain(s => s) : EMPTY_BRAIN
  const requestedTab = typeof useRequestedTab === 'function' ? useRequestedTab(s => s) : null
  const uiLanguage = t('settings.sampleLanguage')
  const isDefaultProfile =
    brain.profile.preferredLanguage === ''
    || brain.profile.updatedAt === ''
    || brain.profile.updatedAt === '1970-01-01T00:00:00.000Z'
  const [activeTab, setActiveTab] = useState<LearningHubTab>(() => requestedTab?.tab ?? 'library')
  const [lastAppliedTabSeq, setLastAppliedTabSeq] = useState<number>(() => requestedTab?.seq ?? 0)
  const [flipped, setFlipped] = useState(false)
  const [busy, setBusy] = useState(false)
  const [scheduleTime, setScheduleTime] = useState(readSavedScheduleTime)
  const [scheduleReceipt, setScheduleReceipt] = useState<string | null>(null)
  const [activeSchedules, setActiveSchedules] = useState<readonly CourseReviewScheduleItem[]>([])
  const [profileSaved, setProfileSaved] = useState(false)
  const [profileDirty, setProfileDirty] = useState(false)
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [clearDoneNotice, setClearDoneNotice] = useState(false)

  useEffect(() => {
    if (requestedTab !== null && requestedTab.seq > lastAppliedTabSeq) {
      setActiveTab(requestedTab.tab)
      setLastAppliedTabSeq(requestedTab.seq)
    }
  }, [requestedTab, lastAppliedTabSeq])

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
  }, [brain.profile.updatedAt, brain.version, profileDirty, isDefaultProfile, uiLanguage])

  const nowMs = useLiveDueNow(brain.cards)
  const dueCards = useMemo(
    () => brain.cards.filter(card => isFsrsCardDue(card, nowMs)),
    [brain.cards, nowMs],
  )
  const liveDueCount = brain.cards.length > 0 ? dueCards.length : brain.dueCount
  const activeCard = dueCards[0] ?? null

  const refreshSchedules = useCallback(async () => {
    if (onListReviewSchedules === undefined) return
    let result: CourseListReviewSchedulesValue
    try {
      result = await onListReviewSchedules()
    } catch (_listErr) {
      // Optional schedule listing failed; keep existing schedule state intact.
      return
    }
    setActiveSchedules(result.available ? result.schedules.filter(item => item.status !== 'ended') : [])
  }, [onListReviewSchedules])

  useEffect(() => {
    if (activeTab === 'reviews' && onListReviewSchedules !== undefined) {
      void refreshSchedules()
    }
  }, [activeTab, onListReviewSchedules, refreshSchedules])

  const starMapModule = useMemo<WidgetStageModule>(() => ({
    kind: 'widget',
    moduleId: 'course-hub-starmap',
    beatId: 'hub',
    title: t('hub.tabStarMap'),
    widgetType: 'mindmap',
    spec: buildStarMapSpec(t('hub.starMapRoot'), brain.masteryNodes, brain.masteryEdges),
    revision: brain.version,
  }), [brain.masteryNodes, brain.masteryEdges, brain.version, t])

  const errorNoteEntries = useMemo(() => {
    const items: { readonly sessionId: SessionId; readonly courseId: string; readonly courseTitle: string; readonly note: string }[] = []
    for (const course of brain.courses) {
      for (const note of course.errorNotes) {
        items.push({
          sessionId: course.sessionId,
          courseId: course.courseId,
          courseTitle: course.title,
          note,
        })
      }
    }
    return items
  }, [brain.courses])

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
      if (!result.scheduled) {
        setScheduleReceipt(t('hub.scheduleUnavailable'))
      } else if (result.updated === true) {
        setScheduleReceipt(t('hub.scheduleUpdated', { time: scheduleTime }))
      } else if (result.alreadyExists === true) {
        setScheduleReceipt(t('hub.scheduleAlreadyExists', { time: scheduleTime }))
      } else {
        setScheduleReceipt(t('hub.scheduleCreated', { time: scheduleTime, count: String(result.dueCardCount) }))
      }
      await refreshSchedules()
    } catch (_scheduleErr) {
      setScheduleReceipt(t('hub.scheduleUnavailable'))
    } finally {
      setBusy(false)
    }
  }, [onScheduleReview, busy, brain.cards.length, scheduleTime, t, refreshSchedules])

  const handleScheduleDailyClick = useCallback(() => {
    void handleScheduleDaily()
  }, [handleScheduleDaily])

  const handleCancelSchedule = useCallback(async (scheduleId: string) => {
    if (onCancelReviewSchedule === undefined || busy) return
    setBusy(true)
    try {
      const res = await onCancelReviewSchedule(scheduleId)
      if (res.cancelled) {
        setActiveSchedules(prev => prev.filter(item => item.scheduleId !== scheduleId))
        setScheduleReceipt(t('hub.scheduleCanceled'))
      }
    } catch (_cancelErr) {
      setScheduleReceipt(t('hub.scheduleUnavailable'))
    } finally {
      setBusy(false)
    }
  }, [onCancelReviewSchedule, busy, t])

  const handleCancelScheduleClick = useCallback((scheduleId: string) => {
    void handleCancelSchedule(scheduleId)
  }, [handleCancelSchedule])

  const handleDeleteEntry = useCallback(async (request: CourseDeleteBrainEntryRequest) => {
    if (onDeleteBrainEntry === undefined || busy) return
    setBusy(true)
    try {
      await onDeleteBrainEntry(request)
    } finally {
      setBusy(false)
    }
  }, [onDeleteBrainEntry, busy])

  const handleDeleteEntryClick = useCallback((request: CourseDeleteBrainEntryRequest) => {
    void handleDeleteEntry(request)
  }, [handleDeleteEntry])

  const handleConfirmClearBrain = useCallback(async () => {
    if (onClearBrain === undefined || busy) return
    setBusy(true)
    try {
      const res = await onClearBrain()
      if (res.cleared) {
        setClearConfirmOpen(false)
        setClearDoneNotice(true)
        setProfileDirty(false)
        setProfileSaved(false)
        setActiveSchedules([])
      }
    } finally {
      setBusy(false)
    }
  }, [onClearBrain, busy])

  const handleConfirmClearBrainClick = useCallback(() => {
    void handleConfirmClearBrain()
  }, [handleConfirmClearBrain])

  const handleOpenClearConfirm = useCallback(() => {
    setClearDoneNotice(false)
    setClearConfirmOpen(true)
  }, [])

  const handleCloseClearConfirm = useCallback(() => {
    setClearConfirmOpen(false)
  }, [])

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
          <Tag tone={liveDueCount > 0 ? 'warning' : 'success'}>
            {t('hub.statDue', { count: String(liveDueCount) })}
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

            {activeSchedules.length > 0 && (
              <div className={css.scheduleList} data-testid="course-hub-active-schedules">
                <span className={css.scheduleListTitle}>{t('hub.scheduleActiveTitle')}</span>
                {activeSchedules.map(item => (
                  <ReviewScheduleItemRow
                    key={item.scheduleId}
                    item={item}
                    busy={busy}
                    onCancel={onCancelReviewSchedule === undefined ? undefined : handleCancelScheduleClick}
                    t={t}
                  />
                ))}
              </div>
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
                    <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>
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

            {(onDeleteBrainEntry !== undefined || errorNoteEntries.length > 0 || brain.masteryNodes.length > 0) && (
              <section className={css.memorySection} data-testid="course-hub-memory-section">
                <h2 className={css.memoryHeading}>{t('hub.memorySectionTitle')}</h2>

                <div className={css.fieldGroup}>
                  <span className={css.fieldLabel}>{t('hub.memoryErrorNotes')}</span>
                  {errorNoteEntries.length === 0 ? (
                    <p className={css.memoryEmpty}>{t('hub.memoryNoErrorNotes')}</p>
                  ) : (
                    <ul className={css.memoryList}>
                      {errorNoteEntries.map((item, idx) => (
                        <ErrorNoteMemoryRow
                          key={`${item.sessionId}:${item.courseId}:${idx}`}
                          index={idx}
                          sessionId={item.sessionId}
                          courseId={item.courseId}
                          courseTitle={item.courseTitle}
                          note={item.note}
                          busy={busy}
                          onDelete={onDeleteBrainEntry === undefined ? undefined : handleDeleteEntryClick}
                          deleteLabel={t('hub.memoryDeleteEntry')}
                        />
                      ))}
                    </ul>
                  )}
                </div>

                {onDeleteBrainEntry !== undefined && brain.profile.analogies.length > 0 && (
                  <div className={css.fieldGroup}>
                    <span className={css.fieldLabel}>{t('hub.profileAnalogies')}</span>
                    <ul className={css.memoryList}>
                      {brain.profile.analogies.map((item, idx) => (
                        <SavedAnalogyMemoryRow
                          key={item}
                          index={idx}
                          value={item}
                          busy={busy}
                          onDelete={handleDeleteEntryClick}
                          deleteLabel={t('hub.memoryDeleteEntry')}
                        />
                      ))}
                    </ul>
                  </div>
                )}

                {onDeleteBrainEntry !== undefined && brain.masteryNodes.length > 0 && (
                  <div className={css.fieldGroup}>
                    <span className={css.fieldLabel}>{t('hub.memoryMasteryNotes')}</span>
                    <ul className={css.memoryList}>
                      {brain.masteryNodes.map(node => (
                        <MasteryMemoryRow
                          key={node.conceptId}
                          node={node}
                          busy={busy}
                          onDelete={handleDeleteEntryClick}
                          deleteLabel={t('hub.memoryDeleteEntry')}
                        />
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}

            {onClearBrain !== undefined && (
              <section className={css.dangerZone} data-testid="course-hub-danger-zone">
                <h2 className={css.dangerTitle}>{t('hub.clearBrainTitle')}</h2>
                <p className={css.dangerHint}>{t('hub.clearBrainHint')}</p>
                {clearConfirmOpen ? (
                  <div className={css.dangerConfirmBox} data-testid="course-hub-clear-brain-confirm-box">
                    <p className={css.dangerConfirmPrompt}>{t('hub.clearBrainConfirmPrompt')}</p>
                    <div className={css.dangerActions}>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        data-testid="course-hub-clear-brain-confirm"
                        onClick={handleConfirmClearBrainClick}
                      >
                        {t('hub.clearBrainConfirmBtn')}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        data-testid="course-hub-clear-brain-cancel"
                        onClick={handleCloseClearConfirm}
                      >
                        {t('hub.clearBrainCancelBtn')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className={css.dangerActions}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      data-testid="course-hub-clear-brain-btn"
                      onClick={handleOpenClearConfirm}
                    >
                      {t('hub.clearBrainBtn')}
                    </Button>
                    {clearDoneNotice && (
                      <span className={css.statusNotice} role="status" data-testid="course-hub-clear-brain-done">
                        {t('hub.clearBrainDone')}
                      </span>
                    )}
                  </div>
                )}
              </section>
            )}
          </form>
        )}
      </div>
    </section>
  )
}
