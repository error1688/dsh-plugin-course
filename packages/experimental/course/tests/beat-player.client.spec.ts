import { describe, expect, it } from 'vitest'
import {
  clearStageQuestion,
  createBeatPlayerState,
  highlightMathStep,
  raiseStageQuestion,
  resetBeatPlayer,
  seekBeat,
  setStageActivePane,
  setStageLayoutMode,
  stepBeatBackward,
  stepBeatForward,
  toggleBeatPlayback,
  updateStageSimParams,
} from '../src/client/beat-player.ts'
import { applyCodeMirrorChangesToString } from '../src/client/code-patch.ts'
import { MOCK_PENDULUM_COURSE_SCRIPT, PENDULUM_SIM_HTML_BUNDLE } from '../src/client/mock-course.ts'
import { buildSandboxedSimDocument, SIM_CSP_POLICY } from '../src/sim-protocol.ts'

describe('Mock Course Beat Player & tri-stage script', () => {
  it('walks all 5 pendulum beats sequentially, updating Math Board, Code Stage incrementally, and Interactive Sim', () => {
    let state = createBeatPlayerState(MOCK_PENDULUM_COURSE_SCRIPT)

    // Beat 0 (beat-1): Math Board gets 2 derivation steps
    expect(state.currentBeatIndex).toBe(0)
    expect(state.currentBeat?.beatId).toBe('beat-1')
    expect(state.mathSteps).toHaveLength(2)
    expect(state.highlightedMathStepId).toBe('step-2')
    expect(state.mathSteps[1]?.derivedFrom).toEqual(['step-1'])
    expect(state.activeCodeFile).toBeNull()
    expect(state.sim).toBeNull()
    expect(state.lastError).toBeNull()

    // Beat 1 (beat-2): Math step 3 + mount interactive pendulum simulation
    state = stepBeatForward(state)
    expect(state.currentBeatIndex).toBe(1)
    expect(state.mathSteps).toHaveLength(3)
    expect(state.sim?.simId).toBe('pendulum-sim')
    expect(state.sim?.controls.map(c => c.name)).toEqual(['length', 'damping', 'initialAngle', 'showVectors'])
    expect(state.simParams).toEqual({
      length: 1.0,
      damping: 0.05,
      initialAngle: 35,
      showVectors: true,
    })
    expect(state.activePane).toBe('sim')

    // Beat 2 (beat-3): Initialize pendulum.py rev 1
    state = stepBeatForward(state)
    expect(state.currentBeatIndex).toBe(2)
    expect(state.activeCodeFile).toBe('pendulum.py')
    const rev1 = state.codeFiles['pendulum.py']
    expect(rev1?.revision).toBe(1)
    expect(rev1?.highlightLines).toEqual([3, 4, 5, 6])

    // Beat 3 (beat-4): Incremental hunk patch rev 1 -> rev 2 + run output echo
    state = stepBeatForward(state)
    expect(state.currentBeatIndex).toBe(3)
    const rev2 = state.codeFiles['pendulum.py']
    expect(rev2?.revision).toBe(2)
    expect(rev2?.runOutput?.exit_code).toBe(0)
    expect(rev2?.runOutput?.stdout).toContain('T_num=')
    expect(state.latestCodePatch?.revision).toBe(2)
    expect(
      applyCodeMirrorChangesToString(rev1!.content, state.latestCodePatch!.changes),
    ).toBe(rev2!.content)

    // Beat 4 (beat-5): Math step 4 + incremental hunk patch rev 2 -> rev 3
    state = stepBeatForward(state)
    expect(state.currentBeatIndex).toBe(4)
    expect(state.mathSteps).toHaveLength(4)
    const rev3 = state.codeFiles['pendulum.py']
    expect(rev3?.revision).toBe(3)
    expect(rev3?.content).toContain('def mechanical_energy')
    expect(
      applyCodeMirrorChangesToString(rev2!.content, state.latestCodePatch!.changes),
    ).toBe(rev3!.content)
    expect(state.lastError).toBeNull()
  })

  it('produces identical state on backward stepping, random seeking, and reset', () => {
    const start = createBeatPlayerState(MOCK_PENDULUM_COURSE_SCRIPT)
    let sequential = start
    for (let i = 0; i < 4; i += 1) sequential = stepBeatForward(sequential)

    const jumped = seekBeat(start, 4)
    expect(jumped.mathSteps).toEqual(sequential.mathSteps)
    expect(jumped.codeFiles['pendulum.py']?.content).toBe(sequential.codeFiles['pendulum.py']?.content)
    expect(jumped.codeFiles['pendulum.py']?.revision).toBe(sequential.codeFiles['pendulum.py']?.revision)
    expect(jumped.sim?.simId).toBe(sequential.sim?.simId)

    // Step backward to beat 1 (beat-2): code files disappear cleanly, sim stays mounted
    const back = stepBeatBackward(stepBeatBackward(stepBeatBackward(jumped)))
    expect(back.currentBeatIndex).toBe(1)
    expect(back.mathSteps).toHaveLength(3)
    expect(back.activeCodeFile).toBeNull()
    expect(back.sim?.simId).toBe('pendulum-sim')

    // Reset preserves layoutMode while restoring beat 0
    const tabbed = setStageLayoutMode(back, 'tabs')
    const reset = resetBeatPlayer(tabbed)
    expect(reset.currentBeatIndex).toBe(0)
    expect(reset.layoutMode).toBe('tabs')
    expect(reset.mathSteps).toHaveLength(2)
  })

  it('manages playback toggle, auto-pause at final beat, sim parameter sync, and raised-hand question state', () => {
    let state = createBeatPlayerState(MOCK_PENDULUM_COURSE_SCRIPT)
    state = toggleBeatPlayback(state)
    expect(state.isPlaying).toBe(true)

    // Stepping to the final beat automatically pauses playback
    state = seekBeat(state, 3)
    state = stepBeatForward(state)
    expect(state.currentBeatIndex).toBe(4)
    expect(state.isPlaying).toBe(false)

    // Toggling play at the final beat restarts from beat 0
    state = toggleBeatPlayback(state)
    expect(state.isPlaying).toBe(true)
    expect(state.currentBeatIndex).toBe(0)

    // Raising a hand pauses playback and records the anchor; dismissing clears it
    state = raiseStageQuestion(state, { pane: 'math', refId: 'step-2', excerpt: '小角近似' }, 'step-2')
    expect(state.isPlaying).toBe(false)
    expect(state.raisedQuestion?.anchor.refId).toBe('step-2')
    state = clearStageQuestion(state)
    expect(state.raisedQuestion).toBeNull()

    // Slider/canvas parameter updates merge cleanly without dropping sibling parameters
    state = seekBeat(state, 1)
    state = updateStageSimParams(state, { length: 2.4 })
    expect(state.simParams['length']).toBe(2.4)
    expect(state.simParams['damping']).toBe(0.05)

    // Pane & math step selection helpers
    state = highlightMathStep(state, 'step-1')
    expect(state.highlightedMathStepId).toBe('step-1')
    state = setStageActivePane(state, 'code')
    expect(state.activePane).toBe('code')
  })

  it('bundles the mock pendulum simulation cleanly under strict CSP with zero external network calls', () => {
    expect(PENDULUM_SIM_HTML_BUNDLE).not.toMatch(/https?:\/\//i)
    expect(PENDULUM_SIM_HTML_BUNDLE).not.toMatch(/\bfetch\s*\(/i)
    expect(PENDULUM_SIM_HTML_BUNDLE).toContain('window.DshSim')

    const doc = buildSandboxedSimDocument({
      simId: 'pendulum-sim',
      nonce: '0123456789abcdef0123456789abcdef',
      renderer: 'canvas',
      htmlBundle: PENDULUM_SIM_HTML_BUNDLE,
    })
    expect(doc).toContain(`content="${SIM_CSP_POLICY}"`)
    expect(doc).toContain('pendulum-canvas')
  })
})
