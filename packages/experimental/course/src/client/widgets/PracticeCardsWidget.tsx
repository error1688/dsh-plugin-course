/**
 * Cognitive Practice Cards Engine (`practice_cards` Wave 1 widget).
 * Unified interactive engine supporting 5 cognitive drill formats:
 * Flashcard, Drag-Sort, Matching, Categorize, and Cloze & Comparison Matrix.
 * @module @deepseek-ai/dsh-course/client/widgets/PracticeCardsWidget
 */

import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCheckOutlineRegular,
  IconChecklistOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconChevronUpOutlineRegular,
  IconQuestionOutlineRegular,
  IconSendOutlineRegular,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  formatWidgetActionSummary,
  parsePracticeCardsSpec,
  type CategorizePracticeCard,
  type ClozeMatrixPracticeCard,
  type DragSortPracticeCard,
  type FlashcardPracticeCard,
  type MatchingPracticeCard,
  type PracticeCard,
} from '../../widget-protocol.ts'
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx'
import { deterministicPairSwap } from './widget-shared.ts'
import css from './PracticeCardsWidget.module.css'

type CardOutcome = 'mastered' | 'review'

function PracticeCheckFooter({
  checked,
  score,
  explanation,
  onCheck,
  t,
}: {
  readonly checked: boolean
  readonly score?: { readonly correct: number; readonly total: number } | undefined
  readonly explanation?: string | undefined
  readonly onCheck: () => void
  readonly t: CourseWidgetComponentProps['t']
}): ReactNode {
  return (
    <>
      <div className={css.actionRow}>
        <button type="button" className={css.primaryBtn} data-testid="practice-check-btn" onClick={onCheck}>
          <IconCheckOutlineRegular size={13} />
          <span>{t('widget.check')}</span>
        </button>
        {checked && score !== undefined && (
          <span>{t('widget.practice.scoreResult', { correct: score.correct, total: score.total })}</span>
        )}
      </div>
      {checked && explanation !== undefined && (
        <div className={css.explanationBox}>{explanation}</div>
      )}
    </>
  )
}

function normalizeAnswer(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

function FlashcardView({
  card,
  forceReveal,
  onOutcome,
  t,
}: {
  readonly card: FlashcardPracticeCard
  readonly forceReveal: boolean
  readonly onOutcome: (outcome: CardOutcome) => void
  readonly t: CourseWidgetComponentProps['t']
}): ReactNode {
  const [flipped, setFlipped] = useState(false)
  const isFlipped = forceReveal || flipped

  return (
    <>
      <button
        type="button"
        className={css.flashcardSurface}
        data-testid="practice-flashcard-surface"
        onClick={() => { setFlipped(f => !f) }}
      >
        <span className={css.flashcardFace}>
          {isFlipped ? t('widget.practice.back') : t('widget.practice.front')}
        </span>
        <span className={css.flashcardMain}>{isFlipped ? card.back : card.front}</span>
        {card.reading !== undefined && (
          <span className={css.flashcardReading}>{card.reading}</span>
        )}
      </button>
      <div className={css.ratingRow}>
        <button type="button" className={css.toolBtn} onClick={() => { setFlipped(f => !f) }}>
          {t('widget.practice.flipCard')}
        </button>
        {isFlipped && (
          <>
            <button
              type="button"
              className={clsx(css.toolBtn, css.rateAgain)}
              data-testid="flashcard-rate-again"
              onClick={() => { onOutcome('review') }}
            >
              {t('widget.practice.rateAgain')}
            </button>
            <button
              type="button"
              className={clsx(css.toolBtn, css.rateGood)}
              data-testid="flashcard-rate-good"
              onClick={() => { onOutcome('mastered') }}
            >
              {t('widget.practice.rateGood')}
            </button>
            <button
              type="button"
              className={clsx(css.toolBtn, css.rateEasy)}
              data-testid="flashcard-rate-easy"
              onClick={() => { onOutcome('mastered') }}
            >
              {t('widget.practice.rateEasy')}
            </button>
          </>
        )}
      </div>
    </>
  )
}

function DragSortView({
  card,
  onOutcome,
  t,
}: {
  readonly card: DragSortPracticeCard
  readonly onOutcome: (outcome: CardOutcome) => void
  readonly t: CourseWidgetComponentProps['t']
}): ReactNode {
  const [order, setOrder] = useState<readonly string[]>(() => deterministicPairSwap(card.items.map(i => i.id)))
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const labelById = useMemo(() => new Map(card.items.map(i => [i.id, i.label])), [card.items])

  const move = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta
    /* v8 ignore next -- move buttons are disabled at index bounds */
    if (nextIdx < 0 || nextIdx >= order.length) return
    const copy = [...order]
    const a = copy[idx]
    const b = copy[nextIdx]
    /* v8 ignore next -- indices are bounds-checked above */
    if (a === undefined || b === undefined) return
    copy[idx] = b
    copy[nextIdx] = a
    setOrder(copy)
    setChecked(false)
  }

  const moveItemToIndex = (sourceId: string, targetIdx: number) => {
    const fromIdx = order.indexOf(sourceId)
    if (fromIdx < 0 || fromIdx === targetIdx) return
    const copy = [...order]
    const [removed] = copy.splice(fromIdx, 1)
    if (removed === undefined) return
    copy.splice(targetIdx, 0, removed)
    setOrder(copy)
    setChecked(false)
  }

  const correctCount = order.filter((id, idx) => card.correctOrder[idx] === id).length

  const handleCheck = useCallback(() => {
    setChecked(true)
    onOutcome(correctCount === card.correctOrder.length ? 'mastered' : 'review')
  }, [card.correctOrder.length, correctCount, onOutcome])

  return (
    <>
      <p className={css.promptText}>{card.prompt}</p>
      <div className={css.listStack}>
        {order.map((id, idx) => {
          const ok = checked && card.correctOrder[idx] === id
          const bad = checked && card.correctOrder[idx] !== id
          /* v8 ignore next -- order only permutes card.items ids */
          const itemLabel = labelById.get(id) ?? id
          return (
            <div
              key={id}
              data-drag-item={id}
              draggable
              onDragStart={(event) => {
                setDraggingId(id)
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', id)
              }}
              onDragOver={(event) => {
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
              }}
              onDrop={(event) => {
                event.preventDefault()
                const droppedId = event.dataTransfer.getData('text/plain') || draggingId
                setDraggingId(null)
                if (droppedId !== null && droppedId.length > 0) {
                  moveItemToIndex(droppedId, idx)
                }
              }}
              onDragEnd={() => { setDraggingId(null) }}
              className={clsx(
                css.sortRow,
                draggingId === id && css.sortRowDragging,
                ok && css.stateCorrect,
                bad && css.stateWrong,
              )}
            >
              <span>{`${idx + 1}. ${itemLabel}`}</span>
              <span className={css.navGroup}>
                <button
                  type="button"
                  className={css.toolBtn}
                  aria-label={t('widget.timeline.moveUp')}
                  disabled={idx === 0}
                  onClick={() => { move(idx, -1) }}
                >
                  <IconChevronUpOutlineRegular size={12} />
                </button>
                <button
                  type="button"
                  className={css.toolBtn}
                  aria-label={t('widget.timeline.moveDown')}
                  disabled={idx === order.length - 1}
                  onClick={() => { move(idx, 1) }}
                >
                  <IconChevronDownOutlineRegular size={12} />
                </button>
              </span>
            </div>
          )
        })}
      </div>
      <PracticeCheckFooter
        checked={checked}
        score={{ correct: correctCount, total: card.correctOrder.length }}
        explanation={card.explanation}
        onCheck={handleCheck}
        t={t}
      />
    </>
  )
}

function MatchingView({
  card,
  onOutcome,
  t,
}: {
  readonly card: MatchingPracticeCard
  readonly onOutcome: (outcome: CardOutcome) => void
  readonly t: CourseWidgetComponentProps['t']
}): ReactNode {
  const rightChoices = useMemo(() => deterministicPairSwap(card.pairs), [card.pairs])
  const [selectedLeft, setSelectedLeft] = useState<string | null>(null)
  const [matches, setMatches] = useState<Readonly<Record<string, string>>>({})
  const [checked, setChecked] = useState(false)

  const handleRightClick = (rightPairId: string) => {
    if (selectedLeft === null) return
    setMatches(prev => ({ ...prev, [selectedLeft]: rightPairId }))
    setSelectedLeft(null)
    setChecked(false)
  }

  const correctCount = card.pairs.filter(pair => matches[pair.id] === pair.id).length

  const handleCheck = useCallback(() => {
    setChecked(true)
    onOutcome(correctCount === card.pairs.length ? 'mastered' : 'review')
  }, [card.pairs.length, correctCount, onOutcome])

  return (
    <>
      <p className={css.promptText}>{card.prompt}</p>
      <div className={css.hintBox}>{t('widget.practice.selectLeftFirst')}</div>
      <div className={css.matchGrid}>
        <div className={css.matchCol}>
          {card.pairs.map((pair) => {
            const pairedRight = matches[pair.id]
            const ok = checked && pairedRight === pair.id
            const bad = checked && pairedRight !== pair.id
            return (
              <button
                key={pair.id}
                type="button"
                data-match-left={pair.id}
                className={clsx(
                  css.matchBtn,
                  selectedLeft === pair.id && css.matchSelected,
                  pairedRight !== undefined && !checked && css.matchPaired,
                  ok && css.stateCorrect,
                  bad && css.stateWrong,
                )}
                onClick={() => { setSelectedLeft(prev => prev === pair.id ? null : pair.id) }}
              >
                <span>{pair.left}</span>
                {pairedRight !== undefined && <Tag tone="info"><IconCheckOutlineRegular size={11} /></Tag>}
              </button>
            )
          })}
        </div>
        <div className={css.matchCol}>
          {rightChoices.map((pair) => {
            const linkedLeft = Object.entries(matches).find(([, rId]) => rId === pair.id)?.[0]
            return (
              <button
                key={pair.id}
                type="button"
                data-match-right={pair.id}
                className={clsx(css.matchBtn, linkedLeft !== undefined && css.matchPaired)}
                onClick={() => { handleRightClick(pair.id) }}
              >
                <span>{pair.right}</span>
              </button>
            )
          })}
        </div>
      </div>
      <PracticeCheckFooter
        checked={checked}
        score={{ correct: correctCount, total: card.pairs.length }}
        explanation={card.explanation}
        onCheck={handleCheck}
        t={t}
      />
    </>
  )
}

function CategorizeView({
  card,
  onOutcome,
  t,
}: {
  readonly card: CategorizePracticeCard
  readonly onOutcome: (outcome: CardOutcome) => void
  readonly t: CourseWidgetComponentProps['t']
}): ReactNode {
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [assignments, setAssignments] = useState<Readonly<Record<string, string>>>({})
  const [checked, setChecked] = useState(false)

  const unassigned = card.items.filter(item => assignments[item.id] === undefined)
  const correctCount = card.items.filter(item => assignments[item.id] === item.bucketId).length

  const assignToBucket = (bucketId: string) => {
    /* v8 ignore next -- place button only renders when selectedItemId !== null */
    if (selectedItemId === null) return
    setAssignments(prev => ({ ...prev, [selectedItemId]: bucketId }))
    setSelectedItemId(null)
    setChecked(false)
  }

  const handleCheck = useCallback(() => {
    setChecked(true)
    onOutcome(correctCount === card.items.length ? 'mastered' : 'review')
  }, [card.items.length, correctCount, onOutcome])

  return (
    <>
      <p className={css.promptText}>{card.prompt}</p>
      {unassigned.length > 0 && (
        <div className={css.hintBox}>
          <div>{t('widget.practice.unassigned')}</div>
          <div className={css.chipPool}>
            {unassigned.map(item => (
              <button
                key={item.id}
                type="button"
                data-cat-item={item.id}
                className={clsx(css.itemChip, selectedItemId === item.id && css.matchSelected)}
                onClick={() => { setSelectedItemId(prev => prev === item.id ? null : item.id) }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className={css.bucketGrid}>
        {card.buckets.map((bucket) => {
          const placed = card.items.filter(item => assignments[item.id] === bucket.id)
          return (
            <div key={bucket.id} className={css.bucketCard} data-cat-bucket={bucket.id}>
              <div className={css.bucketTitle}>{bucket.label}</div>
              <div className={css.chipPool}>
                {placed.map((item) => {
                  const ok = checked && item.bucketId === bucket.id
                  const bad = checked && item.bucketId !== bucket.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={clsx(css.itemChip, ok && css.stateCorrect, bad && css.stateWrong)}
                      onClick={() => {
                        setAssignments(prev => Object.fromEntries(
                          Object.entries(prev).filter(([key]) => key !== item.id),
                        ))
                        setChecked(false)
                      }}
                    >
                      {item.label}
                    </button>
                  )
                })}
              </div>
              {selectedItemId !== null && (
                <button
                  type="button"
                  className={css.toolBtn}
                  data-cat-place={bucket.id}
                  onClick={() => { assignToBucket(bucket.id) }}
                >
                  {t('widget.practice.assignToBucket', { bucket: bucket.label })}
                </button>
              )}
            </div>
          )
        })}
      </div>
      <PracticeCheckFooter
        checked={checked}
        score={{ correct: correctCount, total: card.items.length }}
        explanation={card.explanation}
        onCheck={handleCheck}
        t={t}
      />
    </>
  )
}

function ClozeMatrixView({
  card,
  onOutcome,
  t,
}: {
  readonly card: ClozeMatrixPracticeCard
  readonly onOutcome: (outcome: CardOutcome) => void
  readonly t: CourseWidgetComponentProps['t']
}): ReactNode {
  const [blankValues, setBlankValues] = useState<Readonly<Record<string, string>>>({})
  const [matrixValues, setMatrixValues] = useState<Readonly<Record<string, string>>>({})
  const [checked, setChecked] = useState(false)

  const blankById = useMemo(
    () => new Map((card.blanks ?? []).map(b => [b.id, b])),
    [card.blanks],
  )

  const templateSegments = useMemo(() => {
    if (card.template === undefined) return []
    return card.template.split(/(\{\{[^{}]+\}\})/g)
  }, [card.template])

  const isBlankCorrect = useCallback((blankId: string): boolean => {
    const spec = blankById.get(blankId)
    if (spec === undefined) return false
    const input = normalizeAnswer(blankValues[blankId] ?? '')
    const accepted = [spec.answer, ...(spec.accepted ?? [])].map(normalizeAnswer)
    return accepted.includes(input)
  }, [blankById, blankValues])

  const isMatrixCellCorrect = useCallback((rowId: string, colIdx: number, expected: string): boolean => {
    const key = `${rowId}:${colIdx}`
    return normalizeAnswer(matrixValues[key] ?? '') === normalizeAnswer(expected)
  }, [matrixValues])

  const handleCheck = useCallback(() => {
    let total = 0
    let correct = 0
    for (const blank of card.blanks ?? []) {
      total += 1
      if (isBlankCorrect(blank.id)) correct += 1
    }
    for (const row of card.rows ?? []) {
      for (const colIdx of row.blankCols ?? []) {
        const expected = row.cells[colIdx]
        if (expected === undefined) continue
        total += 1
        if (isMatrixCellCorrect(row.id, colIdx, expected)) correct += 1
      }
    }
    setChecked(true)
    onOutcome(total > 0 && correct === total ? 'mastered' : 'review')
  }, [card.blanks, card.rows, isBlankCorrect, isMatrixCellCorrect, onOutcome])

  return (
    <>
      <p className={css.promptText}>{card.prompt}</p>
      {card.template !== undefined && (
        <div className={css.clozeSentence}>
          {templateSegments.map((segment, idx) => {
            if (!segment.startsWith('{{') || !segment.endsWith('}}')) return <span key={idx}>{segment}</span>
            const blankId = segment.slice(2, -2).trim()
            const blankSpec = blankById.get(blankId)
            const ok = checked && isBlankCorrect(blankId)
            const bad = checked && !isBlankCorrect(blankId)
            return (
              <span key={`${blankId}-${idx}`} className={css.clozeField}>
                <input
                  type="text"
                  data-cloze-blank={blankId}
                  aria-invalid={bad ? true : undefined}
                  className={clsx(css.clozeInput, ok && css.stateCorrect, bad && css.stateWrong)}
                  placeholder={blankSpec?.placeholder ?? blankId}
                  value={blankValues[blankId] ?? ''}
                  onChange={(e) => {
                    setBlankValues(prev => ({ ...prev, [blankId]: e.target.value }))
                    setChecked(false)
                  }}
                />
                {checked && (
                  <span
                    className={clsx(css.clozeStatusIcon, ok ? css.clozeStatusOk : css.clozeStatusBad)}
                    aria-hidden="true"
                  >
                    {ok ? '✓' : '✗'}
                  </span>
                )}
              </span>
            )
          })}
        </div>
      )}

      {card.rows !== undefined && card.rows.length > 0 && (
        <table className={css.matrixTable}>
          {card.columns !== undefined && card.columns.length > 0 && (
            <thead>
              <tr>
                <th />
                {card.columns.map((col, idx) => <th key={idx}>{col}</th>)}
              </tr>
            </thead>
          )}
          <tbody>
            {card.rows.map((row) => {
              const blankCols = new Set(row.blankCols ?? [])
              return (
                <tr key={row.id}>
                  <th>{row.label}</th>
                  {row.cells.map((cell, colIdx) => {
                    if (!blankCols.has(colIdx)) return <td key={colIdx}>{cell}</td>
                    const key = `${row.id}:${colIdx}`
                    const ok = checked && isMatrixCellCorrect(row.id, colIdx, cell)
                    const bad = checked && !isMatrixCellCorrect(row.id, colIdx, cell)
                    return (
                      <td key={colIdx}>
                        <span className={css.clozeField}>
                          <input
                            type="text"
                            data-matrix-cell={key}
                            aria-invalid={bad ? true : undefined}
                            className={clsx(css.clozeInput, ok && css.stateCorrect, bad && css.stateWrong)}
                            value={matrixValues[key] ?? ''}
                            onChange={(e) => {
                              setMatrixValues(prev => ({ ...prev, [key]: e.target.value }))
                              setChecked(false)
                            }}
                          />
                          {checked && (
                            <span
                              className={clsx(css.clozeStatusIcon, ok ? css.clozeStatusOk : css.clozeStatusBad)}
                              aria-hidden="true"
                            >
                              {ok ? '✓' : '✗'}
                            </span>
                          )}
                        </span>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <PracticeCheckFooter
        checked={checked}
        explanation={card.explanation}
        onCheck={handleCheck}
        t={t}
      />
    </>
  )
}

function kindLabel(kind: PracticeCard['kind'], t: CourseWidgetComponentProps['t']): string {
  switch (kind) {
    case 'flashcard': return t('widget.practice.kindFlashcard')
    case 'drag_sort': return t('widget.practice.kindDragSort')
    case 'matching': return t('widget.practice.kindMatching')
    case 'categorize': return t('widget.practice.kindCategorize')
    case 'cloze_matrix': return t('widget.practice.kindClozeMatrix')
  }
}

/**
 * Cognitive Practice Cards Engine widget.
 * @param props - standard micro-widget component inputs.
 * @returns practice cards deck surface.
 */
export default function PracticeCardsWidget({
  module,
  onAskAnchor,
  onWidgetAction,
  isCompleted = false,
  t,
}: CourseWidgetComponentProps): ReactNode {
  const spec = useMemo(() => parsePracticeCardsSpec(module.spec), [module.spec])
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null)
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, CardOutcome>>>({})
  const [showHint, setShowHint] = useState(false)
  const [submittedNotice, setSubmittedNotice] = useState(false)

  const currentIdx = useMemo(() => {
    const targetId = selectedCardId ?? spec.activeCardId
    if (targetId !== undefined) {
      const idx = spec.cards.findIndex(c => c.id === targetId)
      if (idx >= 0) return idx
    }
    return 0
  }, [spec.cards, spec.activeCardId, selectedCardId])

  const activeCard = spec.cards[currentIdx] ?? null
  const masteredCount = useMemo(
    () => spec.cards.filter(card => outcomes[card.id] === 'mastered').length,
    [spec.cards, outcomes],
  )

  const handleCardOutcome = useCallback(
    (cardId: string, outcome: CardOutcome) => {
      setOutcomes(prev => ({ ...prev, [cardId]: outcome }))
      setSubmittedNotice(false)
    },
    [],
  )

  const handleActiveOutcome = useCallback(
    (outcome: CardOutcome) => {
      /* v8 ignore next -- card views only render when activeCard !== null */
      if (activeCard !== null) handleCardOutcome(activeCard.id, outcome)
    },
    [activeCard, handleCardOutcome],
  )

  const handleSubmitDeck = useCallback(() => {
    /* v8 ignore next -- submit button is disabled when onWidgetAction is undefined */
    if (onWidgetAction === undefined) return
    const masteredIds = spec.cards.filter(c => outcomes[c.id] === 'mastered').map(c => c.id)
    const reviewIds = spec.cards.filter(c => outcomes[c.id] === 'review').map(c => c.id)
    setSubmittedNotice(true)
    void onWidgetAction({
      moduleId: module.moduleId,
      widgetType: module.widgetType,
      actionType: 'practice_submit_result',
      summary: formatWidgetActionSummary({
        kind: 'practice_summary',
        mastered: masteredIds.length,
        total: spec.cards.length,
        review: reviewIds.length,
      }),
      payload: {
        masteredCount: masteredIds.length,
        totalCards: spec.cards.length,
        masteredIds,
        reviewIds,
      },
    })
  }, [onWidgetAction, spec.cards, outcomes, module.moduleId, module.widgetType])

  const handleAsk = useCallback(() => {
    const excerpt = activeCard === null
      ? module.title
      : activeCard.kind === 'flashcard'
        ? activeCard.front
        : activeCard.prompt
    onAskAnchor(
      {
        pane: 'math',
        moduleId: module.moduleId,
        moduleKind: 'widget',
        ...(activeCard === null ? {} : { refId: activeCard.id }),
        excerpt,
      },
      `${module.title}${activeCard === null ? '' : ` · #${currentIdx + 1}`}`,
    )
  }, [activeCard, module.moduleId, module.title, currentIdx, onAskAnchor])

  const goToIndex = (index: number) => {
    const target = spec.cards[index]
    /* v8 ignore next -- navigation buttons stay within [0, spec.cards.length - 1] */
    if (target === undefined) return
    setSelectedCardId(target.id)
    setShowHint(false)
  }

  return (
    <section
      className={css.root}
      aria-label={module.title}
      data-testid="course-widget-practice"
      data-widget-type="practice_cards"
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          <IconChecklistOutlineRegular size={14} />
          <h3 className={css.title}>{spec.deckTitle ?? module.title}</h3>
        </div>
        <button type="button" className={css.toolBtn} onClick={handleAsk}>
          <IconQuestionOutlineRegular size={13} />
          <span>{t('widget.ask')}</span>
        </button>
      </header>

      <div className={css.metaBar}>
        <span>
          {t('widget.practice.cardProgress', {
            current: spec.cards.length === 0 ? 0 : currentIdx + 1,
            total: spec.cards.length,
          })}
        </span>
        <div className={css.dotStrip}>
          {spec.cards.map((card, idx) => {
            const outcome = outcomes[card.id]
            return (
              <button
                key={card.id}
                type="button"
                data-practice-dot={card.id}
                className={clsx(
                  css.dotBtn,
                  idx === currentIdx && css.dotBtnActive,
                  idx !== currentIdx && outcome === 'mastered' && css.dotBtnMastered,
                  idx !== currentIdx && outcome === 'review' && css.dotBtnReview,
                )}
                onClick={() => { goToIndex(idx) }}
              >
                {idx + 1}
              </button>
            )
          })}
        </div>
        <span>
          {t('widget.practice.mastered', { count: masteredCount, total: spec.cards.length })}
        </span>
      </div>

      <div className={css.body}>
        {activeCard !== null && (
          <div className={css.cardPanel} key={activeCard.id} data-practice-kind={activeCard.kind}>
            <div className={css.cardHead}>
              <Tag tone="info">{kindLabel(activeCard.kind, t)}</Tag>
              {activeCard.hint !== undefined && (
                <button type="button" className={css.toolBtn} onClick={() => { setShowHint(h => !h) }}>
                  {showHint ? t('widget.hideHint') : t('widget.hint')}
                </button>
              )}
            </div>
            {showHint && activeCard.hint !== undefined && (
              <div className={css.hintBox}>{activeCard.hint}</div>
            )}

            {activeCard.kind === 'flashcard' && (
              <FlashcardView
                card={activeCard}
                forceReveal={spec.revealCardId === activeCard.id}
                onOutcome={handleActiveOutcome}
                t={t}
              />
            )}
            {activeCard.kind === 'drag_sort' && (
              <DragSortView card={activeCard} onOutcome={handleActiveOutcome} t={t} />
            )}
            {activeCard.kind === 'matching' && (
              <MatchingView card={activeCard} onOutcome={handleActiveOutcome} t={t} />
            )}
            {activeCard.kind === 'categorize' && (
              <CategorizeView card={activeCard} onOutcome={handleActiveOutcome} t={t} />
            )}
            {activeCard.kind === 'cloze_matrix' && (
              <ClozeMatrixView card={activeCard} onOutcome={handleActiveOutcome} t={t} />
            )}
          </div>
        )}
      </div>

      <footer className={css.footer}>
        <div className={css.navGroup}>
          <button
            type="button"
            className={css.toolBtn}
            disabled={currentIdx <= 0}
            aria-label={t('widget.practice.prevCard')}
            onClick={() => { goToIndex(currentIdx - 1) }}
          >
            <IconChevronLeftOutlineRegular size={13} />
          </button>
          <button
            type="button"
            className={css.toolBtn}
            disabled={currentIdx >= spec.cards.length - 1}
            aria-label={t('widget.practice.nextCard')}
            onClick={() => { goToIndex(currentIdx + 1) }}
          >
            <IconChevronRightOutlineRegular size={13} />
          </button>
        </div>
        <div className={css.navGroup}>
          {submittedNotice && (
            <Tag tone="success">{t(isCompleted ? 'widget.recorded' : 'widget.submitted')}</Tag>
          )}
          <button
            type="button"
            className={css.primaryBtn}
            data-testid="practice-submit-deck"
            disabled={onWidgetAction === undefined}
            onClick={handleSubmitDeck}
          >
            <IconSendOutlineRegular size={12} />
            <span>{t('widget.practice.submitDeck')}</span>
          </button>
        </div>
      </footer>
    </section>
  )
}
