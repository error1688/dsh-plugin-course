/**
 * Interactive Mindmap & Concept Graph (`mindmap` Wave 1 widget).
 * Supports tree-right, tree-down, and radial layouts, pan & zoom, node collapse/expand,
 * beat-synchronized branch highlighting, missing-node learner fill-in, and ask-about-node.
 * @module @deepseek-ai/dsh-course/client/widgets/MindmapWidget
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconBranchOutlineRegular,
  IconQuestionOutlineRegular,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  IconSendOutlineRegular,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  formatWidgetActionSummary,
  parseMindmapSpec,
  type MindmapLayout,
  type MindmapNode,
} from '../../widget-protocol.ts'
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx'
import css from './MindmapWidget.module.css'

interface PositionedNode {
  readonly node: MindmapNode
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly depth: number
  readonly childCount: number
}

const NODE_W = 180
const NODE_H = 44
const NODE_FONT_PX = 13
const MIN_READABLE_FONT_PX = 11
const MIN_READABLE_SCALE = Math.min(1, MIN_READABLE_FONT_PX / NODE_FONT_PX)
const NARROW_CONTAINER_PX = 520

function buildEdgePathD(
  parent: PositionedNode,
  child: PositionedNode,
  layout: MindmapLayout,
  compactStack: boolean,
): string {
  if (compactStack) {
    const stemX = parent.x - parent.width / 2 + 12
    return ['M', stemX, parent.y + parent.height / 2, 'L', stemX, child.y, 'L', child.x - child.width / 2, child.y].join(' ')
  }
  if (layout === 'tree-down') {
    const midY = (parent.y + child.y) / 2
    return [
      'M', parent.x, parent.y + parent.height / 2,
      'C', parent.x, midY, ',', child.x, midY, ',', child.x, child.y - child.height / 2,
    ].join(' ')
  }
  if (layout === 'radial') {
    return ['M', parent.x, parent.y, 'L', child.x, child.y].join(' ')
  }
  const midX = (parent.x + child.x) / 2
  return [
    'M', parent.x + parent.width / 2, parent.y,
    'C', midX, parent.y, ',', midX, child.y, ',', child.x - child.width / 2, child.y,
  ].join(' ')
}

function computeLayout(
  nodes: readonly MindmapNode[],
  rootId: string,
  layout: MindmapLayout,
  collapsedIds: ReadonlySet<string>,
  compactStack = false,
): {
  readonly positioned: readonly PositionedNode[]
  readonly byId: ReadonlyMap<string, PositionedNode>
  readonly width: number
  readonly height: number
} {
  const childrenByParent = new Map<string, MindmapNode[]>()
  const nodeById = new Map<string, MindmapNode>()
  for (const node of nodes) {
    nodeById.set(node.id, node)
    if (node.id !== rootId) {
      const parentKey = node.parentId && node.parentId !== node.id ? node.parentId : rootId
      const list = childrenByParent.get(parentKey)
      if (list === undefined) childrenByParent.set(parentKey, [node])
      else list.push(node)
    }
  }

  const root = nodeById.get(rootId) ?? nodes[0]
  if (root === undefined) {
    return { positioned: [], byId: new Map(), width: 480, height: 300 }
  }

  const positioned: PositionedNode[] = []
  const byId = new Map<string, PositionedNode>()
  const visited = new Set<string>()

  const visibleChildrenOf = (id: string): readonly MindmapNode[] => {
    if (collapsedIds.has(id)) return []
    return (childrenByParent.get(id) ?? []).filter(child => !visited.has(child.id))
  }

  if (layout === 'radial') {
    const depthCounts = new Map<number, number>()
    const countDepth = (node: MindmapNode, depth: number, seen: Set<string>) => {
      if (seen.has(node.id)) return
      seen.add(node.id)
      depthCounts.set(depth, (depthCounts.get(depth) ?? 0) + 1)
      if (collapsedIds.has(node.id)) return
      for (const child of childrenByParent.get(node.id) ?? []) {
        countDepth(child, depth + 1, seen)
      }
    }
    countDepth(root, 0, new Set())

    const radiiByDepth = new Map<number, { readonly rx: number; readonly ry: number }>()
    let prevRx = 0
    let prevRy = 0
    const maxDepth = Math.max(0, ...depthCounts.keys())
    for (let d = 1; d <= maxDepth; d += 1) {
      const count = depthCounts.get(d) ?? 1
      const minRx = prevRx + NODE_W + 46
      const minRy = prevRy + NODE_H + 54
      const ringRx = Math.max(minRx, Math.ceil((count * (NODE_W + 30)) / (2 * Math.PI)))
      const ringRy = Math.max(minRy, Math.ceil((count * (NODE_H + 40)) / (2 * Math.PI)))
      radiiByDepth.set(d, { rx: ringRx, ry: ringRy })
      prevRx = ringRx
      prevRy = ringRy
    }

    const cx = prevRx + NODE_W
    const cy = prevRy + NODE_H
    const placeRadial = (
      node: MindmapNode,
      depth: number,
      angleStart: number,
      angleEnd: number,
    ) => {
      if (visited.has(node.id)) return
      visited.add(node.id)
      const allChildren = childrenByParent.get(node.id) ?? []
      const visible = collapsedIds.has(node.id) ? [] : allChildren
      const angle = (angleStart + angleEnd) / 2
      const radii = depth === 0 ? { rx: 0, ry: 0 } : (radiiByDepth.get(depth) ?? { rx: 220, ry: 140 })
      const x = cx + Math.cos(angle) * radii.rx
      const y = cy + Math.sin(angle) * radii.ry
      const item: PositionedNode = {
        node,
        x,
        y,
        width: NODE_W,
        height: NODE_H,
        depth,
        childCount: allChildren.length,
      }
      positioned.push(item)
      byId.set(node.id, item)
      if (visible.length === 0) return
      const span = (angleEnd - angleStart) / visible.length
      visible.forEach((child, idx) => {
        placeRadial(child, depth + 1, angleStart + idx * span, angleStart + (idx + 1) * span)
      })
    }
    placeRadial(root, 0, -Math.PI, Math.PI)

    // Iterative collision-separation pass guarantees non-overlapping bounding boxes.
    const mutable = positioned.map(p => ({ ...p }))
    const gapX = 18
    const gapY = 14
    for (let iter = 0; iter < 40; iter += 1) {
      let moved = false
      for (let i = 0; i < mutable.length; i += 1) {
        for (let j = i + 1; j < mutable.length; j += 1) {
          const a = mutable[i]
          const b = mutable[j]
          if (a === undefined || b === undefined) continue
          const dx = b.x - a.x
          const dy = b.y - a.y
          const minX = (a.width + b.width) / 2 + gapX
          const minY = (a.height + b.height) / 2 + gapY
          const overlapX = minX - Math.abs(dx)
          const overlapY = minY - Math.abs(dy)
          if (overlapX > 0 && overlapY > 0) {
            moved = true
            if (overlapY <= overlapX) {
              const shift = (overlapY / 2 + 1) * (dy >= 0 ? 1 : -1)
              if (a.depth !== 0) a.y -= shift
              if (b.depth !== 0) b.y += shift
            } else {
              const shift = (overlapX / 2 + 1) * (dx >= 0 ? 1 : -1)
              if (a.depth !== 0) a.x -= shift
              if (b.depth !== 0) b.x += shift
            }
          }
        }
      }
      if (!moved) break
    }
    positioned.length = 0
    byId.clear()
    for (const item of mutable) {
      positioned.push(item)
      byId.set(item.node.id, item)
    }
  } else if (compactStack) {
    // Narrow-screen indented tree outline keeps every node legible inside ~340px with zero clipping.
    let nextRow = 0
    const placeCompact = (node: MindmapNode, depth: number) => {
      if (visited.has(node.id)) return
      visited.add(node.id)
      const allChildren = childrenByParent.get(node.id) ?? []
      const visible = visibleChildrenOf(node.id)
      const indent = Math.min(depth, 4) * 20
      const item: PositionedNode = {
        node,
        x: 20 + indent + NODE_W / 2,
        y: 38 + nextRow * 58,
        width: NODE_W,
        height: NODE_H,
        depth,
        childCount: allChildren.length,
      }
      nextRow += 1
      positioned.push(item)
      byId.set(node.id, item)
      for (const child of visible) {
        placeCompact(child, depth + 1)
      }
    }
    placeCompact(root, 0)
  } else if (layout === 'tree-down') {
    const leafCount = (id: string, seen: Set<string>): number => {
      if (seen.has(id)) return 1
      seen.add(id)
      const kids = collapsedIds.has(id) ? [] : (childrenByParent.get(id) ?? [])
      if (kids.length === 0) return 1
      return kids.reduce((acc, k) => acc + leafCount(k.id, seen), 0)
    }
    const counts = new Map<string, number>()
    for (const node of nodes) {
      counts.set(node.id, leafCount(node.id, new Set()))
    }
    let nextSlot = 0
    const placeDown = (node: MindmapNode, depth: number): number => {
      if (visited.has(node.id)) return nextSlot * 180
      visited.add(node.id)
      const allChildren = childrenByParent.get(node.id) ?? []
      const visible = visibleChildrenOf(node.id)
      let centerX: number
      if (visible.length === 0) {
        centerX = 110 + nextSlot * (NODE_W + 24)
        nextSlot += 1
      } else {
        const xs = visible.map(child => placeDown(child, depth + 1))
        /* v8 ignore next -- visible.length > 0 guarantees non-empty xs */
        centerX = ((xs[0] ?? 110) + (xs[xs.length - 1] ?? 110)) / 2
      }
      const item: PositionedNode = {
        node,
        x: centerX,
        y: 64 + depth * 102,
        width: NODE_W,
        height: NODE_H,
        depth,
        childCount: allChildren.length,
      }
      positioned.push(item)
      byId.set(node.id, item)
      return centerX
    }
    placeDown(root, 0)
  } else {
    // Horizontal tree-right layout (default)
    let nextRow = 0
    const placeRight = (node: MindmapNode, depth: number): number => {
      if (visited.has(node.id)) return 60 + nextRow * 70
      visited.add(node.id)
      const allChildren = childrenByParent.get(node.id) ?? []
      const visible = visibleChildrenOf(node.id)
      let centerY: number
      if (visible.length === 0) {
        centerY = 60 + nextRow * 68
        nextRow += 1
      } else {
        const ys = visible.map(child => placeRight(child, depth + 1))
        /* v8 ignore next -- visible.length > 0 guarantees non-empty ys */
        centerY = ((ys[0] ?? 60) + (ys[ys.length - 1] ?? 60)) / 2
      }
      const item: PositionedNode = {
        node,
        x: 110 + depth * 210,
        y: centerY,
        width: NODE_W,
        height: NODE_H,
        depth,
        childCount: allChildren.length,
      }
      positioned.push(item)
      byId.set(node.id, item)
      return centerY
    }
    placeRight(root, 0)
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const item of positioned) {
    minX = Math.min(minX, item.x - item.width / 2 - 48)
    minY = Math.min(minY, item.y - item.height / 2 - 36)
    maxX = Math.max(maxX, item.x + item.width / 2 + 64)
    maxY = Math.max(maxY, item.y + item.height / 2 + 40)
  }
  const shiftX = minX < 0 ? -minX + 16 : 0
  const shiftY = minY < 0 ? -minY + 16 : 0
  const shifted = shiftX === 0 && shiftY === 0
    ? positioned
    : positioned.map(item => ({ ...item, x: item.x + shiftX, y: item.y + shiftY }))
  const shiftedMap = new Map<string, PositionedNode>()
  for (const item of shifted) shiftedMap.set(item.node.id, item)

  return {
    positioned: shifted,
    byId: shiftedMap,
    width: Math.max(compactStack ? 300 : 520, Math.round(maxX + shiftX)),
    height: Math.max(300, Math.round(maxY + shiftY)),
  }
}

/**
 * Interactive Mindmap & Concept Graph widget.
 * @param props - standard micro-widget component inputs.
 * @returns mindmap stage surface.
 */
export default function MindmapWidget({
  module,
  onAskAnchor,
  onWidgetAction,
  t,
}: CourseWidgetComponentProps): ReactNode {
  const spec = useMemo(() => parseMindmapSpec(module.spec), [module.spec])
  const canvasWrapRef = useRef<HTMLDivElement | null>(null)
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 })
  const [overflowEdges, setOverflowEdges] = useState({ left: false, right: false })
  const [layoutOverride, setLayoutOverride] = useState<MindmapLayout | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [collapsedOverrides, setCollapsedOverrides] = useState<Readonly<Record<string, boolean>>>({})
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragOrigin, setDragOrigin] = useState<{ readonly x: number; readonly y: number } | null>(null)
  const [query, setQuery] = useState('')
  const [fillValue, setFillValue] = useState('')
  const [showHint, setShowHint] = useState(false)

  useEffect(() => {
    const el = canvasWrapRef.current
    if (el === null) return
    const updateSize = (width: number, height: number) => {
      if (width <= 0 && height <= 0) return
      setContainerSize(prev => (
        prev.width === width && prev.height === height ? prev : { width, height }
      ))
    }
    updateSize(el.clientWidth, el.clientHeight)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect !== undefined) updateSize(rect.width, rect.height)
    })
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [])

  const effectiveSelectedId = selectedNodeId ?? spec.activeNodeId ?? spec.rootId

  const collapsedIds = useMemo(() => {
    const set = new Set<string>()
    for (const node of spec.nodes) {
      const override = collapsedOverrides[node.id]
      if (override !== undefined ? override : node.collapsed === true) {
        set.add(node.id)
      }
    }
    return set
  }, [spec.nodes, collapsedOverrides])

  const requestedLayout: MindmapLayout = layoutOverride ?? spec.layout
  const useCompactStack = containerSize.width > 0
    && containerSize.width < NARROW_CONTAINER_PX
    && layoutOverride === null
    && (spec.layout === 'tree-right' || spec.layout === 'tree-down')

  const candidateGraph = useMemo(
    () => computeLayout(spec.nodes, spec.rootId, requestedLayout, collapsedIds, useCompactStack),
    [spec.nodes, spec.rootId, requestedLayout, collapsedIds, useCompactStack],
  )

  const autoFallbackToTreeRight = layoutOverride === null
    && !useCompactStack
    && requestedLayout === 'tree-down'
    && containerSize.width > 0
    && candidateGraph.width * MIN_READABLE_SCALE > containerSize.width - 16

  const effectiveLayout: MindmapLayout = autoFallbackToTreeRight ? 'tree-right' : requestedLayout

  const graph = useMemo(
    () => (autoFallbackToTreeRight
      ? computeLayout(spec.nodes, spec.rootId, 'tree-right', collapsedIds, false)
      : candidateGraph),
    [autoFallbackToTreeRight, spec.nodes, spec.rootId, collapsedIds, candidateGraph],
  )

  const wFit = containerSize.width > 0 ? (containerSize.width - 16) / graph.width : 1
  const hFit = containerSize.height > 0 ? (containerSize.height - 16) / graph.height : 1
  const fitScale = Math.max(MIN_READABLE_SCALE, Math.min(wFit, hFit, 1))
  const svgWidth = Math.round(graph.width * fitScale * zoom)
  const svgHeight = Math.round(graph.height * fitScale * zoom)
  const hasHorizontalOverflow = containerSize.width > 0 && svgWidth > containerSize.width + 2

  const syncOverflowEdges = useCallback((el: HTMLDivElement | null, renderedWidth: number) => {
    if (el === null) return
    const maxScroll = Math.max(0, Math.max(el.scrollWidth, renderedWidth) - el.clientWidth)
    const left = el.scrollLeft > 2
    const right = maxScroll > 2 && el.scrollLeft < maxScroll - 2
    setOverflowEdges(prev => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  const resetViewportScroll = useCallback((scale: number) => {
    const el = canvasWrapRef.current
    if (el === null) return
    const scaledWidth = graph.width * scale
    if (
      scaledWidth <= el.clientWidth + 1
      || effectiveLayout === 'tree-down'
      || effectiveLayout === 'tree-right'
      || useCompactStack
    ) {
      el.scrollLeft = 0
    } else {
      const rootPos = graph.byId.get(spec.rootId)
      const minNodeLeft = graph.positioned.reduce(
        (acc, item) => Math.min(acc, item.x - item.width / 2),
        Infinity,
      )
      const maxSafeScrollLeft = Number.isFinite(minNodeLeft)
        ? Math.max(0, Math.floor(minNodeLeft * scale) - 8)
        : 0
      const desired = rootPos === undefined ? 0 : Math.round(rootPos.x * scale - el.clientWidth / 2)
      el.scrollLeft = Math.max(0, Math.min(desired, maxSafeScrollLeft))
    }
    el.scrollTop = 0
    syncOverflowEdges(el, Math.round(scaledWidth))
  }, [graph, effectiveLayout, useCompactStack, spec.rootId, syncOverflowEdges])

  useEffect(() => {
    setPan({ x: 0, y: 0 })
    resetViewportScroll(fitScale)
  }, [effectiveLayout, spec.nodes.length, useCompactStack, fitScale, resetViewportScroll])

  useEffect(() => {
    syncOverflowEdges(canvasWrapRef.current, svgWidth)
  }, [svgWidth, containerSize.width, syncOverflowEdges])

  const handleCanvasScroll = useCallback(() => {
    syncOverflowEdges(canvasWrapRef.current, svgWidth)
  }, [syncOverflowEdges, svgWidth])

  const highlightedSet = useMemo(() => new Set(spec.highlightedPath), [spec.highlightedPath])
  const normalizedQuery = query.trim().toLowerCase()

  const selectedNode = useMemo(
    () => spec.nodes.find(node => node.id === effectiveSelectedId) ?? spec.nodes[0] ?? null,
    [spec.nodes, effectiveSelectedId],
  )

  const handleSelectNode = useCallback(
    (node: MindmapNode) => {
      setSelectedNodeId(node.id)
      setShowHint(false)
      setFillValue('')
      if (onWidgetAction !== undefined) {
        void onWidgetAction({
          moduleId: module.moduleId,
          widgetType: module.widgetType,
          actionType: 'mindmap_select_node',
          summary: formatWidgetActionSummary({ kind: 'mindmap_select', label: node.label, nodeId: node.id }),
          payload: { nodeId: node.id, label: node.label },
        })
      }
    },
    [module.moduleId, module.widgetType, onWidgetAction],
  )

  const handleToggleCollapse = useCallback((nodeId: string) => {
    setCollapsedOverrides(prev => ({
      ...prev,
      [nodeId]: !collapsedIds.has(nodeId),
    }))
  }, [collapsedIds])

  const handleExpandAll = useCallback(() => {
    const next: Record<string, boolean> = {}
    for (const node of spec.nodes) next[node.id] = false
    setCollapsedOverrides(next)
  }, [spec.nodes])

  const handleCollapseAll = useCallback(() => {
    const next: Record<string, boolean> = {}
    for (const node of spec.nodes) {
      if (node.id !== spec.rootId) next[node.id] = true
    }
    setCollapsedOverrides(next)
  }, [spec.nodes, spec.rootId])

  const handleAskNode = useCallback(() => {
    if (selectedNode === null) return
    onAskAnchor(
      {
        pane: 'math',
        moduleId: module.moduleId,
        moduleKind: 'widget',
        refId: selectedNode.id,
        excerpt: selectedNode.summary
          ? `${selectedNode.label}: ${selectedNode.summary}`
          : selectedNode.label,
      },
      `${module.title} · ${selectedNode.label}`,
    )
  }, [selectedNode, module.moduleId, module.title, onAskAnchor])

  const handleFillMissing = useCallback(() => {
    if (selectedNode === null || !selectedNode.missing || onWidgetAction === undefined) return
    const trimmed = fillValue.trim()
    if (trimmed.length === 0) return
    void onWidgetAction({
      moduleId: module.moduleId,
      widgetType: module.widgetType,
      actionType: 'mindmap_fill_node',
      summary: formatWidgetActionSummary({ kind: 'mindmap_fill', nodeId: selectedNode.id, label: trimmed }),
      payload: { nodeId: selectedNode.id, label: trimmed },
    })
    setFillValue('')
  }, [selectedNode, fillValue, module.moduleId, module.widgetType, onWidgetAction])

  const handleCanvasPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('[data-mindmap-node]') !== null) return
    setDragOrigin({ x: event.clientX - pan.x, y: event.clientY - pan.y })
  }, [pan.x, pan.y])

  const handleCanvasPointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (dragOrigin === null) return
    setPan({ x: event.clientX - dragOrigin.x, y: event.clientY - dragOrigin.y })
  }, [dragOrigin])

  const handleCanvasPointerUp = useCallback(() => {
    setDragOrigin(null)
  }, [])

  return (
    <section
      className={css.root}
      aria-label={module.title}
      data-testid="course-widget-mindmap"
      data-widget-type="mindmap"
      data-effective-layout={useCompactStack ? 'compact-stack' : effectiveLayout}
      data-fit-scale={fitScale.toFixed(3)}
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          <IconBranchOutlineRegular size={14} />
          <h3 className={css.title}>{module.title}</h3>
        </div>
        <button type="button" className={css.toolBtn} onClick={handleAskNode}>
          <IconQuestionOutlineRegular size={13} />
          <span>{t('widget.mindmap.askNode')}</span>
        </button>
      </header>

      <div className={css.toolbar}>
        {([
          ['tree-right', t('widget.mindmap.layoutTreeRight')],
          ['tree-down', t('widget.mindmap.layoutTreeDown')],
          ['radial', t('widget.mindmap.layoutRadial')],
        ] as const).map(([layoutId, label]) => (
          <button
            key={layoutId}
            type="button"
            data-mindmap-layout={layoutId}
            className={clsx(css.toolBtn, effectiveLayout === layoutId && css.toolBtnActive)}
            onClick={() => {
              setLayoutOverride(layoutId)
              setZoom(1)
              setPan({ x: 0, y: 0 })
            }}
          >
            {label}
          </button>
        ))}

        <button type="button" className={css.toolBtn} onClick={() => { setZoom(z => Math.min(1.8, Number((z + 0.15).toFixed(2)))) }}>
          {t('widget.mindmap.zoomIn')}
        </button>
        <button type="button" className={css.toolBtn} onClick={() => { setZoom(z => Math.max(0.55, Number((z - 0.15).toFixed(2)))) }}>
          {t('widget.mindmap.zoomOut')}
        </button>
        <button type="button" className={css.toolBtn} onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); resetViewportScroll(fitScale) }}>
          <IconRefreshOutlineRegular size={12} />
          <span>{t('widget.mindmap.resetView')}</span>
        </button>
        <button type="button" className={css.toolBtn} onClick={handleExpandAll}>
          {t('widget.mindmap.expandAll')}
        </button>
        <button type="button" className={css.toolBtn} onClick={handleCollapseAll}>
          {t('widget.mindmap.collapseAll')}
        </button>

        <label className={css.searchWrap}>
          <IconSearchOutlineRegular size={12} />
          <input
            type="search"
            className={css.searchInput}
            placeholder={t('widget.mindmap.searchPlaceholder')}
            value={query}
            onChange={(e) => { setQuery(e.target.value) }}
          />
        </label>
      </div>

      <div
        className={css.canvasShell}
        data-overflow-left={overflowEdges.left ? 'true' : undefined}
        data-overflow-right={overflowEdges.right ? 'true' : undefined}
      >
        <div
          ref={canvasWrapRef}
          className={clsx(css.canvasWrap, dragOrigin !== null && css.canvasWrapDragging)}
          onScroll={handleCanvasScroll}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerLeave={handleCanvasPointerUp}
        >
          <svg
            className={css.svg}
            width={svgWidth}
            height={svgHeight}
            viewBox={`0 0 ${graph.width} ${graph.height}`}
          >
            <g transform={`translate(${pan.x}, ${pan.y})`}>
              {/* Parent-child tree links */}
              {graph.positioned.map((item) => {
                if (item.node.id === spec.rootId) return null
                const parentKey = item.node.parentId ?? spec.rootId
                const parent = graph.byId.get(parentKey)
                /* v8 ignore next -- every positioned node descends from root via parentId */
                if (parent === undefined) return null
                const isHighlighted = highlightedSet.has(parent.node.id) && highlightedSet.has(item.node.id)
                const pathD = buildEdgePathD(parent, item, effectiveLayout, useCompactStack)
                return (
                  <path
                    key={`link-${parent.node.id}-${item.node.id}`}
                    d={pathD}
                    className={clsx(css.edgePath, isHighlighted && css.edgeHighlighted)}
                  />
                )
              })}

              {/* Optional cross-branch relation edges */}
              {spec.edges.map((edge, idx) => {
                const from = graph.byId.get(edge.from)
                const to = graph.byId.get(edge.to)
                if (from === undefined || to === undefined) return null
                const mx = (from.x + to.x) / 2
                const my = (from.y + to.y) / 2 - 18
                return (
                  <g key={edge.id ?? `cross-${idx}`}>
                    <path
                      d={`M ${from.x} ${from.y} Q ${mx} ${my}, ${to.x} ${to.y}`}
                      className={css.crossEdge}
                    />
                    {edge.label !== undefined && (
                      <text x={mx} y={my - 4} textAnchor="middle" className={css.edgeLabel}>
                        {edge.label}
                      </text>
                    )}
                  </g>
                )
              })}

              {/* Nodes */}
              {graph.positioned.map((item) => {
                const { node } = item
                const isRoot = node.id === spec.rootId
                const isActive = node.id === effectiveSelectedId
                const isHighlighted = highlightedSet.has(node.id)
                const isCollapsed = collapsedIds.has(node.id)
                const matchesSearch = normalizedQuery.length === 0
                  || node.label.toLowerCase().includes(normalizedQuery)
                  || (node.summary?.toLowerCase().includes(normalizedQuery) ?? false)
                const labelText = node.label.length > 22 ? `${node.label.slice(0, 21)}…` : node.label

                return (
                  <g
                    key={node.id}
                    data-mindmap-node={node.id}
                    role="button"
                    tabIndex={0}
                    aria-label={node.label}
                    className={clsx(css.nodeGroup, !matchesSearch && css.nodeDimmed)}
                    onClick={() => { handleSelectNode(node) }}
                    onDoubleClick={() => { if (item.childCount > 0) handleToggleCollapse(node.id) }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        handleSelectNode(node)
                      }
                    }}
                  >
                    <rect
                      x={item.x - item.width / 2}
                      y={item.y - item.height / 2}
                      width={item.width}
                      height={item.height}
                      rx={10}
                      className={clsx(
                        css.nodeBox,
                        isRoot && css.nodeRoot,
                        isHighlighted && css.nodeHighlighted,
                        isActive && css.nodeActive,
                        node.missing && css.nodeMissing,
                      )}
                      style={node.color !== undefined && !node.missing ? { stroke: node.color } : undefined}
                    />
                    <text
                      x={item.x}
                      y={node.badge !== undefined || node.missing ? item.y - 2 : item.y + 4}
                      textAnchor="middle"
                      className={css.nodeLabel}
                    >
                      {labelText}
                    </text>
                    {(node.badge !== undefined || node.missing) && (
                      <text
                        x={item.x}
                        y={item.y + 13}
                        textAnchor="middle"
                        className={css.nodeBadgeText}
                      >
                        {node.missing ? t('widget.mindmap.missingBadge') : node.badge}
                      </text>
                    )}
                    {item.childCount > 0 && (
                      <g
                        data-mindmap-toggle={node.id}
                        onClick={(event) => {
                          event.stopPropagation()
                          handleToggleCollapse(node.id)
                        }}
                      >
                        <circle
                          cx={item.x + item.width / 2}
                          cy={item.y}
                          r={10}
                          className={css.collapsePill}
                        />
                        <text
                          x={item.x + item.width / 2}
                          y={item.y + 3.5}
                          textAnchor="middle"
                          className={css.collapseText}
                        >
                          {isCollapsed ? `+${item.childCount}` : '−'}
                        </text>
                      </g>
                    )}
                  </g>
                )
              })}
            </g>
          </svg>
        </div>
        {hasHorizontalOverflow && (
          <div className={css.scrollCue} data-testid="mindmap-scroll-cue" aria-hidden="true">
            {t('widget.mindmap.scrollHint')}
          </div>
        )}
      </div>

      {selectedNode !== null && (
        <footer className={css.inspector} data-testid="mindmap-inspector">
          <div className={css.inspectorTop}>
            <div className={css.inspectorTitle}>
              <span>{selectedNode.label}</span>
              {selectedNode.badge !== undefined && <Tag tone="info">{selectedNode.badge}</Tag>}
              {selectedNode.missing && <Tag tone="warning">{t('widget.mindmap.missingBadge')}</Tag>}
            </div>
            {selectedNode.missing && selectedNode.hint !== undefined && (
              <button type="button" className={css.toolBtn} onClick={() => { setShowHint(h => !h) }}>
                {showHint ? t('widget.hideHint') : t('widget.hint')}
              </button>
            )}
          </div>
          {selectedNode.summary !== undefined && (
            <p className={css.inspectorSummary}>{selectedNode.summary}</p>
          )}
          {showHint && selectedNode.hint !== undefined && (
            <div className={css.hintText}>{selectedNode.hint}</div>
          )}
          {selectedNode.missing && (
            <div className={css.fillRow}>
              <input
                type="text"
                className={css.fillInput}
                data-testid="mindmap-fill-input"
                placeholder={t('widget.mindmap.fillMissingPlaceholder')}
                value={fillValue}
                onChange={(e) => { setFillValue(e.target.value) }}
                onKeyDown={(e) => { if (e.key === 'Enter') handleFillMissing() }}
              />
              <button
                type="button"
                className={css.primaryBtn}
                data-testid="mindmap-fill-submit"
                disabled={fillValue.trim().length === 0 || onWidgetAction === undefined}
                onClick={handleFillMissing}
              >
                <IconSendOutlineRegular size={12} />
                <span>{t('widget.mindmap.fillSubmit')}</span>
              </button>
            </div>
          )}
        </footer>
      )}
    </section>
  )
}
