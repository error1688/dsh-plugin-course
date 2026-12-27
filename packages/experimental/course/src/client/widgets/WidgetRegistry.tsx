/**
 * Lazy-loaded declarative Micro-Widget registry mapping `WidgetStageModule.widgetType`
 * onto on-demand dynamic `import()` chunks so main `lib/client.js` stays lean.
 * @module @deepseek-ai/dsh-course/client/widgets/WidgetRegistry
 */

import { Component, lazy, Suspense, useCallback } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import {
  IconLayersOutlineRegular,
  IconLoadingOutlineRegular,
  IconQuestionOutlineRegular,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { QaAnchor, WidgetStageModule } from '../../types.ts'
import type { WidgetActionEvent } from '../../widget-protocol.ts'
import type { NS } from '../locales.ts'
import type { CourseVoiceTranscriber } from '../stage/CourseVoiceButton.tsx'
import css from './WidgetRegistry.module.css'

/** Shared props accepted by every lazy-loaded Wave 1 Micro-Widget component. */
export interface CourseWidgetComponentProps extends PropsLocale<typeof NS> {
  readonly module: WidgetStageModule
  readonly onAskAnchor: (anchor: QaAnchor, label: string) => void
  readonly onWidgetAction?: ((event: WidgetActionEvent) => void | Promise<void>) | undefined
  readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined
  readonly hostSttAvailable?: boolean | undefined
  readonly isCompleted?: boolean | undefined
}

const LazyWhiteboardWidget = lazy(() => import('./WhiteboardWidget.tsx'))
const LazyMindmapWidget = lazy(() => import('./MindmapWidget.tsx'))
const LazyTimelineWidget = lazy(() => import('./TimelineWidget.tsx'))
const LazyPracticeCardsWidget = lazy(() => import('./PracticeCardsWidget.tsx'))
const LazyRoleplayStageWidget = lazy(() => import('./RoleplayStageWidget.tsx'))
const LazyTikzDiagramWidget = lazy(() => import('./TikzDiagramWidget.tsx'))

interface WidgetErrorBoundaryProps {
  readonly resetKey: string
  readonly errorLabel: string
  readonly children: ReactNode
}

interface WidgetErrorBoundaryState {
  readonly hasError: boolean
  readonly resetKey: string
}

class WidgetErrorBoundary extends Component<WidgetErrorBoundaryProps, WidgetErrorBoundaryState> {
  constructor(props: WidgetErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, resetKey: props.resetKey }
  }

  static getDerivedStateFromError(): Partial<WidgetErrorBoundaryState> {
    return { hasError: true }
  }

  static getDerivedStateFromProps(
    props: WidgetErrorBoundaryProps,
    state: WidgetErrorBoundaryState,
  ): WidgetErrorBoundaryState | null {
    if (props.resetKey !== state.resetKey) {
      return { hasError: false, resetKey: props.resetKey }
    }
    return null
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error boundary keeps the rest of the Course Stage interactive.
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return <div className={css.errorBanner} role="alert">{this.props.errorLabel}</div>
    }
    return this.props.children
  }
}

/**
 * Render one `WidgetStageModule` by dispatching to its lazy-loaded Wave 1 widget chunk
 * or a forward-compatible fallback inspector for future/custom widget types.
 * @param props - widget module state, Q&A anchor callback, interactive action sink, and locale translator.
 * @returns rendered micro-widget surface.
 */
export function WidgetRegistry({
  module,
  onAskAnchor,
  onWidgetAction,
  onTranscribeVoice,
  hostSttAvailable,
  isCompleted = false,
  t,
}: CourseWidgetComponentProps): ReactNode {
  const handleFallbackAsk = useCallback(() => {
    onAskAnchor(
      {
        pane: 'math',
        moduleId: module.moduleId,
        moduleKind: 'widget',
        refId: module.widgetType,
        excerpt: module.title,
      },
      module.title,
    )
  }, [module, onAskAnchor])

  const loadingFallback = (
    <div className={css.loadingBox} role="status" data-testid="course-widget-loading">
      <IconLoadingOutlineRegular size={18} className={css.spinner} />
      <span>{t('widget.loading')}</span>
    </div>
  )

  const renderBuiltIn = (): ReactNode | null => {
    switch (module.widgetType) {
      case 'whiteboard':
        return (
          <LazyWhiteboardWidget
            module={module}
            onAskAnchor={onAskAnchor}
            onWidgetAction={onWidgetAction}
            t={t}
          />
        )
      case 'mindmap':
        return (
          <LazyMindmapWidget
            module={module}
            onAskAnchor={onAskAnchor}
            onWidgetAction={onWidgetAction}
            t={t}
          />
        )
      case 'timeline':
        return (
          <LazyTimelineWidget
            module={module}
            onAskAnchor={onAskAnchor}
            onWidgetAction={onWidgetAction}
            t={t}
          />
        )
      case 'practice_cards':
        return (
          <LazyPracticeCardsWidget
            module={module}
            onAskAnchor={onAskAnchor}
            onWidgetAction={onWidgetAction}
            isCompleted={isCompleted}
            t={t}
          />
        )
      case 'roleplay_stage':
        return (
          <LazyRoleplayStageWidget
            module={module}
            onAskAnchor={onAskAnchor}
            onWidgetAction={onWidgetAction}
            onTranscribeVoice={onTranscribeVoice}
            hostSttAvailable={hostSttAvailable}
            isCompleted={isCompleted}
            t={t}
          />
        )
      case 'tikz_diagram':
        return (
          <LazyTikzDiagramWidget
            module={module}
            onAskAnchor={onAskAnchor}
            onWidgetAction={onWidgetAction}
            t={t}
          />
        )
      default:
        return null
    }
  }

  const builtIn = renderBuiltIn()
  if (builtIn !== null) {
    return (
      <WidgetErrorBoundary
        resetKey={`${module.moduleId}:${module.revision}:${module.widgetType}`}
        errorLabel={t('widget.loadError')}
      >
        <Suspense fallback={loadingFallback}>{builtIn}</Suspense>
      </WidgetErrorBoundary>
    )
  }

  return (
    <section
      className={css.fallbackRoot}
      aria-label={module.title}
      data-testid="course-widget-stage"
      data-widget-type={module.widgetType}
    >
      <header className={css.fallbackHeader}>
        <div className={css.titleGroup}>
          <IconLayersOutlineRegular size={14} />
          <h3 className={css.title}>{module.title}</h3>
          <Tag tone="info">{t('widget.unknownType', { type: module.widgetType })}</Tag>
        </div>
        <button type="button" className={css.askButton} onClick={handleFallbackAsk}>
          <IconQuestionOutlineRegular size={13} />
          <span>{t('widget.ask')}</span>
        </button>
      </header>
      <pre className={css.specPre}>{JSON.stringify(module.spec, null, 2)}</pre>
    </section>
  )
}
