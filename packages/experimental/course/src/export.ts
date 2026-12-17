/**
 * Pure multi-view projection builders and take-away course exporters
 * (`markdown`, `anki_csv`, and zero-network self-contained `offline_html`).
 * Zero Node or DOM dependencies so Host exports and Client multi-view tabs share one truth.
 * @module @deepseek-ai/dsh-course/export
 */

import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { CourseExportFormat, CourseExportValue, CourseState } from './types.ts'
import {
  parseMindmapSpec,
  parsePracticeCardsSpec,
  parseRoleplaySpec,
  parseTimelineSpec,
  parseWhiteboardSpec,
  type FlashcardPracticeCard,
} from './widget-protocol.ts'

/** One study flashcard extracted from a course session for review or Anki export. */
export interface CourseStudyCard {
  readonly id: string
  readonly front: string
  readonly back: string
  readonly reading?: string | undefined
  readonly tags: readonly string[]
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function escapeCsvField(text: string): string {
  const normalized = text.replace(/\r?\n/g, ' ')
  if (/[",]/.test(normalized)) {
    return `"${normalized.replaceAll('"', '""')}"`
  }
  return normalized
}

function slugifyFilename(title: string): string {
  const clean = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return clean.length > 0 ? clean : 'interactive-course'
}

/**
 * Extract a deduplicated deck of review flashcards from all course state surfaces
 * (Annotated Canvas terms, Math steps, Practice Cards, Timeline milestones, Roleplay
 * phrasebooks, checkpoints, and beat takeaways).
 * @param state - projected course state.
 * @returns extracted flashcards ready for the Flashcards view, FSRS scheduling, or Anki export.
 */
export function extractCourseFlashcards(state: CourseState): readonly CourseStudyCard[] {
  const cards: CourseStudyCard[] = []
  const seen = new Set<string>()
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
            if (node.summary !== undefined && node.summary.trim().length > 0 && !node.missing) {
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
        back: step.latex,
        tags: ['course', 'math'],
      })
    }
  }

  // 3. Settled checkpoints
  for (const cp of state.settledCheckpoints) {
    if (cp.status === 'submitted' && cp.answer !== undefined && cp.answer.trim().length > 0) {
      pushCard({
        id: `cp-${cp.checkpointId}`,
        front: `Checkpoint (${cp.checkpointId})`,
        back: cp.answer,
        tags: ['course', 'checkpoint'],
      })
    }
  }

  // 4. Fallback beat recap cards if lesson had pure narration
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
 * @returns declarative JSON spec accepted by `PracticeCardsWidget`.
 */
export function buildCourseFlashcardsWidgetSpec(state: CourseState): Readonly<Record<string, JsonValue>> {
  const studyCards = extractCourseFlashcards(state)
  const deckCards: FlashcardPracticeCard[] = studyCards.map(card => ({
    id: card.id,
    kind: 'flashcard',
    front: card.front,
    back: card.back,
    ...(card.reading === undefined ? {} : { reading: card.reading }),
    tags: card.tags,
  }))
  return {
    deckTitle: state.outline?.title ?? state.planningTopic ?? 'Review Deck',
    cards: deckCards.map(c => ({
      id: c.id,
      kind: c.kind,
      front: c.front,
      back: c.back,
      ...(c.reading === undefined ? {} : { reading: c.reading }),
      ...(c.tags === undefined ? {} : { tags: [...c.tags] }),
    })),
  }
}

/**
 * Synthesize a panoramic `mindmap` widget spec representing the full lesson structure
 * (title -> chapters / stage modules / math steps / code files / beats) for the Mindmap view.
 * @param state - projected course state.
 * @returns declarative JSON spec accepted by `MindmapWidget`.
 */
export function synthesizeCourseMindmapSpec(state: CourseState): Readonly<Record<string, JsonValue>> {
  const title = state.outline?.title ?? state.planningTopic ?? 'Interactive Course'
  const nodes: Array<Record<string, JsonValue>> = [
    {
      id: 'course-root',
      label: title,
      ...(state.lastSummary ? { summary: state.lastSummary } : {}),
    },
  ]

  // Include chapters if defined
  const chapters = state.outline?.chapters ?? state.planningChapters ?? []
  for (const ch of chapters) {
    if (!ch.included) continue
    nodes.push({
      id: `ch-${ch.chapterId}`,
      parentId: 'course-root',
      label: ch.title,
      badge: 'Chapter',
      ...(ch.summary ? { summary: ch.summary } : {}),
    })
  }

  // Include dynamic stage modules and their key children
  if (state.stage !== undefined) {
    for (const modId of state.stage.moduleOrder) {
      const mod = state.stage.modules[modId]
      if (mod === undefined) continue
      const modNodeId = `mod-${mod.moduleId}`
      nodes.push({
        id: modNodeId,
        parentId: 'course-root',
        label: mod.title,
        badge: mod.kind,
      })
      if (mod.kind === 'canvas') {
        for (const block of mod.blocks.slice(0, 6)) {
          nodes.push({
            id: `blk-${mod.moduleId}-${block.blockId}`,
            parentId: modNodeId,
            label: block.title ?? block.blockId,
            summary: block.content.slice(0, 140),
          })
        }
      } else if (mod.kind === 'widget' && mod.widgetType === 'timeline') {
        const tl = parseTimelineSpec(mod.spec)
        for (const ev of tl.events.slice(0, 6)) {
          nodes.push({
            id: `ev-${mod.moduleId}-${ev.id}`,
            parentId: modNodeId,
            label: `${ev.date} ${ev.title}`,
            summary: ev.summary,
          })
        }
      }
    }
  }

  // Legacy STEM panes
  if (state.math.steps.length > 0) {
    nodes.push({ id: 'legacy-math', parentId: 'course-root', label: 'Math derivations', badge: `${state.math.steps.length}` })
    for (const step of state.math.steps.slice(0, 6)) {
      nodes.push({
        id: `m-${step.stepId}`,
        parentId: 'legacy-math',
        label: step.label ?? step.stepId,
        summary: step.latex,
      })
    }
  }
  const codePaths = Object.keys(state.code.files)
  if (codePaths.length > 0) {
    nodes.push({ id: 'legacy-code', parentId: 'course-root', label: 'Code lab', badge: `${codePaths.length}` })
    for (const fp of codePaths.slice(0, 6)) {
      nodes.push({
        id: `code-${fp}`,
        parentId: 'legacy-code',
        label: fp,
        summary: state.code.files[fp]?.language ?? 'code',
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
 * @returns UTF-8 Markdown document.
 */
export function exportCourseMarkdown(state: CourseState): string {
  const title = state.outline?.title ?? state.planningTopic ?? 'Interactive Course Notes'
  const lines: string[] = [`# ${title}`, '']
  if (state.pedagogyMode !== undefined) {
    lines.push(`> Pedagogy mode: \`${state.pedagogyMode}\``)
    lines.push('')
  }
  if (state.lastSummary !== null) {
    lines.push('## Summary', '', state.lastSummary, '')
  }

  const chapters = state.outline?.chapters ?? state.planningChapters ?? []
  if (chapters.length > 0) {
    lines.push('## Outline', '')
    for (const ch of chapters) {
      lines.push(`- [${ch.included ? 'x' : ' '}] **${ch.title}**${ch.summary ? ` — ${ch.summary}` : ''}`)
    }
    lines.push('')
  }

  if (state.stage !== undefined && state.stage.moduleOrder.length > 0) {
    lines.push('## Stage Notes & Materials', '')
    for (const modId of state.stage.moduleOrder) {
      const mod = state.stage.modules[modId]
      if (mod === undefined) continue
      lines.push(`### ${mod.title} (${mod.kind})`, '')
      if (mod.kind === 'canvas') {
        if (mod.markdown) lines.push(mod.markdown, '')
        for (const block of mod.blocks) {
          if (block.title) lines.push(`#### ${block.title}`, '')
          lines.push(block.content, '')
          if (block.parallelContent) {
            lines.push(`> **${block.parallelLabel ?? 'Translation'}:** ${block.parallelContent}`, '')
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
        lines.push(`- Source (${mod.sourceKind}): \`${mod.uri}\`${mod.page ? ` · Page ${mod.page}` : ''}`)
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
          lines.push(`- Deck: ${pc.deckTitle ?? mod.title} (${pc.cards.length} cards)`, '')
        } else {
          lines.push(`Interactive widget: \`${mod.widgetType}\``, '')
        }
      }
    }
  }

  if (state.math.steps.length > 0) {
    lines.push('## Math Derivations', '')
    for (const step of state.math.steps) {
      lines.push(`- ${step.label ? `**${step.label}**: ` : ''}$$${step.latex}$$`)
    }
    lines.push('')
  }

  const legacyFiles = Object.values(state.code.files)
  if (legacyFiles.length > 0) {
    lines.push('## Code Stage', '')
    for (const file of legacyFiles) {
      lines.push(`### ${file.filePath}`, '', `\`\`\`${file.language}`, file.content, '```', '')
    }
  }

  if (state.beats.length > 0) {
    lines.push('## Spoken Transcript', '')
    for (const beat of state.beats) {
      const speakerPrefix = beat.speaker ? `[${beat.speaker}] ` : ''
      lines.push(`${beat.beatSeq}. ${speakerPrefix}${beat.spokenScript}`)
    }
    lines.push('')
  }

  return `${lines.join('\n').trim()}\n`
}

/**
 * Render extracted course flashcards as an Anki-importable CSV file.
 * @param state - projected course state.
 * @returns RFC 4180 CSV text with header `Front,Back,Tags`.
 */
export function exportCourseAnkiCsv(state: CourseState): string {
  const cards = extractCourseFlashcards(state)
  const rows = ['Front,Back,Tags']
  for (const card of cards) {
    const front = card.reading ? `${card.front} (${card.reading})` : card.front
    rows.push([
      escapeCsvField(front),
      escapeCsvField(card.back),
      escapeCsvField(card.tags.join(' ')),
    ].join(','))
  }
  return `${rows.join('\n')}\n`
}

interface OfflineHtmlCopy {
  readonly lang: string
  readonly notesTab: string
  readonly transcriptTab: string
  readonly flashcardsTab: string
  readonly emptyTranscript: string
  readonly emptyFlashcards: string
  readonly prev: string
  readonly flip: string
  readonly next: string
  readonly answerBadge: string
  readonly promptBadge: string
}

const OFFLINE_HTML_COPY_ZH: OfflineHtmlCopy = {
  lang: 'zh',
  notesTab: '课程笔记',
  transcriptTab: '逐字稿',
  flashcardsTab: '互动闪卡',
  emptyTranscript: '本课程暂无逐字稿记录。',
  emptyFlashcards: '本课程未提取到复习闪卡。',
  prev: '上一张',
  flip: '翻转',
  next: '下一张',
  answerBadge: ' · 答案',
  promptBadge: ' · 题目',
}

const OFFLINE_HTML_COPY_EN: OfflineHtmlCopy = {
  lang: 'en',
  notesTab: 'Notes',
  transcriptTab: 'Transcript',
  flashcardsTab: 'Flashcards',
  emptyTranscript: 'No transcript beats recorded.',
  emptyFlashcards: 'No flashcards extracted for this lesson.',
  prev: 'Previous',
  flip: 'Flip',
  next: 'Next',
  answerBadge: ' · Answer',
  promptBadge: ' · Prompt',
}

function resolveOfflineHtmlCopy(state: CourseState, language?: string): OfflineHtmlCopy {
  const normalized = language?.trim().toLowerCase().split(/[-_]/)[0]
  if (normalized === 'zh') return OFFLINE_HTML_COPY_ZH
  if (normalized !== undefined && normalized.length > 0) {
    return normalized === 'en' ? OFFLINE_HTML_COPY_EN : { ...OFFLINE_HTML_COPY_EN, lang: normalized }
  }
  const sample = [
    state.outline?.title ?? '',
    state.planningTopic ?? '',
    state.beats[0]?.spokenScript ?? '',
  ].join(' ')
  return /[\u4e00-\u9fff]/.test(sample) ? OFFLINE_HTML_COPY_ZH : OFFLINE_HTML_COPY_EN
}

/**
 * Render a 100% self-contained single-file offline interactive HTML courseware bundle
 * (zero network dependencies, tabbed Notes / Timeline & Outline / Interactive Flip Flashcards).
 * @param state - projected course state.
 * @param language - optional BCP-47 language code; auto-detects Chinese vs English from content when omitted.
 * @returns complete HTML5 document string.
 */
export function exportCourseOfflineHtml(state: CourseState, language?: string): string {
  const copy = resolveOfflineHtmlCopy(state, language)
  const title = state.outline?.title ?? state.planningTopic ?? 'Interactive Course'
  const cards = extractCourseFlashcards(state)
  const markdownNotes = exportCourseMarkdown(state)
  const safeCardsJson = JSON.stringify(cards).replace(/</g, '\\u003c')
  const safeCopyJson = JSON.stringify({
    emptyFlashcards: copy.emptyFlashcards,
    answerBadge: copy.answerBadge,
    promptBadge: copy.promptBadge,
  }).replace(/</g, '\\u003c')
  const safeBeatsHtml = state.beats.map(beat =>
    `<div class="beat"><span class="badge">#${beat.beatSeq}${beat.speaker ? ` · ${escapeHtml(beat.speaker)}` : ''}</span><p>${escapeHtml(beat.spokenScript)}</p></div>`,
  ).join('')

  return `<!DOCTYPE html>
<html lang="${escapeHtml(copy.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{--bg:#f8fafc;--card:#ffffff;--ink:#0f172a;--muted:#475569;--border:#cbd5e1;--accent:#2563eb}
@media(prefers-color-scheme:dark){:root{--bg:#0f172a;--card:#1e293b;--ink:#f1f5f9;--muted:#94a3b8;--border:#334155;--accent:#60a5fa}}
*{box-sizing:border-box}body{margin:0;font:15px/1.6 system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--ink)}
header{padding:20px 24px;border-bottom:1px solid var(--border);background:var(--card);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
h1{margin:0;font-size:20px;font-weight:500}.tabs{display:flex;gap:8px}.tab{padding:6px 14px;border-radius:999px;border:1px solid var(--border);background:var(--bg);color:var(--ink);cursor:pointer;font-size:13px}
.tab.active{background:var(--accent);border-color:var(--accent);color:#fff}
main{max-width:900px;margin:20px auto;padding:0 16px 40px}.panel{display:none}.panel.active{display:block}
.card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:18px;margin-bottom:14px}
pre{white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,monospace;font-size:13px;margin:0}
.beat{padding:10px 14px;border-left:3px solid var(--accent);background:var(--card);border-radius:8px;margin-bottom:10px}
.badge{display:inline-block;font-size:12px;color:var(--accent);font-weight:500;margin-bottom:4px}
.flashcard{min-height:180px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;cursor:pointer;font-size:18px}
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
  <section id="panel-notes" class="panel active"><div class="card"><pre>${escapeHtml(markdownNotes)}</pre></div></section>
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
<script>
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
    body.textContent=flipped?c.back:c.front;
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
</script>
</body>
</html>
`
}

/**
 * Build a complete take-away export artifact in the requested format (`markdown`, `anki_csv`, or `offline_html`).
 * @param state - projected course state.
 * @param format - target export format.
 * @param language - optional BCP-47 language code for localized offline HTML chrome.
 * @returns filename, MIME type, and serialized file contents.
 */
export function buildCourseExportArtifact(
  state: CourseState,
  format: CourseExportFormat,
  language?: string,
): CourseExportValue {
  const slug = slugifyFilename(state.outline?.title ?? state.planningTopic ?? 'interactive-course')
  switch (format) {
    case 'markdown':
      return {
        filename: `${slug}-notes.md`,
        mimeType: 'text/markdown;charset=utf-8',
        content: exportCourseMarkdown(state),
      }
    case 'anki_csv':
      return {
        filename: `${slug}-anki.csv`,
        mimeType: 'text/csv;charset=utf-8',
        content: exportCourseAnkiCsv(state),
      }
    case 'offline_html':
      return {
        filename: `${slug}-courseware.html`,
        mimeType: 'text/html;charset=utf-8',
        content: exportCourseOfflineHtml(state, language),
      }
  }
}
