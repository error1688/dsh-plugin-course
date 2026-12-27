/**
 * Pure LuaLaTeX course handout generator (`ctexart` for Chinese/CJK and `article`
 * for Latin/fallback compilation, paired with `amsmath`, `txfonts`, TikZ, and PGFPlots).
 * Zero Node or DOM dependencies so Host and browser Client bundles share one exporter.
 * @module @deepseek-ai/dsh-course/latex-export
 */

import type { CourseStudyCard } from './export.ts'
import { extractCourseFlashcards } from './export.ts'
import type { AnnotatedBlock, CourseState, StageModuleKind } from './types.ts'
import {
  TIKZ_ALLOWED_LIBRARIES,
  parseMindmapSpec,
  parsePracticeCardsSpec,
  parseRoleplaySpec,
  parseTikzDiagramSpec,
  parseTimelineSpec,
  parseWhiteboardSpec,
} from './widget-protocol.ts'

/** Options controlling LuaLaTeX handout generation. */
export interface CourseLatexExportOptions {
  /** Optional BCP-47 language tag; auto-detects Chinese vs English from `CourseState` when omitted. */
  readonly language?: string | undefined
  /**
   * Document class strategy:
   * - `'auto'` (default): `ctexart` when CJK text is present or `language` is `zh`, else `article`.
   * - `'ctex'`: always emit `ctexart`.
   * - `'article'`: always emit `article` with `[T1]{fontenc}` for non-CJK Host fallback compilation.
   */
  readonly preambleMode?: 'auto' | 'ctex' | 'article' | undefined
  /** Optional persisted session flashcards merged into the review section. */
  readonly extraCards?: readonly CourseStudyCard[] | undefined
  /** Whether to include the numbered spoken transcript section (default `true`). */
  readonly includeTranscript?: boolean | undefined
}

interface LatexCopy {
  readonly isChinese: boolean
  readonly defaultTitle: string
  readonly pedagogyModeLabel: string
  readonly summaryHeading: string
  readonly outlineHeading: string
  readonly stageHeading: string
  readonly mathHeading: string
  readonly codeHeading: string
  readonly flashcardsHeading: string
  readonly transcriptHeading: string
  readonly equationsLabel: string
  readonly annotationsLabel: string
  readonly calloutFallbackTitle: string
  readonly translationFallback: string
  readonly outputLabel: string
  readonly answerLabel: string
  readonly derivedFromLabel: (refs: string) => string
  readonly sourceLabel: (kind: string) => string
  readonly pageLabel: (page: number, total?: number) => string
  readonly imageOmitted: (alt: string) => string
  readonly deckLabel: (title: string, count: number) => string
  readonly widgetFallback: (widgetType: string) => string
  readonly moduleKindLabel: (kind: StageModuleKind) => string
  readonly speakerLabel: (speaker: string) => string
  readonly pedagogyModeValueLabel: (mode: string) => string
  readonly emptyCourseNote: string
  readonly objectivesLabel: string
  readonly phrasebookLabel: string
  readonly dialogueLabel: string
  readonly rolesLabel: string
}

const LATEX_COPY_ZH: LatexCopy = {
  isChinese: true,
  defaultTitle: '互动课程讲义',
  pedagogyModeLabel: '教学模式',
  summaryHeading: '课程总结',
  outlineHeading: '课程大纲',
  stageHeading: '课堂板书与资料',
  mathHeading: '公式推导',
  codeHeading: '代码实验',
  flashcardsHeading: '复习闪卡与自测',
  transcriptHeading: '课程逐字稿',
  equationsLabel: '图示方程',
  annotationsLabel: '坐标与要点标注',
  calloutFallbackTitle: '要点提示',
  translationFallback: '译文',
  outputLabel: '运行输出',
  answerLabel: '参考答案',
  derivedFromLabel: refs => `由 ${refs} 推导`,
  sourceLabel: (kind) => {
    if (kind === 'document') return '文档资料'
    if (kind === 'image') return '图片资料'
    if (kind === 'web') return '网页资料'
    return kind
  },
  pageLabel: (page, total) => (total !== undefined ? `第 ${page} / ${total} 页` : `第 ${page} 页`),
  imageOmitted: alt => (alt.length > 0 ? `[图片略：${alt}]` : '[外部图片略]'),
  deckLabel: (title, count) => `牌组：${title}（${count} 张）`,
  widgetFallback: widgetType => `互动组件：${widgetType}`,
  moduleKindLabel: (kind) => {
    switch (kind) {
      case 'canvas': return '板书'
      case 'lab': return '实验'
      case 'studio': return '互动演示'
      case 'source': return '资料'
      case 'widget': return '互动组件'
    }
  },
  speakerLabel: (speaker) => {
    switch (speaker) {
      case 'host': return '主讲'
      case 'cohost': return '搭档'
      case 'character_a': return '角色 A'
      case 'character_b': return '角色 B'
      default: return speaker
    }
  },
  pedagogyModeValueLabel: (mode) => {
    switch (mode) {
      case 'lecture': return '精讲模式'
      case 'socratic': return '苏格拉底追问'
      case 'workshop': return '动手实战'
      case 'feynman': return '费曼复述'
      case 'roleplay': return '情景角色扮演'
      case 'podcast': return '双人播客'
      case 'deep_read': return '文本精读'
      case 'drill': return '刷题特训'
      default: return mode
    }
  },
  emptyCourseNote: '本课程暂无已记录的讲义内容。',
  objectivesLabel: '交际目标',
  phrasebookLabel: '常用表达',
  dialogueLabel: '情景对话',
  rolesLabel: '角色设定',
}

const LATEX_COPY_EN: LatexCopy = {
  isChinese: false,
  defaultTitle: 'Interactive Course Handout',
  pedagogyModeLabel: 'Pedagogy mode',
  summaryHeading: 'Summary',
  outlineHeading: 'Outline',
  stageHeading: 'Stage Notes & Materials',
  mathHeading: 'Math Derivations',
  codeHeading: 'Code Stage',
  flashcardsHeading: 'Review Flashcards & Checkpoints',
  transcriptHeading: 'Spoken Transcript',
  equationsLabel: 'Plotted equations',
  annotationsLabel: 'Coordinates and callouts',
  calloutFallbackTitle: 'Key note',
  translationFallback: 'Translation',
  outputLabel: 'Output',
  answerLabel: 'Answer',
  derivedFromLabel: refs => `derived from ${refs}`,
  sourceLabel: kind => `Source (${kind})`,
  pageLabel: (page, total) => (total !== undefined ? `Page ${page} / ${total}` : `Page ${page}`),
  imageOmitted: alt => (alt.length > 0 ? `[Image omitted: ${alt}]` : '[External image omitted]'),
  deckLabel: (title, count) => `Deck: ${title} (${count} ${count === 1 ? 'card' : 'cards'})`,
  widgetFallback: widgetType => `Interactive widget: ${widgetType}`,
  moduleKindLabel: kind => kind,
  speakerLabel: speaker => speaker,
  pedagogyModeValueLabel: (mode) => {
    switch (mode) {
      case 'lecture': return 'Guided lecture'
      case 'socratic': return 'Socratic'
      case 'workshop': return 'Hands-on workshop'
      case 'feynman': return 'Feynman teach-back'
      case 'roleplay': return 'Roleplay theater'
      case 'podcast': return 'Dual-host podcast'
      case 'deep_read': return 'Close reading'
      case 'drill': return 'Exam drill'
      default: return mode
    }
  },
  emptyCourseNote: 'No course content has been recorded yet.',
  objectivesLabel: 'Objectives',
  phrasebookLabel: 'Phrasebook',
  dialogueLabel: 'Dialogue',
  rolesLabel: 'Roles',
}

const CJK_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/

const LATEX_SPECIAL_RE = /[\\{}$&#_%~^\u00b7\u2014\u2013\u2026\u2022\u00d7\u00f7\u00b1\u2264\u2265\u2260\u2248\u2192\u2190\u2194]/g
const LATEX_SPECIAL_MAP: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '$': '\\$',
  '&': '\\&',
  '#': '\\#',
  '_': '\\_',
  '%': '\\%',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
  '\u00b7': '$\\cdot$',
  '\u2014': '---',
  '\u2013': '--',
  '\u2026': '\\ldots{}',
  '\u2022': '\\textbullet{}',
  '\u00d7': '$\\times$',
  '\u00f7': '$\\div$',
  '\u00b1': '$\\pm$',
  '\u2264': '$\\le$',
  '\u2265': '$\\ge$',
  '\u2260': '$\\ne$',
  '\u2248': '$\\approx$',
  '\u2192': '$\\rightarrow$',
  '\u2190': '$\\leftarrow$',
  '\u2194': '$\\leftrightarrow$',
}

const DEFAULT_TIKZ_LIBRARIES: readonly string[] = [
  'arrows.meta',
  'calc',
  'angles',
  'quotes',
  'positioning',
]
const ALLOWED_TIKZ_LIBRARY_SET: ReadonlySet<string> = new Set(TIKZ_ALLOWED_LIBRARIES)

const PGFPLOTS_CONTENT_RE = /\\(?:begin\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis)\}|addplot(?![a-zA-Z]))/

const FORBIDDEN_TEX_PRIMITIVE_RE = new RegExp([
  '\\\\(?:directlua|latelua|luaexec|luadirect|luafunction|luadef|luabytecode|luacode',
  '|write18|write|immediate|openin|openout|read|readline|newwrite|newread',
  '|input|include|@@input|catcode|csname|scantokens|special',
  '|pdfobj|pdffilemoddate|pdfmdfivesum|ShellEscape',
  '|documentclass|usepackage|RequirePackage)(?![a-zA-Z@])',
  '|\\\\(?:begin|end)\\s*\\{\\s*document\\s*\\}',
  '|\\^\\^',
].join(''), 'i')

const LISTINGS_LANGUAGE_MAP: Readonly<Record<string, string>> = {
  python: 'Python',
  py: 'Python',
  c: 'C',
  cpp: 'C++',
  'c++': 'C++',
  cc: 'C++',
  java: 'Java',
  sql: 'SQL',
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  html: 'HTML',
  xml: 'XML',
  tex: '[LaTeX]TeX',
  latex: '[LaTeX]TeX',
  lua: '[5.0]Lua',
  matlab: 'Matlab',
  r: 'R',
  pascal: 'Pascal',
  perl: 'Perl',
  ruby: 'Ruby',
  php: 'PHP',
  fortran: 'Fortran',
}

const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/
const MINDMAP_MAX_DIAGRAM_NODES = 12
const TIMELINE_MAX_DIAGRAM_EVENTS = 8

/**
 * Safely escape LaTeX special characters and common typographic Unicode symbols in plain text.
 * Uses a single pass so emitted LaTeX macros such as `$\cdot$` and `\ldots{}` are never double-escaped.
 * @param text - unescaped plain text string.
 * @returns LaTeX-safe text string compatible with both `T1` (`article`) and `TU` (`ctexart`).
 */
export function escapeLatexText(text: string): string {
  return text.replace(LATEX_SPECIAL_RE, ch => LATEX_SPECIAL_MAP[ch] ?? ch)
}

function formatBlockHeading(escapedTitle: string): string {
  return `\\par\\smallskip\\noindent\\textbf{${escapedTitle}}\\par\\nopagebreak\\smallskip`
}

function stripLatexLineComment(line: string): string {
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\' && i + 1 < line.length) {
      i += 1
      continue
    }
    if (line[i] === '%') return line.slice(0, i)
  }
  return line
}

function sanitizeTikzSource(rawCode: string): string {
  const lines = rawCode.replace(/\r\n/g, '\n').split('\n')
  const sanitized = lines.map((line) => {
    const active = stripLatexLineComment(line)
    if (FORBIDDEN_TEX_PRIMITIVE_RE.test(active)) {
      return '% [sanitized unsafe TeX primitive omitted]'
    }
    return line
  })
  const joined = sanitized.join('\n').trim()
  if (joined.length === 0) return '\\begin{tikzpicture}\n\\end{tikzpicture}'
  const hasBegin = /\\begin\s*\{\s*tikzpicture\s*\}/.test(joined)
  const hasEnd = /\\end\s*\{\s*tikzpicture\s*\}/.test(joined)
  if (!hasBegin) {
    return `\\begin{tikzpicture}\n${joined}\n\\end{tikzpicture}`
  }
  if (!hasEnd) {
    return `${joined}\n\\end{tikzpicture}`
  }
  return joined
}

function sanitizeLstlistingBody(code: string): string {
  return code
    .replace(/\r\n/g, '\n')
    .replace(/\\end(\s*)\{lstlisting\}/gi, '\\end $1{lstlisting}')
}

function resolveListingsOption(language: string | undefined): string {
  if (language === undefined) return ''
  const mapped = LISTINGS_LANGUAGE_MAP[language.trim().toLowerCase()]
  return mapped === undefined ? '' : `[language=${mapped}]`
}

function unwrapMathDelimiters(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
    return trimmed.slice(2, -2).trim()
  }
  if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]') && trimmed.length > 4) {
    return trimmed.slice(2, -2).trim()
  }
  if (trimmed.startsWith('\\(') && trimmed.endsWith('\\)') && trimmed.length > 4) {
    return trimmed.slice(2, -2).trim()
  }
  if (trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.length > 2) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function sanitizeLabelId(rawId: string, used: Set<string>): string {
  const base = rawId.replace(/[^a-zA-Z0-9_:-]+/g, '-').replace(/^-+|-+$/g, '') || 'step'
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${base}-${suffix}`
    suffix += 1
  }
  used.add(candidate)
  return candidate
}

function truncateCodePoints(text: string, maxChars: number): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim())
  if (chars.length <= maxChars) return chars.join('')
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}...`
}

function findInlineDollarEnd(raw: string, start: number): number {
  let end = start + 1
  while (end < raw.length) {
    if (raw[end] === '\\' && end + 1 < raw.length) {
      end += 2
      continue
    }
    if (raw[end] === '$') {
      const prev = raw[end - 1] ?? ' '
      const next = raw[end + 1]
      if (!/\s/.test(prev) && (next === undefined || !/[0-9a-zA-Z]/.test(next))) {
        const inner = raw.slice(start + 1, end)
        const looksCurrency = /^\d+(?:[.,]\d+)?$/.test(inner) && !/[\\^_{}]/.test(inner)
        if (!looksCurrency) return end
      }
      return -1
    }
    if (raw[end] === '\n') return -1
    end += 1
  }
  return -1
}

function findClosingDelimiter(raw: string, start: number, close: string): number {
  let i = start
  while (i < raw.length) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      if (raw.startsWith(close, i)) return i
      i += 2
      continue
    }
    if (raw.startsWith(close, i)) return i
    i += 1
  }
  return -1
}

function convertInlineMarkdownToLatex(raw: string, copy: LatexCopy = LATEX_COPY_EN): string {
  const parts: string[] = []
  let i = 0
  while (i < raw.length) {
    const cur = raw[i]
    if (cur === undefined) break

    // Inline code takes priority so `$` and formatting stay literal.
    if (cur === '`') {
      const end = raw.indexOf('`', i + 1)
      if (end > i + 1) {
        parts.push(`\\texttt{${escapeLatexText(raw.slice(i + 1, end))}}`)
        i = end + 1
        continue
      }
    }

    // Escaped dollar literal stays `\$`.
    if (cur === '\\' && raw[i + 1] === '$') {
      parts.push('\\$')
      i += 2
      continue
    }

    // Display math `$$...$$`, `\[...\]`, and inline math `\(...\)` stay untouched.
    if (cur === '$' && raw[i + 1] === '$') {
      const end = raw.indexOf('$$', i + 2)
      if (end > i + 2) {
        parts.push(raw.slice(i, end + 2))
        i = end + 2
        continue
      }
    }
    if (cur === '\\' && raw[i + 1] === '[') {
      const end = findClosingDelimiter(raw, i + 2, '\\]')
      if (end > i + 2) {
        parts.push(raw.slice(i, end + 2))
        i = end + 2
        continue
      }
    }
    if (cur === '\\' && raw[i + 1] === '(') {
      const end = findClosingDelimiter(raw, i + 2, '\\)')
      if (end > i + 2) {
        parts.push(raw.slice(i, end + 2))
        i = end + 2
        continue
      }
    }

    // Inline math `$...$` stays untouched (currency tokens fall through to escaping).
    if (cur === '$' && i + 1 < raw.length && !/\s/.test(raw[i + 1] ?? ' ')) {
      const found = findInlineDollarEnd(raw, i)
      if (found > i + 1) {
        parts.push(raw.slice(i, found + 1))
        i = found + 1
        continue
      }
    }

    // Images are converted to safe text notes; never emit `\includegraphics`.
    if (cur === '!' && raw[i + 1] === '[') {
      const closeBracket = raw.indexOf(']', i + 2)
      if (closeBracket > i + 1 && raw[closeBracket + 1] === '(') {
        const closeParen = raw.indexOf(')', closeBracket + 2)
        if (closeParen > closeBracket + 2) {
          const alt = raw.slice(i + 2, closeBracket).trim()
          parts.push(escapeLatexText(copy.imageOmitted(alt)))
          i = closeParen + 1
          continue
        }
      }
    }

    // Markdown links `[label](url)` emit the formatted label without unsafe URL injection.
    if (cur === '[') {
      const closeBracket = raw.indexOf(']', i + 1)
      if (closeBracket > i + 1 && raw[closeBracket + 1] === '(') {
        const closeParen = raw.indexOf(')', closeBracket + 2)
        if (closeParen > closeBracket + 2) {
          const label = raw.slice(i + 1, closeBracket)
          parts.push(convertInlineMarkdownToLatex(label, copy))
          i = closeParen + 1
          continue
        }
      }
    }

    // Bold `**...**` and italic `*...*`.
    if (cur === '*' && raw[i + 1] === '*') {
      const end = raw.indexOf('**', i + 2)
      if (end > i + 2) {
        parts.push(`\\textbf{${convertInlineMarkdownToLatex(raw.slice(i + 2, end), copy)}}`)
        i = end + 2
        continue
      }
    }
    if (cur === '*' && i + 1 < raw.length && !/\s/.test(raw[i + 1] ?? ' ')) {
      const end = raw.indexOf('*', i + 1)
      if (end > i + 1) {
        parts.push(`\\emph{${convertInlineMarkdownToLatex(raw.slice(i + 1, end), copy)}}`)
        i = end + 1
        continue
      }
    }

    parts.push(escapeLatexText(cur))
    i += 1
  }
  return parts.join('')
}

function splitGfmTableRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1)
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|'
      i += 1
      continue
    }
    if (ch === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += ch ?? ''
  }
  cells.push(current.trim())
  return cells
}

function parseTableAlignments(separatorLine: string): string[] {
  return splitGfmTableRow(separatorLine).map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'c'
    if (right) return 'r'
    return 'l'
  })
}

function isBulletLine(line: string): boolean {
  return /^\s*[-*+]\s+/.test(line)
}

function isNumberedLine(line: string): boolean {
  return /^\s*\d+[.)]\s+/.test(line)
}

function isTableStart(lines: readonly string[], index: number): boolean {
  const header = lines[index]
  const sep = lines[index + 1]
  if (header === undefined || sep === undefined) return false
  return header.includes('|') && sep.includes('|') && TABLE_SEP_RE.test(sep)
}

function convertMarkdownBlocks(markdown: string, copy: LatexCopy): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (line === undefined) break
    const trimmed = line.trim()

    if (trimmed.length === 0) {
      i += 1
      continue
    }

    // Fenced code blocks.
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().split(/\s+/)[0]
      const codeLines: string[] = []
      i += 1
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined || curLine.trim().startsWith('```')) break
        codeLines.push(curLine)
        i += 1
      }
      i += 1
      const langOpt = resolveListingsOption(lang)
      const body = sanitizeLstlistingBody(codeLines.join('\n'))
      if (blocks.at(-1)?.startsWith('\\paragraph*{')) {
        blocks[blocks.length - 1] = `${blocks[blocks.length - 1]}\\mbox{}\\par`
      }
      blocks.push(`\\begin{lstlisting}${langOpt}\n${body}\n\\end{lstlisting}`)
      continue
    }

    // Multi-line display math blocks (`$$...$$` or `\[...\]`).
    if (trimmed.startsWith('$$') && !(trimmed.length > 4 && trimmed.endsWith('$$'))) {
      const mathLines: string[] = [line]
      i += 1
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined) break
        mathLines.push(curLine)
        i += 1
        if (curLine.trim().endsWith('$$')) break
      }
      blocks.push(mathLines.join('\n'))
      continue
    }
    if (trimmed.startsWith('\\[') && !trimmed.includes('\\]')) {
      const mathLines: string[] = [line]
      i += 1
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined) break
        mathLines.push(curLine)
        i += 1
        if (curLine.includes('\\]')) break
      }
      blocks.push(mathLines.join('\n'))
      continue
    }

    // Headings (`#`..`####`).
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    const hashes = headingMatch?.[1]
    const headingText = headingMatch?.[2]
    if (hashes !== undefined && headingText !== undefined) {
      const cmd = hashes.length === 1 ? 'subsection*' : hashes.length === 2 ? 'subsubsection*' : 'paragraph*'
      blocks.push(`\\${cmd}{${convertInlineMarkdownToLatex(headingText, copy)}}`)
      i += 1
      continue
    }

    // GFM tables using `booktabs`.
    if (isTableStart(lines, i)) {
      const headerCells = splitGfmTableRow(line)
      const alignments = parseTableAlignments(lines[i + 1] ?? '')
      const colCount = headerCells.length
      const colSpec = Array.from({ length: colCount }, (_, idx) => alignments[idx] ?? 'l').join('')
      const formatRow = (cells: readonly string[], bold: boolean): string =>
        Array.from({ length: colCount }, (_, idx) => {
          const rendered = convertInlineMarkdownToLatex(cells[idx] ?? '', copy)
          return bold ? `\\textbf{${rendered}}` : rendered
        }).join(' & ') + ' \\\\'

      const rows: string[] = [
        '\\begin{center}',
        `\\begin{tabular}{${colSpec}}`,
        '\\toprule',
        formatRow(headerCells, true),
        '\\midrule',
      ]
      i += 2
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined || curLine.trim().length === 0 || !curLine.includes('|')) break
        rows.push(formatRow(splitGfmTableRow(curLine), false))
        i += 1
      }
      rows.push('\\bottomrule', '\\end{tabular}', '\\end{center}')
      blocks.push(rows.join('\n'))
      continue
    }

    // Bullet lists.
    if (isBulletLine(line)) {
      const items: string[] = []
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined || !isBulletLine(curLine)) break
        const itemText = curLine.replace(/^\s*[-*+]\s+/, '')
        items.push(`\\item ${convertInlineMarkdownToLatex(itemText, copy)}`)
        i += 1
      }
      blocks.push(`\\begin{itemize}\n${items.join('\n')}\n\\end{itemize}`)
      continue
    }

    // Numbered lists.
    if (isNumberedLine(line)) {
      const items: string[] = []
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined || !isNumberedLine(curLine)) break
        const itemText = curLine.replace(/^\s*\d+[.)]\s+/, '')
        items.push(`\\item ${convertInlineMarkdownToLatex(itemText, copy)}`)
        i += 1
      }
      blocks.push(`\\begin{enumerate}\n${items.join('\n')}\n\\end{enumerate}`)
      continue
    }

    // Blockquotes.
    if (line.trimStart().startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined || !curLine.trimStart().startsWith('>')) break
        quoteLines.push(curLine.trimStart().replace(/^>\s?/, ''))
        i += 1
      }
      const inner = convertMarkdownBlocks(quoteLines.join('\n'), copy)
      blocks.push(`\\begin{quote}\n${inner}\n\\end{quote}`)
      continue
    }

    // Paragraph lines.
    const paraLines: string[] = []
    while (i < lines.length) {
      const curLine = lines[i]
      if (curLine === undefined) break
      const curTrim = curLine.trim()
      if (
        curTrim.length === 0
        || curTrim.startsWith('```')
        || (curTrim.startsWith('$$') && !(curTrim.length > 4 && curTrim.endsWith('$$')))
        || (curTrim.startsWith('\\[') && !curTrim.includes('\\]'))
        || /^#{1,6}\s+/.test(curTrim)
        || isTableStart(lines, i)
        || isBulletLine(curLine)
        || isNumberedLine(curLine)
        || curLine.trimStart().startsWith('>')
      ) {
        break
      }
      paraLines.push(convertInlineMarkdownToLatex(curTrim, copy))
      i += 1
    }
    blocks.push(paraLines.join('\n'))
  }

  return blocks.join('\n\n')
}

/**
 * Convert Markdown content into safe LaTeX while preserving `$...$`, `$$...$$`,
 * `\(...\)`, and `\[...\]` math expressions untouched and escaping specials outside math.
 * @param markdown - Markdown source text.
 * @returns LaTeX fragment suitable for inclusion inside a document body.
 */
export function convertMarkdownToLatex(markdown: string): string {
  const copy = CJK_RE.test(markdown) ? LATEX_COPY_ZH : LATEX_COPY_EN
  return convertMarkdownBlocks(markdown, copy)
}

function collectCourseTextForCjkDetection(state: CourseState, extraCards?: readonly CourseStudyCard[]): string {
  const chunks: string[] = [
    state.outline?.title ?? '',
    state.planningTopic ?? '',
    state.lastSummary ?? '',
  ]
  for (const ch of state.outline?.chapters ?? state.planningChapters ?? []) {
    chunks.push(ch.title, ch.summary ?? '')
  }
  if (state.stage !== undefined) {
    for (const modId of state.stage.moduleOrder) {
      const mod = state.stage.modules[modId]
      if (mod === undefined) continue
      chunks.push(mod.title)
      if (mod.kind === 'canvas') {
        chunks.push(mod.markdown ?? '')
        for (const blk of mod.blocks) {
          chunks.push(blk.title ?? '', blk.content, blk.parallelContent ?? '')
          for (const ann of blk.annotations ?? []) chunks.push(ann.term, ann.note)
        }
      } else if (mod.kind === 'source') {
        chunks.push(mod.excerpt ?? '', mod.caption ?? '')
      } else if (mod.kind === 'widget') {
        if (mod.widgetType === 'tikz_diagram') {
          const td = parseTikzDiagramSpec(mod.spec)
          chunks.push(td.tikzCode, td.caption ?? '')
          for (const ann of td.annotations) chunks.push(ann.label, ann.note ?? '')
        } else if (mod.widgetType === 'mindmap') {
          for (const n of parseMindmapSpec(mod.spec).nodes) chunks.push(n.label, n.summary ?? '')
        } else if (mod.widgetType === 'timeline') {
          for (const ev of parseTimelineSpec(mod.spec).events) chunks.push(ev.date, ev.title, ev.summary)
        } else if (mod.widgetType === 'roleplay_stage') {
          const rp = parseRoleplaySpec(mod.spec)
          chunks.push(rp.sceneTitle, rp.setting)
          for (const turn of rp.turns) chunks.push(turn.text, turn.translation ?? '')
        }
      }
    }
  }
  for (const step of state.math.steps) chunks.push(step.label ?? '', step.latex)
  for (const beat of state.beats) chunks.push(beat.spokenScript)
  for (const card of extraCards ?? []) chunks.push(card.front, card.back)
  return chunks.join('\n')
}

function collectTikzRequirements(state: CourseState): {
  readonly usePgfplots: boolean
  readonly libraries: readonly string[]
} {
  const libs = new Set<string>(DEFAULT_TIKZ_LIBRARIES)
  let usePgfplots = false
  if (state.stage !== undefined) {
    for (const modId of state.stage.moduleOrder) {
      const mod = state.stage.modules[modId]
      if (mod?.kind !== 'widget' || mod.widgetType !== 'tikz_diagram') continue
      const spec = parseTikzDiagramSpec(mod.spec)
      if (spec.usePgfplots || PGFPLOTS_CONTENT_RE.test(spec.tikzCode)) {
        usePgfplots = true
      }
      for (const lib of spec.libraries) {
        if (ALLOWED_TIKZ_LIBRARY_SET.has(lib)) libs.add(lib)
      }
    }
  }
  return { usePgfplots, libraries: [...libs] }
}

function buildMindmapTikzFigure(
  spec: ReturnType<typeof parseMindmapSpec>,
  title: string,
  copy: LatexCopy,
): string {
  const nodes = spec.nodes.slice(0, MINDMAP_MAX_DIAGRAM_NODES)
  if (nodes.length === 0) return ''
  const includedIds = new Set(nodes.map(n => n.id))
  const root = nodes.find(n => n.id === spec.rootId) ?? nodes[0]
  if (root === undefined) return ''

  const childrenMap = new Map<string, typeof nodes>()
  for (const node of nodes) {
    if (node.id === root.id) continue
    const pid = node.parentId !== null && node.parentId !== undefined && includedIds.has(node.parentId)
      ? node.parentId
      : root.id
    const bucket = childrenMap.get(pid) ?? []
    childrenMap.set(pid, [...bucket, node])
  }

  const coords = new Map<string, readonly [number, number]>()
  const nodeName = new Map<string, string>()
  nodes.forEach((n, idx) => { nodeName.set(n.id, `mm${idx}`) })

  if (spec.layout === 'radial') {
    coords.set(root.id, [0, 0])
    const level1 = childrenMap.get(root.id) ?? []
    level1.forEach((child, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, level1.length)
      coords.set(child.id, [Math.cos(angle) * 3.8, Math.sin(angle) * 2.5])
      const grand = childrenMap.get(child.id) ?? []
      grand.forEach((g, gIdx) => {
        const spread = grand.length === 1 ? 0 : (gIdx - (grand.length - 1) / 2) * 0.45
        coords.set(g.id, [Math.cos(angle + spread) * 6.2, Math.sin(angle + spread) * 4.2])
      })
    })
  } else if (spec.layout === 'tree-down') {
    coords.set(root.id, [0, 0])
    const level1 = childrenMap.get(root.id) ?? []
    const stepX = level1.length <= 1 ? 0 : 12 / (level1.length - 1)
    level1.forEach((child, idx) => {
      const x = level1.length <= 1 ? 0 : -6 + idx * stepX
      coords.set(child.id, [x, -2.1])
      const grand = childrenMap.get(child.id) ?? []
      const gStep = grand.length <= 1 ? 0 : Math.min(2.6, 4.2 / (grand.length - 1))
      grand.forEach((g, gIdx) => {
        const gx = x + (grand.length <= 1 ? 0 : -((grand.length - 1) * gStep) / 2 + gIdx * gStep)
        coords.set(g.id, [gx, -4.1])
      })
    })
  } else {
    // Default `tree-right`.
    coords.set(root.id, [0, 0])
    const level1 = childrenMap.get(root.id) ?? []
    const stepY = level1.length <= 1 ? 0 : Math.min(2.0, 6.4 / (level1.length - 1))
    level1.forEach((child, idx) => {
      const y = level1.length <= 1 ? 0 : ((level1.length - 1) * stepY) / 2 - idx * stepY
      coords.set(child.id, [4.3, y])
      const grand = childrenMap.get(child.id) ?? []
      const gStep = grand.length <= 1 ? 0 : Math.min(1.15, 2.4 / (grand.length - 1))
      grand.forEach((g, gIdx) => {
        const gy = y + (grand.length <= 1 ? 0 : ((grand.length - 1) * gStep) / 2 - gIdx * gStep)
        coords.set(g.id, [8.6, gy])
      })
    })
  }

  // Place any deeper nodes deterministically so every node has coordinates.
  nodes.forEach((n, idx) => {
    if (!coords.has(n.id)) coords.set(n.id, [4.3, -3.5 - (idx % 3) * 1.1])
  })

  const drawLines: string[] = [
    '\\begin{figure}[htbp]',
    '\\centering',
    '\\begin{tikzpicture}[',
    '  scale=0.92, transform shape,',
    '  mmroot/.style={draw=dshAccent, fill=dshSurface, rounded corners=4pt, thick, align=center, text width=2.8cm, inner sep=5pt, font=\\small\\bfseries},',
    '  mmnode/.style={draw=dshBorder, fill=white, rounded corners=3pt, align=center, text width=2.6cm, inner sep=4pt, font=\\footnotesize},',
    '  mmedge/.style={-Stealth, draw=dshMuted, semithick}',
    ']',
  ]
  for (const node of nodes) {
    const pos = coords.get(node.id) ?? [0, 0]
    const name = nodeName.get(node.id) ?? 'mm0'
    const style = node.id === root.id ? 'mmroot' : 'mmnode'
    const label = escapeLatexText(truncateCodePoints(node.label, 24))
    drawLines.push(`  \\node[${style}] (${name}) at (${pos[0].toFixed(2)},${pos[1].toFixed(2)}) {${label}};`)
  }
  for (const [parentId, children] of childrenMap.entries()) {
    const pName = nodeName.get(parentId)
    if (pName === undefined) continue
    for (const child of children) {
      const cName = nodeName.get(child.id)
      if (cName === undefined) continue
      drawLines.push(`  \\draw[mmedge] (${pName}) -- (${cName});`)
    }
  }
  for (const edge of spec.edges) {
    const fromName = nodeName.get(edge.from)
    const toName = nodeName.get(edge.to)
    if (fromName === undefined || toName === undefined) continue
    const dashOpt = edge.dashed ? ', dashed' : ''
    const edgeLabel = edge.label ? ` node[midway, above, font=\\scriptsize] {${escapeLatexText(truncateCodePoints(edge.label, 16))}}` : ''
    drawLines.push(`  \\draw[mmedge${dashOpt}] (${fromName}) --${edgeLabel} (${toName});`)
  }
  drawLines.push(
    '\\end{tikzpicture}',
    `\\caption{${convertInlineMarkdownToLatex(title, copy)}}`,
    '\\end{figure}',
  )
  return drawLines.join('\n')
}

function buildTimelineTikzFigure(
  spec: ReturnType<typeof parseTimelineSpec>,
  title: string,
  copy: LatexCopy,
): string {
  const events = spec.events.slice(0, TIMELINE_MAX_DIAGRAM_EVENTS)
  if (events.length === 0) return ''
  const axisWidth = 13.0
  const lines: string[] = [
    '\\begin{figure}[htbp]',
    '\\centering',
    '\\begin{tikzpicture}[',
    '  tlpoint/.style={circle, fill=dshAccent, inner sep=2.2pt},',
    '  tldate/.style={font=\\scriptsize\\bfseries, color=dshAccent},',
    '  tltitle/.style={font=\\scriptsize, align=center, text width=2.4cm}',
    ']',
    `  \\draw[-Stealth, thick, color=dshMuted] (0,0) -- (${(axisWidth + 0.6).toFixed(2)},0);`,
  ]
  events.forEach((ev, idx) => {
    const x = events.length === 1 ? axisWidth / 2 : (idx * axisWidth) / (events.length - 1)
    const above = idx % 2 === 0
    const stemY = above ? 0.8 : -0.8
    const dateAnchor = above ? 'south' : 'north'
    const titleY = above ? 1.35 : -1.35
    const safeDate = escapeLatexText(truncateCodePoints(ev.date, 16))
    const safeTitle = escapeLatexText(truncateCodePoints(ev.title, 20))
    lines.push(
      `  \\node[tlpoint] (tl${idx}) at (${x.toFixed(2)},0) {};`,
      `  \\draw[draw=dshBorder, semithick] (${x.toFixed(2)},0) -- (${x.toFixed(2)},${stemY.toFixed(2)});`,
      `  \\node[tldate, anchor=${dateAnchor}] at (${x.toFixed(2)},${stemY.toFixed(2)}) {${safeDate}};`,
      `  \\node[tltitle, anchor=${dateAnchor}] at (${x.toFixed(2)},${titleY.toFixed(2)}) {${safeTitle}};`,
    )
  })
  lines.push(
    '\\end{tikzpicture}',
    `\\caption{${convertInlineMarkdownToLatex(title, copy)}}`,
    '\\end{figure}',
  )
  return lines.join('\n')
}

function renderCanvasBlock(block: AnnotatedBlock, copy: LatexCopy): string {
  const parts: string[] = []
  if (block.kind === 'heading') {
    const text = block.title ?? block.content
    parts.push(`\\subsubsection*{${convertInlineMarkdownToLatex(text, copy)}}`)
  } else if (block.kind === 'callout') {
    const boxTitle = convertInlineMarkdownToLatex(block.title ?? copy.calloutFallbackTitle, copy)
    parts.push(`\\dshcallout{${boxTitle}}{${convertMarkdownBlocks(block.content, copy)}}`)
  } else if (block.kind === 'quote') {
    if (block.title) parts.push(`\\subsubsection*{${convertInlineMarkdownToLatex(block.title, copy)}}`)
    parts.push(`\\begin{quote}\n${convertMarkdownBlocks(block.content, copy)}\n\\end{quote}`)
  } else if (block.kind === 'comparison' && block.parallelContent !== undefined && block.parallelContent.trim().length > 0) {
    const leftHead = block.title ? `\\textbf{${convertInlineMarkdownToLatex(block.title, copy)}}\\par\\smallskip\n` : ''
    const rightHead = `\\textbf{${convertInlineMarkdownToLatex(block.parallelLabel ?? copy.translationFallback, copy)}}\\par\\smallskip\n`
    parts.push([
      '\\par\\medskip\\noindent',
      '\\begin{minipage}[t]{0.47\\textwidth}',
      `${leftHead}${convertMarkdownBlocks(block.content, copy)}`,
      '\\end{minipage}\\hfill',
      '\\begin{minipage}[t]{0.47\\textwidth}',
      `${rightHead}${convertMarkdownBlocks(block.parallelContent, copy)}`,
      '\\end{minipage}\\par\\medskip',
    ].join('\n'))
  } else {
    if (block.title) parts.push(`\\subsubsection*{${convertInlineMarkdownToLatex(block.title, copy)}}`)
    if (block.imageUrl !== undefined && block.imageUrl.trim().length > 0) {
      parts.push(`\\emph{${escapeLatexText(copy.imageOmitted(block.imageAlt ?? block.title ?? ''))}}`)
    }
    if (block.content.trim().length > 0) {
      parts.push(convertMarkdownBlocks(block.content, copy))
    }
    if (block.parallelContent !== undefined && block.parallelContent.trim().length > 0) {
      const pLabel = convertInlineMarkdownToLatex(block.parallelLabel ?? copy.translationFallback, copy)
      parts.push(`\\begin{quote}\n\\textbf{${pLabel}:} ${convertInlineMarkdownToLatex(block.parallelContent, copy)}\n\\end{quote}`)
    }
  }

  if (block.annotations !== undefined && block.annotations.length > 0) {
    const items = block.annotations.map((ann) => {
      const reading = ann.reading ? ` \\emph{(${escapeLatexText(ann.reading)})}` : ''
      const tag = ann.tag ? ` {\\small\\color{dshMuted}[${escapeLatexText(ann.tag)}]}` : ''
      return `\\item \\textbf{${escapeLatexText(ann.term)}}${reading}${tag}: ${convertInlineMarkdownToLatex(ann.note, copy)}`
    })
    parts.push(`\\begin{itemize}\n${items.join('\n')}\n\\end{itemize}`)
  }
  return parts.join('\n\n')
}

function buildPreamble(useCtex: boolean, usePgfplots: boolean, libraries: readonly string[]): string {
  const lines: string[] = ['% !TEX program = lualatex']
  if (useCtex) {
    lines.push(
      '\\PassOptionsToPackage{no-math}{fontspec}',
      '\\documentclass[UTF8,11pt,a4paper]{ctexart}',
    )
  } else {
    lines.push(
      '\\documentclass[11pt,a4paper]{article}',
      '\\usepackage[T1]{fontenc}',
    )
  }
  lines.push(
    '\\usepackage[margin=2.4cm]{geometry}',
    '\\usepackage{amsmath}',
  )
  if (useCtex) {
    lines.push(
      '\\let\\dshSavedRmDefault\\rmdefault',
      '\\let\\dshSavedSfDefault\\sfdefault',
      '\\let\\dshSavedTtDefault\\ttdefault',
      '\\usepackage{txfonts}',
      '\\let\\rmdefault\\dshSavedRmDefault',
      '\\let\\sfdefault\\dshSavedSfDefault',
      '\\let\\ttdefault\\dshSavedTtDefault',
      '\\IfFontExistsTF{Times New Roman}{%',
      '  \\setmainfont{Times New Roman}%',
      '}{%',
      '  \\IfFontExistsTF{TeX Gyre Termes}{%',
      '    \\setmainfont{TeX Gyre Termes}%',
      '  }{%',
      '    \\IfFontExistsTF{Nimbus Roman}{%',
      '      \\setmainfont{Nimbus Roman}%',
      '    }{}%',
      '  }%',
      '}',
    )
  } else {
    lines.push('\\usepackage{txfonts}')
  }
  lines.push(
    '\\usepackage{xcolor}',
    '\\usepackage{tikz}',
  )
  if (usePgfplots) {
    lines.push('\\usepackage{pgfplots}', '\\pgfplotsset{compat=1.18}')
  }
  if (libraries.length > 0) {
    lines.push(`\\usetikzlibrary{${libraries.join(',')}}`)
  }
  lines.push(
    '\\usepackage{booktabs}',
    '\\usepackage{listings}',
    '\\usepackage[hidelinks]{hyperref}',
    '',
    '\\definecolor{dshAccent}{HTML}{1D4ED8}',
    '\\definecolor{dshMuted}{HTML}{475569}',
    '\\definecolor{dshSurface}{HTML}{F8FAFC}',
    '\\definecolor{dshBorder}{HTML}{CBD5E1}',
    '\\lstset{',
    '  basicstyle=\\ttfamily\\small,',
    '  extendedchars=false,',
    '  breaklines=true,',
    '  columns=flexible,',
    '  keepspaces=true,',
    '  showstringspaces=false,',
    '  frame=single,',
    '  rulecolor=\\color{dshBorder},',
    '  backgroundcolor=\\color{dshSurface},',
    '  keywordstyle=\\color{dshAccent}\\bfseries,',
    '  commentstyle=\\color{dshMuted}\\itshape',
    '}',
    '\\newcommand{\\dshcallout}[2]{%',
    '  \\par\\medskip\\noindent',
    '  \\fcolorbox{dshBorder}{dshSurface}{%',
    '    \\begin{minipage}{\\dimexpr\\linewidth-2\\fboxsep-2\\fboxrule\\relax}',
    '      \\textbf{\\color{dshAccent}#1}\\par\\smallskip',
    '      #2',
    '    \\end{minipage}%',
    '  }\\par\\medskip',
    '}',
  )
  return lines.join('\n')
}

/**
 * Generate a complete, publication-grade LuaLaTeX `.tex` course handout from `CourseState`.
 * Loads `amsmath` before `txfonts` and omits `amssymb` to avoid `\iint` and `\openbox` conflicts.
 * @param state - projected course state.
 * @param options - optional language, preamble mode, extra flashcards, and transcript toggle.
 * @returns complete UTF-8 LaTeX document ending with a single trailing newline.
 */
export function exportCourseLatex(state: CourseState, options?: CourseLatexExportOptions): string {
  const normalizedLang = options?.language?.trim().toLowerCase().split(/[-_]/)[0]
  const preambleMode = options?.preambleMode ?? 'auto'
  const cjkSample = collectCourseTextForCjkDetection(state, options?.extraCards)
  const hasCjk = CJK_RE.test(cjkSample)
  const useCtex = preambleMode === 'ctex' || (preambleMode === 'auto' && (normalizedLang === 'zh' || hasCjk))
  const copy = normalizedLang === 'zh'
    ? LATEX_COPY_ZH
    : normalizedLang !== undefined && normalizedLang.length > 0
      ? LATEX_COPY_EN
      : (useCtex || hasCjk ? LATEX_COPY_ZH : LATEX_COPY_EN)

  const { usePgfplots, libraries } = collectTikzRequirements(state)
  const title = state.outline?.title ?? state.planningTopic ?? copy.defaultTitle
  const authorParts: string[] = ['DeepSeek Harness']
  if (state.pedagogyMode !== undefined) {
    authorParts.push(`${copy.pedagogyModeLabel}: ${copy.pedagogyModeValueLabel(state.pedagogyMode)}`)
  }

  const bodySections: string[] = [
    buildPreamble(useCtex, usePgfplots, libraries),
    '',
    `\\title{${escapeLatexText(title)}}`,
    `\\author{${escapeLatexText(authorParts.join(' · '))}}`,
    '\\date{}',
    '',
    '\\begin{document}',
    '\\maketitle',
  ]

  let hasBodyContent = false

  if (state.lastSummary !== null && state.lastSummary.trim().length > 0) {
    hasBodyContent = true
    bodySections.push('', `\\dshcallout{${escapeLatexText(copy.summaryHeading)}}{${convertMarkdownBlocks(state.lastSummary, copy)}}`)
  }

  const chapters = state.outline?.chapters ?? state.planningChapters ?? []
  if (chapters.length > 0) {
    hasBodyContent = true
    const items = chapters.map((ch) => {
      const marker = ch.included ? '$\\boxtimes$' : '$\\square$'
      const summary = ch.summary ? ` --- ${convertInlineMarkdownToLatex(ch.summary, copy)}` : ''
      return `\\item[${marker}] \\textbf{${escapeLatexText(ch.title)}}${summary}`
    })
    bodySections.push('', `\\section{${escapeLatexText(copy.outlineHeading)}}`, `\\begin{itemize}\n${items.join('\n')}\n\\end{itemize}`)
  }

  if (state.stage !== undefined && state.stage.moduleOrder.length > 0) {
    const modParts: string[] = []
    for (const modId of state.stage.moduleOrder) {
      const mod = state.stage.modules[modId]
      if (mod === undefined) continue
      hasBodyContent = true
      const modHead = `\\subsection{${escapeLatexText(mod.title)} \\textnormal{\\small\\color{dshMuted}(${escapeLatexText(copy.moduleKindLabel(mod.kind))})}}`
      const inner: string[] = [modHead]

      if (mod.kind === 'canvas') {
        if (mod.markdown !== undefined && mod.markdown.trim().length > 0) {
          inner.push(convertMarkdownBlocks(mod.markdown, copy))
        }
        for (const block of mod.blocks) {
          inner.push(renderCanvasBlock(block, copy))
        }
      } else if (mod.kind === 'lab') {
        for (const file of Object.values(mod.files)) {
          const langOpt = resolveListingsOption(file.language)
          inner.push(`\\subsubsection*{\\texttt{${escapeLatexText(file.filePath)}}}`)
          inner.push(`\\begin{lstlisting}${langOpt}\n${sanitizeLstlistingBody(file.content)}\n\\end{lstlisting}`)
          if (file.runOutput !== null && file.runOutput.stdout.trim().length > 0) {
            inner.push(
              formatBlockHeading(escapeLatexText(copy.outputLabel)),
              `\\begin{lstlisting}\n${sanitizeLstlistingBody(file.runOutput.stdout.trim())}\n\\end{lstlisting}`,
            )
          }
        }
      } else if (mod.kind === 'source') {
        const pageSuffix = mod.page !== undefined ? ` $\\cdot$ ${escapeLatexText(copy.pageLabel(mod.page, mod.totalPages))}` : ''
        inner.push(`\\noindent\\textbf{${escapeLatexText(copy.sourceLabel(mod.sourceKind))}:} \\texttt{${escapeLatexText(mod.uri)}}${pageSuffix}`)
        if (mod.excerpt !== undefined && mod.excerpt.trim().length > 0) {
          inner.push(`\\begin{quote}\n${convertMarkdownBlocks(mod.excerpt, copy)}\n\\end{quote}`)
        }
        if (mod.caption !== undefined && mod.caption.trim().length > 0) {
          inner.push(convertMarkdownBlocks(mod.caption, copy))
        }
      } else if (mod.kind === 'widget') {
        if (mod.widgetType === 'tikz_diagram') {
          const td = parseTikzDiagramSpec(mod.spec)
          const safeTikz = sanitizeTikzSource(td.tikzCode)
          const caption = td.caption ?? mod.title
          inner.push([
            '\\begin{figure}[htbp]',
            '\\centering',
            safeTikz,
            `\\caption{${convertInlineMarkdownToLatex(caption, copy)}}`,
            '\\end{figure}',
          ].join('\n'))
          if (td.renderNotice !== undefined && td.renderNotice.trim().length > 0) {
            inner.push(`% TikZ render notice (${td.renderStatus}): ${td.renderNotice.replace(/\r?\n/g, ' ')}`)
          }
          if (td.equations.length > 0) {
            const eqBlocks = td.equations.map(eq => `\\[\n${unwrapMathDelimiters(eq)}\n\\]`)
            inner.push(`\\subsubsection*{${escapeLatexText(copy.equationsLabel)}}\n${eqBlocks.join('\n')}`)
          }
          if (td.annotations.length > 0) {
            const items = td.annotations.map((ann) => {
              const rawCoord = ann.coordinate?.trim()
              const coordDisplay = rawCoord !== undefined && rawCoord.length > 0
                ? (rawCoord.startsWith('(') && rawCoord.endsWith(')') ? rawCoord : `(${rawCoord})`)
                : undefined
              const coord = coordDisplay !== undefined ? ` \\texttt{${escapeLatexText(coordDisplay)}}` : ''
              const eq = ann.equation ? ` --- $${unwrapMathDelimiters(ann.equation)}$` : ''
              const note = ann.note ? `: ${convertInlineMarkdownToLatex(ann.note, copy)}` : ''
              return `\\item \\textbf{${escapeLatexText(ann.label)}}${coord}${eq}${note}`
            })
            inner.push(`\\subsubsection*{${escapeLatexText(copy.annotationsLabel)}}\n\\begin{itemize}\n${items.join('\n')}\n\\end{itemize}`)
          }
        } else if (mod.widgetType === 'mindmap') {
          const mm = parseMindmapSpec(mod.spec)
          const figure = buildMindmapTikzFigure(mm, mod.title, copy)
          if (figure.length > 0) inner.push(figure)
          const items = mm.nodes.map((node) => {
            const badge = node.badge ? ` {\\small\\color{dshMuted}[${escapeLatexText(node.badge)}]}` : ''
            const summary = node.summary ? `: ${convertInlineMarkdownToLatex(node.summary, copy)}` : ''
            return `\\item \\textbf{${escapeLatexText(node.label)}}${badge}${summary}`
          })
          if (items.length > 0) inner.push(`\\begin{itemize}\n${items.join('\n')}\n\\end{itemize}`)
        } else if (mod.widgetType === 'timeline') {
          const tl = parseTimelineSpec(mod.spec)
          const figure = buildTimelineTikzFigure(tl, mod.title, copy)
          if (figure.length > 0) inner.push(figure)
          const items = tl.events.map((ev) => {
            const detail = ev.detail ? ` ${convertInlineMarkdownToLatex(ev.detail, copy)}` : ''
            return `\\item \\textbf{${escapeLatexText(ev.date)} --- ${escapeLatexText(ev.title)}}: ${convertInlineMarkdownToLatex(ev.summary, copy)}${detail}`
          })
          if (items.length > 0) inner.push(`\\begin{itemize}\n${items.join('\n')}\n\\end{itemize}`)
        } else if (mod.widgetType === 'roleplay_stage') {
          const rp = parseRoleplaySpec(mod.spec)
          if (rp.setting.length > 0) inner.push(`\\begin{quote}\n${convertMarkdownBlocks(rp.setting, copy)}\n\\end{quote}`)
          inner.push(
            formatBlockHeading(escapeLatexText(copy.rolesLabel)),
            [
              '\\begin{itemize}',
              `\\item \\textbf{${escapeLatexText(rp.learnerRole.name)}} (${escapeLatexText(rp.learnerRole.role)})`,
              `\\item \\textbf{${escapeLatexText(rp.partnerRole.name)}} (${escapeLatexText(rp.partnerRole.role)})`,
              '\\end{itemize}',
            ].join('\n'),
          )
          if (rp.turns.length > 0) {
            const turnItems = rp.turns.map((turn) => {
              const speaker = turn.speaker === 'learner'
                ? rp.learnerRole.name
                : turn.speaker === 'partner'
                  ? rp.partnerRole.name
                  : turn.speaker
              const tr = turn.translation ? ` \\emph{(${convertInlineMarkdownToLatex(turn.translation, copy)})}` : ''
              return `\\item \\textbf{${escapeLatexText(speaker)}:} ${convertInlineMarkdownToLatex(turn.text, copy)}${tr}`
            })
            inner.push(`${formatBlockHeading(escapeLatexText(copy.dialogueLabel))}\n\\begin{itemize}\n${turnItems.join('\n')}\n\\end{itemize}`)
          }
          if (rp.phrasebook.length > 0) {
            const phraseItems = rp.phrasebook.map((entry) => {
              const rd = entry.reading ? ` \\emph{(${escapeLatexText(entry.reading)})}` : ''
              const usage = entry.usage ? ` --- ${convertInlineMarkdownToLatex(entry.usage, copy)}` : ''
              return `\\item \\textbf{${escapeLatexText(entry.phrase)}}${rd}: ${convertInlineMarkdownToLatex(entry.meaning, copy)}${usage}`
            })
            inner.push(`${formatBlockHeading(escapeLatexText(copy.phrasebookLabel))}\n\\begin{itemize}\n${phraseItems.join('\n')}\n\\end{itemize}`)
          }
          if (rp.objectives.length > 0) {
            const objItems = rp.objectives.map(obj =>
              `\\item[${obj.done ? '$\\boxtimes$' : '$\\square$'}] ${convertInlineMarkdownToLatex(obj.label, copy)}`,
            )
            inner.push(`${formatBlockHeading(escapeLatexText(copy.objectivesLabel))}\n\\begin{itemize}\n${objItems.join('\n')}\n\\end{itemize}`)
          }
        } else if (mod.widgetType === 'practice_cards') {
          const pc = parsePracticeCardsSpec(mod.spec)
          if (pc.prompt !== undefined && pc.prompt.length > 0) {
            inner.push(`\\begin{quote}\n${convertMarkdownBlocks(pc.prompt, copy)}\n\\end{quote}`)
          }
          inner.push(`\\noindent ${escapeLatexText(copy.deckLabel(pc.deckTitle ?? mod.title, pc.cards.length))}`)
          if (pc.cards.length > 0) {
            const cardItems = pc.cards.map((card) => {
              if (card.kind === 'flashcard') {
                return `\\item \\textbf{${convertInlineMarkdownToLatex(card.front, copy)}} --- ${convertInlineMarkdownToLatex(card.back, copy)}`
              }
              return `\\item \\textbf{${escapeLatexText(card.kind)}:} ${convertInlineMarkdownToLatex(card.prompt, copy)}`
            })
            inner.push(`\\begin{enumerate}\n${cardItems.join('\n')}\n\\end{enumerate}`)
          }
        } else if (mod.widgetType === 'whiteboard') {
          const wb = parseWhiteboardSpec(mod.spec)
          if (wb.prompt !== undefined && wb.prompt.length > 0) {
            inner.push(`\\begin{quote}\n${convertMarkdownBlocks(wb.prompt, copy)}\n\\end{quote}`)
          }
          const labeled = wb.strokes.filter(s => s.label !== undefined || s.text !== undefined)
          if (labeled.length > 0) {
            const strokeItems = labeled.map(s =>
              `\\item ${escapeLatexText(s.label ?? s.text ?? '')}`,
            )
            inner.push(`\\begin{itemize}\n${strokeItems.join('\n')}\n\\end{itemize}`)
          }
        } else {
          inner.push(`\\noindent ${escapeLatexText(copy.widgetFallback(mod.widgetType))}`)
        }
      }

      modParts.push(inner.join('\n\n'))
    }
    if (modParts.length > 0) {
      bodySections.push('', `\\section{${escapeLatexText(copy.stageHeading)}}`, '', modParts.join('\n\n'))
    }
  }

  if (state.math.steps.length > 0) {
    hasBodyContent = true
    const usedLabels = new Set<string>()
    const labelMap = new Map<string, string>()
    for (const step of state.math.steps) {
      labelMap.set(step.stepId, sanitizeLabelId(step.stepId, usedLabels))
    }
    const stepBlocks = state.math.steps.map((step) => {
      const safeLabel = labelMap.get(step.stepId) ?? 'step'
      const validRefs = step.derivedFrom
        .map(dep => labelMap.get(dep))
        .filter((ref): ref is string => ref !== undefined)
      const headParts: string[] = []
      if (step.label !== undefined && step.label.trim().length > 0) {
        headParts.push(`\\textbf{${escapeLatexText(step.label)}}`)
      }
      if (validRefs.length > 0) {
        const refText = validRefs.map(ref => `\\eqref{step:${ref}}`).join(', ')
        headParts.push(`{\\small\\color{dshMuted}(${copy.derivedFromLabel(refText)})}`)
      }
      const headerLine = headParts.length > 0 ? `\\noindent ${headParts.join(' ')}\n` : ''
      const eqBody = unwrapMathDelimiters(step.latex)
      return `${headerLine}\\begin{equation}\\label{step:${safeLabel}}\n${eqBody}\n\\end{equation}`
    })
    bodySections.push('', `\\section{${escapeLatexText(copy.mathHeading)}}`, '', stepBlocks.join('\n\n'))
  }

  const legacyFiles = Object.values(state.code.files)
  if (legacyFiles.length > 0) {
    hasBodyContent = true
    const codeBlocks = legacyFiles.map((file) => {
      const langOpt = resolveListingsOption(file.language)
      return `\\subsection*{\\texttt{${escapeLatexText(file.filePath)}}}\n\\begin{lstlisting}${langOpt}\n${sanitizeLstlistingBody(file.content)}\n\\end{lstlisting}`
    })
    bodySections.push('', `\\section{${escapeLatexText(copy.codeHeading)}}`, '', codeBlocks.join('\n\n'))
  }

  const flashcards = extractCourseFlashcards(state, options?.extraCards)
  if (flashcards.length > 0) {
    hasBodyContent = true
    const cardItems = flashcards.map((card) => {
      const reading = card.reading ? ` \\emph{(${escapeLatexText(card.reading)})}` : ''
      return `\\item \\textbf{${convertInlineMarkdownToLatex(card.front, copy)}}${reading}\\par\n\\textbf{${escapeLatexText(copy.answerLabel)}:} ${convertInlineMarkdownToLatex(card.back, copy)}`
    })
    bodySections.push('', `\\section{${escapeLatexText(copy.flashcardsHeading)}}`, `\\begin{enumerate}\n${cardItems.join('\n')}\n\\end{enumerate}`)
  }

  if (options?.includeTranscript !== false && state.beats.length > 0) {
    hasBodyContent = true
    const beatItems = state.beats.map((beat) => {
      const speaker = beat.speaker ? `\\textbf{[${escapeLatexText(copy.speakerLabel(beat.speaker))}]} ` : ''
      return `\\item ${speaker}${convertInlineMarkdownToLatex(beat.spokenScript, copy)}`
    })
    bodySections.push('', `\\section{${escapeLatexText(copy.transcriptHeading)}}`, `\\begin{enumerate}\n${beatItems.join('\n')}\n\\end{enumerate}`)
  }

  if (!hasBodyContent) {
    bodySections.push('', `\\noindent ${escapeLatexText(copy.emptyCourseNote)}`)
  }

  bodySections.push('', '\\end{document}', '')
  return bodySections.join('\n')
}
