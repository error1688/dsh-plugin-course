/**
 * Source-Grounded Stage panel: displays PDF/Office document pages, homework
 * images, or web references side-by-side with teaching modules, integrating
 * `ImageLightbox`, right-Sidebar Document Preview, and right-Sidebar Browser.
 * @module @deepseek-ai/dsh-course/client/stage/SourceStage
 */

import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import {
  IconDeliverDocRegular,
  IconEyeOutlineRegular,
  IconGlobeOutlineRegular,
  IconQuestionOutlineRegular,
  IconRightUpOutlineRegular,
  ImageLightbox,
  MarkdownText,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SourceKind, SourceStageModule } from '../../types.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import { useStageMarkdownAndLightboxLabels } from './stage-shared.ts'
import css from './SourceStage.module.css'

/** Inputs of {@link SourceStage}. */
export interface SourceStageProps extends PropsLocale<typeof NS> {
  readonly module: SourceStageModule
  readonly onAskSource: (module: SourceStageModule) => void
  readonly onOpenDocument?: ((uri: string, page?: number) => void) | undefined
  readonly onOpenWeb?: ((url: string) => void) | undefined
}

function sourceKindLocaleKey(kind: SourceKind): CourseLocaleKey {
  switch (kind) {
    case 'document': return 'source.kindDocument'
    case 'image': return 'source.kindImage'
    case 'web': return 'source.kindWeb'
  }
}

function sourceKindIcon(kind: SourceKind): ReactNode {
  switch (kind) {
    case 'document': return <IconDeliverDocRegular size={14} className={css.headerIcon} />
    case 'image': return <IconEyeOutlineRegular size={14} className={css.headerIcon} />
    case 'web': return <IconGlobeOutlineRegular size={14} className={css.headerIcon} />
  }
}

function isRenderableImageUrl(url: string): boolean {
  return url.startsWith('data:image/') || url.startsWith('blob:')
}

/**
 * Render a grounded {@link SourceStageModule} alongside active lesson boards.
 * @param props - source module state, ask callback, preview openers, and translator.
 * @returns Source Stage section element.
 */
export function SourceStage({
  module,
  onAskSource,
  onOpenDocument,
  onOpenWeb,
  t,
}: SourceStageProps): ReactNode {
  const [lightboxOpen, setLightboxOpen] = useState(false)

  const previewSrc = module.previewImageUrl
    ?? (module.sourceKind === 'image' && isRenderableImageUrl(module.uri) ? module.uri : undefined)

  const { markdownLabels, lightboxLabels } = useStageMarkdownAndLightboxLabels(t)

  const handleOpenPreview = useCallback(() => {
    if (module.sourceKind === 'document') {
      onOpenDocument?.(module.uri, module.page)
    } else {
      onOpenWeb?.(module.uri)
    }
  }, [module.sourceKind, module.uri, module.page, onOpenDocument, onOpenWeb])

  const handleAsk = useCallback(() => {
    onAskSource(module)
  }, [module, onAskSource])

  const handleOpenLightbox = useCallback(() => {
    setLightboxOpen(true)
  }, [])

  const handleCloseLightbox = useCallback(() => {
    setLightboxOpen(false)
  }, [])

  const canOpenExternal =
    (module.sourceKind === 'document' && onOpenDocument !== undefined)
    || (module.sourceKind === 'web' && onOpenWeb !== undefined)

  const pageLabel = module.page === undefined
    ? null
    : module.totalPages === undefined
      ? t('source.pageSingle', { page: String(module.page) })
      : t('source.pageOfTotal', { page: String(module.page), total: String(module.totalPages) })

  return (
    <section
      className={css.root}
      aria-label={module.title}
      data-testid="course-source-stage"
      data-module-id={module.moduleId}
      data-source-kind={module.sourceKind}
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          {sourceKindIcon(module.sourceKind)}
          <h3 className={css.title}>{module.title}</h3>
        </div>
        <div className={css.actions}>
          {previewSrc !== undefined && (
            <button
              type="button"
              className={css.actionBtn}
              data-testid="course-source-zoom"
              onClick={handleOpenLightbox}
            >
              <IconEyeOutlineRegular size={12} />
              <span>{t('canvas.zoomImage')}</span>
            </button>
          )}
          {canOpenExternal && (
            <button
              type="button"
              className={css.actionBtn}
              data-testid="course-source-open-external"
              onClick={handleOpenPreview}
            >
              <IconRightUpOutlineRegular size={12} />
              <span>
                {module.sourceKind === 'web' ? t('source.openBrowser') : t('source.openDocument')}
              </span>
            </button>
          )}
          <button
            type="button"
            className={css.actionBtn}
            data-testid="course-source-ask"
            onClick={handleAsk}
          >
            <IconQuestionOutlineRegular size={12} />
            <span>{t('source.askSource')}</span>
          </button>
        </div>
      </header>

      <div className={css.body}>
        <div className={css.metaBar}>
          <Tag tone="info">{t(sourceKindLocaleKey(module.sourceKind))}</Tag>
          {pageLabel !== null && <Tag tone="quiet">{pageLabel}</Tag>}
          <span className={css.uriText} title={module.uri}>{module.uri}</span>
        </div>

        {previewSrc !== undefined && (
          <button
            type="button"
            className={css.previewButton}
            aria-label={t('canvas.zoomImage')}
            data-testid="course-source-preview"
            onClick={handleOpenLightbox}
          >
            <img className={css.previewImage} src={previewSrc} alt={module.title} />
          </button>
        )}

        {module.excerpt !== undefined && module.excerpt.length > 0 && (
          <div className={css.excerptCard} data-testid="course-source-excerpt">
            <span className={css.excerptLabel}>{t('source.excerptLabel')}</span>
            <MarkdownText text={module.excerpt} labels={markdownLabels} variant="compact" />
          </div>
        )}

        {module.caption !== undefined && module.caption.length > 0 && (
          <p className={css.captionText}>{module.caption}</p>
        )}
      </div>

      {lightboxOpen && previewSrc !== undefined && (
        <ImageLightbox
          src={previewSrc}
          alt={module.title}
          labels={lightboxLabels}
          onClose={handleCloseLightbox}
        />
      )}
    </section>
  )
}
