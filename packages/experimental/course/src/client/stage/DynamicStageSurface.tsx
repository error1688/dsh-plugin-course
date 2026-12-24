/**
 * Universal multi-module stage surface rendering `StageSceneState` (`canvas`,
 * `lab`, `studio`, `source`, `widget`) across `focus`, `split-horizontal`,
 * `split-vertical`, and `gallery` layouts.
 * @module @deepseek-ai/dsh-course/client/stage/DynamicStageSurface
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCodeOutlineRegular,
  IconDeliverDocRegular,
  IconEyeOutlineRegular,
  IconGaugeOutlineRegular,
  IconLayersOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  AnnotatedBlock,
  AnnotatedTerm,
  CanvasStageModule,
  CodeRunOutput,
  LabStageModule,
  QaAnchor,
  SimParamValue,
  SimStageState,
  SourceStageModule,
  StageLayout,
  StageModule,
  StageModuleKind,
  StageSceneState,
} from '../../types.ts'
import type { NS } from '../locales.ts'
import { WidgetRegistry } from '../widgets/WidgetRegistry.tsx'
import { AnnotatedCanvas } from './AnnotatedCanvas.tsx'
import { CodeStage } from './CodeStage.tsx'
import type { CourseVoiceTranscriber } from './CourseVoiceButton.tsx'
import { SimStage, type SimHostTheme } from './SimStage.tsx'
import { SourceStage } from './SourceStage.tsx'
import { formatSimAskExcerpt, type CourseStageSurfaceCallbacks } from './stage-shared.ts'
import css from './CourseStage.module.css'

/** Inputs of {@link DynamicStageSurface}. */
export interface DynamicStageSurfaceProps extends PropsLocale<typeof NS>, CourseStageSurfaceCallbacks {
  readonly scene: StageSceneState
  readonly containerNarrow: boolean
  readonly layoutOverride?: StageLayout | null | undefined
  readonly activeModuleOverride?: string | null | undefined
  readonly theme?: SimHostTheme | undefined
  readonly onSelectModule: (moduleId: string) => void
  readonly onAskAnchor: (anchor: QaAnchor, label: string) => void
  readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined
  readonly hostSttAvailable?: boolean | undefined
  readonly isCompleted?: boolean | undefined
}

function moduleKindIcon(kind: StageModuleKind): ReactNode {
  switch (kind) {
    case 'canvas': return <IconDeliverDocRegular size={14} />
    case 'lab': return <IconCodeOutlineRegular size={14} />
    case 'studio': return <IconGaugeOutlineRegular size={14} />
    case 'source': return <IconEyeOutlineRegular size={14} />
    case 'widget': return <IconLayersOutlineRegular size={14} />
  }
}

function ModuleTabButton({
  module,
  selected,
  onSelect,
}: {
  readonly module: StageModule
  readonly selected: boolean
  readonly onSelect: (moduleId: string) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelect(module.moduleId)
  }, [module.moduleId, onSelect])
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      data-module-tab={module.moduleId}
      className={clsx(css.focusTab, selected && css.focusTabActive)}
      onClick={handleClick}
    >
      {moduleKindIcon(module.kind)}
      <span>{module.title}</span>
    </button>
  )
}

function LabModuleView({
  module,
  onAskAnchor,
  onRunLabCode,
  onSubmitLabWork,
  onOpenDocument,
  onOpenTerminal,
  t,
}: {
  readonly module: LabStageModule
  readonly onAskAnchor: (anchor: QaAnchor, label: string) => void
  readonly onRunLabCode?: DynamicStageSurfaceProps['onRunLabCode']
  readonly onSubmitLabWork?: DynamicStageSurfaceProps['onSubmitLabWork']
  readonly onOpenDocument?: ((uri: string, page?: number) => void) | undefined
  readonly onOpenTerminal?: (() => void) | undefined
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const effectiveFile = selectedFile !== null && module.files[selectedFile] !== undefined
    ? selectedFile
    : module.activeFilePath

  const handleAskLine = useCallback(
    (filePath: string, lineNumber: number, lineText: string) => {
      onAskAnchor(
        {
          pane: 'code',
          moduleId: module.moduleId,
          moduleKind: 'lab',
          refId: filePath,
          lines: [lineNumber],
          excerpt: lineText.trim(),
        },
        `${filePath}:L${lineNumber} · ${lineText.trim()}`,
      )
    },
    [module.moduleId, onAskAnchor],
  )

  const handleRun = useMemo(() => {
    if (onRunLabCode === undefined) return undefined
    return (request: { readonly filePath: string; readonly language: string; readonly content: string }) =>
      onRunLabCode({ moduleId: module.moduleId, ...request })
  }, [module.moduleId, onRunLabCode])

  const handleSubmit = useMemo(() => {
    if (onSubmitLabWork === undefined) return undefined
    return (request: {
      readonly filePath: string
      readonly language: string
      readonly content: string
      readonly runOutput?: CodeRunOutput | undefined
    }) => onSubmitLabWork({ moduleId: module.moduleId, ...request })
  }, [module.moduleId, onSubmitLabWork])

  return (
    <CodeStage
      files={module.files}
      activeFilePath={effectiveFile}
      latestPatch={null}
      defaultMode={module.mode}
      runnable={module.runnable}
      onSelectFile={setSelectedFile}
      onAskLine={handleAskLine}
      onRunCode={handleRun}
      onSubmitCode={handleSubmit}
      onOpenLocalFile={onOpenDocument}
      onOpenTerminal={onOpenTerminal}
      t={t}
    />
  )
}

function StudioModuleView({
  moduleId,
  sim,
  studioScenes,
  theme,
  onSelectScene,
  onAskAnchor,
  t,
}: {
  readonly moduleId: string
  readonly sim: SimStageState
  readonly studioScenes: readonly SimStageState[]
  readonly theme?: SimHostTheme | undefined
  readonly onSelectScene: (simId: string) => void
  readonly onAskAnchor: (anchor: QaAnchor, label: string) => void
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const [paramOverride, setParamOverride] = useState<{
    readonly key: string
    readonly params: Readonly<Record<string, SimParamValue>>
  } | null>(null)
  const mountKey = `${sim.simId}:${sim.mountRevision}`
  const mergedParams = useMemo(() => {
    if (paramOverride !== null && paramOverride.key === mountKey) {
      return { ...sim.params, ...paramOverride.params }
    }
    return sim.params
  }, [sim.params, paramOverride, mountKey])

  const handleParamsChange = useCallback(
    (patch: Readonly<Record<string, SimParamValue>>) => {
      setParamOverride(prev => ({
        key: mountKey,
        params: { ...(prev?.key === mountKey ? prev.params : {}), ...patch },
      }))
    },
    [mountKey],
  )

  const handleAskSim = useCallback(
    (simState: SimStageState, readouts: Readonly<Record<string, number | string>>) => {
      const excerpt = formatSimAskExcerpt(simState, readouts)
      onAskAnchor(
        {
          pane: 'sim',
          moduleId,
          moduleKind: 'studio',
          refId: simState.simId,
          excerpt,
        },
        excerpt,
      )
    },
    [moduleId, onAskAnchor],
  )

  return (
    <SimStage
      sim={sim}
      params={mergedParams}
      theme={theme}
      scenes={studioScenes}
      onSelectScene={onSelectScene}
      allowReferenceUpload
      onParamsChange={handleParamsChange}
      onAskSim={handleAskSim}
      t={t}
    />
  )
}

/**
 * Resolve the effective dynamic stage layout shown to the learner, honoring an explicit
 * user override first and collapsing multi-pane layouts to `focus` on narrow containers.
 * @param sceneLayout - stage layout requested by the current lesson scene.
 * @param containerNarrow - whether the stage container is below the split breakpoint.
 * @param layoutOverride - explicit user selection from the layout switcher, if any.
 * @returns effective {@link StageLayout} rendered by {@link DynamicStageSurface}.
 */
export function resolveDynamicStageLayout(
  sceneLayout: StageLayout,
  containerNarrow: boolean,
  layoutOverride: StageLayout | null | undefined,
): StageLayout {
  return layoutOverride ?? (containerNarrow && sceneLayout !== 'focus' ? 'focus' : sceneLayout)
}

/**
 * Render the active dynamic stage scene composed by `stage_present`, `stage_patch`, and `stage_layout`.
 * @param props - scene state, responsive flags, theme, and interaction callbacks.
 * @returns dynamic stage layout surface.
 */
export function DynamicStageSurface({
  scene,
  containerNarrow,
  layoutOverride = null,
  activeModuleOverride = null,
  theme,
  onSelectModule,
  onAskAnchor,
  onRunLabCode,
  onSubmitLabWork,
  onOpenDocument,
  onOpenWeb,
  onOpenTerminal,
  onWidgetAction,
  onTranscribeVoice,
  hostSttAvailable,
  isCompleted = false,
  t,
}: DynamicStageSurfaceProps): ReactNode {
  const tabBarRef = useRef<HTMLDivElement | null>(null)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const orderedModules = useMemo<readonly StageModule[]>(() => {
    const list: StageModule[] = []
    for (const id of scene.moduleOrder) {
      const mod = scene.modules[id]
      if (mod !== undefined) list.push(mod)
    }
    return list
  }, [scene.moduleOrder, scene.modules])

  const studioScenes = useMemo<readonly SimStageState[]>(() => {
    const sims: SimStageState[] = []
    for (const mod of orderedModules) {
      if (mod.kind === 'studio') sims.push(mod.sim)
    }
    return sims
  }, [orderedModules])

  const resolvedLayout = resolveDynamicStageLayout(scene.layout, containerNarrow, layoutOverride)

  const primaryModuleId =
    (activeModuleOverride !== null && scene.modules[activeModuleOverride] !== undefined
      ? activeModuleOverride
      : scene.activeModuleIds[0])
    ?? orderedModules[0]?.moduleId
    ?? null

  const visibleModuleIds = useMemo<readonly string[]>(() => {
    if (resolvedLayout === 'focus') {
      return primaryModuleId === null ? [] : [primaryModuleId]
    }
    if (resolvedLayout === 'gallery') {
      return orderedModules.map(mod => mod.moduleId)
    }
    const base = scene.activeModuleIds.filter(id => scene.modules[id] !== undefined)
    if (activeModuleOverride !== null && scene.modules[activeModuleOverride] !== undefined && !base.includes(activeModuleOverride)) {
      return [activeModuleOverride, ...base].slice(0, 2)
    }
    if (base.length >= 2) return base.slice(0, 2)
    if (orderedModules.length >= 2) return orderedModules.slice(0, 2).map(mod => mod.moduleId)
    return base.length > 0 ? base : orderedModules.slice(0, 1).map(mod => mod.moduleId)
  }, [resolvedLayout, primaryModuleId, orderedModules, scene.activeModuleIds, scene.modules, activeModuleOverride])

  const handleAskCanvasBlock = useCallback(
    (module: CanvasStageModule, block: AnnotatedBlock | null, term?: AnnotatedTerm) => {
      const excerpt = term !== undefined
        ? `${term.term}${term.reading ? ` (${term.reading})` : ''}: ${term.note}`
        : (block?.content ?? module.markdown ?? module.title)
      const label = term !== undefined
        ? `${module.title} · ${term.term}`
        : `${module.title}${block?.title ? ` · ${block.title}` : ''}`
      onAskAnchor(
        {
          pane: 'math',
          moduleId: module.moduleId,
          moduleKind: 'canvas',
          ...(block === null ? {} : { refId: block.blockId }),
          excerpt,
        },
        label,
      )
    },
    [onAskAnchor],
  )

  const handleAskSource = useCallback(
    (module: SourceStageModule) => {
      const pageSuffix = module.page === undefined ? '' : ` · p.${module.page}`
      const excerpt = module.excerpt ?? module.caption ?? module.uri
      onAskAnchor(
        {
          pane: 'math',
          moduleId: module.moduleId,
          moduleKind: 'source',
          refId: module.moduleId,
          excerpt,
        },
        `${module.title}${pageSuffix}`,
      )
    },
    [onAskAnchor],
  )

  const showModuleTabs = orderedModules.length > 1 && (resolvedLayout === 'focus' || visibleModuleIds.length < orderedModules.length)
  const autoCollapsedLayout =
    containerNarrow
    && scene.layout !== 'focus'
    && layoutOverride === null
    && orderedModules.length > 1

  const [tabOverflow, setTabOverflow] = useState<{ readonly left: boolean; readonly right: boolean }>({
    left: false,
    right: false,
  })

  useEffect(() => {
    const bar = tabBarRef.current
    if (bar === null || !showModuleTabs) {
      setTabOverflow(prev => (prev.left || prev.right ? { left: false, right: false } : prev))
      return
    }
    const measure = () => {
      const left = bar.scrollLeft > 1
      const right = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1
      setTabOverflow(prev => (prev.left === left && prev.right === right ? prev : { left, right }))
    }
    measure()
    bar.addEventListener('scroll', measure, { passive: true })
    if (typeof ResizeObserver === 'undefined') {
      return () => { bar.removeEventListener('scroll', measure) }
    }
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => {
      bar.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [showModuleTabs, orderedModules.length, primaryModuleId])

  useEffect(() => {
    const bar = tabBarRef.current
    if (bar === null || primaryModuleId === null) return
    const activeTab = [...bar.querySelectorAll<HTMLButtonElement>('[data-module-tab]')]
      .find(el => el.getAttribute('data-module-tab') === primaryModuleId)
    if (activeTab !== undefined && typeof activeTab.scrollIntoView === 'function') {
      activeTab.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }
  }, [primaryModuleId, showModuleTabs])

  const lastActiveGalleryId = resolvedLayout === 'gallery'
    ? (scene.activeModuleIds.at(-1) ?? null)
    : null

  useEffect(() => {
    const grid = gridRef.current
    if (grid === null || lastActiveGalleryId === null) return
    const target = [...grid.querySelectorAll<HTMLDivElement>('[data-stage-module]')]
      .find(el => el.getAttribute('data-stage-module') === lastActiveGalleryId)
    if (target !== undefined && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [lastActiveGalleryId, orderedModules.length])

  return (
    <div
      className={css.dynamicStageRoot}
      data-testid="course-dynamic-stage"
      data-stage-layout={resolvedLayout}
    >
      {showModuleTabs && (
        <div
          ref={tabBarRef}
          className={css.focusTabBar}
          role="tablist"
          aria-label={t('stage.paneSwitcher')}
          data-overflow-left={tabOverflow.left ? 'true' : undefined}
          data-overflow-right={tabOverflow.right ? 'true' : undefined}
        >
          {orderedModules.map(mod => (
            <ModuleTabButton
              key={mod.moduleId}
              module={mod}
              selected={visibleModuleIds.includes(mod.moduleId)}
              onSelect={onSelectModule}
            />
          ))}
        </div>
      )}
      {autoCollapsedLayout && (
        <div className={css.narrowLayoutNote} data-testid="course-narrow-layout-note">
          {t('stage.narrowCollapsedHint', { count: String(orderedModules.length) })}
        </div>
      )}

      <div
        ref={gridRef}
        className={clsx(
          css.dynamicStageGrid,
          resolvedLayout === 'focus' && css.dynamicLayoutFocus,
          resolvedLayout === 'split-horizontal' && css.dynamicLayoutSplitHorizontal,
          resolvedLayout === 'split-vertical' && css.dynamicLayoutSplitVertical,
          resolvedLayout === 'gallery' && css.dynamicLayoutGallery,
        )}
        data-visible-count={String(visibleModuleIds.length)}
      >
        {orderedModules.map((mod) => {
          const visible = visibleModuleIds.includes(mod.moduleId)
          const galleryHighlighted = resolvedLayout === 'gallery' && scene.activeModuleIds.includes(mod.moduleId)
          return (
            <div
              key={mod.moduleId}
              className={clsx(
                css.paneSlot,
                !visible && css.paneHidden,
                galleryHighlighted && css.paneGalleryActive,
              )}
              data-stage-module={mod.moduleId}
              data-stage-module-kind={mod.kind}
              data-active-module={galleryHighlighted ? 'true' : undefined}
              hidden={!visible}
            >
              {mod.kind === 'canvas' && (
                <AnnotatedCanvas module={mod} onAskBlock={handleAskCanvasBlock} t={t} />
              )}
              {mod.kind === 'lab' && (
                <LabModuleView
                  module={mod}
                  onAskAnchor={onAskAnchor}
                  onRunLabCode={onRunLabCode}
                  onSubmitLabWork={onSubmitLabWork}
                  onOpenDocument={onOpenDocument}
                  onOpenTerminal={onOpenTerminal}
                  t={t}
                />
              )}
              {mod.kind === 'studio' && (
                <StudioModuleView
                  moduleId={mod.moduleId}
                  sim={mod.sim}
                  studioScenes={studioScenes}
                  theme={theme}
                  onSelectScene={onSelectModule}
                  onAskAnchor={onAskAnchor}
                  t={t}
                />
              )}
              {mod.kind === 'source' && (
                <SourceStage
                  module={mod}
                  onAskSource={handleAskSource}
                  onOpenDocument={onOpenDocument}
                  onOpenWeb={onOpenWeb}
                  t={t}
                />
              )}
              {mod.kind === 'widget' && (
                <WidgetRegistry
                  module={mod}
                  onAskAnchor={onAskAnchor}
                  onWidgetAction={onWidgetAction}
                  onTranscribeVoice={onTranscribeVoice}
                  hostSttAvailable={hostSttAvailable}
                  isCompleted={isCompleted}
                  t={t}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
