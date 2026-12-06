/**
 * Math Board pane: renders step-by-step KaTeX derivations via `@deepseek-ai/dsh-client-ui-primitives/client`
 * (`FenceMathBlock`), highlights the active derivation step, and invokes `onAskStep` when a learner clicks
 * a step to ask a question.
 * @module @deepseek-ai/dsh-course/client/stage/MathBoard
 */

import type { ReactNode } from 'react'
import { FenceMathBlock } from '@deepseek-ai/dsh-client-ui-primitives/client'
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

/**
 * Render the Math Board derivation list with KaTeX typesetting and click-to-ask triggers.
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
  return (
    <section className={css.root} aria-label={t('math.title')}>
      <header className={css.header}>
        <h3 className={css.title}>{t('math.title')}</h3>
      </header>

      {steps.length === 0 ? (
        <div className={css.empty}>{t('math.empty')}</div>
      ) : (
        <ol className={css.stepList}>
          {steps.map((step, index) => {
            const isHighlighted = step.stepId === highlightedStepId
            return (
              <li
                key={step.stepId}
                className={isHighlighted ? `${css.stepCard} ${css.stepCardHighlighted}` : css.stepCard}
                data-step-id={step.stepId}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                onClick={() => {
                  onSelectStep?.(step.stepId)
                  onAskStep(step)
                }}
              >
                <div className={css.stepMeta}>
                  <div className={css.stepLeft}>
                    <span className={css.stepIndex}>
                      {t('math.stepBadge', { index: String(index + 1) })}
                    </span>
                    {step.label !== undefined && (
                      <span className={css.stepLabel}>{step.label}</span>
                    )}
                    {step.derivedFrom.length > 0 && (
                      <span className={css.derivedTag}>
                        {t('math.derivedFrom', { refs: step.derivedFrom.join(', ') })}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className={css.askButton}
                    onClick={(event) => {
                      event.stopPropagation()
                      onSelectStep?.(step.stepId)
                      onAskStep(step)
                    }}
                  >
                    {t('math.askStep')}
                  </button>
                </div>
                <div className={css.formulaBox}>
                  <FenceMathBlock code={step.latex} />
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
