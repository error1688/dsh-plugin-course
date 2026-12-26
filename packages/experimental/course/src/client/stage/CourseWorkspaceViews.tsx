/**
 * Workspace-integrated Client slot views for `@deepseek-ai/dsh-course`:
 * - {@link CourseToolCard}: compact `tool.call.toolview` cards for all 8 course
 *   tools with one-click navigation directly into the target beat and pane.
 * - {@link CourseInputDock}: persistent `conversation.input.dock` lesson status
 *   strip shown above the composer whenever a course is active and the stage
 *   tab is not currently visible on screen.
 * - {@link CourseSelectionAction}: floating `conversation.chat.selection-actions`
 *   button sending highlighted chat passages straight to the course stage.
 * @module @deepseek-ai/dsh-course/client/stage/CourseWorkspaceViews
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button,
  DisclosureRow,
  IconAlarmClockOutlineRegular,
  IconChecklistOutlineRegular,
  IconCodeOutlineRegular,
  IconCompareSplitOutlineRegular,
  IconDeliverDocRegular,
  IconGaugeOutlineRegular,
  IconLayersOutlineRegular,
  IconQuestionOutlineRegular,
  IconRightUpOutlineRegular,
  IconSparkleRegular,
  StateDot,
  type StateDotState,
  Tag,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-message-quotes/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { isFsrsCardDue } from '../../fsrs.ts'
import type { CourseBrainSnapshot, CoursePane, CoursePhase } from '../../types.ts'
import type { CourseStageTabParams } from '../course-tab-definition.ts'
import type { NS } from '../locales.ts'
import { computeNextDueDelayMs, coursePhaseLocaleKey } from './stage-helpers.ts'
import css from './CourseWorkspaceViews.module.css'

/** Wire names of all course tools rendered with {@link CourseToolCard}. */
export const COURSE_CLIENT_TOOL_NAMES = [
  'course_start_planning',
  'course_commit_outline',
  'course_complete',
  'math_append_step',
  'code_apply_patch',
  'stage_mount_sim',
  'stage_present',
  'stage_patch',
  'stage_layout',
  'speak_beat',
  'checkpoint_prompt',
  'learner_memory',
] as const

/** Injected navigation handler supplied to {@link CourseToolCard}. */
export interface CourseToolCardInjected {
  readonly openStage: (params?: CourseStageTabParams) => void
}

/** Composed props for {@link CourseToolCard}. */
export type CourseToolCardProps =
  & ToolCallViewProps
  & PropsLocale<typeof NS>
  & InjectFace<CourseToolCardInjected>

function parsePaneValue(raw: unknown): CoursePane | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const pane = (raw as { readonly pane?: unknown }).pane
  if (pane === 'math' || pane === 'code' || pane === 'sim') return pane
  return undefined
}

interface ToolPresentation {
  readonly title: string
  readonly icon: ReactNode
  readonly summary: string | undefined
  readonly pane: CoursePane | undefined
}

function readToolPresentation(
  toolName: string,
  args: ToolCallViewProps['block']['args'],
  t: PropsLocale<typeof NS>['t'],
): ToolPresentation {
  switch (toolName) {
    case 'speak_beat': {
      const script = args.textPrefix('spoken_script', 96)
      const beatId = args.text('beat_id')
      return {
        title: t('toolview.speakBeat'),
        icon: <IconSparkleRegular size={14} />,
        summary: script ?? beatId,
        pane: parsePaneValue(args.value('sync_target')),
      }
    }
    case 'math_append_step': {
      const label = args.text('label')
      const latex = args.textPrefix('latex', 72)
      const stepId = args.text('step_id')
      return {
        title: t('toolview.mathStep'),
        icon: <IconSparkleRegular size={14} />,
        summary: label ?? latex ?? stepId,
        pane: 'math',
      }
    }
    case 'code_apply_patch': {
      const filePath = args.text('file_path')
      return {
        title: t('toolview.codePatch'),
        icon: <IconCodeOutlineRegular size={14} />,
        summary: filePath,
        pane: 'code',
      }
    }
    case 'stage_mount_sim': {
      const title = args.text('title')
      const simId = args.text('sim_id')
      return {
        title: t('toolview.mountSim'),
        icon: <IconGaugeOutlineRegular size={14} />,
        summary: title ?? simId,
        pane: 'sim',
      }
    }
    case 'stage_present': {
      const kind = args.text('kind')
      const widgetType = args.text('widget_type')
      const title = args.text('title')
      const moduleId = args.text('module_id')
      const pane: CoursePane | undefined = kind === 'lab'
        ? 'code'
        : kind === 'studio'
          ? 'sim'
          : kind !== undefined
            ? 'math'
            : undefined
      const baseSummary = title ?? moduleId
      const summary = kind === 'widget' && widgetType !== undefined && baseSummary !== undefined
        ? `${baseSummary} · ${widgetType}`
        : baseSummary
      return {
        title: t('toolview.stagePresent'),
        icon: kind === 'lab'
          ? <IconCodeOutlineRegular size={14} />
          : kind === 'studio'
            ? <IconGaugeOutlineRegular size={14} />
            : kind === 'source'
              ? <IconDeliverDocRegular size={14} />
              : <IconLayersOutlineRegular size={14} />,
        summary,
        pane,
      }
    }
    case 'stage_patch': {
      const moduleId = args.text('module_id')
      const title = args.text('title')
      return {
        title: t('toolview.stagePatch'),
        icon: <IconLayersOutlineRegular size={14} />,
        summary: title ?? moduleId,
        pane: undefined,
      }
    }
    case 'stage_layout': {
      const layout = args.text('layout')
      return {
        title: t('toolview.stageLayout'),
        icon: <IconCompareSplitOutlineRegular size={14} />,
        summary: layout,
        pane: undefined,
      }
    }
    case 'checkpoint_prompt': {
      const question = args.textPrefix('question', 96)
      return {
        title: t('toolview.checkpoint'),
        icon: <IconQuestionOutlineRegular size={14} />,
        summary: question,
        pane: parsePaneValue(args.value('anchor')),
      }
    }
    case 'course_start_planning': {
      return {
        title: t('toolview.startPlanning'),
        icon: <IconChecklistOutlineRegular size={14} />,
        summary: args.text('topic'),
        pane: undefined,
      }
    }
    case 'course_commit_outline': {
      return {
        title: t('toolview.commitOutline'),
        icon: <IconChecklistOutlineRegular size={14} />,
        summary: args.text('title'),
        pane: undefined,
      }
    }
    case 'course_complete': {
      return {
        title: t('toolview.completeCourse'),
        icon: <IconSparkleRegular size={14} />,
        summary: args.textPrefix('summary', 96),
        pane: undefined,
      }
    }
    case 'learner_memory': {
      const action = args.text('action')
      const detail = args.text('label') ?? args.text('front') ?? args.text('analogy') ?? args.text('note')
      return {
        title: t('toolview.learnerMemory'),
        icon: <IconSparkleRegular size={14} />,
        summary: detail ?? action,
        pane: undefined,
      }
    }
    default: {
      return {
        title: toolName,
        icon: <IconSparkleRegular size={14} />,
        summary: undefined,
        pane: undefined,
      }
    }
  }
}

/**
 * Compact `tool.call.toolview` card for course lifecycle and teaching tools.
 * Replaces raw JSON walls in the Chat timeline with a localized summary row
 * and a direct button that opens the right-Sidebar stage at the target beat and pane.
 * @param props - tool call stage/block, disclosure hook, stage opener, inspect callback, and translator.
 * @returns disclosure row for one course tool call.
 */
export function CourseToolCard({
  toolName,
  phase,
  block,
  useDisclosure,
  openStage,
  inspect,
  t,
}: CourseToolCardProps): ReactNode {
  const { expanded, toggle } = useDisclosure()
  // Read `block.args` directly during render so streaming PartialArguments updates re-render.
  const beatId = block.args.text('beat_id')
  const moduleId = block.args.text('module_id')
  const presentation = readToolPresentation(toolName, block.args, t)
  const pending = phase !== 'result'
  const failed = phase === 'result' && block.isError
  const resultText = phase === 'result'
    ? block.content
      .filter(item => item.type === 'text')
      .map(item => item.text)
      .join('\n')
      .trim()
    : ''

  const handleOpenStage = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const params: CourseStageTabParams = {
      ...(beatId === undefined || beatId.length === 0 ? {} : { beatId }),
      ...(presentation.pane === undefined ? {} : { pane: presentation.pane }),
      ...(moduleId === undefined || moduleId.length === 0 ? {} : { moduleId }),
    }
    openStage(params)
  }, [openStage, beatId, presentation.pane, moduleId])

  const openLabel = t('toolview.openStage')
  const hasDetails = !pending && (resultText.length > 0 || inspect !== undefined)

  return (
    <DisclosureRow
      className={css.toolRow}
      icon={presentation.icon}
      title={presentation.title}
      open={expanded}
      expandable={hasDetails}
      onToggle={toggle}
      running={pending}
      expandOnRowClick
      collapsedContent={
        presentation.summary !== undefined && presentation.summary.length > 0
          ? <span className={css.toolSummary}>{presentation.summary}</span>
          : null
      }
      headerAccessory={(
        <Tooltip label={openLabel} side="top" portal>
          <Button
            size="sm"
            variant="ghost"
            className={css.toolOpenBtn}
            aria-label={openLabel}
            data-testid="course-toolview-open-stage"
            onClick={handleOpenStage}
          >
            <IconRightUpOutlineRegular size={14} />
          </Button>
        </Tooltip>
      )}
    >
      {resultText.length > 0 && (
        <pre className={clsx(css.toolBody, failed && css.toolBodyError)}>{resultText}</pre>
      )}
      {inspect !== undefined && (
        <Button size="sm" variant="ghost" className={css.toolInspect} onClick={inspect}>
          {t('toolview.inspectCall')}
        </Button>
      )}
    </DisclosureRow>
  )
}

/** Injected stores and actions supplied to {@link CourseInputDock}. */
export interface CourseInputDockInjected {
  readonly hooks: {
    readonly stageVisible: ObservableSnapshot<ReadonlySet<SessionId>>
    readonly brain: ObservableSnapshot<CourseBrainSnapshot>
  }
  readonly openStage: () => void
  readonly openLearningHubReviews?: () => void
}

/** Composed props for {@link CourseInputDock}. */
export type CourseInputDockProps =
  & PropsRuntime<'conversation.input.dock'>
  & PropsLocale<typeof NS>
  & Pick<InjectFace<CourseInputDockInjected>, 'useStageVisible' | 'openStage'>
  & Partial<Pick<InjectFace<CourseInputDockInjected>, 'useBrain' | 'openLearningHubReviews'>>

function dockPhaseDotState(phase: Exclude<CoursePhase, 'IDLE'>): StateDotState {
  switch (phase) {
    case 'PLANNING': return 'ongoing'
    case 'TEACHING':
    case 'COMPLETED': return 'done'
    case 'CHECKPOINT':
    case 'PAUSED_QA': return 'warning'
  }
}

function dockPhaseTagTone(phase: Exclude<CoursePhase, 'IDLE'>): 'neutral' | 'info' | 'success' | 'warning' {
  switch (phase) {
    case 'PLANNING': return 'info'
    case 'TEACHING':
    case 'COMPLETED': return 'success'
    case 'CHECKPOINT':
    case 'PAUSED_QA': return 'warning'
  }
}

/**
 * Compact composer-docked lesson status bar registered on `conversation.input.dock`.
 * Renders while a course is non-`IDLE` AND the right-Sidebar `course-stage` tab
 * is hidden or collapsed, and also displays a narrow-screen (`< 768px`, when the
 * left sidebar collapses into a drawer) due-review pill opening Learning Hub Reviews.
 * @param props - session id, projection hook, stage visibility hook, optional brain hook, actions, and translator.
 * @returns compact course status dock and/or narrow due-review pill, or `null` when neither applies.
 */
export function CourseInputDock({
  sessionId,
  useProjection,
  useStageVisible,
  useBrain,
  openStage,
  openLearningHubReviews,
  t,
}: CourseInputDockProps): ReactNode {
  const course = useProjection('course')
  const stageOpen = useStageVisible(visible => visible.has(sessionId))
  const brainCards = typeof useBrain === 'function' ? useBrain(s => s.cards) : undefined
  const brainDueCount = typeof useBrain === 'function' ? useBrain(s => s.dueCount) : 0
  const [tickNowMs, setTickNowMs] = useState(() => Date.now())
  const effectiveNowMs = Math.max(tickNowMs, Date.now())

  useEffect(() => {
    if (brainCards === undefined || brainCards.length === 0) return
    const delay = computeNextDueDelayMs(brainCards, Date.now())
    if (delay === null) return
    const timer = globalThis.setTimeout(() => { setTickNowMs(Date.now()) }, delay)
    return () => { globalThis.clearTimeout(timer) }
  }, [brainCards, tickNowMs])

  const liveDueCount = useMemo(() => {
    if (brainCards !== undefined && brainCards.length > 0) {
      return brainCards.filter(card => isFsrsCardDue(card, effectiveNowMs)).length
    }
    return brainDueCount
  }, [brainCards, brainDueCount, effectiveNowMs])

  const handleOpenClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    openStage()
  }, [openStage])

  const handleOpenReviewsClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    openLearningHubReviews?.()
  }, [openLearningHubReviews])

  const showCourseBar = course !== null && course !== undefined && course.phase !== 'IDLE' && !stageOpen
  const showNarrowDue = liveDueCount > 0 && openLearningHubReviews !== undefined

  if (!showCourseBar && !showNarrowDue) {
    return null
  }

  const title = showCourseBar ? (course.outline?.title ?? course.planningTopic ?? t('tab.title')) : ''
  const beatCount = showCourseBar ? course.beats.length : 0
  const plannedTotal = showCourseBar ? (course.outline?.beatsCount ?? course.planningBeatsCount) : null
  let progressLabel = ''
  if (beatCount > 0) {
    progressLabel = plannedTotal !== null && plannedTotal !== undefined && plannedTotal > 0
      ? t('stage.liveBeatProgress', { count: String(beatCount), total: String(plannedTotal) })
      : t('stage.liveBeatCount', { count: String(beatCount) })
  }
  const latestBeat = showCourseBar ? course.beats[beatCount - 1] : undefined
  const excerpt = latestBeat?.spokenScript ?? ''

  return (
    <section
      className={clsx(css.inputDock, !showCourseBar && css.narrowDueOnly)}
      aria-label={t('tab.title')}
      data-testid={showCourseBar ? 'course-input-dock' : 'course-input-dock-due-only'}
      data-course-phase={showCourseBar ? course.phase : 'IDLE'}
    >
      {showNarrowDue && (
        <div className={css.narrowDueRow}>
          <button
            type="button"
            className={css.narrowDuePill}
            aria-label={t('hub.dockDueAria', { count: String(liveDueCount) })}
            data-testid="course-dock-due-badge"
            onClick={handleOpenReviewsClick}
          >
            <IconAlarmClockOutlineRegular size={12} />
            <span>{t('hub.dockDuePill', { count: liveDueCount > 99 ? '99+' : String(liveDueCount) })}</span>
          </button>
        </div>
      )}
      {showCourseBar && (
        <div className={css.inputDockBar} onClick={openStage}>
          <div className={css.inputDockMain}>
            <StateDot state={dockPhaseDotState(course.phase)} size={course.phase === 'PLANNING' ? 12 : 8} />
            <span className={css.inputDockTitle}>{title}</span>
            <Tag tone={dockPhaseTagTone(course.phase)}>{t(coursePhaseLocaleKey(course.phase))}</Tag>
            {progressLabel.length > 0 && (
              <span className={css.inputDockProgress}>{progressLabel}</span>
            )}
            {excerpt.length > 0 && (
              <span className={css.inputDockExcerpt}>{excerpt}</span>
            )}
          </div>
          <Button
            size="sm"
            variant="ghost"
            className={css.inputDockOpenBtn}
            data-testid="course-input-dock-open"
            onClick={handleOpenClick}
          >
            <span>{t('stage.dockOpenStage')}</span>
            <IconRightUpOutlineRegular size={14} />
          </Button>
        </div>
      )}
    </section>
  )
}

/** Injected callback sending highlighted chat text to the Course Stage. */
export interface CourseSelectionActionInjected {
  readonly teachSelectionOnStage: (
    sessionId: SessionId,
    excerpt: string,
    options?: { readonly predatesCourse?: boolean },
  ) => void
}

/** Composed props for {@link CourseSelectionAction}. */
export type CourseSelectionActionProps =
  & PropsRuntime<'conversation.chat.selection-actions'>
  & InjectFace<CourseSelectionActionInjected>
  & PropsLocale<typeof NS>

function extractChatNodeSearchableText(data: unknown): string {
  if (data === null || typeof data !== 'object') return ''
  const record = data as Record<string, unknown>
  const parts: string[] = []
  if (Array.isArray(record.content)) {
    for (const block of record.content) {
      if (block !== null && typeof block === 'object' && typeof (block as { text?: unknown }).text === 'string') {
        parts.push((block as { text: string }).text)
      }
    }
  }
  if (Array.isArray(record.blocks)) {
    for (const block of record.blocks) {
      if (block !== null && typeof block === 'object' && typeof (block as { text?: unknown }).text === 'string') {
        parts.push((block as { text: string }).text)
      }
    }
  }
  if (record.outcome !== null && typeof record.outcome === 'object') {
    const text = (record.outcome as { text?: unknown }).text
    if (typeof text === 'string') parts.push(text)
  }
  if (typeof record.args === 'string') parts.push(record.args)
  return parts.join('\n')
}

function resolveSelectionSeq(chat: ChatSnapshot | null | undefined, excerpt: string): number | null {
  if (chat === null || chat === undefined) return null
  if (typeof globalThis.getSelection === 'function') {
    const anchorNode = globalThis.getSelection()?.anchorNode ?? null
    let el: HTMLElement | null = anchorNode instanceof HTMLElement
      ? anchorNode
      : (anchorNode?.parentElement ?? null)
    while (el !== null) {
      const seqAttr = el.getAttribute('data-seq')
      if (seqAttr !== null) {
        const parsed = Number(seqAttr)
        if (Number.isFinite(parsed)) return parsed
      }
      const keyAttr = el.getAttribute('data-node-key')
      if (keyAttr !== null) {
        const found = chat.nodes.get(keyAttr)
        if (found !== undefined) return found.anchorSeq
      }
      el = el.parentElement
    }
  }
  const needle = excerpt.slice(0, 120).replace(/\s+/gu, ' ').trim()
  if (needle.length === 0) return null
  let latestMatchingSeq: number | null = null
  for (const node of chat.nodes.values()) {
    const haystack = extractChatNodeSearchableText(node.data).replace(/\s+/gu, ' ')
    if (haystack.includes(needle)) {
      if (latestMatchingSeq === null || node.anchorSeq > latestMatchingSeq) {
        latestMatchingSeq = node.anchorSeq
      }
    }
  }
  return latestMatchingSeq
}

/**
 * Floating chat selection-pill action offered in main conversations (`origin !== 'side'`
 * and `origin !== 'subagent'`): sends the highlighted passage to the interactive course
 * stage (opening a pre-anchored raise-hand prompt during a lesson, or routing to the
 * idle topic composer when no beats exist yet or the selected message predates the active course).
 * @param props - session id, selection helpers, session/chat/projection hooks, stage handler, and translator.
 * @returns floating selection pill button, or `null` inside side/subagent Sessions.
 */
export function CourseSelectionAction({
  sessionId,
  readText,
  clearSelection,
  dismiss,
  useSessions,
  useProjection,
  useChat,
  teachSelectionOnStage,
  t,
}: CourseSelectionActionProps): ReactNode {
  const eligible = useSessions((list) => {
    const origin = list.byId[sessionId]?.origin
    return origin !== 'side' && origin !== 'subagent'
  })
  const course = typeof useProjection === 'function' ? useProjection('course') : null
  const chat = typeof useChat === 'function' ? useChat(s => s) : null
  if (!eligible) return null

  const label = t('stage.selectionAction')
  return (
    <button
      type="button"
      className={css.selectionAction}
      aria-label={label}
      data-testid="course-selection-action"
      onPointerDown={(event) => { event.preventDefault() }}
      onClick={() => {
        const text = readText()
        if (text === null || text.trim().length === 0) {
          dismiss()
          return
        }
        const trimmed = text.trim()
        let predatesCourse = false
        if (
          course !== null
          && course !== undefined
          && course.phase !== 'IDLE'
          && course.startedAtSeq !== undefined
        ) {
          const matchedSeq = resolveSelectionSeq(chat, trimmed)
          if (matchedSeq !== null && matchedSeq < course.startedAtSeq) {
            predatesCourse = true
          }
        }
        if (predatesCourse) {
          teachSelectionOnStage(sessionId, trimmed, { predatesCourse: true })
        } else {
          teachSelectionOnStage(sessionId, trimmed)
        }
        clearSelection()
        dismiss()
      }}
    >
      {label}
    </button>
  )
}
