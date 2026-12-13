/**
 * Multi-Track Causal Timeline & Chronological Ordering Quiz (`timeline` Wave 1 widget).
 * Supports horizontal/vertical layout, parallel multi-track comparison, era filters,
 * causal link exploration, expandable detail drawer, and interactive ordering quiz.
 * @module @deepseek-ai/dsh-course/client/widgets/TimelineWidget
 */

import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  IconClockOutlineRegular,
  IconQuestionOutlineRegular,
  IconRefreshOutlineRegular,
  IconSendOutlineRegular,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { formatWidgetActionSummary, parseTimelineSpec, type TimelineEvent } from '../../widget-protocol.ts'
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx'
import css from './TimelineWidget.module.css'

function buildShuffledIds(events: readonly TimelineEvent[]): readonly string[] {
  const ids = events.map(e => e.id)
  if (ids.length <= 1) return ids
  // Deterministic rotation/swap so the initial quiz order never trivially matches the answer.
  const copy = [...ids]
  for (let i = 0; i < copy.length - 1; i += 2) {
    const a = copy[i]
    const b = copy[i + 1]
    if (a !== undefined && b !== undefined) {
      copy[i] = b
      copy[i + 1] = a
    }
  }
  return copy
}

/**
 * Multi-Track Causal Timeline & Ordering Quiz widget.
 * @param props - standard micro-widget component inputs.
 * @returns timeline stage surface.
 */
export default function TimelineWidget({
  module,
  onAskAnchor,
  onWidgetAction,
  t,
}: CourseWidgetComponentProps): ReactNode {
  const spec = useMemo(() => parseTimelineSpec(module.spec), [module.spec])
  const [orientationOverride, setOrientationOverride] = useState<'horizontal' | 'vertical' | null>(null)
  const [modeOverride, setModeOverride] = useState<'explore' | 'sort' | null>(null)
  const [selectedEraId, setSelectedEraId] = useState<string>('all')
  const [selectedTrackId, setSelectedTrackId] = useState<string>('all')
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)
  const [sortOrderState, setSortOrderState] = useState<{
    readonly rev: number
    readonly ids: readonly string[]
  } | null>(null)
  const [sortChecked, setSortChecked] = useState(false)

  const effectiveOrientation = orientationOverride ?? spec.orientation
  const effectiveMode = modeOverride ?? spec.quizMode
  const expectedOrder = useMemo(() => spec.events.map(e => e.id), [spec.events])
  const eventById = useMemo(() => {
    const map = new Map<string, TimelineEvent>()
    for (const ev of spec.events) map.set(ev.id, ev)
    return map
  }, [spec.events])

  const sortOrder = useMemo(() => {
    if (sortOrderState !== null && sortOrderState.rev === module.revision) {
      return sortOrderState.ids
    }
    return buildShuffledIds(spec.events)
  }, [sortOrderState, module.revision, spec.events])

  const filteredEvents = useMemo(() => {
    return spec.events.filter((ev) => {
      if (selectedEraId !== 'all' && ev.eraId !== selectedEraId) return false
      if (selectedTrackId !== 'all' && ev.trackId !== selectedTrackId) return false
      return true
    })
  }, [spec.events, selectedEraId, selectedTrackId])

  const effectiveEventId = selectedEventId ?? spec.activeEventId ?? filteredEvents[0]?.id ?? null
  const activeEvent = effectiveEventId === null ? null : (eventById.get(effectiveEventId) ?? null)

  const incomingCauses = useMemo(() => {
    if (activeEvent === null) return []
    const items: Array<{ readonly link: typeof spec.causalLinks[number]; readonly event: TimelineEvent }> = []
    for (const link of spec.causalLinks) {
      if (link.toId !== activeEvent.id) continue
      const ev = eventById.get(link.fromId)
      if (ev !== undefined) items.push({ link, event: ev })
    }
    return items
  }, [activeEvent, spec.causalLinks, eventById])

  const outgoingEffects = useMemo(() => {
    if (activeEvent === null) return []
    const items: Array<{ readonly link: typeof spec.causalLinks[number]; readonly event: TimelineEvent }> = []
    for (const link of spec.causalLinks) {
      if (link.fromId !== activeEvent.id) continue
      const ev = eventById.get(link.toId)
      if (ev !== undefined) items.push({ link, event: ev })
    }
    return items
  }, [activeEvent, spec.causalLinks, eventById])

  const relatedIds = useMemo(() => {
    const set = new Set<string>()
    for (const entry of incomingCauses) set.add(entry.event.id)
    for (const entry of outgoingEffects) set.add(entry.event.id)
    return set
  }, [incomingCauses, outgoingEffects])

  const handleMoveItem = useCallback(
    (index: number, delta: -1 | 1) => {
      const target = index + delta
      if (target < 0 || target >= sortOrder.length) return
      const next = [...sortOrder]
      const a = next[index]
      const b = next[target]
      if (a === undefined || b === undefined) return
      next[index] = b
      next[target] = a
      setSortOrderState({ rev: module.revision, ids: next })
      setSortChecked(false)
    },
    [sortOrder, module.revision],
  )

  const sortCorrectCount = useMemo(() => {
    let count = 0
    for (let i = 0; i < sortOrder.length; i += 1) {
      if (sortOrder[i] === expectedOrder[i]) count += 1
    }
    return count
  }, [sortOrder, expectedOrder])

  const handleSubmitOrder = useCallback(() => {
    setSortChecked(true)
    if (onWidgetAction === undefined) return
    const orderedTitles = sortOrder.map(id => eventById.get(id)?.title ?? id)
    void onWidgetAction({
      moduleId: module.moduleId,
      widgetType: module.widgetType,
      actionType: 'timeline_submit_order',
      summary: formatWidgetActionSummary({
        kind: 'timeline_order',
        correct: sortCorrectCount,
        total: expectedOrder.length,
        titles: orderedTitles,
      }),
      payload: {
        submittedOrder: [...sortOrder],
        correctCount: sortCorrectCount,
        total: expectedOrder.length,
      },
    })
  }, [onWidgetAction, sortOrder, eventById, module.moduleId, module.widgetType, sortCorrectCount, expectedOrder.length])

  const handleAskEvent = useCallback(() => {
    if (activeEvent === null) return
    onAskAnchor(
      {
        pane: 'math',
        moduleId: module.moduleId,
        moduleKind: 'widget',
        refId: activeEvent.id,
        excerpt: `[${activeEvent.date}] ${activeEvent.title}: ${activeEvent.summary}`,
      },
      `${activeEvent.date} · ${activeEvent.title}`,
    )
  }, [activeEvent, module.moduleId, onAskAnchor])

  const renderEventCard = (ev: TimelineEvent) => {
    const isActive = ev.id === effectiveEventId
    const isCausal = relatedIds.has(ev.id)
    return (
      <button
        key={ev.id}
        type="button"
        data-timeline-event={ev.id}
        className={clsx(
          css.eventCard,
          effectiveOrientation === 'vertical' && css.verticalCard,
          isActive && css.eventCardActive,
          !isActive && isCausal && css.eventCardCausal,
        )}
        onClick={() => { setSelectedEventId(ev.id) }}
      >
        <span className={css.eventDate}>{ev.date}</span>
        <span className={css.eventTitle}>{ev.title}</span>
        <span className={css.eventSummary}>{ev.summary}</span>
        {ev.tags !== undefined && ev.tags.length > 0 && (
          <span className={css.tagRow}>
            {ev.tags.map(tag => <Tag key={tag} tone="neutral">{tag}</Tag>)}
          </span>
        )}
      </button>
    )
  }

  return (
    <section
      className={css.root}
      aria-label={module.title}
      data-testid="course-widget-timeline"
      data-widget-type="timeline"
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          <IconClockOutlineRegular size={14} />
          <h3 className={css.title}>{module.title}</h3>
        </div>
        <button type="button" className={css.toolBtn} onClick={handleAskEvent}>
          <IconQuestionOutlineRegular size={13} />
          <span>{t('widget.timeline.askEvent')}</span>
        </button>
      </header>

      <div className={css.toolbar}>
        <button
          type="button"
          className={clsx(css.toolBtn, effectiveMode === 'explore' && css.toolBtnActive)}
          data-timeline-mode="explore"
          onClick={() => { setModeOverride('explore') }}
        >
          {t('widget.timeline.exploreMode')}
        </button>
        <button
          type="button"
          className={clsx(css.toolBtn, effectiveMode === 'sort' && css.toolBtnActive)}
          data-timeline-mode="sort"
          onClick={() => { setModeOverride('sort') }}
        >
          {t('widget.timeline.sortQuizMode')}
        </button>
        {effectiveMode === 'explore' && (
          <>
            <button
              type="button"
              className={clsx(css.toolBtn, effectiveOrientation === 'horizontal' && css.toolBtnActive)}
              onClick={() => { setOrientationOverride('horizontal') }}
            >
              {t('widget.timeline.horizontal')}
            </button>
            <button
              type="button"
              className={clsx(css.toolBtn, effectiveOrientation === 'vertical' && css.toolBtnActive)}
              onClick={() => { setOrientationOverride('vertical') }}
            >
              {t('widget.timeline.vertical')}
            </button>
          </>
        )}
      </div>

      {effectiveMode === 'explore' && (spec.eras.length > 0 || spec.tracks.length > 0) && (
        <div className={css.filterStrip}>
          {spec.eras.length > 0 && (
            <>
              <button
                type="button"
                className={clsx(css.chip, selectedEraId === 'all' && css.chipActive)}
                onClick={() => { setSelectedEraId('all') }}
              >
                {t('widget.timeline.allEras')}
              </button>
              {spec.eras.map(era => (
                <button
                  key={era.id}
                  type="button"
                  data-timeline-era={era.id}
                  className={clsx(css.chip, selectedEraId === era.id && css.chipActive)}
                  onClick={() => { setSelectedEraId(era.id) }}
                >
                  {era.range ? `${era.label} (${era.range})` : era.label}
                </button>
              ))}
            </>
          )}
          {spec.tracks.length > 0 && (
            <>
              <button
                type="button"
                className={clsx(css.chip, selectedTrackId === 'all' && css.chipActive)}
                onClick={() => { setSelectedTrackId('all') }}
              >
                {t('widget.timeline.allTracks')}
              </button>
              {spec.tracks.map(track => (
                <button
                  key={track.id}
                  type="button"
                  data-timeline-track={track.id}
                  className={clsx(css.chip, selectedTrackId === track.id && css.chipActive)}
                  onClick={() => { setSelectedTrackId(track.id) }}
                >
                  {track.label}
                </button>
              ))}
            </>
          )}
        </div>
      )}

      <div className={css.body}>
        {effectiveMode === 'sort' ? (
          <div>
            <div className={css.sortList} data-testid="timeline-sort-list">
              {sortOrder.map((id, idx) => {
                const ev = eventById.get(id)
                if (ev === undefined) return null
                const isRight = sortChecked && expectedOrder[idx] === id
                const isWrong = sortChecked && expectedOrder[idx] !== id
                return (
                  <div
                    key={id}
                    data-sort-item={id}
                    className={clsx(
                      css.sortRow,
                      isRight && css.sortRowCorrect,
                      isWrong && css.sortRowWrong,
                    )}
                  >
                    <div className={css.sortInfo}>
                      <span className={css.eventTitle}>{`${idx + 1}. ${ev.title}`}</span>
                      <span className={css.eventSummary}>{ev.summary}</span>
                      {sortChecked && <span className={css.eventDate}>{ev.date}</span>}
                    </div>
                    <div className={css.sortControls}>
                      <button
                        type="button"
                        className={css.toolBtn}
                        aria-label={t('widget.timeline.moveUp')}
                        disabled={idx === 0}
                        onClick={() => { handleMoveItem(idx, -1) }}
                      >
                        <IconChevronUpOutlineRegular size={13} />
                      </button>
                      <button
                        type="button"
                        className={css.toolBtn}
                        aria-label={t('widget.timeline.moveDown')}
                        disabled={idx === sortOrder.length - 1}
                        onClick={() => { handleMoveItem(idx, 1) }}
                      >
                        <IconChevronDownOutlineRegular size={13} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
            <div className={css.sortFooter}>
              <button
                type="button"
                className={css.toolBtn}
                data-testid="timeline-check-order"
                onClick={() => { setSortChecked(true) }}
              >
                <IconCheckOutlineRegular size={13} />
                <span>{t('widget.check')}</span>
              </button>
              <button
                type="button"
                className={css.toolBtn}
                onClick={() => {
                  setSortOrderState({ rev: module.revision, ids: buildShuffledIds(spec.events) })
                  setSortChecked(false)
                }}
              >
                <IconRefreshOutlineRegular size={12} />
                <span>{t('widget.reset')}</span>
              </button>
              <button
                type="button"
                className={css.primaryBtn}
                data-testid="timeline-submit-order"
                disabled={onWidgetAction === undefined}
                onClick={handleSubmitOrder}
              >
                <IconSendOutlineRegular size={12} />
                <span>{t('widget.timeline.submitOrder')}</span>
              </button>
              {sortChecked && (
                <span className={css.scoreBadge} data-testid="timeline-sort-score">
                  {t('widget.timeline.sortScore', {
                    correct: sortCorrectCount,
                    total: expectedOrder.length,
                  })}
                </span>
              )}
            </div>
          </div>
        ) : spec.tracks.length > 1 && selectedTrackId === 'all' ? (
          spec.tracks.map((track) => {
            const trackEvents = filteredEvents.filter(ev => ev.trackId === track.id)
            if (trackEvents.length === 0) return null
            return (
              <div key={track.id} className={css.trackGroup}>
                <div className={css.trackHeading}>
                  <span
                    className={css.trackDot}
                    style={track.color === undefined ? undefined : { background: track.color }}
                  />
                  <span>{track.label}</span>
                </div>
                <div className={effectiveOrientation === 'vertical' ? css.verticalRail : css.horizontalRail}>
                  {trackEvents.map(renderEventCard)}
                </div>
              </div>
            )
          })
        ) : (
          <div className={effectiveOrientation === 'vertical' ? css.verticalRail : css.horizontalRail}>
            {filteredEvents.map(renderEventCard)}
          </div>
        )}
      </div>

      {effectiveMode === 'explore' && activeEvent !== null && (
        <footer className={css.detailDrawer} data-testid="timeline-detail">
          <div className={css.detailHeader}>
            <span className={css.detailTitle}>{`${activeEvent.date} · ${activeEvent.title}`}</span>
          </div>
          <p className={css.detailText}>{activeEvent.detail ?? activeEvent.summary}</p>
          {(incomingCauses.length > 0 || outgoingEffects.length > 0) && (
            <div className={css.causalStrip}>
              {incomingCauses.map(({ link, event }) => (
                <button
                  key={`in-${event.id}`}
                  type="button"
                  className={css.causalBtn}
                  onClick={() => { setSelectedEventId(event.id) }}
                >
                  <span>{`${t('widget.timeline.causedBy')}: ${event.title}${link.label ? ` (${link.label})` : ''}`}</span>
                </button>
              ))}
              {outgoingEffects.map(({ link, event }) => (
                <button
                  key={`out-${event.id}`}
                  type="button"
                  className={css.causalBtn}
                  onClick={() => { setSelectedEventId(event.id) }}
                >
                  <span>{`${t('widget.timeline.leadsTo')}: ${event.title}${link.label ? ` (${link.label})` : ''}`}</span>
                </button>
              ))}
            </div>
          )}
        </footer>
      )}
    </section>
  )
}
