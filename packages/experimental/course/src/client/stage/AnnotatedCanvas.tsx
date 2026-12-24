/**
 * General-purpose Annotated Canvas stage module: renders Markdown + KaTeX +
 * GFM prose alongside structured close-reading blocks (parallel original &
 * translation comparisons, callouts, quotes, lightbox media previews) and
 * clickable inline term annotation pop-cards anchored to raise-hand Q&A.
 * @module @deepseek-ai/dsh-course/client/stage/AnnotatedCanvas
 */

import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCloseOutlineRegular,
  IconDeliverDocRegular,
  IconQuestionOutlineRegular,
  ImageLightbox,
  MarkdownText,
  type MarkdownLabels,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AnnotatedBlock, AnnotatedTerm, CanvasStageModule } from '../../types.ts'
import type { NS } from '../locales.ts'
import { useStageMarkdownAndLightboxLabels } from './stage-shared.ts'
import css from './AnnotatedCanvas.module.css'

/** Inputs of {@link AnnotatedCanvas}. */
export interface AnnotatedCanvasProps extends PropsLocale<typeof NS> {
  readonly module: CanvasStageModule
  readonly onAskBlock: (module: CanvasStageModule, block: AnnotatedBlock | null, term?: AnnotatedTerm) => void
}

function TermAnnotationChip({
  term,
  active,
  onToggle,
}: {
  readonly term: AnnotatedTerm
  readonly active: boolean
  readonly onToggle: (term: AnnotatedTerm) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onToggle(term)
  }, [term, onToggle])
  return (
    <button
      type="button"
      className={clsx(css.termChip, active && css.termChipActive)}
      aria-pressed={active}
      data-testid={`canvas-term-${term.term}`}
      onClick={handleClick}
    >
      <span>{term.term}</span>
      {term.reading !== undefined && term.reading.length > 0 && (
        <span className={css.termReading}>{term.reading}</span>
      )}
    </button>
  )
}

function AnnotatedBlockCard({
  module,
  block,
  highlighted,
  markdownLabels,
  onAskBlock,
  onOpenLightbox,
  t,
}: {
  readonly module: CanvasStageModule
  readonly block: AnnotatedBlock
  readonly highlighted: boolean
  readonly markdownLabels: MarkdownLabels
  readonly onAskBlock: (module: CanvasStageModule, block: AnnotatedBlock | null, term?: AnnotatedTerm) => void
  readonly onOpenLightbox: (src: string, alt: string) => void
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const [selectedTermKey, setSelectedTermKey] = useState<string | null>(null)

  const selectedTerm = useMemo(() => {
    if (selectedTermKey === null || block.annotations === undefined) return null
    /* v8 ignore next -- selectedTermKey is only set from an entry in block.annotations */
    return block.annotations.find(item => item.term === selectedTermKey) ?? null
  }, [block.annotations, selectedTermKey])

  const handleToggleTerm = useCallback((term: AnnotatedTerm) => {
    setSelectedTermKey(prev => (prev === term.term ? null : term.term))
  }, [])

  const handleCloseTerm = useCallback(() => {
    setSelectedTermKey(null)
  }, [])

  const handleAskThisBlock = useCallback(() => {
    onAskBlock(module, block)
  }, [module, block, onAskBlock])

  const handleAskSelectedTerm = useCallback(() => {
    /* v8 ignore next -- ask-term button renders only when selectedTerm !== null */
    if (selectedTerm === null) return
    onAskBlock(module, block, selectedTerm)
  }, [module, block, selectedTerm, onAskBlock])

  const handleOpenMedia = useCallback(() => {
    /* v8 ignore next -- media button renders only when block.imageUrl !== undefined */
    if (block.imageUrl === undefined) return
    onOpenLightbox(block.imageUrl, block.imageAlt ?? block.title ?? module.title)
  }, [block.imageUrl, block.imageAlt, block.title, module.title, onOpenLightbox])

  return (
    <article
      className={clsx(
        css.blockCard,
        highlighted && css.blockHighlighted,
        block.kind === 'callout' && css.blockCallout,
        block.kind === 'quote' && css.blockQuote,
        block.kind === 'heading' && css.blockHeading,
      )}
      data-block-id={block.blockId}
      data-block-kind={block.kind}
      data-highlighted={highlighted ? 'true' : 'false'}
    >
      <div className={css.blockHeader}>
        <div className={css.blockTitleRow}>
          {block.badge !== undefined && block.badge.length > 0 && (
            <Tag tone="info">{block.badge}</Tag>
          )}
          {block.title !== undefined && block.title.length > 0 && (
            <h4 className={css.blockTitle}>{block.title}</h4>
          )}
        </div>
        {block.kind !== 'heading' && (
          <button
            type="button"
            className={css.askButton}
            data-testid={`canvas-ask-block-${block.blockId}`}
            onClick={handleAskThisBlock}
          >
            <IconQuestionOutlineRegular size={12} />
            <span>{t('canvas.askBlock')}</span>
          </button>
        )}
      </div>

      {block.imageUrl !== undefined && (
        <button
          type="button"
          className={css.mediaButton}
          aria-label={t('canvas.zoomImage')}
          data-testid={`canvas-media-${block.blockId}`}
          onClick={handleOpenMedia}
        >
          <img
            className={css.mediaImage}
            src={block.imageUrl}
            alt={block.imageAlt ?? block.title ?? module.title}
          />
        </button>
      )}

      {block.kind === 'comparison' && block.parallelContent !== undefined ? (
        <div className={css.comparisonGrid}>
          <div className={css.comparisonCol}>
            <span className={css.comparisonLabel}>{t('canvas.originalLabel')}</span>
            <MarkdownText text={block.content.replace(/(?<! {2})\r?\n(?!\r?\n)/g, '  \n')} labels={markdownLabels} variant="compact" />
          </div>
          <div className={css.comparisonCol}>
            <span className={css.comparisonLabel}>
              {block.parallelLabel ?? t('canvas.parallelLabel')}
            </span>
            <MarkdownText text={block.parallelContent.replace(/(?<! {2})\r?\n(?!\r?\n)/g, '  \n')} labels={markdownLabels} variant="compact" />
          </div>
        </div>
      ) : (
        <MarkdownText text={block.content} labels={markdownLabels} variant="compact" />
      )}

      {block.annotations !== undefined && block.annotations.length > 0 && (
        <div className={css.annotationsRow} role="list" aria-label={t('canvas.annotationsLabel')}>
          {block.annotations.map(item => (
            <TermAnnotationChip
              key={item.term}
              term={item}
              active={selectedTermKey === item.term}
              onToggle={handleToggleTerm}
            />
          ))}
        </div>
      )}

      {selectedTerm !== null && (
        <div className={css.termCard} role="region" data-testid="canvas-term-popover">
          <div className={css.termCardHeader}>
            <div className={css.termCardTitle}>
              <span>{selectedTerm.term}</span>
              {selectedTerm.reading !== undefined && selectedTerm.reading.length > 0 && (
                <span className={css.termReading}>{selectedTerm.reading}</span>
              )}
              {selectedTerm.tag !== undefined && selectedTerm.tag.length > 0 && (
                <Tag tone="quiet">{selectedTerm.tag}</Tag>
              )}
            </div>
            <div className={css.termCardActions}>
              <button
                type="button"
                className={css.askButton}
                data-testid="canvas-ask-term"
                onClick={handleAskSelectedTerm}
              >
                <IconQuestionOutlineRegular size={12} />
                <span>{t('canvas.askTerm')}</span>
              </button>
              <button
                type="button"
                className={css.iconBtn}
                aria-label={t('canvas.closeAnnotation')}
                onClick={handleCloseTerm}
              >
                <IconCloseOutlineRegular size={13} />
              </button>
            </div>
          </div>
          <MarkdownText text={selectedTerm.note} labels={markdownLabels} variant="compact" />
        </div>
      )}
    </article>
  )
}

/**
 * Render an {@link AnnotatedCanvas} module with structured close-reading blocks,
 * bilingual comparisons, clickable term cards, and `ImageLightbox` previews.
 * @param props - canvas module state, raise-hand callback, and localized translator.
 * @returns Annotated Canvas section element.
 */
export function AnnotatedCanvas({ module, onAskBlock, t }: AnnotatedCanvasProps): ReactNode {
  const [lightboxImage, setLightboxImage] = useState<{ readonly src: string; readonly alt: string } | null>(null)

  const { markdownLabels, lightboxLabels } = useStageMarkdownAndLightboxLabels(t)

  const handleOpenLightbox = useCallback((src: string, alt: string) => {
    setLightboxImage({ src, alt })
  }, [])

  const handleCloseLightbox = useCallback(() => {
    setLightboxImage(null)
  }, [])

  const handleAskWholeCanvas = useCallback(() => {
    onAskBlock(module, null)
  }, [module, onAskBlock])

  const hasContent = (module.markdown !== undefined && module.markdown.length > 0) || module.blocks.length > 0

  return (
    <section
      className={css.root}
      aria-label={module.title}
      data-testid="course-annotated-canvas"
      data-module-id={module.moduleId}
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          <IconDeliverDocRegular size={14} className={css.headerIcon} />
          <h3 className={css.title}>{module.title}</h3>
          {module.subtitle !== undefined && module.subtitle.length > 0 && (
            <span className={css.subtitle}>{module.subtitle}</span>
          )}
        </div>
        <button
          type="button"
          className={css.askButton}
          data-testid="canvas-ask-module"
          onClick={handleAskWholeCanvas}
        >
          <IconQuestionOutlineRegular size={13} />
          <span>{t('canvas.askBlock')}</span>
        </button>
      </header>

      {!hasContent ? (
        <div className={css.empty}>
          <IconDeliverDocRegular size={20} />
          <span>{t('canvas.empty')}</span>
        </div>
      ) : (
        <div className={css.body}>
          {module.markdown !== undefined && module.markdown.length > 0 && (
            <div className={css.overviewCard} data-testid="canvas-markdown-overview">
              <MarkdownText text={module.markdown} labels={markdownLabels} variant="compact" />
            </div>
          )}

          {module.blocks.length > 0 && (
            <div className={css.blockList}>
              {module.blocks.map(block => (
                <AnnotatedBlockCard
                  key={block.blockId}
                  module={module}
                  block={block}
                  highlighted={module.highlightedBlockId === block.blockId}
                  markdownLabels={markdownLabels}
                  onAskBlock={onAskBlock}
                  onOpenLightbox={handleOpenLightbox}
                  t={t}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {lightboxImage !== null && (
        <ImageLightbox
          src={lightboxImage.src}
          alt={lightboxImage.alt}
          labels={lightboxLabels}
          onClose={handleCloseLightbox}
        />
      )}
    </section>
  )
}
