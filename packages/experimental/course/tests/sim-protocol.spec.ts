import { describe, expect, it } from 'vitest'
import {
  buildSandboxedSimDocument,
  generateSimMountNonce,
  SIM_CSP_POLICY,
  SIM_MAX_MESSAGE_BYTES,
  SIM_PROTOCOL,
  SIM_SANDBOX_FLAGS,
  validateIncomingSimMessage,
  validateSimParamMap,
} from '../src/sim-protocol.ts'
import type { SimValidationContext } from '../src/sim-protocol.ts'
import type { SimControl } from '../src/types.ts'

const sampleControls: readonly SimControl[] = [
  { kind: 'slider', name: 'length', label: '摆长', min: 0.5, max: 3.0, step: 0.1, default_value: 1.0 },
  { kind: 'toggle', name: 'showVectors', label: '矢量', default_value: true },
  { kind: 'select', name: 'integrator', label: '积分器', options: ['euler', 'rk4'], default_value: 'rk4' },
]

const fakeIframeWindow = { marker: 'active-iframe-window' }
const spoofedWindow = { marker: 'attacker-window' }

function makeWindowCtx(lastReceivedSeq = -1): SimValidationContext {
  return {
    channel: 'window',
    expectedSource: fakeIframeWindow,
    activeSimId: 'pendulum-sim',
    mountNonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    lastReceivedSeq,
    controls: sampleControls,
  }
}

function makePortCtx(lastReceivedSeq = 0): SimValidationContext {
  return {
    channel: 'port',
    activeSimId: 'pendulum-sim',
    mountNonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    lastReceivedSeq,
    controls: sampleControls,
  }
}

describe('dsh-course-sim/v1 postMessage protocol security & validation', () => {
  it('enforces sandbox flags without allow-same-origin and injects strict CSP + escaped boot config', () => {
    expect(SIM_SANDBOX_FLAGS).toBe('allow-scripts')
    expect(SIM_SANDBOX_FLAGS).not.toContain('allow-same-origin')
    expect(SIM_CSP_POLICY).toContain("default-src 'none'")
    expect(SIM_CSP_POLICY).toContain("connect-src 'none'")

    // Script-tag breakout attempt in simId/nonce must be escaped
    const doc = buildSandboxedSimDocument({
      simId: 'sim</script><img src=x onerror=alert(1)>',
      nonce: 'n</script>',
      renderer: 'canvas',
      htmlBundle: '<canvas id="c"></canvas>',
    })
    expect(doc).toContain(`http-equiv="Content-Security-Policy" content="${SIM_CSP_POLICY}"`)
    expect(doc).not.toContain('sim</script>')
    expect(doc).toContain('sim\\u003c/script\\u003e')

    const nonce = generateSimMountNonce()
    expect(nonce).toMatch(/^[0-9a-f]{32}$/)
  })

  it('accepts a valid SIM_READY handshake message over window channel and rejects source/origin spoofing', () => {
    const validReady = {
      protocol: SIM_PROTOCOL,
      simId: 'pendulum-sim',
      nonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      seq: 0,
      type: 'SIM_READY' as const,
      capabilities: { renderer: 'canvas' as const, supportsStep: true },
    }

    const ok = validateIncomingSimMessage(
      { data: validReady, origin: 'null', source: fakeIframeWindow },
      makeWindowCtx(-1),
    )
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.message.type).toBe('SIM_READY')

    // Wrong source window
    const wrongSource = validateIncomingSimMessage(
      { data: validReady, origin: 'null', source: spoofedWindow },
      makeWindowCtx(-1),
    )
    expect(wrongSource.ok).toBe(false)
    if (!wrongSource.ok) expect(wrongSource.reason).toBe('SOURCE_MISMATCH')

    // Non-opaque origins must be rejected
    for (const badOrigin of ['https://example.com', 'http://localhost:3000', '', undefined]) {
      const wrongOrigin = validateIncomingSimMessage(
        { data: validReady, origin: badOrigin, source: fakeIframeWindow },
        makeWindowCtx(-1),
      )
      expect(wrongOrigin.ok).toBe(false)
      if (!wrongOrigin.ok) expect(wrongOrigin.reason).toBe('INVALID_ORIGIN')
    }
  })

  it('rejects simId mismatch, nonce mismatch, stale/replayed seq, oversized payloads, and malformed schemas', () => {
    const base = {
      protocol: SIM_PROTOCOL,
      simId: 'pendulum-sim',
      nonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      seq: 2,
      type: 'PONG' as const,
      sentAt: 1000,
    }

    const badSimId = validateIncomingSimMessage({ data: { ...base, simId: 'other-sim' } }, makePortCtx(1))
    expect(badSimId.ok).toBe(false)
    if (!badSimId.ok) expect(badSimId.reason).toBe('SIM_ID_MISMATCH')

    const badNonce = validateIncomingSimMessage({ data: { ...base, nonce: 'stale-nonce' } }, makePortCtx(1))
    expect(badNonce.ok).toBe(false)
    if (!badNonce.ok) expect(badNonce.reason).toBe('NONCE_MISMATCH')

    const staleSeq = validateIncomingSimMessage({ data: { ...base, seq: 1 } }, makePortCtx(1))
    expect(staleSeq.ok).toBe(false)
    if (!staleSeq.ok) expect(staleSeq.reason).toBe('STALE_SEQ')

    const oversized = validateIncomingSimMessage(
      {
        data: {
          protocol: SIM_PROTOCOL,
          simId: 'pendulum-sim',
          nonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
          seq: 2,
          type: 'SIM_ERROR',
          phase: 'runtime',
          message: 'x'.repeat(SIM_MAX_MESSAGE_BYTES + 100),
          fatal: false,
        },
      },
      makePortCtx(1),
    )
    expect(oversized.ok).toBe(false)
    if (!oversized.ok) expect(oversized.reason).toBe('MESSAGE_TOO_LARGE')

    const wrongProtocol = validateIncomingSimMessage(
      { data: { ...base, protocol: 'evil/v1' } },
      makePortCtx(1),
    )
    expect(wrongProtocol.ok).toBe(false)
    if (!wrongProtocol.ok) expect(wrongProtocol.reason).toBe('INVALID_SCHEMA')

    const negZero = validateIncomingSimMessage(
      { data: { ...base, sentAt: -0 } },
      makePortCtx(1),
    )
    expect(negZero.ok).toBe(false)
    if (!negZero.ok) expect(negZero.reason).toBe('INVALID_SCHEMA')
  })

  it('validates PARAM_CHANGE, SIM_INIT_ACK, and TELEMETRY_SNAPSHOT against control whitelist and bounds', () => {
    // Valid PARAM_CHANGE over MessagePort
    const validChange = validateIncomingSimMessage(
      {
        data: {
          protocol: SIM_PROTOCOL,
          simId: 'pendulum-sim',
          nonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
          seq: 3,
          type: 'PARAM_CHANGE',
          params: { length: 2.2, showVectors: false, integrator: 'euler' },
          source: 'canvas-interaction',
        },
      },
      makePortCtx(2),
    )
    expect(validChange.ok).toBe(true)

    // Unknown parameter key rejected
    const unknownKey = validateIncomingSimMessage(
      {
        data: {
          protocol: SIM_PROTOCOL,
          simId: 'pendulum-sim',
          nonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
          seq: 3,
          type: 'PARAM_CHANGE',
          params: { __proto_hack__: 1 },
          source: 'canvas-interaction',
        },
      },
      makePortCtx(2),
    )
    expect(unknownKey.ok).toBe(false)
    if (!unknownKey.ok) expect(unknownKey.reason).toBe('INVALID_PARAM')

    // Slider out of bounds rejected
    const outOfRange = validateIncomingSimMessage(
      {
        data: {
          protocol: SIM_PROTOCOL,
          simId: 'pendulum-sim',
          nonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
          seq: 3,
          type: 'SIM_INIT_ACK',
          appliedParams: { length: 9.9 },
        },
      },
      makePortCtx(2),
    )
    expect(outOfRange.ok).toBe(false)
    if (!outOfRange.ok) expect(outOfRange.reason).toBe('INVALID_PARAM')

    // Toggle wrong type and select invalid option rejected
    expect(validateSimParamMap({ showVectors: 'yes' }, sampleControls).ok).toBe(false)
    expect(validateSimParamMap({ integrator: 'bogus' }, sampleControls).ok).toBe(false)
    expect(validateSimParamMap({ length: Number.NaN }, sampleControls).ok).toBe(false)

    // Valid TELEMETRY_SNAPSHOT accepted
    const telemetry = validateIncomingSimMessage(
      {
        data: {
          protocol: SIM_PROTOCOL,
          simId: 'pendulum-sim',
          nonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
          seq: 4,
          type: 'TELEMETRY_SNAPSHOT',
          requestId: 'req-1',
          params: { length: 1.5 },
          readouts: { angleDeg: 18.5, periodS: 2.457 },
        },
      },
      makePortCtx(3),
    )
    expect(telemetry.ok).toBe(true)
  })
})
