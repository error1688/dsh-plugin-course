/**
 * Roleplay Dialogue Theater (`roleplay_stage` Wave 1 widget).
 * Features atmospheric scene backdrop, character cast cards, toggleable bilingual
 * dialogue stream with tutor coaching notes, collapsible idiom phrasebook drawer,
 * live task objectives checklist, and learner in-character reply submission.
 * @module @deepseek-ai/dsh-course/client/widgets/RoleplayStageWidget
 */

import { useCallback, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCheckOutlineRegular,
  IconEyeOffOutlineRegular,
  IconEyeOutlineRegular,
  IconGoalOutlineRegular,
  IconQuestionOutlineRegular,
  IconSendOutlineRegular,
  IconSkillOutlineRegular,
  IconUsersOutlineRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  formatWidgetActionSummary,
  parseRoleplaySpec,
  type RoleplayBackdropStyle,
  type RoleplayTurn,
} from '../../widget-protocol.ts'
import { CourseVoiceButton } from '../stage/CourseVoiceButton.tsx'
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx'
import css from './RoleplayStageWidget.module.css'

function backdropClassOf(style: RoleplayBackdropStyle): string | undefined {
  switch (style) {
    case 'cafe': return css.backdropCafe
    case 'office': return css.backdropOffice
    case 'airport': return css.backdropAirport
    case 'clinic': return css.backdropClinic
    case 'stage': return css.backdropStage
    default: return undefined
  }
}

function initialsOf(name: string, explicit?: string): string {
  if (explicit !== undefined && explicit.trim().length > 0) return explicit.trim().slice(0, 2)
  return name.trim().slice(0, 2).toUpperCase()
}

/**
 * Roleplay Dialogue Theater widget.
 * @param props - standard micro-widget component inputs.
 * @returns roleplay theater stage surface.
 */
export default function RoleplayStageWidget({
  module,
  onAskAnchor,
  onWidgetAction,
  onTranscribeVoice,
  hostSttAvailable,
  isCompleted = false,
  t,
}: CourseWidgetComponentProps): ReactNode {
  const spec = useMemo(() => parseRoleplaySpec(module.spec), [module.spec])
  const [hideTranslationsOverride, setHideTranslationsOverride] = useState<boolean | null>(null)
  const [phrasebookOpen, setPhrasebookOpen] = useState(false)
  const [replyDraft, setReplyDraft] = useState('')
  const [usedSuggestions, setUsedSuggestions] = useState<ReadonlySet<string>>(() => new Set())
  const stageBodyRef = useRef<HTMLDivElement | null>(null)

  const normalizedLearnerName = spec.learnerRole.name.trim().toLowerCase()
  const youLabel = t('widget.roleplay.you')
  const learnerDisplayName = (
    normalizedLearnerName === youLabel.trim().toLowerCase()
    || normalizedLearnerName === 'you'
    || normalizedLearnerName === '你'
  )
    ? spec.learnerRole.name
    : `${spec.learnerRole.name} (${youLabel})`

  const remainingSuggestions = useMemo(
    () => spec.suggestedReplies.filter(reply => !usedSuggestions.has(reply.trim())),
    [spec.suggestedReplies, usedSuggestions],
  )

  const hideTranslations = hideTranslationsOverride ?? spec.hideTranslations
  const doneCount = useMemo(
    () => spec.objectives.filter(obj => obj.done).length,
    [spec.objectives],
  )
  const objectivePct = spec.objectives.length === 0
    ? 0
    : Math.round((doneCount / spec.objectives.length) * 100)

  const handleSendReply = useCallback(() => {
    const trimmed = replyDraft.trim()
    if (isCompleted || trimmed.length === 0 || onWidgetAction === undefined) return
    setReplyDraft('')
    setUsedSuggestions((prev) => {
      if (prev.has(trimmed)) return prev
      const next = new Set(prev)
      next.add(trimmed)
      return next
    })
    void onWidgetAction({
      moduleId: module.moduleId,
      widgetType: module.widgetType,
      actionType: 'roleplay_send_reply',
      summary: formatWidgetActionSummary({
        kind: 'roleplay_reply',
        learnerName: spec.learnerRole.name,
        text: trimmed,
      }),
      payload: {
        text: trimmed,
        speaker: 'learner',
        sceneTitle: spec.sceneTitle,
      },
    })
  }, [replyDraft, onWidgetAction, module.moduleId, module.widgetType, spec.learnerRole.name, spec.sceneTitle])

  const handleAskTurn = useCallback(
    (turn: RoleplayTurn) => {
      onAskAnchor(
        {
          pane: 'math',
          moduleId: module.moduleId,
          moduleKind: 'widget',
          refId: turn.id,
          excerpt: turn.text,
        },
        `${spec.sceneTitle} · ${turn.text.slice(0, 36)}`,
      )
    },
    [module.moduleId, spec.sceneTitle, onAskAnchor],
  )

  const handleInsertPhrase = useCallback((phrase: string) => {
    setReplyDraft(prev => prev.trim().length === 0 ? phrase : `${prev.trim()} ${phrase}`)
  }, [])

  const handleVoiceTranscript = useCallback((text: string) => {
    setReplyDraft(prev => prev.trim().length === 0 ? text : `${prev.trim()} ${text}`)
  }, [])

  const handleTogglePhrasebook = useCallback(() => {
    const next = !phrasebookOpen
    setPhrasebookOpen(next)
    if (next && stageBodyRef.current !== null) {
      stageBodyRef.current.scrollTop = 0
    }
  }, [phrasebookOpen])

  const translationToggleLabel = hideTranslations
    ? t('widget.roleplay.showTranslations')
    : t('widget.roleplay.hideTranslations')
  const phrasebookLabel = t('widget.roleplay.phrasebook')
  const sendReplyLabel = t('widget.roleplay.sendReply')

  return (
    <section
      className={css.root}
      aria-label={module.title}
      data-testid="course-widget-roleplay"
      data-widget-type="roleplay_stage"
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          <IconUsersOutlineRegular size={14} />
          <h3 className={css.title}>{module.title}</h3>
        </div>
        <div className={css.headerActions}>
          <Tooltip label={translationToggleLabel} side="bottom" portal>
            <button
              type="button"
              className={clsx(css.toolBtn, hideTranslations && css.toolBtnActive)}
              aria-label={translationToggleLabel}
              data-testid="roleplay-toggle-translations"
              onClick={() => { setHideTranslationsOverride(prev => !(prev ?? spec.hideTranslations)) }}
            >
              {hideTranslations ? <IconEyeOutlineRegular size={13} /> : <IconEyeOffOutlineRegular size={13} />}
              <span className={css.toolBtnLabel}>{translationToggleLabel}</span>
            </button>
          </Tooltip>
          {spec.phrasebook.length > 0 && (
            <Tooltip label={phrasebookLabel} side="bottom" portal>
              <button
                type="button"
                className={clsx(css.toolBtn, phrasebookOpen && css.toolBtnActive)}
                aria-label={phrasebookLabel}
                aria-expanded={phrasebookOpen}
                data-testid="roleplay-phrasebook-toggle"
                onClick={handleTogglePhrasebook}
              >
                <IconSkillOutlineRegular size={13} />
                <span className={css.toolBtnLabel}>{phrasebookLabel}</span>
              </button>
            </Tooltip>
          )}
        </div>
      </header>

      <div ref={stageBodyRef} className={css.stageBody} data-testid="roleplay-stage-body">
        {phrasebookOpen && spec.phrasebook.length > 0 && (
          <div className={css.phrasebookDrawer} data-testid="roleplay-phrasebook">
            {spec.phrasebook.map((item, idx) => (
              <button
                key={`${item.phrase}-${idx}`}
                type="button"
                className={css.phraseItem}
                title={t('widget.roleplay.insertPhrase')}
                onClick={() => { handleInsertPhrase(item.phrase) }}
              >
                <span>
                  <span className={css.phraseMain}>{item.phrase}</span>
                  {item.reading !== undefined && (
                    <span className={css.phraseReading}>{item.reading}</span>
                  )}
                </span>
                <span className={css.phraseMeaning}>{item.meaning}</span>
              </button>
            ))}
          </div>
        )}

        <div className={clsx(css.sceneBanner, backdropClassOf(spec.backdropStyle))}>
          <div className={css.sceneHeadingRow}>
            <div className={css.sceneHeadingText}>
              <h4 className={css.sceneTitle}>{spec.sceneTitle}</h4>
              {spec.setting.length > 0 && <p className={css.sceneSetting}>{spec.setting}</p>}
            </div>
            {spec.backdropImageUrl !== undefined && (
              <img src={spec.backdropImageUrl} alt={spec.sceneTitle} className={css.backdropThumb} />
            )}
          </div>
          <div className={css.castGrid}>
            <div className={css.castCard}>
              <span className={css.avatar}>
                {initialsOf(spec.partnerRole.name, spec.partnerRole.avatarLabel)}
              </span>
              <div className={css.castMeta}>
                <span className={css.castName}>{spec.partnerRole.name}</span>
                <span className={css.castRole}>{spec.partnerRole.role}</span>
              </div>
            </div>
            <div className={css.castCard}>
              <span className={css.avatar}>
                {initialsOf(spec.learnerRole.name, spec.learnerRole.avatarLabel)}
              </span>
              <div className={css.castMeta}>
                <span className={css.castName}>{learnerDisplayName}</span>
                <span className={css.castRole}>{spec.learnerRole.goal ?? spec.learnerRole.role}</span>
              </div>
            </div>
          </div>
        </div>

        {spec.objectives.length > 0 && (
          <div className={css.objectivesBar} data-testid="roleplay-objectives">
            <div className={css.objectivesTop}>
              <span>
                <IconGoalOutlineRegular size={12} />{' '}
                {t('widget.roleplay.objectives', { done: doneCount, total: spec.objectives.length })}
              </span>
              <span>{`${objectivePct}%`}</span>
            </div>
            <div className={css.progressTrack}>
              <div className={css.progressFill} style={{ width: `${objectivePct}%` }} />
            </div>
            <div className={css.objectiveList}>
              {spec.objectives.map(obj => (
                <span
                  key={obj.id}
                  data-objective-id={obj.id}
                  data-objective-done={String(obj.done)}
                  className={clsx(css.objectivePill, obj.done && css.objectiveDone)}
                >
                  {obj.done && <IconCheckOutlineRegular size={11} />}
                  <span>{obj.label}</span>
                </span>
              ))}
            </div>
          </div>
        )}

        <div className={css.dialogueStream} data-testid="roleplay-turns">
          {spec.turns.map((turn) => {
            if (turn.speaker === 'narrator') {
              return <div key={turn.id} className={css.narratorLine}>{turn.text}</div>
            }
            const isLearner = turn.speaker === 'learner'
            const speakerName = isLearner ? spec.learnerRole.name : spec.partnerRole.name
            return (
              <div
                key={turn.id}
                data-roleplay-turn={turn.id}
                className={clsx(css.turnRow, isLearner ? css.turnLearner : css.turnPartner)}
              >
                <div className={css.turnBubble}>
                  <div className={css.turnMeta}>
                    <span>{speakerName}</span>
                    <button
                      type="button"
                      className={css.askInlineBtn}
                      title={t('widget.roleplay.askTurn')}
                      onClick={() => { handleAskTurn(turn) }}
                    >
                      <IconQuestionOutlineRegular size={11} />
                    </button>
                  </div>
                  <div className={css.turnText}>{turn.text}</div>
                  {turn.reading !== undefined && (
                    <div className={css.turnReading}>{turn.reading}</div>
                  )}
                  {!hideTranslations && turn.translation !== undefined && (
                    <div className={css.turnTranslation} data-roleplay-translation={turn.id}>
                      {turn.translation}
                    </div>
                  )}
                  {turn.feedback !== undefined && (
                    <div className={css.turnFeedback}>
                      {`${t('widget.roleplay.tutorFeedback')}: ${turn.feedback}`}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <footer className={css.composer}>
        {!isCompleted && remainingSuggestions.length > 0 && (
          <div className={css.suggestionRow}>
            {remainingSuggestions.map((reply, idx) => (
              <button
                key={`${reply}-${idx}`}
                type="button"
                className={css.suggestionChip}
                onClick={() => { setReplyDraft(reply) }}
              >
                {reply}
              </button>
            ))}
          </div>
        )}
        <div className={css.composerRow}>
          <input
            type="text"
            className={css.replyInput}
            data-testid="roleplay-reply-input"
            disabled={isCompleted}
            placeholder={t(isCompleted ? 'stage.phaseCompleted' : 'widget.roleplay.replyPlaceholder')}
            value={replyDraft}
            onChange={(e) => { setReplyDraft(e.target.value) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSendReply()
              }
            }}
          />
          <CourseVoiceButton
            onTranscript={handleVoiceTranscript}
            onTranscribeVoice={onTranscribeVoice}
            hostSttAvailable={hostSttAvailable}
            disabled={isCompleted}
            testId="roleplay-voice-btn"
            t={t}
          />
          <Tooltip label={sendReplyLabel} side="top" portal>
            <button
              type="button"
              className={css.sendBtn}
              aria-label={sendReplyLabel}
              data-testid="roleplay-send-btn"
              disabled={isCompleted || replyDraft.trim().length === 0 || onWidgetAction === undefined}
              onClick={handleSendReply}
            >
              <IconSendOutlineRegular size={13} />
              <span className={css.sendBtnLabel}>{sendReplyLabel}</span>
            </button>
          </Tooltip>
        </div>
      </footer>
    </section>
  )
}
