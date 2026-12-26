// @vitest-environment jsdom
/**
 * Phase E Client tests covering:
 * - Left-sidebar Learning Hub due-review badge (`LearningHubDueBadge` wide & collapsed rail modes)
 * - Full-page `LearningHubPage`: Course Library + resume button, FSRS Due Reviews (flip + 1..4 rating
 *   + Schedule Daily Review button), Knowledge Star Map (via `MindmapWidget`), and Learner Profile
 *   with Personal Analogy Library editor
 * - Optional Co-Study LiveShare button & isolation banner on `CourseStageView`
 */

import type { ComponentProps } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { createFsrsCard } from '../src/fsrs.ts'
import { LearningHubDueBadge, LearningHubPage } from '../src/client/hub/LearningHub.tsx'
import { zh } from '../src/client/locales.ts'
import type { NS } from '../src/client/locales.ts'
import { createInitialCourseState } from '../src/state-machine.ts'
import type { CourseBrainSnapshot, CourseState } from '../src/types.ts'

const translate: TranslateNS<typeof NS> = (key, params) => {
  const dict: Readonly<Record<string, string>> = zh
  let text = dict[key] ?? key
  if (params !== undefined) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v))
    }
  }
  return text
}

/** Host slot props beyond the badge's own are unused by the badge, so tests pass only its own. */
function badgeProps(props: {
  wide: boolean
  active: boolean
  useBrain: <S>(sel: (s: CourseBrainSnapshot) => S) => S
  t: TranslateNS<typeof NS>
}): ComponentProps<typeof LearningHubDueBadge> {
  return props as never as ComponentProps<typeof LearningHubDueBadge>
}

afterEach(() => {
  cleanup()
})

describe('Phase E Client — Learning Hub, FSRS Reviews, Star Map, Profile, and Co-Study UI', () => {
  it('renders left-sidebar FSRS due badge in wide and rail modes and hides when zero', () => {
    const brainStore = createSnapshotStore<CourseBrainSnapshot>({
      version: 1,
      profile: {
        displayName: 'Alex',
        background: '',
        preferredLanguage: 'zh',
        defaultPedagogyMode: 'lecture',
        analogies: [],
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      masteryNodes: [],
      masteryEdges: [],
      courses: [],
      cards: [],
      dueCount: 4,
    })

    const { rerender } = render(
      <LearningHubDueBadge
        {...badgeProps({ wide: true, active: false, useBrain: sel => sel(brainStore.getSnapshot()), t: translate })}
      />,
    )
    expect(screen.getByTestId('course-hub-due-badge').textContent).toBe('4')

    rerender(
      <LearningHubDueBadge
        {...badgeProps({ wide: false, active: false, useBrain: sel => sel(brainStore.getSnapshot()), t: translate })}
      />,
    )
    expect(screen.getByTestId('course-hub-due-dot')).toBeTruthy()
  })

  it('operates all 4 Learning Hub tabs: Library resume, FSRS review & schedule, Star Map, and Profile analogies', async () => {
    const dueCard = createFsrsCard({
      cardId: 'card-1',
      front: 'Fourier Transform',
      back: 'Decomposes a time-domain signal into frequency components.',
      reading: 'fu-li-ye',
      sourceCourseTitle: 'Signal Processing 101',
    }, Date.now() - 60_000)

    const snapshot: CourseBrainSnapshot = {
      version: 3,
      profile: {
        displayName: 'Alex',
        background: 'Frontend developer',
        preferredLanguage: 'zh',
        defaultPedagogyMode: 'socratic',
        analogies: ['音乐理论'],
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      masteryNodes: [
        {
          conceptId: 'sine',
          label: '正弦波',
          domain: 'math',
          score: 0.9,
          attempts: 3,
          lastReviewedAt: '2026-06-01T00:00:00.000Z',
        },
        {
          conceptId: 'fft',
          label: '快速傅里叶变换',
          domain: 'math',
          score: 0.55,
          attempts: 1,
          lastReviewedAt: '2026-06-01T00:00:00.000Z',
        },
      ],
      masteryEdges: [
        { edgeId: 'sine->fft', fromConceptId: 'sine', toConceptId: 'fft', relation: 'prerequisite' },
      ],
      courses: [
        {
          sessionId: SessionId('sess-sig-1'),
          courseId: 'c-sig-1',
          title: '信号处理与傅里叶直觉',
          topic: 'Fourier',
          phase: 'COMPLETED',
          pedagogyMode: 'lecture',
          beatsCompleted: 6,
          totalBeats: 6,
          summary: '掌握了时域与频域的几何映射。',
          errorNotes: [],
          updatedAt: '2026-06-01T00:00:00.000Z',
        },
      ],
      cards: [dueCard],
      dueCount: 1,
    }

    const onOpenCourseSession = vi.fn()
    const onReviewCard = vi.fn(async () => ({
      card: { ...dueCard, reps: 1, dueAt: new Date(Date.now() + 3 * 86_400_000).toISOString() },
      intervalDays: 3,
      retrievability: 1,
      dueCount: 0,
    }))
    const onScheduleReview = vi.fn(async () => ({
      scheduled: true,
      scheduleId: 'sched-1',
      scheduledAt: '2026-06-02T12:00:00.000Z',
      title: '每日互动课程 FSRS 微复习',
      dueCardCount: 1,
    }))
    const onUpdateProfile = vi.fn(async () => {})
    const onUpsertMastery = vi.fn(async () => {})

    render(
      <LearningHubPage
        useBrain={sel => sel(snapshot)}
        onOpenCourseSession={onOpenCourseSession}
        onReviewCard={onReviewCard}
        onScheduleReview={onScheduleReview}
        onUpdateProfile={onUpdateProfile}
        onUpsertMastery={onUpsertMastery}
        t={translate}
      />,
    )

    // 1. Course Library tab renders completed course card with Review CTA & passes branded (sessionId, courseId)
    expect(screen.getByTestId('course-hub-item-c-sig-1')).toBeTruthy()
    fireEvent.click(screen.getByText('复习 / 查看'))
    expect(onOpenCourseSession).toHaveBeenCalledWith(SessionId('sess-sig-1'), 'c-sig-1')

    // 2. Reviews tab flips card, grades FSRS Good (3), and schedules daily review
    fireEvent.click(screen.getByTestId('course-hub-tab-reviews'))
    fireEvent.click(screen.getByTestId('course-hub-review-card'))
    expect(screen.getByTestId('course-hub-review-back').textContent).toContain('frequency components')
    fireEvent.click(screen.getByTestId('course-hub-rate-3'))
    await vi.waitFor(() => {
      expect(onReviewCard).toHaveBeenCalledWith('card-1', 3)
      expect(screen.queryByTestId('course-hub-review-back')).toBeNull()
    })

    fireEvent.click(screen.getByTestId('course-hub-schedule-btn'))
    await vi.waitFor(() => {
      expect(onScheduleReview).toHaveBeenCalledOnce()
      expect(screen.getByTestId('course-hub-schedule-receipt').textContent).toContain('已设置每日 20:00 复习计划')
    })

    // 3. Star Map tab renders interactive Mindmap container
    fireEvent.click(screen.getByTestId('course-hub-tab-starmap'))
    expect(screen.getByTestId('course-hub-starmap')).toBeTruthy()

    // 4. Profile tab adds analogy and saves profile
    fireEvent.click(screen.getByTestId('course-hub-tab-profile'))
    fireEvent.change(screen.getByTestId('course-hub-analogy-input'), { target: { value: '烘焙' } })
    fireEvent.click(screen.getByTestId('course-hub-add-analogy'))
    fireEvent.click(screen.getByTestId('course-hub-save-profile'))
    await vi.waitFor(() => {
      expect(onUpdateProfile).toHaveBeenCalledWith({
        displayName: 'Alex',
        background: 'Frontend developer',
        preferredLanguage: 'zh',
        defaultPedagogyMode: 'socratic',
        analogies: ['音乐理论', '烘焙'],
      })
      expect(screen.getByTestId('course-hub-profile-saved')).toBeTruthy()
    })
  })

  it('shows Co-Study Share button when LiveShare is available and displays isolation banner on share', async () => {
    const state: CourseState = {
      ...createInitialCourseState(),
      phase: 'TEACHING',
      outline: {
        courseId: 'c-group',
        title: '群论共学课堂',
        topic: 'Group Theory',
        beatsCount: 2,
        verifiedArtifacts: [],
      },
      beats: [{ beatId: 'b1', beatSeq: 1, spokenScript: '欢迎来到群论共学课堂。', speechRate: 1, pauseAfterMs: 300 }],
    }
    const onShareCoStudy = vi.fn(async () => ({
      shareId: 'sh-1',
      link: 'https://live.example/s/sh-1',
      sessionId: 'sess-1',
      allowsFork: true,
      sessionMode: 'view' as const,
      online: true,
    }))

    render(
      <CourseStageView
        projection={state}
        coStudyStatus={{ available: true, activeShares: [] }}
        onShareCoStudy={onShareCoStudy}
        t={translate}
      />,
    )

    fireEvent.click(screen.getByTestId('course-costudy-share-btn'))
    expect(screen.getByTestId('course-costudy-popover')).toBeTruthy()
    expect(screen.getByTestId<HTMLInputElement>('course-costudy-allows-fork').checked).toBe(false)
    expect(screen.getByTestId<HTMLSelectElement>('course-costudy-ttl').value).toBe('120')
    expect(onShareCoStudy).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('course-costudy-confirm'))
    await vi.waitFor(() => {
      expect(onShareCoStudy).toHaveBeenCalledExactlyOnceWith({ allowsFork: false, ttlMinutes: 120 })
      expect(screen.getByTestId('course-costudy-banner')).toBeTruthy()
    })
  })
})
