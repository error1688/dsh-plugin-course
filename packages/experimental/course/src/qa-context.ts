/**
 * Pure Q&A circled-anchor context serializer shared by Host (`qa-fork.ts`) and
 * Client (`QaOverlay.tsx`), plus deterministic Mock answer streaming chunks.
 * Zero Node/DOM/Cordis dependencies.
 * @module @deepseek-ai/dsh-course/qa-context
 */

import { assertNever } from './assert-never.ts'
import { summarizeWidgetForQa } from './widget-protocol.ts'
import type {
  CodeFileState,
  CoursePane,
  MathStep,
  QaAnchor,
  SimParamValue,
  SimStageState,
  StageModule,
} from './types.ts'

/** Stage snapshot inputs consumed by {@link serializeQaAnchorContext}. */
export interface QaContextStageSnapshot {
  readonly mathSteps: readonly MathStep[]
  readonly highlightedMathStepId: string | null
  readonly codeFiles: Readonly<Record<string, CodeFileState>>
  readonly activeCodeFile: string | null
  readonly sim: SimStageState | null
  readonly simParams: Readonly<Record<string, SimParamValue>>
  readonly stageModules?: Readonly<Record<string, StageModule>> | undefined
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
  const beatLine = stage.beatId !== null ? `Beat: ${stage.beatId}` : 'Beat: not started'
  const narrationLine = stage.spokenScript ? `Narration: ${stage.spokenScript}` : undefined

  if (anchor.moduleId !== undefined && stage.stageModules !== undefined) {
    const mod = stage.stageModules[anchor.moduleId]
    if (mod !== undefined) {
      switch (mod.kind) {
        case 'canvas': {
          const block = anchor.refId === undefined
            ? mod.blocks.find(item => item.blockId === mod.highlightedBlockId)
            : mod.blocks.find(item => item.blockId === anchor.refId)
          const focusLabel = block?.title ?? block?.blockId ?? mod.title
          const excerptText = anchor.excerpt ?? block?.content ?? mod.markdown ?? mod.title
          const defaultQuestion = customQuestion?.trim()
            || `Explain "${focusLabel}" in "${mod.title}" in more detail.`
          const lines = [
            '[Course Q&A Context · Annotated Canvas]',
            beatLine,
            `Module: ${mod.title} (moduleId=${mod.moduleId})`,
            ...(block === undefined ? [] : [`Block: ${block.blockId} (${block.kind})`]),
            `Passage: ${excerptText}`,
            ...(block?.parallelContent ? [`Parallel note: ${block.parallelContent}`] : []),
            ...(narrationLine ? [narrationLine] : []),
            `Learner question: ${defaultQuestion}`,
          ]
          return {
            pane: anchor.pane,
            title: `${mod.title} · ${focusLabel}`,
            summary: excerptText.slice(0, 140),
            defaultQuestion,
            promptBlock: lines.join('\n'),
          }
        }
        case 'lab': {
          const filePath = anchor.refId ?? mod.activeFilePath ?? 'unknown-file'
          const file = mod.files[filePath]
          const rawLines = file ? file.content.replace(/\r\n/g, '\n').split('\n') : []
          const requestedLines = anchor.lines && anchor.lines.length > 0
            ? [...new Set(anchor.lines)].sort((a, b) => a - b)
            : (file?.highlightLines && file.highlightLines.length > 0 ? [...file.highlightLines] : [])
          const rangeLabel = requestedLines.length === 1
            ? `L${requestedLines[0]}`
            : requestedLines.length > 1
              ? `L${requestedLines[0]}-L${requestedLines[requestedLines.length - 1]}`
              : 'entire file'
          const snippet = rawLines.length > 0 && requestedLines.length > 0
            ? requestedLines.map(ln => `> ${ln} | ${rawLines[ln - 1] ?? ''}`)
            : (anchor.excerpt ? [`> ${anchor.excerpt}`] : [])
          const defaultQuestion = customQuestion?.trim()
            || `Explain ${filePath} (${rangeLabel}) in "${mod.title}".`
          const lines = [
            '[Course Q&A Context · Interactive Lab]',
            beatLine,
            `Module: ${mod.title} (moduleId=${mod.moduleId}, mode=${mod.mode})`,
            `File: ${filePath} (language=${file?.language ?? 'text'})`,
            `Lines: ${rangeLabel}`,
            ...(snippet.length > 0 ? ['Code snippet:', ...snippet] : []),
            ...(narrationLine ? [narrationLine] : []),
            `Learner question: ${defaultQuestion}`,
          ]
          return {
            pane: anchor.pane,
            title: `${filePath} · ${rangeLabel}`,
            summary: `${mod.title} (${filePath} ${rangeLabel})`,
            defaultQuestion,
            promptBlock: lines.join('\n'),
          }
        }
        case 'studio': {
          const params = Object.keys(stage.simParams).length > 0 ? stage.simParams : mod.sim.params
          const paramText = Object.entries(params).map(([k, v]) => `${k}=${String(v)}`).join(', ') || 'default parameters'
          const defaultQuestion = customQuestion?.trim()
            || `Explain what is happening in "${mod.title}" under (${paramText}).`
          const lines = [
            '[Course Q&A Context · Creative Studio]',
            beatLine,
            `Module: ${mod.title} (moduleId=${mod.moduleId}, renderer=${mod.sim.renderer})`,
            `Parameters: ${paramText}`,
            ...(anchor.excerpt ? [`Readouts / excerpt: ${anchor.excerpt}`] : []),
            ...(narrationLine ? [narrationLine] : []),
            `Learner question: ${defaultQuestion}`,
          ]
          return {
            pane: anchor.pane,
            title: `${mod.title} · snapshot`,
            summary: `${mod.title} | ${paramText}`,
            defaultQuestion,
            promptBlock: lines.join('\n'),
          }
        }
        case 'source': {
          const pageLabel = mod.page === undefined
            ? ''
            : mod.totalPages === undefined
              ? ` (page ${mod.page})`
              : ` (page ${mod.page}/${mod.totalPages})`
          const excerptText = anchor.excerpt ?? mod.excerpt ?? mod.caption ?? mod.uri
          const defaultQuestion = customQuestion?.trim()
            || `Explain this part of source "${mod.title}"${pageLabel}.`
          const lines = [
            '[Course Q&A Context · Grounded Source]',
            beatLine,
            `Source: ${mod.title}${pageLabel} (${mod.sourceKind}, uri=${mod.uri})`,
            ...(excerptText ? [`Excerpt: ${excerptText}`] : []),
            ...(narrationLine ? [narrationLine] : []),
            `Learner question: ${defaultQuestion}`,
          ]
          return {
            pane: anchor.pane,
            title: `${mod.title}${pageLabel}`,
            summary: excerptText.slice(0, 140),
            defaultQuestion,
            promptBlock: lines.join('\n'),
          }
        }
        case 'widget': {
          const widgetLines = summarizeWidgetForQa(mod.widgetType, mod.spec, anchor.refId)
          const defaultQuestion = customQuestion?.trim()
            || `Explain the "${mod.title}" interactive view.`
          const lines = [
            '[Course Q&A Context · Interactive Widget]',
            beatLine,
            `Widget: ${mod.title} (type=${mod.widgetType}, moduleId=${mod.moduleId})`,
            ...widgetLines,
            ...(anchor.excerpt ? [`Excerpt: ${anchor.excerpt}`] : []),
            ...(narrationLine ? [narrationLine] : []),
            `Learner question: ${defaultQuestion}`,
          ]
          return {
            pane: anchor.pane,
            title: mod.title,
            summary: anchor.excerpt ?? mod.title,
            defaultQuestion,
            promptBlock: lines.join('\n'),
          }
        }
      }
    }
  }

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
        ? `Derived from: ${step.derivedFrom.join(', ')}`
        : undefined
      const defaultQuestion = customQuestion?.trim() || `Explain how step "${label}" works and why it follows.`
      const lines = [
        '[Course Q&A Context · Math Board]',
        beatLine,
        `Step ID: ${stepId}`,
        `Step label: ${label}`,
        `LaTeX: ${latex}`,
        ...(derived ? [derived] : []),
        ...(narrationLine ? [narrationLine] : []),
        `Learner question: ${defaultQuestion}`,
      ]
      return {
        pane: 'math',
        title: `${stepId} · ${label}`,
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
      let rangeLabel = 'entire file'
      if (requestedLines.length === 1) {
        rangeLabel = `L${requestedLines[0]}`
      } else if (requestedLines.length > 1) {
        rangeLabel = `L${requestedLines[0]}-L${requestedLines[requestedLines.length - 1]}`
      }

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
        || `Explain what ${filePath} (${rangeLabel}) does and why it is written this way.`
      const outputLine = file?.runOutput
        ? `Last run output (exit=${file.runOutput.exit_code}): ${file.runOutput.stdout.trim() || file.runOutput.stderr.trim()}`
        : undefined
      const lines = [
        '[Course Q&A Context · Code Stage]',
        beatLine,
        `File: ${filePath} (language=${file?.language ?? 'text'}, revision=r${file?.revision ?? 0})`,
        `Line range: ${rangeLabel}`,
        ...(snippetLines.length > 0 ? ['Code snippet:', ...snippetLines] : []),
        ...(outputLine ? [outputLine] : []),
        ...(narrationLine ? [narrationLine] : []),
        `Learner question: ${defaultQuestion}`,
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
        }).join(', ')
        : 'default parameters'
      const defaultQuestion = customQuestion?.trim()
        || `Under the current parameters (${paramText}), explain what is happening in "${simTitle}" and why.`
      const lines = [
        '[Course Q&A Context · Interactive Stage]',
        beatLine,
        `View: ${simTitle} (simId=${simId}, renderer=${sim?.renderer ?? 'canvas'})`,
        `Parameters: ${paramText}`,
        ...(anchor.excerpt ? [`Readouts / excerpt: ${anchor.excerpt}`] : []),
        ...(narrationLine ? [narrationLine] : []),
        `Learner question: ${defaultQuestion}`,
      ]
      return {
        pane: 'sim',
        title: `${simTitle} · snapshot`,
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
