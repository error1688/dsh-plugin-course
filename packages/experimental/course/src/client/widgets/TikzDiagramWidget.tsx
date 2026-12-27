/**
 * LuaLaTeX / TikZ vector diagram widget (`tikz_diagram`).
 * Renders precompiled SVG strictly via `<img>` inside a light academic paper plate
 * so textbook figures stay legible in both Light and Dark themes, with plotted KaTeX
 * equations, interactive coordinate callouts, fullscreen lightbox, and copy/export
 * controls for standalone LuaLaTeX `.tex` and `.svg` artifacts.
 * @module @deepseek-ai/dsh-course/client/widgets/TikzDiagramWidget
 */

import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  FenceMathBlock,
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  IconCodeOutlineRegular,
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular,
  IconFullscreenOutlineRegular,
  IconInfoOutlineRegular,
  IconQuestionOutlineRegular,
  IconSparkleRegular,
  IconWarningTriangleOutlineRegular,
  ImageLightbox,
  Tag,
  Tooltip,
  useClipboardCopy,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { parseTikzDiagramSpec, type TikzAnnotation, type TikzDiagramWidgetSpec } from '../../widget-protocol.ts'
import { triggerBrowserDownload } from '../stage/stage-helpers.ts'
import { useStageMarkdownAndLightboxLabels } from '../stage/stage-shared.ts'
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx'
import css from './TikzDiagramWidget.module.css'

const ZOOM_MIN = 0.75
const ZOOM_MAX = 2.0
const ZOOM_STEP = 0.25
const SVG_DATA_URL_PREFIX = 'data:image/svg+xml;base64,'
const CJK_TEXT_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/
const TIKZ_ENV_RE = /\\begin\s*\{\s*tikzpicture\s*\}/
const PGFPLOTS_USAGE_RE = /\\begin\s*\{\s*(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis)\s*\}|\\addplot(?![a-zA-Z])/

function sanitizeFilenameSlug(title: string, fallbackId: string): string {
  const fromTitle = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  if (fromTitle.length > 0) return fromTitle
  const fromId = fallbackId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return fromId.length > 0 ? fromId : 'tikz-diagram'
}

function buildStandaloneTikzTex(spec: TikzDiagramWidgetSpec): string {
  const body = spec.tikzCode.trim()
  const hasWrapper = TIKZ_ENV_RE.test(body)
  const usePgfplots = spec.usePgfplots || PGFPLOTS_USAGE_RE.test(body)
  const useCtex = spec.usedCtex === true || CJK_TEXT_RE.test(body)

  const lines: string[] = ['% !TEX program = lualatex']
  if (useCtex) {
    lines.push('\\PassOptionsToPackage{no-math}{fontspec}')
  }
  lines.push('\\documentclass{article}')
  if (useCtex) {
    lines.push('\\usepackage[UTF8,scheme=plain]{ctex}')
  }
  lines.push('\\usepackage{amsmath}')
  if (useCtex) {
    lines.push(
      '\\let\\dshSavedRmDefault\\rmdefault',
      '\\let\\dshSavedSfDefault\\sfdefault',
      '\\let\\dshSavedTtDefault\\ttdefault',
      '\\usepackage{txfonts}',
      '\\let\\rmdefault\\dshSavedRmDefault',
      '\\let\\sfdefault\\dshSavedSfDefault',
      '\\let\\ttdefault\\dshSavedTtDefault',
      '\\IfFontExistsTF{Times New Roman}{%',
      '  \\setmainfont{Times New Roman}%',
      '}{%',
      '  \\IfFontExistsTF{TeX Gyre Termes}{%',
      '    \\setmainfont{TeX Gyre Termes}%',
      '  }{%',
      '    \\IfFontExistsTF{Nimbus Roman}{%',
      '      \\setmainfont{Nimbus Roman}%',
      '    }{}%',
      '  }%',
      '}',
    )
  } else {
    lines.push('\\usepackage{txfonts}')
  }
  lines.push(
    '\\usepackage{xcolor}',
    '\\usepackage{tikz}',
  )
  if (usePgfplots) {
    lines.push('\\usepackage{pgfplots}', '\\pgfplotsset{compat=1.18}')
  }
  if (spec.libraries.length > 0) {
    lines.push(`\\usetikzlibrary{${spec.libraries.join(',')}}`)
  }
  const wrappedBody = hasWrapper
    ? body
    : `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`
  lines.push(
    '\\pagestyle{empty}',
    '\\newsavebox{\\dshfigbox}',
    '\\begin{document}',
    '\\begin{lrbox}{\\dshfigbox}%',
    `${wrappedBody}%`,
    '\\end{lrbox}%',
    `\\edef\\dshborder{${spec.borderPt}pt}`,
    '\\pagewidth=\\dimexpr\\wd\\dshfigbox+2\\dimexpr\\dshborder\\relax\\relax',
    '\\pageheight=\\dimexpr\\ht\\dshfigbox+\\dp\\dshfigbox+2\\dimexpr\\dshborder\\relax\\relax',
    '\\pdfvariable horigin=0pt',
    '\\pdfvariable vorigin=0pt',
    '\\shipout\\vbox{\\kern\\dimexpr\\dshborder\\relax\\hbox{\\kern\\dimexpr\\dshborder\\relax\\box\\dshfigbox\\kern\\dimexpr\\dshborder\\relax}\\kern\\dimexpr\\dshborder\\relax}',
    '\\end{document}',
  )
  return `${lines.join('\n')}\n`
}

function formatAnnotationExcerpt(ann: TikzAnnotation): string {
  const parts = [ann.label]
  if (ann.coordinate !== undefined) parts.push(`(${ann.coordinate})`)
  if (ann.equation !== undefined) parts.push(ann.equation)
  if (ann.note !== undefined) parts.push(ann.note)
  return parts.join(' — ')
}

/**
 * Interactive LuaLaTeX / TikZ vector diagram widget.
 * @param props - standard micro-widget component inputs.
 * @returns rendered TikZ vector diagram surface.
 */
export default function TikzDiagramWidget({
  module,
  onAskAnchor,
  t,
}: CourseWidgetComponentProps): ReactNode {
  const spec = useMemo(() => parseTikzDiagramSpec(module.spec), [module.spec])
  const { lightboxLabels } = useStageMarkdownAndLightboxLabels(t)
  const { copied, onCopy } = useClipboardCopy(spec.tikzCode)

  const [zoom, setZoom] = useState(1)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null)
  const [sourceExpandedOverride, setSourceExpandedOverride] = useState<boolean | null>(null)

  const hasSvg = spec.compiledSvgDataUrl !== undefined
  const sourceExpanded = sourceExpandedOverride ?? !hasSvg
  const effectiveSelectedId = selectedAnnotationId ?? spec.highlightAnnotationId ?? null

  const selectedAnnotation = useMemo(
    () => (effectiveSelectedId === null
      ? null
      : (spec.annotations.find(ann => ann.id === effectiveSelectedId) ?? null)),
    [spec.annotations, effectiveSelectedId],
  )

  const handleZoomOut = useCallback(() => {
    setZoom(prev => Math.max(ZOOM_MIN, Number((prev - ZOOM_STEP).toFixed(2))))
  }, [])

  const handleZoomReset = useCallback(() => {
    setZoom(1)
  }, [])

  const handleZoomIn = useCallback(() => {
    setZoom(prev => Math.min(ZOOM_MAX, Number((prev + ZOOM_STEP).toFixed(2))))
  }, [])

  const handleOpenLightbox = useCallback(() => {
    if (spec.compiledSvgDataUrl !== undefined) setLightboxOpen(true)
  }, [spec.compiledSvgDataUrl])

  const handleCloseLightbox = useCallback(() => {
    setLightboxOpen(false)
  }, [])

  const handleToggleSource = useCallback(() => {
    setSourceExpandedOverride(prev => !(prev ?? !hasSvg))
  }, [hasSvg])

  const handleAskDiagram = useCallback(() => {
    const excerpt = spec.caption
      ?? (spec.equations.length > 0 ? spec.equations.join('; ') : module.title)
    onAskAnchor(
      {
        pane: 'math',
        moduleId: module.moduleId,
        moduleKind: 'widget',
        refId: 'tikz_diagram',
        excerpt,
      },
      module.title,
    )
  }, [module.moduleId, module.title, spec.caption, spec.equations, onAskAnchor])

  const handleAskAnnotation = useCallback(() => {
    if (selectedAnnotation === null) return
    onAskAnchor(
      {
        pane: 'math',
        moduleId: module.moduleId,
        moduleKind: 'widget',
        refId: selectedAnnotation.id,
        excerpt: formatAnnotationExcerpt(selectedAnnotation),
      },
      `${module.title} · ${selectedAnnotation.label}`,
    )
  }, [selectedAnnotation, module.moduleId, module.title, onAskAnchor])

  const handleDownloadSvg = useCallback(() => {
    const dataUrl = spec.compiledSvgDataUrl
    if (dataUrl === undefined) return
    const base64 = dataUrl.slice(SVG_DATA_URL_PREFIX.length)
    triggerBrowserDownload({
      filename: `${sanitizeFilenameSlug(module.title, module.moduleId)}.svg`,
      mimeType: 'image/svg+xml;charset=utf-8',
      content: base64,
      encoding: 'base64',
    })
  }, [spec.compiledSvgDataUrl, module.title, module.moduleId])

  const handleDownloadTex = useCallback(() => {
    triggerBrowserDownload({
      filename: `${sanitizeFilenameSlug(module.title, module.moduleId)}.tex`,
      mimeType: 'application/x-tex;charset=utf-8',
      content: buildStandaloneTikzTex(spec),
      encoding: 'utf8',
    })
  }, [spec, module.title, module.moduleId])

  const noticeText = spec.renderStatus === 'error' && spec.renderNotice !== undefined
    ? t('widget.tikz.errorNotice', { message: spec.renderNotice })
    : (spec.renderNotice ?? t('widget.tikz.sourceOnlyNotice'))

  const basePlateWidthPx = spec.svgWidth !== undefined
    ? Math.max(280, Math.min(820, Math.round(spec.svgWidth)))
    : 680
  const plateStyle = {
    width: `${Math.round(zoom * 100)}%`,
    maxWidth: `${Math.round(basePlateWidthPx * zoom)}px`,
  }

  return (
    <section
      className={css.root}
      aria-label={module.title}
      data-testid="course-widget-tikz"
      data-widget-type="tikz_diagram"
      data-render-status={spec.renderStatus}
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          <IconSparkleRegular size={14} className={css.headerIcon} />
          <h3 className={css.title}>{module.title}</h3>
          <div className={css.badgeRow}>
            <Tag tone="info">{t('widget.tikz.badge')}</Tag>
            <Tag tone="quiet">{t('widget.tikz.txfontsBadge')}</Tag>
            {spec.usedCtex === true && (
              <Tag tone="success">{t('widget.tikz.ctexBadge')}</Tag>
            )}
          </div>
        </div>

        <div className={css.headerActions}>
          {hasSvg && (
            <>
              <div className={css.zoomGroup}>
                <Tooltip label={t('widget.tikz.zoomOut')} side="bottom" portal>
                  <button
                    type="button"
                    className={css.zoomBtn}
                    aria-label={t('widget.tikz.zoomOut')}
                    data-testid="tikz-zoom-out"
                    disabled={zoom <= ZOOM_MIN}
                    onClick={handleZoomOut}
                  >
                    −
                  </button>
                </Tooltip>
                <Tooltip label={t('widget.tikz.zoomReset')} side="bottom" portal>
                  <button
                    type="button"
                    className={css.zoomBtn}
                    aria-label={t('widget.tikz.zoomReset')}
                    data-testid="tikz-zoom-reset"
                    onClick={handleZoomReset}
                  >
                    {`${Math.round(zoom * 100)}%`}
                  </button>
                </Tooltip>
                <Tooltip label={t('widget.tikz.zoomIn')} side="bottom" portal>
                  <button
                    type="button"
                    className={css.zoomBtn}
                    aria-label={t('widget.tikz.zoomIn')}
                    data-testid="tikz-zoom-in"
                    disabled={zoom >= ZOOM_MAX}
                    onClick={handleZoomIn}
                  >
                    +
                  </button>
                </Tooltip>
              </div>
              <Tooltip label={t('widget.tikz.zoomLightbox')} side="bottom" portal>
                <button
                  type="button"
                  className={css.toolBtn}
                  aria-label={t('widget.tikz.zoomLightbox')}
                  data-testid="tikz-zoom-lightbox"
                  onClick={handleOpenLightbox}
                >
                  <IconFullscreenOutlineRegular size={13} />
                </button>
              </Tooltip>
            </>
          )}

          <button
            type="button"
            className={css.toolBtn}
            data-testid="tikz-ask-diagram"
            onClick={handleAskDiagram}
          >
            <IconQuestionOutlineRegular size={13} />
            <span>{t('widget.tikz.askDiagram')}</span>
          </button>
        </div>
      </header>

      <div className={css.body}>
        {spec.compiledSvgDataUrl !== undefined ? (
          <div className={css.canvasViewport} data-testid="tikz-canvas-viewport" data-zoom={String(zoom)}>
            <div className={css.paperPlate} style={plateStyle} data-testid="tikz-paper-plate">
              <button
                type="button"
                className={css.diagramBtn}
                aria-label={t('widget.tikz.zoomLightbox')}
                data-testid="tikz-figure-button"
                onClick={handleOpenLightbox}
              >
                <img
                  className={css.diagramImage}
                  src={spec.compiledSvgDataUrl}
                  alt={spec.caption ?? module.title}
                />
              </button>
            </div>
            {spec.caption !== undefined && (
              <p className={css.caption}>{spec.caption}</p>
            )}
          </div>
        ) : (
          <div
            className={clsx(css.noticeBanner, spec.renderStatus === 'error' && css.noticeBannerError)}
            role={spec.renderStatus === 'error' ? 'alert' : 'status'}
            data-testid="tikz-render-notice"
          >
            {spec.renderStatus === 'error'
              ? <IconWarningTriangleOutlineRegular size={15} className={css.noticeIcon} />
              : <IconInfoOutlineRegular size={15} className={css.noticeIcon} />}
            <span>{noticeText}</span>
          </div>
        )}

        {spec.equations.length > 0 && (
          <div className={css.section} data-testid="tikz-equations-strip">
            <span className={css.sectionLabel}>{t('widget.tikz.equationsLabel')}</span>
            <div className={css.equationsGrid}>
              {spec.equations.map((eq, idx) => (
                <div key={`${idx}-${eq}`} className={css.equationCard}>
                  <FenceMathBlock code={eq} />
                </div>
              ))}
            </div>
          </div>
        )}

        {spec.annotations.length > 0 && (
          <div className={css.section} data-testid="tikz-annotations-section">
            <span className={css.sectionLabel}>{t('widget.tikz.annotationsLabel')}</span>
            <div className={css.annotationChips}>
              {spec.annotations.map((ann) => {
                const isSelected = ann.id === effectiveSelectedId
                return (
                  <button
                    key={ann.id}
                    type="button"
                    aria-pressed={isSelected}
                    data-testid={`tikz-annotation-${ann.id}`}
                    className={clsx(css.annotationChip, isSelected && css.annotationChipActive)}
                    onClick={() => { setSelectedAnnotationId(ann.id) }}
                  >
                    <span>{ann.label}</span>
                    {ann.coordinate !== undefined && (
                      <span className={css.annotationCoordBadge}>{ann.coordinate}</span>
                    )}
                  </button>
                )
              })}
            </div>

            {selectedAnnotation !== null && (
              <div className={css.annotationDetail} data-testid="tikz-annotation-detail">
                <div className={css.annotationDetailHeader}>
                  <div className={css.annotationDetailTitle}>
                    <span>{selectedAnnotation.label}</span>
                    {selectedAnnotation.coordinate !== undefined && (
                      <code className={css.annotationCoord}>{selectedAnnotation.coordinate}</code>
                    )}
                  </div>
                  <button
                    type="button"
                    className={css.toolBtn}
                    data-testid="tikz-ask-annotation"
                    onClick={handleAskAnnotation}
                  >
                    <IconQuestionOutlineRegular size={12} />
                    <span>{t('widget.tikz.askAnnotation')}</span>
                  </button>
                </div>
                {selectedAnnotation.equation !== undefined && (
                  <div className={css.annotationEquation}>
                    <FenceMathBlock code={selectedAnnotation.equation} />
                  </div>
                )}
                {selectedAnnotation.note !== undefined && (
                  <p className={css.annotationNote}>{selectedAnnotation.note}</p>
                )}
              </div>
            )}
          </div>
        )}

        <div className={css.sourceSection}>
          <div className={css.sourceToolbar}>
            <button
              type="button"
              className={clsx(css.toolBtn, sourceExpanded && css.toolBtnActive)}
              aria-expanded={sourceExpanded}
              data-testid="tikz-source-toggle"
              onClick={handleToggleSource}
            >
              <IconCodeOutlineRegular size={13} />
              <span>{sourceExpanded ? t('widget.tikz.hideSource') : t('widget.tikz.showSource')}</span>
              {sourceExpanded
                ? <IconChevronUpOutlineRegular size={12} />
                : <IconChevronDownOutlineRegular size={12} />}
            </button>

            <div className={css.sourceActions}>
              <button
                type="button"
                className={css.toolBtn}
                data-testid="tikz-copy-btn"
                onClick={onCopy}
              >
                {copied ? <IconCheckOutlineRegular size={12} /> : <IconCopyOutlineRegular size={12} />}
                <span>{copied ? t('widget.tikz.copied') : t('widget.tikz.copyTikz')}</span>
              </button>

              {hasSvg && (
                <button
                  type="button"
                  className={css.toolBtn}
                  data-testid="tikz-download-svg"
                  onClick={handleDownloadSvg}
                >
                  <IconDownloadOutlineRegular size={12} />
                  <span>{t('widget.tikz.downloadSvg')}</span>
                </button>
              )}

              <button
                type="button"
                className={css.toolBtn}
                data-testid="tikz-download-tex"
                onClick={handleDownloadTex}
              >
                <IconDownloadOutlineRegular size={12} />
                <span>{t('widget.tikz.downloadTex')}</span>
              </button>
            </div>
          </div>

          {sourceExpanded && (
            <pre className={css.sourcePre} data-testid="tikz-source-code">
              <code>{spec.tikzCode}</code>
            </pre>
          )}
        </div>
      </div>

      {lightboxOpen && spec.compiledSvgDataUrl !== undefined && (
        <ImageLightbox
          src={spec.compiledSvgDataUrl}
          alt={spec.caption ?? module.title}
          labels={lightboxLabels}
          onClose={handleCloseLightbox}
        />
      )}
    </section>
  )
}
