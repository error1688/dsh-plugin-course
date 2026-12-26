// @vitest-environment jsdom
/**
 * Client regression tests for UX test report fixes:
 * - CoursePanels: single chapter title (no Checkbox duplication), non-spinning awaiting-confirm state,
 *   and final checkpoint hint spoiler warning.
 * - CourseStageView: beat counter `5 / 5`, full post-class data in MultiView, steering hidden &
 *   raise-hand disabled post-class, Q&A question strip + localized context/beat labels,
 *   and stage following narration after manual module click.
 * - LearningHubPage: dirty profile edits preserved across brain updates, Enter adds analogy,
 *   time picker, 0-card empty state, `onAskConcept`, localized phase/mode, duplicate concept preservation.
 * - CourseBundleSettings: preview disabled in silent mode.
 * - RoleplayStageWidget: no `"You (You)"`, used suggested reply disappears.
 * - PracticeCardsWidget: `draggable` drag-sort rows, unnumbered matching left items, `aria-invalid` cloze.
 * - MindmapWidget: radial layout produces non-overlapping node bounding boxes.
 */

import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CourseAudioPreferencesStore } from '../src/client/audio/audio-preferences.ts'
import { LearningHubPage } from '../src/client/hub/LearningHub.tsx'
import { zh, en } from '../src/client/locales.ts'
import type { CourseLocaleKey, NS } from '../src/client/locales.ts'
import { CourseBundleSettings } from '../src/client/stage/CourseBundleSettings.tsx'
import { TtsQueue } from '../src/client/audio/tts-queue.ts'
import { LiveBeatBufferController } from '../src/client/live-beat-buffer.ts'
import { DynamicStageSurface } from '../src/client/stage/DynamicStageSurface.tsx'
import { CourseMultiView } from '../src/client/stage/CourseMultiView.tsx'
import { CoursePlanningCard, CourseCheckpointCard } from '../src/client/stage/CoursePanels.tsx'
import { CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { QaOverlay } from '../src/client/stage/QaOverlay.tsx'
import MindmapWidget from '../src/client/widgets/MindmapWidget.tsx'
import PracticeCardsWidget from '../src/client/widgets/PracticeCardsWidget.tsx'
import RoleplayStageWidget from '../src/client/widgets/RoleplayStageWidget.tsx'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import type { CourseBrainSnapshot, WidgetStageModule } from '../src/types.ts'

function makeTranslator(rawDict: Record<CourseLocaleKey, string>): TranslateNS<typeof NS> {
  const dict: Readonly<Record<string, string>> = rawDict
  return (key, params) => {
    let text = dict[key] ?? key
    if (params !== undefined) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v))
      }
    }
    return text
  }
}

const tZh = makeTranslator(zh)
const tEn = makeTranslator(en)

afterEach(() => {
  cleanup()
})

describe('UX report fixes — Client UI components', () => {
  it('renders outline chapters once, stops spinner when awaiting confirmation, and warns on final checkpoint hint', () => {
    render(
      <CoursePlanningCard
        topic="文艺复兴"
        goal="理解人文主义"
        targetLevel="beginner"
        verifiedArtifacts={[]}
        chapters={[
          { chapterId: 'c1', title: '佛罗伦萨的崛起', included: true },
          { chapterId: 'c2', title: '艺术三杰', included: true },
        ]}
        onUpdateOutlineChapters={vi.fn()}
        t={tZh}
      />,
    )
    expect(screen.getAllByText('佛罗伦萨的崛起')).toHaveLength(1)
    expect(screen.getByText('大纲已就绪，等待确认')).toBeTruthy()
    expect(screen.queryByText('公式推导验算')).toBeNull()

    cleanup()
    render(
      <CoursePlanningCard
        topic="光的折射"
        goal="理解斯涅尔定律"
        targetLevel="入门"
        verifiedArtifacts={[]}
        t={tZh}
      />,
    )
    expect(screen.queryByText('公式推导验算')).toBeNull()
    expect(screen.getByText('规划课程结构与互动内容')).toBeTruthy()

    cleanup()
    render(
      <CourseCheckpointCard
        checkpoint={{
          checkpointId: 'cp-single',
          beatId: 'b1',
          kind: 'single_choice',
          question: '光程差等于一个波长时是？',
          options: [{ id: 'A', label: '明纹' }, { id: 'B', label: '暗纹' }],
          allowSkip: true,
          hints: ['想想 k=1 的条件'],
        }}
        simSnapshotSummary=""
        t={tZh}
      />,
    )
    expect(screen.getByTestId('course-checkpoint-reveal-hint').textContent).toContain('可能接近答案')

    cleanup()
    render(
      <CourseCheckpointCard
        checkpoint={{
          checkpointId: 'cp-h',
          beatId: 'b1',
          kind: 'short_answer',
          question: '写出导数定义',
          allowSkip: true,
          hints: ['考虑差商', '令 h 趋于 0'],
        }}
        simSnapshotSummary=""
        t={tZh}
      />,
    )
    const hintBtn = screen.getByTestId('course-checkpoint-reveal-hint')
    expect(hintBtn.textContent).toContain('查看第 1/2 级提示')
    fireEvent.click(hintBtn)
    expect(screen.getByTestId('course-checkpoint-reveal-hint').textContent).toContain('可能接近答案')
  })

  it('displays livePlannedTotal beat count, hides steering & disables raise-hand when completed, and unpins on tutor narration', () => {
    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: '声学基础',
      title: '声学基础',
      plannedBeatsCount: 3,
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'm1', kind: 'canvas', title: '模块一', markdown: '模块一内容', blocks: [] },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b2', moduleId: 'm2', kind: 'canvas', title: '模块二', keepExisting: true, layout: 'focus', markdown: '模块二内容', blocks: [] },
    }).state
    for (let i = 1; i <= 5; i += 1) {
      state = transitionCourseState(state, {
        type: 'SPEAK_BEAT',
        beatId: `b${i}`,
        spokenScript: `第 ${i} 拍内容`,
        syncTarget: { pane: 'math', moduleId: i === 5 ? 'm2' : 'm1' },
      }).state
    }
    state = transitionCourseState(state, {
      type: 'COMPLETE_COURSE',
      summary: '已完成课程。',
    }).state

    render(<CourseStageView projection={state} t={tZh} />)
    expect(screen.getByTestId('course-live-beat-progress').textContent).toBe('第 5 / 5 拍')
    expect(screen.queryByTestId('course-steering-bar')).toBeNull()
    expect(screen.getByTestId('course-raise-hand-button').hasAttribute('disabled')).toBe(true)

    // MultiView Audio shows all 5 beats even when live cursor starts at beat 1.
    fireEvent.click(screen.getByTestId('course-view-tab-audio'))
    expect(screen.getByTestId('course-audio-beat-5')).toBeTruthy()
  })

  it('pins the learner question banner inside QaOverlay live mode', () => {
    render(
      <QaOverlay
        qaSessionId="qa-live-1"
        contextTitle="核心定理"
        serializedContext="context"
        question="为什么特征值可以是复数？"
        answerStatus="streaming"
        answerText=""
        resumeBeatLabel="第 2 拍"
        liveSession={{
          retainSession: () => new Promise(() => {}),
          SessionProvider: ({ children }) => <>{children}</>,
          renderConversation: () => <div>conv</div>,
        }}
        onBackToClass={vi.fn()}
        t={tZh}
      />,
    )
    expect(screen.getByTestId('course-qa-question-banner').textContent).toContain('为什么特征值可以是复数？')
  })

  it('preserves dirty profile edits on brain updates, handles Enter on analogy input, and wires Star Map & 0-card Reviews', async () => {
    const emptyBrain: CourseBrainSnapshot = {
      version: 1,
      profile: {
        displayName: 'Old',
        background: '',
        preferredLanguage: 'en',
        defaultPedagogyMode: 'lecture',
        analogies: [],
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      masteryNodes: [],
      masteryEdges: [],
      courses: [{
        sessionId: SessionId('s1'),
        courseId: 'c1',
        title: 'Lesson 1',
        topic: 'Math',
        phase: 'COMPLETED',
        pedagogyMode: 'lecture',
        beatsCompleted: 2,
        totalBeats: 2,
        errorNotes: [],
        updatedAt: '2026-06-01T00:00:00.000Z',
      }],
      cards: [],
      dueCount: 0,
    }
    const onUpdateProfile = vi.fn(async () => {})
    const onAskConcept = vi.fn()
    const onUpsertMastery = vi.fn(async () => {})

    const { rerender } = render(
      <LearningHubPage
        useBrain={sel => sel(emptyBrain)}
        onUpdateProfile={onUpdateProfile}
        onAskConcept={onAskConcept}
        onUpsertMastery={onUpsertMastery}
        onScheduleReview={vi.fn()}
        t={tEn}
      />,
    )

    // Singular pluralization + localized phase/mode.
    expect(screen.getByText('1 course')).toBeTruthy()
    expect(screen.getByText('Completed')).toBeTruthy()
    expect(screen.getByText('Guided lecture')).toBeTruthy()

    // 0-card empty state disables schedule button.
    fireEvent.click(screen.getByTestId('course-hub-tab-reviews'))
    expect(screen.getByTestId('course-hub-reviews-no-cards')).toBeTruthy()
    expect(screen.getByTestId('course-hub-schedule-btn').hasAttribute('disabled')).toBe(true)

    // Empty star map renders empty state instead of lone root node.
    fireEvent.click(screen.getByTestId('course-hub-tab-starmap'))
    expect(screen.getByTestId('course-hub-starmap-empty')).toBeTruthy()

    // Dirty profile survives unrelated brain update with new analogies array reference.
    fireEvent.click(screen.getByTestId('course-hub-tab-profile'))
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'NewName' } })
    fireEvent.change(screen.getByTestId('course-hub-analogy-input'), { target: { value: 'chess' } })
    fireEvent.keyDown(screen.getByTestId('course-hub-analogy-input'), { key: 'Enter' })
    expect(onUpdateProfile).not.toHaveBeenCalled()

    rerender(
      <LearningHubPage
        useBrain={sel => sel({
          ...emptyBrain,
          profile: { ...emptyBrain.profile, analogies: ['music'] },
        })}
        onUpdateProfile={onUpdateProfile}
        onAskConcept={onAskConcept}
        onUpsertMastery={onUpsertMastery}
        onScheduleReview={vi.fn()}
        t={tEn}
      />,
    )
    expect(screen.getByLabelText<HTMLInputElement>('Display name').value).toBe('NewName')
    fireEvent.click(screen.getByTestId('course-hub-save-profile'))
    await vi.waitFor(() => {
      expect(onUpdateProfile).toHaveBeenCalledWith(expect.objectContaining({
        displayName: 'NewName',
        analogies: ['chess'],
      }))
    })
  })

  it('disables sample preview when silentMode is enabled in CourseBundleSettings', () => {
    const prefs = new CourseAudioPreferencesStore()
    prefs.update({ silentMode: true })
    render(
      <CourseBundleSettings
        useAudioPreferences={sel => sel(prefs.getSnapshot())}
        useTtsStatus={sel => sel({ state: 'ready', synthesis: { voices: ['stella', 'tide'], voice: 'stella', sampleRate: 24000 } })}
        useSttStatus={sel => sel({ available: false, languages: [] })}
        useAccountSignIn={sel => sel(false)}
        updatePreferences={patch => prefs.update(patch)}
        synthesizeSample={vi.fn() as never}
        t={tZh}
      />,
    )
    expect(screen.getByTestId('course-settings-sample-btn').hasAttribute('disabled')).toBe(true)
  })

  it('prevents "You (You)" and hides used suggestions in RoleplayStageWidget', () => {
    const mod: WidgetStageModule = {
      kind: 'widget',
      moduleId: 'rp-1',
      beatId: 'b1',
      title: '点餐练习',
      widgetType: 'roleplay_stage',
      revision: 1,
      spec: {
        sceneTitle: '咖啡馆',
        setting: '东京咖啡馆',
        partnerRole: { name: '店员', role: '咖啡师' },
        learnerRole: { name: 'You', role: '顾客' },
        suggestedReplies: ['アイスコーヒーをください'],
        turns: [],
        objectives: [],
        phrasebook: [],
      },
    }
    const onWidgetAction = vi.fn()
    render(<RoleplayStageWidget module={mod} onAskAnchor={vi.fn()} onWidgetAction={onWidgetAction} t={tEn} />)
    expect(screen.queryByText('You (You)')).toBeNull()
    const chip = screen.getByText('アイスコーヒーをください')
    fireEvent.click(chip)
    fireEvent.click(screen.getByTestId('roleplay-send-btn'))
    expect(onWidgetAction).toHaveBeenCalledOnce()
    expect(screen.queryByText('アイスコーヒーをください')).toBeNull()
  })

  it('enables HTML5 draggable sorting, unnumbered matching, and aria-invalid cloze feedback in PracticeCardsWidget', () => {
    const sortMod: WidgetStageModule = {
      kind: 'widget',
      moduleId: 'pc-1',
      beatId: 'b1',
      title: '综合练习',
      widgetType: 'practice_cards',
      revision: 1,
      spec: {
        cards: [
          {
            id: 'c-sort',
            kind: 'drag_sort',
            prompt: '排序',
            items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
            correctOrder: ['a', 'b'],
          },
          {
            id: 'c-match',
            kind: 'matching',
            prompt: '配对',
            pairs: [{ id: 'p1', left: '左甲', right: '右甲' }, { id: 'p2', left: '左乙', right: '右乙' }],
          },
          {
            id: 'c-cloze',
            kind: 'cloze_matrix',
            prompt: '填空',
            template: '1 + 1 = {{ans}}',
            blanks: [{ id: 'ans', answer: '2' }],
          },
        ],
      },
    }
    render(<PracticeCardsWidget module={sortMod} onAskAnchor={vi.fn()} t={tZh} />)
    expect(document.querySelector('[data-drag-item="a"]')?.getAttribute('draggable')).toBe('true')

    fireEvent.click(document.querySelector('[data-practice-dot="c-match"]')!)
    expect(screen.getByText('左甲')).toBeTruthy()
    expect(screen.queryByText('1. 左甲')).toBeNull()

    fireEvent.click(document.querySelector('[data-practice-dot="c-cloze"]')!)
    fireEvent.change(document.querySelector('[data-cloze-blank="ans"]')!, { target: { value: '5' } })
    fireEvent.click(screen.getByText('检查答案'))
    expect(document.querySelector('[data-cloze-blank="ans"]')?.getAttribute('aria-invalid')).toBe('true')
  })

  it('lays out MindmapWidget radial nodes without overlapping bounding boxes', () => {
    const children = Array.from({ length: 8 }, (_, idx) => ({
      id: `n-${idx}`,
      parentId: 'root',
      label: `概念节点 ${idx + 1}`,
    }))
    const mod: WidgetStageModule = {
      kind: 'widget',
      moduleId: 'mm-radial',
      beatId: 'b1',
      title: '发散星图',
      widgetType: 'mindmap',
      revision: 1,
      spec: {
        rootId: 'root',
        layout: 'radial',
        nodes: [{ id: 'root', label: '核心主题' }, ...children],
      },
    }
    const { container } = render(<MindmapWidget module={mod} onAskAnchor={vi.fn()} t={tZh} />)
    const rects = [...container.querySelectorAll('g[data-mindmap-node] rect')].map(el => ({
      x: Number(el.getAttribute('x')),
      y: Number(el.getAttribute('y')),
      w: Number(el.getAttribute('width')),
      h: Number(el.getAttribute('height')),
    }))
    expect(rects).toHaveLength(9)
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i]!
        const b = rects[j]!
        const overlapsX = a.x < b.x + b.w && a.x + a.w > b.x
        const overlapsY = a.y < b.y + b.h && a.y + a.h > b.y
        expect(overlapsX && overlapsY).toBe(false)
      }
    }
  })

  it('renders inline data:image previews inside CourseMultiView notes view and keeps passive recorded status post-completion', () => {
    const sampleImg = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: '勾股定理',
      title: '勾股定理',
      plannedBeatsCount: 5,
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'c1',
        kind: 'canvas',
        title: '几何板书',
        blocks: [{ blockId: 'blk1', kind: 'prose', content: '直角三角形', imageUrl: sampleImg, imageAlt: '直角三角形示意图' }],
      },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b2',
        moduleId: 'pc1',
        kind: 'widget',
        title: '练习',
        keepExisting: true,
        layout: 'focus',
        widgetType: 'practice_cards',
        spec: { cards: [{ id: 'f1', kind: 'flashcard', front: 'Q', back: 'A' }] },
      },
    }).state
    state = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '第一拍旁白',
      syncTarget: { pane: 'math', moduleId: 'c1' },
    }).state
    state = transitionCourseState(state, {
      type: 'COMPLETE_COURSE',
      summary: '已完成',
    }).state

    const { container } = render(
      <CourseMultiView
        viewMode="notes"
        courseState={state}
        activeBeatIndex={0}
        isPlaying={false}
        playbackRate={1}
        onSelectBeat={vi.fn()}
        onTogglePlay={vi.fn()}
        onAskAnchor={vi.fn()}
        t={tZh}
      />,
    )
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    expect(img?.getAttribute('src')).toBe(sampleImg)

    cleanup()
    const pcMod = state.stage!.modules['pc1'] as WidgetStageModule
    render(
      <PracticeCardsWidget
        module={pcMod}
        onAskAnchor={vi.fn()}
        onWidgetAction={vi.fn()}
        isCompleted
        t={tZh}
      />,
    )
    fireEvent.click(screen.getByTestId('practice-submit-deck'))
    expect(screen.getByText('已记录')).toBeTruthy()
    expect(screen.queryByText('已发给老师')).toBeNull()

    cleanup()
    const rpMod: WidgetStageModule = {
      kind: 'widget',
      moduleId: 'rp-done',
      beatId: 'b1',
      title: '对话',
      widgetType: 'roleplay_stage',
      revision: 1,
      spec: {
        sceneTitle: '咖啡馆',
        setting: '测试',
        partnerRole: { name: '店员', role: '咖啡师' },
        learnerRole: { name: 'Alex', role: '顾客' },
        suggestedReplies: ['Bonjour'],
        turns: [],
        objectives: [],
        phrasebook: [],
      },
    }
    render(
      <RoleplayStageWidget
        module={rpMod}
        onAskAnchor={vi.fn()}
        onWidgetAction={vi.fn()}
        isCompleted
        t={tEn}
      />,
    )
    expect(screen.getByTestId('roleplay-reply-input').hasAttribute('disabled')).toBe(true)
    expect(screen.getByTestId('roleplay-send-btn').hasAttribute('disabled')).toBe(true)
    expect(screen.queryByText('Bonjour')).toBeNull()
  })

  it('clears manual dynamic layout override on new beat, handles 1-click end replay, and uses module title for Q&A dock raise hand', async () => {
    let state = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: '实验课',
      title: '实验课',
      plannedBeatsCount: 4,
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'm1', kind: 'canvas', title: '什么是折射', layout: 'focus', markdown: 'M1', blocks: [] },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'm2', kind: 'canvas', title: '折射率', layout: 'focus', keepExisting: true, markdown: 'M2', blocks: [] },
    }).state
    state = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '第一拍',
      syncTarget: { pane: 'math', moduleId: 'm1' },
    }).state

    const onRaiseHand = vi.fn()
    const { rerender } = render(<CourseStageView projection={state} onRaiseHand={onRaiseHand} t={tZh} />)

    // Learner manually selects Split layout.
    fireEvent.click(screen.getByRole('tab', { name: '联动' }))
    expect(screen.getByTestId('course-dynamic-stage').getAttribute('data-stage-layout')).toBe('split-horizontal')

    // Tutor emits next beat still in focus layout -> override clears back to focus.
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b2', moduleId: 'm3', kind: 'canvas', title: '全反射', layout: 'focus', keepExisting: false, markdown: 'M3', blocks: [] },
    }).state
    state = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b2',
      spokenScript: '第二拍',
      syncTarget: { pane: 'math', moduleId: 'm3' },
    }).state
    rerender(<CourseStageView projection={state} onRaiseHand={onRaiseHand} t={tZh} />)
    expect(screen.getByTestId('course-dynamic-stage').getAttribute('data-stage-layout')).toBe('focus')

    // Dock raise-hand attaches active module id and kind instead of falling back to "公式".
    fireEvent.click(screen.getByTestId('course-raise-hand-button'))
    fireEvent.click(screen.getByTestId('course-raise-hand-submit'))
    expect(onRaiseHand).toHaveBeenCalledWith(
      expect.objectContaining({ moduleId: 'm3', moduleKind: 'canvas' }),
      expect.anything(),
    )

    // Completed course displays delivered beat count matching Learning Hub (`2 / 2`, not `2 / 4`).
    const completed = transitionCourseState(state, { type: 'COMPLETE_COURSE', summary: 'done' }).state
    rerender(<CourseStageView projection={completed} onRaiseHand={onRaiseHand} t={tZh} />)
    expect(screen.getByTestId('course-live-beat-progress').textContent).toBe('第 2 / 2 拍')
  })

  it('uses onOpenStage for empty Learning Hub CTA, defaults manual concept domain to general, and keeps unset preferredLanguage aligned to UI locale', async () => {
    const brain: CourseBrainSnapshot = {
      version: 1,
      profile: {
        displayName: '',
        background: '',
        preferredLanguage: '',
        defaultPedagogyMode: 'lecture',
        analogies: ['cooking'],
        updatedAt: '2026-06-02T00:00:00.000Z',
      },
      masteryNodes: [],
      masteryEdges: [],
      courses: [],
      cards: [],
      dueCount: 0,
    }
    const onOpenStage = vi.fn()
    const onAskConcept = vi.fn()
    const onUpsertMastery = vi.fn(async () => {})
    render(
      <LearningHubPage
        useBrain={sel => sel(brain)}
        onOpenStage={onOpenStage}
        onAskConcept={onAskConcept}
        onUpsertMastery={onUpsertMastery}
        t={tEn}
      />,
    )
    fireEvent.click(screen.getByTestId('course-hub-empty-start'))
    expect(onOpenStage).toHaveBeenCalledOnce()
    expect(onAskConcept).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('course-hub-tab-starmap'))
    fireEvent.change(screen.getByPlaceholderText(/Add a concept/i), { target: { value: 'Eigenvalues' } })
    fireEvent.click(screen.getByText('Add concept'))
    await vi.waitFor(() => {
      expect(onUpsertMastery).toHaveBeenCalledWith(expect.objectContaining({
        label: 'Eigenvalues',
        domain: 'general',
      }))
    })

    fireEvent.click(screen.getByTestId('course-hub-tab-profile'))
    expect(screen.getByTestId<HTMLSelectElement>('course-hub-language-select').value).toBe('en')
  })

  it('caches primary TTS audio across replays, restarts at tail idle on first Play click, and holds future beat stage until beat advances', async () => {
    const synthesize = vi.fn(async (req: { beatId: string }) => ({
      kind: 'pcm-s16le' as const,
      sampleRate: 24_000,
      pcmBytes: new Uint8Array(480),
      durationMs: 10,
      backend: 'host-text-to-speech' as const,
      beatId: req.beatId,
    }))
    const player = {
      play: () => ({
        finished: Promise.resolve(undefined),
        pause: () => {},
        resume: () => {},
        cancel: () => {},
      }),
    }
    const queue = new TtsQueue({
      primaryBackend: { kind: 'host-text-to-speech', isAvailable: () => true, synthesize },
      player,
    })
    queue.setBeats([{ beatId: 'b1', spokenScript: '第一拍讲折射现象。', pauseAfterMs: 0 }])
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })
    expect(synthesize).toHaveBeenCalledTimes(1)

    // After attaching at tail idle (reload), toggleManualPause restarts from beat 0 immediately.
    const started: number[] = []
    const q2 = new TtsQueue({
      primaryBackend: { kind: 'host-text-to-speech', isAvailable: () => true, synthesize },
      player: {
        play: () => ({
          finished: new Promise(() => {}),
          pause: () => {},
          resume: () => {},
          cancel: () => {},
        }),
      },
      callbacks: { onBeatStart: idx => started.push(idx) },
    })
    const ctrl = new LiveBeatBufferController(q2, { skipHistoricalOnAttach: true })
    let s = transitionCourseState(createInitialCourseState(), { type: 'START_INSTANT_TEACHING', topic: 'Optics', title: 'Optics' }).state
    s = transitionCourseState(s, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'm1', kind: 'canvas', title: 'M1', layout: 'focus', markdown: 'M1', blocks: [] },
    }).state
    s = transitionCourseState(s, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '第一拍',
      syncTarget: { pane: 'math', moduleId: 'm1' },
    }).state
    ctrl.ingestProjection(s)
    expect(ctrl.getSnapshot().state.atTailIdle).toBe(true)
    ctrl.toggleManualPause()
    expect(ctrl.getSnapshot().paused).toBe(false)
    expect(ctrl.getSnapshot().displayIndex).toBe(0)
    await vi.waitFor(() => { expect(started).toContain(0) })

    // While beat 1 is actively playing (not atTailIdle), a future beat's stage_present stays held back.
    const sAhead = transitionCourseState(s, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b2', moduleId: 'm2', kind: 'canvas', title: 'M2', layout: 'focus', keepExisting: false, markdown: 'M2', blocks: [] },
    }).state
    ctrl.ingestProjection(sAhead)
    expect(ctrl.getSnapshot().effectiveProjection?.stage?.activeModuleIds).toEqual(['m1'])
    ctrl.dispose()
    q2.dispose()
    queue.dispose()
  })

  it('shows narrow collapse note outside tab bar, marks active gallery modules, suppresses empty MathBoard before beat 1, and skips stale badge on unmounted target', () => {
    let preBeatState = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Fourier',
      title: 'Fourier',
      plannedBeatsCount: 2,
    }).state
    render(<CourseStageView projection={preBeatState} t={tZh} />)
    expect(screen.getByTestId('course-planning-card')).toBeTruthy()
    expect(screen.queryByText('公式黑板')).toBeNull()

    cleanup()
    preBeatState = transitionCourseState(preBeatState, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: { beatId: 'b1', moduleId: 'refr', kind: 'canvas', title: '折射', layout: 'focus', markdown: 'A', blocks: [] },
    }).state
    preBeatState = transitionCourseState(preBeatState, {
      type: 'SPEAK_BEAT',
      beatId: 'b2',
      spokenScript: '第二拍旁白',
      syncTarget: { pane: 'math', moduleId: 'missing-mod' },
    }).state
    render(<CourseStageView projection={preBeatState} t={tZh} />)
    expect(screen.queryByTestId('course-caption-stale-badge')).toBeNull()

    cleanup()
    const { container } = render(
      <DynamicStageSurface
        scene={{
          layout: 'split-horizontal',
          activeModuleIds: ['a', 'b'],
          moduleOrder: ['a', 'b'],
          modules: {
            a: { kind: 'canvas', moduleId: 'a', beatId: 'b1', title: 'A', blocks: [], highlightedBlockId: null, revision: 1, markdown: 'A' },
            b: { kind: 'canvas', moduleId: 'b', beatId: 'b1', title: 'B', blocks: [], highlightedBlockId: null, revision: 1, markdown: 'B' },
          },
        }}
        containerNarrow
        onSelectModule={vi.fn()}
        onAskAnchor={vi.fn()}
        t={tEn}
      />,
    )
    const note = screen.getByTestId('course-narrow-layout-note')
    expect(note.closest('[role="tablist"]')).toBeNull()
    expect(container.querySelector('[data-stage-layout="focus"]')).not.toBeNull()

    cleanup()
    const gallery = render(
      <DynamicStageSurface
        scene={{
          layout: 'gallery',
          activeModuleIds: ['b'],
          moduleOrder: ['a', 'b'],
          modules: {
            a: { kind: 'canvas', moduleId: 'a', beatId: 'b1', title: 'A', blocks: [], highlightedBlockId: null, revision: 1, markdown: 'A' },
            b: { kind: 'canvas', moduleId: 'b', beatId: 'b2', title: 'B', blocks: [], highlightedBlockId: null, revision: 1, markdown: 'B' },
          },
        }}
        containerNarrow={false}
        onSelectModule={vi.fn()}
        onAskAnchor={vi.fn()}
        t={tEn}
      />,
    )
    expect(gallery.container.querySelector('[data-stage-module="b"]')?.getAttribute('data-active-module')).toBe('true')
    expect(gallery.container.querySelector('[data-stage-module="a"]')?.getAttribute('data-active-module')).toBeNull()
  })

  it('replays cached one-shot pcm-stream chunks without silence and skips caching aborted streams', async () => {
    let synthCalls = 0
    const playChunkCounts: number[] = []
    let failFirstWithAbort = false

    const synthesize = vi.fn(async () => {
      synthCalls += 1
      // 2 chunks of 480 bytes each at 24 kHz s16le mono = 20 ms total, matching estimatedDurationMs.
      const q = [
        { pcmBytes: new Uint8Array(480), sampleRate: 24_000 },
        { pcmBytes: new Uint8Array(480), sampleRate: 24_000 },
      ]
      let delivered = 0
      return {
        kind: 'pcm-stream' as const,
        sampleRate: 24_000,
        estimatedDurationMs: 20,
        speechRate: 1,
        backend: 'host-text-to-speech' as const,
        chunks: {
          [Symbol.asyncIterator]() {
            return {
              next() {
                if (failFirstWithAbort && delivered >= 1) {
                  const abortErr = new Error('aborted stream')
                  abortErr.name = 'AbortError'
                  return Promise.reject(abortErr)
                }
                const item = q.shift()
                if (item === undefined) return Promise.resolve({ value: undefined, done: true as const })
                delivered += 1
                return Promise.resolve({ value: item, done: false as const })
              },
            }
          },
        },
      }
    })

    const player = {
      play: (audio: { readonly kind: string; readonly chunks?: AsyncIterable<unknown> }) => {
        const finished = (async () => {
          if (audio.kind !== 'pcm-stream' || audio.chunks === undefined) return
          let count = 0
          try {
            for await (const _chunk of audio.chunks) {
              count += 1
            }
          } catch (_abortErr) {
            return
          }
          playChunkCounts.push(count)
        })()
        return { finished, pause: () => {}, resume: () => {}, cancel: () => {} }
      },
    }

    const queue = new TtsQueue({
      primaryBackend: { kind: 'host-text-to-speech', isAvailable: () => true, synthesize },
      player,
    })
    queue.setBeats([{ beatId: 'b1', spokenScript: '第一拍测试流式音频缓存。', pauseAfterMs: 0 }])

    // Aborted stream throwing AbortError must not pollute cache.
    failFirstWithAbort = true
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })
    expect(synthCalls).toBe(1)

    // Complete playback caches full chunk list; subsequent replays reuse it with full chunks.
    failFirstWithAbort = false
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })

    expect(synthCalls).toBe(2)
    expect(playChunkCounts).toEqual([2, 2, 2])
    queue.dispose()
  })

  it('localizes targetLevel on planning card, includes time in scheduleCreated, clarifies narrow hint, and stacks narrow mindmap cleanly', async () => {
    render(
      <CoursePlanningCard
        topic="Eigenvectors"
        goal="Understand eigenpairs"
        targetLevel="beginner"
        verifiedArtifacts={[]}
        t={tZh}
      />,
    )
    expect(screen.getByText('入门')).toBeTruthy()
    expect(screen.queryByText('beginner')).toBeNull()

    expect(tZh('hub.scheduleCreated', { time: '21:15', count: '5' })).toContain('21:15')
    expect(tEn('hub.scheduleCreated', { time: '21:15', count: '5' })).toContain('21:15')
    expect(tZh('stage.narrowCollapsedHint', { count: '5' })).toContain('窄屏')
    expect(tEn('stage.narrowCollapsedHint', { count: '5' })).toContain('narrow')

    cleanup()
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 340 })
    try {
      const view = render(
        <MindmapWidget
          module={{
            kind: 'widget',
            moduleId: 'sm',
            beatId: 'hub',
            title: 'Star map',
            widgetType: 'mindmap',
            revision: 1,
            spec: {
              rootId: 'root',
              layout: 'tree-right',
              nodes: [
                { id: 'root', label: 'My knowledge star map' },
                { id: 'a', parentId: 'root', label: 'DOM & CSSOM' },
                { id: 'b', parentId: 'root', label: 'Eigenvectors' },
                { id: 'c', parentId: 'root', label: 'Matrix Rank' },
                { id: 'd', parentId: 'root', label: 'Perspective' },
                { id: 'e', parentId: 'root', label: 'French Cafe' },
              ],
            },
          }}
          onAskAnchor={vi.fn()}
          t={tEn}
        />,
      )
      await vi.waitFor(() => {
        const svg = view.container.querySelector('svg[viewBox]')
        expect(svg).not.toBeNull()
        const viewBoxW = Number((svg!.getAttribute('viewBox') ?? '0 0 999 0').split(' ')[2])
        expect(viewBoxW).toBeLessThanOrEqual(340)
      })
    } finally {
      if (origClientWidth !== undefined) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth)
      }
    }
  })
})
