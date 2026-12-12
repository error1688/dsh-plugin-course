/**
 * Interactive Sim pane: mounts a sandboxed iframe (`sandbox="allow-scripts"`,
 * strictly without `allow-same-origin`), executes the `dsh-course-sim/v1`
 * handshake + `MessagePort` transfer, synchronizes live DSH theme changes over
 * `THEME_UPDATE` without reloading, and renders custom sliders, `Switch` toggles,
 * and a tabular-nums telemetry readout grid.
 * @module @deepseek-ai/dsh-course/client/stage/SimStage
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconChevronRightOutlineRegular,
  IconGaugeOutlineRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconQuestionOutlineRegular,
  IconRefreshOutlineRegular,
  StateDot,
  Switch,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  SIM_HANDSHAKE_TIMEOUT_MS,
  SIM_PROTOCOL,
  SIM_SANDBOX_FLAGS,
  validateIncomingSimMessage,
} from '../../sim-protocol.ts'
import type { IncomingSimMessage, OutgoingSimMessage, SimThemePayload } from '../../sim-protocol.ts'
import type { SimAspectRatio, SimControl, SimParamValue, SimStageState } from '../../types.ts'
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

function aspectClass(ratio: SimAspectRatio): string {
  if (ratio === '4:3') return css.aspect4x3 ?? ''
  if (ratio === '1:1') return css.aspect1x1 ?? ''
  return css.aspect16x9 ?? ''
}

function readHostThemeSnapshot(
  theme: SimHostTheme | undefined,
  hostElement: HTMLElement | null,
): SimThemePayload {
  /* v8 ignore next -- browser-only DOM guard; document always exists in jsdom/browser */
  if (typeof document === 'undefined') return { mode: theme?.colorScheme ?? 'light', tokens: {} }
  const mode: 'light' | 'dark' = theme?.colorScheme === 'dark' ? 'dark' : 'light'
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
  t,
}: SimStageProps): ReactNode {
  const rootRef = useRef<HTMLElement | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const portRef = useRef<MessagePort | null>(null)
  const outSeqRef = useRef(0)
  const inSeqRef = useRef(-1)
  const errorTimestampsRef = useRef<number[]>([])
  const syncedParamsRef = useRef<Readonly<Record<string, SimParamValue>>>({})

  const [reloadCount, setReloadCount] = useState(0)
  const [status, setStatus] = useState<SimConnectionStatus>('connecting')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isPaused, setIsPaused] = useState(false)
  const [readouts, setReadouts] = useState<Readonly<Record<string, number | string>>>({})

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

  // Manage handshake lifecycle and private MessagePort strictly per `mountDescriptor`.
  // Never re-runs on parameter or theme changes while `mountKey` is unchanged.
  useEffect(() => {
    if (mountDescriptor === null) {
      portRef.current?.close()
      portRef.current = null
      return
    }

    const { simId: activeSimId, nonce: mountNonce, autoPlay } = mountDescriptor

    setStatus('connecting')
    setErrorMessage(null)
    setIsPaused(!autoPlay)
    setReadouts({})
    onReadoutsChangeRef.current?.({})
    outSeqRef.current = 0
    inSeqRef.current = -1
    errorTimestampsRef.current = []
    syncedParamsRef.current = {}

    let disposed = false
    let handshakeDone = false

    const timeoutHandle = window.setTimeout(() => {
      if (!disposed && !handshakeDone) {
        setStatus('timeout')
      }
    }, SIM_HANDSHAKE_TIMEOUT_MS)

    const handleValidatedMessage = (msg: IncomingSimMessage) => {
      inSeqRef.current = msg.seq

      if (msg.type === 'SIM_INIT_ACK') {
        handshakeDone = true
        window.clearTimeout(timeoutHandle)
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
      if (disposed) return
      const iframeWindow = iframeRef.current?.contentWindow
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

      portRef.current?.close()
      const channel = new MessageChannel()
      portRef.current = channel.port1
      channel.port1.onmessage = (portEvent: MessageEvent) => {
        if (disposed) return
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
      }
      iframeWindow.postMessage(initEnvelope, '*', [channel.port2])
    }

    window.addEventListener('message', onWindowMessage)

    return () => {
      disposed = true
      window.clearTimeout(timeoutHandle)
      window.removeEventListener('message', onWindowMessage)
      portRef.current?.close()
      portRef.current = null
    }
  }, [mountDescriptor, postOverPort])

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
      if (mountDescriptor === null) return
      const patch: Record<string, SimParamValue> = { [control.name]: value }
      syncedParamsRef.current = { ...syncedParamsRef.current, ...patch }
      onParamsChange(patch)
      postOverPort(seq => createSimParamSetMessage(mountDescriptor, seq, patch, 'user-slider'))
    },
    [mountDescriptor, onParamsChange, postOverPort],
  )

  const sendControlAction = useCallback(
    (action: 'play' | 'pause' | 'reset' | 'step') => {
      if (mountDescriptor === null) return
      if (action === 'play') setIsPaused(false)
      if (action === 'pause' || action === 'step') setIsPaused(true)
      postOverPort(seq => createSimControlMessage(mountDescriptor, seq, action))
    },
    [mountDescriptor, postOverPort],
  )

  const handleResetDefaults = useCallback(() => {
    const activeSim = simRef.current
    if (mountDescriptor === null || activeSim === null) return
    const defaults: Record<string, SimParamValue> = {}
    for (const control of activeSim.controls) {
      defaults[control.name] = control.default_value
    }
    syncedParamsRef.current = { ...defaults }
    onParamsChange(defaults)
    postOverPort(seq => createSimParamSetMessage(mountDescriptor, seq, defaults, 'reset'))
    sendControlAction('reset')
  }, [mountDescriptor, onParamsChange, postOverPort, sendControlAction])

  const handleReload = useCallback(() => {
    setReloadCount(count => count + 1)
  }, [])

  const errorNoticeText =
    status === 'timeout'
      ? t('sim.statusTimeout')
      : t('sim.statusError', { message: errorMessage ?? '' })

  const readoutEntries = Object.entries(readouts)
  const playPauseLabel = isPaused ? t('sim.play') : t('sim.pause')

  return (
    <section
      ref={rootRef}
      className={css.root}
      aria-label={t('sim.title')}
      data-sim-status={sim === null ? 'empty' : status}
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
                onClick={handleResetDefaults}
              >
                <IconRefreshOutlineRegular size={14} />
              </button>
            </Tooltip>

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
          <div className={clsx(css.frameWrap, aspectClass(sim.aspectRatio))}>
            <iframe
              key={mountKey}
              ref={iframeRef}
              className={css.iframe}
              sandbox={SIM_SANDBOX_FLAGS}
              srcDoc={mountDescriptor?.srcDoc ?? ''}
              title={sim.title}
            />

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
            <div className={css.controlsGrid} aria-label={t('sim.controlsTitle')}>
              {sim.controls.map((control) => {
                const currentVal = params[control.name] ?? control.default_value
                if (control.kind === 'slider') {
                  const numVal = typeof currentVal === 'number' ? currentVal : control.default_value
                  const span = control.max - control.min
                  const rawPct = span > 0 ? ((numVal - control.min) / span) * 100 : 0
                  const pct = Math.max(0, Math.min(100, rawPct))
                  const sliderStyle = { '--sim-slider-progress': `${pct}%` } as CSSProperties
                  return (
                    <label key={control.name} className={css.controlItem}>
                      <span className={css.controlLabelRow}>
                        <span className={css.controlLabel}>{control.label}</span>
                        <span className={css.controlValue}>
                          {numVal}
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
                        value={numVal}
                        onChange={(event) => { handleControlChange(control, Number(event.target.value)) }}
                      />
                    </label>
                  )
                }
                if (control.kind === 'toggle') {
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
                const strVal = typeof currentVal === 'string' ? currentVal : control.default_value
                return (
                  <label key={control.name} className={css.controlItem}>
                    <span className={css.controlLabel}>{control.label}</span>
                    <select
                      className={css.selectInput}
                      value={strVal}
                      onChange={(event) => { handleControlChange(control, event.target.value) }}
                    >
                      {control.options.map(option => (
                        <option key={option} value={option}>{option}</option>
                      ))}
                    </select>
                  </label>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
