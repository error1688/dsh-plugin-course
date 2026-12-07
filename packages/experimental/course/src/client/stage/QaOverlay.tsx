/**
 * Raised-hand Q&A side-session overlay: displays the forked child session id,
 * circled context snapshot (`math` / `code` / `sim`), either the live embedded
 * DSH native Conversation (`SessionProvider` + `conversation.content`, Decision 2-A)
 * or the standalone Mock follow-up form, an auto-extracted `summaryNote` candidate
 * after the child session's `turn/end`, and the "Back to class" control.
 * @module @deepseek-ai/dsh-course/client/stage/QaOverlay
 */

import { useEffect, useRef, useState } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { QaAnswerStatus } from '../../types.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import {
  extractQaSummaryCandidate,
  hasQaTurnEnded,
  type LiveQaHost,
} from '../qa-live-session.ts'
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
  /** When provided, embeds the live forked child Session using `SessionProvider` + `conversation.content`. */
  readonly liveSession?: LiveQaHost | undefined
  readonly onSubmitQuestion?: ((question: string) => void) | undefined
  readonly onBackToClass: (summaryNote?: string) => void
}

type LiveRetainState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly reference: SessionReference }
  | { readonly phase: 'error'; readonly message: string }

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
 * @param props - child session metadata, circled context, optional live embedded host, and back-to-class handler.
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
  liveSession,
  onSubmitQuestion,
  onBackToClass,
  t,
}: QaOverlayProps): ReactNode {
  const [draft, setDraft] = useState(question)
  const [liveState, setLiveState] = useState<LiveRetainState>({ phase: 'loading' })
  const [turnEnded, setTurnEnded] = useState(false)
  const [summaryDraft, setSummaryDraft] = useState('')
  const summaryManuallyEditedRef = useRef(false)

  useEffect(() => {
    setDraft(question)
  }, [question, qaSessionId])

  useEffect(() => {
    setTurnEnded(false)
    setSummaryDraft('')
    summaryManuallyEditedRef.current = false
    if (liveSession === undefined) {
      setLiveState({ phase: 'loading' })
      return
    }
    const abort = new AbortController()
    let activeReference: SessionReference | null = null
    setLiveState({ phase: 'loading' })
    void liveSession.retainSession(qaSessionId as SessionId, abort.signal).then(
      (reference) => {
        if (abort.signal.aborted) {
          reference.release()
          return
        }
        activeReference = reference
        setLiveState({ phase: 'ready', reference })
      },
      (error: unknown) => {
        if (abort.signal.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        setLiveState({ phase: 'error', message })
      },
    )
    return () => {
      abort.abort()
      activeReference?.release()
      activeReference = null
    }
  }, [qaSessionId, liveSession])

  // Watch the retained Q&A child Session's durable event window and populate a
  // `summaryNote` candidate once a `turn/end` settles.
  useEffect(() => {
    if (liveState.phase !== 'ready') return
    const { eventSource } = liveState.reference.binding
    const syncFromEvents = (): void => {
      const { entries } = eventSource.getSnapshot()
      const ended = hasQaTurnEnded(entries)
      setTurnEnded(ended)
      if (!ended) return
      const candidate = extractQaSummaryCandidate(entries)
      if (candidate !== null && !summaryManuallyEditedRef.current) {
        setSummaryDraft(candidate)
      }
    }
    syncFromEvents()
    return eventSource.subscribe(syncFromEvents)
  }, [liveState])

  const effectiveStatus: QaAnswerStatus = liveSession !== undefined
    ? (liveState.phase === 'error' ? 'error' : turnEnded ? 'completed' : answerStatus)
    : answerStatus

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = draft.trim()
    if (trimmed.length === 0) return
    onSubmitQuestion?.(trimmed)
  }

  const handleBack = (): void => {
    const trimmedSummary = summaryDraft.trim()
    onBackToClass(trimmedSummary.length > 0 ? trimmedSummary : undefined)
  }

  return (
    <aside
      className={css.backdrop}
      aria-label={t('qa.title')}
      data-testid="course-qa-overlay"
      data-qa-status={effectiveStatus}
      data-qa-mode={liveSession !== undefined ? 'live' : 'mock'}
    >
      <div className={css.card}>
        <header className={css.header}>
          <div className={css.titleGroup}>
            <h3 className={css.title}>{t('qa.title')}</h3>
            <span className={css.sessionBadge}>
              {t('qa.sessionBadge', { id: qaSessionId })}
            </span>
            <span className={statusStyle(effectiveStatus)}>
              {t(statusKey(effectiveStatus))}
            </span>
          </div>
          <button
            type="button"
            className={css.backButton}
            onClick={handleBack}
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

        {liveSession !== undefined ? (
          <>
            <div className={css.liveBody} data-testid="course-qa-live-container">
              {liveState.phase === 'loading' && (
                <p className={css.liveStatus} role="status">{t('qa.liveLoading')}</p>
              )}
              {liveState.phase === 'error' && (
                <p className={css.liveError} role="alert">
                  {t('qa.liveFailed', { message: liveState.message })}
                </p>
              )}
              {liveState.phase === 'ready' && (
                <div className={css.embeddedConversation} data-testid="course-qa-live-conversation">
                  <liveSession.SessionProvider session={liveState.reference}>
                    {liveSession.renderConversation()}
                  </liveSession.SessionProvider>
                </div>
              )}
            </div>

            <div className={css.summaryBox}>
              <label className={css.summaryLabel} htmlFor={`course-qa-summary-${qaSessionId}`}>
                {t('qa.summaryLabel')}
              </label>
              <textarea
                id={`course-qa-summary-${qaSessionId}`}
                className={css.summaryInput}
                rows={2}
                data-testid="course-qa-summary-input"
                placeholder={t('qa.summaryPlaceholder')}
                value={summaryDraft}
                onChange={(event) => {
                  summaryManuallyEditedRef.current = true
                  setSummaryDraft(event.target.value)
                }}
              />
              {!turnEnded && summaryDraft.trim().length === 0 && (
                <span className={css.summaryHint}>{t('qa.summaryWaiting')}</span>
              )}
            </div>
          </>
        ) : (
          <>
            {onSubmitQuestion !== undefined && (
              <form className={css.questionForm} onSubmit={handleSubmit}>
                <input
                  type="text"
                  className={css.questionInput}
                  aria-label={t('qa.questionLabel')}
                  placeholder={t('qa.questionPlaceholder')}
                  value={draft}
                  onChange={(event) => { setDraft(event.target.value) }}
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
          </>
        )}

        <footer className={css.footer}>
          <span>{t('qa.isolationNote')}</span>
          <span>{t('qa.resumeHint', { beat: resumeBeatLabel })}</span>
        </footer>
      </div>
    </aside>
  )
}
