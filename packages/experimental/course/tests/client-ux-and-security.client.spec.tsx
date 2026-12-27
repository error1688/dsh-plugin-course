// @vitest-environment jsdom
/**
 * Behavior tests for Client UI/UX, multi-course resume, selection guard, narrow-screen
 * responsiveness, daily schedule & brain memory management, stalled-start recovery,
 * localized `/course` command rows, and Security L4/M5-UI guarantees.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { CommandNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { createFsrsCard } from '../src/fsrs.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import type {
  CourseBrainSnapshot,
  CourseHistoricalSnapshot,
  CourseState,
} from '../src/types.ts'
import {
  LearningHubDueBadge,
  LearningHubPage,
  type LearningHubTabRequest,
} from '../src/client/hub/LearningHub.tsx'
import {
  de,
  en,
  es,
  fr,
  ja,
  pt,
  ru,
  zh,
  type CourseLocaleKey,
  type NS,
} from '../src/client/locales.ts'
import {
  resolveActiveSessionId,
  resolveSafeDocumentResourceUri,
} from '../src/client/mount.ts'
import type { CourseStageRemoteActions } from '../src/client/qa-live-session.ts'
import { CourseCommandRow } from '../src/client/stage/CourseSlotViews.tsx'
import { CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { CourseStageTab, type CourseStageTabProps } from '../src/client/stage/CourseStageTab.tsx'
import {
  CourseInputDock,
  CourseSelectionAction,
  type CourseInputDockProps,
  type CourseSelectionActionProps,
} from '../src/client/stage/CourseWorkspaceViews.tsx'
import { isCourseStageTabParams } from '../src/client/stage/stage-helpers.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.client.ts'

installJsdomResizeObserverFallback()

function makeTranslator(dict: Readonly<Record<CourseLocaleKey, string>>): TranslateNS<typeof NS> {
  return ((key: CourseLocaleKey, params?: Record<string, unknown>) => {
    let out = dict[key] ?? key
    if (params !== undefined) {
      for (const [k, v] of Object.entries(params)) {
        out = out.replaceAll(`{${k}}`, String(v))
      }
    }
    return out
  }) as TranslateNS<typeof NS>
}

const tEn = makeTranslator(en)
const tZh = makeTranslator(zh)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('8-locale key parity', () => {
  it('maintains identical key sets across all 8 locale dictionaries', () => {
    const baseKeys = Object.keys(zh).sort()
    const locales = { en, ja, de, es, fr, pt, ru }
    for (const [name, dict] of Object.entries(locales)) {
      expect(Object.keys(dict).sort(), `locale ${name} key parity`).toEqual(baseKeys)
    }
  })
})

describe('Fix 1: Multi-course resume & active-session selection', () => {
  it('validates courseId and selectionPredatesCourse in isCourseStageTabParams', () => {
    expect(isCourseStageTabParams({ courseId: 'c-old' })).toBe(true)
    expect(isCourseStageTabParams({ courseId: 123 })).toBe(false)
    expect(isCourseStageTabParams({ pendingSelectionExcerpt: 'x', selectionPredatesCourse: true })).toBe(true)
    expect(isCourseStageTabParams({ pendingSelectionExcerpt: 'x', selectionPredatesCourse: 'yes' })).toBe(false)
  })

  it('displays historical after-class review when params.courseId differs from active course and returns cleanly', async () => {
    const activeState = transitionCourseState(
      transitionCourseState(createInitialCourseState(), {
        type: 'START_INSTANT_TEACHING',
        topic: 'Eigenvectors',
        courseId: 'c-new',
        title: 'Eigenvectors',
      }).state,
      {
        type: 'SPEAK_BEAT',
        beatId: 'b-new-1',
        spokenScript: 'Welcome to Eigenvectors.',
      },
    ).state

    const oldState = transitionCourseState(
      transitionCourseState(
        transitionCourseState(createInitialCourseState(), {
          type: 'START_INSTANT_TEACHING',
          topic: 'Fourier Series',
          courseId: 'c-old',
          title: 'Fourier Series',
        }).state,
        {
          type: 'SPEAK_BEAT',
          beatId: 'b-old-1',
          spokenScript: 'Periodic signals decompose into sinusoids.',
        },
      ).state,
      {
        type: 'COMPLETE_COURSE',
        summary: 'Completed Fourier overview.',
      },
    ).state

    const snapshot: CourseHistoricalSnapshot = {
      found: true,
      sessionId: SessionId('sess-multi'),
      courseId: 'c-old',
      isHistorical: true,
      state: oldState,
      flashcards: [{ id: 'fc-1', front: 'Harmonics', back: 'Integer frequency multiples', tags: ['fourier'] }],
    }
    const onLoadCourseSnapshot = vi.fn(async () => snapshot)

    render(
      <CourseStageView
        projection={activeState}
        onLoadCourseSnapshot={onLoadCourseSnapshot}
        navigationRequest={{ revision: 1, params: { courseId: 'c-old' } }}
        t={tEn}
      />,
    )

    await waitFor(() => {
      expect(onLoadCourseSnapshot).toHaveBeenCalledExactlyOnceWith('c-old')
      expect(screen.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('historical')
      expect(screen.getByTestId('course-historical-banner').textContent).toContain('Fourier Series')
      expect(screen.getByTestId('course-historical-banner').textContent).toContain('Eigenvectors')
      expect(screen.getByTestId('course-multiview-notes')).toBeTruthy()
    })

    // Return to current lesson switches back to live Eigenvectors stage.
    fireEvent.click(screen.getByTestId('course-historical-return'))
    expect(screen.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('live')
    expect(screen.getByTestId('course-stage-root').textContent).toContain('Eigenvectors')
  })

  it('falls back to saved library entry metadata when historical snapshot is unavailable', async () => {
    const activeState = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Current Topic',
      courseId: 'c-curr',
      title: 'Current Topic',
    }).state

    render(
      <CourseStageView
        projection={activeState}
        sessionLibraryEntries={[{
          sessionId: SessionId('s1'),
          courseId: 'c-hist',
          title: 'Saved Optics Lesson',
          topic: 'Optics',
          phase: 'COMPLETED',
          beatsCompleted: 3,
          totalBeats: 3,
          summary: 'Covered Snell law.',
          errorNotes: [],
          updatedAt: '2026-06-01T00:00:00.000Z',
        }]}
        navigationRequest={{ revision: 1, params: { courseId: 'c-hist' } }}
        t={tEn}
      />,
    )

    expect(screen.getByTestId('course-historical-banner').textContent).toContain('Saved Optics Lesson')
    expect(screen.getByTestId('course-historical-fallback')).toBeTruthy()
  })

  it('prefers sidebarRight.mounted over mainView and ordered ids in resolveActiveSessionId', () => {
    const s1 = SessionId('sess-first')
    const s2 = SessionId('sess-main')
    const s3 = SessionId('sess-mounted')
    const mountedStore = createSnapshotStore<SessionId | undefined>(s3)
    const listStore = createSnapshotStore({
      ids: [s1, s2, s3],
      byId: {
        [s1]: { id: s1, retainedBy: {} },
        [s2]: { id: s2, retainedBy: { mainView: 1 } },
        [s3]: { id: s3, retainedBy: {} },
      },
      projectionsBySession: {},
    })

    const ctx = new Context()
    ctx.provide('sidebarRight', { mounted: mountedStore } as never)
    ctx.provide('sessions', { list: listStore } as never)

    expect(resolveActiveSessionId(ctx)).toBe(s3)
    mountedStore.set(undefined)
    expect(resolveActiveSessionId(ctx)).toBe(s2)
    listStore.set({
      ids: [s1, s2],
      byId: {
        [s1]: { id: s1, retainedBy: {} },
        [s2]: { id: s2, retainedBy: {} },
      },
      projectionsBySession: {},
    })
    expect(resolveActiveSessionId(ctx)).toBe(s1)
  })
})

describe('Fix 2: Selection overlay guard', () => {
  it('flags selections predating current course startedAtSeq and routes to idle prefill instead of raise-hand popover', () => {
    const sid = SessionId('sel-guard')
    const teach = vi.fn()
    const clearSelection = vi.fn()
    const dismiss = vi.fn()

    const chatSnapshot = {
      order: ['n1', 'n2'],
      nodes: {
        get: () => undefined,
        values: () => [
          {
            key: 'n1',
            kind: 'assistant',
            target: 'chat',
            anchorSeq: 4,
            visibility: 'visible',
            data: { blocks: [{ kind: 'text', text: 'Earlier lesson discussed Snell law in detail.' }] },
          },
          {
            key: 'n2',
            kind: 'assistant',
            target: 'chat',
            anchorSeq: 12,
            visibility: 'visible',
            data: { blocks: [{ kind: 'text', text: 'Current lesson introduces eigenvalues.' }] },
          },
        ],
      },
    } as never as ChatSnapshot

    const activeCourse: CourseState = {
      ...transitionCourseState(createInitialCourseState(), {
        type: 'START_INSTANT_TEACHING',
        topic: 'Eigenvalues',
        startedAtSeq: 10,
      }).state,
    }

    const baseProps = {
      sessionId: sid,
      readText: () => 'Snell law',
      clearSelection,
      dismiss,
      useSessions: (sel: (l: { byId: Record<string, { origin?: string }> }) => boolean) =>
        sel({ byId: { [sid]: { origin: 'user' } } }),
      useProjection: () => activeCourse,
      useChat: (sel: (s: ChatSnapshot) => ChatSnapshot) => sel(chatSnapshot),
      teachSelectionOnStage: teach,
      t: tEn,
    } as never as CourseSelectionActionProps

    const view = render(<CourseSelectionAction {...baseProps} />)
    fireEvent.click(view.getByTestId('course-selection-action'))
    expect(teach).toHaveBeenCalledWith(sid, 'Snell law', { predatesCourse: true })

    // Selecting text from current course (>= startedAtSeq) does NOT set predatesCourse.
    view.rerender(<CourseSelectionAction {...({ ...baseProps, readText: () => 'eigenvalues' })} />)
    fireEvent.click(view.getByTestId('course-selection-action'))
    expect(teach).toHaveBeenLastCalledWith(sid, 'eigenvalues')

    // In CourseStageView: when beats.length === 0 or selectionPredatesCourse is true, never open raise-hand popover.
    const stageView = render(
      <CourseStageView
        projection={activeCourse}
        onStartCourse={vi.fn()}
        navigationRequest={{
          revision: 1,
          params: { pendingSelectionExcerpt: 'Snell law', selectionPredatesCourse: true },
        }}
        t={tEn}
      />,
    )
    expect(stageView.queryByTestId('course-raise-hand-popover')).toBeNull()
    expect(stageView.getByTestId('course-quick-start')).toBeTruthy()
    expect(stageView.getByTestId('course-selection-predates-notice')).toBeTruthy()
    expect((stageView.getByRole('textbox') as HTMLInputElement).value).toBe('Snell law')
  })

  it('disambiguates duplicate text using data-chat-node-key DOM ancestry and ignores legacy data-seq/data-node-key', () => {
    const sid = SessionId('sel-dom-anchor')
    const teach = vi.fn()
    const clearSelection = vi.fn()
    const dismiss = vi.fn()
    const sharedText = 'Repeated theorem statement.'
    const nodes = new Map([
      [
        'n-old',
        {
          key: 'n-old',
          kind: 'assistant',
          target: 'chat',
          anchorSeq: 4,
          visibility: 'visible',
          data: { blocks: [{ kind: 'text', text: sharedText }] },
        },
      ],
      [
        'n-new',
        {
          key: 'n-new',
          kind: 'assistant',
          target: 'chat',
          anchorSeq: 12,
          visibility: 'visible',
          data: { blocks: [{ kind: 'text', text: sharedText }] },
        },
      ],
    ])
    const chatSnapshot = {
      order: ['n-old', 'n-new'],
      nodes,
    } as never as ChatSnapshot

    const activeCourse: CourseState = {
      ...transitionCourseState(createInitialCourseState(), {
        type: 'START_INSTANT_TEACHING',
        topic: 'Eigenvalues',
        startedAtSeq: 10,
      }).state,
    }

    const view = render(
      <div>
        <div data-chat-node-key="n-old">
          <span data-testid="old-text">{sharedText}</span>
        </div>
        <div data-chat-node-key="n-new">
          <span data-testid="new-text">{sharedText}</span>
        </div>
        <div data-seq="4" data-node-key="n-old">
          <span data-testid="legacy-text">{sharedText}</span>
        </div>
        <CourseSelectionAction
          {...({
            sessionId: sid,
            readText: () => sharedText,
            clearSelection,
            dismiss,
            useSessions: (sel: (l: { byId: Record<string, { origin?: string }> }) => boolean) =>
              sel({ byId: { [sid]: { origin: 'user' } } }),
            useProjection: () => activeCourse,
            useChat: (sel: (s: ChatSnapshot) => ChatSnapshot) => sel(chatSnapshot),
            teachSelectionOnStage: teach,
            t: tEn,
          } as never as CourseSelectionActionProps)}
        />
      </div>,
    )

    const selectTextNode = (testId: string): void => {
      const textNode = view.getByTestId(testId).firstChild
      if (textNode === null) throw new Error(`Missing text node for ${testId}`)
      const range = document.createRange()
      range.selectNodeContents(textNode)
      const selection = globalThis.getSelection()
      if (selection === null) throw new Error('Expected global getSelection()')
      selection.removeAllRanges()
      selection.addRange(range)
    }

    try {
      // Text fallback picks the latest node (anchorSeq 12 >= 10), so matching n-old proves DOM ancestry wins.
      selectTextNode('old-text')
      fireEvent.click(view.getByTestId('course-selection-action'))
      expect(teach).toHaveBeenLastCalledWith(sid, sharedText, { predatesCourse: true })

      selectTextNode('new-text')
      fireEvent.click(view.getByTestId('course-selection-action'))
      expect(teach).toHaveBeenLastCalledWith(sid, sharedText)

      // Legacy attributes are ignored, falling back to latest matching node (anchorSeq 12 >= 10).
      selectTextNode('legacy-text')
      fireEvent.click(view.getByTestId('course-selection-action'))
      expect(teach).toHaveBeenLastCalledWith(sid, sharedText)
    } finally {
      globalThis.getSelection()?.removeAllRanges()
    }
  })
})

describe('Fix 3: 390px narrow due badge & timer-driven dueCount refresh', () => {
  it('renders narrow due badge in CourseInputDock, opens Learning Hub Reviews tab, and refreshes dueCount when card dueAt arrives', () => {
    vi.useFakeTimers()
    const baseNow = new Date('2026-07-01T10:00:00.000Z').getTime()
    vi.setSystemTime(baseNow)

    const soonCard = createFsrsCard(
      { cardId: 'soon-1', front: 'Q', back: 'A' },
      baseNow + 5_000,
    )
    const brainStore = createSnapshotStore<CourseBrainSnapshot>({
      version: 1,
      profile: {
        displayName: '',
        background: '',
        preferredLanguage: 'en',
        defaultPedagogyMode: 'lecture',
        analogies: [],
        updatedAt: '2026-07-01T00:00:00.000Z',
      },
      masteryNodes: [],
      masteryEdges: [],
      courses: [],
      cards: [soonCard],
      dueCount: 0,
    })

    const openReviews = vi.fn()
    const sid = SessionId('dock-due')
    const dockProps = {
      sessionId: sid,
      useProjection: () => createInitialCourseState(),
      useStageVisible: (sel: (v: ReadonlySet<SessionId>) => boolean) => sel(new Set()),
      useBrain: (sel: (s: CourseBrainSnapshot) => unknown) => sel(brainStore.getSnapshot()),
      openStage: vi.fn(),
      openLearningHubReviews: openReviews,
      t: tEn,
    } as never as CourseInputDockProps

    const dockView = render(<CourseInputDock {...dockProps} />)
    const badgeView = render(
      <LearningHubDueBadge
        wide={true}
        active={false}
        useBrain={sel => sel(brainStore.getSnapshot())}
        t={tEn}
      />,
    )

    // Before dueAt: both dock due badge and sidebar due badge are absent.
    expect(dockView.queryByTestId('course-dock-due-badge')).toBeNull()
    expect(badgeView.queryByTestId('course-hub-due-badge')).toBeNull()

    // Advance past dueAt: timer triggers automatic due-count refresh on both!
    act(() => {
      vi.advanceTimersByTime(5_200)
    })
    expect(dockView.getByTestId('course-dock-due-badge').textContent).toContain('1')
    expect(badgeView.getByTestId('course-hub-due-badge').textContent).toBe('1')

    fireEvent.click(dockView.getByTestId('course-dock-due-badge'))
    expect(openReviews).toHaveBeenCalledOnce()

    // Verify requestedTab opens LearningHubPage directly on Reviews tab.
    const tabReq: LearningHubTabRequest = { tab: 'reviews', seq: 1 }
    render(
      <LearningHubPage
        useBrain={sel => sel(brainStore.getSnapshot())}
        useRequestedTab={sel => sel(tabReq)}
        t={tEn}
      />,
    )
    expect(screen.getByTestId('course-hub-reviews')).toBeTruthy()
  })

  it('immediately counts newly arrived due cards when wall clock advances past mount time', () => {
    vi.useFakeTimers()
    const mountNow = new Date('2026-07-01T10:00:00.000Z').getTime()
    vi.setSystemTime(mountNow)

    const initialCard = createFsrsCard({ cardId: 'init-1', front: 'Q0', back: 'A0' }, mountNow - 1_000)
    const makeBrain = (cards: readonly ReturnType<typeof createFsrsCard>[]): CourseBrainSnapshot => ({
      version: cards.length,
      profile: {
        displayName: '',
        background: '',
        preferredLanguage: 'en',
        defaultPedagogyMode: 'lecture',
        analogies: [],
        updatedAt: '2026-07-01T00:00:00.000Z',
      },
      masteryNodes: [],
      masteryEdges: [],
      courses: [],
      cards,
      dueCount: cards.length,
    })

    let currentBrain = makeBrain([initialCard])
    const sid = SessionId('dock-stale-clock')
    const makeDockProps = (): CourseInputDockProps => ({
      sessionId: sid,
      useProjection: () => createInitialCourseState(),
      useStageVisible: (sel: (v: ReadonlySet<SessionId>) => boolean) => sel(new Set()),
      useBrain: (sel: (s: CourseBrainSnapshot) => unknown) => sel(currentBrain),
      openStage: vi.fn(),
      openLearningHubReviews: vi.fn(),
      t: tEn,
    } as never as CourseInputDockProps)

    const dockView = render(<CourseInputDock {...makeDockProps()} />)
    const badgeView = render(
      <LearningHubDueBadge
        wide={true}
        active={false}
        useBrain={sel => sel(currentBrain)}
        t={tEn}
      />,
    )
    expect(dockView.getByTestId('course-dock-due-badge').textContent).toContain('1')
    expect(badgeView.getByTestId('course-hub-due-badge').textContent).toBe('1')

    // Advance wall clock by 10s WITHOUT firing a prior due timer, then deliver 2 new cards due at mountNow + 10s.
    const arrivedAt = mountNow + 10_000
    vi.setSystemTime(arrivedAt)
    currentBrain = makeBrain([
      initialCard,
      createFsrsCard({ cardId: 'new-1', front: 'Q1', back: 'A1' }, arrivedAt),
      createFsrsCard({ cardId: 'new-2', front: 'Q2', back: 'A2' }, arrivedAt),
    ])

    dockView.rerender(<CourseInputDock {...makeDockProps()} />)
    badgeView.rerender(
      <LearningHubDueBadge
        wide={true}
        active={false}
        useBrain={sel => sel(currentBrain)}
        t={tEn}
      />,
    )
    expect(dockView.getByTestId('course-dock-due-badge').textContent).toContain('3')
    expect(badgeView.getByTestId('course-hub-due-badge').textContent).toBe('3')
  })
})

describe('Fix 4 & 5: Daily review schedules, brain memory deletion/clear, StarMap version, and stalled-course recovery', () => {
  it('lists/cancels active schedules, shows updated receipt, deletes memory entries, confirms brain clear, and marks 0-beat teaching as Not started', async () => {
    const sid = SessionId('sess-hub')
    const dueCard = createFsrsCard({ cardId: 'c1', front: 'Front', back: 'Back' }, Date.now() - 10_000)
    const brain: CourseBrainSnapshot = {
      version: 7,
      profile: {
        displayName: 'Alex',
        background: 'Engineer',
        preferredLanguage: 'en',
        defaultPedagogyMode: 'lecture',
        analogies: ['cooking'],
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      masteryNodes: [{
        conceptId: 'eigen',
        label: 'Eigenvalues',
        domain: 'math',
        score: 0.6,
        attempts: 1,
        lastReviewedAt: '2026-06-01T00:00:00.000Z',
        notes: 'Watch sign of lambda.',
      }],
      masteryEdges: [],
      courses: [{
        sessionId: sid,
        courseId: 'c-stalled',
        title: 'Stalled Optics',
        topic: 'Optics',
        phase: 'TEACHING',
        beatsCompleted: 0,
        totalBeats: 3,
        errorNotes: ['Confused sine and cosine'],
        updatedAt: '2026-06-01T00:00:00.000Z',
      }],
      cards: [dueCard],
      dueCount: 1,
    }

    const onListReviewSchedules = vi.fn(async () => ({
      available: true,
      schedules: [{
        scheduleId: 'sched-daily-1',
        title: 'Daily course FSRS micro-review',
        kind: 'daily' as const,
        dailyTime: '20:00',
        timeZone: 'UTC',
        scheduledAt: '2026-06-02T20:00:00.000Z',
        status: 'active' as const,
      }],
    }))
    const onCancelReviewSchedule = vi.fn(async (scheduleId: string) => ({ cancelled: true, scheduleId }))
    const onScheduleReview = vi.fn(async () => ({
      scheduled: true,
      updated: true,
      scheduleId: 'sched-daily-1',
      scheduledAt: '2026-06-02T21:30:00.000Z',
      title: 'Daily course FSRS micro-review',
      dueCardCount: 1,
    }))
    const onDeleteBrainEntry = vi.fn(async (req: { kind: 'analogy' | 'errorNote' | 'flashcard' | 'masteryNode' | 'course' }) => ({
      deleted: true,
      kind: req.kind,
    }))
    const onClearBrain = vi.fn(async () => ({ cleared: true, cancelledSchedules: 1 }))

    render(
      <LearningHubPage
        useBrain={sel => sel(brain)}
        onListReviewSchedules={onListReviewSchedules}
        onCancelReviewSchedule={onCancelReviewSchedule}
        onScheduleReview={onScheduleReview}
        onDeleteBrainEntry={onDeleteBrainEntry}
        onClearBrain={onClearBrain}
        t={tEn}
      />,
    )

    // Library card distinguishes 0-beat TEACHING as "Not started" instead of "Teaching".
    expect(screen.getByTestId('course-hub-item-c-stalled').textContent).toContain('Not started')

    // Reviews tab: lists active schedule, updates time with updated receipt, and cancels schedule.
    fireEvent.click(screen.getByTestId('course-hub-tab-reviews'))
    await waitFor(() => {
      expect(screen.getByTestId('course-hub-schedule-item-sched-daily-1')).toBeTruthy()
    })
    fireEvent.change(screen.getByTestId('course-hub-schedule-time'), { target: { value: '21:30' } })
    fireEvent.click(screen.getByTestId('course-hub-schedule-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('course-hub-schedule-receipt').textContent).toContain('Updated daily review schedule to 21:30')
    })
    fireEvent.click(screen.getByTestId('course-hub-cancel-schedule-sched-daily-1'))
    await waitFor(() => {
      expect(onCancelReviewSchedule).toHaveBeenCalledWith('sched-daily-1')
      expect(screen.queryByTestId('course-hub-schedule-item-sched-daily-1')).toBeNull()
    })

    // Profile tab: delete error note, analogy, mastery node, and confirm Clear learning brain.
    fireEvent.click(screen.getByTestId('course-hub-tab-profile'))
    fireEvent.click(screen.getByTestId('course-hub-delete-error-note-0'))
    await waitFor(() => {
      expect(onDeleteBrainEntry).toHaveBeenCalledWith({
        kind: 'errorNote',
        sessionId: sid,
        courseId: 'c-stalled',
        note: 'Confused sine and cosine',
      })
    })
    fireEvent.click(screen.getByTestId('course-hub-delete-analogy-0'))
    await waitFor(() => {
      expect(onDeleteBrainEntry).toHaveBeenCalledWith({ kind: 'analogy', value: 'cooking' })
    })
    fireEvent.click(screen.getByTestId('course-hub-delete-node-eigen'))
    await waitFor(() => {
      expect(onDeleteBrainEntry).toHaveBeenCalledWith({ kind: 'masteryNode', conceptId: 'eigen' })
    })

    // Two-step confirmed clear learning brain.
    fireEvent.click(screen.getByTestId('course-hub-clear-brain-btn'))
    expect(screen.getByTestId('course-hub-clear-brain-confirm-box')).toBeTruthy()
    expect(onClearBrain).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('course-hub-clear-brain-cancel'))
    expect(screen.queryByTestId('course-hub-clear-brain-confirm-box')).toBeNull()

    fireEvent.click(screen.getByTestId('course-hub-clear-brain-btn'))
    fireEvent.click(screen.getByTestId('course-hub-clear-brain-confirm'))
    await waitFor(() => {
      expect(onClearBrain).toHaveBeenCalledOnce()
      expect(screen.getByTestId('course-hub-clear-brain-done')).toBeTruthy()
    })
  })

  it('replaces infinite Preparing spinner with stalled recovery card when tutor is idle beyond grace window', async () => {
    vi.useFakeTimers()
    const startMs = new Date('2026-07-01T12:00:00.000Z').getTime()
    vi.setSystemTime(startMs)

    const stalledState: CourseState = {
      ...transitionCourseState(createInitialCourseState(), {
        type: 'START_INSTANT_TEACHING',
        topic: 'Quantum Tunneling',
        title: 'Quantum Tunneling',
      }).state,
      teachingStartedAt: startMs,
    }
    const onNudge = vi.fn(async () => ({ nudged: true, phase: 'TEACHING' as const }))
    const onAbort = vi.fn(async () => {})

    const { rerender } = render(
      <CourseStageView
        projection={stalledState}
        sessionRunning={true}
        stalledGraceMs={3_000}
        onNudgeStalledCourse={onNudge}
        onAbortCourse={onAbort}
        t={tEn}
      />,
    )

    // While agent is running, stays on planning card with elapsed counter.
    act(() => { vi.advanceTimersByTime(4_000) })
    expect(screen.getByTestId('course-planning-card')).toBeTruthy()
    expect(screen.getByTestId('course-preparing-elapsed').textContent).toContain('0:04')

    // Once agent becomes idle beyond stalledGraceMs, shows stalled recovery card.
    rerender(
      <CourseStageView
        projection={stalledState}
        sessionRunning={false}
        stalledGraceMs={3_000}
        onNudgeStalledCourse={onNudge}
        onAbortCourse={onAbort}
        t={tEn}
      />,
    )
    act(() => { vi.advanceTimersByTime(3_500) })
    expect(screen.getByTestId('course-stalled-card')).toBeTruthy()
    expect(screen.getByTestId('course-stalled-card').textContent).toContain('Tutor has not started beat 1 yet')

    await act(async () => {
      fireEvent.click(screen.getByTestId('course-stalled-continue-btn'))
    })
    expect(onNudge).toHaveBeenCalledOnce()

    // Abort button cancels the stalled course.
    rerender(
      <CourseStageView
        projection={stalledState}
        sessionRunning={false}
        stalledGraceMs={1_000}
        onNudgeStalledCourse={onNudge}
        onAbortCourse={onAbort}
        t={tEn}
      />,
    )
    act(() => { vi.advanceTimersByTime(1_500) })
    fireEvent.click(screen.getByTestId('course-stalled-abort-btn'))
    expect(onAbort).toHaveBeenCalledOnce()
  })
})

describe('Fix 6: Localized /course commandview', () => {
  it('renders /course outcomes in the active UI locale regardless of topic script', () => {
    const startedNode: CommandNode = {
      kind: 'command',
      seq: 5,
      time: 1000,
      commandId: 'cmd-1' as CommandNode['commandId'],
      name: 'course',
      args: ' --quick Linear Algebra',
      outcome: { kind: 'success', sourceEventSeq: 6, text: 'Starting interactive course: Linear Algebra' },
    }
    const { rerender } = render(<CourseCommandRow node={startedNode} t={tZh} />)
    expect(screen.getByTestId('course-command-row').textContent).toContain('正在开启互动课程：Linear Algebra')

    rerender(<CourseCommandRow node={startedNode} t={tEn} />)
    expect(screen.getByTestId('course-command-row').textContent).toContain('Starting interactive course: Linear Algebra')

    const activeNode: CommandNode = {
      ...startedNode,
      args: 'New Topic',
      outcome: { kind: 'success', text: 'A course is already active (teaching). Finish or end it before starting a new topic.' },
    }
    rerender(<CourseCommandRow node={activeNode} t={tZh} />)
    expect(screen.getByTestId('course-command-row').textContent).toContain('授课中')

    const bareNode: CommandNode = {
      ...startedNode,
      args: null,
      outcome: { kind: 'success', text: 'Opened interactive course stage.' },
    }
    rerender(<CourseCommandRow node={bareNode} t={tZh} />)
    expect(screen.getByTestId('course-command-row').textContent).toContain('已打开互动课程舞台')

    const runningNode: CommandNode = { ...startedNode, outcome: null }
    rerender(<CourseCommandRow node={runningNode} t={tEn} />)
    expect(screen.getByTestId('course-command-row').getAttribute('data-state')).toBe('running')

    const errorNode: CommandNode = { ...startedNode, outcome: { kind: 'error', text: 'Topic rejected' } }
    rerender(<CourseCommandRow node={errorNode} t={tEn} />)
    expect(screen.getByTestId('course-command-row').textContent).toContain('Topic rejected')
  })
})

describe('Fix 7: 1024px Split usability, <=2-row header, and 390px StarMap scroll', () => {
  it('enforces scrollable narrow split rows, <=2-row narrow header, layout options in More menu, and unclipped narrow StarMap', () => {
    const stageCss = readFileSync(
      resolve(process.cwd(), 'packages/experimental/course/src/client/stage/CourseStage.module.css'),
      'utf8',
    )
    expect(stageCss).toContain('@container (max-width: 760px)')
    expect(stageCss).toContain('minmax(min(320px, 70cqh), auto)')
    expect(stageCss).toContain('.modeTriggerLabel')
    expect(stageCss).toContain('.dynamicLayoutSplitHorizontal')
    expect(stageCss).not.toContain('flex: 1 0 100%;')

    const hubCss = readFileSync(
      resolve(process.cwd(), 'packages/experimental/course/src/client/hub/LearningHub.module.css'),
      'utf8',
    )
    expect(hubCss).toContain('min-height: 0;')
    expect(hubCss).toContain('overflow: visible;')

    // Layout choices remain reachable inside the More menu when inline SegmentedControl collapses.
    let dyn = transitionCourseState(createInitialCourseState(), { type: 'START_INSTANT_TEACHING', topic: 'Split' }).state
    dyn = transitionCourseState(dyn, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'm1', kind: 'canvas', title: 'M1', markdown: 'A' },
    }).state
    dyn = transitionCourseState(dyn, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'm2', kind: 'canvas', title: 'M2', markdown: 'B', keepExisting: true },
    }).state
    render(<CourseStageView projection={dyn} t={tEn} />)
    fireEvent.click(screen.getByTestId('course-more-menu-button'))
    fireEvent.click(screen.getByRole('menuitem', { name: en['stage.layoutGallery'] }))
    expect(screen.getByTestId('course-dynamic-stage').getAttribute('data-stage-layout')).toBe('gallery')
  })
})

describe('Fix 8: Security L4 document URI guard, M5 Co-Study disclosure, and CourseStageTab runnerUnavailable branch', () => {
  it('rejects parent-directory traversal and non-current-session dsh-resource URIs in resolveSafeDocumentResourceUri', () => {
    const sid = SessionId('sess-safe')
    expect(resolveSafeDocumentResourceUri(sid, 'notes/ch 1.md')).toBe(
      `dsh-resource://file/session/${encodeURIComponent(sid)}/notes/ch%201.md`,
    )
    expect(resolveSafeDocumentResourceUri(sid, `dsh-resource://file/session/${encodeURIComponent(sid)}/doc.pdf`)).toBe(
      `dsh-resource://file/session/${encodeURIComponent(sid)}/doc.pdf`,
    )
    expect(resolveSafeDocumentResourceUri(sid, '../etc/passwd')).toBeNull()
    expect(resolveSafeDocumentResourceUri(sid, 'notes/%2e%2e/secret.txt')).toBeNull()
    expect(resolveSafeDocumentResourceUri(sid, 'dsh-resource://file/session/other-sess/doc.pdf')).toBeNull()
    expect(resolveSafeDocumentResourceUri(sid, 'dsh-resource://file/doc.pdf')).toBeNull()
    expect(resolveSafeDocumentResourceUri(sid, 'javascript:alert(1)')).toBeNull()
    expect(resolveSafeDocumentResourceUri(sid, 'notes\\..\\secret')).toBeNull()
    expect(resolveSafeDocumentResourceUri(sid, '')).toBeNull()
  })

  it('requires explicit confirmation with safe defaults (allowsFork=false, ttl=120) and supports opt-in in Co-Study Share popover', async () => {
    const state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Co-Study',
    }).state
    const onShareCoStudy = vi.fn(async (opts?: { allowsFork: boolean; ttlMinutes: number }) => ({
      shareId: 'sh-1',
      link: 'https://live.example/s/sh-1',
      sessionId: 'sess-1',
      allowsFork: opts?.allowsFork ?? false,
      sessionMode: 'view' as const,
      online: true,
    }))
    render(
      <CourseStageView
        projection={state}
        coStudyStatus={{ available: true, activeShares: [] }}
        onShareCoStudy={onShareCoStudy}
        t={tEn}
      />,
    )

    fireEvent.click(screen.getByTestId('course-costudy-share-btn'))
    const dialog = screen.getByTestId('course-costudy-popover')
    expect(dialog.textContent).toContain('runLabCode')
    expect(screen.getByTestId<HTMLInputElement>('course-costudy-allows-fork').checked).toBe(false)
    expect(screen.getByTestId<HTMLSelectElement>('course-costudy-ttl').value).toBe('120')

    // Escape dismisses popover without creating a share.
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByTestId('course-costudy-popover')).toBeNull()
    expect(onShareCoStudy).not.toHaveBeenCalled()

    // Reopen, opt in to fork + select 60m TTL, and confirm.
    fireEvent.click(screen.getByTestId('course-costudy-share-btn'))
    fireEvent.click(screen.getByTestId('course-costudy-allows-fork'))
    fireEvent.change(screen.getByTestId('course-costudy-ttl'), { target: { value: '60' } })
    fireEvent.click(screen.getByTestId('course-costudy-confirm'))
    await waitFor(() => {
      expect(onShareCoStudy).toHaveBeenCalledExactlyOnceWith({ allowsFork: true, ttlMinutes: 60 })
    })
  })

  it('surfaces localized runnerUnavailable stderr in CourseStageTab when host runLabCode returns unavailable', async () => {
    const labState = transitionCourseState(
      transitionCourseState(createInitialCourseState(), { type: 'START_INSTANT_TEACHING', topic: 'Python' }).state,
      {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: {
          beatId: 'b1',
          moduleId: 'lab-py',
          kind: 'lab',
          title: 'Python Lab',
          filePath: 'main.py',
          language: 'python',
          content: 'print(1)',
          labMode: 'editable',
          runnable: true,
        },
      },
    ).state

    const actions: CourseStageRemoteActions = {
      startCourse: vi.fn(),
      abortCourse: vi.fn(),
      raiseHand: vi.fn(),
      resumeFromQa: vi.fn(),
      submitCheckpoint: vi.fn(),
      skipCheckpoint: vi.fn(),
      runLabCode: vi.fn(async () => ({
        ok: true as const,
        value: {
          runner: 'unavailable' as const,
          runOutput: { stdout: '', stderr: '', exit_code: 0 },
        },
      })),
    }

    const tabProps = {
      sessionId: SessionId('s-lab'),
      useProjection: () => labState,
      useSession: (sel: (s: { running: boolean }) => boolean) => sel({ running: false }),
      useSessions: (sel: (l: { byId: Record<string, { running: boolean }> }) => boolean | undefined) => sel({ byId: {} }),
      useTheme: () => ({ id: 'light', dark: false, highContrast: false }),
      useTabInfo: () => undefined,
      SessionProvider: ({ children }: { children: unknown }) => children,
      renderSlot: () => null,
      courseActions: actions,
      t: tEn,
    } as never as CourseStageTabProps

    render(createElement(CourseStageTab, tabProps))
    fireEvent.click(screen.getByTestId('course-lab-run'))
    await waitFor(() => {
      expect(screen.getByText(en['code.runnerUnavailable'])).toBeTruthy()
    })
  })
})
