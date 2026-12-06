/**
 * Raised-hand Q&A side-session overlay: displays the forked child session id,
 * circled context snapshot (`math` / `code` / `sim`), follow-up question form,
 * streaming answer body, and "Back to class" (`PAUSED_QA -> TEACHING`) control.
 * @module @deepseek-ai/dsh-course/client/stage/QaOverlay
 */

import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { QaAnswerStatus } from '../../types.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import css from './QaOverlay.module.css'

/** Inputs of {@link QaOverlay}. */
export interface QaOverlayProps extends PropsLocale<typeof NS> {
  readonly qaSessionId: string
  readonly contextTitle: string
  readonly serializedContext: string
  readonly question: string
  readonly answerStatus: QaAnswerStatus
  readonly answerText: string
  readonly resumeBeatLabel: string
  readonly onSubmitQuestion?: ((question: string) => void) | undefined
  readonly onBackToClass: () => void
}

function statusKey(status: QaAnswerStatus): CourseLocaleKey {
  switch (status) {
    case 'idle': return 'qa.statusIdle'
    case 'streaming': return 'qa.statusStreaming'
    case 'completed': return 'qa.statusCompleted'
    case 'error': return 'qa.statusError'
  }
}

function statusStyle(status: QaAnswerStatus): string {
  if (status === 'streaming') return `${css.statusBadge} ${css.statusStreaming}`
  if (status === 'completed') return `${css.statusBadge} ${css.statusCompleted}`
  if (status === 'error') return `${css.statusBadge} ${css.statusError}`
  return css.statusBadge ?? ''
}

/**
 * Render the isolated Q&A side-session overlay card.
 * @param props - child session metadata, circled context, streaming answer, and back-to-class handler.
 * @returns Q&A overlay element.
 */
export function QaOverlay({
  qaSessionId,
  contextTitle,
  serializedContext,
  question,
  answerStatus,
  answerText,
  resumeBeatLabel,
  onSubmitQuestion,
  onBackToClass,
  t,
}: QaOverlayProps): ReactNode {
  const [draft, setDraft] = useState(question)

  useEffect(() => {
    setDraft(question)
  }, [question, qaSessionId])

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = draft.trim()
    if (trimmed.length === 0) return
    onSubmitQuestion?.(trimmed)
  }

  return (
    <aside
      className={css.backdrop}
      aria-label={t('qa.title')}
      data-testid="course-qa-overlay"
      data-qa-status={answerStatus}
    >
      <div className={css.card}>
        <header className={css.header}>
          <div className={css.titleGroup}>
            <h3 className={css.title}>{t('qa.title')}</h3>
            <span className={css.sessionBadge}>
              {t('qa.sessionBadge', { id: qaSessionId })}
            </span>
            <span className={statusStyle(answerStatus)}>
              {t(statusKey(answerStatus))}
            </span>
          </div>
          <button
            type="button"
            className={css.backButton}
            onClick={onBackToClass}
          >
            {t('qa.backToClass')}
          </button>
        </header>

        <div className={css.contextBox}>
          <span className={css.contextLabel}>
            {t('qa.contextTitle')} · {contextTitle}
          </span>
          <pre className={css.contextPre}>{serializedContext}</pre>
        </div>

        {onSubmitQuestion !== undefined && (
          <form className={css.questionForm} onSubmit={handleSubmit}>
            <input
              type="text"
              className={css.questionInput}
              aria-label={t('qa.questionLabel')}
              placeholder={t('qa.questionPlaceholder')}
              value={draft}
              onChange={event => setDraft(event.target.value)}
            />
            <button
              type="submit"
              className={css.askButton}
              disabled={draft.trim().length === 0}
            >
              {t('qa.askSubmit')}
            </button>
          </form>
        )}

        <div className={css.answerBox}>
          <span className={css.answerTitle}>{t('qa.answerTitle')}</span>
          <p className={css.answerBody} data-testid="course-qa-answer">
            {answerText.length > 0 ? answerText : t(statusKey(answerStatus))}
          </p>
        </div>

        <footer className={css.footer}>
          <span>{t('qa.isolationNote')}</span>
          <span>{t('qa.resumeHint', { beat: resumeBeatLabel })}</span>
        </footer>
      </div>
    </aside>
  )
}
