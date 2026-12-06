import { describe, expect, it } from 'vitest'
import {
  createBeatPlayerState,
  stepBeatForward,
  updateStageSimParams,
} from '../src/client/beat-player.ts'
import { MOCK_PENDULUM_COURSE_SCRIPT } from '../src/client/mock-course.ts'
import {
  computeSimMountKey,
  createSimControlMessage,
  createSimParamSetMessage,
  reconcileSimMount,
} from '../src/client/sim-lifecycle.ts'
import { SIM_PROTOCOL, validateIncomingSimMessage } from '../src/sim-protocol.ts'
import type { OutgoingSimMessage } from '../src/sim-protocol.ts'
import type { SimStageState } from '../src/types.ts'

function makeNonceSequence(): () => string {
  let seq = 0
  return () => {
    seq += 1
    return `0000000000000000000000000000000${seq}`.slice(-32)
  }
}

describe('SimStage mount & handshake lifecycle regression (sim-lifecycle)', () => {
  it('does NOT trigger re-handshake or recompute srcDoc/nonce on slider or canvas parameter changes', () => {
    const nextNonce = makeNonceSequence()

    // Advance Mock course to Beat 2 where pendulum-sim is mounted
    let player = createBeatPlayerState(MOCK_PENDULUM_COURSE_SCRIPT)
    player = stepBeatForward(player)
    expect(player.sim?.simId).toBe('pendulum-sim')
    const initialSim = player.sim!

    // Initial mount requires a handshake
    const mount1 = reconcileSimMount(null, initialSim, 0, nextNonce)
    expect(mount1.shouldRehandshake).toBe(true)
    expect(mount1.descriptor).not.toBeNull()
    const desc1 = mount1.descriptor!
    expect(desc1.mountKey).toBe('pendulum-sim:1:0')

    // 1. User drags length slider from 1.0 -> 3.0 via BeatPlayer
    const afterSlider = updateStageSimParams(player, { length: 3.0 })
    expect(afterSlider.simParams['length']).toBe(3.0)
    expect(afterSlider.sim).toBe(initialSim)

    const reconcileAfterSlider = reconcileSimMount(desc1, afterSlider.sim, 0, nextNonce)
    expect(reconcileAfterSlider.shouldRehandshake).toBe(false)
    expect(reconcileAfterSlider.descriptor).toBe(desc1)

    // 2. Even if a cloned `sim` object arrives (e.g., canvas drag or live Session Projection frame
    // with same simId + mountRevision and changed params), no re-handshake or srcDoc rebuild occurs
    const clonedSimWithChangedParams: SimStageState = {
      ...initialSim,
      params: { ...initialSim.params, length: 3.0, initialAngle: 62 },
    }
    const reconcileCloned = reconcileSimMount(desc1, clonedSimWithChangedParams, 0, nextNonce)
    expect(reconcileCloned.shouldRehandshake).toBe(false)
    expect(reconcileCloned.descriptor).toBe(desc1)
    expect(reconcileCloned.descriptor?.nonce).toBe(desc1.nonce)
    expect(reconcileCloned.descriptor?.srcDoc).toBe(desc1.srcDoc)
  })

  it('sends PARAM_SET over the established MessagePort across repeated param updates without re-handshaking', async () => {
    const nextNonce = makeNonceSequence()
    let player = stepBeatForward(createBeatPlayerState(MOCK_PENDULUM_COURSE_SCRIPT))
    const sim = player.sim!

    let handshakeCount = 0
    const mount = reconcileSimMount(null, sim, 0, nextNonce)
    if (mount.shouldRehandshake) handshakeCount += 1
    const desc = mount.descriptor!

    // Establish real MessageChannel port pair (port1 = host, port2 = iframe)
    const channel = new MessageChannel()
    const receivedByIframe: OutgoingSimMessage[] = []
    const receivedByHost: unknown[] = []
    let outSeq = 1 // 0 was HOST_INIT
    let hostInSeq = 0 // 0 was SIM_READY

    try {
      channel.port2.onmessage = (event: MessageEvent) => {
        const msg = event.data as OutgoingSimMessage
        receivedByIframe.push(msg)
        if (msg.type === 'PARAM_SET' && typeof msg.params['length'] === 'number') {
          const periodS = Number((2 * Math.PI * Math.sqrt(msg.params['length'] / 9.81)).toFixed(3))
          channel.port2.postMessage({
            protocol: SIM_PROTOCOL,
            simId: desc.simId,
            nonce: desc.nonce,
            seq: receivedByIframe.length,
            type: 'TELEMETRY_SNAPSHOT',
            params: { length: msg.params['length'] },
            readouts: { periodS },
          })
        }
      }

      const telemetryDone = new Promise<void>((resolve) => {
        channel.port1.onmessage = (event: MessageEvent) => {
          const check = validateIncomingSimMessage(
            { data: event.data },
            {
              channel: 'port',
              activeSimId: desc.simId,
              mountNonce: desc.nonce,
              lastReceivedSeq: hostInSeq,
              controls: sim.controls,
            },
          )
          expect(check.ok).toBe(true)
          if (check.ok) {
            hostInSeq = check.message.seq
            receivedByHost.push(check.message)
            if (receivedByHost.length === 2) resolve()
          }
        }
      })

      // Two consecutive slider updates (1 -> 2.0 -> 3.0) + one canvas PARAM_CHANGE update
      for (const nextLength of [2.0, 3.0]) {
        player = updateStageSimParams(player, { length: nextLength })
        const rec = reconcileSimMount(desc, { ...sim, params: { ...player.simParams } }, 0, nextNonce)
        expect(rec.shouldRehandshake).toBe(false)
        channel.port1.postMessage(
          createSimParamSetMessage(desc, outSeq++, { length: nextLength }, 'user-slider'),
        )
      }

      // Also verify SIM_CONTROL uses the same descriptor/nonce
      channel.port1.postMessage(createSimControlMessage(desc, outSeq++, 'pause'))

      await telemetryDone

      expect(handshakeCount).toBe(1)
      expect(receivedByIframe.map(m => `${m.type}:${m.seq}`)).toEqual([
        'PARAM_SET:1',
        'PARAM_SET:2',
        'SIM_CONTROL:3',
      ])
      expect(receivedByHost).toHaveLength(2)
    } finally {
      channel.port1.close()
      channel.port2.close()
    }
  })

  it('re-handshakes ONLY when user clicks Reload, simId changes, mountRevision bumps, or sim unmounts/remounts', () => {
    const nextNonce = makeNonceSequence()
    const sim = stepBeatForward(createBeatPlayerState(MOCK_PENDULUM_COURSE_SCRIPT)).sim!

    const mount1 = reconcileSimMount(null, sim, 0, nextNonce)
    const desc1 = mount1.descriptor!

    // Explicit user reload (reloadCount 0 -> 1) -> MUST re-handshake with fresh nonce & srcDoc
    const reloaded = reconcileSimMount(desc1, sim, 1, nextNonce)
    expect(reloaded.shouldRehandshake).toBe(true)
    expect(reloaded.descriptor?.mountKey).toBe('pendulum-sim:1:1')
    expect(reloaded.descriptor?.nonce).not.toBe(desc1.nonce)
    expect(reloaded.descriptor?.srcDoc).not.toBe(desc1.srcDoc)

    // Different simId -> MUST re-handshake
    const otherSim: SimStageState = { ...sim, simId: 'sine-wave-sim' }
    const switched = reconcileSimMount(reloaded.descriptor, otherSim, 1, nextNonce)
    expect(switched.shouldRehandshake).toBe(true)
    expect(switched.descriptor?.mountKey).toBe('sine-wave-sim:1:1')

    // Same simId with bumped mountRevision (re-mounted by stage_mount_sim) -> MUST re-handshake
    const remounted: SimStageState = { ...otherSim, mountRevision: 2 }
    const bumped = reconcileSimMount(switched.descriptor, remounted, 1, nextNonce)
    expect(bumped.shouldRehandshake).toBe(true)
    expect(bumped.descriptor?.mountKey).toBe('sine-wave-sim:2:1')

    // Unmount (sim -> null) then steady null
    const unmounted = reconcileSimMount(bumped.descriptor, null, 1, nextNonce)
    expect(unmounted.shouldRehandshake).toBe(true)
    expect(unmounted.descriptor).toBeNull()
    expect(computeSimMountKey(null, 1)).toBe('none')

    const stillNull = reconcileSimMount(null, null, 1, nextNonce)
    expect(stillNull.shouldRehandshake).toBe(false)
    expect(stillNull.descriptor).toBeNull()
  })
})
