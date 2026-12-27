// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { en, type NS } from '../src/client/locales.ts'
import { triggerBrowserDownload } from '../src/client/stage/stage-helpers.ts'
import TikzDiagramWidget from '../src/client/widgets/TikzDiagramWidget.tsx'
import { WidgetRegistry } from '../src/client/widgets/WidgetRegistry.tsx'
import type { QaAnchor, WidgetStageModule } from '../src/types.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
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

const SAMPLE_SVG_BASE64 = btoa('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><line x1="0" y1="100" x2="320" y2="100" stroke="#111"/></svg>')
const SAMPLE_SVG_DATA_URL = `data:image/svg+xml;base64,${SAMPLE_SVG_BASE64}`

function makeTikzModule(title: string, spec: WidgetStageModule['spec']): WidgetStageModule {
  return {
    kind: 'widget',
    moduleId: 'mod-tikz-1',
    beatId: 'b1',
    title,
    widgetType: 'tikz_diagram',
    spec,
    revision: 1,
  }
}

describe('TikzDiagramWidget, WidgetRegistry lazy dispatch, and binary download helper', () => {
  const sampleCompiledSpec: WidgetStageModule['spec'] = {
    tikzCode: '\\begin{tikzpicture}\n\\draw (0,0) circle (1);\n\\end{tikzpicture}',
    libraries: ['arrows.meta', 'calc'],
    usePgfplots: false,
    borderPt: 8,
    caption: 'Right triangle inscribed on the unit circle',
    equations: ['x^2 + y^2 = 1', '\\sin^2\\theta + \\cos^2\\theta = 1'],
    annotations: [
      {
        id: 'ann-origin',
        label: 'Origin',
        coordinate: '(0, 0)',
        equation: 'O = (0, 0)',
        note: 'Center of the unit circle.',
      },
      {
        id: 'ann-point',
        label: 'Point P',
        coordinate: '(\\cos\\theta, \\sin\\theta)',
        equation: 'P(\\theta) = (\\cos\\theta, \\sin\\theta)',
        note: 'Projects onto cosine and sine axes.',
      },
    ],
    compiledSvgDataUrl: SAMPLE_SVG_DATA_URL,
    svgWidth: 320,
    svgHeight: 200,
    renderStatus: 'compiled',
    usedCtex: true,
  }

  it('renders compiled SVG via img, displays badges, zooms, and opens/closes ImageLightbox', () => {
    const onAskAnchor = vi.fn<(anchor: QaAnchor, label: string) => void>()
    const view = render(createElement(TikzDiagramWidget, {
      module: makeTikzModule('Unit Circle Geometry', sampleCompiledSpec),
      onAskAnchor,
      t,
    }))

    // Safe <img> rendering (no inline SVG DOM injection)
    const img = view.getByRole('img', { name: 'Right triangle inscribed on the unit circle' }) as HTMLImageElement
    expect(img.getAttribute('src')).toBe(SAMPLE_SVG_DATA_URL)
    expect(view.getByTestId('tikz-paper-plate').querySelector('svg')).toBeNull()

    // Metadata badges
    expect(view.getByText(en['widget.tikz.badge'])).toBeTruthy()
    expect(view.getByText(en['widget.tikz.txfontsBadge'])).toBeTruthy()
    expect(view.getByText(en['widget.tikz.ctexBadge'])).toBeTruthy()

    // Zoom controls (min 0.75, step 0.25, max 2.0, reset 100%)
    const viewport = view.getByTestId('tikz-canvas-viewport')
    expect(viewport.getAttribute('data-zoom')).toBe('1')
    fireEvent.click(view.getByTestId('tikz-zoom-in'))
    expect(viewport.getAttribute('data-zoom')).toBe('1.25')
    expect(view.getByTestId('tikz-zoom-reset').textContent).toBe('125%')
    fireEvent.click(view.getByTestId('tikz-zoom-out'))
    expect(viewport.getAttribute('data-zoom')).toBe('1')
    fireEvent.click(view.getByTestId('tikz-zoom-out'))
    expect(viewport.getAttribute('data-zoom')).toBe('0.75')
    expect((view.getByTestId('tikz-zoom-out') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(view.getByTestId('tikz-zoom-reset'))
    expect(viewport.getAttribute('data-zoom')).toBe('1')

    // Open and close ImageLightbox via fullscreen button and figure click
    fireEvent.click(view.getByTestId('tikz-zoom-lightbox'))
    expect(view.getByRole('dialog', { name: en['canvas.lightboxDialog'] })).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: en['canvas.lightboxClose'] }))
    expect(view.queryByRole('dialog', { name: en['canvas.lightboxDialog'] })).toBeNull()

    fireEvent.click(view.getByTestId('tikz-figure-button'))
    expect(view.getByRole('dialog', { name: en['canvas.lightboxDialog'] })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(view.queryByRole('dialog', { name: en['canvas.lightboxDialog'] })).toBeNull()
  })

  it('renders equations, interactive annotation callouts, Q&A anchors, clipboard copy, and SVG/TeX downloads', async () => {
    const onAskAnchor = vi.fn<(anchor: QaAnchor, label: string) => void>()
    const view = render(createElement(TikzDiagramWidget, {
      module: makeTikzModule('Unit Circle Geometry', sampleCompiledSpec),
      onAskAnchor,
      t,
    }))

    // Equations strip
    expect(view.getByTestId('tikz-equations-strip').textContent).toContain('x^2 + y^2 = 1')

    // Click coordinate annotation chip -> detail card -> Ask about callout
    expect(view.queryByTestId('tikz-annotation-detail')).toBeNull()
    fireEvent.click(view.getByTestId('tikz-annotation-ann-point'))
    const detail = view.getByTestId('tikz-annotation-detail')
    expect(detail.textContent).toContain('Point P')
    expect(detail.textContent).toContain('(\\cos\\theta, \\sin\\theta)')
    expect(detail.textContent).toContain('Projects onto cosine and sine axes.')

    fireEvent.click(view.getByTestId('tikz-ask-annotation'))
    expect(onAskAnchor).toHaveBeenCalledTimes(1)
    const [annotationAnchor, annotationLabel] = onAskAnchor.mock.calls[0]!
    expect(annotationAnchor.pane).toBe('math')
    expect(annotationAnchor.moduleId).toBe('mod-tikz-1')
    expect(annotationAnchor.moduleKind).toBe('widget')
    expect(annotationAnchor.refId).toBe('ann-point')
    expect(annotationAnchor.excerpt).toContain('(\\cos\\theta, \\sin\\theta)')
    expect(annotationAnchor.excerpt).toContain('P(\\theta) = (\\cos\\theta, \\sin\\theta)')
    expect(annotationLabel).toBe('Unit Circle Geometry · Point P')

    // Ask about diagram button
    fireEvent.click(view.getByTestId('tikz-ask-diagram'))
    expect(onAskAnchor).toHaveBeenCalledWith(
      expect.objectContaining({
        pane: 'math',
        moduleId: 'mod-tikz-1',
        moduleKind: 'widget',
        refId: 'tikz_diagram',
        excerpt: 'Right triangle inscribed on the unit circle',
      }),
      'Unit Circle Geometry',
    )

    // Source viewer starts collapsed when SVG is compiled; expand and copy
    expect(view.queryByTestId('tikz-source-code')).toBeNull()
    fireEvent.click(view.getByTestId('tikz-source-toggle'))
    expect(view.getByTestId('tikz-source-code').textContent).toContain('\\draw (0,0) circle (1);')

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    fireEvent.click(view.getByTestId('tikz-copy-btn'))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('\\begin{tikzpicture}\n\\draw (0,0) circle (1);\n\\end{tikzpicture}')
    })

    // Download .svg and standalone .tex
    const capturedBlobs: Blob[] = []
    const capturedNames: string[] = []
    const createObjectURL = vi.fn((blob: Blob) => {
      capturedBlobs.push(blob)
      return `blob:mock-${capturedBlobs.length}`
    })
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL })
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      capturedNames.push(this.download)
    })

    fireEvent.click(view.getByTestId('tikz-download-svg'))
    fireEvent.click(view.getByTestId('tikz-download-tex'))
    expect(clickSpy).toHaveBeenCalledTimes(2)
    expect(capturedNames).toEqual(['unit-circle-geometry.svg', 'unit-circle-geometry.tex'])

    const svgText = await capturedBlobs[0]!.text()
    expect(svgText).toContain('<svg xmlns="http://www.w3.org/2000/svg"')

    const texText = await capturedBlobs[1]!.text()
    expect(texText).toContain('% !TEX program = lualatex')
    expect(texText).toContain('\\usepackage[UTF8,scheme=plain]{ctex}')
    const amsmathIdx = texText.indexOf('\\usepackage{amsmath}')
    const saveRmIdx = texText.indexOf('\\let\\dshSavedRmDefault\\rmdefault')
    const txfontsIdx = texText.indexOf('\\usepackage{txfonts}')
    const restoreTtIdx = texText.indexOf('\\let\\ttdefault\\dshSavedTtDefault')
    const timesIdx = texText.indexOf('\\IfFontExistsTF{Times New Roman}')
    const tikzIdx = texText.indexOf('\\usepackage{tikz}')
    expect(amsmathIdx).toBeGreaterThan(-1)
    expect(saveRmIdx).toBeGreaterThan(amsmathIdx)
    expect(txfontsIdx).toBeGreaterThan(saveRmIdx)
    expect(restoreTtIdx).toBeGreaterThan(txfontsIdx)
    expect(timesIdx).toBeGreaterThan(restoreTtIdx)
    expect(tikzIdx).toBeGreaterThan(timesIdx)
    expect(texText).toContain('\\setmainfont{TeX Gyre Termes}')
    expect(texText).toContain('\\setmainfont{Nimbus Roman}')
    expect(texText).toContain('\\let\\dshSavedSfDefault\\sfdefault')
    expect(texText).toContain('\\let\\dshSavedTtDefault\\ttdefault')
    expect(texText).toContain('\\let\\rmdefault\\dshSavedRmDefault')
    expect(texText).toContain('\\let\\sfdefault\\dshSavedSfDefault')
    expect(texText).toContain('\\edef\\dshborder{8pt}')
    expect(texText).toContain('\\shipout\\vbox')
    expect(texText).not.toContain('\\oddsidemargin')
    expect(texText).not.toContain('\\topmargin')
    expect(texText).toContain('\\usepackage{tikz}')
    expect(texText).toContain('\\usetikzlibrary{arrows.meta,calc}')
    expect(texText).toContain('\\draw (0,0) circle (1);')
  })

  it('auto-expands source and displays source-only and error notices when compiled SVG is absent', async () => {
    const onAskAnchor = vi.fn<(anchor: QaAnchor, label: string) => void>()
    const sourceOnlyMod = makeTikzModule('Phase Portrait', {
      tikzCode: '\\begin{axis}\\addplot {x^2};\\end{axis}',
      usePgfplots: true,
      equations: ['\\dot{x} = y'],
      renderStatus: 'source-only',
    })

    const view = render(createElement(TikzDiagramWidget, {
      module: sourceOnlyMod,
      onAskAnchor,
      t,
    }))

    expect(view.getByTestId('tikz-render-notice').textContent).toBe(en['widget.tikz.sourceOnlyNotice'])
    expect(view.getByTestId('tikz-source-code').textContent).toContain('\\addplot {x^2};')
    expect(view.queryByTestId('tikz-download-svg')).toBeNull()
    expect(view.queryByTestId('tikz-zoom-lightbox')).toBeNull()

    const capturedBlobs: Blob[] = []
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn((blob: Blob) => {
        capturedBlobs.push(blob)
        return 'blob:mock-en'
      }),
    })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    fireEvent.click(view.getByTestId('tikz-download-tex'))
    const enTex = await capturedBlobs[0]!.text()
    expect(enTex).not.toContain('ctex')
    expect(enTex).not.toContain('\\dshSavedRmDefault')
    expect(enTex).not.toContain('\\IfFontExistsTF{Times New Roman}')
    expect(enTex).toContain('\\usepackage{txfonts}')
    expect(enTex).toContain('\\shipout\\vbox')

    view.rerender(createElement(TikzDiagramWidget, {
      module: makeTikzModule('Broken Diagram', {
        tikzCode: '\\undefinedmacro',
        renderStatus: 'error',
        renderNotice: 'Undefined control sequence',
      }),
      onAskAnchor,
      t,
    }))

    const errorNotice = view.getByTestId('tikz-render-notice')
    expect(errorNotice.getAttribute('role')).toBe('alert')
    expect(errorNotice.textContent).toBe('TikZ compilation failed: Undefined control sequence')
    expect(view.getByTestId('tikz-source-code').textContent).toContain('\\undefinedmacro')
  })

  it('dispatches tikz_diagram lazily via WidgetRegistry', async () => {
    const onAskAnchor = vi.fn<(anchor: QaAnchor, label: string) => void>()
    const mod = makeTikzModule('Lazy TikZ Figure', {
      tikzCode: '\\draw (0,0) -- (1,1);',
      compiledSvgDataUrl: SAMPLE_SVG_DATA_URL,
      renderStatus: 'compiled',
    })

    const view = render(createElement(WidgetRegistry, {
      module: mod,
      onAskAnchor,
      t,
    }))

    await waitFor(() => {
      expect(view.getByTestId('course-widget-tikz')).toBeTruthy()
    })
    expect(view.getByRole('img', { name: 'Lazy TikZ Figure' }).getAttribute('src')).toBe(SAMPLE_SVG_DATA_URL)
  })

  it('triggerBrowserDownload decodes base64 PDF payloads into exact binary bytes', async () => {
    let capturedBlob: Blob | null = null
    let capturedDownload = ''
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn((blob: Blob) => {
        capturedBlob = blob
        return 'blob:pdf-test'
      }),
    })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      capturedDownload = this.download
    })

    const rawPdf = '%PDF-1.7\n%\x80\x81\x82\n'
    const base64Pdf = btoa(rawPdf)
    triggerBrowserDownload({
      filename: 'handout.pdf',
      mimeType: 'application/pdf',
      content: base64Pdf,
      encoding: 'base64',
    })

    expect(capturedDownload).toBe('handout.pdf')
    expect(capturedBlob).not.toBeNull()
    const bytes = new Uint8Array(await capturedBlob!.arrayBuffer())
    const expected = new Uint8Array(rawPdf.length)
    for (let i = 0; i < rawPdf.length; i += 1) {
      expected[i] = rawPdf.charCodeAt(i)
    }
    expect(bytes).toEqual(expected)
    expect(String.fromCharCode(...bytes.slice(0, 8))).toBe('%PDF-1.7')
  })
})
