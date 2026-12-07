/**
 * Pure Q&A circled-anchor context serializer shared by Host (`qa-fork.ts`) and
 * Client (`QaOverlay.tsx`), plus deterministic Mock answer streaming chunks.
 * Zero Node/DOM/Cordis dependencies.
 * @module @deepseek-ai/dsh-course/qa-context
 */

import { assertNever } from '@deepseek-ai/dsh-util-values'
import type {
  CodeFileState,
  CoursePane,
  MathStep,
  QaAnchor,
  SimParamValue,
  SimStageState,
} from './types.ts'

/** Stage snapshot inputs consumed by {@link serializeQaAnchorContext}. */
export interface QaContextStageSnapshot {
  readonly mathSteps: readonly MathStep[]
  readonly highlightedMathStepId: string | null
  readonly codeFiles: Readonly<Record<string, CodeFileState>>
  readonly activeCodeFile: string | null
  readonly sim: SimStageState | null
  readonly simParams: Readonly<Record<string, SimParamValue>>
  readonly beatId: string | null
  readonly spokenScript?: string | undefined
}

/** Structured serialized Q&A anchor used for both forked child prompts and UI display. */
export interface SerializedQaContext {
  readonly pane: CoursePane
  readonly title: string
  readonly summary: string
  readonly defaultQuestion: string
  /** Structured context block injected into the forked Q&A child session's first user message. */
  readonly promptBlock: string
}

/**
 * Serialize one circled stage anchor (`math` step, `code` line range, or `sim` parameter snapshot)
 * into a self-contained prompt block and UI summary.
 * @param stage - current three-in-one stage snapshot at the moment the learner raised a hand.
 * @param anchor - circled stage anchor.
 * @param customQuestion - optional explicit learner question.
 * @returns structured {@link SerializedQaContext}.
 */
export function serializeQaAnchorContext(
  stage: QaContextStageSnapshot,
  anchor: QaAnchor,
  customQuestion?: string,
): SerializedQaContext {
  const beatLine = stage.beatId !== null ? `当前节拍：${stage.beatId}` : '当前节拍：未开始'
  const narrationLine = stage.spokenScript ? `当前讲稿：${stage.spokenScript}` : undefined

  switch (anchor.pane) {
    case 'math': {
      const targetId = anchor.refId ?? stage.highlightedMathStepId
      const step = targetId !== null
        ? stage.mathSteps.find(item => item.stepId === targetId)
        : stage.mathSteps.at(-1)
      const stepId = step?.stepId ?? targetId ?? 'unknown-step'
      const label = step?.label ?? anchor.excerpt ?? stepId
      const latex = step?.latex ?? anchor.excerpt ?? ''
      const derived = step && step.derivedFrom.length > 0
        ? `推导来源：${step.derivedFrom.join(', ')}`
        : undefined
      const defaultQuestion = customQuestion?.trim() || `请详细解释公式步骤「${label}」是如何推导出来的？`
      const lines = [
        '[举手答疑上下文 · Math Board 公式步骤]',
        beatLine,
        `步骤 ID：${stepId}`,
        `步骤标题：${label}`,
        `LaTeX：${latex}`,
        ...(derived ? [derived] : []),
        ...(narrationLine ? [narrationLine] : []),
        `学生问题：${defaultQuestion}`,
      ]
      return {
        pane: 'math',
        title: `公式步骤 ${stepId} · ${label}`,
        summary: latex.length > 0 ? `${label} (${latex})` : label,
        defaultQuestion,
        promptBlock: lines.join('\n'),
      }
    }

    case 'code': {
      const filePath = anchor.refId ?? stage.activeCodeFile ?? 'unknown-file'
      const file = stage.codeFiles[filePath]
      const rawLines = file ? file.content.replace(/\r\n/g, '\n').split('\n') : []
      const requestedLines = anchor.lines && anchor.lines.length > 0
        ? [...new Set(anchor.lines)].sort((a, b) => a - b)
        : (file?.highlightLines && file.highlightLines.length > 0 ? [...file.highlightLines] : [])
      const rangeLabel = requestedLines.length > 0
        ? (requestedLines.length === 1
          ? `L${requestedLines[0]}`
          : `L${requestedLines[0]}-L${requestedLines[requestedLines.length - 1]}`)
        : '整段代码'

      const snippetLines: string[] = []
      if (rawLines.length > 0 && requestedLines.length > 0) {
        const firstLine = requestedLines[0] ?? 1
        const lastLine = requestedLines[requestedLines.length - 1] ?? firstLine
        const minLine = Math.max(1, firstLine - 1)
        const maxLine = Math.min(rawLines.length, lastLine + 1)
        for (let ln = minLine; ln <= maxLine; ln += 1) {
          const marker = requestedLines.includes(ln) ? '>' : ' '
          snippetLines.push(`${marker} ${ln} | ${rawLines[ln - 1] ?? ''}`)
        }
      } else if (anchor.excerpt) {
        snippetLines.push(`> ${anchor.excerpt}`)
      }

      const defaultQuestion = customQuestion?.trim()
        || `请解释 ${filePath}（${rangeLabel}）这一段代码的作用和实现细节。`
      const outputLine = file?.runOutput
        ? `最近运行输出（exit=${file.runOutput.exit_code}）：${file.runOutput.stdout.trim() || file.runOutput.stderr.trim()}`
        : undefined
      const lines = [
        '[举手答疑上下文 · Code Stage 代码选区]',
        beatLine,
        `文件：${filePath}（language=${file?.language ?? 'text'}，revision=r${file?.revision ?? 0}）`,
        `行范围：${rangeLabel}`,
        ...(snippetLines.length > 0 ? ['代码片段：', ...snippetLines] : []),
        ...(outputLine ? [outputLine] : []),
        ...(narrationLine ? [narrationLine] : []),
        `学生问题：${defaultQuestion}`,
      ]
      return {
        pane: 'code',
        title: `${filePath} · ${rangeLabel}`,
        summary: anchor.excerpt ? `${filePath} (${rangeLabel}): ${anchor.excerpt}` : `${filePath} (${rangeLabel})`,
        defaultQuestion,
        promptBlock: lines.join('\n'),
      }
    }

    case 'sim': {
      const sim = stage.sim
      const simId = anchor.refId ?? sim?.simId ?? 'unknown-sim'
      const simTitle = sim?.title ?? anchor.excerpt ?? simId
      const paramEntries = Object.entries(stage.simParams)
      const paramText = paramEntries.length > 0
        ? paramEntries.map(([key, val]) => {
          const ctrl = sim?.controls.find(c => c.name === key)
          const unit = ctrl?.kind === 'slider' && ctrl.unit ? ctrl.unit : ''
          return `${ctrl?.label ?? key}(${key})=${String(val)}${unit}`
        }).join('，')
        : '默认参数'
      const defaultQuestion = customQuestion?.trim()
        || `在当前仿真参数（${paramText}）下，为什么会出现画面中的物理现象？`
      const lines = [
        '[举手答疑上下文 · Interactive Sim 仿真快照]',
        beatLine,
        `仿真：${simTitle}（simId=${simId}，renderer=${sim?.renderer ?? 'canvas'}）`,
        `参数快照：${paramText}`,
        ...(anchor.excerpt ? [`实时读数 / 摘要：${anchor.excerpt}`] : []),
        ...(narrationLine ? [narrationLine] : []),
        `学生问题：${defaultQuestion}`,
      ]
      return {
        pane: 'sim',
        title: `${simTitle} · 参数快照`,
        summary: `${simTitle} | ${paramText}`,
        defaultQuestion,
        promptBlock: lines.join('\n'),
      }
    }

    /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all CoursePane variants */
    default:
      return assertNever(anchor.pane)
  }
}

/**
 * Build deterministic Mock Q&A streaming answer chunks for standalone harness /
 * offline demo testing without calling an external LLM API.
 * @param context - serialized circled context.
 * @param question - learner's question text.
 * @returns ordered text chunks streamed into the QA overlay.
 */
export function buildMockQaAnswerChunks(
  context: SerializedQaContext,
  question: string,
): readonly string[] {
  const header = `针对你的问题「${question.trim() || context.defaultQuestion}」，结合你圈选的 ${context.title}：\n\n`
  switch (context.pane) {
    case 'math':
      return [
        header,
        '1. 物理直觉：当摆角较小（通常小于 15°）时，泰勒展开 sin θ = θ - θ³/6 + … 的高阶项可以忽略，切向回复力近似与位移成正比。\n',
        '2. 关键推论：线性化后的方程与弹簧振子完全同构，因此角频率 ω₀ = √(g/L) 与固有周期 T = 2π√(L/g) 只取决于摆长 L 和重力加速度 g，与摆球质量无关。\n',
        '3. 回到课堂后，我们会在代码与仿真中直接对比大摆角下的非线性周期偏差。',
      ]
    case 'code':
      return [
        header,
        '1. 数值方法：这段循环采用欧拉-克罗默（半隐式欧拉）法——先用当前角度更新角速度 omega，再用更新后的角速度推进下一时刻摆角 theta。\n',
        '2. 为什么不用显式欧拉：半隐式更新具有辛保结构特性，长期迭代时总机械能只在真值附近微幅振荡而不会指数发散。\n',
        '3. 过零点测周期：通过检测 theta 从正变负的相邻时刻差乘以 2，即可直接读出非线性单摆的真实数值周期。',
      ]
    case 'sim':
      return [
        header,
        '1. 参数影响：增大摆长 L 会降低角频率 ω₀ = √(g/L)，周期按 √L 增长；例如摆长从 1m 增至 2.4m 时，周期从约 2.01s 增至约 3.11s。\n',
        '2. 阻尼与初角：阻尼系数控制速度成比例的能量耗散速率；当初始摆角超过 40° 后，sin θ < θ 使回复力弱于线性近似，实际摆动周期会略大于小角公式值。\n',
        '3. 你可以点「回到课堂」继续主课，本次答疑记录保留在独立子会话中，不会打乱主课时间线。',
      ]
    /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all CoursePane variants */
    default:
      return assertNever(context.pane)
  }
}
