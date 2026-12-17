// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { AnnotatedCanvas } from '../src/client/stage/AnnotatedCanvas.tsx'
import { CodeStage } from '../src/client/stage/CodeStage.tsx'
import { CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { CourseToolCard } from '../src/client/stage/CourseWorkspaceViews.tsx'
import { en } from '../src/client/locales.ts'
import { SimStage } from '../src/client/stage/SimStage.tsx'
import { SourceStage } from '../src/client/stage/SourceStage.tsx'
import type { ComponentType } from 'react'
import type { CourseLocaleKey } from '../src/client/locales.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import type {
  AnnotatedBlock,
  AnnotatedTerm,
  CanvasStageModule,
  CodeFileState,
  CodeRunOutput,
  CourseState,
  SimStageState,
  SourceStageModule,
} from '../src/types.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.ts'

installJsdomResizeObserverFallback()

const LooseToolCard = CourseToolCard as unknown as ComponentType<Record<string, unknown>>

function t(key: CourseLocaleKey, params?: Record<string, string>): string {
  let text = en[key]
  if (params !== undefined) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, v)
    }
  }
  return text
}

const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const STUDIO_HTML = '<div id="root">Demo</div><script>window.DshSim.onInit(()=>{})</script>'

afterEach(() => {
  cleanup()
})

describe('Phase B Client UI: AnnotatedCanvas, Editable/Diff Lab, Open Studio, SourceStage, Dynamic Stage & Tiered Launch', () => {
  it('B2 AnnotatedCanvas renders parallel translations, opens term pop-cards, zooms media, and asks anchored Q&A', () => {
    const onAskBlock = vi.fn<(module: CanvasStageModule, block: AnnotatedBlock | null, term?: AnnotatedTerm) => void>()
    const mod: CanvasStageModule = {
      kind: 'canvas',
      moduleId: 'poem-1',
      beatId: 'b1',
      title: 'Classical Poem Close Reading',
      subtitle: 'Tang Dynasty',
      markdown: 'Read the opening couplet slowly.',
      highlightedBlockId: 'blk-1',
      revision: 1,
      blocks: [
        {
          blockId: 'blk-1',
          kind: 'comparison',
          title: 'Couplet 1',
          badge: 'Parallel',
          content: '床前明月光',
          parallelContent: 'Bright moonlight before my bed.',
          parallelLabel: 'English',
          annotations: [
            { term: '明月', reading: 'míng yuè', tag: 'imagery', note: 'Evokes homesickness in Tang poetry.' },
          ],
        },
        {
          blockId: 'blk-media',
          kind: 'media',
          title: 'Calligraphy Scroll',
          content: 'Notice the brush stroke rhythm.',
          imageUrl: SAMPLE_PNG,
          imageAlt: 'Scroll sample',
        },
      ],
    }

    render(<AnnotatedCanvas module={mod} onAskBlock={onAskBlock} t={t as never} />)

    expect(screen.getByTestId('course-annotated-canvas')).toBeTruthy()
    expect(screen.getByText('English')).toBeTruthy()
    expect(screen.getByText('míng yuè')).toBeTruthy()

    // Toggle clickable term annotation pop-card and click Ask about term
    fireEvent.click(screen.getByTestId('canvas-term-明月'))
    expect(screen.getByTestId('canvas-term-popover')).toBeTruthy()
    fireEvent.click(screen.getByTestId('canvas-ask-term'))
    expect(onAskBlock).toHaveBeenCalledTimes(1)
    expect(onAskBlock.mock.calls[0]?.[2]?.term).toBe('明月')

    // Click media preview to open ImageLightbox
    fireEvent.click(screen.getByTestId('canvas-media-blk-media'))
    expect(screen.getByRole('dialog', { name: t('canvas.lightboxDialog') })).toBeTruthy()
  })

  it('B3 CodeStage supports diff mode (DiffBlock), editable mode with Run/Submit, and local file / terminal openers', async () => {
    const onRunCode = vi.fn(async () => ({
      command: 'sqlite3 (in-memory)',
      stdout: 'count\n-----\n42\n',
      stderr: '',
      exit_code: 0,
    }))
    const onSubmitCode = vi.fn<(req: {
      readonly filePath: string
      readonly language: string
      readonly content: string
      readonly runOutput?: CodeRunOutput | undefined
    }) => void>()
    const onOpenLocalFile = vi.fn()
    const onOpenTerminal = vi.fn()

    const sqlFile: CodeFileState = {
      filePath: 'query.sql',
      language: 'sql',
      content: 'SELECT COUNT(*) FROM orders;',
      previousContent: 'SELECT * FROM orders;',
      starterContent: 'SELECT 0;',
      revision: 2,
      highlightLines: [1],
      lastAnnotations: [],
      runOutput: null,
      mode: 'editable',
      runnable: true,
      localPath: 'sql/query.sql',
    }

    render(
      <CodeStage
        files={{ 'query.sql': sqlFile }}
        activeFilePath="query.sql"
        latestPatch={null}
        onSelectFile={vi.fn()}
        onAskLine={vi.fn()}
        onRunCode={onRunCode}
        onSubmitCode={onSubmitCode}
        onOpenLocalFile={onOpenLocalFile}
        onOpenTerminal={onOpenTerminal}
        t={t as never}
      />,
    )

    expect(screen.getByTestId('course-lab-bar')).toBeTruthy()
    fireEvent.click(screen.getByTestId('course-lab-open-local'))
    expect(onOpenLocalFile).toHaveBeenCalledWith('sql/query.sql')
    fireEvent.click(screen.getByTestId('course-lab-open-terminal'))
    expect(onOpenTerminal).toHaveBeenCalledTimes(1)

    // Toggle Diff view -> mounts DiffBlock
    fireEvent.click(screen.getByTestId('course-code-diff-toggle'))
    expect(screen.getByTestId('course-code-diff-view')).toBeTruthy()
    fireEvent.click(screen.getByTestId('course-code-diff-toggle'))

    // Run code -> displays stdout and exit 0 badge
    fireEvent.click(screen.getByTestId('course-lab-run'))
    await waitFor(() => {
      expect(onRunCode).toHaveBeenCalledTimes(1)
      expect(screen.getByText(/42/)).toBeTruthy()
    })

    // Submit edited lab + output to tutor
    fireEvent.click(screen.getByTestId('course-lab-submit'))
    await waitFor(() => {
      expect(onSubmitCode).toHaveBeenCalledTimes(1)
      expect(onSubmitCode.mock.calls[0]?.[0]?.runOutput?.exit_code).toBe(0)
    })
  })

  it('B4 SimStage renders new Creative Studio controls (button, preset, xy_pad, text, color) and multi-scene gallery', () => {
    const onParamsChange = vi.fn()
    const onSelectScene = vi.fn()
    const sim: SimStageState = {
      simId: 'scene-1',
      beatId: 'b1',
      title: 'Color Studio',
      renderer: 'html',
      htmlBundle: STUDIO_HTML,
      aspectRatio: 'auto',
      scrollable: true,
      autoPlay: true,
      mountRevision: 1,
      controls: [
        { kind: 'button', name: 'pulse', label: 'Trigger pulse', default_value: 0 },
        {
          kind: 'preset',
          name: 'palette',
          label: 'Palette',
          presets: [
            { id: 'sunset', label: 'Sunset', values: { tint: '#f97316' } },
            { id: 'ocean', label: 'Ocean', values: { tint: '#0284c7' } },
          ],
          default_value: 'sunset',
        },
        { kind: 'xy_pad', name: 'pos', label: 'Light XY', min_x: 0, max_x: 10, min_y: 0, max_y: 10, default_value: '5,5' },
        { kind: 'text', name: 'title', label: 'Caption', default_value: 'Demo' },
        { kind: 'color', name: 'tint', label: 'Tint', default_value: '#f97316' },
      ],
      params: { pulse: 0, palette: 'sunset', pos: '5,5', title: 'Demo', tint: '#f97316' },
    }
    const scene2: SimStageState = { ...sim, simId: 'scene-2', title: 'Shader Scene' }

    render(
      <SimStage
        sim={sim}
        params={sim.params}
        scenes={[sim, scene2]}
        onSelectScene={onSelectScene}
        allowReferenceUpload
        onParamsChange={onParamsChange}
        onAskSim={vi.fn()}
        t={t as never}
      />,
    )

    // Switch gallery scene
    fireEvent.click(screen.getByText('Shader Scene'))
    expect(onSelectScene).toHaveBeenCalledWith('scene-2')

    // Click action button -> increments counter
    fireEvent.click(screen.getByText('Trigger pulse'))
    expect(onParamsChange).toHaveBeenCalledWith({ pulse: 1 })

    // Click preset pill -> applies preset values + preset id
    fireEvent.click(screen.getByText('Ocean'))
    expect(onParamsChange).toHaveBeenCalledWith({ tint: '#0284c7', palette: 'ocean' })

    // Keyboard nudge on XY pad
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Light XY' }), { key: 'ArrowRight' })
    expect(onParamsChange).toHaveBeenCalledWith({ pos: '5.5,5' })

    // Text and color updates
    fireEvent.change(screen.getByDisplayValue('Demo'), { target: { value: 'Updated' } })
    expect(onParamsChange).toHaveBeenCalledWith({ title: 'Updated' })
    fireEvent.change(screen.getByDisplayValue('#f97316'), { target: { value: '#10b981' } })
    expect(onParamsChange).toHaveBeenCalledWith({ tint: '#10b981' })
  })

  it('B5 SourceStage renders grounded PDF/image/web sources, opens lightbox, and triggers external openers', () => {
    const onAskSource = vi.fn()
    const onOpenDocument = vi.fn()
    const docMod: SourceStageModule = {
      kind: 'source',
      moduleId: 'src-pdf',
      beatId: 'b1',
      title: 'Attention Paper',
      sourceKind: 'document',
      uri: 'papers/attention.pdf',
      previewImageUrl: SAMPLE_PNG,
      page: 4,
      totalPages: 15,
      excerpt: 'Scaled Dot-Product Attention.',
      caption: 'Core architecture figure.',
      revision: 1,
    }

    render(
      <SourceStage
        module={docMod}
        onAskSource={onAskSource}
        onOpenDocument={onOpenDocument}
        t={t as never}
      />,
    )

    expect(screen.getByText('Page 4 of 15')).toBeTruthy()
    fireEvent.click(screen.getByTestId('course-source-open-external'))
    expect(onOpenDocument).toHaveBeenCalledWith('papers/attention.pdf', 4)
    fireEvent.click(screen.getByTestId('course-source-ask'))
    expect(onAskSource).toHaveBeenCalledWith(docMod)
    fireEvent.click(screen.getByTestId('course-source-preview'))
    expect(screen.getByRole('dialog', { name: t('canvas.lightboxDialog') })).toBeTruthy()
  })

  it('B6 CourseStageView supports Quick-overview instant launch, collaborative outline confirmation, and dynamic split stage', async () => {
    const onStartCourse = vi.fn()
    const { rerender } = render(
      <CourseStageView projection={createInitialCourseState()} onStartCourse={onStartCourse} t={t as never} />,
    )

    // Pick Quick overview -> passes startMode: 'instant'
    fireEvent.click(screen.getByTestId('course-pref-pace-quick'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'TCP Three-Way Handshake' } })
    fireEvent.submit(screen.getByRole('textbox').closest('form')!)
    await waitFor(() => {
      expect(onStartCourse).toHaveBeenCalledWith(
        'TCP Three-Way Handshake',
        expect.objectContaining({ startMode: 'instant' }),
      )
    })

    // Render PLANNING with collaborative chapters -> toggle chapter 1 off and confirm
    const onUpdateOutlineChapters = vi.fn()
    const planningState: CourseState = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Systems Design',
      chapters: [
        { chapterId: 'c1', title: 'Caching', estimatedBeats: 2, included: true },
        { chapterId: 'c2', title: 'Sharding', estimatedBeats: 3, included: true },
      ],
    }).state

    rerender(
      <CourseStageView
        projection={planningState}
        onUpdateOutlineChapters={onUpdateOutlineChapters}
        t={t as never}
      />,
    )
    expect(screen.getByTestId('course-outline-chapters')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Caching' }))
    expect(onUpdateOutlineChapters).toHaveBeenCalledWith(
      [
        { chapterId: 'c1', title: 'Caching', estimatedBeats: 2, included: false },
        { chapterId: 'c2', title: 'Sharding', estimatedBeats: 3, included: true },
      ],
      false,
    )
    fireEvent.click(screen.getByTestId('course-confirm-outline-button'))
    await waitFor(() => {
      expect(onUpdateOutlineChapters).toHaveBeenLastCalledWith(
        [
          { chapterId: 'c1', title: 'Caching', estimatedBeats: 2, included: false },
          { chapterId: 'c2', title: 'Sharding', estimatedBeats: 3, included: true },
        ],
        true,
      )
    })

    // Render TEACHING with dynamic Source + Canvas split stage
    let teaching = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Source + Canvas',
    }).state
    teaching = transitionCourseState(teaching, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'src-1',
        kind: 'source',
        title: 'Reference PDF',
        sourceKind: 'document',
        uri: 'guide.pdf',
        page: 1,
      },
    }).state
    teaching = transitionCourseState(teaching, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'canvas-1',
        kind: 'canvas',
        title: 'Reading Notes',
        keepExisting: true,
        markdown: 'Key takeaway from page 1.',
      },
    }).state

    rerender(<CourseStageView projection={teaching} t={t as never} />)
    expect(screen.getByTestId('course-dynamic-stage')).toBeTruthy()
    expect(screen.getByTestId('course-source-stage')).toBeTruthy()
    expect(screen.getByTestId('course-annotated-canvas')).toBeTruthy()

    // Narrow stage with split-horizontal scene collapses to Focus visually AND in the layout switcher,
    // so a single click on Split immediately overrides to split-horizontal without clicking Focus first.
    const splitTeaching = transitionCourseState(teaching, {
      type: 'STAGE_MUTATION',
      tool: 'stage_layout',
      payload: { beatId: 'b1', layout: 'split-horizontal', activeModuleIds: ['src-1', 'canvas-1'] } as never,
    }).state
    const OriginalRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = class NarrowResizeObserver {
      private readonly cb: ResizeObserverCallback
      constructor(cb: ResizeObserverCallback) { this.cb = cb }
      observe(target: Element) {
        this.cb([{ contentRect: { width: 520 } as DOMRectReadOnly, target } as ResizeObserverEntry], this)
      }
      unobserve() {}
      disconnect() {}
    }
    try {
      cleanup()
      const narrowView = render(<CourseStageView projection={splitTeaching} t={t as never} />)
      expect(narrowView.getByTestId('course-dynamic-stage').getAttribute('data-stage-layout')).toBe('focus')
      expect(narrowView.getByRole('tab', { name: t('stage.layoutTabs') }).getAttribute('aria-selected')).toBe('true')
      fireEvent.click(narrowView.getByRole('tab', { name: t('stage.layoutSplit') }))
      expect(narrowView.getByTestId('course-dynamic-stage').getAttribute('data-stage-layout')).toBe('split-horizontal')
      expect(narrowView.getByRole('tab', { name: t('stage.layoutSplit') }).getAttribute('aria-selected')).toBe('true')
      narrowView.unmount()
    } finally {
      globalThis.ResizeObserver = OriginalRO
    }
  })

  it('CourseToolCard renders compact cards for stage_present, stage_patch, and stage_layout with moduleId navigation', () => {
    const openStage = vi.fn()
    const args = PartialArguments.fromObject({
      beat_id: 'b1',
      module_id: 'haiku-canvas',
      kind: 'canvas',
      title: 'Basho Haiku',
    })
    render(
      <LooseToolCard
        callId="call-1"
        openFile={vi.fn()}
        loadImage={vi.fn()}
        toolName="stage_present"
        phase="result"
        block={{
          id: 'call-1',
          name: 'stage_present',
          args,
          content: [{ type: 'text', text: 'Mounted haiku-canvas' }],
          isError: false,
        }}
        useDisclosure={() => ({ expanded: false, setExpanded: vi.fn(), toggle: vi.fn() })}
        openStage={openStage}
        t={t as never}
      />,
    )
    expect(screen.getByText('Present stage module')).toBeTruthy()
    expect(screen.getByText('Basho Haiku')).toBeTruthy()
    fireEvent.click(screen.getByTestId('course-toolview-open-stage'))
    expect(openStage).toHaveBeenCalledWith({ beatId: 'b1', pane: 'math', moduleId: 'haiku-canvas' })
  })
})
