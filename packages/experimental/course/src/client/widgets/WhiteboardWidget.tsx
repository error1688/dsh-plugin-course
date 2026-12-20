/**
 * Bidirectional Whiteboard & Guided Tracing Canvas (`whiteboard` Wave 1 widget).
 * Combines AI step-by-step vector animation, auxiliary composition/calligraphy grids,
 * semi-transparent reference tracing overlay, learner multi-tool drawing with undo/redo,
 * and one-click full/cropped PNG export into the Host vision-model critique channel.
 * @module @deepseek-ai/dsh-course/client/widgets/WhiteboardWidget
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, PointerEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconEditOutlineRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconQuestionOutlineRegular,
  IconRefreshOutlineRegular,
  IconScreenshotOutlineRegular,
  IconSendOutlineRegular,
  IconTrashOutlineRegular,
  IconUploadOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  formatWidgetActionSummary,
  parseWhiteboardSpec,
  type WhiteboardBackground,
  type WhiteboardGridKind,
  type WhiteboardStroke,
  type WidgetSnapshotImage,
  type WidgetSnapshotRegion,
} from '../../widget-protocol.ts'
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx'
import css from './WhiteboardWidget.module.css'

type DrawTool = 'pen' | 'highlighter' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'eraser' | 'crop'

interface UserStroke {
  readonly id: string
  readonly kind: 'path' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'eraser'
  readonly points: readonly (readonly [number, number])[]
  readonly color: string
  readonly strokeWidth: number
  readonly opacity: number
  readonly text?: string | undefined
}

const SWATCH_COLORS = ['#1d4ed8', '#dc2626', '#059669', '#d97706', '#7c3aed', '#111827'] as const
const STROKE_WIDTHS = [2, 4, 8] as const

/** Valid 1x1 transparent PNG fallback when Canvas 2D is unavailable (e.g. jsdom). */
const FALLBACK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function strokePathD(points: readonly (readonly [number, number])[]): string {
  const [first, ...rest] = points
  /* v8 ignore next -- callers only pass non-empty dense point arrays */
  if (first === undefined) return ''
  const parts = [`M ${first[0].toFixed(1)} ${first[1].toFixed(1)}`]
  for (const pt of rest) {
    parts.push(`L ${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`)
  }
  return parts.join(' ')
}

function backgroundHex(bg: WhiteboardBackground): string {
  if (bg === 'dark') return '#141923'
  if (bg === 'paper') return '#fbf8f1'
  return '#ffffff'
}

function renderGridOverlay(
  grid: WhiteboardGridKind,
  width: number,
  height: number,
  dark: boolean,
  dotsPatternId: string,
  gridPatternId: string,
): ReactNode {
  const stroke = dark ? 'rgba(226, 232, 240, 0.16)' : 'rgba(15, 23, 42, 0.12)'
  const strong = dark ? 'rgba(226, 232, 240, 0.28)' : 'rgba(15, 23, 42, 0.22)'
  switch (grid) {
    case 'none':
      return null
    case 'dots':
      return (
        <>
          <defs>
            <pattern id={dotsPatternId} width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="12" cy="12" r="1.2" fill={stroke} />
            </pattern>
          </defs>
          <rect width={width} height={height} fill={`url(#${dotsPatternId})`} />
        </>
      )
    case 'square':
      return (
        <>
          <defs>
            <pattern id={gridPatternId} width="32" height="32" patternUnits="userSpaceOnUse">
              <path d="M 32 0 L 0 0 0 32" fill="none" stroke={stroke} strokeWidth="1" />
            </pattern>
          </defs>
          <rect width={width} height={height} fill={`url(#${gridPatternId})`} />
        </>
      )
    case 'rule-of-thirds':
      return (
        <g stroke={strong} strokeWidth="1" strokeDasharray="6 4">
          <line x1={width / 3} y1={0} x2={width / 3} y2={height} />
          <line x1={(width * 2) / 3} y1={0} x2={(width * 2) / 3} y2={height} />
          <line x1={0} y1={height / 3} x2={width} y2={height / 3} />
          <line x1={0} y1={(height * 2) / 3} x2={width} y2={(height * 2) / 3} />
        </g>
      )
    case 'perspective': {
      const vx = width / 2
      const vy = height * 0.44
      return (
        <g stroke={strong} strokeWidth="1">
          <line x1={0} y1={vy} x2={width} y2={vy} strokeDasharray="6 4" />
          <line x1={vx} y1={vy} x2={0} y2={0} opacity="0.65" />
          <line x1={vx} y1={vy} x2={width} y2={0} opacity="0.65" />
          <line x1={vx} y1={vy} x2={0} y2={height} opacity="0.65" />
          <line x1={vx} y1={vy} x2={width} y2={height} opacity="0.65" />
          <line x1={vx} y1={vy} x2={width * 0.25} y2={height} opacity="0.45" />
          <line x1={vx} y1={vy} x2={width * 0.75} y2={height} opacity="0.45" />
          <circle cx={vx} cy={vy} r="4" fill={strong} />
        </g>
      )
    }
    case 'calligraphy': {
      const side = Math.min(width, height) * 0.82
      const ox = (width - side) / 2
      const oy = (height - side) / 2
      return (
        <g stroke={strong} strokeWidth="1.2" fill="none">
          <rect x={ox} y={oy} width={side} height={side} />
          <line x1={ox + side / 2} y1={oy} x2={ox + side / 2} y2={oy + side} strokeDasharray="5 4" />
          <line x1={ox} y1={oy + side / 2} x2={ox + side} y2={oy + side / 2} strokeDasharray="5 4" />
          <line x1={ox} y1={oy} x2={ox + side} y2={oy + side} strokeDasharray="4 4" opacity="0.7" />
          <line x1={ox + side} y1={oy} x2={ox} y2={oy + side} strokeDasharray="4 4" opacity="0.7" />
        </g>
      )
    }
  }
}

function renderAiStroke(stroke: WhiteboardStroke, arrowheadId: string): ReactNode {
  const color = stroke.color ?? '#2563eb'
  const sw = stroke.strokeWidth ?? 2.5
  const opacity = stroke.opacity ?? 0.92
  switch (stroke.kind) {
    case 'path':
      return stroke.points && stroke.points.length > 0
        ? (
          <path
            key={stroke.id}
            d={strokePathD(stroke.points)}
            fill="none"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={opacity}
            className={css.aiStrokeAnimated}
          />
        )
        : null
    case 'line':
    case 'arrow':
      return (
        <line
          key={stroke.id}
          x1={stroke.x ?? 0}
          y1={stroke.y ?? 0}
          x2={stroke.x2 ?? (stroke.x ?? 0) + 60}
          y2={stroke.y2 ?? (stroke.y ?? 0)}
          stroke={color}
          strokeWidth={sw}
          strokeLinecap="round"
          opacity={opacity}
          markerEnd={stroke.kind === 'arrow' ? `url(#${arrowheadId})` : undefined}
          className={css.aiStrokeAnimated}
        />
      )
    case 'rect':
      return (
        <rect
          key={stroke.id}
          x={stroke.x ?? 0}
          y={stroke.y ?? 0}
          width={Math.max(4, stroke.width ?? 80)}
          height={Math.max(4, stroke.height ?? 50)}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          opacity={opacity}
          rx={4}
          className={css.aiStrokeAnimated}
        />
      )
    case 'ellipse': {
      const rx = Math.max(4, (stroke.width ?? 80) / 2)
      const ry = Math.max(4, (stroke.height ?? 50) / 2)
      return (
        <ellipse
          key={stroke.id}
          cx={(stroke.x ?? 0) + rx}
          cy={(stroke.y ?? 0) + ry}
          rx={rx}
          ry={ry}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          opacity={opacity}
          className={css.aiStrokeAnimated}
        />
      )
    }
    case 'text':
      return (
        <text
          key={stroke.id}
          x={stroke.x ?? 20}
          y={stroke.y ?? 30}
          fill={color}
          fontSize={Math.max(12, sw * 5)}
          opacity={opacity}
          className={css.aiStrokeAnimated}
        >
          {stroke.text ?? stroke.label ?? ''}
        </text>
      )
  }
}

function renderUserStroke(
  stroke: UserStroke,
  bg: WhiteboardBackground,
  arrowheadId: string,
): ReactNode {
  const color = stroke.kind === 'eraser' ? backgroundHex(bg) : stroke.color
  if (stroke.kind === 'text') {
    const pt = stroke.points[0]
    /* v8 ignore next -- user text strokes always carry one anchor point */
    if (pt === undefined) return null
    /* v8 ignore next -- user text strokes always carry non-empty text */
    const textLabel = stroke.text ?? ''
    return (
      <text
        key={stroke.id}
        x={pt[0]}
        y={pt[1]}
        fill={color}
        fontSize={Math.max(14, stroke.strokeWidth * 4)}
        opacity={stroke.opacity}
      >
        {textLabel}
      </text>
    )
  }
  if (stroke.kind === 'arrow') {
    const p0 = stroke.points[0]
    const p1 = stroke.points[stroke.points.length - 1]
    /* v8 ignore next -- user strokes always carry at least one point */
    if (p0 === undefined || p1 === undefined) return null
    return (
      <line
        key={stroke.id}
        x1={p0[0]}
        y1={p0[1]}
        x2={p1[0]}
        y2={p1[1]}
        stroke={color}
        strokeWidth={stroke.strokeWidth}
        strokeLinecap="round"
        opacity={stroke.opacity}
        markerEnd={`url(#${arrowheadId})`}
      />
    )
  }
  if (stroke.kind === 'rect') {
    const p0 = stroke.points[0]
    const p1 = stroke.points[stroke.points.length - 1]
    /* v8 ignore next -- user strokes always carry at least one point */
    if (p0 === undefined || p1 === undefined) return null
    return (
      <rect
        key={stroke.id}
        x={Math.min(p0[0], p1[0])}
        y={Math.min(p0[1], p1[1])}
        width={Math.abs(p1[0] - p0[0])}
        height={Math.abs(p1[1] - p0[1])}
        fill="none"
        stroke={color}
        strokeWidth={stroke.strokeWidth}
        opacity={stroke.opacity}
        rx={3}
      />
    )
  }
  if (stroke.kind === 'ellipse') {
    const p0 = stroke.points[0]
    const p1 = stroke.points[stroke.points.length - 1]
    /* v8 ignore next -- user strokes always carry at least one point */
    if (p0 === undefined || p1 === undefined) return null
    return (
      <ellipse
        key={stroke.id}
        cx={(p0[0] + p1[0]) / 2}
        cy={(p0[1] + p1[1]) / 2}
        rx={Math.abs(p1[0] - p0[0]) / 2}
        ry={Math.abs(p1[1] - p0[1]) / 2}
        fill="none"
        stroke={color}
        strokeWidth={stroke.strokeWidth}
        opacity={stroke.opacity}
      />
    )
  }
  return (
    <path
      key={stroke.id}
      d={strokePathD(stroke.points)}
      fill="none"
      stroke={color}
      strokeWidth={stroke.kind === 'eraser' ? stroke.strokeWidth * 3 : stroke.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={stroke.opacity}
    />
  )
}

function drawVectorPrimitivesToCanvas(
  ctx: CanvasRenderingContext2D,
  aiStrokes: readonly WhiteboardStroke[],
  userStrokes: readonly UserStroke[],
  bg: WhiteboardBackground,
): void {
  const drawArrowHead = (x1: number, y1: number, x2: number, y2: number, size: number) => {
    const angle = Math.atan2(y2 - y1, x2 - x1)
    ctx.beginPath()
    ctx.moveTo(x2, y2)
    ctx.lineTo(x2 - size * Math.cos(angle - Math.PI / 6), y2 - size * Math.sin(angle - Math.PI / 6))
    ctx.lineTo(x2 - size * Math.cos(angle + Math.PI / 6), y2 - size * Math.sin(angle + Math.PI / 6))
    ctx.closePath()
    ctx.fill()
  }

  for (const s of aiStrokes) {
    ctx.save()
    ctx.globalAlpha = s.opacity ?? 0.92
    ctx.strokeStyle = s.color ?? '#2563eb'
    ctx.fillStyle = s.color ?? '#2563eb'
    ctx.lineWidth = s.strokeWidth ?? 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (s.kind === 'path' && s.points && s.points.length > 0) {
      ctx.beginPath()
      for (const [i, pt] of s.points.entries()) {
        if (i === 0) ctx.moveTo(pt[0], pt[1])
        else ctx.lineTo(pt[0], pt[1])
      }
      ctx.stroke()
    } else if (s.kind === 'line' || s.kind === 'arrow') {
      const x1 = s.x ?? 0
      const y1 = s.y ?? 0
      const x2 = s.x2 ?? x1 + 60
      const y2 = s.y2 ?? y1
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
      ctx.stroke()
      if (s.kind === 'arrow') drawArrowHead(x1, y1, x2, y2, 10)
    } else if (s.kind === 'rect') {
      ctx.strokeRect(s.x ?? 0, s.y ?? 0, Math.max(4, s.width ?? 80), Math.max(4, s.height ?? 50))
    } else if (s.kind === 'ellipse') {
      const rx = Math.max(4, (s.width ?? 80) / 2)
      const ry = Math.max(4, (s.height ?? 50) / 2)
      ctx.beginPath()
      ctx.ellipse((s.x ?? 0) + rx, (s.y ?? 0) + ry, rx, ry, 0, 0, Math.PI * 2)
      ctx.stroke()
    } else if (s.kind === 'text') {
      ctx.font = `${Math.max(12, (s.strokeWidth ?? 2.5) * 5)}px sans-serif`
      ctx.fillText(s.text ?? s.label ?? '', s.x ?? 20, s.y ?? 30)
    }
    ctx.restore()
  }

  for (const u of userStrokes) {
    ctx.save()
    ctx.globalAlpha = u.opacity
    const color = u.kind === 'eraser' ? backgroundHex(bg) : u.color
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = u.kind === 'eraser' ? u.strokeWidth * 3 : u.strokeWidth
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const p0 = u.points[0]
    const p1 = u.points[u.points.length - 1]
    if (u.kind === 'text' && p0 !== undefined) {
      ctx.font = `${Math.max(14, u.strokeWidth * 4)}px sans-serif`
      /* v8 ignore next -- user text strokes always carry non-empty text */
      ctx.fillText(u.text ?? '', p0[0], p0[1])
    } else if (u.kind === 'arrow' && p0 !== undefined && p1 !== undefined) {
      ctx.beginPath()
      ctx.moveTo(p0[0], p0[1])
      ctx.lineTo(p1[0], p1[1])
      ctx.stroke()
      drawArrowHead(p0[0], p0[1], p1[0], p1[1], 10)
    } else if (u.kind === 'rect' && p0 !== undefined && p1 !== undefined) {
      ctx.strokeRect(
        Math.min(p0[0], p1[0]),
        Math.min(p0[1], p1[1]),
        Math.abs(p1[0] - p0[0]),
        Math.abs(p1[1] - p0[1]),
      )
    } else if (u.kind === 'ellipse' && p0 !== undefined && p1 !== undefined) {
      ctx.beginPath()
      ctx.ellipse(
        (p0[0] + p1[0]) / 2,
        (p0[1] + p1[1]) / 2,
        Math.max(1, Math.abs(p1[0] - p0[0]) / 2),
        Math.max(1, Math.abs(p1[1] - p0[1]) / 2),
        0,
        0,
        Math.PI * 2,
      )
      ctx.stroke()
    } else {
      ctx.beginPath()
      for (const [i, pt] of u.points.entries()) {
        if (i === 0) ctx.moveTo(pt[0], pt[1])
        else ctx.lineTo(pt[0], pt[1])
      }
      ctx.stroke()
    }
    ctx.restore()
  }
}

function captureWhiteboardSnapshot(
  width: number,
  height: number,
  background: WhiteboardBackground,
  aiStrokes: readonly WhiteboardStroke[],
  userStrokes: readonly UserStroke[],
  region?: WidgetSnapshotRegion,
): WidgetSnapshotImage {
  try {
    const full = document.createElement('canvas')
    full.width = width
    full.height = height
    const ctx = full.getContext('2d')
    if (ctx === null) {
      return {
        mediaType: 'image/png',
        dataBase64: FALLBACK_PNG_BASE64,
        name: region === undefined ? 'whiteboard-full.png' : 'whiteboard-crop.png',
        ...(region === undefined ? {} : { region }),
      }
    }
    ctx.fillStyle = backgroundHex(background)
    ctx.fillRect(0, 0, width, height)
    drawVectorPrimitivesToCanvas(ctx, aiStrokes, userStrokes, background)

    let targetCanvas = full
    if (region !== undefined && region.width >= 8 && region.height >= 8) {
      const cropped = document.createElement('canvas')
      cropped.width = Math.max(16, Math.round(region.width))
      cropped.height = Math.max(16, Math.round(region.height))
      const cropCtx = cropped.getContext('2d')
      if (cropCtx !== null) {
        cropCtx.drawImage(
          full,
          region.x,
          region.y,
          region.width,
          region.height,
          0,
          0,
          cropped.width,
          cropped.height,
        )
        targetCanvas = cropped
      }
    }

    const dataUrl = targetCanvas.toDataURL('image/png')
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '') || FALLBACK_PNG_BASE64
    return {
      mediaType: 'image/png',
      dataBase64: base64,
      name: region === undefined ? 'whiteboard-full.png' : 'whiteboard-crop.png',
      ...(region === undefined ? {} : { region }),
    }
  } catch (_rasterUnavailable) {
    // Fallback for headless environments without a native 2D raster backend.
    return {
      mediaType: 'image/png',
      dataBase64: FALLBACK_PNG_BASE64,
      name: region === undefined ? 'whiteboard-full.png' : 'whiteboard-crop.png',
      ...(region === undefined ? {} : { region }),
    }
  }
}

/**
 * Interactive Whiteboard & Guided Tracing Canvas widget.
 * @param props - standard micro-widget component inputs.
 * @returns whiteboard surface.
 */
export default function WhiteboardWidget({
  module,
  onAskAnchor,
  onWidgetAction,
  t,
}: CourseWidgetComponentProps): ReactNode {
  const svgInstanceId = useId().replace(/:/g, '-')
  const dotsPatternId = `wb-dots-${svgInstanceId}`
  const gridPatternId = `wb-grid-${svgInstanceId}`
  const arrowheadId = `wb-arrowhead-${svgInstanceId}`
  const spec = useMemo(() => parseWhiteboardSpec(module.spec), [module.spec])
  const svgRef = useRef<SVGSVGElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const nextStrokeSeq = useRef(1)

  const [tool, setTool] = useState<DrawTool>('pen')
  const [color, setColor] = useState<string>(SWATCH_COLORS[0])
  const [strokeWidth, setStrokeWidth] = useState<number>(STROKE_WIDTHS[1])
  const [gridOverride, setGridOverride] = useState<WhiteboardGridKind | null>(null)
  const [refOpacityOverride, setRefOpacityOverride] = useState<number | null>(null)
  const [uploadedRefUrl, setUploadedRefUrl] = useState<string | null>(null)
  const [userStrokes, setUserStrokes] = useState<readonly UserStroke[]>([])
  const [redoStack, setRedoStack] = useState<readonly UserStroke[]>([])
  const [activeStroke, setActiveStroke] = useState<UserStroke | null>(null)
  const [cropRect, setCropRect] = useState<WidgetSnapshotRegion | null>(null)
  const [cropStart, setCropStart] = useState<readonly [number, number] | null>(null)
  const [pendingText, setPendingText] = useState('')
  const [stepOverride, setStepOverride] = useState<number | null>(null)
  const [playingSteps, setPlayingSteps] = useState(false)
  const [submittedNotice, setSubmittedNotice] = useState(false)

  const effectiveGrid = gridOverride ?? spec.grid
  const effectiveRefOpacity = refOpacityOverride ?? spec.referenceOpacity
  const effectiveRefUrl = uploadedRefUrl ?? spec.referenceImageUrl

  const maxStep = useMemo(() => {
    let highest = 0
    for (const stroke of spec.strokes) {
      if (stroke.step !== undefined && stroke.step > highest) highest = stroke.step
    }
    return highest
  }, [spec.strokes])

  const effectiveStep = stepOverride ?? spec.activeStep ?? maxStep

  const visibleAiStrokes = useMemo(() => {
    if (maxStep === 0) return spec.strokes
    return spec.strokes.filter(stroke => stroke.step === undefined || stroke.step <= effectiveStep)
  }, [spec.strokes, maxStep, effectiveStep])

  useEffect(() => {
    return () => {
      if (uploadedRefUrl !== null && uploadedRefUrl.startsWith('blob:')) {
        URL.revokeObjectURL(uploadedRefUrl)
      }
    }
  }, [uploadedRefUrl])

  useEffect(() => {
    if (!playingSteps || maxStep <= 1) return
    const timer = globalThis.setInterval(() => {
      setStepOverride((prev) => {
        const current = prev ?? effectiveStep
        if (current >= maxStep) {
          setPlayingSteps(false)
          return maxStep
        }
        return current + 1
      })
    }, 650)
    return () => { globalThis.clearInterval(timer) }
  }, [playingSteps, maxStep, effectiveStep])

  const toBoardPoint = useCallback(
    (event: PointerEvent<SVGSVGElement>): readonly [number, number] => {
      const svg = svgRef.current
      /* v8 ignore next -- pointer handlers only fire on the mounted svg element */
      if (svg === null) return [0, 0]
      const rect = svg.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return [0, 0]
      const x = ((event.clientX - rect.left) / rect.width) * spec.width
      const y = ((event.clientY - rect.top) / rect.height) * spec.height
      return [
        Math.max(0, Math.min(spec.width, x)),
        Math.max(0, Math.min(spec.height, y)),
      ]
    },
    [spec.width, spec.height],
  )

  const submitSnapshot = useCallback(
    (region?: WidgetSnapshotRegion) => {
      if (onWidgetAction === undefined) return
      const snapshotImage = captureWhiteboardSnapshot(
        spec.width,
        spec.height,
        spec.background,
        visibleAiStrokes,
        userStrokes,
        region,
      )
      const summary = region === undefined
        ? formatWidgetActionSummary({
          kind: 'whiteboard_full',
          learnerStrokes: userStrokes.length,
          aiStrokes: visibleAiStrokes.length,
        })
        : formatWidgetActionSummary({
          kind: 'whiteboard_crop',
          width: region.width,
          height: region.height,
          x: region.x,
          y: region.y,
        })
      setSubmittedNotice(true)
      void onWidgetAction({
        moduleId: module.moduleId,
        widgetType: module.widgetType,
        actionType: 'whiteboard_submit_snapshot',
        summary,
        payload: {
          learnerStrokeCount: userStrokes.length,
          aiStrokeCount: visibleAiStrokes.length,
          grid: effectiveGrid,
          ...(region === undefined
            ? {}
            : {
              region: {
                x: Math.round(region.x),
                y: Math.round(region.y),
                width: Math.round(region.width),
                height: Math.round(region.height),
              },
            }),
        },
        snapshotImage,
      })
    },
    [
      onWidgetAction,
      spec.width,
      spec.height,
      spec.background,
      visibleAiStrokes,
      userStrokes,
      module.moduleId,
      module.widgetType,
      effectiveGrid,
    ],
  )

  const handlePointerDown = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      if (!spec.allowDrawing && tool !== 'crop') return
      const pt = toBoardPoint(event)
      setSubmittedNotice(false)
      if (tool === 'crop') {
        setCropStart(pt)
        setCropRect({ x: pt[0], y: pt[1], width: 0, height: 0 })
        return
      }
      if (tool === 'text') {
        const text = pendingText.trim()
        if (text.length === 0) return
        const id = `u-${nextStrokeSeq.current++}`
        setUserStrokes(prev => [...prev, {
          id,
          kind: 'text',
          points: [pt],
          color,
          strokeWidth,
          opacity: 1,
          text,
        }])
        setRedoStack([])
        setPendingText('')
        return
      }
      const id = `u-${nextStrokeSeq.current++}`
      const kind: UserStroke['kind'] = tool === 'highlighter' || tool === 'pen' ? 'path' : tool
      setActiveStroke({
        id,
        kind,
        points: [pt],
        color,
        strokeWidth: tool === 'highlighter' ? strokeWidth * 3 : strokeWidth,
        opacity: tool === 'highlighter' ? 0.32 : 1,
      })
    },
    [spec.allowDrawing, tool, toBoardPoint, pendingText, color, strokeWidth],
  )

  const handlePointerMove = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      if (tool === 'crop' && cropStart !== null) {
        const pt = toBoardPoint(event)
        setCropRect({
          x: Math.min(cropStart[0], pt[0]),
          y: Math.min(cropStart[1], pt[1]),
          width: Math.abs(pt[0] - cropStart[0]),
          height: Math.abs(pt[1] - cropStart[1]),
        })
        return
      }
      if (activeStroke === null) return
      const pt = toBoardPoint(event)
      /* v8 ignore next -- activeStroke is non-null above */
      setActiveStroke(prev => prev === null ? null : { ...prev, points: [...prev.points, pt] })
    },
    [tool, cropStart, toBoardPoint, activeStroke],
  )

  const handlePointerUp = useCallback(() => {
    if (tool === 'crop' && cropStart !== null) {
      setCropStart(null)
      if (cropRect !== null && cropRect.width >= 12 && cropRect.height >= 12) {
        submitSnapshot(cropRect)
      }
      setCropRect(null)
      return
    }
    if (activeStroke !== null) {
      setUserStrokes(prev => [...prev, activeStroke])
      setRedoStack([])
      setActiveStroke(null)
    }
  }, [tool, cropStart, cropRect, submitSnapshot, activeStroke])

  const handleUndo = useCallback(() => {
    setUserStrokes((prev) => {
      /* v8 ignore next -- undo button is disabled when userStrokes is empty */
      if (prev.length === 0) return prev
      const popped = prev[prev.length - 1]
      /* v8 ignore next -- popped is defined when prev.length > 0 */
      if (popped !== undefined) setRedoStack(r => [...r, popped])
      return prev.slice(0, -1)
    })
  }, [])

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      /* v8 ignore next -- redo button is disabled when redoStack is empty */
      if (prev.length === 0) return prev
      const restored = prev[prev.length - 1]
      /* v8 ignore next -- restored is defined when prev.length > 0 */
      if (restored !== undefined) setUserStrokes(u => [...u, restored])
      return prev.slice(0, -1)
    })
  }, [])

  const handleClear = useCallback(() => {
    setUserStrokes([])
    setRedoStack([])
    setSubmittedNotice(false)
  }, [])

  const handleReferenceFileChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (file === undefined) return
    const nextUrl = URL.createObjectURL(file)
    setUploadedRefUrl((prev) => {
      if (prev !== null && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
      return nextUrl
    })
    event.target.value = ''
  }, [])

  const handleAsk = useCallback(() => {
    onAskAnchor(
      {
        pane: 'math',
        moduleId: module.moduleId,
        moduleKind: 'widget',
        refId: 'whiteboard',
        excerpt: spec.prompt ?? module.title,
      },
      module.title,
    )
  }, [module.moduleId, module.title, spec.prompt, onAskAnchor])

  const handleTogglePlaySteps = useCallback(() => {
    if (playingSteps) {
      setPlayingSteps(false)
      return
    }
    if (effectiveStep >= maxStep) setStepOverride(1)
    setPlayingSteps(true)
  }, [playingSteps, effectiveStep, maxStep])

  const boardBgClass =
    spec.background === 'dark' ? css.bgDark : spec.background === 'paper' ? css.bgPaper : css.bgLight

  return (
    <section
      className={css.root}
      aria-label={module.title}
      data-testid="course-widget-whiteboard"
      data-widget-type="whiteboard"
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          <IconEditOutlineRegular size={14} />
          <h3 className={css.title}>{module.title}</h3>
        </div>
        <div className={css.headerActions}>
          <button
            type="button"
            className={clsx(css.toolBtn, tool === 'crop' && css.toolBtnActive)}
            data-testid="whiteboard-crop-btn"
            onClick={() => { setTool(prev => prev === 'crop' ? 'pen' : 'crop') }}
          >
            <IconScreenshotOutlineRegular size={13} />
            <span>{t('widget.whiteboard.toolCrop')}</span>
          </button>
          <button
            type="button"
            className={css.primaryBtn}
            data-testid="whiteboard-submit-btn"
            disabled={onWidgetAction === undefined}
            onClick={() => { submitSnapshot() }}
          >
            <IconSendOutlineRegular size={13} />
            <span>{t('widget.whiteboard.submitCanvas')}</span>
          </button>
          <button type="button" className={css.toolBtn} onClick={handleAsk}>
            <IconQuestionOutlineRegular size={13} />
            <span>{t('widget.ask')}</span>
          </button>
        </div>
      </header>

      {spec.prompt !== undefined && (
        <div className={css.promptBar}>{spec.prompt}</div>
      )}

      {spec.allowDrawing && (
        <div className={css.toolbar} role="toolbar" aria-label={module.title}>
          <div className={css.toolGroup}>
            {([
              ['pen', t('widget.whiteboard.toolPen')],
              ['highlighter', t('widget.whiteboard.toolHighlighter')],
              ['arrow', t('widget.whiteboard.toolArrow')],
              ['rect', t('widget.whiteboard.toolRect')],
              ['ellipse', t('widget.whiteboard.toolEllipse')],
              ['text', t('widget.whiteboard.toolText')],
              ['eraser', t('widget.whiteboard.toolEraser')],
            ] as const).map(([toolId, label]) => (
              <button
                key={toolId}
                type="button"
                data-wb-tool={toolId}
                className={clsx(css.toolBtn, tool === toolId && css.toolBtnActive)}
                onClick={() => { setTool(toolId) }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={css.toolGroup}>
            {SWATCH_COLORS.map(swatch => (
              <button
                key={swatch}
                type="button"
                className={clsx(css.swatch, color === swatch && css.swatchActive)}
                style={{ backgroundColor: swatch }}
                aria-label={swatch}
                onClick={() => { setColor(swatch) }}
              />
            ))}
            {STROKE_WIDTHS.map(w => (
              <button
                key={w}
                type="button"
                className={clsx(css.toolBtn, strokeWidth === w && css.toolBtnActive)}
                onClick={() => { setStrokeWidth(w) }}
              >
                {w}
              </button>
            ))}
          </div>

          <div className={css.toolGroup}>
            <select
              className={css.selectControl}
              aria-label={t('widget.whiteboard.grid')}
              value={effectiveGrid}
              onChange={(e) => { setGridOverride(e.target.value as WhiteboardGridKind) }}
            >
              <option value="none">{t('widget.whiteboard.gridNone')}</option>
              <option value="dots">{t('widget.whiteboard.gridDots')}</option>
              <option value="square">{t('widget.whiteboard.gridSquare')}</option>
              <option value="rule-of-thirds">{t('widget.whiteboard.gridThirds')}</option>
              <option value="perspective">{t('widget.whiteboard.gridPerspective')}</option>
              <option value="calligraphy">{t('widget.whiteboard.gridCalligraphy')}</option>
            </select>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className={css.hiddenInput}
              onChange={handleReferenceFileChange}
            />
            <button
              type="button"
              className={css.toolBtn}
              onClick={() => { fileInputRef.current?.click() }}
            >
              <IconUploadOutlineRegular size={13} />
              <span>{t('widget.whiteboard.uploadRef')}</span>
            </button>
            {effectiveRefUrl !== undefined && (
              <label className={css.rangeLabel}>
                <span>{t('widget.whiteboard.refOpacity')}</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={effectiveRefOpacity}
                  className={css.rangeInput}
                  onChange={(e) => { setRefOpacityOverride(Number(e.target.value)) }}
                />
              </label>
            )}
          </div>

          <div className={css.toolGroup}>
            <button type="button" className={css.toolBtn} disabled={userStrokes.length === 0} onClick={handleUndo}>
              <IconRefreshOutlineRegular size={12} />
              <span>{t('widget.whiteboard.undo')}</span>
            </button>
            <button type="button" className={css.toolBtn} disabled={redoStack.length === 0} onClick={handleRedo}>
              <span>{t('widget.whiteboard.redo')}</span>
            </button>
            <button type="button" className={css.toolBtn} disabled={userStrokes.length === 0} onClick={handleClear}>
              <IconTrashOutlineRegular size={12} />
              <span>{t('widget.whiteboard.clear')}</span>
            </button>
          </div>
        </div>
      )}

      {tool === 'crop' && (
        <div className={css.cropHint}>{t('widget.whiteboard.cropHint')}</div>
      )}

      {tool === 'text' && (
        <div className={css.textBar}>
          <input
            type="text"
            className={css.textInput}
            placeholder={t('widget.whiteboard.textPrompt')}
            value={pendingText}
            onChange={(e) => { setPendingText(e.target.value) }}
          />
          <span className={css.rangeLabel}>{t('widget.whiteboard.placeText')}</span>
        </div>
      )}

      <div className={css.stageViewport}>
        <div
          className={clsx(css.boardFrame, boardBgClass)}
          style={{ aspectRatio: `${spec.width} / ${spec.height}` }}
        >
          {effectiveRefUrl !== undefined && (
            <img
              src={effectiveRefUrl}
              alt={module.title}
              className={css.refImage}
              style={{ opacity: effectiveRefOpacity }}
            />
          )}
          <svg
            ref={svgRef}
            className={css.svgLayer}
            viewBox={`0 0 ${spec.width} ${spec.height}`}
            data-testid="whiteboard-svg"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
          >
            <defs>
              <marker
                id={arrowheadId}
                markerWidth="10"
                markerHeight="7"
                refX="9"
                refY="3.5"
                orient="auto"
              >
                <polygon points="0 0, 10 3.5, 0 7" fill="currentColor" />
              </marker>
            </defs>
            {renderGridOverlay(effectiveGrid, spec.width, spec.height, spec.background === 'dark', dotsPatternId, gridPatternId)}
            <g data-layer="ai-strokes">
              {visibleAiStrokes.map(stroke => renderAiStroke(stroke, arrowheadId))}
            </g>
            <g data-layer="user-strokes">
              {userStrokes.map(stroke => renderUserStroke(stroke, spec.background, arrowheadId))}
              {activeStroke !== null && renderUserStroke(activeStroke, spec.background, arrowheadId)}
            </g>
            {cropRect !== null && (
              <rect
                x={cropRect.x}
                y={cropRect.y}
                width={cropRect.width}
                height={cropRect.height}
                className={css.cropOverlay}
              />
            )}
          </svg>
        </div>
      </div>

      <footer className={css.footer}>
        {maxStep > 0 ? (
          <div className={css.stepControls}>
            <button
              type="button"
              className={css.toolBtn}
              disabled={effectiveStep <= 1}
              onClick={() => { setPlayingSteps(false); setStepOverride(Math.max(1, effectiveStep - 1)) }}
            >
              <IconChevronLeftOutlineRegular size={13} />
            </button>
            <button
              type="button"
              className={css.toolBtn}
              data-testid="whiteboard-play-steps"
              onClick={handleTogglePlaySteps}
            >
              {playingSteps ? <IconPauseOutlineRegular size={13} /> : <IconPlayOutlineRegular size={13} />}
              <span>{t('widget.whiteboard.playSteps')}</span>
            </button>
            <button
              type="button"
              className={css.toolBtn}
              disabled={effectiveStep >= maxStep}
              onClick={() => { setPlayingSteps(false); setStepOverride(Math.min(maxStep, effectiveStep + 1)) }}
            >
              <IconChevronRightOutlineRegular size={13} />
            </button>
            <span>{t('widget.whiteboard.stepCounter', { current: effectiveStep, total: maxStep })}</span>
          </div>
        ) : <span />}
        {submittedNotice && (
          <span className={css.statusNotice} role="status">{t('widget.submitted')}</span>
        )}
      </footer>
    </section>
  )
}
