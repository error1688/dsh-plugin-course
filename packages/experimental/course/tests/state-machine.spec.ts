import { describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { COURSE_TRANSITIONS } from '../src/state-machine.ts'
import { CourseError } from '../src/errors.ts'
import { canTransition, createInitialCourseState, DEFAULT_COURSE_CONFIG, transitionCourseState } from '../src/state-machine.ts'
import type { CourseEvent, CoursePhase, CourseState } from '../src/types.ts'

const qaId = SessionId('session-qa-1')
const qaIdOther = SessionId('session-qa-2')

function expectCourseError(fn: () => unknown, code: CourseError['code']): CourseError {
  try {
    fn()
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(CourseError)
    const courseError = error as CourseError
    expect(courseError.code).toBe(code)
    return courseError
  }
  throw new Error(`expected CourseError(${code}) to be thrown`)
}

function makeTeachingState(): CourseState {
  const planning = transitionCourseState(createInitialCourseState(), {
    type: 'START_PLANNING',
    topic: '微积分：导数的定义与几何意义',
    outlineGoal: '掌握极限求导与切线斜率',
    targetLevel: 'high-school',
  }).state
  return transitionCourseState(planning, {
    type: 'COMMIT_OUTLINE',
    courseId: 'course-calc-01',
    title: '导数的几何意义',
    beatsCount: 5,
    verifiedArtifacts: [{ kind: 'math', label: '差商极限验算' }],
  }).state
}

describe('CourseService explicit state machine', () => {
  it('starts in IDLE and walks the full IDLE -> PLANNING -> TEACHING -> CHECKPOINT -> TEACHING -> COMPLETED lifecycle', () => {
    const initial = createInitialCourseState()
    expect(initial.phase).toBe('IDLE')

    const planning = transitionCourseState(initial, {
      type: 'START_PLANNING',
      topic: '快速排序',
    })
    expect(planning.previousPhase).toBe('IDLE')
    expect(planning.nextPhase).toBe('PLANNING')
    expect(planning.state.planningTopic).toBe('快速排序')

    const progress1 = transitionCourseState(planning.state, {
      type: 'REPORT_PLANNING_PROGRESS',
      artifact: { kind: 'math', label: '主定理验算', summary: 'T(n) = 2T(n/2) + O(n)' },
    })
    expect(progress1.nextPhase).toBe('PLANNING')
    expect(progress1.state.planningArtifacts).toEqual([
      { kind: 'math', label: '主定理验算', summary: 'T(n) = 2T(n/2) + O(n)' },
    ])
    // Updating an existing (kind, label) artifact replaces instead of duplicating
    const progress2 = transitionCourseState(progress1.state, {
      type: 'REPORT_PLANNING_PROGRESS',
      artifact: { kind: 'math', label: '主定理验算', summary: '已确认平均复杂度' },
    })
    expect(progress2.state.planningArtifacts).toEqual([
      { kind: 'math', label: '主定理验算', summary: '已确认平均复杂度' },
    ])

    const teaching = transitionCourseState(progress2.state, {
      type: 'COMMIT_OUTLINE',
      courseId: 'course-qsort',
      title: '分治与快速排序',
      beatsCount: 4,
    })
    expect(teaching.previousPhase).toBe('PLANNING')
    expect(teaching.nextPhase).toBe('TEACHING')
    expect(teaching.state.outline?.courseId).toBe('course-qsort')
    expect(teaching.state.outline?.verifiedArtifacts).toEqual([
      { kind: 'math', label: '主定理验算', summary: '已确认平均复杂度' },
    ])

    const withStep = transitionCourseState(teaching.state, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'beat-1', stepId: 's1', latex: 'T(n) = 2T(n/2) + O(n)' },
    }).state
    const withBeat = transitionCourseState(withStep, {
      type: 'SPEAK_BEAT',
      beatId: 'beat-1',
      spokenScript: '我们先看快速排序的递归划分思路。',
    }).state

    const checkpoint = transitionCourseState(withBeat, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-1',
      beatId: 'beat-2',
      kind: 'single_choice',
      question: '快速排序的平均时间复杂度是多少？',
      spokenPrompt: '请你想一想，快速排序的平均时间复杂度是哪一项呢？',
      options: [
        { id: 'A', label: 'O(n)' },
        { id: 'B', label: 'O(n log n)' },
      ],
    })
    expect(checkpoint.nextPhase).toBe('CHECKPOINT')
    expect(checkpoint.state.activeCheckpoint?.checkpointId).toBe('cp-1')

    const resumed = transitionCourseState(checkpoint.state, {
      type: 'SUBMIT_CHECKPOINT',
      checkpointId: 'cp-1',
      answer: 'B',
      elapsedMs: 4200,
    })
    expect(resumed.previousPhase).toBe('CHECKPOINT')
    expect(resumed.nextPhase).toBe('TEACHING')
    expect(resumed.state.activeCheckpoint).toBeNull()
    expect(resumed.state.settledCheckpoints).toEqual([
      {
        checkpointId: 'cp-1',
        beatId: 'beat-2',
        question: '快速排序的平均时间复杂度是多少？',
        status: 'submitted',
        answer: 'B',
        elapsedMs: 4200,
      },
    ])

    const completed = transitionCourseState(resumed.state, {
      type: 'COMPLETE_COURSE',
      summary: '已完成快速排序分治核心与复杂度分析。',
    })
    expect(completed.nextPhase).toBe('COMPLETED')
    expect(completed.state.lastSummary).toBe('已完成快速排序分治核心与复杂度分析。')
    // Preserves stage content and beats for post-lesson review
    expect(completed.state.outline?.courseId).toBe('course-qsort')
    expect(completed.state.math.steps).toHaveLength(1)
    expect(completed.state.beats).toHaveLength(1)
    expect(completed.state.settledCheckpoints).toHaveLength(1)

    // Learners can still raise a hand in COMPLETED review mode and return to COMPLETED
    const qaInCompleted = transitionCourseState(completed.state, {
      type: 'RAISE_HAND',
      qaSessionId: qaId,
      anchor: { pane: 'math', refId: 's1' },
      audioOffsetMs: 0,
    })
    expect(qaInCompleted.nextPhase).toBe('PAUSED_QA')
    expect(qaInCompleted.state.activeQa?.resumeCursor.returnState).toBe('COMPLETED')
    const backToCompleted = transitionCourseState(qaInCompleted.state, {
      type: 'RESUME_FROM_QA',
      qaSessionId: qaId,
    })
    expect(backToCompleted.nextPhase).toBe('COMPLETED')
    expect(backToCompleted.state.math.steps).toHaveLength(1)

    // Starting a new course from COMPLETED cleanly enters PLANNING and resets prior stage
    const nextCourse = transitionCourseState(backToCompleted.state, {
      type: 'START_PLANNING',
      topic: '归并排序',
    })
    expect(nextCourse.previousPhase).toBe('COMPLETED')
    expect(nextCourse.nextPhase).toBe('PLANNING')
    expect(nextCourse.state.math.steps).toHaveLength(0)
    expect(nextCourse.state.lastSummary).toBe('已完成快速排序分治核心与复杂度分析。')
  })

  it('captures resumeCursor on RAISE_HAND from TEACHING and restores TEACHING on RESUME_FROM_QA', () => {
    let state = makeTeachingState()
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: 'f\'(x)=\\lim_{h\\to 0}\\frac{f(x+h)-f(x)}{h}' },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: {
        beatId: 'b1',
        filePath: 'deriv.py',
        language: 'python',
        mode: 'replace',
        fullContent: 'def deriv(f, x, h=1e-5):\n    return (f(x + h) - f(x)) / h',
      },
    }).state
    state = transitionCourseState(state, {
      type: 'STAGE_MUTATION',
      tool: 'stage_mount_sim',
      payload: {
        beatId: 'b1',
        simId: 'sim-secant',
        title: '割线逼近切线',
        renderer: 'canvas',
        htmlBundle: '<canvas id="c"></canvas>',
        controls: [
          { kind: 'slider', name: 'h', label: '步长', min: 0.01, max: 2, step: 0.01, default_value: 0.5 },
        ],
      },
    }).state
    state = transitionCourseState(state, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '我们把步长逐渐缩小，观察割线怎样贴近切线。',
      syncTarget: { pane: 'sim', simId: 'sim-secant' },
    }).state

    const paused = transitionCourseState(state, {
      type: 'RAISE_HAND',
      qaSessionId: qaId,
      anchor: { pane: 'math', refId: 's1', excerpt: '差商极限' },
      question: '为什么分母趋近于零时极限还存在？',
      audioOffsetMs: 1850,
    })
    expect(paused.nextPhase).toBe('PAUSED_QA')
    expect(paused.state.activeQa?.resumeCursor).toEqual({
      returnState: 'TEACHING',
      beatId: 'b1',
      activePane: 'sim',
      mathStepId: 's1',
      codeFilePath: 'deriv.py',
      codeRevision: 1,
      simParams: { h: 0.5 },
      audioOffsetMs: 1850,
    })

    // Mismatched QA session id must fail loud
    expectCourseError(() => {
      transitionCourseState(paused.state, { type: 'RESUME_FROM_QA', qaSessionId: qaIdOther })
    }, 'COURSE_INVALID_TRANSITION')

    const resumed = transitionCourseState(paused.state, {
      type: 'RESUME_FROM_QA',
      qaSessionId: qaId,
      summaryNote: '学生已理解 0/0 型未定式消去因子的直觉。',
    })
    expect(resumed.nextPhase).toBe('TEACHING')
    expect(resumed.state.activeQa).toBeNull()
    expect(resumed.state.activePane).toBe('sim')
  })

  it('preserves activeCheckpoint across CHECKPOINT -> PAUSED_QA -> CHECKPOINT', () => {
    const teaching = makeTeachingState()
    const checkpoint = transitionCourseState(teaching, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-2',
      beatId: 'b2',
      kind: 'short_answer',
      question: '写出 x^3 的导函数。',
      allowSkip: false,
    }).state

    // Disallowed skip fails loud
    expectCourseError(() => {
      transitionCourseState(checkpoint, { type: 'SKIP_CHECKPOINT', checkpointId: 'cp-2' })
    }, 'COURSE_INVALID_TRANSITION')

    const paused = transitionCourseState(checkpoint, {
      type: 'RAISE_HAND',
      qaSessionId: qaId,
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    }).state
    expect(paused.phase).toBe('PAUSED_QA')
    expect(paused.activeCheckpoint?.checkpointId).toBe('cp-2')
    expect(paused.activeQa?.resumeCursor.returnState).toBe('CHECKPOINT')

    const backToCheckpoint = transitionCourseState(paused, {
      type: 'RESUME_FROM_QA',
      qaSessionId: qaId,
    }).state
    expect(backToCheckpoint.phase).toBe('CHECKPOINT')
    expect(backToCheckpoint.activeCheckpoint?.checkpointId).toBe('cp-2')
  })

  it('allows SKIP_CHECKPOINT when allowSkip is true and ABORT_COURSE from every non-IDLE phase', () => {
    const teaching = makeTeachingState()
    const checkpoint = transitionCourseState(teaching, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-skip',
      beatId: 'b1',
      kind: 'predict_sim',
      question: '增大阻尼系数后振幅如何变化？',
    }).state

    const skipped = transitionCourseState(checkpoint, {
      type: 'SKIP_CHECKPOINT',
      checkpointId: 'cp-skip',
      reason: '先继续看演示',
    }).state
    expect(skipped.phase).toBe('TEACHING')
    expect(skipped.settledCheckpoints[0]?.status).toBe('skipped')

    const planning = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: '线性代数',
    }).state
    const paused = transitionCourseState(teaching, {
      type: 'RAISE_HAND',
      qaSessionId: qaId,
      anchor: { pane: 'code' },
      audioOffsetMs: 100,
    }).state

    for (const candidate of [planning, teaching, checkpoint, paused]) {
      const aborted = transitionCourseState(candidate, { type: 'ABORT_COURSE', reason: 'user stopped' })
      expect(aborted.nextPhase).toBe('IDLE')
    }
  })

  it('rejects every illegal (phase, event) pair with COURSE_INVALID_TRANSITION', () => {
    const idle = createInitialCourseState()
    const planning = transitionCourseState(idle, { type: 'START_PLANNING', topic: '图论' }).state
    const teaching = makeTeachingState()
    const checkpoint = transitionCourseState(teaching, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-x',
      beatId: 'b1',
      kind: 'short_answer',
      question: '什么是二分图？',
    }).state
    const paused = transitionCourseState(teaching, {
      type: 'RAISE_HAND',
      qaSessionId: qaId,
      anchor: { pane: 'math' },
      audioOffsetMs: 0,
    }).state
    const completed = transitionCourseState(teaching, {
      type: 'COMPLETE_COURSE',
      summary: '完成总结',
    }).state

    const stateByPhase: Record<CoursePhase, CourseState> = {
      IDLE: idle,
      PLANNING: planning,
      TEACHING: teaching,
      CHECKPOINT: checkpoint,
      PAUSED_QA: paused,
      COMPLETED: completed,
    }

    const sampleEvents: readonly CourseEvent[] = [
      { type: 'START_PLANNING', topic: '新主题' },
      { type: 'REPORT_PLANNING_PROGRESS', artifact: { kind: 'math', label: '公式核验' } },
      { type: 'COMMIT_OUTLINE', courseId: 'c1', title: '标题', beatsCount: 2 },
      { type: 'STAGE_MUTATION', tool: 'math_append_step', payload: { beatId: 'b1', stepId: 's1', latex: 'x+1' } },
      { type: 'SPEAK_BEAT', beatId: 'b1', spokenScript: '你好同学，我们开始今天的内容。' },
      { type: 'ENTER_CHECKPOINT', checkpointId: 'cp-new', beatId: 'b1', kind: 'short_answer', question: 'Q?' },
      { type: 'SUBMIT_CHECKPOINT', checkpointId: 'cp-x', answer: 'ans', elapsedMs: 10 },
      { type: 'SKIP_CHECKPOINT', checkpointId: 'cp-x' },
      { type: 'RAISE_HAND', qaSessionId: qaId, anchor: { pane: 'math' }, audioOffsetMs: 0 },
      { type: 'RESUME_FROM_QA', qaSessionId: qaId },
      { type: 'COMPLETE_COURSE' },
      { type: 'ABORT_COURSE', reason: 'stop' },
    ]

    for (const phase of Object.keys(COURSE_TRANSITIONS) as CoursePhase[]) {
      for (const event of sampleEvents) {
        if (!canTransition(phase, event.type)) {
          expectCourseError(() => transitionCourseState(stateByPhase[phase], event), 'COURSE_INVALID_TRANSITION')
        }
      }
    }
  })

  it('enforces domain guards for math steps, code hunks, sim controls, and spoken scripts', () => {
    const teaching = makeTeachingState()

    // Math board: duplicate step_id & unknown derived_from
    const withStep1 = transitionCourseState(teaching, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: 'a^2 + b^2 = c^2' },
    }).state
    expectCourseError(() => {
      transitionCourseState(withStep1, {
        type: 'STAGE_MUTATION',
        tool: 'math_append_step',
        payload: { beatId: 'b1', stepId: 's1', latex: 'c = \\sqrt{a^2+b^2}' },
      })
    }, 'COURSE_INVALID_INPUT')
    expectCourseError(() => {
      transitionCourseState(withStep1, {
        type: 'STAGE_MUTATION',
        tool: 'math_append_step',
        payload: { beatId: 'b1', stepId: 's2', latex: 'c > 0', derivedFrom: ['missing-step'] },
      })
    }, 'COURSE_INVALID_INPUT')

    // clear_board allows reusing step_id
    const cleared = transitionCourseState(withStep1, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b2', stepId: 's1', latex: 'e^{i\\pi}+1=0', clearBoard: true },
    }).state
    expect(cleared.math.steps).toHaveLength(1)

    // Code stage: hunks conflict, base_revision conflict, overlapping hunks
    const withCode = transitionCourseState(teaching, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: {
        beatId: 'b1',
        filePath: 'app.ts',
        language: 'typescript',
        mode: 'replace',
        fullContent: 'line1\nline2\nline3',
      },
    }).state
    const patched = transitionCourseState(withCode, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: {
        beatId: 'b2',
        filePath: 'app.ts',
        language: 'typescript',
        mode: 'hunks',
        baseRevision: 1,
        hunks: [{ start_line: 2, delete_count: 1, insert_lines: ['line2-updated', 'line2b'], annotation: '更新第二行' }],
        highlightLines: [2, 3],
      },
    })
    expect(patched.state.code.files['app.ts']?.content).toBe('line1\nline2-updated\nline2b\nline3')
    expect(patched.state.code.files['app.ts']?.revision).toBe(2)
    expect(patched.changedLines).toEqual([2, 3])

    expectCourseError(() => {
      transitionCourseState(patched.state, {
        type: 'STAGE_MUTATION',
        tool: 'code_apply_patch',
        payload: {
          beatId: 'b3',
          filePath: 'app.ts',
          language: 'typescript',
          mode: 'hunks',
          baseRevision: 1,
          hunks: [{ start_line: 1, delete_count: 0, insert_lines: ['// header'] }],
        },
      })
    }, 'COURSE_PATCH_CONFLICT')

    expectCourseError(() => {
      transitionCourseState(patched.state, {
        type: 'STAGE_MUTATION',
        tool: 'code_apply_patch',
        payload: {
          beatId: 'b3',
          filePath: 'app.ts',
          language: 'typescript',
          mode: 'hunks',
          hunks: [
            { start_line: 1, delete_count: 2, insert_lines: ['a'] },
            { start_line: 2, delete_count: 1, insert_lines: ['b'] },
          ],
        },
      })
    }, 'COURSE_PATCH_CONFLICT')

    // Sim bundle size limit
    expectCourseError(() => {
      transitionCourseState(
        teaching,
        {
          type: 'STAGE_MUTATION',
          tool: 'stage_mount_sim',
          payload: {
            beatId: 'b1',
            simId: 'sim-big',
            title: '超大仿真',
            renderer: 'svg',
            htmlBundle: 'x'.repeat(2048),
            controls: [],
          },
        },
        { ...DEFAULT_COURSE_CONFIG, maxSimBundleBytes: 1024 },
      )
    }, 'COURSE_SIM_LIMIT_EXCEEDED')

    // Spoken script purity guards
    for (const badScript of [
      '我们来计算 $x^2 + 1$',
      '这里使用 \\frac{a}{b} 化简',
      '请看代码 `for (let i = 0; i < n; i++)`',
      '重点是 **递推关系**',
      '<span>不能带标签</span>',
    ]) {
      expectCourseError(() => {
        transitionCourseState(teaching, {
          type: 'SPEAK_BEAT',
          beatId: 'b1',
          spokenScript: badScript,
        })
      }, 'COURSE_INVALID_SPOKEN_SCRIPT')
    }
  })
})
