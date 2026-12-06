import { describe, expect, it } from 'vitest'
import { applyCodeMirrorChangesToString } from '../src/client/code-patch.ts'
import {
  computeIncrementalCodePatchFromProjections,
  computeMinimalTextChange,
  createLiveStageUiState,
  hasActiveCourseProjection,
  mergeLiveSimParamOverrides,
  projectCourseStateToStage,
  resolveEffectiveStageSource,
} from '../src/client/projection-stage.ts'
import type { CourseState, SimStageState } from '../src/types.ts'

function makeIdleState(): CourseState {
  return {
    phase: 'IDLE',
    planningTopic: null,
    planningGoal: null,
    planningTargetLevel: null,
    outline: null,
    activePane: 'math',
    math: { steps: [], highlightedStepId: null },
    code: { activeFilePath: null, files: {} },
    sim: null,
    beats: [],
    beatFrames: [],
    activeCheckpoint: null,
    settledCheckpoints: [],
    activeQa: null,
    lastSummary: null,
  }
}

function makeSim(overrides: Partial<SimStageState> = {}): SimStageState {
  return {
    simId: 'pendulum-sim',
    beatId: 'beat-2',
    title: '交互式单摆仿真',
    renderer: 'canvas',
    htmlBundle: '<canvas id="c"></canvas>',
    controls: [
      { kind: 'slider', name: 'length', label: '摆长', unit: 'm', min: 0.5, max: 3.0, step: 0.1, default_value: 1.0 },
      { kind: 'toggle', name: 'showVectors', label: '显示矢量', default_value: true },
    ],
    params: { length: 1.0, showVectors: true },
    autoPlay: true,
    aspectRatio: '16:9',
    mountRevision: 1,
    ...overrides,
  }
}

describe('Session projection -> CourseStage pure reducer (projection-stage)', () => {
  it('falls back to Mock mode when projection is absent or untouched IDLE, and switches to live when active', () => {
    const idle = makeIdleState()

    expect(hasActiveCourseProjection(undefined)).toBe(false)
    expect(hasActiveCourseProjection(null)).toBe(false)
    expect(hasActiveCourseProjection(idle)).toBe(false)
    expect(resolveEffectiveStageSource(undefined, 'auto')).toBe('mock')
    expect(resolveEffectiveStageSource(null, 'auto')).toBe('mock')
    expect(resolveEffectiveStageSource(idle, 'auto')).toBe('mock')
    expect(resolveEffectiveStageSource(null, 'live')).toBe('mock')

    const planning: CourseState = {
      ...idle,
      phase: 'PLANNING',
      planningTopic: '简谐振动与单摆',
      planningGoal: '推导周期并完成数值仿真',
    }
    expect(hasActiveCourseProjection(planning)).toBe(true)
    expect(resolveEffectiveStageSource(planning, 'auto')).toBe('live')
    // Explicit mock toggle always overrides live projection
    expect(resolveEffectiveStageSource(planning, 'mock')).toBe('mock')

    // Completed IDLE course with summary still counts as populated backend state
    const completed: CourseState = { ...idle, lastSummary: '已完成 5 个节拍。' }
    expect(hasActiveCourseProjection(completed)).toBe(true)
    expect(resolveEffectiveStageSource(completed, 'auto')).toBe('live')
  })

  it('reduces all 5 backend tools (math, code, sim, speak_beat, checkpoint_prompt) into the tri-stage view model', () => {
    const ui = createLiveStageUiState('auto')

    const step1: CourseState = {
      ...makeIdleState(),
      phase: 'TEACHING',
      outline: {
        courseId: 'course-shm',
        title: '简谐振动与单摆',
        topic: '经典力学',
        targetLevel: 'undergrad',
        beatsCount: 5,
        verifiedArtifacts: [],
      },
      activePane: 'math',
      math: {
        steps: [
          {
            stepId: 's1',
            beatId: 'b1',
            latex: '\\ddot{\\theta} + \\frac{g}{L}\\theta = 0',
            label: '小角近似',
            displayMode: true,
            derivedFrom: [],
          },
        ],
        highlightedStepId: 's1',
      },
      code: {
        activeFilePath: 'pendulum.py',
        files: {
          'pendulum.py': {
            filePath: 'pendulum.py',
            language: 'python',
            content: 'G = 9.81\nL = 1.0\n',
            revision: 1,
            highlightLines: [1, 2],
            lastAnnotations: [],
            runOutput: null,
          },
        },
      },
      sim: makeSim(),
      beats: [
        {
          beatId: 'b1',
          beatSeq: 1,
          spokenScript: '我们先建立小角近似下的单摆动力学方程。',
          syncTarget: { pane: 'math', mathStepId: 's1' },
          speechRate: 1,
          pauseAfterMs: 300,
          prefetchHint: '数值积分与周期验算',
        },
      ],
    }

    const step2: CourseState = {
      ...step1,
      phase: 'CHECKPOINT',
      activePane: 'code',
      code: {
        activeFilePath: 'pendulum.py',
        files: {
          'pendulum.py': {
            filePath: 'pendulum.py',
            language: 'python',
            content: 'G = 9.81\nL = 1.0\nT = 2 * 3.1416 * (L / G) ** 0.5\n',
            revision: 2,
            highlightLines: [3],
            lastAnnotations: [{ line: 3, text: '周期公式计算' }],
            runOutput: { command: 'python3 pendulum.py', stdout: '2.006\n', stderr: '', exit_code: 0 },
          },
        },
      },
      beats: [
        ...step1.beats,
        {
          beatId: 'b2',
          beatSeq: 2,
          spokenScript: '请思考把摆长增大四倍后周期如何变化。',
          syncTarget: { pane: 'code', codeLines: [3] },
          speechRate: 1,
          pauseAfterMs: 300,
        },
      ],
      activeCheckpoint: {
        checkpointId: 'cp-1',
        beatId: 'b2',
        kind: 'single_choice',
        question: '摆长 L 变为原来的 4 倍时，固有周期 T 变为原来的几倍？',
        options: [
          { id: 'A', label: '2 倍' },
          { id: 'B', label: '4 倍' },
        ],
        allowSkip: true,
      },
    }

    const view = projectCourseStateToStage(step2, ui, step1)

    expect(view.phase).toBe('CHECKPOINT')
    expect(view.title).toBe('简谐振动与单摆')
    expect(view.subtitle).toBe('经典力学 · undergrad')
    expect(view.activePane).toBe('code')
    expect(view.mathSteps).toHaveLength(1)
    expect(view.highlightedMathStepId).toBe('s1')
    expect(view.activeCodeFile).toBe('pendulum.py')
    expect(view.sim?.simId).toBe('pendulum-sim')
    expect(view.latestBeat?.beatId).toBe('b2')
    expect(view.latestBeat?.spokenScript).toContain('摆长增大四倍')
    expect(view.plannedBeatsCount).toBe(5)
    expect(view.activeCheckpoint?.checkpointId).toBe('cp-1')
    expect(view.activeCheckpoint?.options).toHaveLength(2)

    // Verify incremental CodeMirror ChangeSpec emitted between rev 1 and rev 2
    expect(view.latestCodePatch).not.toBeNull()
    expect(view.latestCodePatch?.revision).toBe(2)
    const reconstructed = applyCodeMirrorChangesToString(
      step1.code.files['pendulum.py']!.content,
      view.latestCodePatch!.changes,
    )
    expect(reconstructed).toBe(step2.code.files['pendulum.py']!.content)
  })

  it('preserves local sim slider overrides across non-sim updates and resets them when sim remounts', () => {
    const simV1 = makeSim({ mountRevision: 1 })
    const frame1: CourseState = { ...makeIdleState(), phase: 'TEACHING', sim: simV1 }

    // User drags slider to 2.4 m
    const ui = mergeLiveSimParamOverrides(createLiveStageUiState('auto'), simV1, { length: 2.4 })
    const view1 = projectCourseStateToStage(frame1, ui)
    expect(view1.simParams).toEqual({ length: 2.4, showVectors: true })

    // A later math_append_step projection frame arrives with the same sim mountRevision -> override preserved
    const frame2: CourseState = {
      ...frame1,
      math: {
        steps: [{ stepId: 'm1', beatId: 'b3', latex: 'E=K+U', displayMode: true, derivedFrom: [] }],
        highlightedStepId: 'm1',
      },
    }
    const view2 = projectCourseStateToStage(frame2, ui)
    expect(view2.simParams).toEqual({ length: 2.4, showVectors: true })

    // stage_mount_sim remounts (mountRevision: 2) -> old override discarded, fresh defaults used
    const frame3: CourseState = {
      ...frame2,
      sim: makeSim({ mountRevision: 2, params: { length: 1.5, showVectors: false } }),
    }
    const view3 = projectCourseStateToStage(frame3, ui)
    expect(view3.simParams).toEqual({ length: 1.5, showVectors: false })
  })

  it('handles ephemeral user pane/step/file overrides and drops stale overrides after clearBoard', () => {
    const state: CourseState = {
      ...makeIdleState(),
      phase: 'TEACHING',
      activePane: 'math',
      math: {
        steps: [
          { stepId: 's1', beatId: 'b1', latex: 'a=1', displayMode: true, derivedFrom: [] },
          { stepId: 's2', beatId: 'b1', latex: 'b=2', displayMode: true, derivedFrom: ['s1'] },
        ],
        highlightedStepId: 's2',
      },
      code: {
        activeFilePath: 'b.py',
        files: {
          'a.py': { filePath: 'a.py', language: 'python', content: 'a', revision: 1, highlightLines: [], lastAnnotations: [], runOutput: null },
          'b.py': { filePath: 'b.py', language: 'python', content: 'b', revision: 1, highlightLines: [], lastAnnotations: [], runOutput: null },
        },
      },
    }

    const ui = {
      ...createLiveStageUiState('auto'),
      paneOverride: 'sim' as const,
      selectedMathStepId: 's1',
      selectedCodeFile: 'a.py',
    }
    const view = projectCourseStateToStage(state, ui)
    expect(view.activePane).toBe('sim')
    expect(view.highlightedMathStepId).toBe('s1')
    expect(view.activeCodeFile).toBe('a.py')

    // After clearBoard removes s1, highlightedMathStepId falls back to backend s3
    const cleared: CourseState = {
      ...state,
      math: {
        steps: [{ stepId: 's3', beatId: 'b2', latex: 'c=3', displayMode: true, derivedFrom: [] }],
        highlightedStepId: 's3',
      },
    }
    const clearedView = projectCourseStateToStage(cleared, ui)
    expect(clearedView.highlightedMathStepId).toBe('s3')

    // Minimal text diff handles identical, prefix, middle, and full-replace cases
    expect(computeMinimalTextChange('abc', 'abc')).toEqual([])
    const midChanges = computeMinimalTextChange('hello world!', 'hello deepseek!')
    expect(applyCodeMirrorChangesToString('hello world!', midChanges)).toBe('hello deepseek!')
    expect(computeIncrementalCodePatchFromProjections(state, cleared)).toBeNull()
  })
})
