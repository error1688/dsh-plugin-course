// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { en, type NS } from '../src/client/locales.ts'
import { WidgetRegistry } from '../src/client/widgets/WidgetRegistry.tsx'
import type { QaAnchor, WidgetStageModule } from '../src/types.ts'
import type { WidgetActionEvent } from '../src/widget-protocol.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.client.ts'

installJsdomResizeObserverFallback()

const originalSpeechRecognition = Object.getOwnPropertyDescriptor(globalThis.window, 'SpeechRecognition')
const originalWebkitSpeechRecognition = Object.getOwnPropertyDescriptor(globalThis.window, 'webkitSpeechRecognition')
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
const originalGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')
const originalToDataURL = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toDataURL')

function restoreProperty(target: object, key: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) Reflect.deleteProperty(target, key)
  else Object.defineProperty(target, key, descriptor)
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  restoreProperty(globalThis.window, 'SpeechRecognition', originalSpeechRecognition)
  restoreProperty(globalThis.window, 'webkitSpeechRecognition', originalWebkitSpeechRecognition)
  restoreProperty(URL, 'createObjectURL', originalCreateObjectURL)
  restoreProperty(URL, 'revokeObjectURL', originalRevokeObjectURL)
  restoreProperty(HTMLCanvasElement.prototype, 'getContext', originalGetContext)
  restoreProperty(HTMLCanvasElement.prototype, 'toDataURL', originalToDataURL)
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

function makeModule(
  widgetType: string,
  title: string,
  spec: Readonly<Record<string, JsonValue>>,
  overrides: Partial<Pick<WidgetStageModule, 'moduleId' | 'revision' | 'beatId'>> = {},
): WidgetStageModule {
  return {
    kind: 'widget',
    moduleId: overrides.moduleId ?? `mod-${widgetType}`,
    beatId: overrides.beatId ?? 'b1',
    title,
    widgetType,
    spec,
    revision: overrides.revision ?? 1,
  }
}

function makeMockCanvasContext(): CanvasRenderingContext2D {
  const noop = vi.fn()
  const ctx: Partial<CanvasRenderingContext2D> = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    save: noop,
    restore: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    fill: noop,
    stroke: noop,
    ellipse: noop,
    fillText: noop,
    drawImage: noop,
  }
  return ctx as CanvasRenderingContext2D
}

function setSvgRect(svg: Element, width: number, height: number): void {
  Object.defineProperty(svg, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  })
}

async function renderWidget(
  mod: WidgetStageModule,
  testId: string,
  options: {
    readonly onAskAnchor?: (anchor: QaAnchor, label: string) => void
    readonly onWidgetAction?: ((event: WidgetActionEvent) => void | Promise<void>) | undefined
    readonly translate?: TranslateNS<typeof NS>
  } = {},
) {
  const onAskAnchor = options.onAskAnchor ?? vi.fn()
  const view = render(createElement(WidgetRegistry, {
    module: mod,
    onAskAnchor,
    onWidgetAction: options.onWidgetAction,
    t: options.translate ?? t,
  }))
  await waitFor(() => {
    expect(view.getByTestId(testId)).toBeTruthy()
  })
  return { view, onAskAnchor }
}

describe('WidgetRegistry', () => {
  it('handles unknown fallback ask anchor, error boundary catch, reset on revision change, and same-resetKey rerender', async () => {
    const onAskAnchor = vi.fn()
    const unknownMod = makeModule('custom_synth', 'Synth Inspector', { bpm: 120 })
    const fallbackView = render(createElement(WidgetRegistry, {
      module: unknownMod,
      onAskAnchor,
      t,
    }))
    expect(fallbackView.getByTestId('course-widget-stage')).toBeTruthy()
    expect(fallbackView.getByText('Declarative widget: custom_synth')).toBeTruthy()
    fireEvent.click(fallbackView.getByText(en['widget.ask']))
    expect(onAskAnchor).toHaveBeenCalledWith(
      {
        pane: 'math',
        moduleId: 'mod-custom_synth',
        moduleKind: 'widget',
        refId: 'custom_synth',
        excerpt: 'Synth Inspector',
      },
      'Synth Inspector',
    )
    fallbackView.unmount()

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      let shouldThrow = true
      const throwingT: TranslateNS<typeof NS> = (key, params) => {
        if (shouldThrow && key === 'widget.mindmap.askNode') {
          throw new Error('forced widget failure')
        }
        return t(key, params)
      }
      const modRev1 = makeModule('mindmap', 'Broken Map', {
        rootId: 'r',
        nodes: [{ id: 'r', label: 'Root' }],
      }, { moduleId: 'mm-err', revision: 1 })
      const view = render(createElement(WidgetRegistry, {
        module: modRev1,
        onAskAnchor,
        t: throwingT,
      }))
      await waitFor(() => {
        expect(view.getByRole('alert').textContent).toBe(en['widget.loadError'])
      })

      // Same resetKey keeps the error boundary state (getDerivedStateFromProps returns null)
      view.rerender(createElement(WidgetRegistry, {
        module: { ...modRev1, title: 'Broken Map Still' },
        onAskAnchor,
        t: throwingT,
      }))
      expect(view.getByRole('alert').textContent).toBe(en['widget.loadError'])

      // New revision resets the error boundary and renders the widget
      shouldThrow = false
      view.rerender(createElement(WidgetRegistry, {
        module: { ...modRev1, revision: 2 },
        onAskAnchor,
        t: throwingT,
      }))
      await waitFor(() => {
        expect(view.getByTestId('course-widget-mindmap')).toBeTruthy()
      })
    } finally {
      consoleErrorSpy.mockRestore()
    }
  })
})

describe('RoleplayStageWidget', () => {
  it('covers backdrops, initials, objectives, translation toggle, phrasebook drawer, voice input, ask turn, and reply submission', async () => {
    const transcripts = ['Voice line one', 'Voice line two']
    let transcriptIdx = 0
    class MockSpeechRecognition {
      lang = ''
      interimResults = false
      continuous = false
      onresult: ((ev: { readonly results: ArrayLike<ArrayLike<{ readonly transcript: string }>> }) => void) | null = null
      onerror: ((ev: { readonly error?: string }) => void) | null = null
      onend: (() => void) | null = null
      start(): void {
        const text = transcripts[transcriptIdx] ?? ''
        transcriptIdx += 1
        queueMicrotask(() => {
          this.onresult?.({ results: [[{ transcript: text }]] })
          this.onend?.()
        })
      }
      stop(): void {}
      abort(): void {}
    }
    Object.defineProperty(globalThis.window, 'SpeechRecognition', {
      configurable: true,
      writable: true,
      value: MockSpeechRecognition,
    })

    const onWidgetAction = vi.fn()
    const mod = makeModule('roleplay_stage', 'Cafe Theater', {
      sceneTitle: 'Kyoto Station Cafe',
      setting: 'Busy morning counter',
      backdropStyle: 'cafe',
      backdropImageUrl: 'https://example.com/cafe.png',
      hideTranslations: true,
      learnerRole: { name: 'Maya', role: 'Traveler', avatarLabel: ' MY ', goal: 'Order espresso' },
      partnerRole: { name: 'Ken', role: 'Barista', avatarLabel: '   ' },
      turns: [
        { id: 't1', speaker: 'narrator', text: 'Morning aroma fills the room.' },
        { id: 't2', speaker: 'partner', text: 'いらっしゃいませ', reading: 'irasshaimase', translation: 'Welcome!' },
        { id: 't3', speaker: 'learner', text: 'エスプレッソください', feedback: 'Natural polite phrasing.' },
      ],
      phrasebook: [
        { phrase: 'お願いします', reading: 'onegaishimasu', meaning: 'Please' },
        { phrase: 'ありがとうございます', meaning: 'Thank you' },
      ],
      objectives: [
        { id: 'o1', label: 'Greet', done: true },
        { id: 'o2', label: 'Order', done: false },
      ],
      suggestedReplies: ['ラテください'],
    })

    const { view, onAskAnchor } = await renderWidget(mod, 'course-widget-roleplay', { onWidgetAction })
    expect(view.getByText('MY')).toBeTruthy()
    expect(view.getByText('KE')).toBeTruthy()
    expect(view.getByText('Order espresso')).toBeTruthy()
    expect(view.getByText('Welcome!'.replace('Welcome!', 'irasshaimase'))).toBeTruthy()
    expect(view.getByText(`${en['widget.roleplay.tutorFeedback']}: Natural polite phrasing.`)).toBeTruthy()
    expect(view.container.querySelector('[data-roleplay-translation="t2"]')).toBeNull()

    // Toggle translations on, then off again
    fireEvent.click(view.getByTestId('roleplay-toggle-translations'))
    expect(view.container.querySelector('[data-roleplay-translation="t2"]')).toBeTruthy()
    fireEvent.click(view.getByTestId('roleplay-toggle-translations'))
    expect(view.container.querySelector('[data-roleplay-translation="t2"]')).toBeNull()

    // Phrasebook open -> insert into empty draft -> insert into non-empty draft -> close
    fireEvent.click(view.getByTestId('roleplay-phrasebook-toggle'))
    expect(view.getByTestId('roleplay-phrasebook')).toBeTruthy()
    fireEvent.click(view.getByText('お願いします'))
    fireEvent.click(view.getByText('ありがとうございます'))
    const input = view.getByTestId('roleplay-reply-input') as HTMLInputElement
    expect(input.value).toBe('お願いします ありがとうございます')
    fireEvent.click(view.getByTestId('roleplay-phrasebook-toggle'))
    expect(view.queryByTestId('roleplay-phrasebook')).toBeNull()

    // Ask about partner turn
    const askTurnButtons = view.container.querySelectorAll(`button[title="${en['widget.roleplay.askTurn']}"]`)
    fireEvent.click(askTurnButtons[0]!)
    expect(onAskAnchor).toHaveBeenCalledTimes(1)

    // Suggestion chip replaces draft; Shift+Enter and non-Enter do not send; Enter sends
    fireEvent.click(view.getByText('ラテください'))
    expect(input.value).toBe('ラテください')
    fireEvent.keyDown(input, { key: 'a' })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onWidgetAction).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onWidgetAction).toHaveBeenCalledTimes(1)
    expect(input.value).toBe('')

    // Empty Enter does nothing
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onWidgetAction).toHaveBeenCalledTimes(1)

    // Voice transcript appends into empty then non-empty draft
    fireEvent.click(view.getByTestId('roleplay-voice-btn'))
    await waitFor(() => { expect(input.value).toBe('Voice line one') })
    fireEvent.click(view.getByTestId('roleplay-voice-btn'))
    await waitFor(() => { expect(input.value).toBe('Voice line one Voice line two') })

    // Manual onChange + send button click
    fireEvent.change(input, { target: { value: 'Hello Ken' } })
    fireEvent.click(view.getByTestId('roleplay-send-btn'))
    expect(onWidgetAction).toHaveBeenCalledTimes(2)

    // Cover remaining backdrop styles and minimal spec (no setting, phrasebook, objectives, suggestions, goal, action sink)
    for (const style of ['office', 'airport', 'clinic', 'stage', 'study', 'custom'] as const) {
      view.rerender(createElement(WidgetRegistry, {
        module: makeModule('roleplay_stage', `Style ${style}`, {
          sceneTitle: `Scene ${style}`,
          backdropStyle: style,
          learnerRole: { name: 'Alex', role: 'Guest' },
          partnerRole: { name: 'Sam', role: 'Host' },
          turns: [{ id: 'x1', speaker: 'partner', text: 'Hi' }],
        }),
        onAskAnchor,
        onWidgetAction: undefined,
        t,
      }))
      expect(view.getByText(`Scene ${style}`)).toBeTruthy()
      expect(view.getByText('Guest')).toBeTruthy()
      expect(view.queryByTestId('roleplay-phrasebook-toggle')).toBeNull()
      expect(view.queryByTestId('roleplay-objectives')).toBeNull()
    }
    const disabledInput = view.getByTestId('roleplay-reply-input')
    fireEvent.change(disabledInput, { target: { value: 'No action sink' } })
    fireEvent.keyDown(disabledInput, { key: 'Enter' })
  })
})

describe('TimelineWidget', () => {
  it('covers empty events, missing activeEventId, multi-track filters, vertical/horizontal layouts, causal links, and sort quiz', async () => {
    const onWidgetAction = vi.fn()
    const emptyMod = makeModule('timeline', 'Empty Timeline', { events: [] })
    const { view, onAskAnchor } = await renderWidget(emptyMod, 'course-widget-timeline', { onWidgetAction })
    expect(view.queryByTestId('timeline-detail')).toBeNull()
    fireEvent.click(view.getByText(en['widget.timeline.askEvent']))
    expect(onAskAnchor).not.toHaveBeenCalled()

    const fullMod = makeModule('timeline', 'Computing Timeline', {
      orientation: 'horizontal',
      tracks: [
        { id: 'hw', label: 'Hardware', color: '#2563eb' },
        { id: 'sw', label: 'Software' },
      ],
      eras: [
        { id: 'early', label: 'Early', range: '1940-1960' },
        { id: 'modern', label: 'Modern' },
      ],
      events: [
        {
          id: 'e1',
          date: '1947',
          title: 'Transistor',
          summary: 'Solid-state switch',
          detail: 'Invented at Bell Labs.',
          trackId: 'hw',
          eraId: 'early',
          tags: ['physics'],
        },
        {
          id: 'e2',
          date: '1969',
          title: 'Unix',
          summary: 'Portable OS',
          trackId: 'sw',
          eraId: 'modern',
        },
        {
          id: 'e3',
          date: '1971',
          title: 'Microprocessor',
          summary: 'CPU on one chip',
          trackId: 'hw',
          eraId: 'modern',
        },
      ],
      causalLinks: [
        { fromId: 'e1', toId: 'e2', label: 'enabled minicomputers' },
        { fromId: 'e1', toId: 'e3' },
        { fromId: 'ghost', toId: 'e2' },
        { fromId: 'e2', toId: 'ghost' },
      ],
      activeEventId: 'e2',
    }, { revision: 1 })

    view.rerender(createElement(WidgetRegistry, {
      module: fullMod,
      onAskAnchor,
      onWidgetAction,
      t,
    }))

    // Incoming causal link with label on e2; ask event
    expect(view.getByTestId('timeline-detail').textContent).toContain('Unix')
    fireEvent.click(view.getByText(en['widget.timeline.askEvent']))
    expect(onAskAnchor).toHaveBeenCalledTimes(1)
    fireEvent.click(view.getByText(`${en['widget.timeline.causedBy']}: Transistor (enabled minicomputers)`))
    expect(view.getByTestId('timeline-detail').textContent).toContain('Invented at Bell Labs.')

    // Outgoing causal link without label on e1 -> e3
    expect(view.getByText(`${en['widget.timeline.leadsTo']}: Microprocessor`)).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-timeline-event="e2"]')!)
    expect(view.getByTestId('timeline-detail').textContent).toContain('Portable OS')

    // Switch vertical and horizontal while multi-track
    fireEvent.click(view.getByText(en['widget.timeline.vertical']))
    fireEvent.click(view.getByText(en['widget.timeline.horizontal']))

    // Filter by era (leaves Software track empty in 'early' era) and reset era
    fireEvent.click(view.container.querySelector('[data-timeline-era="early"]')!)
    expect(view.container.querySelector('[data-timeline-event="e2"]')).toBeNull()
    fireEvent.click(view.getByText(en['widget.timeline.allEras']))

    // Filter by track (single-track rail) in both vertical and horizontal
    fireEvent.click(view.container.querySelector('[data-timeline-track="hw"]')!)
    fireEvent.click(view.getByText(en['widget.timeline.vertical']))
    fireEvent.click(view.getByText(en['widget.timeline.horizontal']))
    fireEvent.click(view.getByText(en['widget.timeline.allTracks']))

    // Switch to Ordering Quiz mode, move items, check, reset, submit, and switch back to Explore
    fireEvent.click(view.container.querySelector('[data-timeline-mode="sort"]')!)
    const moveDownBtns = view.getAllByRole('button', { name: en['widget.timeline.moveDown'] })
    fireEvent.click(moveDownBtns[0]!)
    const moveUpBtns = view.getAllByRole('button', { name: en['widget.timeline.moveUp'] })
    fireEvent.click(moveUpBtns[1]!)
    fireEvent.click(view.getByTestId('timeline-check-order'))
    expect(view.getByTestId('timeline-sort-score')).toBeTruthy()
    fireEvent.click(view.getByTestId('timeline-submit-order'))
    expect(onWidgetAction).toHaveBeenCalledTimes(1)

    // Rerender with bumped revision to discard stale sortOrderState
    view.rerender(createElement(WidgetRegistry, {
      module: { ...fullMod, revision: 2 },
      onAskAnchor,
      onWidgetAction,
      t,
    }))
    fireEvent.click(view.getByText(en['widget.reset']))
    fireEvent.click(view.container.querySelector('[data-timeline-mode="explore"]')!)

    // Missing activeEventId falls through to null activeEvent (fresh mount so selectedEventId is null)
    view.unmount()
    const solo = await renderWidget(
      makeModule('timeline', 'No Eras Or Tracks', {
        events: [{ id: 's1', date: '2020', title: 'Single', summary: 'Solo event' }],
        activeEventId: 'nonexistent',
      }),
      'course-widget-timeline',
      { onAskAnchor, onWidgetAction: undefined },
    )
    expect(solo.view.queryByTestId('timeline-detail')).toBeNull()
    expect(solo.view.container.querySelector('[data-timeline-era]')).toBeNull()
    solo.view.unmount()

    // Unlabeled incoming causal link (fresh mount so spec.activeEventId = 'u2' applies)
    const unlabeled = await renderWidget(
      makeModule('timeline', 'Unlabeled Cause', {
        events: [
          { id: 'u1', date: '1999', title: 'First', summary: 'One' },
          { id: 'u2', date: '2000', title: 'Second', summary: 'Two' },
        ],
        causalLinks: [{ fromId: 'u1', toId: 'u2' }],
        activeEventId: 'u2',
      }),
      'course-widget-timeline',
      { onAskAnchor, onWidgetAction },
    )
    expect(unlabeled.view.getByText(`${en['widget.timeline.causedBy']}: First`)).toBeTruthy()
    // Click outgoing causal link too
    fireEvent.click(unlabeled.view.container.querySelector('[data-timeline-event="u1"]')!)
    fireEvent.click(unlabeled.view.getByText(`${en['widget.timeline.leadsTo']}: Second`))
    expect(unlabeled.view.getByTestId('timeline-detail').textContent).toContain('Second')

    // Reorder in sort mode, then shrink events at the SAME revision so sortOrder holds a stale id
    fireEvent.click(unlabeled.view.container.querySelector('[data-timeline-mode="sort"]')!)
    fireEvent.click(unlabeled.view.getAllByRole('button', { name: en['widget.timeline.moveDown'] })[0]!)
    unlabeled.view.rerender(createElement(WidgetRegistry, {
      module: makeModule('timeline', 'Shrunk Timeline', {
        events: [{ id: 'u1', date: '1999', title: 'First', summary: 'One' }],
        quizMode: 'sort',
      }, { revision: 1 }),
      onAskAnchor,
      onWidgetAction,
      t,
    }))
    fireEvent.click(unlabeled.view.getByTestId('timeline-submit-order'))
    expect(onWidgetAction).toHaveBeenCalledTimes(2)
  })
})

describe('PracticeCardsWidget', () => {
  it('covers empty deck, all 5 card variants, hint toggle, revealCardId, ratings, reassignments, cloze/matrix edge cases, and navigation', async () => {
    const onWidgetAction = vi.fn()
    const emptyMod = makeModule('practice_cards', 'Empty Deck', { cards: [] })
    const { view, onAskAnchor } = await renderWidget(emptyMod, 'course-widget-practice', { onWidgetAction })
    expect(view.getByText('Card 0 / 0')).toBeTruthy()
    fireEvent.click(view.getByText(en['widget.ask']))
    expect(onAskAnchor).toHaveBeenCalledTimes(1)

    const deckMod = makeModule('practice_cards', 'Fallback Title', {
      deckTitle: 'Full Drill Deck',
      activeCardId: 'missing-id',
      revealCardId: 'fc-reveal',
      cards: [
        { id: 'fc-1', kind: 'flashcard', front: 'Q1', back: 'A1', reading: 'r1', hint: 'Try recalling' },
        { id: 'fc-reveal', kind: 'flashcard', front: 'Q2', back: 'A2' },
        {
          id: 'ds-1',
          kind: 'drag_sort',
          prompt: 'Order numbers',
          items: [{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }],
          correctOrder: ['a', 'b'],
          explanation: 'Ascending order.',
        },
        {
          id: 'mt-1',
          kind: 'matching',
          prompt: 'Match letters',
          pairs: [
            { id: 'p1', left: 'Alpha', right: 'A' },
            { id: 'p2', left: 'Beta', right: 'B' },
          ],
          explanation: 'Greek to Latin.',
        },
        {
          id: 'ct-1',
          kind: 'categorize',
          prompt: 'Sort items',
          buckets: [{ id: 'b1', label: 'Fruit' }, { id: 'b2', label: 'Tool' }],
          items: [
            { id: 'i1', label: 'Apple', bucketId: 'b1' },
            { id: 'i2', label: 'Hammer', bucketId: 'b2' },
          ],
          explanation: 'Basic sorting.',
        },
        {
          id: 'cm-1',
          kind: 'cloze_matrix',
          prompt: 'Fill blank and matrix',
          template: 'Symbol {{b1}}, second {{b2}}, and unknown {{ghost}}.',
          blanks: [
            { id: 'b1', answer: 'Au', accepted: ['gold'], placeholder: 'element' },
            { id: 'b2', answer: 'Cu' },
          ],
          columns: ['State'],
          rows: [
            { id: 'r1', label: 'Gold', cells: ['Solid', 'Metal'], blankCols: [0, 5] },
          ],
          explanation: 'Gold facts.',
        },
        {
          id: 'cm-2',
          kind: 'cloze_matrix',
          prompt: 'Matrix only without blank cols',
          rows: [{ id: 'r2', label: 'Silver', cells: ['Ag'] }],
        },
        {
          id: 'cm-3',
          kind: 'cloze_matrix',
          prompt: 'Cloze only without rows',
          template: 'Water is {{w1}}.',
          blanks: [{ id: 'w1', answer: 'H2O' }],
        },
      ],
    })

    view.rerender(createElement(WidgetRegistry, {
      module: deckMod,
      onAskAnchor,
      onWidgetAction,
      t,
    }))
    expect(view.getByText('Full Drill Deck')).toBeTruthy()

    // Flashcard 1: hint toggle, ask flashcard, flip surface, flip button, flip back, rate Again/Good/Easy
    fireEvent.click(view.getByText(en['widget.hint']))
    expect(view.getByText('Try recalling')).toBeTruthy()
    fireEvent.click(view.getByText(en['widget.hideHint']))
    fireEvent.click(view.getByText(en['widget.ask']))
    fireEvent.click(view.getByTestId('practice-flashcard-surface'))
    fireEvent.click(view.getByTestId('flashcard-rate-again'))
    fireEvent.click(view.getByTestId('flashcard-rate-good'))
    fireEvent.click(view.getByTestId('flashcard-rate-easy'))
    fireEvent.click(view.getByText(en['widget.practice.flipCard']))
    expect(view.getByText('Q1')).toBeTruthy()

    // Navigate with Next/Prev buttons to revealed flashcard
    fireEvent.click(view.getByRole('button', { name: en['widget.practice.nextCard'] }))
    expect(view.getByText('A2')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: en['widget.practice.prevCard'] }))
    expect(view.getByText('Q1')).toBeTruthy()

    // Drag-sort: wrong check -> move down/up -> mastered check
    fireEvent.click(view.container.querySelector('[data-practice-dot="ds-1"]')!)
    fireEvent.click(view.getByText(en['widget.ask']))
    fireEvent.click(view.getByTestId('practice-check-btn'))
    expect(view.getByText('Score: 0 / 2')).toBeTruthy()
    fireEvent.click(view.getAllByRole('button', { name: en['widget.timeline.moveDown'] })[0]!)
    fireEvent.click(view.getByTestId('practice-check-btn'))
    expect(view.getByText('Score: 2 / 2')).toBeTruthy()
    fireEvent.click(view.getAllByRole('button', { name: en['widget.timeline.moveUp'] })[1]!)

    // Matching: click right without left (no-op), select/deselect left, wrong match check, right match check
    fireEvent.click(view.container.querySelector('[data-practice-dot="mt-1"]')!)
    fireEvent.click(view.container.querySelector('[data-match-right="p1"]')!)
    fireEvent.click(view.container.querySelector('[data-match-left="p1"]')!)
    fireEvent.click(view.container.querySelector('[data-match-left="p1"]')!)
    fireEvent.click(view.container.querySelector('[data-match-left="p1"]')!)
    fireEvent.click(view.container.querySelector('[data-match-right="p2"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))
    expect(view.getByText('Score: 0 / 2')).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-match-left="p1"]')!)
    fireEvent.click(view.container.querySelector('[data-match-right="p1"]')!)
    fireEvent.click(view.container.querySelector('[data-match-left="p2"]')!)
    fireEvent.click(view.container.querySelector('[data-match-right="p2"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))
    expect(view.getByText('Score: 2 / 2')).toBeTruthy()

    // Categorize: select/deselect, assign wrong, unassign, assign all right, check
    fireEvent.click(view.container.querySelector('[data-practice-dot="ct-1"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-item="i1"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-item="i1"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-item="i1"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-place="b2"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))
    expect(view.getByText('Score: 0 / 2')).toBeTruthy()
    // Click placed Apple inside bucket to unassign it
    fireEvent.click(view.getByText('Apple'))
    fireEvent.click(view.container.querySelector('[data-cat-item="i1"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-place="b1"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-item="i2"]')!)
    fireEvent.click(view.container.querySelector('[data-cat-place="b2"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))
    expect(view.getByText('Score: 2 / 2')).toBeTruthy()

    // Cloze & Matrix: check wrong first (unknown blank + wrong input), then accepted alias + right matrix cell
    fireEvent.click(view.container.querySelector('[data-practice-dot="cm-1"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))
    fireEvent.change(view.container.querySelector('[data-cloze-blank="b1"]')!, { target: { value: 'gold' } })
    fireEvent.change(view.container.querySelector('[data-cloze-blank="b2"]')!, { target: { value: 'Cu' } })
    fireEvent.change(view.container.querySelector('[data-matrix-cell="r1:0"]')!, { target: { value: 'solid' } })
    fireEvent.click(view.getByTestId('practice-check-btn'))

    // Matrix-only card with zero blankCols and no template/columns
    fireEvent.click(view.container.querySelector('[data-practice-dot="cm-2"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))

    // Cloze-only card with no rows (hits card.rows ?? [] fallback)
    fireEvent.click(view.container.querySelector('[data-practice-dot="cm-3"]')!)
    fireEvent.click(view.getByTestId('practice-check-btn'))

    // Submit deck and verify mastered/review counts (dotBtnMastered and dotBtnReview rendered)
    fireEvent.click(view.container.querySelector('[data-practice-dot="fc-1"]')!)
    fireEvent.click(view.getByTestId('practice-submit-deck'))
    expect(onWidgetAction).toHaveBeenCalledTimes(1)
    expect(view.getByText(en['widget.submitted'])).toBeTruthy()
  })
})

describe('MindmapWidget', () => {
  it('covers empty graph, all 3 layouts, cycles/duplicates, cross edges, pan/zoom/search, collapse/expand, keyboard, and fill-in', async () => {
    const onWidgetAction = vi.fn()
    const emptyMod = makeModule('mindmap', 'Empty Map', { nodes: [] })
    const { view, onAskAnchor } = await renderWidget(emptyMod, 'course-widget-mindmap', { onWidgetAction })
    fireEvent.click(view.getByText(en['widget.mindmap.askNode']))
    expect(onAskAnchor).not.toHaveBeenCalled()

    const mod = makeModule('mindmap', 'Concept Graph', {
      rootId: 'r',
      layout: 'tree-right',
      activeNodeId: 'm1',
      highlightedPath: ['r', 'n1', 'n2'],
      nodes: [
        { id: 'r', label: 'Very Long Root Concept Label Exceeding Limit' },
        { id: 'n1', parentId: 'r', label: 'Branch One', summary: 'Alpha summary', badge: 'core', color: '#2563eb' },
        { id: 'n2', parentId: 'n1', label: 'Leaf Two' },
        { id: 'n3', parentId: 'n2', label: 'Deep Three' },
        { id: 'n4', parentId: 'n3', label: 'Deep Four' },
        { id: 'm1', parentId: 'r', label: '?', missing: true, hint: 'Think energy', color: '#dc2626' },
        { id: 'c1', parentId: 'r', label: 'Collapsed Branch', collapsed: true },
        { id: 'c2', parentId: 'c1', label: 'Hidden Child' },
        { id: 'dup', parentId: 'r', label: 'Duplicate A' },
        { id: 'dup', parentId: 'r', label: 'Duplicate B' },
        { id: 'cyc1', parentId: 'cyc2', label: 'Cycle 1' },
        { id: 'cyc2', parentId: 'cyc1', label: 'Cycle 2' },
        { id: 'self', parentId: 'self', label: 'Self Parent' },
        { id: 'nullp', parentId: null, label: 'Null Parent' },
      ],
      edges: [
        { id: 'e1', from: 'n1', to: 'm1', label: 'relates' },
        { from: 'n2', to: 'n1' },
        { from: 'n1', to: 'missing-target' },
      ],
    })

    view.rerender(createElement(WidgetRegistry, {
      module: mod,
      onAskAnchor,
      onWidgetAction,
      t,
    }))

    // Inspector shows missing node m1; hint toggle; empty Enter no-op; non-Enter key; valid Enter fill; button fill
    fireEvent.click(view.getByText(en['widget.hint']))
    expect(view.getByText('Think energy')).toBeTruthy()
    fireEvent.click(view.getByText(en['widget.hideHint']))
    const fillInput = view.getByTestId('mindmap-fill-input')
    fireEvent.keyDown(fillInput, { key: 'Enter' })
    expect(onWidgetAction).not.toHaveBeenCalled()
    fireEvent.keyDown(fillInput, { key: 'a' })
    fireEvent.change(fillInput, { target: { value: 'ATP' } })
    fireEvent.keyDown(fillInput, { key: 'Enter' })
    expect(onWidgetAction).toHaveBeenCalledTimes(1)
    fireEvent.change(fillInput, { target: { value: 'NADH' } })
    fireEvent.click(view.getByTestId('mindmap-fill-submit'))
    expect(onWidgetAction).toHaveBeenCalledTimes(2)

    // Switch through all layouts (radial exercises shiftX/shiftY when deep nodes go negative)
    fireEvent.click(view.container.querySelector('[data-mindmap-layout="tree-down"]')!)
    fireEvent.click(view.container.querySelector('[data-mindmap-layout="radial"]')!)
    fireEvent.click(view.container.querySelector('[data-mindmap-layout="tree-right"]')!)

    // Zoom in/out, reset, expand all, collapse all
    fireEvent.click(view.getByText(en['widget.mindmap.zoomIn']))
    fireEvent.click(view.getByText(en['widget.mindmap.zoomOut']))
    fireEvent.click(view.getByText(en['widget.mindmap.resetView']))
    fireEvent.click(view.getByText(en['widget.mindmap.expandAll']))
    expect(view.container.querySelector('[data-mindmap-node="c2"]')).toBeTruthy()
    fireEvent.click(view.getByText(en['widget.mindmap.collapseAll']))
    expect(view.container.querySelector('[data-mindmap-node="c2"]')).toBeNull()
    fireEvent.click(view.getByText(en['widget.mindmap.expandAll']))

    // Search matching label, matching summary, and non-matching
    const searchInput = view.getByPlaceholderText(en['widget.mindmap.searchPlaceholder'])
    fireEvent.change(searchInput, { target: { value: 'alpha summary' } })
    fireEvent.change(searchInput, { target: { value: 'branch one' } })
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-match' } })
    fireEvent.change(searchInput, { target: { value: '' } })

    // Select node with keyboard (Enter, Space, other key), double click (with and without children), collapse toggle
    const branchNode = view.container.querySelector('[data-mindmap-node="n1"]')!
    fireEvent.keyDown(branchNode, { key: 'a' })
    fireEvent.keyDown(branchNode, { key: 'Enter' })
    fireEvent.keyDown(branchNode, { key: ' ' })
    fireEvent.doubleClick(branchNode)
    expect(view.container.querySelector('[data-mindmap-node="n2"]')).toBeNull()
    fireEvent.click(view.container.querySelector('[data-mindmap-toggle="n1"]')!)
    expect(view.container.querySelector('[data-mindmap-node="n2"]')).toBeTruthy()
    fireEvent.doubleClick(view.container.querySelector('[data-mindmap-node="n4"]')!)

    // Ask about node with summary and without summary
    fireEvent.click(view.getByText(en['widget.mindmap.askNode']))
    expect(onAskAnchor).toHaveBeenCalledTimes(1)
    fireEvent.click(view.container.querySelector('[data-mindmap-node="n4"]')!)
    fireEvent.click(view.getByText(en['widget.mindmap.askNode']))
    expect(onAskAnchor).toHaveBeenCalledTimes(2)

    // Pan canvas: pointerDown on node ignored; pointerMove without drag ignored; drag on canvas background works
    const canvasSvg = view.container.querySelector('[data-mindmap-node="n1"]')!.closest('svg')!
    const canvasWrap = canvasSvg.parentElement!
    fireEvent.pointerMove(canvasWrap, { clientX: 50, clientY: 60 })
    fireEvent.pointerDown(branchNode, { clientX: 10, clientY: 10 })
    fireEvent.pointerMove(canvasWrap, { clientX: 40, clientY: 40 })
    fireEvent.pointerDown(canvasWrap, { clientX: 10, clientY: 20 })
    fireEvent.pointerMove(canvasWrap, { clientX: 35, clientY: 50 })
    fireEvent.pointerUp(canvasWrap)

    // Render without onWidgetAction: click node and try Enter fill on missing node
    view.rerender(createElement(WidgetRegistry, {
      module: mod,
      onAskAnchor,
      onWidgetAction: undefined,
      t,
    }))
    fireEvent.click(view.container.querySelector('[data-mindmap-node="n1"]')!)
    fireEvent.click(view.container.querySelector('[data-mindmap-node="m1"]')!)
    const disabledFill = view.getByTestId('mindmap-fill-input')
    fireEvent.change(disabledFill, { target: { value: 'Blocked' } })
    fireEvent.keyDown(disabledFill, { key: 'Enter' })

    // Single-node radial layout leaves shiftX === 0 and shiftY === 0 (unshifted path)
    view.rerender(createElement(WidgetRegistry, {
      module: makeModule('mindmap', 'Single Radial', {
        rootId: 'solo',
        layout: 'radial',
        nodes: [{ id: 'solo', label: 'Center' }],
      }),
      onAskAnchor,
      onWidgetAction,
      t,
    }))
    fireEvent.click(view.container.querySelector('[data-mindmap-layout="radial"]')!)
  })
})

describe('WhiteboardWidget', () => {
  it('covers all grids, backgrounds, AI stroke primitives, drawing tools, text/crop/undo/redo/clear, reference upload, step playback, and canvas export paths', async () => {
    const createdUrls = ['blob:ref-1', 'https://example.com/ref-2.png']
    let urlIdx = 0
    const revokeSpy = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(() => createdUrls[urlIdx++] ?? 'blob:ref-extra'),
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeSpy,
    })

    const onWidgetAction = vi.fn()
    const mod = makeModule('whiteboard', 'Full Whiteboard', {
      width: 600,
      height: 400,
      grid: 'dots',
      background: 'dark',
      referenceImageUrl: 'https://example.com/initial.png',
      referenceOpacity: 0.4,
      prompt: 'Trace all shapes',
      activeStep: 1,
      strokes: [
        { id: 'p-empty', kind: 'path', step: 1 },
        { id: 'p-full', kind: 'path', points: [[10, 10], [40, 20], [80, 15]], color: '#ef4444', strokeWidth: 3, opacity: 0.8, step: 1 },
        { id: 'l-def', kind: 'line' },
        { id: 'a-def', kind: 'arrow', step: 2 },
        { id: 'a-full', kind: 'arrow', x: 20, y: 40, x2: 120, y2: 80, step: 2 },
        { id: 'r-def', kind: 'rect', step: 2 },
        { id: 'e-def', kind: 'ellipse', step: 2 },
        { id: 't-text', kind: 'text', text: 'Hello', x: 30, y: 50, step: 1 },
        { id: 't-label', kind: 'text', label: 'Fallback label', step: 1 },
        { id: 't-empty', kind: 'text', step: 1 },
      ],
    })

    const { view, onAskAnchor } = await renderWidget(mod, 'course-widget-whiteboard', { onWidgetAction })
    const svg = view.getByTestId('whiteboard-svg')

    // Zero-size rect branch in toBoardPoint, plus pointerMove/Up with no active stroke
    setSvgRect(svg, 0, 0)
    fireEvent.pointerMove(svg, { clientX: 50, clientY: 50 })
    fireEvent.pointerUp(svg)
    fireEvent.pointerDown(svg, { clientX: 50, clientY: 50 })
    fireEvent.pointerUp(svg)

    // Restore positive SVG rect
    setSvgRect(svg, 600, 400)

    // Switch through all 6 grids
    const gridSelect = view.getByLabelText(en['widget.whiteboard.grid'])
    for (const grid of ['none', 'square', 'rule-of-thirds', 'perspective', 'calligraphy', 'dots'] as const) {
      fireEvent.change(gridSelect, { target: { value: grid } })
    }

    // Color swatch and stroke width buttons
    fireEvent.click(view.getByLabelText('#dc2626'))
    fireEvent.click(view.getByRole('button', { name: '8' }))

    // Draw with every tool: pen, highlighter, arrow, rect, ellipse, eraser, text (empty then filled)
    for (const tool of ['pen', 'highlighter', 'arrow', 'rect', 'ellipse', 'eraser'] as const) {
      fireEvent.click(view.container.querySelector(`[data-wb-tool="${tool}"]`)!)
      fireEvent.pointerDown(svg, { clientX: 40, clientY: 40 })
      fireEvent.pointerMove(svg, { clientX: 140, clientY: 120 })
      fireEvent.pointerUp(svg)
    }
    fireEvent.click(view.container.querySelector('[data-wb-tool="text"]')!)
    fireEvent.pointerDown(svg, { clientX: 90, clientY: 90 })
    fireEvent.change(view.getByPlaceholderText(en['widget.whiteboard.textPrompt']), { target: { value: 'Note' } })
    fireEvent.pointerDown(svg, { clientX: 90, clientY: 90 })

    // Reference image upload: click trigger button, empty files (no-op), blob URL, second non-blob URL (revokes blob), opacity slider
    fireEvent.click(view.getByText(en['widget.whiteboard.uploadRef']))
    const fileInput = view.container.querySelector('input[type="file"]')!
    fireEvent.change(fileInput, { target: { files: [] } })
    const file1 = new File(['abc'], 'one.png', { type: 'image/png' })
    const file2 = new File(['def'], 'two.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [file1] } })
    fireEvent.change(fileInput, { target: { files: [file2] } })
    expect(revokeSpy).toHaveBeenCalledWith('blob:ref-1')
    const opacityInput = view.container.querySelector('input[type="range"]')!
    fireEvent.change(opacityInput, { target: { value: '0.75' } })

    // Ask anchor
    fireEvent.click(view.getByText(en['widget.ask']))
    expect(onAskAnchor).toHaveBeenCalledTimes(1)

    // Mock Canvas 2D getContext for full + cropped exports (including cropCtx null, empty base64, and throw)
    const mockCtx = makeMockCanvasContext()
    let getContextCalls = 0
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => {
        getContextCalls += 1
        return mockCtx
      },
    })
    Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
      configurable: true,
      writable: true,
      value: () => 'data:image/png;base64,QUJD',
    })
    fireEvent.click(view.getByTestId('whiteboard-submit-btn'))
    expect(getContextCalls).toBeGreaterThan(0)
    expect(onWidgetAction).toHaveBeenCalledTimes(1)

    // Crop toggle on/off, tiny crop (< 12px no submit), valid crop (submits)
    fireEvent.click(view.getByTestId('whiteboard-crop-btn'))
    fireEvent.click(view.getByTestId('whiteboard-crop-btn'))
    fireEvent.click(view.getByTestId('whiteboard-crop-btn'))
    fireEvent.pointerDown(svg, { clientX: 50, clientY: 50 })
    fireEvent.pointerMove(svg, { clientX: 55, clientY: 55 })
    fireEvent.pointerUp(svg)
    expect(onWidgetAction).toHaveBeenCalledTimes(1)
    fireEvent.pointerDown(svg, { clientX: 20, clientY: 20 })
    fireEvent.pointerMove(svg, { clientX: 180, clientY: 160 })
    fireEvent.pointerUp(svg)
    expect(onWidgetAction).toHaveBeenCalledTimes(2)

    // Empty data URL fallback
    Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
      configurable: true,
      writable: true,
      value: () => 'data:image/png;base64,',
    })
    fireEvent.click(view.getByTestId('whiteboard-submit-btn'))
    expect(onWidgetAction).toHaveBeenCalledTimes(3)

    // Crop where cropCtx returns null
    let callCount = 0
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => {
        callCount += 1
        return callCount === 1 ? mockCtx : null
      },
    })
    fireEvent.pointerDown(svg, { clientX: 10, clientY: 10 })
    fireEvent.pointerMove(svg, { clientX: 100, clientY: 100 })
    fireEvent.pointerUp(svg)
    expect(onWidgetAction).toHaveBeenCalledTimes(4)

    // Primary getContext returns null (both full and crop)
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => null,
    })
    fireEvent.click(view.getByTestId('whiteboard-submit-btn'))
    expect(onWidgetAction).toHaveBeenCalledTimes(5)
    fireEvent.pointerDown(svg, { clientX: 10, clientY: 10 })
    fireEvent.pointerMove(svg, { clientX: 100, clientY: 100 })
    fireEvent.pointerUp(svg)
    expect(onWidgetAction).toHaveBeenCalledTimes(6)

    // getContext throws -> catch fallback (both full and crop)
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => { throw new Error('no 2d backend') },
    })
    fireEvent.click(view.getByTestId('whiteboard-submit-btn'))
    expect(onWidgetAction).toHaveBeenCalledTimes(7)
    fireEvent.pointerDown(svg, { clientX: 10, clientY: 10 })
    fireEvent.pointerMove(svg, { clientX: 100, clientY: 100 })
    fireEvent.pointerUp(svg)
    expect(onWidgetAction).toHaveBeenCalledTimes(8)

    // Step playback: pause/play, prev/next, auto-advance to end, replay from end
    vi.useFakeTimers()
    fireEvent.click(view.getByTestId('whiteboard-play-steps'))
    fireEvent.click(view.getByTestId('whiteboard-play-steps'))
    fireEvent.click(view.getByTestId('whiteboard-play-steps'))
    act(() => { vi.advanceTimersByTime(1400) })
    expect(view.getByText('Step 2 / 2')).toBeTruthy()
    // Submit at step 2 with mock Canvas 2D so all step-2 AI primitives (arrow, rect, ellipse, defaults) rasterize
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => mockCtx,
    })
    Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
      configurable: true,
      writable: true,
      value: () => 'data:image/png;base64,QUJD',
    })
    fireEvent.click(view.getByTestId('whiteboard-submit-btn'))
    expect(onWidgetAction).toHaveBeenCalledTimes(9)
    // Replay when already at maxStep resets to step 1
    fireEvent.click(view.getByTestId('whiteboard-play-steps'))
    expect(view.getByText('Step 1 / 2')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(700) })
    expect(view.getByText('Step 2 / 2')).toBeTruthy()
    // Manual step prev/next buttons (last footer buttons before status)
    const stepBtns = view.container.querySelectorAll('footer button')
    fireEvent.click(stepBtns[0]!)
    expect(view.getByText('Step 1 / 2')).toBeTruthy()
    fireEvent.click(stepBtns[2]!)
    expect(view.getByText('Step 2 / 2')).toBeTruthy()
    vi.useRealTimers()

    // Undo / Redo / Clear
    fireEvent.click(view.getByText(en['widget.whiteboard.undo']))
    fireEvent.click(view.getByText(en['widget.whiteboard.redo']))
    fireEvent.click(view.getByText(en['widget.whiteboard.clear']))

    // Rerender with light background, allowDrawing false, no prompt, no steps (maxStep === 0), and no action sink
    // Tool is currently 'crop', so dragging >= 12px exercises submitSnapshot's onWidgetAction === undefined guard.
    view.rerender(createElement(WidgetRegistry, {
      module: makeModule('whiteboard', 'Readonly Board', {
        background: 'light',
        allowDrawing: false,
        strokes: [{ id: 's1', kind: 'line', x: 0, y: 0, x2: 10, y2: 10 }],
      }),
      onAskAnchor,
      onWidgetAction: undefined,
      t,
    }))
    expect(view.queryByRole('toolbar')).toBeNull()
    const readonlySvg = view.getByTestId('whiteboard-svg')
    setSvgRect(readonlySvg, 600, 400)
    fireEvent.pointerDown(readonlySvg, { clientX: 10, clientY: 10 })
    fireEvent.pointerMove(readonlySvg, { clientX: 80, clientY: 80 })
    fireEvent.pointerUp(readonlySvg)
    fireEvent.click(view.getByText(en['widget.ask']))

    // Submit on light background with mock Canvas 2D to cover backgroundHex('light')
    view.rerender(createElement(WidgetRegistry, {
      module: makeModule('whiteboard', 'Light Board', {
        background: 'light',
        strokes: [{ id: 's1', kind: 'line', x: 0, y: 0, x2: 10, y2: 10 }],
      }),
      onAskAnchor,
      onWidgetAction,
      t,
    }))
    fireEvent.click(view.getByTestId('whiteboard-submit-btn'))
    view.unmount()

    // Fresh mount with allowDrawing: false (tool defaults to 'pen') hits pointerDown early return
    const locked = await renderWidget(
      makeModule('whiteboard', 'Locked Board', {
        background: 'light',
        allowDrawing: false,
        strokes: [{ id: 's1', kind: 'line', x: 0, y: 0, x2: 10, y2: 10 }],
      }),
      'course-widget-whiteboard',
      { onAskAnchor, onWidgetAction },
    )
    fireEvent.pointerDown(locked.view.getByTestId('whiteboard-svg'), { clientX: 10, clientY: 10 })
    locked.view.unmount()

    // Fresh mount on paper background with maxStep === 1 and no activeStep (hits stepOverride ?? spec.activeStep ?? maxStep)
    const paper = await renderWidget(
      makeModule('whiteboard', 'Paper Board', {
        background: 'paper',
        strokes: [{ id: 's1', kind: 'line', x: 0, y: 0, x2: 10, y2: 10, step: 1 }],
      }),
      'course-widget-whiteboard',
      { onAskAnchor, onWidgetAction },
    )
    fireEvent.click(paper.view.getByTestId('whiteboard-submit-btn'))
    const file3 = new File(['ghi'], 'three.png', { type: 'image/png' })
    fireEvent.change(paper.view.container.querySelector('input[type="file"]')!, { target: { files: [file3] } })
    paper.view.unmount()
    expect(revokeSpy).toHaveBeenCalledWith('blob:ref-extra')
  })
})
