/**
 * Pure multi-view projection builders and take-away course exporters
 * (`markdown`, `anki_csv`, zero-network self-contained `offline_html`, and `latex_tex`).
 * Zero Node or DOM dependencies so Host exports and Client multi-view tabs share one truth.
 * @module @deepseek-ai/dsh-course/export
 */

import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { CourseError } from './errors.ts'
import { exportCourseLatex } from './latex-export.ts'
import type { CourseExportFormat, CourseExportValue, CourseState, StageModuleKind } from './types.ts'
import {
  parseMindmapSpec,
  parsePracticeCardsSpec,
  parseRoleplaySpec,
  parseTikzDiagramSpec,
  parseTimelineSpec,
  parseWhiteboardSpec,
} from './widget-protocol.ts'

export {
  convertMarkdownToLatex,
  escapeLatexText,
  exportCourseLatex,
  type CourseLatexExportOptions,
} from './latex-export.ts'

/** One study flashcard extracted from a course session for review or Anki export. */
export interface CourseStudyCard {
  readonly id: string
  readonly front: string
  readonly back: string
  readonly reading?: string | undefined
  readonly tags: readonly string[]
}

/** Shared localized label functions reused by Markdown/HTML and LaTeX course exporters. */
export interface CourseExportSharedCopy {
  readonly deckLabel: (title: string, count: number) => string
  readonly widgetFallback: (widgetType: string) => string
  readonly moduleKindLabel: (kind: StageModuleKind) => string
  readonly speakerLabel: (speaker: string) => string
  readonly pedagogyModeValueLabel: (mode: string) => string
}

/**
 * Format a source module kind label in Chinese.
 * @param kind - source category string.
 * @returns localized Chinese label, or `kind` when unrecognized.
 */
export function formatCourseSourceLabelZh(kind: string): string {
  if (kind === 'document') return '文档资料'
  if (kind === 'image') return '图片资料'
  if (kind === 'web') return '网页资料'
  return kind
}

/**
 * Format a flashcard deck summary label in Chinese.
 * @param title - deck title.
 * @param count - number of cards in the deck.
 * @returns localized Chinese deck summary.
 */
export function formatCourseDeckLabelZh(title: string, count: number): string {
  return `牌组：${title}（${count} 张）`
}

/**
 * Format a flashcard deck summary label in English.
 * @param title - deck title.
 * @param count - number of cards in the deck.
 * @returns localized English deck summary.
 */
export function formatCourseDeckLabelEn(title: string, count: number): string {
  return `Deck: ${title} (${count} ${count === 1 ? 'card' : 'cards'})`
}

/**
 * Format a universal stage module kind label in Chinese.
 * @param kind - stage module kind.
 * @returns localized Chinese module kind label.
 */
export function formatCourseModuleKindLabelZh(kind: StageModuleKind): string {
  switch (kind) {
    case 'canvas': return '板书'
    case 'lab': return '实验'
    case 'studio': return '互动演示'
    case 'source': return '资料'
    case 'widget': return '互动组件'
  }
}

/**
 * Format a narrated beat speaker label in Chinese.
 * @param speaker - beat speaker identifier.
 * @returns localized Chinese speaker label, or `speaker` when unrecognized.
 */
export function formatCourseSpeakerLabelZh(speaker: string): string {
  switch (speaker) {
    case 'host': return '主讲'
    case 'cohost': return '搭档'
    case 'character_a': return '角色 A'
    case 'character_b': return '角色 B'
    default: return speaker
  }
}

/**
 * Format a pedagogy mode value label in Chinese.
 * @param mode - pedagogy mode identifier.
 * @returns localized Chinese pedagogy mode label, or `mode` when unrecognized.
 */
export function formatCoursePedagogyModeLabelZh(mode: string): string {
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
}

/**
 * Format a pedagogy mode value label in English.
 * @param mode - pedagogy mode identifier.
 * @returns localized English pedagogy mode label, or `mode` when unrecognized.
 */
export function formatCoursePedagogyModeLabelEn(mode: string): string {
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
}

interface ExportCopy extends CourseExportSharedCopy {
  readonly lang: string
  readonly defaultTitle: string
  readonly notesTitle: string
  readonly pedagogyModeLabel: string
  readonly summaryHeading: string
  readonly outlineHeading: string
  readonly stageHeading: string
  readonly mathHeading: string
  readonly codeHeading: string
  readonly transcriptHeading: string
  readonly translationFallback: string
  readonly pageLabel: (page: number) => string
  readonly sourceLabel: (kind: string) => string
  readonly notesTab: string
  readonly transcriptTab: string
  readonly flashcardsTab: string
  readonly emptyNotes: string
  readonly emptyTranscript: string
  readonly emptyFlashcards: string
  readonly prev: string
  readonly flip: string
  readonly next: string
  readonly answerBadge: string
  readonly promptBadge: string
  readonly remoteImageOmitted: (alt: string, url: string) => string
  readonly tikzEquationsLabel: string
  readonly tikzAnnotationsLabel: string
  readonly tikzSourceLabel: string
}

const EXPORT_COPY_ZH: ExportCopy = {
  lang: 'zh',
  defaultTitle: '互动课程笔记',
  notesTitle: '互动课程',
  pedagogyModeLabel: '教学模式',
  summaryHeading: '课程总结',
  outlineHeading: '课程大纲',
  stageHeading: '课堂板书与资料',
  mathHeading: '公式推导',
  codeHeading: '代码实验',
  transcriptHeading: '课程逐字稿',
  translationFallback: '译文',
  pageLabel: page => `第 ${page} 页`,
  sourceLabel: formatCourseSourceLabelZh,
  deckLabel: formatCourseDeckLabelZh,
  widgetFallback: widgetType => `互动组件：\`${widgetType}\``,
  moduleKindLabel: formatCourseModuleKindLabelZh,
  speakerLabel: formatCourseSpeakerLabelZh,
  pedagogyModeValueLabel: formatCoursePedagogyModeLabelZh,
  notesTab: '课程笔记',
  transcriptTab: '逐字稿',
  flashcardsTab: '互动闪卡',
  emptyNotes: '本课程暂无板书笔记。',
  emptyTranscript: '本课程暂无逐字稿记录。',
  emptyFlashcards: '本课程未提取到复习闪卡。',
  prev: '上一张',
  flip: '翻转',
  next: '下一张',
  answerBadge: ' · 答案',
  promptBadge: ' · 题目',
  remoteImageOmitted: (alt, url) => (
    alt.length > 0
      ? `[外部图片未离线加载：${alt}（${url}）]`
      : `[外部图片未离线加载：${url}]`
  ),
  tikzEquationsLabel: '图示方程',
  tikzAnnotationsLabel: '坐标与要点标注',
  tikzSourceLabel: 'TikZ',
}

const EXPORT_COPY_EN: ExportCopy = {
  lang: 'en',
  defaultTitle: 'Interactive Course Notes',
  notesTitle: 'Interactive Course',
  pedagogyModeLabel: 'Pedagogy mode',
  summaryHeading: 'Summary',
  outlineHeading: 'Outline',
  stageHeading: 'Stage Notes & Materials',
  mathHeading: 'Math Derivations',
  codeHeading: 'Code Stage',
  transcriptHeading: 'Spoken Transcript',
  translationFallback: 'Translation',
  pageLabel: page => `Page ${page}`,
  sourceLabel: kind => `Source (${kind})`,
  deckLabel: formatCourseDeckLabelEn,
  widgetFallback: widgetType => `Interactive widget: \`${widgetType}\``,
  moduleKindLabel: kind => kind,
  speakerLabel: speaker => speaker,
  pedagogyModeValueLabel: formatCoursePedagogyModeLabelEn,
  notesTab: 'Notes',
  transcriptTab: 'Transcript',
  flashcardsTab: 'Flashcards',
  emptyNotes: 'No stage notes recorded for this lesson.',
  emptyTranscript: 'No transcript beats recorded.',
  emptyFlashcards: 'No flashcards extracted for this lesson.',
  prev: 'Previous',
  flip: 'Flip',
  next: 'Next',
  answerBadge: ' · Answer',
  promptBadge: ' · Prompt',
  remoteImageOmitted: (alt, url) => (
    alt.length > 0
      ? `[External image omitted offline: ${alt} (${url})]`
      : `[External image omitted offline: ${url}]`
  ),
  tikzEquationsLabel: 'Plotted equations',
  tikzAnnotationsLabel: 'Coordinates and callouts',
  tikzSourceLabel: 'TikZ',
}

function resolveExportCopy(state: CourseState, language?: string): ExportCopy {
  const normalized = language?.trim().toLowerCase().split(/[-_]/)[0]
  if (normalized === 'zh') return EXPORT_COPY_ZH
  if (normalized !== undefined && normalized.length > 0) {
    return normalized === 'en' ? EXPORT_COPY_EN : { ...EXPORT_COPY_EN, lang: normalized }
  }
  const sample = [
    state.outline?.title ?? '',
    state.planningTopic ?? '',
    state.beats[0]?.spokenScript ?? '',
  ].join(' ')
  return /[\u4e00-\u9fff]/.test(sample) ? EXPORT_COPY_ZH : EXPORT_COPY_EN
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const OFFLINE_DATA_IMAGE_RE = /^data:image\/[a-z0-9.+-]+(?:;[^,\s]+)*,/i
const REMOTE_HTTP_URL_RE = /^https?:\/\//i
const CSV_FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/

const SHA256_K_VALUES: readonly number[] = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]
const SHA256_K_VIEW = (() => {
  const view = new DataView(new ArrayBuffer(SHA256_K_VALUES.length * 4))
  SHA256_K_VALUES.forEach((val, idx) => { view.setUint32(idx * 4, val, false) })
  return view
})()
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const UTF8_ENCODER = new TextEncoder()

function rotr32(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0
}

function encodeBase64Bytes(bytes: DataView): string {
  const len = bytes.byteLength
  let out = ''
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes.getUint8(i)
    const hasB1 = i + 1 < len
    const hasB2 = i + 2 < len
    const b1 = hasB1 ? bytes.getUint8(i + 1) : 0
    const b2 = hasB2 ? bytes.getUint8(i + 2) : 0
    out += BASE64_CHARS.charAt(b0 >>> 2)
    out += BASE64_CHARS.charAt(((b0 & 0x03) << 4) | (b1 >>> 4))
    out += hasB1 ? BASE64_CHARS.charAt(((b1 & 0x0f) << 2) | (b2 >>> 6)) : '='
    out += hasB2 ? BASE64_CHARS.charAt(b2 & 0x3f) : '='
  }
  return out
}

/**
 * Compute a synchronous FIPS 180-4 SHA-256 base64 digest for CSP `'sha256-...'` hashes.
 * Pure TypeScript so Host exports and browser Client exports share one implementation
 * without Node-only imports in the client bundle.
 * @param text - exact UTF-8 inline script body between `<script>` and `</script>`.
 * @returns standard base64-encoded 256-bit digest.
 */
function computeSha256Base64(text: string): string {
  const bytes = UTF8_ENCODER.encode(text)
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const dataView = new DataView(padded.buffer)
  dataView.setUint32(paddedLen - 8, Math.floor(bytes.length / 0x20000000), false)
  dataView.setUint32(paddedLen - 4, (bytes.length << 3) >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new DataView(new ArrayBuffer(256))

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w.setUint32(i * 4, dataView.getUint32(offset + i * 4, false), false)
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w.getUint32((i - 15) * 4, false)
      const w2 = w.getUint32((i - 2) * 4, false)
      const s0 = (rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3)) >>> 0
      const s1 = (rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10)) >>> 0
      const val = (w.getUint32((i - 16) * 4, false) + s0 + w.getUint32((i - 7) * 4, false) + s1) >>> 0
      w.setUint32(i * 4, val, false)
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i += 1) {
      const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0
      const ch = ((e & f) ^ (~e & g)) >>> 0
      const k = SHA256_K_VIEW.getUint32(i * 4, false)
      const temp1 = (h + S1 + ch + k + w.getUint32(i * 4, false)) >>> 0
      const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0
      const temp2 = (S0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  const digest = new DataView(new ArrayBuffer(32))
  digest.setUint32(0, h0, false)
  digest.setUint32(4, h1, false)
  digest.setUint32(8, h2, false)
  digest.setUint32(12, h3, false)
  digest.setUint32(16, h4, false)
  digest.setUint32(20, h5, false)
  digest.setUint32(24, h6, false)
  digest.setUint32(28, h7, false)
  return encodeBase64Bytes(digest)
}

function isOfflineDataImageSrc(url: string | undefined): url is string {
  if (url === undefined) return false
  return OFFLINE_DATA_IMAGE_RE.test(url.trim())
}

function isRemoteHttpImageSrc(url: string | undefined): url is string {
  if (url === undefined) return false
  return REMOTE_HTTP_URL_RE.test(url.trim())
}

function isSafeImageSrc(url: string | undefined): url is string {
  if (url === undefined) return false
  const trimmed = url.trim()
  if (trimmed.length === 0) return false
  return OFFLINE_DATA_IMAGE_RE.test(trimmed)
    || REMOTE_HTTP_URL_RE.test(trimmed)
    || /^blob:/i.test(trimmed)
}

function extractMarkdownImageTarget(rawTarget: string): string {
  const trimmed = rawTarget.trim()
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>')
    if (close > 1) return trimmed.slice(1, close).trim()
  }
  const spaceIdx = trimmed.search(/\s/)
  return spaceIdx > 0 ? trimmed.slice(0, spaceIdx) : trimmed
}

function renderOfflineRemoteImagePlaceholder(alt: string, url: string, copy: ExportCopy): string {
  return `<span class="remote-img-placeholder" data-remote-image-omitted="true">${escapeHtml(copy.remoteImageOmitted(alt.trim(), url.trim()))}</span>`
}

function resolveSourceImageUrl(mod: {
  readonly sourceKind: string
  readonly uri: string
  readonly previewImageUrl?: string | undefined
}): string | undefined {
  if (isSafeImageSrc(mod.previewImageUrl)) return mod.previewImageUrl.trim()
  if (
    (mod.sourceKind === 'image' || /^data:image\//i.test(mod.uri) || /^blob:/i.test(mod.uri))
    && isSafeImageSrc(mod.uri)
  ) {
    return mod.uri.trim()
  }
  return undefined
}

function convertDollarMathToMathJax(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text[i] === '\\' && text[i + 1] === '$') {
      out += '$'
      i += 2
      continue
    }
    if (text[i] === '$' && text[i + 1] === '$') {
      const end = text.indexOf('$$', i + 2)
      if (end > i + 2) {
        out += `\\[${text.slice(i + 2, end)}\\]`
        i = end + 2
        continue
      }
    }
    const cur = text[i] ?? ''
    if (cur === '$' && i + 1 < text.length && !/\s/.test(text[i + 1] ?? ' ')) {
      const found = findInlineDollarEnd(text, i)
      if (found > i + 1) {
        out += `\\(${text.slice(i + 1, found)}\\)`
        i = found + 1
        continue
      }
    }
    out += cur
    i += 1
  }
  return out
}

function formatAnkiFieldHtml(text: string): string {
  const withMathJax = convertDollarMathToMathJax(text.trim())
  let escaped = escapeHtml(withMathJax)
    .replace(/\r?\n/g, '<br>')
    .replaceAll('\r', '<br>')
    .replaceAll('\t', '&#9;')
  if (escaped.startsWith('=')) escaped = `&#61;${escaped.slice(1)}`
  else if (escaped.startsWith('+')) escaped = `&#43;${escaped.slice(1)}`
  else if (escaped.startsWith('-')) escaped = `&#45;${escaped.slice(1)}`
  else if (escaped.startsWith('@')) escaped = `&#64;${escaped.slice(1)}`
  return escaped
}

function escapeCsvField(text: string): string {
  const neutralized = CSV_FORMULA_TRIGGER_RE.test(text) ? `'${text}` : text
  return `"${neutralized.replaceAll('"', '""')}"`
}

function normalizeAnkiTags(tags: readonly string[]): string {
  const normalized = new Set<string>()
  for (const raw of tags) {
    let clean = raw
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .replace(/[\s;]+/g, '_')
    if (clean.length === 0) continue
    if (CSV_FORMULA_TRIGGER_RE.test(clean)) {
      clean = `'${clean}`
    }
    normalized.add(clean)
  }
  return [...normalized].join(' ')
}

function slugifyFilename(title: string): string {
  const clean = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return clean.length > 0 ? clean : 'interactive-course'
}

const LATEX_SYMBOLS: Readonly<Record<string, string>> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'θ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ',
  sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'ϕ', chi: 'χ',
  psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', equiv: '≡', sim: '∼', propto: '∝',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⟺',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃',
  cup: '∪', cap: '∩', forall: '∀', exists: '∃', infty: '∞',
  partial: '∂', nabla: '∇', sum: '∑', prod: '∏', int: '∫', oint: '∮',
  dots: '…', ldots: '…', cdots: '⋯', perp: '⊥', parallel: '∥',
  angle: '∠', degree: '°', prime: '′',
}

const LATEX_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'exp', 'lim', 'min', 'max', 'sup', 'inf',
  'arg', 'det', 'dim', 'ker', 'gcd', 'mod', 'rank', 'tr',
])

const LATEX_OPS = new Set(['+', '-', '=', '<', '>', ',', ';', ':', '/', '(', ')', '[', ']', '|', '!'])

function readBalancedGroup(src: string, start: number): { readonly content: string; readonly nextIndex: number } {
  let i = start
  while (i < src.length && src[i] === ' ') i += 1
  if (i >= src.length) return { content: '', nextIndex: i }
  if (src[i] === '{') {
    let depth = 1
    let j = i + 1
    while (j < src.length && depth > 0) {
      if (src[j] === '\\' && j + 1 < src.length) {
        j += 2
        continue
      }
      if (src[j] === '{') depth += 1
      else if (src[j] === '}') depth -= 1
      j += 1
    }
    return { content: src.slice(i + 1, Math.max(i + 1, j - 1)), nextIndex: j }
  }
  if (src[i] === '\\') {
    const cmdMatch = /^\\[a-zA-Z]+/.exec(src.slice(i))
    if (cmdMatch !== null) {
      return { content: cmdMatch[0], nextIndex: i + cmdMatch[0].length }
    }
    return { content: src.slice(i, i + 2), nextIndex: i + 2 }
  }
  return { content: src[i] ?? '', nextIndex: i + 1 }
}

function readOptionalBracket(src: string, start: number): { readonly content: string | null; readonly nextIndex: number } {
  let i = start
  while (i < src.length && src[i] === ' ') i += 1
  if (src[i] !== '[') return { content: null, nextIndex: start }
  const end = src.indexOf(']', i + 1)
  if (end < 0) return { content: null, nextIndex: start }
  return { content: src.slice(i + 1, end), nextIndex: end + 1 }
}

function latexToMathMlNodes(src: string): string {
  const tokens: string[] = []
  let i = 0

  const appendAtom = (node: string): void => {
    const atom = node
    let sub: string | null = null
    let sup: string | null = null
    while (i < src.length) {
      let j = i
      while (j < src.length && src[j] === ' ') j += 1
      const marker = src[j]
      if (marker === '_' && sub === null) {
        const grp = readBalancedGroup(src, j + 1)
        sub = latexToMathMlNodes(grp.content)
        i = grp.nextIndex
      } else if (marker === '^' && sup === null) {
        const grp = readBalancedGroup(src, j + 1)
        sup = latexToMathMlNodes(grp.content)
        i = grp.nextIndex
      } else {
        break
      }
    }
    if (sub !== null && sup !== null) {
      tokens.push(`<msubsup>${atom}<mrow>${sub}</mrow><mrow>${sup}</mrow></msubsup>`)
    } else if (sub !== null) {
      tokens.push(`<msub>${atom}<mrow>${sub}</mrow></msub>`)
    } else if (sup !== null) {
      tokens.push(`<msup>${atom}<mrow>${sup}</mrow></msup>`)
    } else {
      tokens.push(atom)
    }
  }

  while (i < src.length) {
    const ch = src[i]
    if (ch === undefined) break
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === '{') {
      const grp = readBalancedGroup(src, i)
      i = grp.nextIndex
      appendAtom(`<mrow>${latexToMathMlNodes(grp.content)}</mrow>`)
      continue
    }
    if (ch === '\\') {
      const cmdMatch = /^\\([a-zA-Z]+)/.exec(src.slice(i))
      const cmd = cmdMatch?.[1]
      if (cmdMatch !== null && cmd !== undefined) {
        i += cmdMatch[0].length
        if (cmd === 'left' || cmd === 'right') {
          continue
        }
        if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
          const num = readBalancedGroup(src, i)
          const den = readBalancedGroup(src, num.nextIndex)
          i = den.nextIndex
          appendAtom(`<mfrac><mrow>${latexToMathMlNodes(num.content)}</mrow><mrow>${latexToMathMlNodes(den.content)}</mrow></mfrac>`)
          continue
        }
        if (cmd === 'sqrt') {
          const opt = readOptionalBracket(src, i)
          const rad = readBalancedGroup(src, opt.nextIndex)
          i = rad.nextIndex
          if (opt.content !== null) {
            appendAtom(`<mroot><mrow>${latexToMathMlNodes(rad.content)}</mrow><mrow>${latexToMathMlNodes(opt.content)}</mrow></mroot>`)
          } else {
            appendAtom(`<msqrt><mrow>${latexToMathMlNodes(rad.content)}</mrow></msqrt>`)
          }
          continue
        }
        if (cmd === 'text' || cmd === 'mathrm' || cmd === 'operatorname') {
          const grp = readBalancedGroup(src, i)
          i = grp.nextIndex
          appendAtom(`<mtext>${escapeHtml(grp.content)}</mtext>`)
          continue
        }
        if (cmd === 'mathbf' || cmd === 'boldsymbol' || cmd === 'mathbb') {
          const grp = readBalancedGroup(src, i)
          i = grp.nextIndex
          appendAtom(`<mi mathvariant="bold">${escapeHtml(grp.content)}</mi>`)
          continue
        }
        if (cmd === 'hat' || cmd === 'bar' || cmd === 'vec' || cmd === 'tilde') {
          const grp = readBalancedGroup(src, i)
          i = grp.nextIndex
          let accent = '~'
          if (cmd === 'hat') accent = '^'
          else if (cmd === 'bar') accent = '¯'
          else if (cmd === 'vec') accent = '→'
          appendAtom(`<mover accent="true"><mrow>${latexToMathMlNodes(grp.content)}</mrow><mo>${accent}</mo></mover>`)
          continue
        }
        if (cmd === 'quad' || cmd === 'qquad') {
          tokens.push(`<mspace width="${cmd === 'quad' ? '1em' : '2em'}"/>`)
          continue
        }
        const symbol = LATEX_SYMBOLS[cmd]
        if (symbol !== undefined) {
          const tag = /^[α-ωΑ-Ωϕ]$/.test(symbol) ? 'mi' : 'mo'
          appendAtom(`<${tag}>${escapeHtml(symbol)}</${tag}>`)
          continue
        }
        if (LATEX_FUNCTIONS.has(cmd)) {
          appendAtom(`<mi mathvariant="normal">${escapeHtml(cmd)}</mi>`)
          continue
        }
        appendAtom(`<mi>${escapeHtml(cmd)}</mi>`)
        continue
      }
      const next = src[i + 1]
      if (next !== undefined) {
        i += 2
        if (next === ',' || next === ';' || next === ' ') {
          tokens.push('<mspace width="0.2em"/>')
        } else if (next !== '!') {
          appendAtom(`<mo>${escapeHtml(next)}</mo>`)
        }
        continue
      }
      i += 1
      continue
    }
    if (/[0-9]/.test(ch)) {
      let j = i
      while (j < src.length && /[0-9.]/.test(src[j] ?? '')) j += 1
      const num = src.slice(i, j)
      i = j
      appendAtom(`<mn>${escapeHtml(num)}</mn>`)
      continue
    }
    if (/[a-zA-Z]/.test(ch)) {
      i += 1
      appendAtom(`<mi>${escapeHtml(ch)}</mi>`)
      continue
    }
    if (LATEX_OPS.has(ch) || ch === '^' || ch === '_') {
      i += 1
      const attr = ch === '(' || ch === ')' ? ' stretchy="false"' : ''
      appendAtom(`<mo${attr}>${escapeHtml(ch)}</mo>`)
      continue
    }
    i += 1
    appendAtom(`<mtext>${escapeHtml(ch)}</mtext>`)
  }
  return tokens.join('')
}

/**
 * Render a LaTeX expression into self-contained, escaped native MathML markup.
 * @param latex - raw LaTeX expression.
 * @param displayMode - whether to emit block display math.
 * @returns XSS-safe `<math>` HTML string.
 */
export function renderLatexToSafeMathMl(latex: string, displayMode: boolean): string {
  const inner = latexToMathMlNodes(latex.trim())
  if (displayMode) {
    return `<div class="math-block"><math class="math-display" display="block"><mrow>${inner}</mrow></math></div>`
  }
  return `<math class="math-inline" display="inline"><mrow>${inner}</mrow></math>`
}

function formatMathLatexForCard(latex: string): string {
  const trimmed = latex.trim()
  if (
    trimmed.length === 0
    || trimmed.startsWith('$')
    || trimmed.startsWith('\\(')
    || trimmed.startsWith('\\[')
  ) {
    return trimmed
  }
  return `$${trimmed}$`
}

/**
 * Strip one matching pair of outer LaTeX math delimiters (`$$...$$`, `\[...\]`, `\(...\)`, or `$...$`).
 * @param latex - raw math expression string.
 * @returns inner trimmed LaTeX expression.
 */
export function stripOuterMathDelimiters(latex: string): string {
  const trimmed = latex.trim()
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

/**
 * Find the closing `$` index for an inline math span starting at `start`, ignoring currency amounts and escaped characters.
 * @param raw - source text being scanned.
 * @param start - index of the opening `$`.
 * @returns index of the closing `$`, or `-1` when no inline math span closes on the same line.
 */
export function findInlineDollarEnd(raw: string, start: number): number {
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

/**
 * Parse a Markdown inline image token `![alt](target)` starting at `start`.
 * @param raw - source text being scanned.
 * @param start - index to inspect for `![`.
 * @returns raw `alt`, raw `target`, and the index immediately past `)`, or `null` when absent.
 */
export function parseMarkdownImageAt(
  raw: string,
  start: number,
): { readonly alt: string; readonly target: string; readonly nextIndex: number } | null {
  if (raw[start] !== '!' || raw[start + 1] !== '[') return null
  const closeBracket = raw.indexOf(']', start + 2)
  if (closeBracket <= start + 1 || raw[closeBracket + 1] !== '(') return null
  const closeParen = raw.indexOf(')', closeBracket + 2)
  if (closeParen <= closeBracket + 2) return null
  return {
    alt: raw.slice(start + 2, closeBracket),
    target: raw.slice(closeBracket + 2, closeParen),
    nextIndex: closeParen + 1,
  }
}

function shiftMarkdownHeadings(markdown: string, minLevel: number): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  let inFence = false
  let minFound = Infinity
  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const match = /^(#{1,6})\s+/.exec(line)
    const hashes = match?.[1]
    if (hashes !== undefined && hashes.length < minFound) {
      minFound = hashes.length
    }
  }
  if (!Number.isFinite(minFound) || minFound >= minLevel) return markdown
  const delta = minLevel - minFound
  inFence = false
  return lines.map((line) => {
    if (line.trim().startsWith('```')) {
      inFence = !inFence
      return line
    }
    if (inFence) return line
    const match = /^(#{1,6})(\s+.*)$/.exec(line)
    const hashes = match?.[1]
    const rest = match?.[2]
    if (hashes === undefined || rest === undefined) return line
    return `${'#'.repeat(Math.min(6, hashes.length + delta))}${rest}`
  }).join('\n')
}

function renderInlineRichHtml(raw: string, copy: ExportCopy): string {
  const parts: string[] = []
  let i = 0
  while (i < raw.length) {
    if (raw[i] === '`' && raw.indexOf('`', i + 1) > i + 1) {
      const end = raw.indexOf('`', i + 1)
      parts.push(`<code>${escapeHtml(raw.slice(i + 1, end))}</code>`)
      i = end + 1
      continue
    }
    const parsedImage = parseMarkdownImageAt(raw, i)
    if (parsedImage !== null) {
      const src = extractMarkdownImageTarget(parsedImage.target)
      if (isOfflineDataImageSrc(src)) {
        parts.push(`<img class="note-img" src="${escapeHtml(src)}" alt="${escapeHtml(parsedImage.alt)}">`)
      } else if (isRemoteHttpImageSrc(src)) {
        parts.push(renderOfflineRemoteImagePlaceholder(parsedImage.alt, src, copy))
      } else {
        parts.push(escapeHtml(parsedImage.alt))
      }
      i = parsedImage.nextIndex
      continue
    }
    if (raw[i] === '$' && raw[i + 1] === '$') {
      const end = raw.indexOf('$$', i + 2)
      if (end > i + 2) {
        parts.push(renderLatexToSafeMathMl(raw.slice(i + 2, end), true))
        i = end + 2
        continue
      }
    }
    const cur = raw[i] ?? ''
    if (cur === '$' && i + 1 < raw.length && !/\s/.test(raw[i + 1] ?? ' ')) {
      const found = findInlineDollarEnd(raw, i)
      if (found > i + 1) {
        const mathHtml = renderLatexToSafeMathMl(raw.slice(i + 1, found), false)
        const trailing = raw[found + 1]
        if (trailing !== undefined && /^[。，；：、！？,.!?;:]$/.test(trailing)) {
          parts.push(`<span class="math-nowrap">${mathHtml}${escapeHtml(trailing)}</span>`)
          i = found + 2
        } else {
          parts.push(mathHtml)
          i = found + 1
        }
        continue
      }
    }
    if (cur === '*' && raw[i + 1] === '*') {
      const end = raw.indexOf('**', i + 2)
      if (end > i + 2) {
        parts.push(`<strong>${renderInlineRichHtml(raw.slice(i + 2, end), copy)}</strong>`)
        i = end + 2
        continue
      }
    }
    if (cur === '*') {
      const end = raw.indexOf('*', i + 1)
      if (end > i + 1 && !/\s/.test(raw[i + 1] ?? ' ')) {
        parts.push(`<em>${renderInlineRichHtml(raw.slice(i + 1, end), copy)}</em>`)
        i = end + 1
        continue
      }
    }
    if (cur === '\n') {
      parts.push('<br>')
      i += 1
      continue
    }
    parts.push(escapeHtml(cur))
    i += 1
  }
  return parts.join('')
}

function renderRichMarkdownHtml(markdown: string, copy: ExportCopy): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line === undefined) break
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = []
      i += 1
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined || curLine.trim().startsWith('```')) break
        codeLines.push(curLine)
        i += 1
      }
      i += 1
      html.push(`<pre class="code-block"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
      continue
    }
    if (line.trim().length === 0) {
      i += 1
      continue
    }
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(line)
    const hashes = headingMatch?.[1]
    const headingText = headingMatch?.[2]
    if (hashes !== undefined && headingText !== undefined) {
      const level = Math.min(4, Math.max(2, hashes.length + 1))
      html.push(`<h${level}>${renderInlineRichHtml(headingText, copy)}</h${level}>`)
      i += 1
      continue
    }
    if (line.trimStart().startsWith('- ')) {
      const items: string[] = []
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined || !curLine.trimStart().startsWith('- ')) break
        items.push(`<li>${renderInlineRichHtml(curLine.trimStart().slice(2), copy)}</li>`)
        i += 1
      }
      html.push(`<ul>${items.join('')}</ul>`)
      continue
    }
    if (line.trimStart().startsWith('> ')) {
      const quoteLines: string[] = []
      while (i < lines.length) {
        const curLine = lines[i]
        if (curLine === undefined || !curLine.trimStart().startsWith('> ')) break
        quoteLines.push(curLine.trimStart().slice(2))
        i += 1
      }
      html.push(`<blockquote>${renderInlineRichHtml(quoteLines.join('\n'), copy)}</blockquote>`)
      continue
    }
    const paraLines: string[] = []
    while (i < lines.length) {
      const curLine = lines[i]
      if (
        curLine === undefined
        || curLine.trim().length === 0
        || curLine.trim().startsWith('```')
        || /^#{1,4}\s+/.test(curLine)
        || curLine.trimStart().startsWith('- ')
        || curLine.trimStart().startsWith('> ')
      ) {
        break
      }
      paraLines.push(curLine)
      i += 1
    }
    const renderedPara = renderInlineRichHtml(paraLines.join('\n'), copy)
    const mathBlockPattern = /(<div class="math-block">[\s\S]*?<\/div>)/g
    if (mathBlockPattern.test(renderedPara)) {
      const segments = renderedPara.split(mathBlockPattern)
      for (const seg of segments) {
        if (seg.startsWith('<div class="math-block">')) {
          html.push(seg)
        } else {
          const trimmed = seg.replace(/^(?:<br>|\s)+|(?:<br>|\s)+$/g, '')
          if (trimmed.length > 0) html.push(`<p>${trimmed}</p>`)
        }
      }
    } else {
      html.push(`<p>${renderedPara}</p>`)
    }
  }
  return html.join('')
}

/**
 * Extract a deduplicated deck of review flashcards from all course state surfaces
 * (Annotated Canvas terms, Math steps, Practice Cards, Timeline milestones, Roleplay
 * phrasebooks, Mindmap concepts, checkpoints with question text, optional saved session
 * flashcards from `course-brain`, and beat takeaways as fallback).
 * @param state - projected course state.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns extracted flashcards ready for the Flashcards view, FSRS scheduling, or Anki export.
 */
export function extractCourseFlashcards(
  state: CourseState,
  extraCards?: readonly CourseStudyCard[],
): readonly CourseStudyCard[] {
  const cards: CourseStudyCard[] = []
  const seen = new Set<string>()
  const seenTerms = new Set<string>()
  const pushCard = (card: CourseStudyCard) => {
    const key = `${card.front.trim().toLowerCase()}|${card.back.trim().toLowerCase()}`
    if (card.front.trim().length === 0 || card.back.trim().length === 0 || seen.has(key)) return
    seen.add(key)
    cards.push(card)
  }

  // 1. Dynamic stage modules
  if (state.stage !== undefined) {
    for (const modId of state.stage.moduleOrder) {
      const mod = state.stage.modules[modId]
      if (mod === undefined) continue
      if (mod.kind === 'canvas') {
        for (const block of mod.blocks) {
          for (const term of block.annotations ?? []) {
            seenTerms.add(term.term.trim().toLowerCase())
            pushCard({
              id: `term-${mod.moduleId}-${term.term}`,
              front: term.term,
              back: term.note,
              ...(term.reading === undefined ? {} : { reading: term.reading }),
              tags: ['course', 'term', ...(term.tag ? [term.tag] : [])],
            })
          }
        }
      } else if (mod.kind === 'widget') {
        if (mod.widgetType === 'practice_cards') {
          const parsed = parsePracticeCardsSpec(mod.spec)
          for (const card of parsed.cards) {
            if (card.kind === 'flashcard') {
              pushCard({
                id: `pc-${card.id}`,
                front: card.front,
                back: card.back,
                ...(card.reading === undefined ? {} : { reading: card.reading }),
                tags: ['course', ...(card.tags ?? ['flashcard'])],
              })
            } else if (card.kind === 'matching') {
              for (const pair of card.pairs) {
                pushCard({
                  id: `match-${card.id}-${pair.id}`,
                  front: pair.left,
                  back: pair.right,
                  tags: ['course', 'matching'],
                })
              }
            }
          }
        } else if (mod.widgetType === 'timeline') {
          const parsed = parseTimelineSpec(mod.spec)
          for (const ev of parsed.events) {
            pushCard({
              id: `tl-${ev.id}`,
              front: `${ev.date} — ${ev.title}`,
              back: ev.detail ?? ev.summary,
              tags: ['course', 'timeline'],
            })
          }
        } else if (mod.widgetType === 'roleplay_stage') {
          const parsed = parseRoleplaySpec(mod.spec)
          for (const item of parsed.phrasebook) {
            pushCard({
              id: `rp-${item.phrase}`,
              front: item.phrase,
              back: item.usage ? `${item.meaning} (${item.usage})` : item.meaning,
              ...(item.reading === undefined ? {} : { reading: item.reading }),
              tags: ['course', 'roleplay'],
            })
          }
        } else if (mod.widgetType === 'mindmap') {
          const parsed = parseMindmapSpec(mod.spec)
          for (const node of parsed.nodes) {
            if (
              node.summary !== undefined
              && node.summary.trim().length > 0
              && !node.missing
              && !seenTerms.has(node.label.trim().toLowerCase())
            ) {
              pushCard({
                id: `mm-${node.id}`,
                front: node.label,
                back: node.summary,
                tags: ['course', 'concept'],
              })
            }
          }
        }
      }
    }
  }

  // 2. Legacy Math derivation steps
  for (const step of state.math.steps) {
    if (step.label !== undefined && step.label.trim().length > 0) {
      pushCard({
        id: `math-${step.stepId}`,
        front: step.label,
        back: formatMathLatexForCard(step.latex),
        tags: ['course', 'math'],
      })
    }
  }

  // 3. Settled checkpoints (only when real question text exists)
  for (const cp of state.settledCheckpoints) {
    if (
      cp.status === 'submitted'
      && cp.question !== undefined
      && cp.question.trim().length > 0
      && cp.answer !== undefined
      && cp.answer.trim().length > 0
    ) {
      pushCard({
        id: `cp-${cp.checkpointId}`,
        front: cp.question.trim(),
        back: cp.answer,
        tags: ['course', 'checkpoint'],
      })
    }
  }

  // 4. Extra cards saved into Personal Learning Brain for this session
  if (extraCards !== undefined) {
    for (const extra of extraCards) {
      pushCard({
        ...extra,
        tags: extra.tags.includes('course') ? extra.tags : ['course', ...extra.tags],
      })
    }
  }

  // 5. Fallback beat recap cards if lesson had pure narration
  if (cards.length === 0) {
    for (const beat of state.beats.slice(0, 8)) {
      pushCard({
        id: `beat-${beat.beatId}`,
        front: `${state.outline?.title ?? state.planningTopic ?? 'Course'} · Beat ${beat.beatSeq}`,
        back: beat.spokenScript,
        tags: ['course', 'beat'],
      })
    }
  }

  return cards
}

/**
 * Convert extracted study cards into a `practice_cards` widget spec for the Flashcards stage view.
 * @param state - projected course state.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns declarative JSON spec accepted by `PracticeCardsWidget`.
 */
export function buildCourseFlashcardsWidgetSpec(
  state: CourseState,
  extraCards?: readonly CourseStudyCard[],
): Readonly<Record<string, JsonValue>> {
  const studyCards = extractCourseFlashcards(state, extraCards)
  return {
    deckTitle: state.outline?.title ?? state.planningTopic ?? 'Review Deck',
    cards: studyCards.map(card => ({
      id: card.id,
      kind: 'flashcard',
      front: card.front,
      back: card.back,
      ...(card.reading === undefined ? {} : { reading: card.reading }),
      tags: [...card.tags],
    })),
  }
}

/**
 * Synthesize a concept-centric `mindmap` widget spec representing the lesson knowledge
 * (title -> included chapters, mindmap widget concept trees, canvas annotated terms,
 * timeline milestones, and STEM artifacts) for the Mindmap view.
 * @param state - projected course state.
 * @param language - optional BCP-47 language tag for localized section labels.
 * @returns declarative JSON spec accepted by `MindmapWidget`.
 */
export function synthesizeCourseMindmapSpec(
  state: CourseState,
  language?: string,
): Readonly<Record<string, JsonValue>> {
  const copy = resolveExportCopy(state, language)
  const title = state.outline?.title ?? state.planningTopic ?? copy.notesTitle
  const nodes: Array<Record<string, JsonValue>> = [
    {
      id: 'course-root',
      label: title,
      ...(state.lastSummary ? { summary: state.lastSummary } : {}),
    },
  ]
  const seenLabels = new Set<string>([title.trim().toLowerCase()])
  const addNode = (node: Record<string, JsonValue>, dedupe = false): boolean => {
    const rawLabel = node.label
    const label = typeof rawLabel === 'string' ? rawLabel.trim().toLowerCase() : ''
    if (label.length === 0) return false
    if (dedupe && seenLabels.has(label)) return false
    seenLabels.add(label)
    nodes.push(node)
    return true
  }

  // Include chapters if defined
  const chapters = state.outline?.chapters ?? state.planningChapters ?? []
  for (const ch of chapters) {
    if (!ch.included) continue
    addNode({
      id: `ch-${ch.chapterId}`,
      parentId: 'course-root',
      label: ch.title,
      ...(ch.summary ? { summary: ch.summary } : {}),
    })
  }

  // Prefer substantive concept nodes over generic stage-module scaffolding
  if (state.stage !== undefined) {
    for (const modId of state.stage.moduleOrder) {
      const mod = state.stage.modules[modId]
      if (mod === undefined) continue
      if (mod.kind === 'widget' && mod.widgetType === 'mindmap') {
        const mm = parseMindmapSpec(mod.spec)
        const idMap = new Map<string, string>()
        for (const n of mm.nodes) {
          idMap.set(n.id, n.id === mm.rootId ? 'course-root' : `mm-${mod.moduleId}-${n.id}`)
        }
        for (const n of mm.nodes) {
          if (n.id === mm.rootId) continue
          const mappedParent = typeof n.parentId === 'string'
            ? (idMap.get(n.parentId) ?? 'course-root')
            : 'course-root'
          const mappedId = idMap.get(n.id)
          if (mappedId === undefined) continue
          addNode({
            id: mappedId,
            parentId: mappedParent,
            label: n.label,
            ...(n.summary ? { summary: n.summary } : {}),
            ...(n.badge ? { badge: n.badge } : {}),
          }, true)
        }
        continue
      }
      if (mod.kind === 'canvas') {
        const termEntries = mod.blocks.flatMap(block => block.annotations ?? [])
        if (termEntries.length > 0) {
          const groupId = `mod-${mod.moduleId}`
          addNode({
            id: groupId,
            parentId: 'course-root',
            label: mod.title,
          })
          for (const block of mod.blocks.slice(0, 6)) {
            const blockTerms = block.annotations ?? []
            if (blockTerms.length > 0) {
              for (const term of blockTerms.slice(0, 4)) {
                if (seenLabels.has(term.term.trim().toLowerCase())) continue
                addNode({
                  id: `term-${mod.moduleId}-${block.blockId}-${term.term}`,
                  parentId: groupId,
                  label: term.term,
                  summary: term.note,
                })
              }
            } else if (block.title !== undefined && block.title.trim().length > 0) {
              addNode({
                id: `blk-${mod.moduleId}-${block.blockId}`,
                parentId: groupId,
                label: block.title,
                summary: block.content.slice(0, 140),
              })
            }
          }
        } else {
          const modNodeId = `mod-${mod.moduleId}`
          addNode({ id: modNodeId, parentId: 'course-root', label: mod.title })
          for (const block of mod.blocks.slice(0, 6)) {
            addNode({
              id: `blk-${mod.moduleId}-${block.blockId}`,
              parentId: modNodeId,
              label: block.title ?? block.blockId,
              summary: block.content.slice(0, 140),
            })
          }
        }
      } else if (mod.kind === 'widget' && mod.widgetType === 'timeline') {
        const tl = parseTimelineSpec(mod.spec)
        const modNodeId = `mod-${mod.moduleId}`
        addNode({ id: modNodeId, parentId: 'course-root', label: mod.title })
        for (const ev of tl.events.slice(0, 6)) {
          addNode({
            id: `ev-${mod.moduleId}-${ev.id}`,
            parentId: modNodeId,
            label: `${ev.date} ${ev.title}`,
            summary: ev.summary,
          })
        }
      } else if (mod.kind === 'lab' || mod.kind === 'studio') {
        addNode({ id: `mod-${mod.moduleId}`, parentId: 'course-root', label: mod.title })
      }
    }
  }

  // Legacy STEM panes
  if (state.math.steps.length > 0) {
    nodes.push({ id: 'legacy-math', parentId: 'course-root', label: copy.mathHeading, badge: `${state.math.steps.length}` })
    for (const step of state.math.steps.slice(0, 6)) {
      nodes.push({
        id: `m-${step.stepId}`,
        parentId: 'legacy-math',
        label: step.label ?? step.stepId,
        summary: step.latex,
      })
    }
  }
  const codeEntries = Object.entries(state.code.files)
  if (codeEntries.length > 0) {
    nodes.push({ id: 'legacy-code', parentId: 'course-root', label: copy.codeHeading, badge: `${codeEntries.length}` })
    for (const [fp, file] of codeEntries.slice(0, 6)) {
      nodes.push({
        id: `code-${fp}`,
        parentId: 'legacy-code',
        label: fp,
        summary: file.language,
      })
    }
  }
  if (state.sim !== null) {
    nodes.push({
      id: `sim-${state.sim.simId}`,
      parentId: 'course-root',
      label: state.sim.title,
      badge: state.sim.renderer,
    })
  }

  return {
    rootId: 'course-root',
    layout: 'tree-right',
    nodes,
    activeNodeId: 'course-root',
  }
}

/**
 * Render the entire course session as clean illustrated Markdown study notes.
 * @param state - projected course state.
 * @param language - optional BCP-47 language code for localized headings and labels.
 * @returns UTF-8 Markdown document.
 */
export function exportCourseMarkdown(state: CourseState, language?: string): string {
  const copy = resolveExportCopy(state, language)
  const title = state.outline?.title ?? state.planningTopic ?? copy.defaultTitle
  const lines: string[] = [`# ${title}`, '']
  if (state.pedagogyMode !== undefined) {
    lines.push(`> ${copy.pedagogyModeLabel}: ${copy.pedagogyModeValueLabel(state.pedagogyMode)}`)
    lines.push('')
  }
  if (state.lastSummary !== null) {
    lines.push(`## ${copy.summaryHeading}`, '', state.lastSummary, '')
  }

  const chapters = state.outline?.chapters ?? state.planningChapters ?? []
  if (chapters.length > 0) {
    lines.push(`## ${copy.outlineHeading}`, '')
    for (const ch of chapters) {
      lines.push(`- [${ch.included ? 'x' : ' '}] **${ch.title}**${ch.summary ? ` — ${ch.summary}` : ''}`)
    }
    lines.push('')
  }

  if (state.stage !== undefined && state.stage.moduleOrder.length > 0) {
    lines.push(`## ${copy.stageHeading}`, '')
    for (const modId of state.stage.moduleOrder) {
      const mod = state.stage.modules[modId]
      if (mod === undefined) continue
      lines.push(`### ${mod.title} (${copy.moduleKindLabel(mod.kind)})`, '')
      if (mod.kind === 'canvas') {
        if (mod.markdown) lines.push(shiftMarkdownHeadings(mod.markdown, 4), '')
        for (const block of mod.blocks) {
          if (block.title) lines.push(`#### ${block.title}`, '')
          if (isSafeImageSrc(block.imageUrl)) {
            lines.push(`![${block.imageAlt ?? block.title ?? mod.title}](${block.imageUrl.trim()})`, '')
          }
          if (block.content.trim().length > 0) {
            lines.push(block.content, '')
          }
          if (block.parallelContent) {
            lines.push(`> **${block.parallelLabel ?? copy.translationFallback}:** ${block.parallelContent}`, '')
          }
          if (block.annotations && block.annotations.length > 0) {
            for (const ann of block.annotations) {
              lines.push(`- **${ann.term}**${ann.reading ? ` (${ann.reading})` : ''}: ${ann.note}`)
            }
            lines.push('')
          }
        }
      } else if (mod.kind === 'lab') {
        for (const file of Object.values(mod.files)) {
          lines.push(`#### ${file.filePath}`, '', `\`\`\`${file.language}`, file.content, '```', '')
          if (file.runOutput && file.runOutput.stdout.trim().length > 0) {
            lines.push('```text', file.runOutput.stdout.trim(), '```', '')
          }
        }
      } else if (mod.kind === 'source') {
        const pageSuffix = mod.page ? ` · ${copy.pageLabel(mod.page)}` : ''
        lines.push(`- ${copy.sourceLabel(mod.sourceKind)}: \`${mod.uri}\`${pageSuffix}`)
        const sourceImg = resolveSourceImageUrl(mod)
        if (sourceImg !== undefined) {
          lines.push('', `![${mod.title}](${sourceImg})`)
        }
        if (mod.excerpt) lines.push('', `> ${mod.excerpt}`)
        if (mod.caption) lines.push('', mod.caption)
        lines.push('')
      } else if (mod.kind === 'widget') {
        if (mod.widgetType === 'whiteboard') {
          const wb = parseWhiteboardSpec(mod.spec)
          if (wb.prompt !== undefined && wb.prompt.length > 0) lines.push(`> ${wb.prompt}`, '')
        } else if (mod.widgetType === 'mindmap') {
          const mm = parseMindmapSpec(mod.spec)
          for (const node of mm.nodes.slice(0, 10)) {
            if (node.summary !== undefined && node.summary.length > 0) {
              lines.push(`- **${node.label}**: ${node.summary}`)
            }
          }
          lines.push('')
        } else if (mod.widgetType === 'timeline') {
          const tl = parseTimelineSpec(mod.spec)
          for (const ev of tl.events.slice(0, 10)) {
            lines.push(`- **${ev.date} · ${ev.title}** — ${ev.summary}`)
          }
          lines.push('')
        } else if (mod.widgetType === 'roleplay_stage') {
          const rp = parseRoleplaySpec(mod.spec)
          if (rp.setting.length > 0) lines.push(`> ${rp.setting}`, '')
          for (const entry of rp.phrasebook.slice(0, 8)) {
            const rd = entry.reading !== undefined ? ` (*${entry.reading}*)` : ''
            lines.push(`- **${entry.phrase}**${rd} — ${entry.meaning}`)
          }
          lines.push('')
        } else if (mod.widgetType === 'practice_cards') {
          const pc = parsePracticeCardsSpec(mod.spec)
          if (pc.prompt !== undefined && pc.prompt.length > 0) lines.push(`> ${pc.prompt}`, '')
          lines.push(`- ${copy.deckLabel(pc.deckTitle ?? mod.title, pc.cards.length)}`, '')
        } else if (mod.widgetType === 'tikz_diagram') {
          const td = parseTikzDiagramSpec(mod.spec)
          if (td.caption !== undefined && td.caption.length > 0) {
            lines.push(td.caption, '')
          }
          if (td.compiledSvgDataUrl !== undefined) {
            lines.push(`![${td.caption ?? mod.title}](${td.compiledSvgDataUrl})`, '')
          }
          if (td.equations.length > 0) {
            lines.push(`**${copy.tikzEquationsLabel}**`, '')
            for (const eq of td.equations) {
              lines.push(`$$${stripOuterMathDelimiters(eq)}$$`)
            }
            lines.push('')
          }
          if (td.annotations.length > 0) {
            lines.push(`**${copy.tikzAnnotationsLabel}**`, '')
            for (const ann of td.annotations) {
              const coord = ann.coordinate !== undefined ? ` (\`${ann.coordinate}\`)` : ''
              const eq = ann.equation !== undefined ? ` — $${stripOuterMathDelimiters(ann.equation)}$` : ''
              const note = ann.note !== undefined ? `: ${ann.note}` : ''
              lines.push(`- **${ann.label}**${coord}${eq}${note}`)
            }
            lines.push('')
          }
          if (td.tikzCode.trim().length > 0) {
            lines.push('```latex', td.tikzCode.trim(), '```', '')
          }
        } else {
          lines.push(copy.widgetFallback(mod.widgetType), '')
        }
      }
    }
  }

  if (state.math.steps.length > 0) {
    lines.push(`## ${copy.mathHeading}`, '')
    for (const step of state.math.steps) {
      lines.push(`- ${step.label ? `**${step.label}**: ` : ''}$$${step.latex}$$`)
    }
    lines.push('')
  }

  const legacyFiles = Object.values(state.code.files)
  if (legacyFiles.length > 0) {
    lines.push(`## ${copy.codeHeading}`, '')
    for (const file of legacyFiles) {
      lines.push(`### ${file.filePath}`, '', `\`\`\`${file.language}`, file.content, '```', '')
    }
  }

  if (state.beats.length > 0) {
    lines.push(`## ${copy.transcriptHeading}`, '')
    for (const beat of state.beats) {
      const speakerPrefix = beat.speaker ? `[${copy.speakerLabel(beat.speaker)}] ` : ''
      lines.push(`${beat.beatSeq}. ${speakerPrefix}${beat.spokenScript}`)
    }
    lines.push('')
  }

  return `${lines.join('\n').trim()}\n`
}

/**
 * Render extracted course flashcards as an Anki-importable UTF-8 CSV file with
 * BOM, import directives (`#separator`, `#html`, `#tags column`), MathJax math
 * delimiters, HTML escaping, `<br>` line breaks, and formula-injection protection.
 * @param state - projected course state.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns Anki-compatible CSV text.
 */
export function exportCourseAnkiCsv(
  state: CourseState,
  extraCards?: readonly CourseStudyCard[],
): string {
  const cards = extractCourseFlashcards(state, extraCards)
  const rows = [
    '#separator:comma',
    '#html:true',
    '#tags column:3',
  ]
  for (const card of cards) {
    const front = card.reading ? `${card.front} (${card.reading})` : card.front
    rows.push([
      escapeCsvField(formatAnkiFieldHtml(front)),
      escapeCsvField(formatAnkiFieldHtml(card.back)),
      escapeCsvField(normalizeAnkiTags(card.tags)),
    ].join(','))
  }
  return `\uFEFF${rows.join('\n')}\n`
}

function buildOfflineNotesHtml(state: CourseState, copy: ExportCopy): string {
  const sections: string[] = []
  if (state.lastSummary !== null && state.lastSummary.trim().length > 0) {
    sections.push(
      `<article class="card"><h2>${escapeHtml(copy.summaryHeading)}</h2>${renderRichMarkdownHtml(state.lastSummary, copy)}</article>`,
    )
  }

  const chapters = state.outline?.chapters ?? state.planningChapters ?? []
  if (chapters.length > 0) {
    const items = chapters.map(ch =>
      `<li>${ch.included ? '☑' : '☐'} <strong>${escapeHtml(ch.title)}</strong>${ch.summary ? ` — ${renderInlineRichHtml(ch.summary, copy)}` : ''}</li>`,
    ).join('')
    sections.push(`<article class="card"><h2>${escapeHtml(copy.outlineHeading)}</h2><ul class="checklist">${items}</ul></article>`)
  }

  if (state.stage !== undefined && state.stage.moduleOrder.length > 0) {
    for (const modId of state.stage.moduleOrder) {
      const mod = state.stage.modules[modId]
      if (mod === undefined) continue
      const inner: string[] = [
        `<div class="mod-head"><h2>${escapeHtml(mod.title)}</h2><span class="pill">${escapeHtml(copy.moduleKindLabel(mod.kind))}</span></div>`,
      ]
      if (mod.kind === 'canvas') {
        if (mod.markdown) inner.push(renderRichMarkdownHtml(shiftMarkdownHeadings(mod.markdown, 2), copy))
        for (const block of mod.blocks) {
          const blockParts: string[] = []
          if (block.title) blockParts.push(`<h3>${renderInlineRichHtml(block.title, copy)}</h3>`)
          if (isOfflineDataImageSrc(block.imageUrl)) {
            blockParts.push(
              `<figure class="media"><img class="note-img" src="${escapeHtml(block.imageUrl.trim())}" alt="${escapeHtml(block.imageAlt ?? block.title ?? mod.title)}"></figure>`,
            )
          } else if (isRemoteHttpImageSrc(block.imageUrl)) {
            blockParts.push(
              `<p class="muted">${renderOfflineRemoteImagePlaceholder(block.imageAlt ?? block.title ?? mod.title, block.imageUrl, copy)}</p>`,
            )
          }
          if (block.content.trim().length > 0) {
            blockParts.push(renderRichMarkdownHtml(block.content, copy))
          }
          if (block.parallelContent) {
            blockParts.push(
              `<blockquote><strong>${escapeHtml(block.parallelLabel ?? copy.translationFallback)}:</strong> ${renderInlineRichHtml(block.parallelContent, copy)}</blockquote>`,
            )
          }
          if (block.annotations && block.annotations.length > 0) {
            const notes = block.annotations.map(ann =>
              `<li><strong>${escapeHtml(ann.term)}</strong>${ann.reading ? ` <em>(${escapeHtml(ann.reading)})</em>` : ''}: ${renderInlineRichHtml(ann.note, copy)}</li>`,
            ).join('')
            blockParts.push(`<ul class="terms">${notes}</ul>`)
          }
          inner.push(`<div class="subblock">${blockParts.join('')}</div>`)
        }
      } else if (mod.kind === 'lab') {
        for (const file of Object.values(mod.files)) {
          inner.push(`<h3>${escapeHtml(file.filePath)}</h3><pre class="code-block"><code>${escapeHtml(file.content)}</code></pre>`)
          if (file.runOutput && file.runOutput.stdout.trim().length > 0) {
            inner.push(`<pre class="code-out">${escapeHtml(file.runOutput.stdout.trim())}</pre>`)
          }
        }
      } else if (mod.kind === 'source') {
        const pageSuffix = mod.page ? ` · ${copy.pageLabel(mod.page)}` : ''
        inner.push(`<p class="muted">${escapeHtml(copy.sourceLabel(mod.sourceKind))}: <code>${escapeHtml(mod.uri)}</code>${escapeHtml(pageSuffix)}</p>`)
        const sourceImg = resolveSourceImageUrl(mod)
        if (isOfflineDataImageSrc(sourceImg)) {
          inner.push(`<figure class="media"><img class="note-img" src="${escapeHtml(sourceImg)}" alt="${escapeHtml(mod.title)}"></figure>`)
        } else if (isRemoteHttpImageSrc(sourceImg)) {
          inner.push(`<p class="muted">${renderOfflineRemoteImagePlaceholder(mod.title, sourceImg, copy)}</p>`)
        }
        if (mod.excerpt) inner.push(`<blockquote>${renderInlineRichHtml(mod.excerpt, copy)}</blockquote>`)
        if (mod.caption) inner.push(`<p>${renderInlineRichHtml(mod.caption, copy)}</p>`)
      } else if (mod.kind === 'widget') {
        if (mod.widgetType === 'mindmap') {
          const mm = parseMindmapSpec(mod.spec)
          const items = mm.nodes.filter(n => n.summary).slice(0, 12).map(n =>
            `<li><strong>${escapeHtml(n.label)}</strong>: ${renderInlineRichHtml(n.summary ?? '', copy)}</li>`,
          ).join('')
          if (items.length > 0) inner.push(`<ul>${items}</ul>`)
        } else if (mod.widgetType === 'timeline') {
          const tl = parseTimelineSpec(mod.spec)
          const items = tl.events.slice(0, 12).map(ev =>
            `<li><strong>${escapeHtml(ev.date)} · ${escapeHtml(ev.title)}</strong> — ${renderInlineRichHtml(ev.summary, copy)}</li>`,
          ).join('')
          if (items.length > 0) inner.push(`<ul>${items}</ul>`)
        } else if (mod.widgetType === 'roleplay_stage') {
          const rp = parseRoleplaySpec(mod.spec)
          if (rp.setting.length > 0) inner.push(`<blockquote>${renderInlineRichHtml(rp.setting, copy)}</blockquote>`)
          const items = rp.phrasebook.slice(0, 8).map(entry =>
            `<li><strong>${escapeHtml(entry.phrase)}</strong>${entry.reading ? ` <em>(${escapeHtml(entry.reading)})</em>` : ''} — ${renderInlineRichHtml(entry.meaning, copy)}</li>`,
          ).join('')
          if (items.length > 0) inner.push(`<ul>${items}</ul>`)
        } else if (mod.widgetType === 'practice_cards') {
          const pc = parsePracticeCardsSpec(mod.spec)
          if (pc.prompt) inner.push(`<blockquote>${renderInlineRichHtml(pc.prompt, copy)}</blockquote>`)
          inner.push(`<p>${escapeHtml(copy.deckLabel(pc.deckTitle ?? mod.title, pc.cards.length))}</p>`)
        } else if (mod.widgetType === 'whiteboard') {
          const wb = parseWhiteboardSpec(mod.spec)
          if (wb.prompt) inner.push(`<blockquote>${renderInlineRichHtml(wb.prompt, copy)}</blockquote>`)
        } else if (mod.widgetType === 'tikz_diagram') {
          const td = parseTikzDiagramSpec(mod.spec)
          const figParts: string[] = []
          if (isOfflineDataImageSrc(td.compiledSvgDataUrl)) {
            figParts.push(
              `<img class="note-img" src="${escapeHtml(td.compiledSvgDataUrl)}" alt="${escapeHtml(td.caption ?? mod.title)}">`,
            )
          }
          if (td.caption !== undefined && td.caption.length > 0) {
            figParts.push(`<figcaption class="muted">${renderInlineRichHtml(td.caption, copy)}</figcaption>`)
          }
          if (figParts.length > 0) {
            inner.push(`<figure class="tikz-figure">${figParts.join('')}</figure>`)
          }
          if (td.equations.length > 0) {
            const eqHtml = td.equations.map(eq => renderLatexToSafeMathMl(stripOuterMathDelimiters(eq), true)).join('')
            inner.push(`<div class="tikz-equations"><div class="step-label">${escapeHtml(copy.tikzEquationsLabel)}</div>${eqHtml}</div>`)
          }
          if (td.annotations.length > 0) {
            const annItems = td.annotations.map((ann) => {
              const coord = ann.coordinate !== undefined ? ` <code class="coord-badge">${escapeHtml(ann.coordinate)}</code>` : ''
              const eq = ann.equation !== undefined ? ` — ${renderLatexToSafeMathMl(stripOuterMathDelimiters(ann.equation), false)}` : ''
              const note = ann.note !== undefined ? `: ${renderInlineRichHtml(ann.note, copy)}` : ''
              return `<li><strong>${escapeHtml(ann.label)}</strong>${coord}${eq}${note}</li>`
            }).join('')
            inner.push(`<div class="step-label">${escapeHtml(copy.tikzAnnotationsLabel)}</div><ul class="terms">${annItems}</ul>`)
          }
          if (td.tikzCode.trim().length > 0) {
            inner.push(
              `<details class="tikz-source"><summary>${escapeHtml(copy.tikzSourceLabel)}</summary><pre class="code-block"><code>${escapeHtml(td.tikzCode.trim())}</code></pre></details>`,
            )
          }
        } else {
          inner.push(`<p>${renderInlineRichHtml(copy.widgetFallback(mod.widgetType), copy)}</p>`)
        }
      }
      sections.push(`<article class="card">${inner.join('')}</article>`)
    }
  }

  if (state.math.steps.length > 0) {
    const stepsHtml = state.math.steps.map(step =>
      `<div class="math-step">${step.label ? `<div class="step-label">${escapeHtml(step.label)}</div>` : ''}${renderLatexToSafeMathMl(step.latex, true)}</div>`,
    ).join('')
    sections.push(`<article class="card"><h2>${escapeHtml(copy.mathHeading)}</h2>${stepsHtml}</article>`)
  }

  const legacyFiles = Object.values(state.code.files)
  if (legacyFiles.length > 0) {
    const blocks = legacyFiles.map(file =>
      `<h3>${escapeHtml(file.filePath)}</h3><pre class="code-block"><code>${escapeHtml(file.content)}</code></pre>`,
    ).join('')
    sections.push(`<article class="card"><h2>${escapeHtml(copy.codeHeading)}</h2>${blocks}</article>`)
  }

  return sections.length > 0
    ? sections.join('')
    : `<article class="card"><p>${escapeHtml(copy.emptyNotes)}</p></article>`
}

/**
 * Render a 100% self-contained single-file offline interactive HTML courseware bundle
 * (zero network dependencies, strict SHA-256 CSP, data-URI-only images, structured notes
 * with native MathML, transcript, and interactive flip flashcards).
 * @param state - projected course state.
 * @param language - optional BCP-47 language code; auto-detects Chinese vs English from content when omitted.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns complete HTML5 document string.
 */
export function exportCourseOfflineHtml(
  state: CourseState,
  language?: string,
  extraCards?: readonly CourseStudyCard[],
): string {
  const copy = resolveExportCopy(state, language)
  const title = state.outline?.title ?? state.planningTopic ?? copy.notesTitle
  const cards = extractCourseFlashcards(state, extraCards).map(card => ({
    frontHtml: renderInlineRichHtml(card.front, copy),
    backHtml: renderInlineRichHtml(card.back, copy),
    ...(card.reading === undefined ? {} : { reading: card.reading }),
  }))
  const safeCardsJson = JSON.stringify(cards).replace(/</g, '\\u003c')
  const safeCopyJson = JSON.stringify({
    emptyFlashcards: copy.emptyFlashcards,
    answerBadge: copy.answerBadge,
    promptBadge: copy.promptBadge,
  }).replace(/</g, '\\u003c')
  const notesHtml = buildOfflineNotesHtml(state, copy)
  const safeBeatsHtml = state.beats.map(beat =>
    `<div class="beat"><span class="badge">#${beat.beatSeq}${beat.speaker ? ` · ${escapeHtml(copy.speakerLabel(beat.speaker))}` : ''}</span><p>${escapeHtml(beat.spokenScript)}</p></div>`,
  ).join('')

  const inlineScript = `
(function(){
  var cards=${safeCardsJson};
  var copy=${safeCopyJson};
  var idx=0,flipped=false;
  document.querySelectorAll('.tab[data-tab]').forEach(function(btn){
    btn.addEventListener('click',function(){
      var id=btn.getAttribute('data-tab');
      document.querySelectorAll('.tab[data-tab]').forEach(function(b){b.classList.toggle('active',b===btn)});
      document.querySelectorAll('.panel').forEach(function(p){p.classList.toggle('active',p.id==='panel-'+id)});
    });
  });
  function renderCard(){
    var el=document.getElementById('fc-card');
    el.textContent='';
    if(!cards.length){el.textContent=copy.emptyFlashcards;return;}
    var c=cards[idx];
    var badge=document.createElement('div');
    badge.className='badge';
    badge.textContent=(idx+1)+' / '+cards.length+(flipped?copy.answerBadge:copy.promptBadge);
    var body=document.createElement('div');
    body.innerHTML=flipped?c.backHtml:c.frontHtml;
    el.appendChild(badge);
    el.appendChild(body);
    if(c.reading){
      var rd=document.createElement('div');
      rd.style.fontSize='13px';rd.style.opacity='0.75';rd.style.marginTop='6px';
      rd.textContent=c.reading;
      el.appendChild(rd);
    }
  }
  document.getElementById('fc-card').addEventListener('click',function(){flipped=!flipped;renderCard();});
  document.getElementById('fc-flip').addEventListener('click',function(){flipped=!flipped;renderCard();});
  document.getElementById('fc-prev').addEventListener('click',function(){if(cards.length){idx=(idx-1+cards.length)%cards.length;flipped=false;renderCard();}});
  document.getElementById('fc-next').addEventListener('click',function(){if(cards.length){idx=(idx+1)%cards.length;flipped=false;renderCard();}});
  renderCard();
})();
`
  const scriptSha256 = computeSha256Base64(inlineScript)
  const cspPolicy = `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${scriptSha256}'`

  return `<!DOCTYPE html>
<html lang="${escapeHtml(copy.lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${cspPolicy}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{--bg:#f8fafc;--card:#ffffff;--ink:#0f172a;--muted:#475569;--border:#cbd5e1;--accent:#2563eb;--soft:#eff6ff}
@media(prefers-color-scheme:dark){:root{--bg:#0f172a;--card:#1e293b;--ink:#f1f5f9;--muted:#94a3b8;--border:#334155;--accent:#60a5fa;--soft:#172554}}
*{box-sizing:border-box}body{margin:0;font:15px/1.65 system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--ink)}
header{padding:20px 24px;border-bottom:1px solid var(--border);background:var(--card);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
h1{margin:0;font-size:20px;font-weight:500}h2{margin:0 0 10px;font-size:17px;font-weight:500}h3{margin:12px 0 6px;font-size:15px;font-weight:500}
p{margin:6px 0}ul{margin:6px 0;padding-left:20px}blockquote{margin:8px 0;padding:8px 12px;border-left:3px solid var(--accent);background:var(--soft);border-radius:6px}
.tabs{display:flex;flex-wrap:wrap;gap:8px}.tab{padding:6px 14px;border-radius:999px;border:1px solid var(--border);background:var(--bg);color:var(--ink);cursor:pointer;font-size:13px}
.tab.active{background:var(--accent);border-color:var(--accent);color:#fff}
main{max-width:920px;margin:20px auto;padding:0 16px 40px}.panel{display:none}.panel.active{display:block}
.card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:18px;margin-bottom:14px}
.mod-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}.mod-head h2{margin:0}
.pill{font-size:12px;padding:2px 8px;border-radius:999px;background:var(--soft);color:var(--accent)}
.subblock{padding-top:10px;margin-top:10px;border-top:1px solid var(--border)}
.checklist{list-style:none;padding-left:0}.checklist li{margin:4px 0}
.muted{color:var(--muted);font-size:13px}
.media{margin:10px 0}.note-img{max-width:100%;height:auto;border-radius:8px;border:1px solid var(--border);display:block}
.tikz-figure{margin:12px 0;padding:14px;border:1px solid var(--border);border-radius:10px;background:#fff;text-align:center}
.tikz-figure .note-img{margin:0 auto}
.tikz-figure figcaption{margin-top:8px}
.tikz-equations{margin:10px 0}
.tikz-source{margin:10px 0}.tikz-source summary{cursor:pointer;font-size:13px;color:var(--muted)}
.coord-badge{font-size:12px;padding:1px 6px;border-radius:4px;background:var(--soft);color:var(--accent)}
.remote-img-placeholder{display:inline-block;padding:4px 8px;border-radius:6px;border:1px dashed var(--border);background:var(--bg);color:var(--muted);font-size:13px;word-break:break-all}
.code-block,.code-out{white-space:pre-wrap;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,monospace;font-size:13px;margin:8px 0;padding:10px 12px;border-radius:8px;background:var(--bg);border:1px solid var(--border)}
.math-step{padding:8px 0;border-top:1px solid var(--border)}.math-step:first-of-type{border-top:none}.step-label{font-size:13px;color:var(--muted);margin-bottom:4px}
.math-block{display:flex;justify-content:center;margin:10px 0;overflow-x:auto}
math.math-display{display:block;font-size:1.12em;margin:0}
math.math-inline{font-size:1.03em}
.math-nowrap{white-space:nowrap}
.beat{padding:10px 14px;border-left:3px solid var(--accent);background:var(--card);border-radius:8px;margin-bottom:10px}
.badge{display:inline-block;font-size:12px;color:var(--accent);font-weight:500;margin-bottom:4px}
.flashcard{min-height:180px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;cursor:pointer;font-size:18px;gap:8px}
.fc-controls{display:flex;gap:8px;justify-content:center;margin-top:12px}
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(title)}</h1>
  <nav class="tabs" role="tablist">
    <button class="tab active" data-tab="notes">${escapeHtml(copy.notesTab)}</button>
    <button class="tab" data-tab="transcript">${escapeHtml(copy.transcriptTab)} (${state.beats.length})</button>
    <button class="tab" data-tab="flashcards">${escapeHtml(copy.flashcardsTab)} (${cards.length})</button>
  </nav>
</header>
<main>
  <section id="panel-notes" class="panel active">${notesHtml}</section>
  <section id="panel-transcript" class="panel">${safeBeatsHtml || `<div class="card">${escapeHtml(copy.emptyTranscript)}</div>`}</section>
  <section id="panel-flashcards" class="panel">
    <div id="fc-card" class="card flashcard"></div>
    <div class="fc-controls">
      <button class="tab" id="fc-prev">${escapeHtml(copy.prev)}</button>
      <button class="tab active" id="fc-flip">${escapeHtml(copy.flip)}</button>
      <button class="tab" id="fc-next">${escapeHtml(copy.next)}</button>
    </div>
  </section>
</main>
<script>${inlineScript}</script>
</body>
</html>
`
}

/**
 * Build a complete take-away export artifact in the requested format (`markdown`, `anki_csv`, `offline_html`, or `latex_tex`).
 * `latex_pdf` requires Host LuaLaTeX compilation and throws `CourseError` with `COURSE_LATEX_UNAVAILABLE` synchronously.
 * @param state - projected course state.
 * @param format - target export format.
 * @param language - optional BCP-47 language code for localized notes and offline HTML chrome.
 * @param extraCards - optional persisted session flashcards (e.g. from `learner_memory`).
 * @returns filename, MIME type, encoding, and serialized file contents.
 */
export function buildCourseExportArtifact(
  state: CourseState,
  format: CourseExportFormat,
  language?: string,
  extraCards?: readonly CourseStudyCard[],
): CourseExportValue {
  const slug = slugifyFilename(state.outline?.title ?? state.planningTopic ?? 'interactive-course')
  switch (format) {
    case 'markdown':
      return {
        filename: `${slug}-notes.md`,
        mimeType: 'text/markdown;charset=utf-8',
        content: exportCourseMarkdown(state, language),
      }
    case 'anki_csv':
      return {
        filename: `${slug}-anki.csv`,
        mimeType: 'text/csv;charset=utf-8',
        content: exportCourseAnkiCsv(state, extraCards),
      }
    case 'offline_html':
      return {
        filename: `${slug}-courseware.html`,
        mimeType: 'text/html;charset=utf-8',
        content: exportCourseOfflineHtml(state, language, extraCards),
      }
    case 'latex_tex':
      return {
        filename: `${slug}-handout.tex`,
        mimeType: 'text/x-tex;charset=utf-8',
        content: exportCourseLatex(state, { language, extraCards }),
        encoding: 'utf8',
      }
    case 'latex_pdf':
      throw new CourseError(
        'PDF export requires Host LuaLaTeX compilation (call course.exportCourse on the Host).',
        'COURSE_LATEX_UNAVAILABLE',
      )
  }
}
