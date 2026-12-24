/**
 * Raised-hand Q&A side-session overlay sheet: slides over the stage canvas
 * (bottom sheet on narrow panes, right drawer on wide panes) without unmounting
 * the underlying classroom or reloading simulation iframes. Displays a compact
 * collapsible circled-context strip, the native embedded DSH Conversation (or
 * Mock Q&A view), and an auto-expanding takeaway bar once `turn/end` settles.
 * @module @deepseek-ai/dsh-course/client/stage/QaOverlay
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent, ReactNode, SyntheticEvent } from 'react'
import clsx from 'clsx'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronUpOutlineRegular,
  IconQuoteOutlineRegular,
  IconSendOutlineRegular,
  Input,
  StateDot,
  type StateDotState,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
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

function statusDotState(status: QaAnswerStatus, liveLoading: boolean): StateDotState {
  if (liveLoading || status === 'streaming') return 'ongoing'
  if (status === 'completed') return 'done'
  if (status === 'error') return 'error'
  return 'warning'
}

/**
 * Render the isolated Q&A slide-over sheet without disrupting the stage behind it.
 * @param props - child session metadata, circled context, optional live embedded host, and back-to-class handler.
 * @returns Q&A overlay sheet element.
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
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  const [contextExpanded, setContextExpanded] = useState(false)
  const summaryManuallyEditedRef = useRef(false)

  useEffect(() => {
    setDraft(question)
  }, [question, qaSessionId])

  useEffect(() => {
    setTurnEnded(false)
    setSummaryDraft('')
    setSummaryExpanded(false)
    setContextExpanded(false)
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

  // Watch the retained Q&A child Session's durable event window and auto-expand
  // the takeaway bar once a `turn/end` settles with an extracted candidate.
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
        setSummaryExpanded(true)
      }
    }
    syncFromEvents()
    return eventSource.subscribe(syncFromEvents)
  }, [liveState])

  const effectiveStatus: QaAnswerStatus = liveSession !== undefined
    ? (liveState.phase === 'error' ? 'error' : turnEnded ? 'completed' : answerStatus)
    : answerStatus

  const dotState = statusDotState(effectiveStatus, liveSession !== undefined && liveState.phase === 'loading')

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = draft.trim()
    if (trimmed.length === 0) return
    onSubmitQuestion?.(trimmed)
  }

  const handleBack = useCallback((): void => {
    const trimmedSummary = summaryDraft.trim()
    onBackToClass(trimmedSummary.length > 0 ? trimmedSummary : undefined)
  }, [summaryDraft, onBackToClass])

  const handleDraftChange = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    setDraft(event.target.value)
  }, [])

  const hasContextBody = serializedContext.trim().length > 0

  return (
    <aside
      className={css.backdrop}
      aria-label={t('qa.title')}
      data-testid="course-qa-overlay"
      data-qa-status={effectiveStatus}
      data-qa-mode={liveSession !== undefined ? 'live' : 'mock'}
    >
      <div className={css.sheet}>
        <header className={css.header}>
          <div className={css.titleGroup}>
            <StateDot state={dotState} size={dotState === 'ongoing' ? 14 : 9} />
            <div className={css.titleStack}>
              <h3 className={css.title}>{t('qa.title')}</h3>
              <span className={css.subtitle}>
                {t('qa.resumeHint', { beat: resumeBeatLabel })} · {t(statusKey(effectiveStatus))}
              </span>
            </div>
          </div>
          <Button
            variant="primary"
            size="sm"
            icon={<IconChevronLeftOutlineRegular size={14} />}
            onClick={handleBack}
          >
            {t('qa.backToClass')}
          </Button>
        </header>

        <div className={css.contextStrip}>
          <button
            type="button"
            className={css.contextToggle}
            aria-expanded={contextExpanded}
            aria-label={contextExpanded ? t('qa.contextCollapse') : t('qa.contextExpand')}
            disabled={!hasContextBody}
            onClick={() => { setContextExpanded(prev => !prev) }}
          >
            <IconQuoteOutlineRegular size={14} className={css.contextIcon} />
            <span className={css.contextSummary}>
              {contextTitle.length > 0 ? contextTitle : t('qa.contextTitle')}
            </span>
            {hasContextBody && (
              contextExpanded
                ? <IconChevronUpOutlineRegular size={14} className={css.contextChevron} />
                : <IconChevronDownOutlineRegular size={14} className={css.contextChevron} />
            )}
          </button>
          {contextExpanded && hasContextBody && (
            <pre className={css.contextPre}>{serializedContext}</pre>
          )}
        </div>

        {liveSession !== undefined ? (
          <>
            {question.trim().length > 0 && (
              <div className={css.questionBanner} data-testid="course-qa-question-banner">
                <span className={css.questionBannerLabel}>{t('qa.yourQuestion')}</span>
                <span className={css.questionBannerText}>{question.trim()}</span>
              </div>
            )}
            <div className={css.liveBody} data-testid="course-qa-live-container">
              {liveState.phase === 'loading' && (
                <div className={css.liveStatus} role="status">
                  <StateDot state="ongoing" size={16} />
                  <span>{t('qa.liveLoading')}</span>
                </div>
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

            <div className={clsx(css.summaryDrawer, summaryExpanded && css.summaryDrawerOpen)}>
              <button
                type="button"
                className={css.summaryToggle}
                aria-expanded={summaryExpanded}
                onClick={() => { setSummaryExpanded(prev => !prev) }}
              >
                <span className={css.summaryToggleLabel}>
                  {turnEnded || summaryDraft.trim().length > 0 ? t('qa.summaryToggle') : t('qa.summaryAdd')}
                </span>
                {summaryExpanded
                  ? <IconChevronDownOutlineRegular size={14} className={css.contextChevron} />
                  : <IconChevronUpOutlineRegular size={14} className={css.contextChevron} />}
              </button>

              <div className={css.summaryBody} hidden={!summaryExpanded}>
                <textarea
                  id={`course-qa-summary-${qaSessionId}`}
                  className={css.summaryInput}
                  rows={2}
                  aria-label={t('qa.summaryLabel')}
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
            </div>
          </>
        ) : (
          <div className={css.mockBody}>
            <div className={css.answerBox}>
              <span className={css.answerTitle}>{t('qa.answerTitle')}</span>
              <p className={css.answerBody} data-testid="course-qa-answer">
                {answerText.length > 0 ? answerText : t(statusKey(answerStatus))}
              </p>
            </div>

            {onSubmitQuestion !== undefined && (
              <form className={css.questionForm} onSubmit={handleSubmit}>
                <Input
                  type="text"
                  /* v8 ignore next -- CSS module key is always populated by Vite/jsdom */
                  className={css.questionInput ?? ''}
                  aria-label={t('qa.questionLabel')}
                  placeholder={t('qa.questionPlaceholder')}
                  value={draft}
                  onChange={handleDraftChange}
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  icon={<IconSendOutlineRegular size={14} />}
                  disabled={draft.trim().length === 0}
                >
                  {t('qa.askSubmit')}
                </Button>
              </form>
            )}

            <p className={css.isolationNote}>{t('qa.isolationNote')}</p>
          </div>
        )}
      </div>
    </aside>
  )
}
