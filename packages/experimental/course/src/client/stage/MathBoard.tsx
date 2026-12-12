/**
 * Math Board pane: renders step-by-step KaTeX derivations as a clean academic
 * timeline with derivation-lineage hover linking, LaTeX copy action, and explicit
 * per-step question triggers (clicking a step selects it without accidentally
 * raising a hand).
 * @module @deepseek-ai/dsh-course/client/stage/MathBoard
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  FenceMathBlock,
  IconCheckOutlineRegular,
  IconCopyOutlineRegular,
  IconQuestionOutlineRegular,
  IconSparkleRegular,
  Tag,
  Tooltip,
  useClipboardCopy,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MathStep } from '../../types.ts'
import type { NS } from '../locales.ts'
import css from './MathBoard.module.css'

/** Inputs of {@link MathBoard}. */
export interface MathBoardProps extends PropsLocale<typeof NS> {
  readonly steps: readonly MathStep[]
  readonly highlightedStepId: string | null
  readonly onSelectStep?: (stepId: string) => void
  readonly onAskStep: (step: MathStep) => void
}

function CopyLatexButton({
  latex,
  copyLabel,
  copiedLabel,
}: {
  readonly latex: string
  readonly copyLabel: string
  readonly copiedLabel: string
}): ReactNode {
  const { copied, onCopy } = useClipboardCopy(latex)
  const label = copied ? copiedLabel : copyLabel

  return (
    <Tooltip label={label} side="top" portal>
      <button
        type="button"
        className={clsx(css.iconAction, copied && css.iconActionCopied)}
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation()
          onCopy()
        }}
      >
        {copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
      </button>
    </Tooltip>
  )
}

/**
 * Render the Math Board derivation timeline with KaTeX display math,
 * lineage hover highlighting, LaTeX copy, and explicit ask-step controls.
 * @param props - current math steps, active step highlight, and ask/select callbacks.
 * @returns Math Board panel element.
 */
export function MathBoard({
  steps,
  highlightedStepId,
  onSelectStep,
  onAskStep,
  t,
}: MathBoardProps): ReactNode {
  const [hoveredSourceIds, setHoveredSourceIds] = useState<readonly string[]>([])
  const timelineRef = useRef<HTMLOListElement | null>(null)

  useEffect(() => {
    if (highlightedStepId === null) return
    const list = timelineRef.current
    if (list === null) return
    const items = list.querySelectorAll<HTMLLIElement>('li[data-step-id]')
    for (const item of items) {
      if (item.dataset.stepId === highlightedStepId) {
        if (typeof item.scrollIntoView === 'function') {
          item.scrollIntoView({ block: 'nearest' })
        }
        break
      }
    }
  }, [highlightedStepId, steps.length])

  const stepIndexById = useMemo(() => {
    const map = new Map<string, number>()
    steps.forEach((step, idx) => {
      map.set(step.stepId, idx + 1)
    })
    return map
  }, [steps])

  const hoveredSet = useMemo(() => new Set(hoveredSourceIds), [hoveredSourceIds])

  return (
    <section className={css.root} aria-label={t('math.title')}>
      <header className={css.header}>
        <div className={css.headerTitle}>
          <IconSparkleRegular size={14} className={css.headerIcon} />
          <h3 className={css.title}>{t('math.title')}</h3>
        </div>
        {steps.length > 0 && (
          <Tag tone="quiet">{String(steps.length)}</Tag>
        )}
      </header>

      {steps.length === 0 ? (
        <div className={css.empty}>
          <IconSparkleRegular size={20} className={css.emptyIcon} />
          <span>{t('math.empty')}</span>
        </div>
      ) : (
        <ol ref={timelineRef} className={css.timeline}>
          {steps.map((step, index) => {
            const isHighlighted = step.stepId === highlightedStepId
            const isSourceLinked = hoveredSet.has(step.stepId)
            const isLast = index === steps.length - 1
            return (
              <li
                key={step.stepId}
                className={clsx(
                  css.stepItem,
                  isHighlighted && css.stepItemHighlighted,
                  isSourceLinked && css.stepItemLinked,
                )}
                data-step-id={step.stepId}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                data-linked={isSourceLinked ? 'true' : undefined}
              >
                <div className={css.track} aria-hidden="true">
                  <span className={css.stepNumber}>{index + 1}</span>
                  {!isLast && <span className={css.rail} />}
                </div>

                <div
                  className={css.stepBody}
                  onClick={() => {
                    onSelectStep?.(step.stepId)
                  }}
                >
                  <div className={css.stepHeader}>
                    <div className={css.stepTitleGroup}>
                      <span className={css.stepBadge}>
                        {t('math.stepBadge', { index: String(index + 1) })}
                      </span>
                      {step.label !== undefined && step.label.length > 0 && (
                        <span className={css.stepLabel}>{step.label}</span>
                      )}
                      {step.derivedFrom.length > 0 && (
                        <div className={css.lineageGroup}>
                          {step.derivedFrom.map((refId) => {
                            const refIndex = stepIndexById.get(refId)
                            const refDisplay = refIndex !== undefined
                              ? t('math.stepBadge', { index: String(refIndex) })
                              : refId
                            return (
                              <button
                                key={refId}
                                type="button"
                                className={css.derivedChip}
                                onPointerEnter={(event) => {
                                  if (event.pointerType === 'touch') return
                                  setHoveredSourceIds([refId])
                                }}
                                onPointerLeave={(event) => {
                                  if (event.pointerType === 'touch') return
                                  setHoveredSourceIds([])
                                }}
                                onFocus={() => { setHoveredSourceIds([refId]) }}
                                onBlur={() => { setHoveredSourceIds([]) }}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  onSelectStep?.(refId)
                                }}
                              >
                                {t('math.derivedFrom', { refs: refDisplay })}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    <div className={css.stepActions}>
                      <CopyLatexButton
                        latex={step.latex}
                        copyLabel={t('math.copyLatex')}
                        copiedLabel={t('math.copied')}
                      />
                      <button
                        type="button"
                        className={css.askButton}
                        onClick={(event) => {
                          event.stopPropagation()
                          onSelectStep?.(step.stepId)
                          onAskStep(step)
                        }}
                      >
                        <IconQuestionOutlineRegular size={14} />
                        <span>{t('math.askStep')}</span>
                      </button>
                    </div>
                  </div>

                  <div className={css.formulaScroll}>
                    <div className={css.formulaInner}>
                      <FenceMathBlock code={step.latex} />
                    </div>
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
