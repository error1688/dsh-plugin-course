// @vitest-environment jsdom
/**
 * Targeted client view and stage coverage suite for the 15 Course client UI/helper modules:
 * `CourseSlotViews`, `MathBoard`, `QaOverlay`, `stage-shared`, `CodeMirrorEditor`,
 * `AnnotatedCanvas`, `SourceStage`, `CourseWorkspaceViews`, `stage-helpers`,
 * `CourseMultiView`, `CodeStage`, `CoursePanels`, `CourseVoiceButton`,
 * `LearningHub`, and `CourseBundleSettings`.
 */

import { createElement, useSyncExternalStore, type ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { createFsrsCard } from '../src/fsrs.ts'
import { createInitialCourseState } from '../src/state-machine.ts'
import type {
  CanvasStageModule,
  CodeFileState,
  CourseBrainSnapshot,
  CourseExportValue,
  CourseOutlineChapter,
  CourseState,
  CourseTtsStatus,
  MathStep,
  PedagogyMode,
  SimStageState,
  SourceStageModule,
  VerifiedArtifact,
} from '../src/types.ts'
import { CourseAudioOutput, type AudioBufferLike, type AudioBufferSourceNodeLike, type AudioContextLike } from '../src/client/audio/pcm-stream-player.ts'
import { CourseAudioPreferencesStore, type CourseAudioPreferences } from '../src/client/audio/audio-preferences.ts'
import { LearningHubDueBadge, LearningHubIcon, LearningHubPage } from '../src/client/hub/LearningHub.tsx'
import { en, type NS } from '../src/client/locales.ts'
import { AnnotatedCanvas } from '../src/client/stage/AnnotatedCanvas.tsx'
import { CodeStage } from '../src/client/stage/CodeStage.tsx'
import { CourseBundleSettings, type CourseSampleSynthesizer } from '../src/client/stage/CourseBundleSettings.tsx'
import { CourseMultiView } from '../src/client/stage/CourseMultiView.tsx'
import {
  CourseCheckpointCard,
  CourseIdleHero,
  CoursePlanningCard,
  CourseRaiseHandPopover,
  CourseTranscriptDrawer,
} from '../src/client/stage/CoursePanels.tsx'
import { CourseStageTabTitle } from '../src/client/stage/CourseSlotViews.tsx'
import { CourseVoiceButton } from '../src/client/stage/CourseVoiceButton.tsx'
import {
  CourseInputDock,
  CourseSelectionAction,
  CourseToolCard,
  type CourseInputDockProps,
  type CourseSelectionActionProps,
  type CourseToolCardProps,
} from '../src/client/stage/CourseWorkspaceViews.tsx'
import { MathBoard } from '../src/client/stage/MathBoard.tsx'
import { QaOverlay } from '../src/client/stage/QaOverlay.tsx'
import { SourceStage } from '../src/client/stage/SourceStage.tsx'
import {
  audioBackendLocaleKey,
  isCourseStageTabParams,
  isEditableShortcutTarget,
  pedagogyModeLabelKey,
  phaseDotState,
  resolveDisplayedTtsBackend,
  toRemoteQaAnchor,
  triggerBrowserDownload,
} from '../src/client/stage/stage-helpers.ts'
import { formatSimAskExcerpt, useStageMarkdownAndLightboxLabels } from '../src/client/stage/stage-shared.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.client.ts'

function dueBadgeProps(props: object): ComponentProps<typeof LearningHubDueBadge> {
  return props as never
}

installJsdomResizeObserverFallback()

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

const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function makeSilentAudioCtx(): AudioContextLike {
  return {
    currentTime: 0,
    state: 'running',
    destination: {},
    createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
      const data = new Float32Array(length)
      return { duration: length / sampleRate, getChannelData: () => data }
    },
    createBufferSource(): AudioBufferSourceNodeLike {
      const listeners: (() => void)[] = []
      return {
        buffer: null,
        playbackRate: { value: 1 },
        connect() {},
        start() {
          queueMicrotask(() => {
            for (const fn of listeners) fn()
          })
        },
        stop() {},
        addEventListener(_type: 'ended', listener: () => void) {
          listeners.push(listener)
        },
      }
    },
    resume: () => Promise.resolve(),
    suspend: () => Promise.resolve(),
    close: () => Promise.resolve(),
  }
}

function makeBase64Pcm(samples: number): string {
  const bytes = new Uint8Array(samples * 2)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return globalThis.btoa(binary)
}

function makeToolBlock(
  toolName: string,
  args: Record<string, unknown>,
  options: { readonly isError?: boolean; readonly text?: string } = {},
): CourseToolCardProps['block'] {
  return {
    kind: 'tool-result',
    seq: 1,
    time: 100,
    callId: `call-${toolName}`,
    name: toolName,
    args: PartialArguments.fromObject(args),
    call: null,
    callTime: null,
    content: options.text === undefined ? [] : [{ type: 'text', text: options.text }],
    isError: options.isError ?? false,
  } as never
}

function setClipboard(clipboard: Partial<Clipboard> | undefined): () => void {
  const desc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: clipboard,
  })
  return () => {
    if (desc === undefined) Reflect.deleteProperty(globalThis.navigator, 'clipboard')
    else Object.defineProperty(globalThis.navigator, 'clipboard', desc)
  }
}

function makeFakeSim(title: string): SimStageState {
  return {
    simId: 'sim-1',
    beatId: 'b1',
    title,
    renderer: 'canvas',
    htmlBundle: '<canvas></canvas>',
    controls: [],
    params: {},
    autoPlay: false,
    aspectRatio: '16:9',
    mountRevision: 1,
  }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('stage-shared and stage-helpers full branch coverage', () => {
  it('covers formatSimAskExcerpt, useStageMarkdownAndLightboxLabels, and all stage-helpers utilities', () => {
    const { result } = renderHook(() => useStageMarkdownAndLightboxLabels(t))
    expect(result.current.markdownLabels.code?.copyLabel).toBe(en['code.copyCode'])
    expect(result.current.lightboxLabels.dialog).toBe(en['canvas.lightboxDialog'])

    const sim = makeFakeSim('Pendulum')
    expect(formatSimAskExcerpt(sim, {})).toBe('Pendulum')
    expect(formatSimAskExcerpt(sim, { L: 2, T: '2.8s' })).toBe('Pendulum (L=2, T=2.8s)')

    expect(toRemoteQaAnchor({ pane: 'math' })).toEqual({ pane: 'math' })
    expect(toRemoteQaAnchor({
      pane: 'code',
      refId: 'a.py',
      lines: [1, 2],
      excerpt: 'x = 1',
      moduleId: 'm1',
      moduleKind: 'lab',
    })).toEqual({
      pane: 'code',
      refId: 'a.py',
      lines: [1, 2],
      excerpt: 'x = 1',
      moduleId: 'm1',
      moduleKind: 'lab',
    })

    expect(phaseDotState('PLANNING')).toBe('ongoing')
    expect(phaseDotState('TEACHING')).toBe('done')
    expect(phaseDotState('COMPLETED')).toBe('done')
    expect(phaseDotState('CHECKPOINT')).toBe('warning')
    expect(phaseDotState('PAUSED_QA')).toBe('warning')
    expect(phaseDotState('IDLE')).toBe('idle')
    expect(phaseDotState(null)).toBe('idle')

    expect(audioBackendLocaleKey('host-text-to-speech')).toBe('stage.audioBackendHost')
    expect(audioBackendLocaleKey('browser-speech-synthesis')).toBe('stage.audioBackendSpeech')
    expect(audioBackendLocaleKey('silent-timer')).toBe('stage.audioBackendSilent')
    expect(audioBackendLocaleKey(null)).toBeNull()

    expect(resolveDisplayedTtsBackend({
      voiceEnabled: false,
      autoplaySilentFallback: false,
      activeBackend: 'host-text-to-speech',
      hostTtsStatus: { state: 'ready', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
      primaryBackendAvailable: true,
      browserSpeechAvailable: true,
    })).toBe('silent-timer')
    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: true,
      activeBackend: 'host-text-to-speech',
      hostTtsStatus: { state: 'ready', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
      primaryBackendAvailable: true,
      browserSpeechAvailable: true,
    })).toBe('silent-timer')
    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: false,
      activeBackend: 'browser-speech-synthesis',
      hostTtsStatus: undefined,
      primaryBackendAvailable: false,
      browserSpeechAvailable: false,
    })).toBe('browser-speech-synthesis')
    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: false,
      activeBackend: null,
      hostTtsStatus: { state: 'ready', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
      primaryBackendAvailable: false,
      browserSpeechAvailable: false,
    })).toBe('host-text-to-speech')
    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: false,
      activeBackend: null,
      hostTtsStatus: { state: 'unavailable' },
      primaryBackendAvailable: true,
      browserSpeechAvailable: true,
    })).toBe('browser-speech-synthesis')
    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: false,
      activeBackend: null,
      hostTtsStatus: { state: 'unavailable' },
      primaryBackendAvailable: true,
      browserSpeechAvailable: false,
    })).toBe('silent-timer')
    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: false,
      activeBackend: null,
      hostTtsStatus: undefined,
      primaryBackendAvailable: true,
      browserSpeechAvailable: false,
    })).toBe('host-text-to-speech')
    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: false,
      activeBackend: null,
      hostTtsStatus: undefined,
      primaryBackendAvailable: false,
      browserSpeechAvailable: true,
    })).toBe('browser-speech-synthesis')
    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: false,
      activeBackend: null,
      hostTtsStatus: undefined,
      primaryBackendAvailable: false,
      browserSpeechAvailable: false,
    })).toBe('silent-timer')

    expect(isEditableShortcutTarget(null)).toBe(false)
    expect(isEditableShortcutTarget(document)).toBe(false)
    expect(isEditableShortcutTarget(document.createElement('input'))).toBe(true)
    expect(isEditableShortcutTarget(document.createElement('textarea'))).toBe(true)
    expect(isEditableShortcutTarget(document.createElement('select'))).toBe(true)
    const editableDiv = document.createElement('div')
    Object.defineProperty(editableDiv, 'isContentEditable', { value: true })
    expect(isEditableShortcutTarget(editableDiv)).toBe(true)
    const ceParent = document.createElement('div')
    ceParent.setAttribute('contenteditable', 'true')
    const ceChild = document.createElement('span')
    ceParent.appendChild(ceChild)
    expect(isEditableShortcutTarget(ceChild)).toBe(true)
    const cmParent = document.createElement('div')
    cmParent.className = 'cm-editor'
    const cmChild = document.createElement('span')
    cmParent.appendChild(cmChild)
    expect(isEditableShortcutTarget(cmChild)).toBe(true)
    expect(isEditableShortcutTarget(document.createElement('div'))).toBe(false)

    expect(isCourseStageTabParams(null)).toBe(false)
    expect(isCourseStageTabParams('str')).toBe(false)
    expect(isCourseStageTabParams([])).toBe(false)
    expect(isCourseStageTabParams({})).toBe(false)
    expect(isCourseStageTabParams({ beatId: 123 })).toBe(false)
    expect(isCourseStageTabParams({ pane: 'bogus' })).toBe(false)
    expect(isCourseStageTabParams({ moduleId: 42 })).toBe(false)
    expect(isCourseStageTabParams({ pendingSelectionExcerpt: 99 })).toBe(false)
    expect(isCourseStageTabParams({ beatId: 'b1' })).toBe(true)
    expect(isCourseStageTabParams({ pane: 'math' })).toBe(true)
    expect(isCourseStageTabParams({ pane: 'code' })).toBe(true)
    expect(isCourseStageTabParams({ pane: 'sim' })).toBe(true)
    expect(isCourseStageTabParams({ moduleId: 'mod-1' })).toBe(true)
    expect(isCourseStageTabParams({ pendingSelectionExcerpt: 'text' })).toBe(true)

    expect(pedagogyModeLabelKey('socratic')).toBe('mode.socratic')
    expect(pedagogyModeLabelKey('unknown_mode' as PedagogyMode)).toBe('mode.lecture')

    const artifact: CourseExportValue = {
      filename: 'notes.md',
      mimeType: 'text/markdown',
      content: '# Lesson',
    }
    const origCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const origRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    try {
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: undefined })
      triggerBrowserDownload(artifact)

      const createSpy = vi.fn(() => 'blob:mock-url')
      const revokeSpy = vi.fn()
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createSpy })
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeSpy })
      triggerBrowserDownload(artifact)
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(clickSpy).toHaveBeenCalledTimes(1)
      expect(revokeSpy).toHaveBeenCalledWith('blob:mock-url')
    } finally {
      if (origCreate === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
      else Object.defineProperty(URL, 'createObjectURL', origCreate)
      if (origRevoke === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
      else Object.defineProperty(URL, 'revokeObjectURL', origRevoke)
    }
  })
})

describe('CourseSlotViews, MathBoard, AnnotatedCanvas, and SourceStage coverage', () => {
  it('covers CourseStageTabTitle null/undefined/empty planning topic fallbacks', () => {
    const emptyPlan: CourseState = { ...createInitialCourseState(), phase: 'PLANNING', planningTopic: null }
    const cases: readonly (CourseState | null | undefined)[] = [null, undefined, createInitialCourseState(), emptyPlan]
    for (const proj of cases) {
      const { container, unmount } = render(
        createElement(CourseStageTabTitle, {
          useProjection: () => proj,
          t,
        } as ComponentProps<typeof CourseStageTabTitle>),
      )
      expect(container.textContent).toContain(en['tab.title'])
      unmount()
    }
  })

  it('covers MathBoard copied state, scrollIntoView match/non-match, empty steps with highlight, and omitted onSelectStep', async () => {
    const restoreClipboard = setClipboard({ writeText: vi.fn(() => Promise.resolve()) })
    try {
      const onAskStep = vi.fn()
      const emptyView = render(
        <MathBoard steps={[]} highlightedStepId="s-missing" onAskStep={onAskStep} t={t} />,
      )
      expect(emptyView.getByText(en['math.empty'])).toBeTruthy()
      emptyView.unmount()

      const scrollSpy = vi.fn()
      const origScrollDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
      HTMLElement.prototype.scrollIntoView = scrollSpy
      try {
        const steps: readonly MathStep[] = [
          { stepId: 's1', beatId: 'b1', latex: 'a = 1', displayMode: true, derivedFrom: [] },
          { stepId: 's2', beatId: 'b1', latex: 'b = 2', label: '', displayMode: true, derivedFrom: ['s1'] },
        ]
        const view = render(
          <MathBoard steps={steps} highlightedStepId="s2" onAskStep={onAskStep} t={t} />,
        )
        expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' })

        // Click body, derived chip, copy LaTeX, and ask without onSelectStep prop
        const body = view.container.querySelector('[data-step-id="s1"] > div:last-child')
        if (body !== null) fireEvent.click(body)
        fireEvent.click(view.getByText(t('math.derivedFrom', { refs: t('math.stepBadge', { index: '1' }) })))
        const copyBtn = view.getAllByRole('button', { name: en['math.copyLatex'] })[0]!
        fireEvent.click(copyBtn)
        await waitFor(() => {
          expect(view.getByRole('button', { name: en['math.copied'] })).toBeTruthy()
        })
        fireEvent.click(view.getAllByRole('button', { name: en['math.askStep'] })[0]!)
        expect(onAskStep).toHaveBeenCalledWith(steps[0])

        // Rerender with non-matching highlightedStepId so loop finishes without calling scrollIntoView
        scrollSpy.mockClear()
        view.rerender(<MathBoard steps={steps} highlightedStepId="nope" onAskStep={onAskStep} t={t} />)
        expect(scrollSpy).not.toHaveBeenCalled()
        view.unmount()
      } finally {
        if (origScrollDesc === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
        else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', origScrollDesc)
      }

      // Exercise branch where scrollIntoView is absent on HTMLElement
      const origDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: undefined })
      try {
        render(
          <MathBoard
            steps={[{ stepId: 's1', beatId: 'b1', latex: 'x=1', displayMode: true, derivedFrom: [] }]}
            highlightedStepId="s1"
            onAskStep={onAskStep}
            t={t}
          />,
        )
      } finally {
        if (origDesc === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
        else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', origDesc)
      }
    } finally {
      restoreClipboard()
    }
  })

  it('covers AnnotatedCanvas empty state, all block kinds, fallbacks, term close/toggle, and lightbox close', () => {
    const onAskBlock = vi.fn()
    const emptyMod: CanvasStageModule = {
      kind: 'canvas',
      moduleId: 'empty-1',
      beatId: 'b1',
      title: 'Empty Canvas',
      blocks: [],
      highlightedBlockId: null,
      revision: 1,
    }
    const { rerender, getByTestId, queryByTestId, getByRole, queryByRole } = render(
      <AnnotatedCanvas module={emptyMod} onAskBlock={onAskBlock} t={t} />,
    )
    expect(getByTestId('course-annotated-canvas').textContent).toContain(en['canvas.empty'])
    fireEvent.click(getByTestId('canvas-ask-module'))
    expect(onAskBlock).toHaveBeenCalledWith(emptyMod, null)

    const fullMod: CanvasStageModule = {
      kind: 'canvas',
      moduleId: 'full-1',
      beatId: 'b1',
      title: 'Full Canvas',
      blocks: [
        { blockId: 'b-head', kind: 'heading', content: 'Section title' },
        { blockId: 'b-call', kind: 'callout', content: 'Important note' },
        { blockId: 'b-quote', kind: 'quote', content: 'A famous line' },
        {
          blockId: 'b-comp-default',
          kind: 'comparison',
          content: 'Original line',
          parallelContent: 'Translated line',
          annotations: [
            { term: 'alpha', note: 'First Greek letter' },
          ],
        },
        {
          blockId: 'b-comp-plain',
          kind: 'comparison',
          content: 'Fallback single column',
        },
        {
          blockId: 'b-img',
          kind: 'media',
          content: 'Untagged image',
          imageUrl: SAMPLE_PNG,
        },
      ],
      highlightedBlockId: null,
      revision: 1,
    }
    rerender(<AnnotatedCanvas module={fullMod} onAskBlock={onAskBlock} t={t} />)
    expect(queryByTestId('canvas-ask-block-b-head')).toBeNull()
    expect(getByTestId('course-annotated-canvas').textContent).toContain(en['canvas.parallelLabel'])

    fireEvent.click(getByTestId('canvas-ask-block-b-call'))
    expect(onAskBlock).toHaveBeenCalledWith(fullMod, fullMod.blocks[1])

    // Toggle term chip open -> close via close button -> open -> toggle same chip off
    fireEvent.click(getByTestId('canvas-term-alpha'))
    expect(getByTestId('canvas-term-popover')).toBeTruthy()
    fireEvent.click(getByRole('button', { name: en['canvas.closeAnnotation'] }))
    expect(queryByTestId('canvas-term-popover')).toBeNull()
    fireEvent.click(getByTestId('canvas-term-alpha'))
    fireEvent.click(getByTestId('canvas-term-alpha'))
    expect(queryByTestId('canvas-term-popover')).toBeNull()

    // Open and close lightbox (alt falls back to module.title)
    fireEvent.click(getByTestId('canvas-media-b-img'))
    expect(getByRole('dialog', { name: en['canvas.lightboxDialog'] })).toBeTruthy()
    fireEvent.click(getByRole('button', { name: en['canvas.lightboxClose'] }))
    expect(queryByRole('dialog', { name: en['canvas.lightboxDialog'] })).toBeNull()
  })

  it('covers SourceStage document/image/web variants, URL checks, page labels, and lightbox close', () => {
    const onAskSource = vi.fn()
    const onOpenWeb = vi.fn()

    const docSingle: SourceStageModule = {
      kind: 'source',
      moduleId: 'src-doc',
      beatId: 'b1',
      title: 'Single Page Doc',
      sourceKind: 'document',
      uri: 'notes.pdf',
      page: 2,
      revision: 1,
    }
    const { rerender, getByTestId, queryByTestId, getByRole, queryByRole } = render(
      <SourceStage module={docSingle} onAskSource={onAskSource} t={t} />,
    )
    expect(getByTestId('course-source-stage').textContent).toContain(t('source.pageSingle', { page: '2' }))
    expect(queryByTestId('course-source-open-external')).toBeNull()

    const imgData: SourceStageModule = {
      kind: 'source',
      moduleId: 'src-img-data',
      beatId: 'b1',
      title: 'Inline Diagram',
      sourceKind: 'image',
      uri: SAMPLE_PNG,
      revision: 1,
    }
    rerender(<SourceStage module={imgData} onAskSource={onAskSource} t={t} />)
    fireEvent.click(getByTestId('course-source-preview'))
    expect(getByRole('dialog', { name: en['canvas.lightboxDialog'] })).toBeTruthy()
    fireEvent.click(getByRole('button', { name: en['canvas.lightboxClose'] }))
    expect(queryByRole('dialog', { name: en['canvas.lightboxDialog'] })).toBeNull()

    const imgBlob: SourceStageModule = { ...imgData, moduleId: 'src-img-blob', uri: 'blob:http://localhost/img' }
    rerender(<SourceStage module={imgBlob} onAskSource={onAskSource} t={t} />)
    expect(getByTestId('course-source-preview')).toBeTruthy()

    const imgHttps: SourceStageModule = { ...imgData, moduleId: 'src-img-https', uri: 'https://example.com/a.png' }
    rerender(<SourceStage module={imgHttps} onAskSource={onAskSource} t={t} />)
    expect(queryByTestId('course-source-preview')).toBeNull()

    const webMod: SourceStageModule = {
      kind: 'source',
      moduleId: 'src-web',
      beatId: 'b1',
      title: 'MDN Guide',
      sourceKind: 'web',
      uri: 'https://developer.mozilla.org',
      revision: 1,
    }
    rerender(<SourceStage module={webMod} onAskSource={onAskSource} onOpenWeb={onOpenWeb} t={t} />)
    fireEvent.click(getByTestId('course-source-open-external'))
    expect(onOpenWeb).toHaveBeenCalledWith('https://developer.mozilla.org')
  })
})

describe('QaOverlay full live/mock branch coverage', () => {
  it('covers completed/error statuses, empty context/title, non-Error rejection, abort-on-reject, and turn/end summary extraction', async () => {
    const onBack = vi.fn()
    const { rerender, getByTestId, container, getByRole, unmount } = render(
      <QaOverlay
        qaSessionId="qa-completed"
        contextTitle=""
        serializedContext="   "
        question="Q"
        answerStatus="completed"
        answerText=""
        resumeBeatLabel="Beat 1"
        onBackToClass={onBack}
        t={t}
      />,
    )
    expect(container.textContent).toContain(en['qa.contextTitle'])
    expect(getByTestId('course-qa-answer').textContent).toBe(en['qa.statusCompleted'])
    expect(getByRole('button', { name: en['qa.contextExpand'] }).hasAttribute('disabled')).toBe(true)

    rerender(
      <QaOverlay
        qaSessionId="qa-error"
        contextTitle="Title"
        serializedContext="ctx"
        question="Q"
        answerStatus="error"
        answerText="Oops"
        resumeBeatLabel="Beat 1"
        onBackToClass={onBack}
        t={t}
      />,
    )
    expect(getByTestId('course-qa-overlay').getAttribute('data-qa-status')).toBe('error')

    // Reject with non-Error string
    rerender(
      <QaOverlay
        qaSessionId="qa-live-str-err"
        contextTitle="Title"
        serializedContext="ctx"
        question="Q"
        answerStatus="streaming"
        answerText=""
        resumeBeatLabel="Beat 1"
        liveSession={{
          /* oxlint-disable-next-line typescript/prefer-promise-reject-errors */
          retainSession: () => Promise.reject('raw string reject'),
          SessionProvider: ({ children }) => createElement('div', null, children),
          renderConversation: () => createElement('div', null, 'conv'),
        }}
        onBackToClass={onBack}
        t={t}
      />,
    )
    await waitFor(() => {
      expect(container.textContent).toContain('raw string reject')
    })

    // Reject after abort is ignored cleanly
    const deferredReject = Promise.withResolvers<SessionReference>()
    rerender(
      <QaOverlay
        qaSessionId="qa-live-abort-reject"
        contextTitle="Title"
        serializedContext="ctx"
        question="Q"
        answerStatus="streaming"
        answerText=""
        resumeBeatLabel="Beat 1"
        liveSession={{
          retainSession: () => deferredReject.promise,
          SessionProvider: ({ children }) => createElement('div', null, children),
          renderConversation: () => createElement('div', null, 'conv'),
        }}
        onBackToClass={onBack}
        t={t}
      />,
    )
    unmount()
    deferredReject.reject(new Error('late reject'))
    await Promise.resolve()

    // Live turn/end without candidate, then with candidate auto-expanding, then manual edit preserved
    const eventStore = createSnapshotStore<{ readonly entries: readonly Record<string, unknown>[] }>({ entries: [] })
    const binding = { eventSource: eventStore } as never as SessionReference['binding']
    const readyRef: SessionReference = {
      sessionId: SessionId('qa-turn-end'),
      binding,
      ready: Promise.resolve(binding),
      release: vi.fn(),
      [Symbol.dispose]: vi.fn(),
    }
    const liveView = render(
      <QaOverlay
        qaSessionId="qa-turn-end"
        contextTitle="Title"
        serializedContext="ctx"
        question="Q"
        answerStatus="streaming"
        answerText=""
        resumeBeatLabel="Beat 1"
        liveSession={{
          retainSession: () => Promise.resolve(readyRef),
          SessionProvider: ({ children }) => createElement('div', null, children),
          renderConversation: () => createElement('div', null, 'conv'),
        }}
        onBackToClass={onBack}
        t={t}
      />,
    )
    await act(async () => { await Promise.resolve() })

    act(() => {
      eventStore.set({
        entries: [{
          type: 'event',
          event: { seq: SessionSeq(1), time: 1, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
        }],
      })
    })
    expect(liveView.getByTestId('course-qa-overlay').getAttribute('data-qa-status')).toBe('completed')

    act(() => {
      eventStore.set({
        entries: [
          {
            type: 'event',
            event: {
              seq: SessionSeq(1),
              time: 1,
              type: 'assistant/message',
              surfaceOp: 'append',
              data: {
                turn: 1,
                step: 1,
                message: {
                  id: brandString<MessageId>('m-qa'),
                  role: 'assistant',
                  source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' },
                  content: [{ type: 'text', text: 'Mass cancels on both sides.' }],
                },
                stream: [],
              },
            },
          },
          {
            type: 'event',
            event: { seq: SessionSeq(2), time: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
          },
        ],
      })
    })
    expect((liveView.getByTestId('course-qa-summary-input') as HTMLTextAreaElement).value).toBe('Mass cancels on both sides.')

    // Manual edit overrides future automatic extraction updates
    fireEvent.change(liveView.getByTestId('course-qa-summary-input'), { target: { value: 'My own note' } })
    act(() => {
      eventStore.set({ entries: [...eventStore.getSnapshot().entries] })
    })
    expect((liveView.getByTestId('course-qa-summary-input') as HTMLTextAreaElement).value).toBe('My own note')
    liveView.unmount()
  })
})

describe('CodeMirrorEditor and CodeStage full branch coverage', () => {
  it('covers CodeMirrorEditor language aliases, caching, out-of-range highlights, null posAtCoords, and editable onChange', async () => {
    const { default: CodeMirrorEditor } = await import('../src/client/stage/CodeMirrorEditor.tsx')
    const onSelectLine = vi.fn()
    const onChange = vi.fn()
    const baseFile: CodeFileState = {
      filePath: 'a.py',
      language: 'py',
      content: 'x = 1\ny = 2',
      revision: 1,
      highlightLines: [0, 1, 1, 99],
      lastAnnotations: [],
      runOutput: null,
    }
    const { container, rerender } = render(
      <CodeMirrorEditor
        activeFile={baseFile}
        latestPatch={null}
        selectedLineNumber={1}
        editable={false}
        onSelectLine={onSelectLine}
        onChange={onChange}
      />,
    )
    const host = container.querySelector('[data-testid="course-codemirror-host"]')!
    const view = EditorView.findFromDOM(host as HTMLElement)
    expect(view).not.toBeNull()

    // Click when posAtCoords returns null -> returns false safely
    const posSpy = vi.spyOn(EditorView.prototype, 'posAtCoords').mockReturnValue(null)
    fireEvent.click(container.querySelector('.cm-content')!, { clientX: 0, clientY: 0 })
    expect(onSelectLine).not.toHaveBeenCalled()
    posSpy.mockRestore()

    // Exercise language normalization aliases + grammar cache hit (second py file)
    const langs: readonly [string, string][] = [
      ['ts', 'a.ts'],
      ['js', 'a.js'],
      ['rs', 'a.rs'],
      ['sh', 'a.sh'],
      ['zsh', 'a.zsh'],
      ['bash', 'a.bash'],
      ['sql', 'a.sql'],
      ['unknown', 'data.unknown'],
      ['py', 'b.py'],
    ]
    for (const [language, filePath] of langs) {
      rerender(
        <CodeMirrorEditor
          activeFile={{ ...baseFile, language, filePath }}
          latestPatch={null}
          selectedLineNumber={null}
          editable
          value={'x = 1\ny = 2'}
          onSelectLine={onSelectLine}
          onChange={onChange}
        />,
      )
    }

    // Trigger user edit transaction in editable mode
    act(() => {
      view?.dispatch({ changes: { from: 0, to: 1, insert: 'z' } })
    })
    expect(onChange).toHaveBeenCalledWith('z = 1\ny = 2')

    // Rerender with same doc & no selection change
    rerender(
      <CodeMirrorEditor
        activeFile={{ ...baseFile, language: 'py', filePath: 'b.py', content: 'z = 1\ny = 2' }}
        latestPatch={null}
        selectedLineNumber={null}
        editable
        value={'z = 1\ny = 2'}
        onSelectLine={onSelectLine}
        onChange={onChange}
      />,
    )
  })

  it('covers CodeStage empty state, modes, draft edit/reset, worker JS fallback, submit without output, copied state, and file switch', async () => {
    const restoreClipboard = setClipboard({ writeText: vi.fn(() => Promise.resolve()) })
    const origChannel = globalThis.MessageChannel
    interface FakePort {
      onmessage: ((ev: MessageEvent) => void) | null
      start: () => void
      close: () => void
      postMessage: (data: unknown) => void
    }
    class FakeChannel {
      port1: FakePort
      port2: FakePort
      constructor() {
        const p1: FakePort = { onmessage: null, start: () => {}, close: () => {}, postMessage() {} }
        const p2: FakePort = {
          onmessage: null,
          start: () => {},
          close: () => {},
          postMessage(data) { p1.onmessage?.(new MessageEvent('message', { data })) },
        }
        this.port1 = p1
        this.port2 = p2
      }
    }
    Object.assign(globalThis, { MessageChannel: FakeChannel })
    const origAppend = document.body.appendChild.bind(document.body)
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      const result = origAppend(node)
      if (node instanceof HTMLIFrameElement) {
        const nonce = /var NONCE = "([^"]+)"/.exec(node.srcdoc)?.[1] ?? ''
        const fakeWin = {
          postMessage(msg: { type: string; nonce: string }, _target: string, transfer?: FakePort[]) {
            if (msg.type === 'COURSE_LAB_RUN') {
              transfer?.[0]?.postMessage({
                type: 'COURSE_LAB_RESULT',
                nonce,
                result: { stdout: 'worker-ok', stderr: '', exit_code: 0 },
              })
            }
          },
        }
        Object.defineProperty(node, 'contentWindow', { configurable: true, value: fakeWin })
        queueMicrotask(() => {
          window.dispatchEvent(new MessageEvent('message', {
            source: fakeWin as WindowProxy,
            data: { type: 'COURSE_LAB_READY', nonce },
          }))
        })
      }
      return result
    })

    try {
      const onSelectFile = vi.fn()
      const onAskLine = vi.fn()
      const onSubmitCode = vi.fn<NonNullable<ComponentProps<typeof CodeStage>['onSubmitCode']>>()

      const view = render(
        <CodeStage
          files={{}}
          activeFilePath={null}
          latestPatch={null}
          onSelectFile={onSelectFile}
          onAskLine={onAskLine}
          t={t}
        />,
      )
      expect(view.container.textContent).toContain(en['code.empty'])

      // Editable JS file runnable via browser worker fallback (no onRunCode, no starterContent)
      const jsFile: CodeFileState = {
        filePath: 'app.js',
        language: 'js',
        content: 'console.log(1)',
        revision: 1,
        highlightLines: [],
        lastAnnotations: [],
        runOutput: null,
        mode: 'editable',
        runnable: true,
        localPath: 'src/app.js',
      }
      const diffFile: CodeFileState = {
        filePath: 'diff.py',
        language: 'python',
        content: Array.from({ length: 60 }, (_, i) => `new_line_${i}`).join('\n'),
        previousContent: Array.from({ length: 60 }, (_, i) => `old_line_${i}`).join('\n'),
        revision: 2,
        highlightLines: [],
        lastAnnotations: [],
        runOutput: { stdout: '', stderr: '', exit_code: 0 },
        mode: 'diff',
      }
      const fillBlankFile: CodeFileState = {
        filePath: 'blank.py',
        language: 'python',
        content: 'pass',
        revision: 1,
        highlightLines: [],
        lastAnnotations: [],
        runOutput: { stdout: '', stderr: 'only err', exit_code: 2 },
        mode: 'fill-blank',
      }
      const observeFile: CodeFileState = {
        filePath: 'obs.py',
        language: 'python',
        content: 'x = 1',
        revision: 1,
        highlightLines: [],
        lastAnnotations: [],
        runOutput: null,
        mode: 'observe',
        localPath: 'obs.py',
      }

      view.rerender(
        <CodeStage
          files={{ 'app.js': jsFile, 'diff.py': diffFile, 'blank.py': fillBlankFile, 'obs.py': observeFile }}
          activeFilePath="app.js"
          latestPatch={null}
          onSelectFile={onSelectFile}
          onAskLine={onAskLine}
          onSubmitCode={onSubmitCode}
          t={t}
        />,
      )
      await waitFor(() => {
        expect(view.container.querySelector('[data-testid="course-codemirror-host"]')).toBeTruthy()
      })

      // Copy code -> check copied label
      fireEvent.click(view.getByRole('button', { name: en['code.copyCode'] }))
      await waitFor(() => {
        expect(view.getByRole('button', { name: en['math.copied'] })).toBeTruthy()
      })

      // Submit without runOutput
      fireEvent.click(view.getByTestId('course-lab-submit'))
      await waitFor(() => {
        expect(onSubmitCode).toHaveBeenCalledWith({
          filePath: 'app.js',
          language: 'js',
          content: 'console.log(1)',
        })
      })

      // Edit draft via CodeMirror EditorView -> Reset starter button appears -> click reset
      const cmHost = view.container.querySelector('[data-testid="course-codemirror-host"]')!
      const cmView = EditorView.findFromDOM(cmHost as HTMLElement)
      if (cmView !== null) {
        act(() => {
          cmView.dispatch({ changes: { from: 0, to: 14, insert: 'console.log(2)' } })
        })
        await waitFor(() => {
          expect(view.getByTestId('course-lab-reset')).toBeTruthy()
        })
        fireEvent.click(view.getByTestId('course-lab-reset'))
      }

      // Run code via browser worker fallback
      fireEvent.click(view.getByTestId('course-lab-run'))
      await waitFor(() => {
        expect(view.container.textContent).toContain('worker-ok')
      })

      // Switch to diff file -> opens diff view by default with expand controls + empty output
      view.rerender(
        <CodeStage
          files={{ 'app.js': jsFile, 'diff.py': diffFile, 'blank.py': fillBlankFile, 'obs.py': observeFile }}
          activeFilePath="diff.py"
          latestPatch={null}
          onSelectFile={onSelectFile}
          onAskLine={onAskLine}
          t={t}
        />,
      )
      expect(view.getByTestId('course-code-diff-view')).toBeTruthy()
      expect(view.container.textContent).toContain(en['code.noOutput'])
      expect(view.container.textContent).toContain(en['code.outputTitle'])

      // Click expand button on collapsed diff context if rendered
      const expandBtns = view.container.querySelectorAll('button[aria-label*="more lines"]')
      for (const btn of expandBtns) fireEvent.click(btn)

      // Switch to fill-blank and observe files
      view.rerender(
        <CodeStage
          files={{ 'app.js': jsFile, 'diff.py': diffFile, 'blank.py': fillBlankFile, 'obs.py': observeFile }}
          activeFilePath="blank.py"
          latestPatch={null}
          onSelectFile={onSelectFile}
          onAskLine={onAskLine}
          t={t}
        />,
      )
      expect(view.container.getAttribute('data-lab-mode') ?? view.container.querySelector('section')?.getAttribute('data-lab-mode')).toBe('fill-blank')
      expect(view.container.textContent).toContain('only err')

      view.rerender(
        <CodeStage
          files={{ 'app.js': jsFile, 'diff.py': diffFile, 'blank.py': fillBlankFile, 'obs.py': observeFile }}
          activeFilePath="obs.py"
          latestPatch={null}
          onSelectFile={onSelectFile}
          onAskLine={onAskLine}
          t={t}
        />,
      )
      expect(view.container.querySelector('section')?.getAttribute('data-lab-mode')).toBe('observe')
      view.unmount()
    } finally {
      Object.assign(globalThis, { MessageChannel: origChannel })
      restoreClipboard()
    }
  })
})

describe('CourseWorkspaceViews full branch coverage', () => {
  it('covers all 12 tool card presentations, missing fallbacks, CourseInputDock phases, and CourseSelectionAction', () => {
    const openStage = vi.fn()
    const samples: readonly [string, Record<string, unknown>][] = [
      ['speak_beat', { beat_id: 'b1', sync_target: { pane: 'invalid' } }],
      ['speak_beat', { sync_target: null }],
      ['speak_beat', { sync_target: [] }],
      ['math_append_step', { latex: 'x=1' }],
      ['math_append_step', { step_id: 's1' }],
      ['stage_mount_sim', { sim_id: 'sim-1' }],
      ['stage_present', { kind: 'lab', title: 'Lab 1' }],
      ['stage_present', { kind: 'studio', title: 'Studio 1' }],
      ['stage_present', { kind: 'source', title: 'PDF 1' }],
      ['stage_present', { kind: 'widget', module_id: 'w1', widget_type: 'mindmap' }],
      ['stage_present', { kind: 'widget' }],
      ['stage_present', {}],
      ['stage_patch', { title: 'Patched' }],
      ['stage_patch', { module_id: 'mod-1' }],
      ['stage_layout', { layout: 'gallery' }],
      ['checkpoint_prompt', { question: 'Why?', anchor: { pane: 'sim' } }],
      ['learner_memory', { front: 'Front' }],
      ['learner_memory', { analogy: 'Cooking' }],
      ['learner_memory', { note: 'Remember' }],
      ['learner_memory', { action: 'list' }],
    ]
    for (const [toolName, args] of samples) {
      const { unmount } = render(
        <CourseToolCard
          {...({
            toolName,
            callId: `call-${toolName}`,
            phase: 'result',
            block: makeToolBlock(toolName, args),
            useDisclosure: () => ({ expanded: false, setExpanded: vi.fn(), toggle: vi.fn() }),
            openFile: vi.fn(),
            loadImage: vi.fn<CourseToolCardProps['loadImage']>(),
            openStage,
            t,
          } as never as CourseToolCardProps)}
        />,
      )
      unmount()
    }

    // CourseInputDock: null, undefined, PAUSED_QA, COMPLETED, empty beats, beatCount without plannedTotal
    const sid = SessionId('dock-cov')
    const openDockStage = vi.fn()
    const makeDock = (course: CourseState | null | undefined, visible = false): CourseInputDockProps => ({
      sessionId: sid,
      useProjection: () => course as CourseState | null,
      useStageVisible: sel => sel(visible ? new Set([sid]) : new Set()),
      openStage: openDockStage,
      t,
    } as CourseInputDockProps)

    const { rerender, queryByTestId, getByTestId } = render(<CourseInputDock {...makeDock(null)} />)
    expect(queryByTestId('course-input-dock')).toBeNull()
    rerender(<CourseInputDock {...makeDock(undefined)} />)
    expect(queryByTestId('course-input-dock')).toBeNull()

    const planningNoTopic: CourseState = { ...createInitialCourseState(), phase: 'PLANNING', planningTopic: null }
    rerender(<CourseInputDock {...makeDock(planningNoTopic)} />)
    expect(getByTestId('course-input-dock').textContent).toContain(en['tab.title'])

    const noPlannedTotal: CourseState = {
      ...createInitialCourseState(),
      phase: 'PAUSED_QA',
      outline: { courseId: 'c1', title: 'QA Lesson', topic: 'T', beatsCount: 0, verifiedArtifacts: [] },
      beats: [{ beatId: 'b1', beatSeq: 1, spokenScript: '', speechRate: 1, pauseAfterMs: 0 }],
    }
    rerender(<CourseInputDock {...makeDock(noPlannedTotal)} />)
    expect(getByTestId('course-input-dock').textContent).toContain(en['stage.phasePausedQa'])
    expect(getByTestId('course-input-dock').textContent).toContain(t('stage.liveBeatCount', { count: '1' }))
    fireEvent.click(getByTestId('course-input-dock-open'))
    expect(openDockStage).toHaveBeenCalledTimes(1)

    const completed: CourseState = { ...noPlannedTotal, phase: 'COMPLETED' }
    rerender(<CourseInputDock {...makeDock(completed)} />)
    expect(getByTestId('course-input-dock').textContent).toContain(en['stage.phaseCompleted'])

    // CourseSelectionAction: subagent hidden, null readText dismissed
    const mainId = SessionId('sel-main')
    const subId = SessionId('sel-sub')
    const dismiss = vi.fn()
    const teach = vi.fn()
    const subProps = {
      sessionId: subId,
      readText: () => 'hi',
      clearSelection: vi.fn(),
      dismiss,
      useSessions: (sel: (l: { byId: Record<string, { origin?: string }> }) => boolean) =>
        sel({ byId: { [subId]: { origin: 'subagent' }, [mainId]: { origin: 'user' } } }),
      teachSelectionOnStage: teach,
      t,
    } as never as CourseSelectionActionProps
    const selView = render(<CourseSelectionAction {...subProps} />)
    expect(selView.queryByTestId('course-selection-action')).toBeNull()
    selView.rerender(
      <CourseSelectionAction {...({ ...subProps, sessionId: mainId, readText: () => null })} />,
    )
    fireEvent.click(selView.getByTestId('course-selection-action'))
    expect(dismiss).toHaveBeenCalledTimes(1)
    expect(teach).not.toHaveBeenCalled()
  })
})

describe('CoursePanels full branch coverage', () => {
  it('covers CourseIdleHero, CoursePlanningCard, CourseCheckpointCard, CourseTranscriptDrawer, and CourseRaiseHandPopover', async () => {
    // 1. CourseIdleHero: completedSummary, empty prefill, empty submit, no preferences, deep pace, no onStartCourse
    const onStartCourse = vi.fn()
    const onOpenDemo = vi.fn()
    const hero = render(
      <CourseIdleHero
        onStartCourse={onStartCourse}
        onOpenDemo={onOpenDemo}
        completedSummary="Great summary"
        prefillTopic={{ topic: '', revision: 1 }}
        t={t}
      />,
    )
    expect(hero.container.textContent).toContain('Great summary')
    fireEvent.submit(hero.getByRole('textbox').closest('form')!)
    expect(onStartCourse).not.toHaveBeenCalled()

    // Submit with no preferences selected
    fireEvent.change(hero.getByRole('textbox'), { target: { value: 'Optics' } })
    await act(async () => {
      fireEvent.submit(hero.getByRole('textbox').closest('form')!)
    })
    expect(onStartCourse).toHaveBeenCalledWith('Optics')

    // Submit with only difficulty level selected (startMode and pedagogyMode undefined inside preferences)
    fireEvent.click(hero.getByTestId('course-pref-level-beginner'))
    fireEvent.change(hero.getByRole('textbox'), { target: { value: 'Waves' } })
    await act(async () => {
      fireEvent.submit(hero.getByRole('textbox').closest('form')!)
    })
    expect(onStartCourse).toHaveBeenCalledWith('Waves', {
      targetLevel: en['stage.prefLevelBeginner'],
    })
    fireEvent.click(hero.getByTestId('course-pref-level-beginner'))

    // Submit with deep pace (startMode: 'planned') and toggle style off
    fireEvent.click(hero.getByTestId('course-pref-style-socratic'))
    fireEvent.click(hero.getByTestId('course-pref-style-socratic'))
    fireEvent.click(hero.getByTestId('course-pref-pace-deep'))
    fireEvent.click(hero.getByTestId('course-pref-pace-deep'))
    fireEvent.click(hero.getByTestId('course-pref-pace-deep'))
    fireEvent.change(hero.getByRole('textbox'), { target: { value: 'Thermo' } })
    await act(async () => {
      fireEvent.submit(hero.getByRole('textbox').closest('form')!)
    })
    expect(onStartCourse).toHaveBeenCalledWith('Thermo', {
      outlineGoal: `Pace: ${en['stage.prefPaceDeep']}`,
      startMode: 'planned',
    })

    hero.rerender(<CourseIdleHero onOpenDemo={onOpenDemo} t={t} />)
    expect(hero.queryByRole('textbox')).toBeNull()
    hero.unmount()

    // 2. CoursePlanningCard: extra artifacts, chapter optional fields, reset chapterEdit on prop change, no callbacks
    const chaptersA: readonly CourseOutlineChapter[] = [
      { chapterId: 'c1', title: 'Intro', included: true, summary: 'Basics' },
      { chapterId: 'c2', title: 'Core', included: true },
    ]
    const chaptersB: readonly CourseOutlineChapter[] = [
      { chapterId: 'c1', title: 'Intro v2', included: true },
    ]
    const artifacts: readonly VerifiedArtifact[] = [
      { kind: 'math', label: 'eq1' },
      { kind: 'code', label: 'c1' },
      { kind: 'sim', label: 's1', summary: 'ok' },
      { kind: 'source', label: 'doc1', summary: 'verified' },
      { kind: 'general', label: 'note1' },
    ]
    const onUpdateChapters = vi.fn()
    const plan = render(
      <CoursePlanningCard
        topic="Physics"
        goal={null}
        targetLevel={null}
        plannedBeatsCount={0}
        verifiedArtifacts={artifacts}
        chapters={chaptersA}
        onUpdateOutlineChapters={onUpdateChapters}
        t={t}
      />,
    )
    expect(plan.container.textContent).toContain('Basics')
    expect(plan.container.textContent).toContain('verified')
    expect(plan.container.textContent).toContain('note1')
    // Toggle chapter off, then pass new chapters array reference -> resets draftChapters
    fireEvent.click(plan.getByRole('checkbox', { name: 'Intro' }))
    plan.rerender(
      <CoursePlanningCard
        topic="Physics"
        goal={null}
        targetLevel={null}
        verifiedArtifacts={artifacts}
        chapters={chaptersB}
        t={t}
      />,
    )
    expect(plan.queryByTestId('course-confirm-outline-button')).toBeNull()
    plan.unmount()

    // 3. CourseCheckpointCard: no callbacks, empty submit, predict_sim with & without snapshot, voice append
    class FakeRecognition {
      lang = ''
      interimResults = false
      continuous = false
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null
      onerror: ((e: { error?: string }) => void) | null = null
      onend: (() => void) | null = null
      private count = 0
      start() {
        this.count += 1
        const text = this.count === 1 ? 'First part' : 'Second part'
        queueMicrotask(() => {
          this.onresult?.({ results: [[{ transcript: text }]] })
          this.onend?.()
        })
      }
      stop() {}
      abort() {}
    }
    const win = window as Window & { SpeechRecognition?: typeof FakeRecognition }
    const prevRec = win.SpeechRecognition
    win.SpeechRecognition = FakeRecognition
    try {
      const onSubmitCp = vi.fn()
      const cp = render(
        <CourseCheckpointCard
          checkpoint={{ checkpointId: 'cp-sc', beatId: 'b1', kind: 'single_choice', question: 'Q?', allowSkip: false }}
          simSnapshotSummary=""
          t={t}
        />,
      )
      fireEvent.submit(cp.container.querySelector('form')!)
      expect(cp.queryByRole('radiogroup')).toBeNull()

      cp.rerender(
        <CourseCheckpointCard
          checkpoint={{ checkpointId: 'cp-sc-submit', beatId: 'b1', kind: 'single_choice', question: 'Q2?', allowSkip: false }}
          simSnapshotSummary=""
          onSubmitCheckpoint={onSubmitCp}
          t={t}
        />,
      )
      fireEvent.submit(cp.container.querySelector('form')!)
      expect(onSubmitCp).not.toHaveBeenCalled()

      cp.rerender(
        <CourseCheckpointCard
          checkpoint={{ checkpointId: 'cp-sa', beatId: 'b1', kind: 'short_answer', question: 'Explain?', allowSkip: false }}
          simSnapshotSummary=""
          onSubmitCheckpoint={onSubmitCp}
          t={t}
        />,
      )
      // Empty submit hits rawAnswer.length === 0 return
      fireEvent.submit(cp.container.querySelector('form')!)
      expect(onSubmitCp).not.toHaveBeenCalled()

      // Voice input appends into empty draft, then non-empty draft
      fireEvent.click(cp.getByTestId('course-checkpoint-voice-btn'))
      await waitFor(() => {
        expect(cp.container.querySelector('textarea')?.value).toBe('First part')
      })
      fireEvent.click(cp.getByTestId('course-checkpoint-voice-btn'))
      await waitFor(() => {
        expect(cp.container.querySelector('textarea')?.value).toBe('First part First part')
      })

      // predict_sim attaching snapshot onto empty draft
      cp.rerender(
        <CourseCheckpointCard
          checkpoint={{ checkpointId: 'cp-ps', beatId: 'b1', kind: 'predict_sim', question: 'Predict?', allowSkip: false }}
          simSnapshotSummary="L=3"
          onSubmitCheckpoint={onSubmitCp}
          t={t}
        />,
      )
      fireEvent.click(cp.getByText(en['stage.checkpointAttachSimSnapshot']))
      expect(cp.container.querySelector('textarea')?.value).toBe('L=3')
      fireEvent.click(cp.getByText(en['stage.checkpointAttachSimSnapshot']))
      expect(cp.container.querySelector('textarea')?.value).toBe('L=3 (L=3)')
      cp.unmount()

      // 4. CourseTranscriptDrawer: scrollIntoView present, search by text/beat index,
      //    no match, Escape & non-Escape, scrollIntoView absent
      const scrollSpy = vi.fn()
      const origScrollDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
      HTMLElement.prototype.scrollIntoView = scrollSpy
      try {
        const scrollDrawer = render(
          <CourseTranscriptDrawer
            beats={[
              { index: 0, beatId: 'b1', spokenScript: 'Opening hook' },
              { index: 1, beatId: 'b2', spokenScript: 'Main theorem' },
            ]}
            activeIndex={1}
            onSelectBeat={vi.fn()}
            onClose={vi.fn()}
            t={t}
          />,
        )
        expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' })
        scrollDrawer.unmount()
      } finally {
        if (origScrollDesc === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
        else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', origScrollDesc)
      }

      const onClose = vi.fn()
      const onSelectBeat = vi.fn()
      const origDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: undefined })
      try {
        const drawer = render(
          <CourseTranscriptDrawer
            beats={[
              { index: 0, beatId: 'b1', spokenScript: 'Opening hook' },
              { index: 1, beatId: 'b2', spokenScript: 'Main theorem' },
            ]}
            activeIndex={1}
            onSelectBeat={onSelectBeat}
            onClose={onClose}
            t={t}
          />,
        )
        const search = drawer.getByTestId('course-transcript-search')
        fireEvent.change(search, { target: { value: 'theorem' } })
        expect(drawer.getAllByRole('listitem')).toHaveLength(1)
        fireEvent.change(search, { target: { value: '1' } })
        expect(drawer.getAllByRole('listitem')).toHaveLength(1)
        fireEvent.change(search, { target: { value: 'zzz-none' } })
        expect(drawer.container.textContent).toContain(en['stage.transcriptNoMatch'])
        fireEvent.keyDown(drawer.getByTestId('course-transcript-drawer'), { key: 'a' })
        expect(onClose).not.toHaveBeenCalled()
        fireEvent.keyDown(drawer.getByTestId('course-transcript-drawer'), { key: 'Escape' })
        expect(onClose).toHaveBeenCalledTimes(1)
        drawer.unmount()
      } finally {
        if (origDesc === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
        else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', origDesc)
      }

      // 5. CourseRaiseHandPopover: voice append (empty + non-empty) + non-Escape key
      const onCancel = vi.fn()
      const onPopSubmit = vi.fn()
      const pop = render(
        <CourseRaiseHandPopover
          anchorLabel="Step 1"
          onSubmit={onPopSubmit}
          onCancel={onCancel}
          t={t}
        />,
      )
      fireEvent.keyDown(pop.getByTestId('course-raise-hand-popover'), { key: 'a' })
      expect(onCancel).not.toHaveBeenCalled()
      fireEvent.click(pop.getByTestId('course-raise-hand-voice-btn'))
      await waitFor(() => {
        expect((pop.getByTestId('course-raise-hand-input') as HTMLInputElement).value).toBe('First part')
      })
      fireEvent.click(pop.getByTestId('course-raise-hand-voice-btn'))
      await waitFor(() => {
        expect((pop.getByTestId('course-raise-hand-input') as HTMLInputElement).value).toBe('First part First part')
      })
      pop.unmount()
    } finally {
      if (prevRec === undefined) delete win.SpeechRecognition
      else win.SpeechRecognition = prevRec
    }
  })
})

describe('CourseMultiView full branch coverage', () => {
  it('covers notes copy success/timer/failure/missing clipboard, exports, speakers, empty audio, and mindmap/flashcard fallbacks', async () => {
    const emptyState = createInitialCourseState()
    const onExport = vi.fn()
    const onSelectBeat = vi.fn()
    const onTogglePlay = vi.fn()
    const onAskAnchor = vi.fn()

    // 1. Notes without clipboard, then reject, then resolve + reset timer
    const restoreNoClip = setClipboard(undefined)
    const view = render(
      <CourseMultiView
        viewMode="notes"
        courseState={emptyState}
        activeBeatIndex={0}
        isPlaying={false}
        playbackRate={1}
        onSelectBeat={onSelectBeat}
        onTogglePlay={onTogglePlay}
        onAskAnchor={onAskAnchor}
        t={t}
      />,
    )
    fireEvent.click(view.getByTestId('course-notes-copy'))
    expect(view.queryByTestId('course-export-md')).toBeNull()
    restoreNoClip()

    const navDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    try {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: undefined })
      fireEvent.click(view.getByTestId('course-notes-copy'))
    } finally {
      if (navDesc !== undefined) Object.defineProperty(globalThis, 'navigator', navDesc)
    }

    const restoreRej = setClipboard({ writeText: vi.fn(() => Promise.reject(new Error('denied'))) })
    fireEvent.click(view.getByTestId('course-notes-copy'))
    await Promise.resolve()
    restoreRej()

    const restoreOk = setClipboard({ writeText: vi.fn(() => Promise.resolve()) })
    vi.useFakeTimers()
    view.rerender(
      <CourseMultiView
        viewMode="notes"
        courseState={emptyState}
        activeBeatIndex={0}
        isPlaying={false}
        playbackRate={1}
        onSelectBeat={onSelectBeat}
        onTogglePlay={onTogglePlay}
        onAskAnchor={onAskAnchor}
        onExport={onExport}
        t={t}
      />,
    )
    fireEvent.click(view.getByTestId('course-notes-copy'))
    await act(async () => { await Promise.resolve() })
    expect(view.getByTestId('course-notes-copy').textContent).toContain(en['math.copied'])
    act(() => { vi.advanceTimersByTime(1700) })
    expect(view.getByTestId('course-notes-copy').textContent).toContain(en['view.copyMarkdown'])
    vi.useRealTimers()
    restoreOk()

    fireEvent.click(view.getByTestId('course-export-md'))
    fireEvent.click(view.getByTestId('course-export-html'))
    expect(onExport).toHaveBeenCalledWith('markdown')
    expect(onExport).toHaveBeenCalledWith('offline_html')

    // 2. Mindmap fallback title & Flashcards export
    view.rerender(
      <CourseMultiView
        viewMode="mindmap"
        courseState={{ ...emptyState, planningTopic: 'Fallback Topic' }}
        activeBeatIndex={0}
        isPlaying={false}
        playbackRate={1}
        onSelectBeat={onSelectBeat}
        onTogglePlay={onTogglePlay}
        onAskAnchor={onAskAnchor}
        t={t}
      />,
    )
    expect(view.getByTestId('course-multiview-mindmap')).toBeTruthy()

    view.rerender(
      <CourseMultiView
        viewMode="flashcards"
        courseState={emptyState}
        activeBeatIndex={0}
        isPlaying={false}
        playbackRate={1}
        onSelectBeat={onSelectBeat}
        onTogglePlay={onTogglePlay}
        onAskAnchor={onAskAnchor}
        onExport={onExport}
        t={t}
      />,
    )
    fireEvent.click(view.getByTestId('course-export-anki'))
    expect(onExport).toHaveBeenCalledWith('anki_csv')

    // 3. Audio empty state & speakers (host, cohost, character_a, character_b, undefined) + isPlaying true + row click
    view.rerender(
      <CourseMultiView
        viewMode="audio"
        courseState={emptyState}
        activeBeatIndex={0}
        isPlaying={true}
        playbackRate={1.25}
        onSelectBeat={onSelectBeat}
        onTogglePlay={onTogglePlay}
        onAskAnchor={onAskAnchor}
        t={t}
      />,
    )
    expect(view.container.textContent).toContain(en['view.audioEmpty'])
    expect(view.container.textContent).toContain(en['tab.title'])

    const multiSpeakerState: CourseState = {
      ...emptyState,
      planningTopic: 'Dialogue',
      beats: [
        { beatId: 'b1', beatSeq: 1, spokenScript: 'One', speechRate: 1, pauseAfterMs: 0, speaker: 'host' },
        { beatId: 'b2', beatSeq: 2, spokenScript: 'Two', speechRate: 1, pauseAfterMs: 0, speaker: 'cohost' },
        { beatId: 'b3', beatSeq: 3, spokenScript: 'Three', speechRate: 1, pauseAfterMs: 0, speaker: 'character_a' },
        { beatId: 'b4', beatSeq: 4, spokenScript: 'Four', speechRate: 1, pauseAfterMs: 0, speaker: 'character_b' },
        { beatId: 'b5', beatSeq: 5, spokenScript: 'Five', speechRate: 1, pauseAfterMs: 0 },
      ],
    }
    view.rerender(
      <CourseMultiView
        viewMode="audio"
        courseState={multiSpeakerState}
        activeBeatIndex={2}
        isPlaying={true}
        playbackRate={1.5}
        onSelectBeat={onSelectBeat}
        onTogglePlay={onTogglePlay}
        onAskAnchor={onAskAnchor}
        t={t}
      />,
    )
    expect(view.getByTestId('course-audio-beat-3').textContent).toContain(en['view.speakerCharA'])
    expect(view.getByTestId('course-audio-beat-4').textContent).toContain(en['view.speakerCharB'])
    fireEvent.click(view.getByTestId('course-audio-beat-2'))
    expect(onSelectBeat).toHaveBeenCalledWith(1)
    fireEvent.click(view.getByTestId('course-audio-play-toggle'))
    expect(onTogglePlay).toHaveBeenCalledTimes(1)
  })
})

describe('CourseVoiceButton full Host STT and browser STT branch coverage', () => {
  it('covers unavailable, Host STT start/stop/empty/errors/unmount, and browser STT stop/errors/unmount', async () => {
    const onTranscript = vi.fn()
    const unavailable = render(<CourseVoiceButton onTranscript={onTranscript} t={t} />)
    expect(unavailable.getByTestId('course-voice-input-btn').getAttribute('aria-label')).toBe(en['voice.unavailable'])
    unavailable.unmount()

    // Install fake mic + MediaRecorder + AudioContext for Host STT path
    const origMediaDevices = Object.getOwnPropertyDescriptor(globalThis.navigator, 'mediaDevices')
    const origMediaRecorder = globalThis.MediaRecorder
    const origAudioContext = globalThis.window.AudioContext
    let getUserMediaImpl: () => Promise<MediaStream> = () => Promise.resolve({
      getTracks: () => [{ stop: vi.fn() }],
    } as never)

    class FakeMediaRecorder {
      state: RecordingState = 'inactive'
      mimeType = 'audio/webm'
      ondataavailable: ((e: BlobEvent) => void) | null = null
      private stopListeners: (() => void)[] = []
      start() {
        this.state = 'recording'
        this.ondataavailable?.({ data: new Blob([new Uint8Array(10)], { type: 'audio/webm' }) } as BlobEvent)
      }
      stop() {
        this.state = 'inactive'
        for (const fn of this.stopListeners) fn()
        this.stopListeners = []
      }
      addEventListener(_type: 'stop', fn: () => void) {
        this.stopListeners.push(fn)
      }
    }
    class FakeDecodeAudioContext {
      decodeAudioData() {
        return Promise.resolve({
          sampleRate: 16_000,
          getChannelData: () => new Float32Array([0, 0.1, -0.1]),
        })
      }
      close() { return Promise.resolve() }
    }

    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => getUserMediaImpl() },
    })
    Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, writable: true, value: FakeMediaRecorder })
    Object.defineProperty(globalThis.window, 'AudioContext', { configurable: true, writable: true, value: FakeDecodeAudioContext })

    try {
      // 1. startMicWavRecording fails with Error and non-Error
      const onTranscribe = vi.fn<NonNullable<ComponentProps<typeof CourseVoiceButton>['onTranscribeVoice']>>()
      const hostView = render(
        <CourseVoiceButton
          onTranscript={onTranscript}
          onTranscribeVoice={onTranscribe}
          hostSttAvailable
          language="en"
          t={t}
        />,
      )
      getUserMediaImpl = () => Promise.reject(new Error('mic denied'))
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn-error').textContent).toBe('mic denied')
      })

      /* oxlint-disable-next-line typescript/prefer-promise-reject-errors */
      getUserMediaImpl = () => Promise.reject('non-error mic')
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn-error').textContent).toBe('non-error mic')
      })

      // 2. Record -> stop -> transcribe non-empty with language
      getUserMediaImpl = () => Promise.resolve({ getTracks: () => [{ stop: vi.fn() }] } as never)
      onTranscribe.mockResolvedValueOnce({ text: '  Hello tutor  ', audioSeconds: 1, inferenceSeconds: 0.1 })
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('recording')
      })
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(onTranscript).toHaveBeenCalledWith('Hello tutor')
      })
      expect(onTranscribe).toHaveBeenCalledWith(expect.objectContaining({ language: 'en' }), expect.any(AbortSignal))

      // 3. Record -> stop -> empty transcript ignored (and without language)
      hostView.rerender(
        <CourseVoiceButton onTranscript={onTranscript} onTranscribeVoice={onTranscribe} hostSttAvailable t={t} />,
      )
      onTranscript.mockClear()
      onTranscribe.mockResolvedValueOnce({ text: '   ', audioSeconds: 1, inferenceSeconds: 0.1 })
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('recording')
      })
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('idle')
      })
      expect(onTranscript).not.toHaveBeenCalled()

      // 4. Transcribe rejects with Error & non-Error
      onTranscribe.mockRejectedValueOnce(new Error('stt boom'))
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('recording')
      })
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn-error').textContent).toBe('stt boom')
      })

      onTranscribe.mockRejectedValueOnce('raw stt err')
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('recording')
      })
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn-error').textContent).toBe('raw stt err')
      })

      // 5. Unmount while transcribing aborts cleanly
      const pendingStt = Promise.withResolvers<{ text: string; audioSeconds: number; inferenceSeconds: number }>()
      onTranscribe.mockImplementationOnce(() => pendingStt.promise)
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('recording')
      })
      fireEvent.click(hostView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(hostView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('transcribing')
      })
      hostView.unmount()
      pendingStt.reject(new Error('aborted'))
      await Promise.resolve()
    } finally {
      if (origMediaDevices === undefined) Reflect.deleteProperty(globalThis.navigator, 'mediaDevices')
      else Object.defineProperty(globalThis.navigator, 'mediaDevices', origMediaDevices)
      Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, writable: true, value: origMediaRecorder })
      Object.defineProperty(globalThis.window, 'AudioContext', { configurable: true, writable: true, value: origAudioContext })
    }

    // Browser SpeechRecognition path: manual stop, empty result, error, abort on unmount
    let mode: 'stop-empty' | 'error' | 'hang' = 'stop-empty'
    class FakeSpeechRec {
      lang = ''
      interimResults = false
      continuous = false
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null
      onerror: ((e: { error?: string }) => void) | null = null
      onend: (() => void) | null = null
      start() {
        if (mode === 'error') {
          queueMicrotask(() => { this.onerror?.({ error: 'network' }) })
        }
      }
      stop() {
        this.onend?.()
      }
      abort() {}
    }
    const win = window as Window & { SpeechRecognition?: typeof FakeSpeechRec }
    const prevRec = win.SpeechRecognition
    win.SpeechRecognition = FakeSpeechRec
    try {
      onTranscript.mockClear()
      const brView = render(<CourseVoiceButton onTranscript={onTranscript} t={t} />)
      // Click to start, click again to call recognition.stop() -> empty transcript ignored
      fireEvent.click(brView.getByTestId('course-voice-input-btn'))
      expect(brView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('recording')
      fireEvent.click(brView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(brView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('idle')
      })
      expect(onTranscript).not.toHaveBeenCalled()

      mode = 'error'
      fireEvent.click(brView.getByTestId('course-voice-input-btn'))
      await waitFor(() => {
        expect(brView.getByTestId('course-voice-input-btn-error').textContent).toContain('network')
      })

      mode = 'hang'
      fireEvent.click(brView.getByTestId('course-voice-input-btn'))
      expect(brView.getByTestId('course-voice-input-btn').getAttribute('data-voice-phase')).toBe('recording')
      brView.unmount()
    } finally {
      if (prevRec === undefined) delete win.SpeechRecognition
      else win.SpeechRecognition = prevRec
    }
  })
})

describe('LearningHub full branch coverage', () => {
  it('covers icon, badge edge cases, empty brain fallback, library progress variants, reviews, star map edges, and profile guards', async () => {
    const icon = render(<LearningHubIcon {...({ size: 16, active: false, wide: false, panelId: 'course-hub' as MainPanelId } as never as ComponentProps<typeof LearningHubIcon>)} />)
    expect(icon.container.querySelector('svg')).toBeTruthy()
    icon.unmount()

    const badgeNoHook = render(
      <LearningHubDueBadge
        {...dueBadgeProps({ wide: true, active: false, t })}
      />,
    )
    expect(badgeNoHook.queryByTestId('course-hub-due-badge')).toBeNull()
    badgeNoHook.rerender(
      <LearningHubDueBadge
        {...dueBadgeProps({
          wide: true,
          active: false,
          useBrain: (sel: (s: CourseBrainSnapshot) => unknown) => sel({
            version: 1,
            profile: { displayName: '', background: '', preferredLanguage: 'zh', defaultPedagogyMode: 'lecture', analogies: [], updatedAt: '' },
            masteryNodes: [],
            masteryEdges: [],
            courses: [],
            cards: [],
            dueCount: 120,
          }),
          t,
        })}
      />,
    )
    expect(badgeNoHook.getByTestId('course-hub-due-badge').textContent).toBe('99+')
    badgeNoHook.unmount()

    // Empty brain fallback when useBrain is omitted
    const emptyHub = render(<LearningHubPage t={t} />)
    expect(emptyHub.getByTestId('course-hub-library-empty')).toBeTruthy()
    fireEvent.click(emptyHub.getByTestId('course-hub-tab-reviews'))
    expect(emptyHub.getByTestId('course-hub-reviews-no-cards')).toBeTruthy()
    emptyHub.unmount()

    const dueCard = createFsrsCard({
      cardId: 'card-x',
      front: 'Eigenvalue',
      back: 'Scalar factor of eigenvector',
    }, Date.now() - 60_000)

    const brain: CourseBrainSnapshot = {
      version: 2,
      profile: {
        displayName: 'Sam',
        background: 'Math',
        preferredLanguage: 'en',
        defaultPedagogyMode: 'lecture',
        analogies: ['chess'],
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      masteryNodes: [
        { conceptId: 'a', label: 'A', domain: 'math', score: 0.9, attempts: 3, lastReviewedAt: '', notes: 'Solid' },
        { conceptId: 'b', label: 'B', domain: 'math', score: 0.55, attempts: 1, lastReviewedAt: '' },
        { conceptId: 'c', label: 'C', domain: 'math', score: 0.2, attempts: 1, lastReviewedAt: '' },
      ],
      masteryEdges: [
        { edgeId: 'e1', fromConceptId: 'missing', toConceptId: 'b', relation: 'related' },
        { edgeId: 'e2', fromConceptId: 'a', toConceptId: 'a', relation: 'part_of' },
        { edgeId: 'e3', fromConceptId: 'a', toConceptId: 'b', relation: 'prerequisite' },
        { edgeId: 'e4', fromConceptId: 'c', toConceptId: 'b', relation: 'related' },
      ],
      courses: [
        {
          sessionId: SessionId('s1'),
          courseId: 'c1',
          title: 'Done Zero Beats',
          topic: 'T1',
          phase: 'COMPLETED',
          beatsCompleted: 0,
          totalBeats: 0,
          errorNotes: [],
          updatedAt: '',
        },
        {
          sessionId: SessionId('s2'),
          courseId: 'c2',
          title: 'Teaching Zero Beats',
          topic: 'T2',
          phase: 'TEACHING',
          beatsCompleted: 0,
          totalBeats: 0,
          errorNotes: [],
          updatedAt: '',
        },
      ],
      cards: [dueCard],
      dueCount: 1,
    }

    const onSchedule = vi.fn<NonNullable<ComponentProps<typeof LearningHubPage>['onScheduleReview']>>()
      .mockResolvedValueOnce({ scheduled: false, title: '', dueCardCount: 1 })
      .mockRejectedValueOnce(new Error('schedule down'))
    const onUpsertMastery = vi.fn(async () => {})
    const onReviewCard = vi.fn(async () => ({
      card: dueCard,
      intervalDays: 0,
      retrievability: 1,
      dueCount: 1,
    }))
    const onUpdateProfile = vi.fn(async () => {})

    const origDtf = Intl.DateTimeFormat
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation((...args) => {
      const real = new origDtf(...args)
      return new Proxy(real, {
        get(target, prop, receiver) {
          if (prop === 'resolvedOptions') {
            return () => ({ ...target.resolvedOptions(), timeZone: '' })
          }
          const value = Reflect.get(target, prop, receiver) as (...fnArgs: never[]) => never
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    })

    const hub = render(
      <LearningHubPage
        useBrain={sel => sel(brain)}
        onReviewCard={onReviewCard}
        onScheduleReview={onSchedule}
        onUpsertMastery={onUpsertMastery}
        onUpdateProfile={onUpdateProfile}
        t={t}
      />,
    )
    expect(hub.getByTestId('course-hub-item-c1')).toBeTruthy()
    expect(hub.getByTestId('course-hub-item-c2')).toBeTruthy()

    // Reviews: schedule unavailable (false then throw), keyboard flip (Enter, Space, ignore 'a'), rate 1 (10 min interval)
    fireEvent.click(hub.getByTestId('course-hub-tab-reviews'))
    fireEvent.click(hub.getByTestId('course-hub-schedule-btn'))
    await waitFor(() => {
      expect(hub.getByTestId('course-hub-schedule-receipt').textContent).toBe(en['hub.scheduleUnavailable'])
    })
    fireEvent.click(hub.getByTestId('course-hub-schedule-btn'))
    await waitFor(() => {
      expect(onSchedule).toHaveBeenCalledTimes(2)
    })

    const card = hub.getByTestId('course-hub-review-card')
    fireEvent.keyDown(card, { key: 'a' })
    expect(hub.queryByTestId('course-hub-review-back')).toBeNull()
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(hub.getByTestId('course-hub-review-back')).toBeTruthy()
    fireEvent.keyDown(card, { key: ' ' })
    expect(hub.queryByTestId('course-hub-review-back')).toBeNull()
    fireEvent.click(hub.getByTestId('course-hub-rate-1'))
    await waitFor(() => {
      expect(onReviewCard).toHaveBeenCalledWith('card-x', 1)
    })

    // Star map: empty submit guard, add concept with empty domain ('general') and explicit domain, and ask anchor
    fireEvent.click(hub.getByTestId('course-hub-tab-starmap'))
    const labelInput = hub.getByPlaceholderText(en['hub.addConceptPlaceholder'])
    const domainInput = hub.getByPlaceholderText(en['hub.addDomainPlaceholder'])
    fireEvent.submit(labelInput.closest('form')!)
    expect(onUpsertMastery).not.toHaveBeenCalled()
    fireEvent.change(labelInput, { target: { value: 'Determinant' } })
    fireEvent.submit(labelInput.closest('form')!)
    await waitFor(() => {
      expect(onUpsertMastery).toHaveBeenCalledWith({ label: 'Determinant', domain: 'general', score: 0.5 })
    })
    fireEvent.change(labelInput, { target: { value: 'Trace' } })
    fireEvent.change(domainInput, { target: { value: 'linear' } })
    fireEvent.submit(labelInput.closest('form')!)
    await waitFor(() => {
      expect(onUpsertMastery).toHaveBeenCalledWith({ label: 'Trace', domain: 'linear', score: 0.5 })
    })
    const askNodeBtn = await hub.findByRole('button', { name: en['widget.mindmap.askNode'] })
    fireEvent.click(askNodeBtn)

    // Switch back to Library tab to cover handleSelectLibrary
    fireEvent.click(hub.getByTestId('course-hub-tab-library'))
    expect(hub.getByTestId('course-hub-item-c1')).toBeTruthy()

    // Profile: edit name/background, add empty & duplicate analogy, remove analogy, save
    fireEvent.click(hub.getByTestId('course-hub-tab-profile'))
    fireEvent.change(hub.getByLabelText(en['hub.profileName']), { target: { value: 'Jordan' } })
    fireEvent.change(hub.getByLabelText(en['hub.profileBackground']), { target: { value: 'CS' } })
    fireEvent.click(hub.getByTestId('course-hub-add-analogy'))
    fireEvent.change(hub.getByTestId('course-hub-analogy-input'), { target: { value: 'chess' } })
    fireEvent.click(hub.getByTestId('course-hub-add-analogy'))
    fireEvent.click(hub.getByRole('button', { name: en['hub.removeAnalogy'] }))
    fireEvent.click(hub.getByTestId('course-hub-save-profile'))
    await waitFor(() => {
      expect(onUpdateProfile).toHaveBeenCalledWith({
        displayName: 'Jordan',
        background: 'CS',
        preferredLanguage: 'en',
        defaultPedagogyMode: 'lecture',
        analogies: [],
      })
    })
    hub.unmount()
  })
})

describe('CourseBundleSettings full branch coverage', () => {
  it('covers default fallbacks, sign-in banner, voice options/errors, silent switch, and sample preview/stop/errors', async () => {
    // 1. All optional props omitted
    const empty = render(<CourseBundleSettings t={t} />)
    expect(empty.getByText(en['settings.ttsFallback'])).toBeTruthy()
    expect(empty.getByText(en['settings.sttBrowser'])).toBeTruthy()
    empty.unmount()

    const prefsStore = new CourseAudioPreferencesStore({ voiceMode: 'stale-voice', playbackRate: 1, silentMode: false }, false)
    const ttsStore = createSnapshotStore<CourseTtsStatus>({ state: 'sign-in-required' })
    const sttStore = createSnapshotStore({ available: false, languages: [] as readonly string[] })
    const signInStore = createSnapshotStore(false)
    const audioOut = new CourseAudioOutput({ createContext: () => makeSilentAudioCtx() })
    const signIn = vi.fn()
    const configureVoice = vi.fn<(voice: string) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('refused'))
    const updatePreferences = vi.fn((patch: Partial<CourseAudioPreferences>) => { prefsStore.update(patch) })

    let sampleMode: 'ok' | 'hang' | 'err' | 'str-err' | 'abort-frame' = 'ok'
    const disposeSpy = vi.fn()
    const synthesizeSample: CourseSampleSynthesizer = (_voice, _lang, signal) => {
      if (sampleMode === 'str-err') {
        throw 'raw sample fail'
      }
      if (sampleMode === 'err') {
        return {
          [Symbol.asyncIterator]() {
            return { next: () => Promise.reject(new Error('sample boom')) }
          },
        }
      }
      if (sampleMode === 'abort-frame') {
        return {
          dispose: disposeSpy,
          [Symbol.asyncIterator]() {
            let sent = false
            return {
              next: () => {
                if (sent) return Promise.resolve({ value: undefined, done: true })
                sent = true
                return new Promise((resolve) => {
                  signal.addEventListener('abort', () => {
                    resolve({ value: { pcm: makeBase64Pcm(8), sampleRate: 24_000 }, done: false })
                  }, { once: true })
                })
              },
            }
          },
        }
      }
      if (sampleMode === 'hang') {
        return {
          dispose: disposeSpy,
          [Symbol.asyncIterator]() {
            return { next: () => new Promise(() => {}) }
          },
        }
      }
      let idx = 0
      return {
        dispose: disposeSpy,
        [Symbol.asyncIterator]() {
          return {
            next() {
              idx += 1
              if (idx === 1) return Promise.resolve({ value: { pcm: globalThis.btoa('x'), sampleRate: 24_000 }, done: false })
              if (idx === 2) return Promise.resolve({ value: { pcm: makeBase64Pcm(8), sampleRate: 24_000 }, done: false })
              return Promise.resolve({ value: undefined, done: true })
            },
          }
        },
      }
    }

    const useStore = <T,>(store: { getSnapshot(): T; subscribe(fn: () => void): () => void }) =>
      <S,>(sel: (s: T) => S): S => sel(useSyncExternalStore(fn => store.subscribe(fn), () => store.getSnapshot()))

    const view = render(
      <CourseBundleSettings
        useAudioPreferences={useStore(prefsStore)}
        useTtsStatus={useStore(ttsStore)}
        useSttStatus={useStore(sttStore)}
        useAccountSignIn={useStore(signInStore)}
        updatePreferences={updatePreferences}
        configureVoice={configureVoice}
        signIn={signIn}
        synthesizeSample={synthesizeSample}
        audioOutput={audioOut}
        t={t}
      />,
    )
    expect(view.getByTestId('course-settings-signin-banner')).toBeTruthy()
    expect(view.queryByTestId('course-settings-signin-btn')).toBeNull()

    act(() => {
      signInStore.set(true)
    })
    fireEvent.click(view.getByTestId('course-settings-signin-btn'))
    expect(signIn).toHaveBeenCalledTimes(1)

    act(() => {
      ttsStore.set({
        state: 'ready',
        synthesis: { voices: ['dual', 'stella', 'nova'], voice: 'stella', sampleRate: 24_000 },
      })
    })
    // Select stella (ok), nova (rejected -> shows error), then dual (no configureVoice call)
    fireEvent.click(view.getByText(en['settings.voiceStella']))
    await waitFor(() => {
      expect(configureVoice).toHaveBeenCalledWith('stella')
    })
    fireEvent.click(view.getByText('nova'))
    await waitFor(() => {
      expect(view.getByTestId('course-settings-voice-error')).toBeTruthy()
    })
    fireEvent.click(view.getByText(en['settings.voiceDual']))
    expect(configureVoice).toHaveBeenCalledTimes(2)

    // Toggle silent mode Switch
    fireEvent.click(view.getByRole('switch', { name: en['settings.silentModeLabel'] }))
    expect(updatePreferences).toHaveBeenCalledWith({ silentMode: true })

    // Sample preview: ok (skips <2-byte frame, plays >=2-byte frame, calls dispose)
    // Disable silent mode first because preview is intentionally disabled when silentMode is on.
    fireEvent.click(view.getByRole('switch', { name: en['settings.silentModeLabel'] }))
    expect(updatePreferences).toHaveBeenCalledWith({ silentMode: false })

    fireEvent.click(view.getByTestId('course-settings-sample-btn'))
    await waitFor(() => {
      expect(disposeSpy).toHaveBeenCalledTimes(1)
    })

    // Sample preview: Error and non-Error rejections
    sampleMode = 'err'
    fireEvent.click(view.getByTestId('course-settings-sample-btn'))
    await waitFor(() => {
      expect(view.container.textContent).toContain('sample boom')
    })

    sampleMode = 'str-err'
    fireEvent.click(view.getByTestId('course-settings-sample-btn'))
    await waitFor(() => {
      expect(view.container.textContent).toContain('raw sample fail')
    })

    // Sample preview: abort-frame yields after abort (hits decodeFrames break)
    sampleMode = 'abort-frame'
    fireEvent.click(view.getByTestId('course-settings-sample-btn'))
    expect(view.getByTestId('course-settings-sample-btn').textContent).toContain(en['settings.stopSample'])
    fireEvent.click(view.getByTestId('course-settings-sample-btn'))
    await act(async () => { await Promise.resolve() })
    expect(view.getByTestId('course-settings-sample-btn').textContent).toContain(en['settings.previewVoice'])

    // Sample preview: hang -> click stop button mid-sample
    sampleMode = 'hang'
    fireEvent.click(view.getByTestId('course-settings-sample-btn'))
    expect(view.getByTestId('course-settings-sample-btn').textContent).toContain(en['settings.stopSample'])
    fireEvent.click(view.getByTestId('course-settings-sample-btn'))
    expect(view.getByTestId('course-settings-sample-btn').textContent).toContain(en['settings.previewVoice'])

    view.unmount()
    audioOut.dispose()
  })
})
