/**
 * Pure simulation mount identity and handshake lifecycle controller for `SimStage`.
 * Guarantees that parameter updates (`PARAM_SET` from host sliders or `PARAM_CHANGE`
 * from canvas interaction) and object-identity refreshes with the same `simId` and
 * `mountRevision` NEVER trigger iframe reload or re-handshake; only initial mount,
 * unmount, `simId`/`mountRevision` change, or explicit user reload re-handshakes.
 * @module @deepseek-ai/dsh-course/client/sim-lifecycle
 */

import {
  buildSandboxedSimDocument,
  generateSimMountNonce,
  SIM_PROTOCOL,
} from '../sim-protocol.ts'
import type { OutgoingSimMessage, SimThemePayload } from '../sim-protocol.ts'
import type { SimParamValue, SimRenderer, SimStageState } from '../types.ts'

/** Immutable identity and prebuilt `srcDoc` of one mounted sandboxed iframe instance. */
export interface SimMountDescriptor {
  readonly mountKey: string
  readonly simId: string
  readonly mountRevision: number
  readonly renderer: SimRenderer
  readonly htmlBundle: string
  readonly autoPlay: boolean
  readonly nonce: string
  readonly srcDoc: string
}

/** Result of reconciling incoming simulation props against the active iframe mount. */
export interface SimMountReconciliation {
  readonly descriptor: SimMountDescriptor | null
  /** True only when the iframe must mount/remount and run a fresh `dsh-course-sim/v1` handshake. */
  readonly shouldRehandshake: boolean
}

/**
 * Derive the mount key from simulation identity (`simId`, `mountRevision`) and
 * explicit user `reloadCount`. Deliberately independent of `sim.params` and
 * `sim` object reference identity.
 * @param sim - current simulation specification, or `null`.
 * @param reloadCount - explicit user reload counter.
 * @returns `'none'` when unmounted, otherwise `${simId}:${mountRevision}:${reloadCount}`.
 */
export function computeSimMountKey(
  sim: Pick<SimStageState, 'simId' | 'mountRevision'> | null,
  reloadCount: number,
): string {
  if (sim === null) return 'none'
  return `${sim.simId}:${sim.mountRevision}:${reloadCount}`
}

/**
 * Reconcile the current simulation spec and reload counter against the previous
 * mount descriptor. When `mountKey` is unchanged, returns the exact previous
 * descriptor (`shouldRehandshake: false`) so `nonce`, `srcDoc`, and the live
 * `MessagePort` remain untouched across parameter updates and projection refreshes.
 * @param prev - active mount descriptor from the previous render, or `null`.
 * @param sim - incoming simulation state, or `null`.
 * @param reloadCount - explicit user reload counter.
 * @param createNonce - optional nonce generator (defaults to {@link generateSimMountNonce}).
 * @returns reconciled mount descriptor and whether a fresh handshake is required.
 */
export function reconcileSimMount(
  prev: SimMountDescriptor | null,
  sim: SimStageState | null,
  reloadCount: number,
  createNonce: () => string = generateSimMountNonce,
): SimMountReconciliation {
  if (sim === null) {
    return {
      descriptor: null,
      shouldRehandshake: prev !== null,
    }
  }

  const nextKey = computeSimMountKey(sim, reloadCount)
  if (prev !== null && prev.mountKey === nextKey) {
    return {
      descriptor: prev,
      shouldRehandshake: false,
    }
  }

  const nonce = createNonce()
  const srcDoc = buildSandboxedSimDocument({
    simId: sim.simId,
    nonce,
    renderer: sim.renderer,
    htmlBundle: sim.htmlBundle,
    ...(sim.scrollable === undefined ? {} : { scrollable: sim.scrollable }),
  })

  return {
    descriptor: {
      mountKey: nextKey,
      simId: sim.simId,
      mountRevision: sim.mountRevision,
      renderer: sim.renderer,
      htmlBundle: sim.htmlBundle,
      autoPlay: sim.autoPlay,
      nonce,
      srcDoc,
    },
    shouldRehandshake: true,
  }
}

/**
 * Build a `PARAM_SET` message sent over an already-established `MessagePort`.
 * @param mount - active simulation mount descriptor.
 * @param seq - next monotonic outgoing sequence number.
 * @param params - parameter updates to apply inside the iframe.
 * @param source - origin of the parameter update.
 * @returns wire `PARAM_SET` envelope.
 */
const PARAM_SET_TYPE = 'PARAM_SET' as const
const SIM_CONTROL_TYPE = 'SIM_CONTROL' as const
const THEME_UPDATE_TYPE = 'THEME_UPDATE' as const

export function createSimParamSetMessage(
  mount: Pick<SimMountDescriptor, 'simId' | 'nonce'>,
  seq: number,
  params: Readonly<Record<string, SimParamValue>>,
  source: 'user-slider' | 'agent-tool' | 'reset',
): OutgoingSimMessage {
  return {
    protocol: SIM_PROTOCOL,
    simId: mount.simId,
    nonce: mount.nonce,
    seq,
    type: PARAM_SET_TYPE,
    params,
    source,
  }
}

/**
 * Build a `SIM_CONTROL` message sent over an already-established `MessagePort`.
 * @param mount - active simulation mount descriptor.
 * @param seq - next monotonic outgoing sequence number.
 * @param action - lifecycle control action.
 * @returns wire `SIM_CONTROL` envelope.
 */
export function createSimControlMessage(
  mount: Pick<SimMountDescriptor, 'simId' | 'nonce'>,
  seq: number,
  action: 'play' | 'pause' | 'reset' | 'step',
): OutgoingSimMessage {
  return {
    protocol: SIM_PROTOCOL,
    simId: mount.simId,
    nonce: mount.nonce,
    seq,
    type: SIM_CONTROL_TYPE,
    action,
  }
}

/**
 * Build a `THEME_UPDATE` message sent over an already-established `MessagePort`
 * when the host color scheme or theme override tokens change at runtime.
 * @param mount - active simulation mount descriptor.
 * @param seq - next monotonic outgoing sequence number.
 * @param theme - resolved host color scheme and computed CSS custom properties.
 * @returns wire `THEME_UPDATE` envelope.
 */
export function createSimThemeUpdateMessage(
  mount: Pick<SimMountDescriptor, 'simId' | 'nonce'>,
  seq: number,
  theme: SimThemePayload,
): OutgoingSimMessage {
  return {
    protocol: SIM_PROTOCOL,
    simId: mount.simId,
    nonce: mount.nonce,
    seq,
    type: THEME_UPDATE_TYPE,
    mode: theme.mode,
    tokens: theme.tokens,
  }
}
