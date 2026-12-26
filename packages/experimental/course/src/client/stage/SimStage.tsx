/**
 * Interactive Sim pane: mounts a sandboxed iframe (`sandbox="allow-scripts"`,
 * strictly without `allow-same-origin`), executes the `dsh-course-sim/v1`
 * handshake + `MessagePort` transfer, synchronizes live DSH theme changes over
 * `THEME_UPDATE` without reloading, and renders custom sliders, `Switch` toggles,
 * and a tabular-nums telemetry readout grid.
 * @module @deepseek-ai/dsh-course/client/stage/SimStage
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconChevronRightOutlineRegular,
  IconGaugeOutlineRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconQuestionOutlineRegular,
  IconRefreshOutlineRegular,
  IconUploadOutlineRegular,
  StateDot,
  Switch,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  isSimIframeSafeForHandshake,
  parseXyPadValue,
  SIM_HANDSHAKE_TIMEOUT_MS,
  SIM_PROTOCOL,
  SIM_SANDBOX_FLAGS,
  validateIncomingSimMessage,
} from '../../sim-protocol.ts'
import type { IncomingSimMessage, OutgoingSimMessage, SimThemePayload } from '../../sim-protocol.ts'
import type {
  SimAspectRatio,
  SimControl,
  SimParamValue,
  SimPresetOption,
  SimReferenceImage,
  SimStageState,
} from '../../types.ts'
import {
  computeSimMountKey,
  createSimControlMessage,
  createSimParamSetMessage,
  createSimThemeUpdateMessage,
  reconcileSimMount,
} from '../sim-lifecycle.ts'
import type { SimMountDescriptor } from '../sim-lifecycle.ts'
import type { NS } from '../locales.ts'
import css from './SimStage.module.css'

/** Minimal resolved host theme slice forwarded from `useTheme(s => s.active)`. */
export interface SimHostTheme {
  readonly colorScheme: 'light' | 'dark'
  readonly id?: string | undefined
  readonly tokens?: Readonly<Record<string, string>> | undefined
}

/** Inputs of {@link SimStage}. */
export interface SimStageProps extends PropsLocale<typeof NS> {
  readonly sim: SimStageState | null
  readonly params: Readonly<Record<string, SimParamValue>>
  readonly theme?: SimHostTheme | undefined
  readonly onParamsChange: (patch: Readonly<Record<string, SimParamValue>>) => void
  readonly onAskSim: (sim: SimStageState, readouts: Readonly<Record<string, number | string>>) => void
  readonly onReadoutsChange?: ((readouts: Readonly<Record<string, number | string>>) => void) | undefined
  /** Optional multi-scene Creative Studio gallery list allowing scene switching without destroying state. */
  readonly scenes?: readonly SimStageState[] | undefined
  readonly onSelectScene?: ((simId: string) => void) | undefined
  /** Allow uploading a local reference image into `HOST_INIT.referenceImages` via a safe `blob:` URL. */
  readonly allowReferenceUpload?: boolean | undefined
}

type SimConnectionStatus = 'connecting' | 'running' | 'timeout' | 'error'

const HOST_THEME_TOKEN_KEYS = [
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-card-fill',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-border-l2',
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-error-primary',
  '--dsw-font-family',
  '--ds-font-family-code',
] as const

const ASPECT_CLASS_BY_RATIO: Readonly<Record<SimAspectRatio, string | undefined>> = {
  '16:9': css.aspect16x9,
  '4:3': css.aspect4x3,
  '1:1': css.aspect1x1,
  auto: css.aspectAuto,
  full: css.aspectFull,
}

function aspectClass(ratio: SimAspectRatio): string | undefined {
  return ASPECT_CLASS_BY_RATIO[ratio]
}

function resolveSimErrorNotice(
  status: SimConnectionStatus,
  navigationBlocked: boolean,
  errorMessage: string | null,
  t: SimStageProps['t'],
): string {
  if (navigationBlocked) return t('sim.navigationBlocked')
  if (status === 'timeout') return t('sim.statusTimeout')
  return t('sim.statusError', { message: errorMessage ?? '' })
}

function readHostThemeSnapshot(
  theme: SimHostTheme | undefined,
  hostElement: HTMLElement | null,
): SimThemePayload {
  /* v8 ignore next -- browser-only DOM guard; document always exists in jsdom/browser */
  if (typeof document === 'undefined') return { mode: theme?.colorScheme ?? 'light', tokens: {} }
  const mode: 'light' | 'dark' = theme?.colorScheme === 'dark' ? 'dark' : 'light'
  /* v8 ignore next -- hostElement is always mounted when useEffect runs */
  const sampleNode = hostElement ?? document.body
  const computed = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(sampleNode) : null
  const tokens: Record<string, string> = {}
  if (computed !== null) {
    for (const key of HOST_THEME_TOKEN_KEYS) {
      const val = computed.getPropertyValue(key).trim()
      if (val.length > 0) tokens[key] = val
    }
  }
  // Map real DSH semantic aliases to legacy sim-bundle variables so bundles authored
  // against either token set inherit accurate light/dark colors automatically.
  const bg = tokens['--dsw-alias-bg-base']
  const ink = tokens['--dsw-alias-label-primary']
  const accent = tokens['--dsw-alias-state-business-primary']
  const sans = tokens['--dsw-font-family']
  if (bg !== undefined) tokens['--dsw-surface-base'] = bg
  if (ink !== undefined) tokens['--dsw-ink-primary'] = ink
  if (accent !== undefined) tokens['--dsw-accent-primary'] = accent
  if (sans !== undefined) tokens['--dsw-font-sans'] = sans
  return { mode, tokens }
}

function SimToggleControl({
  control,
  checked,
  onControlChange,
}: {
  readonly control: Extract<SimControl, { readonly kind: 'toggle' }>
  readonly checked: boolean
  readonly onControlChange: (control: SimControl, value: SimParamValue) => void
}): ReactNode {
  const handleChange = useCallback(
    (next: boolean) => {
      onControlChange(control, next)
    },
    [control, onControlChange],
  )
  return (
    <div className={css.toggleRow}>
      <span className={css.controlLabel}>{control.label}</span>
      <Switch
        checked={checked}
        label={control.label}
        onChange={handleChange}
      />
    </div>
  )
}

function SimSliderControl({
  control,
  value,
  onControlChange,
}: {
  readonly control: Extract<SimControl, { readonly kind: 'slider' }>
  readonly value: number
  readonly onControlChange: (control: SimControl, value: SimParamValue) => void
}): ReactNode {
  const span = control.max - control.min
  const rawPct = span > 0 ? ((value - control.min) / span) * 100 : 0
  const pct = Math.max(0, Math.min(100, rawPct))
  const sliderStyle = { '--sim-slider-progress': `${pct}%` } as CSSProperties
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onControlChange(control, Number(event.target.value))
    },
    [control, onControlChange],
  )
  return (
    <label className={css.controlItem}>
      <span className={css.controlLabelRow}>
        <span className={css.controlLabel}>{control.label}</span>
        <span className={css.controlValue}>
          {value}
          {control.unit ? ` ${control.unit}` : ''}
        </span>
      </span>
      <input
        type="range"
        className={css.slider}
        style={sliderStyle}
        min={control.min}
        max={control.max}
        step={control.step}
        value={value}
        onChange={handleChange}
      />
    </label>
  )
}

function SimSelectControl({
  control,
  value,
  onControlChange,
}: {
  readonly control: Extract<SimControl, { readonly kind: 'select' }>
  readonly value: string
  readonly onControlChange: (control: SimControl, value: SimParamValue) => void
}): ReactNode {
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      onControlChange(control, event.target.value)
    },
    [control, onControlChange],
  )
  return (
    <label className={css.controlItem}>
      <span className={css.controlLabel}>{control.label}</span>
      <select className={css.selectInput} value={value} onChange={handleChange}>
        {control.options.map(option => (
          <option key={option} value={option}>{option}</option>
        ))}
      </select>
    </label>
  )
}

function SimButtonControl({
  control,
  count,
  onControlChange,
}: {
  readonly control: Extract<SimControl, { readonly kind: 'button' }>
  readonly count: number
  readonly onControlChange: (control: SimControl, value: SimParamValue) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onControlChange(control, count + 1)
  }, [control, count, onControlChange])
  return (
    <div className={css.controlItem}>
      <button
        type="button"
        className={css.actionControlBtn}
        data-sim-control={control.name}
        onClick={handleClick}
      >
        {control.label}
      </button>
    </div>
  )
}

function SimPresetOptionButton({
  preset,
  active,
  onPick,
}: {
  readonly preset: SimPresetOption
  readonly active: boolean
  readonly onPick: (preset: SimPresetOption) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onPick(preset)
  }, [preset, onPick])
  return (
    <button
      type="button"
      className={clsx(css.presetBtn, active && css.presetBtnActive)}
      aria-pressed={active}
      data-sim-preset={preset.id}
      onClick={handleClick}
    >
      {preset.label}
    </button>
  )
}

function SimPresetControl({
  control,
  activeId,
  onApplyPreset,
}: {
  readonly control: Extract<SimControl, { readonly kind: 'preset' }>
  readonly activeId: string
  readonly onApplyPreset: (control: Extract<SimControl, { readonly kind: 'preset' }>, preset: SimPresetOption) => void
}): ReactNode {
  const handlePick = useCallback(
    (preset: SimPresetOption) => {
      onApplyPreset(control, preset)
    },
    [control, onApplyPreset],
  )
  return (
    <div className={css.controlItem}>
      <span className={css.controlLabel}>{control.label}</span>
      <div className={css.presetRow} role="group" aria-label={control.label}>
        {control.presets.map(preset => (
          <SimPresetOptionButton
            key={preset.id}
            preset={preset}
            active={activeId === preset.id}
            onPick={handlePick}
          />
        ))}
      </div>
    </div>
  )
}

function SimXyPadControl({
  control,
  value,
  onControlChange,
}: {
  readonly control: Extract<SimControl, { readonly kind: 'xy_pad' }>
  readonly value: string
  readonly onControlChange: (control: SimControl, value: SimParamValue) => void
}): ReactNode {
  const coords = parseXyPadValue(value) ?? parseXyPadValue(control.default_value) ?? { x: control.min_x, y: control.min_y }
  const spanX = control.max_x - control.min_x
  const spanY = control.max_y - control.min_y
  const pctX = spanX > 0 ? Math.max(0, Math.min(100, ((coords.x - control.min_x) / spanX) * 100)) : 50
  const pctY = spanY > 0 ? Math.max(0, Math.min(100, (1 - (coords.y - control.min_y) / spanY) * 100)) : 50

  const commitCoords = useCallback(
    (nx: number, ny: number) => {
      const clampedX = Math.max(control.min_x, Math.min(control.max_x, Math.round(nx * 100) / 100))
      const clampedY = Math.max(control.min_y, Math.min(control.max_y, Math.round(ny * 100) / 100))
      onControlChange(control, `${clampedX},${clampedY}`)
    },
    [control, onControlChange],
  )

  const handlePointer = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.type === 'pointermove' && event.buttons === 0) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const ratioX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
      const ratioY = Math.max(0, Math.min(1, 1 - (event.clientY - rect.top) / rect.height))
      commitCoords(control.min_x + ratioX * spanX, control.min_y + ratioY * spanY)
    },
    [control.min_x, control.min_y, spanX, spanY, commitCoords],
  )

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const stepX = spanX / 20
      const stepY = spanY / 20
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        commitCoords(coords.x + stepX, coords.y)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        commitCoords(coords.x - stepX, coords.y)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        commitCoords(coords.x, coords.y + stepY)
      } else if (event.key === 'ArrowDown') {
        event.preventDefault()
        commitCoords(coords.x, coords.y - stepY)
      }
    },
    [coords.x, coords.y, spanX, spanY, commitCoords],
  )

  return (
    <div className={css.controlItem}>
      <span className={css.controlLabelRow}>
        <span className={css.controlLabel}>{control.label}</span>
        <span className={css.controlValue}>{`${coords.x}, ${coords.y}`}</span>
      </span>
      <div
        role="slider"
        tabIndex={0}
        aria-label={control.label}
        aria-valuetext={`${coords.x}, ${coords.y}`}
        className={css.xyPad}
        data-sim-control={control.name}
        onPointerDown={handlePointer}
        onPointerMove={handlePointer}
        onKeyDown={handleKeyDown}
      >
        <span className={css.xyCrosshair} style={{ left: `${pctX}%`, top: `${pctY}%` }} />
      </div>
    </div>
  )
}

function SimTextControl({
  control,
  value,
  onControlChange,
}: {
  readonly control: Extract<SimControl, { readonly kind: 'text' }>
  readonly value: string
  readonly onControlChange: (control: SimControl, value: SimParamValue) => void
}): ReactNode {
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onControlChange(control, event.target.value)
    },
    [control, onControlChange],
  )
  return (
    <label className={css.controlItem}>
      <span className={css.controlLabel}>{control.label}</span>
      <input
        type="text"
        className={css.textInput}
        value={value}
        placeholder={control.placeholder}
        maxLength={control.max_length}
        data-sim-control={control.name}
        onChange={handleChange}
      />
    </label>
  )
}

function SimColorControl({
  control,
  value,
  onControlChange,
}: {
  readonly control: Extract<SimControl, { readonly kind: 'color' }>
  readonly value: string
  readonly onControlChange: (control: SimControl, value: SimParamValue) => void
}): ReactNode {
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onControlChange(control, event.target.value.toLowerCase())
    },
    [control, onControlChange],
  )
  return (
    <label className={css.controlItem}>
      <span className={css.controlLabel}>{control.label}</span>
      <div className={css.colorRow}>
        <input
          type="color"
          className={css.colorInput}
          value={value}
          data-sim-control={control.name}
          onChange={handleChange}
        />
        <span className={css.controlValue}>{value}</span>
      </div>
    </label>
  )
}

function SimScenePill({
  scene,
  active,
  onSelect,
}: {
  readonly scene: SimStageState
  readonly active: boolean
  readonly onSelect: (simId: string) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelect(scene.simId)
  }, [scene.simId, onSelect])
  return (
    <button
      type="button"
      className={clsx(css.scenePill, active && css.scenePillActive)}
      aria-pressed={active}
      data-scene-id={scene.simId}
      onClick={handleClick}
    >
      {scene.title}
    </button>
  )
}

/**
 * Render the sandboxed Interactive Sim iframe with runtime light/dark theme sync,
 * compact icon toolbar, custom sliders, `Switch` toggles, and a tabular telemetry grid.
 * @param props - simulation specification, current parameter values, active theme, and callbacks.
 * @returns Interactive Sim panel element.
 */
export function SimStage({
  sim,
  params,
  theme,
  onParamsChange,
  onAskSim,
  onReadoutsChange,
  scenes,
  onSelectScene,
  allowReferenceUpload = false,
  t,
}: SimStageProps): ReactNode {
  const rootRef = useRef<HTMLElement | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const portRef = useRef<MessagePort | null>(null)
  const outSeqRef = useRef(0)
  const inSeqRef = useRef(-1)
  const loadCountRef = useRef(0)
  const navigationBlockedRef = useRef(false)
  const timeoutHandleRef = useRef<number | null>(null)
  const errorTimestampsRef = useRef<number[]>([])
  const syncedParamsRef = useRef<Readonly<Record<string, SimParamValue>>>({})
  const uploadedBlobUrlsRef = useRef<string[]>([])

  const [reloadCount, setReloadCount] = useState(0)
  const [status, setStatus] = useState<SimConnectionStatus>('connecting')
  const [navigationBlocked, setNavigationBlocked] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isPaused, setIsPaused] = useState(false)
  const [readouts, setReadouts] = useState<Readonly<Record<string, number | string>>>({})
  const [uploadedRefs, setUploadedRefs] = useState<readonly SimReferenceImage[]>([])

  const mergedReferenceImages = useMemo<readonly SimReferenceImage[]>(() => {
    const base = sim?.referenceImages ?? []
    return uploadedRefs.length === 0 ? base : [...base, ...uploadedRefs]
  }, [sim?.referenceImages, uploadedRefs])
  const referenceImagesRef = useRef(mergedReferenceImages)
  referenceImagesRef.current = mergedReferenceImages

  useEffect(() => () => {
    for (const blobUrl of uploadedBlobUrlsRef.current) {
      URL.revokeObjectURL(blobUrl)
    }
    uploadedBlobUrlsRef.current = []
  }, [])

  const simRef = useRef<SimStageState | null>(sim)
  simRef.current = sim
  const paramsRef = useRef(params)
  paramsRef.current = params
  const themeRef = useRef(theme)
  themeRef.current = theme
  const onParamsChangeRef = useRef(onParamsChange)
  onParamsChangeRef.current = onParamsChange
  const onReadoutsChangeRef = useRef(onReadoutsChange)
  onReadoutsChangeRef.current = onReadoutsChange
  const mountDescriptorRef = useRef<SimMountDescriptor | null>(null)

  const mountKey = computeSimMountKey(sim, reloadCount)

  // Reconcile strictly on primitive `mountKey` (`simId:mountRevision:reloadCount`).
  // Parameter updates or cloned `sim` objects with the same mountKey keep the exact
  // previous descriptor (same nonce, same srcDoc, no re-handshake, no iframe reload).
  const mountDescriptor = useMemo(() => {
    const next = reconcileSimMount(mountDescriptorRef.current, simRef.current, reloadCount).descriptor
    mountDescriptorRef.current = next
    return next
  }, [mountKey])

  const postOverPort = useCallback((build: (seq: number) => OutgoingSimMessage) => {
    const port = portRef.current
    if (port === null) return
    const seq = outSeqRef.current
    outSeqRef.current += 1
    port.postMessage(build(seq))
  }, [])

  const blockNavigation = useCallback(() => {
    navigationBlockedRef.current = true
    setNavigationBlocked(true)
    if (timeoutHandleRef.current !== null) {
      window.clearTimeout(timeoutHandleRef.current)
      timeoutHandleRef.current = null
    }
    portRef.current?.close()
    portRef.current = null
    setStatus('error')
    setIsPaused(true)
  }, [])

  const handleIframeLoad = useCallback(() => {
    if (mountDescriptor === null || navigationBlockedRef.current) return
    loadCountRef.current += 1
    if (
      loadCountRef.current > 1
      || !isSimIframeSafeForHandshake(iframeRef.current, loadCountRef.current, navigationBlockedRef.current)
    ) {
      blockNavigation()
    }
  }, [mountDescriptor, blockNavigation])

  // Manage handshake lifecycle and private MessagePort strictly per `mountDescriptor`.
  // Never re-runs on parameter or theme changes while `mountKey` is unchanged.
  useEffect(() => {
    if (mountDescriptor === null) {
      portRef.current?.close()
      portRef.current = null
      loadCountRef.current = 0
      navigationBlockedRef.current = false
      setNavigationBlocked(false)
      return
    }

    const { simId: activeSimId, nonce: mountNonce, autoPlay } = mountDescriptor

    setStatus('connecting')
    setNavigationBlocked(false)
    setErrorMessage(null)
    setIsPaused(!autoPlay)
    setReadouts({})
    onReadoutsChangeRef.current?.({})
    outSeqRef.current = 0
    inSeqRef.current = -1
    loadCountRef.current = 0
    navigationBlockedRef.current = false
    errorTimestampsRef.current = []
    syncedParamsRef.current = {}

    let disposed = false
    let handshakeDone = false

    const timeoutHandle = window.setTimeout(() => {
      /* v8 ignore next -- timer is cleared on unmount, navigation block, and handshake completion */
      if (!disposed && !handshakeDone && !navigationBlockedRef.current) {
        setStatus('timeout')
      }
    }, SIM_HANDSHAKE_TIMEOUT_MS)
    timeoutHandleRef.current = timeoutHandle

    const handleValidatedMessage = (msg: IncomingSimMessage) => {
      inSeqRef.current = msg.seq

      if (msg.type === 'SIM_INIT_ACK') {
        handshakeDone = true
        window.clearTimeout(timeoutHandle)
        if (timeoutHandleRef.current === timeoutHandle) timeoutHandleRef.current = null
        setStatus('running')
        return
      }

      if (msg.type === 'PARAM_CHANGE') {
        syncedParamsRef.current = { ...syncedParamsRef.current, ...msg.params }
        onParamsChangeRef.current(msg.params)
        return
      }

      if (msg.type === 'TELEMETRY_SNAPSHOT') {
        setReadouts(msg.readouts)
        onReadoutsChangeRef.current?.(msg.readouts)
        return
      }

      /* v8 ignore next -- PONG is validated by protocol but unused in the stage handler */
      if (msg.type === 'SIM_ERROR') {
        const now = Date.now()
        const recent = errorTimestampsRef.current.filter(ts => now - ts < 1000)
        recent.push(now)
        errorTimestampsRef.current = recent

        setErrorMessage(msg.message)
        if (msg.fatal || recent.length > 10) {
          setStatus('error')
          setIsPaused(true)
          postOverPort(seq => createSimControlMessage(mountDescriptor, seq, 'pause'))
        }
      }
    }

    const onWindowMessage = (event: MessageEvent) => {
      /* v8 ignore next -- listener is removed on cleanup */
      if (disposed || navigationBlockedRef.current) return
      const iframeWindow = iframeRef.current?.contentWindow
      /* v8 ignore next -- sim is non-null whenever mountDescriptor is non-null */
      const controls = simRef.current?.controls ?? []
      const check = validateIncomingSimMessage(
        { data: event.data, origin: event.origin, source: event.source },
        {
          channel: 'window',
          expectedSource: iframeWindow,
          activeSimId,
          mountNonce,
          lastReceivedSeq: inSeqRef.current,
          controls,
        },
      )
      if (!check.ok) return

      const msg = check.message
      if (msg.type !== 'SIM_READY') {
        handleValidatedMessage(msg)
        return
      }

      inSeqRef.current = msg.seq
      if (iframeWindow === null || iframeWindow === undefined) return
      if (!isSimIframeSafeForHandshake(iframeRef.current, loadCountRef.current, navigationBlockedRef.current)) {
        blockNavigation()
        return
      }

      portRef.current?.close()
      const channel = new MessageChannel()
      portRef.current = channel.port1
      channel.port1.onmessage = (portEvent: MessageEvent) => {
        /* v8 ignore next -- port is closed on cleanup */
        if (disposed || navigationBlockedRef.current) return
        /* v8 ignore next -- sim is non-null whenever mountDescriptor is non-null */
        const latestControls = simRef.current?.controls ?? []
        const portCheck = validateIncomingSimMessage(
          { data: portEvent.data },
          {
            channel: 'port',
            activeSimId,
            mountNonce,
            lastReceivedSeq: inSeqRef.current,
            controls: latestControls,
          },
        )
        if (!portCheck.ok) return
        handleValidatedMessage(portCheck.message)
      }
      channel.port1.start()

      const seq = outSeqRef.current
      outSeqRef.current += 1
      const initialParams = { ...paramsRef.current }
      syncedParamsRef.current = initialParams
      const refImages = referenceImagesRef.current
      const initEnvelope: OutgoingSimMessage = {
        protocol: SIM_PROTOCOL,
        simId: activeSimId,
        nonce: mountNonce,
        seq,
        type: 'HOST_INIT',
        initialParams,
        theme: readHostThemeSnapshot(themeRef.current, rootRef.current),
        locale: document.documentElement.lang || globalThis.navigator.language || 'en-US',
        autoPlay,
        ...(refImages.length === 0 ? {} : { referenceImages: refImages }),
      }
      iframeWindow.postMessage(initEnvelope, '*', [channel.port2])
    }

    window.addEventListener('message', onWindowMessage)

    return () => {
      disposed = true
      window.clearTimeout(timeoutHandle)
      if (timeoutHandleRef.current === timeoutHandle) timeoutHandleRef.current = null
      window.removeEventListener('message', onWindowMessage)
      portRef.current?.close()
      portRef.current = null
    }
  }, [mountDescriptor, postOverPort, blockNavigation])

  // Push live theme changes over MessagePort so the iframe repaints without reloading.
  useEffect(() => {
    if (mountDescriptor === null || status !== 'running' || theme === undefined) return
    const snapshot = readHostThemeSnapshot(theme, rootRef.current)
    postOverPort(seq => createSimThemeUpdateMessage(mountDescriptor, seq, snapshot))
  }, [theme, mountDescriptor, status, postOverPort])

  // Push externally driven parameter updates over the live MessagePort without re-handshaking.
  useEffect(() => {
    if (mountDescriptor === null || status !== 'running') return
    const diff: Record<string, SimParamValue> = {}
    let hasDiff = false
    for (const [key, value] of Object.entries(params)) {
      if (syncedParamsRef.current[key] !== value) {
        diff[key] = value
        hasDiff = true
      }
    }
    if (!hasDiff) return
    syncedParamsRef.current = { ...syncedParamsRef.current, ...diff }
    postOverPort(seq => createSimParamSetMessage(mountDescriptor, seq, diff, 'agent-tool'))
  }, [params, mountDescriptor, status, postOverPort])

  const handleControlChange = useCallback(
    (control: SimControl, value: SimParamValue) => {
      /* v8 ignore next -- controls only render when mountDescriptor is non-null */
      if (mountDescriptor === null) return
      const patch: Record<string, SimParamValue> = { [control.name]: value }
      syncedParamsRef.current = { ...syncedParamsRef.current, ...patch }
      onParamsChange(patch)
      postOverPort(seq => createSimParamSetMessage(mountDescriptor, seq, patch, 'user-slider'))
    },
    [mountDescriptor, onParamsChange, postOverPort],
  )

  const handleApplyPreset = useCallback(
    (control: Extract<SimControl, { readonly kind: 'preset' }>, preset: SimPresetOption) => {
      /* v8 ignore next -- controls only render when mountDescriptor is non-null */
      if (mountDescriptor === null) return
      const patch: Record<string, SimParamValue> = {
        ...preset.values,
        [control.name]: preset.id,
      }
      syncedParamsRef.current = { ...syncedParamsRef.current, ...patch }
      onParamsChange(patch)
      postOverPort(seq => createSimParamSetMessage(mountDescriptor, seq, patch, 'user-slider'))
    },
    [mountDescriptor, onParamsChange, postOverPort],
  )

  const handleUploadReferenceImage = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file === undefined || !file.type.startsWith('image/')) return
    const blobUrl = URL.createObjectURL(file)
    uploadedBlobUrlsRef.current.push(blobUrl)
    setUploadedRefs(prev => [
      ...prev,
      { id: `upload-${prev.length + 1}`, label: file.name, dataUrl: blobUrl },
    ])
    setReloadCount(count => count + 1)
  }, [])

  const handleOpenUploadPicker = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const sendControlAction = useCallback(
    (action: 'play' | 'pause' | 'reset' | 'step') => {
      /* v8 ignore next -- toolbar only renders when mountDescriptor is non-null */
      if (mountDescriptor === null) return
      if (action === 'play') setIsPaused(false)
      if (action === 'pause' || action === 'step') setIsPaused(true)
      postOverPort(seq => createSimControlMessage(mountDescriptor, seq, action))
    },
    [mountDescriptor, postOverPort],
  )

  const handleResetPlayback = useCallback(() => {
    sendControlAction('reset')
  }, [sendControlAction])

  const handleResetParams = useCallback(() => {
    const activeSim = simRef.current
    /* v8 ignore next -- control reset only renders when sim and mountDescriptor are non-null */
    if (mountDescriptor === null || activeSim === null) return
    const defaults: Record<string, SimParamValue> = {}
    for (const control of activeSim.controls) {
      defaults[control.name] = control.default_value
    }
    syncedParamsRef.current = { ...defaults }
    onParamsChange(defaults)
    postOverPort(seq => createSimParamSetMessage(mountDescriptor, seq, defaults, 'reset'))
  }, [mountDescriptor, onParamsChange, postOverPort])

  const paramsModified = useMemo(() => {
    if (sim === null) return false
    return sim.controls.some(control => (params[control.name] ?? control.default_value) !== control.default_value)
  }, [sim, params])

  const handleReload = useCallback(() => {
    setReloadCount(count => count + 1)
  }, [])

  const errorNoticeText = resolveSimErrorNotice(status, navigationBlocked, errorMessage, t)

  const readoutEntries = Object.entries(readouts)
  const playPauseLabel = isPaused ? t('sim.play') : t('sim.pause')

  return (
    <section
      ref={rootRef}
      className={css.root}
      aria-label={t('sim.title')}
      data-sim-status={sim === null ? 'empty' : status}
      data-sim-navigation-blocked={navigationBlocked ? 'true' : undefined}
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          <IconGaugeOutlineRegular size={14} className={css.headerIcon} />
          <h3 className={css.title}>{sim !== null ? sim.title : t('sim.title')}</h3>
        </div>
        {sim !== null && (
          <div className={css.actionBar}>
            <Tooltip label={playPauseLabel} side="bottom" portal>
              <button
                type="button"
                className={css.iconBtn}
                aria-label={playPauseLabel}
                disabled={status !== 'running'}
                onClick={() => { sendControlAction(isPaused ? 'play' : 'pause') }}
              >
                {isPaused ? <IconPlayOutlineRegular size={15} /> : <IconPauseOutlineRegular size={15} />}
              </button>
            </Tooltip>

            <Tooltip label={t('sim.step')} side="bottom" portal>
              <button
                type="button"
                className={css.iconBtn}
                aria-label={t('sim.step')}
                disabled={status !== 'running'}
                onClick={() => { sendControlAction('step') }}
              >
                <IconChevronRightOutlineRegular size={15} />
              </button>
            </Tooltip>

            <Tooltip label={t('sim.reset')} side="bottom" portal>
              <button
                type="button"
                className={css.iconBtn}
                aria-label={t('sim.reset')}
                disabled={status !== 'running'}
                onClick={handleResetPlayback}
              >
                <IconRefreshOutlineRegular size={14} />
              </button>
            </Tooltip>

            {allowReferenceUpload && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className={css.hiddenFileInput}
                  onChange={handleUploadReferenceImage}
                />
                <Tooltip label={t('sim.uploadReference')} side="bottom" portal>
                  <button
                    type="button"
                    className={css.iconBtn}
                    aria-label={t('sim.uploadReference')}
                    data-testid="sim-upload-reference"
                    onClick={handleOpenUploadPicker}
                  >
                    <IconUploadOutlineRegular size={14} />
                  </button>
                </Tooltip>
              </>
            )}

            <button
              type="button"
              className={css.askButton}
              onClick={() => { onAskSim(sim, readouts) }}
            >
              <IconQuestionOutlineRegular size={14} />
              <span>{t('sim.askSim')}</span>
            </button>
          </div>
        )}
      </header>

      {sim === null ? (
        <div className={css.empty}>
          <IconGaugeOutlineRegular size={20} className={css.emptyIcon} />
          <span>{t('sim.empty')}</span>
        </div>
      ) : (
        <div className={css.body}>
          {scenes !== undefined && scenes.length > 1 && onSelectScene !== undefined && (
            <div className={css.sceneStrip} role="group" aria-label={t('sim.sceneGallery')}>
              {scenes.map(scene => (
                <SimScenePill
                  key={scene.simId}
                  scene={scene}
                  active={scene.simId === sim.simId}
                  onSelect={onSelectScene}
                />
              ))}
            </div>
          )}

          <div className={clsx(css.frameWrap, aspectClass(sim.aspectRatio))}>
            {!navigationBlocked && (
              <iframe
                key={mountKey}
                ref={iframeRef}
                className={css.iframe}
                sandbox={SIM_SANDBOX_FLAGS}
                /* v8 ignore next -- iframe renders strictly inside sim !== null branch */
                srcDoc={mountDescriptor?.srcDoc ?? ''}
                title={sim.title}
                onLoad={handleIframeLoad}
              />
            )}

            {status === 'connecting' && (
              <div className={css.frameOverlay} role="status">
                <StateDot state="ongoing" size={16} />
                <span>{t('sim.statusConnecting')}</span>
              </div>
            )}

            {(status === 'timeout' || status === 'error') && (
              <div className={css.frameErrorOverlay} role="alert">
                <div className={css.errorCard}>
                  <div className={css.errorTitleRow}>
                    <StateDot state="error" size={10} />
                    <span>{errorNoticeText}</span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<IconRefreshOutlineRegular size={14} />}
                    onClick={handleReload}
                  >
                    {t('sim.reload')}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {readoutEntries.length > 0 && (
            <div className={css.telemetryGrid} aria-label={t('sim.telemetryTitle')}>
              {readoutEntries.map(([key, value]) => (
                <div
                  key={key}
                  className={css.telemetryCell}
                  data-readout-key={key}
                  aria-label={`${key}: ${String(value)}`}
                >
                  <span className={css.telemetryKey}>{key}</span>
                  <span className={css.telemetryValue}>{String(value)}</span>
                </div>
              ))}
            </div>
          )}

          {sim.controls.length > 0 && (
            <div className={css.controlsSection}>
              {paramsModified && (
                <div className={css.controlsHeader}>
                  <span className={css.controlsSectionLabel}>{t('sim.controlsTitle')}</span>
                  <button
                    type="button"
                    className={css.resetParamsBtn}
                    disabled={status !== 'running'}
                    data-testid="sim-reset-params"
                    onClick={handleResetParams}
                  >
                    {t('sim.resetParams')}
                  </button>
                </div>
              )}
              <div className={css.controlsGrid} aria-label={t('sim.controlsTitle')}>
                {sim.controls.map((control) => {
                  const currentVal = params[control.name] ?? control.default_value
                  switch (control.kind) {
                    case 'slider': {
                      const numVal = typeof currentVal === 'number' ? currentVal : control.default_value
                      return (
                        <SimSliderControl
                          key={control.name}
                          control={control}
                          value={numVal}
                          onControlChange={handleControlChange}
                        />
                      )
                    }
                    case 'toggle': {
                      const boolVal = typeof currentVal === 'boolean' ? currentVal : control.default_value
                      return (
                        <SimToggleControl
                          key={control.name}
                          control={control}
                          checked={boolVal}
                          onControlChange={handleControlChange}
                        />
                      )
                    }
                    case 'select': {
                      const strVal = typeof currentVal === 'string' ? currentVal : control.default_value
                      return (
                        <SimSelectControl
                          key={control.name}
                          control={control}
                          value={strVal}
                          onControlChange={handleControlChange}
                        />
                      )
                    }
                    case 'button': {
                      const countVal = typeof currentVal === 'number' ? currentVal : control.default_value
                      return (
                        <SimButtonControl
                          key={control.name}
                          control={control}
                          count={countVal}
                          onControlChange={handleControlChange}
                        />
                      )
                    }
                    case 'preset': {
                      const presetVal = typeof currentVal === 'string' ? currentVal : control.default_value
                      return (
                        <SimPresetControl
                          key={control.name}
                          control={control}
                          activeId={presetVal}
                          onApplyPreset={handleApplyPreset}
                        />
                      )
                    }
                    case 'xy_pad': {
                      const xyVal = typeof currentVal === 'string' ? currentVal : control.default_value
                      return (
                        <SimXyPadControl
                          key={control.name}
                          control={control}
                          value={xyVal}
                          onControlChange={handleControlChange}
                        />
                      )
                    }
                    case 'text': {
                      const textVal = typeof currentVal === 'string' ? currentVal : control.default_value
                      return (
                        <SimTextControl
                          key={control.name}
                          control={control}
                          value={textVal}
                          onControlChange={handleControlChange}
                        />
                      )
                    }
                    case 'color': {
                      const colorVal = typeof currentVal === 'string' ? currentVal : control.default_value
                      return (
                        <SimColorControl
                          key={control.name}
                          control={control}
                          value={colorVal}
                          onControlChange={handleControlChange}
                        />
                      )
                    }
                  }
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
