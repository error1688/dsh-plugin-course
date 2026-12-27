// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { en, type NS } from '../src/client/locales.ts'
import { DynamicStageSurface } from '../src/client/stage/DynamicStageSurface.tsx'
import { CourseToolCard } from '../src/client/stage/CourseWorkspaceViews.tsx'
import WhiteboardWidget from '../src/client/widgets/WhiteboardWidget.tsx'
import MindmapWidget from '../src/client/widgets/MindmapWidget.tsx'
import TimelineWidget from '../src/client/widgets/TimelineWidget.tsx'
import PracticeCardsWidget from '../src/client/widgets/PracticeCardsWidget.tsx'
import RoleplayStageWidget from '../src/client/widgets/RoleplayStageWidget.tsx'
import type { StageSceneState, WidgetStageModule } from '../src/types.ts'
import type { WidgetActionEvent } from '../src/widget-protocol.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.client.ts'

installJsdomResizeObserverFallback()

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const t: TranslateNS<typeof NS> = (key, params) => {
  const dict: Readonly<Record<string, string>> = en
  let out = dict[key] ?? key
  if (params !== undefined) {
    for (const [name, val] of Object.entries(params)) {
      out = out.replaceAll(`{${name}}`, String(val))
    }
  }
  return out
}

function makeWidgetModule(
  widgetType: string,
  title: string,
  spec: WidgetStageModule['spec'],
): WidgetStageModule {
  return {
    kind: 'widget',
    moduleId: `mod-${widgetType}`,
    beatId: 'b1',
    title,
    widgetType,
    spec,
    revision: 1,
  }
}

describe('Phase C Client — Wave 1 Declarative Micro-Widgets & Lazy Registry', () => {
  it('WhiteboardWidget supports AI step playback, grid switching, drawing, undo/redo, and PNG snapshot submit', () => {
    const onAskAnchor = vi.fn()
    const actions: WidgetActionEvent[] = []
    const onWidgetAction = vi.fn((ev: WidgetActionEvent) => { actions.push(ev) })

    const mod = makeWidgetModule('whiteboard', 'Composition Lab', {
      width: 640,
      height: 400,
      grid: 'rule-of-thirds',
      background: 'paper',
      prompt: 'Align the focal subject on a power intersection',
      strokes: [
        { id: 's1', kind: 'line', x: 60, y: 260, x2: 580, y2: 260, color: '#2563eb', step: 1 },
        { id: 's2', kind: 'ellipse', x: 380, y: 120, width: 80, height: 80, color: '#dc2626', step: 2 },
      ],
      activeStep: 1,
    })

    const view = render(createElement(WhiteboardWidget, {
      module: mod,
      onAskAnchor,
      onWidgetAction,
      t,
    }))

    expect(view.getByTestId('course-widget-whiteboard')).toBeTruthy()
    expect(view.getByText('Align the focal subject on a power intersection')).toBeTruthy()
    expect(view.getByText('Step 1 / 2')).toBeTruthy()

    // Switch grid to calligraphy
    const gridSelect = view.getByLabelText(en['widget.whiteboard.grid'])
    fireEvent.change(gridSelect, { target: { value: 'calligraphy' } })

    // Draw one stroke with pointer events and verify Undo becomes enabled
    const svg = view.getByTestId('whiteboard-svg')
    Object.defineProperty(svg, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, width: 640, height: 400, right: 640, bottom: 400, x: 0, y: 0, toJSON: () => ({}) }),
    })
    fireEvent.pointerDown(svg, { clientX: 100, clientY: 100 })
    fireEvent.pointerMove(svg, { clientX: 200, clientY: 160 })
    fireEvent.pointerUp(svg)

    // Submit full canvas snapshot for visual critique
    fireEvent.click(view.getByTestId('whiteboard-submit-btn'))
    expect(onWidgetAction).toHaveBeenCalledTimes(1)
    expect(actions[0]?.actionType).toBe('whiteboard_submit_snapshot')
    expect(actions[0]?.snapshotImage?.mediaType).toBe('image/png')
    expect((actions[0]?.snapshotImage?.dataBase64.length ?? 0)).toBeGreaterThan(20)

    // Circle & critique crop selection emits region coordinates
    fireEvent.click(view.getByTestId('whiteboard-crop-btn'))
    fireEvent.pointerDown(svg, { clientX: 80, clientY: 60 })
    fireEvent.pointerMove(svg, { clientX: 280, clientY: 220 })
    fireEvent.pointerUp(svg)
    expect(onWidgetAction).toHaveBeenCalledTimes(2)
    expect(actions[1]?.snapshotImage?.region?.width).toBeGreaterThanOrEqual(190)

    // Undo and clear controls
    fireEvent.click(view.getByText(en['widget.whiteboard.undo']))
    fireEvent.click(view.getByText(en['widget.whiteboard.redo']))
    fireEvent.click(view.getByText(en['widget.whiteboard.clear']))
  })

  it('MindmapWidget switches layouts, collapses branches, fills missing concept nodes, and raises node Q&A', () => {
    const onAskAnchor = vi.fn()
    const onWidgetAction = vi.fn()

    const mod = makeWidgetModule('mindmap', 'Metabolic Tree', {
      rootId: 'r',
      layout: 'tree-right',
      nodes: [
        { id: 'r', label: 'Cellular Respiration', summary: 'Energy release from glucose' },
        { id: 'n1', parentId: 'r', label: 'Glycolysis', badge: '2 ATP', summary: 'Occurs in cytoplasm' },
        { id: 'n2', parentId: 'n1', label: '?', missing: true, hint: 'Produces NADH in matrix' },
      ],
      highlightedPath: ['r', 'n1'],
    })

    const view = render(createElement(MindmapWidget, {
      module: mod,
      onAskAnchor,
      onWidgetAction,
      t,
    }))

    expect(view.getByTestId('course-widget-mindmap')).toBeTruthy()

    // Switch layout modes
    fireEvent.click(view.container.querySelector('[data-mindmap-layout="tree-down"]')!)
    fireEvent.click(view.container.querySelector('[data-mindmap-layout="radial"]')!)

    // Select missing node, toggle hint, and submit fill-in
    const missingNode = view.container.querySelector('[data-mindmap-node="n2"]')!
    fireEvent.click(missingNode)
    expect(onWidgetAction).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'mindmap_select_node' }))

    fireEvent.click(view.getByText(en['widget.hint']))
    expect(view.getByText('Produces NADH in matrix')).toBeTruthy()

    fireEvent.change(view.getByTestId('mindmap-fill-input'), { target: { value: 'Krebs Cycle' } })
    fireEvent.click(view.getByTestId('mindmap-fill-submit'))
    expect(onWidgetAction).toHaveBeenCalledWith(expect.objectContaining({
      actionType: 'mindmap_fill_node',
      payload: { nodeId: 'n2', label: 'Krebs Cycle' },
    }))

    // Collapse n1 hides child n2
    fireEvent.click(view.container.querySelector('[data-mindmap-toggle="n1"]')!)
    expect(view.container.querySelector('[data-mindmap-node="n2"]')).toBeNull()

    // Ask about focused node
    fireEvent.click(view.getByText(en['widget.mindmap.askNode']))
    expect(onAskAnchor).toHaveBeenCalledTimes(1)
  })

  it('TimelineWidget supports multi-track causal exploration and ordering quiz submission', () => {
    const onAskAnchor = vi.fn()
    const onWidgetAction = vi.fn()

    const mod = makeWidgetModule('timeline', 'Web Evolution', {
      orientation: 'horizontal',
      tracks: [
        { id: 'proto', label: 'Protocols' },
        { id: 'ui', label: 'Browsers' },
      ],
      eras: [{ id: '90s', label: '1990s' }, { id: '00s', label: '2000s' }],
      events: [
        { id: 'e1', date: '1991', title: 'HTTP/0.9', summary: 'First hypertext transfer', trackId: 'proto', eraId: '90s' },
        { id: 'e2', date: '1993', title: 'Mosaic', summary: 'Graphical web browser', trackId: 'ui', eraId: '90s' },
        { id: 'e3', date: '2008', title: 'V8 Engine', summary: 'JIT JavaScript speed', trackId: 'ui', eraId: '00s' },
      ],
      causalLinks: [{ fromId: 'e1', toId: 'e2', label: 'unlocked web UI' }],
      activeEventId: 'e1',
    })

    const view = render(createElement(TimelineWidget, {
      module: mod,
      onAskAnchor,
      onWidgetAction,
      t,
    }))

    expect(view.getByTestId('course-widget-timeline')).toBeTruthy()
    // Jump along causal link from e1 -> e2
    fireEvent.click(view.getByText(/Leads to: Mosaic/))
    expect(view.getByTestId('timeline-detail').textContent).toContain('Mosaic')

    // Switch to Ordering Quiz mode, check score, and submit order
    fireEvent.click(view.container.querySelector('[data-timeline-mode="sort"]')!)
    expect(view.getByTestId('timeline-sort-list')).toBeTruthy()
    fireEvent.click(view.getByTestId('timeline-check-order'))
    expect(view.getByTestId('timeline-sort-score')).toBeTruthy()

    fireEvent.click(view.getByTestId('timeline-submit-order'))
    expect(onWidgetAction).toHaveBeenCalledWith(expect.objectContaining({
      actionType: 'timeline_submit_order',
    }))
  })

  it('PracticeCardsWidget exercises all 5 cognitive drill formats (flashcard, drag_sort, matching, categorize, cloze_matrix)', () => {
    const onAskAnchor = vi.fn()
    const onWidgetAction = vi.fn()

    const mod = makeWidgetModule('practice_cards', '5-in-1 Drill', {
      cards: [
        { id: 'c1', kind: 'flashcard', front: 'Bonjour', reading: '/bɔ̃.ʒuʁ/', back: 'Hello', hint: 'Morning greeting' },
        {
          id: 'c2',
          kind: 'drag_sort',
          prompt: 'Order git workflow',
          items: [{ id: 'a', label: 'git add' }, { id: 'b', label: 'git commit' }],
          correctOrder: ['a', 'b'],
          explanation: 'Stage before commit.',
        },
        {
          id: 'c3',
          kind: 'matching',
          prompt: 'Match capitals',
          pairs: [
            { id: 'p1', left: 'Japan', right: 'Tokyo' },
            { id: 'p2', left: 'France', right: 'Paris' },
          ],
        },
        {
          id: 'c4',
          kind: 'categorize',
          prompt: 'Group elements',
          buckets: [{ id: 'gas', label: 'Gas' }, { id: 'metal', label: 'Metal' }],
          items: [
            { id: 'i1', label: 'Oxygen', bucketId: 'gas' },
            { id: 'i2', label: 'Iron', bucketId: 'metal' },
          ],
        },
        {
          id: 'c5',
          kind: 'cloze_matrix',
          prompt: 'Complete equation and table',
          template: 'Water formula is {{f1}}.',
          blanks: [{ id: 'f1', answer: 'H2O' }],
          columns: ['Charge'],
          rows: [{ id: 'r1', label: 'Electron', cells: ['-1'], blankCols: [0] }],
        },
      ],
    })

    const view = render(createElement(PracticeCardsWidget, {
      module: mod,
      onAskAnchor,
      onWidgetAction,
      t,
    }))

    // 1. Flashcard flip & rate Good
    fireEvent.click(view.getByTestId('practice-flashcard-surface'))
    expect(view.getByText('Hello')).toBeTruthy()
    fireEvent.click(view.getByTestId('flashcard-rate-good'))

    // 2. Drag-sort card
    fireEvent.click(view.container.querySelector('[data-practice-dot="c2"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))
    expect(view.getByText('Stage before commit.')).toBeTruthy()

    // 3. Matching card
    fireEvent.click(view.container.querySelector('[data-practice-dot="c3"]')!)
    fireEvent.click(view.container.querySelector('[data-match-left="p1"]')!)
    fireEvent.click(view.container.querySelector('[data-match-right="p1"]')!)
    fireEvent.click(view.container.querySelector('[data-match-left="p2"]')!)
    fireEvent.click(view.container.querySelector('[data-match-right="p2"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))
    expect(view.getByText('Score: 2 / 2')).toBeTruthy()

    // 4. Categorize card
    fireEvent.click(view.container.querySelector('[data-practice-dot="c4"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-item="i1"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-place="gas"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-item="i2"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-place="metal"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))
    expect(view.getByText('Score: 2 / 2')).toBeTruthy()

    // 5. Cloze & comparison matrix card
    fireEvent.click(view.container.querySelector('[data-practice-dot="c5"]')!)
    fireEvent.change(view.container.querySelector('[data-cloze-blank="f1"]')!, { target: { value: 'h2o' } })
    fireEvent.change(view.container.querySelector('[data-matrix-cell="r1:0"]')!, { target: { value: '-1' } })
    fireEvent.click(view.getByTestId('practice-check-btn'))

    // Submit deck summary
    fireEvent.click(view.getByTestId('practice-submit-deck'))
    expect(onWidgetAction).toHaveBeenCalledTimes(1)
    const deckEvent = onWidgetAction.mock.calls[0]?.[0] as WidgetActionEvent | undefined
    expect(deckEvent?.actionType).toBe('practice_submit_result')
    expect(deckEvent?.payload?.['totalCards']).toBe(5)
    expect(deckEvent?.payload?.['masteredCount']).toBe(4)
  })

  it('RoleplayStageWidget toggles translations, inserts phrasebook items, tracks objectives, and sends learner reply', () => {
    const onAskAnchor = vi.fn()
    const onWidgetAction = vi.fn()

    const mod = makeWidgetModule('roleplay_stage', 'Cafe Practice', {
      sceneTitle: 'Shibuya Espresso Bar',
      setting: 'Morning rush hour',
      backdropStyle: 'cafe',
      learnerRole: { name: 'Alex', role: 'Traveler', goal: 'Order iced coffee' },
      partnerRole: { name: 'Hana', role: 'Barista' },
      turns: [
        { id: 't1', speaker: 'narrator', text: 'You step up to the counter.' },
        {
          id: 't2',
          speaker: 'partner',
          text: 'ご注文はお決まりですか？',
          reading: 'go-chuumon wa okimari desu ka?',
          translation: 'Have you decided on your order?',
        },
      ],
      phrasebook: [
        { phrase: 'アイスコーヒーをお願いします', reading: 'aisu koohii o onegaishimasu', meaning: 'Iced coffee please' },
      ],
      objectives: [
        { id: 'o1', label: 'Greet staff', done: true },
        { id: 'o2', label: 'Order a drink', done: false },
      ],
      suggestedReplies: ['アイスコーヒーを一つください'],
    })

    const view = render(createElement(RoleplayStageWidget, {
      module: mod,
      onAskAnchor,
      onWidgetAction,
      t,
    }))

    expect(view.getByTestId('course-widget-roleplay')).toBeTruthy()
    expect(view.getByTestId('roleplay-objectives').textContent).toContain('Objectives 1 / 2')
    expect(view.container.querySelector('[data-roleplay-translation="t2"]')).toBeTruthy()

    // Hide translations for listening challenge
    fireEvent.click(view.getByTestId('roleplay-toggle-translations'))
    expect(view.container.querySelector('[data-roleplay-translation="t2"]')).toBeNull()

    // Open phrasebook and click phrase to insert into reply composer
    fireEvent.click(view.getByTestId('roleplay-phrasebook-toggle'))
    fireEvent.click(view.getByText('アイスコーヒーをお願いします'))
    const input = view.getByTestId('roleplay-reply-input') as HTMLInputElement
    expect(input.value).toContain('アイスコーヒーをお願いします')

    // Send reply
    fireEvent.click(view.getByTestId('roleplay-send-btn'))
    expect(onWidgetAction).toHaveBeenCalledTimes(1)
    const replyEvent = onWidgetAction.mock.calls[0]?.[0] as WidgetActionEvent | undefined
    expect(replyEvent?.actionType).toBe('roleplay_send_reply')
    expect(replyEvent?.payload?.['text']).toBe('アイスコーヒーをお願いします')
  })

  it('DynamicStageSurface lazy-loads built-in widgets via WidgetRegistry, handles unknown Wave 2 fallback, and CourseToolCard shows widgetType', async () => {
    const onSelectModule = vi.fn()
    const onAskAnchor = vi.fn()
    const onWidgetAction = vi.fn()

    const scene: StageSceneState = {
      layout: 'split-horizontal',
      activeModuleIds: ['mm-lazy', 'future-music'],
      moduleOrder: ['mm-lazy', 'future-music'],
      modules: {
        'mm-lazy': makeWidgetModule('mindmap', 'Lazy Mindmap', {
          rootId: 'r',
          nodes: [{ id: 'r', label: 'Root Topic' }],
        }),
        'future-music': makeWidgetModule('music_studio', 'Chord Lab', { tempo: 96 }),
      },
    }

    const view = render(createElement(DynamicStageSurface, {
      scene,
      containerNarrow: false,
      onSelectModule,
      onAskAnchor,
      onWidgetAction,
      t,
    }))

    await waitFor(() => {
      expect(view.getByTestId('course-widget-mindmap')).toBeTruthy()
    })
    expect(view.getByTestId('course-widget-stage')).toBeTruthy()
    expect(view.getByText('Declarative widget: music_studio')).toBeTruthy()

    // CourseToolCard appends widget_type onto stage_present summary
    const openStage = vi.fn()
    const cardView = render(createElement(CourseToolCard, {
      toolName: 'stage_present',
      callId: 'c-w1',
      phase: 'result',
      block: {
        kind: 'tool-result',
        seq: 1,
        time: 100,
        callId: 'c-w1',
        name: 'stage_present',
        args: PartialArguments.fromObject({
          beat_id: 'b1',
          module_id: 'rp-1',
          kind: 'widget',
          widget_type: 'roleplay_stage',
          title: 'Tokyo Cafe',
        }),
        call: null,
        callTime: null,
        content: [{ type: 'text', text: 'Presented widget' }],
        isError: false,
      },
      useDisclosure: () => ({ expanded: false, setExpanded: () => {}, toggle: () => {} }),
      openFile: vi.fn(),
      loadImage: vi.fn(),
      openStage,
      t,
    } as never))
    expect(cardView.container.textContent).toContain('Tokyo Cafe · roleplay_stage')
  })
})
