/**
 * Interactive Sim pane: mounts a sandboxed iframe (`sandbox="allow-scripts"`,
 * strictly without `allow-same-origin`), executes the `dsh-course-sim/v1`
 * handshake + `MessagePort` transfer, enforces four-layer validation on every
 * incoming message, and synchronizes controls bidirectionally with the iframe.
 * @module @deepseek-ai/dsh-course/client/stage/SimStage
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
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
  reconcileSimMount,
} from '../sim-lifecycle.ts'
import type { SimMountDescriptor } from '../sim-lifecycle.ts'
import type { NS } from '../locales.ts'
import css from './SimStage.module.css'

/** Inputs of {@link SimStage}. */
export interface SimStageProps extends PropsLocale<typeof NS> {
  readonly sim: SimStageState | null
  readonly params: Readonly<Record<string, SimParamValue>>
  readonly onParamsChange: (patch: Readonly<Record<string, SimParamValue>>) => void
  readonly onAskSim: (sim: SimStageState, readouts: Readonly<Record<string, number | string>>) => void
  readonly onReadoutsChange?: ((readouts: Readonly<Record<string, number | string>>) => void) | undefined
}

type SimConnectionStatus = 'connecting' | 'running' | 'timeout' | 'error'

function aspectClass(ratio: SimAspectRatio): string {
  if (ratio === '4:3') return css.aspect4x3 ?? ''
  if (ratio === '1:1') return css.aspect1x1 ?? ''
  return css.aspect16x9 ?? ''
}

function readHostThemeSnapshot(): SimThemePayload {
  /* v8 ignore next -- browser-only DOM guard; document always exists in jsdom/browser */
  if (typeof document === 'undefined') return { mode: 'light', tokens: {} }
  const root = document.documentElement
  const attr = root.getAttribute('data-theme')
  const mode: 'light' | 'dark' = attr === 'dark' ? 'dark' : 'light'
  const computed = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(root) : null
  const tokenKeys = ['--dsw-surface-base', '--dsw-ink-primary', '--dsw-accent-primary', '--dsw-font-sans']
  const tokens: Record<string, string> = {}
  if (computed !== null) {
    for (const key of tokenKeys) {
      const val = computed.getPropertyValue(key).trim()
      if (val.length > 0) tokens[key] = val
    }
  }
  return { mode, tokens }
}

/**
 * Render the sandboxed Interactive Sim iframe, bidirectional controls,
 * play/pause/step/reset controls, and live telemetry readouts.
 * @param props - simulation specification, current parameter values, and callbacks.
 * @returns Interactive Sim panel element.
 */
export function SimStage({
  sim,
  params,
  onParamsChange,
  onAskSim,
  onReadoutsChange,
  t,
}: SimStageProps): ReactNode {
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
  // Never re-runs on parameter changes or parent re-renders while `mountKey` is unchanged.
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

      // Close any previous port and upgrade to a dedicated MessageChannel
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
        theme: readHostThemeSnapshot(),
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

  // Push externally driven parameter updates (e.g. beat slicing or RESUME_FROM_QA restore)
  // over the live MessagePort without re-handshaking the iframe.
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

  const statusLabel =
    status === 'running'
      ? t('sim.statusRunning')
      : status === 'timeout'
        ? t('sim.statusTimeout')
        : status === 'error'
          ? t('sim.statusError', { message: errorMessage ?? '' })
          : t('sim.statusConnecting')

  const statusClass =
    status === 'running'
      ? `${css.statusBadge} ${css.statusRunning}`
      : status === 'timeout' || status === 'error'
        ? `${css.statusBadge} ${css.statusError}`
        : css.statusBadge

  const readoutEntries = Object.entries(readouts)

  return (
    <section className={css.root} aria-label={t('sim.title')}>
      <header className={css.header}>
        <div className={css.titleGroup}>
          <h3 className={css.title}>{sim !== null ? sim.title : t('sim.title')}</h3>
          {sim !== null && <span className={statusClass}>{statusLabel}</span>}
        </div>
        {sim !== null && (
          <div className={css.actionBar}>
            <button
              type="button"
              className={css.btn}
              disabled={status !== 'running'}
              onClick={() => { sendControlAction(isPaused ? 'play' : 'pause') }}
            >
              {isPaused ? t('sim.play') : t('sim.pause')}
            </button>
            <button
              type="button"
              className={css.btn}
              disabled={status !== 'running'}
              onClick={() => { sendControlAction('step') }}
            >
              {t('sim.step')}
            </button>
            <button
              type="button"
              className={css.btn}
              disabled={status !== 'running'}
              onClick={handleResetDefaults}
            >
              {t('sim.reset')}
            </button>
            <button
              type="button"
              className={css.btn}
              onClick={() => { onAskSim(sim, readouts) }}
            >
              {t('sim.askSim')}
            </button>
          </div>
        )}
      </header>

      {sim === null ? (
        <div className={css.empty}>{t('sim.empty')}</div>
      ) : (
        <>
          {(status === 'timeout' || status === 'error') && (
            <div className={css.notice} role="alert">
              <span>{statusLabel}</span>
              <button
                type="button"
                className={css.btn}
                onClick={() => { setReloadCount(count => count + 1) }}
              >
                {t('sim.reload')}
              </button>
            </div>
          )}

          <div className={`${css.frameWrap} ${aspectClass(sim.aspectRatio)}`}>
            <iframe
              key={mountKey}
              ref={iframeRef}
              className={css.iframe}
              sandbox={SIM_SANDBOX_FLAGS}
              srcDoc={mountDescriptor?.srcDoc ?? ''}
              title={sim.title}
            />
          </div>

          <div className={css.hint}>{t('sim.sandboxHint')}</div>

          {sim.controls.length > 0 && (
            <div className={css.controlsGrid} aria-label={t('sim.controlsTitle')}>
              {sim.controls.map((control) => {
                const currentVal = params[control.name] ?? control.default_value
                if (control.kind === 'slider') {
                  const numVal = typeof currentVal === 'number' ? currentVal : control.default_value
                  return (
                    <label key={control.name} className={css.controlItem}>
                      <span className={css.controlLabelRow}>
                        <span>{control.label}</span>
                        <span className={css.controlValue}>
                          {numVal}
                          {control.unit ? ` ${control.unit}` : ''}
                        </span>
                      </span>
                      <input
                        type="range"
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
                    <label key={control.name} className={css.toggleRow}>
                      <input
                        type="checkbox"
                        checked={boolVal}
                        onChange={(event) => { handleControlChange(control, event.target.checked) }}
                      />
                      <span>{control.label}</span>
                    </label>
                  )
                }
                const strVal = typeof currentVal === 'string' ? currentVal : control.default_value
                return (
                  <label key={control.name} className={css.controlItem}>
                    <span>{control.label}</span>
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

          {readoutEntries.length > 0 && (
            <div className={css.telemetryRow} aria-label={t('sim.telemetryTitle')}>
              {readoutEntries.map(([key, value]) => (
                <span key={key} className={css.telemetryChip}>
                  {key}: {String(value)}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
