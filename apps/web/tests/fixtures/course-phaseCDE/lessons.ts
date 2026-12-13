/**
 * Deterministic keyless replay script for `apps/web/tests/course-phaseCDE.e2e.ts`
 * covering Phases C, D, and E end-to-end inside the real DSH Web app:
 * - Phase C: all 5 lazy-loaded Wave 1 Micro-Widgets (`whiteboard`, `mindmap`,
 *   `timeline`, `practice_cards`, `roleplay_stage`)
 * - Phase D: dual-voice `speak_beat` (`host` -> `stella`, `cohost` -> `tide`),
 *   pedagogy mode, 3-level progressive checkpoint hints, ambient steering,
 *   5-view switcher (`theater | notes | mindmap | audio | flashcards`), and export
 * - Phase E: `learner_memory` (`upsert_concept`, `save_analogy`, `add_flashcard`),
 *   `course_complete` auto-extraction into `course-brain`, and left-sidebar Learning Hub
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry, ReplayOverrideDoc } from '@deepseek-ai/dsh-llm-replay'

export const COURSE_TOPIC = 'Cross-Disciplinary Interactive Studio Tour'
export const COURSE_TITLE = 'Universal Studio · Phases C, D & E'

export const WHITEBOARD_MODULE_ID = 'wb-perspective'
export const MINDMAP_MODULE_ID = 'mm-rendering'
export const TIMELINE_MODULE_ID = 'tl-computing'
export const CARDS_MODULE_ID = 'pc-rendering'
export const ROLEPLAY_MODULE_ID = 'rp-paris-cafe'

export const TURN1_PROMPT = 'Start an interactive studio tour with perspective drawing, browser rendering mindmap, and computing timeline.'
export const TURN1_REPLY = 'Your interactive whiteboard, mindmap, and causal timeline are live on the stage.'

export const TURN2_PROMPT = 'Now show practice cards, a Parisian cafe roleplay theater, and test me with a progressive-hint checkpoint.'
export const TURN2_REPLY = 'Practice cards and the Parisian cafe theater are ready, with a progressive-hint checkpoint below.'

export const CHECKPOINT_ID = 'cp-phase-cde-1'
export const TURN3_REPLY = 'Course complete! Your flashcards, mastery graph, and personal analogies are saved in the Learning Hub.'

function toolCallEntry(callId: string, name: string, args: Record<string, unknown>): ReplayEntry {
  const id = brandString<ToolCallId>(callId)
  const argumentsJson = JSON.stringify(args)
  const chunks: StreamChunk[] = [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: argumentsJson },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: argumentsJson } },
    { type: 'usage', usage: { inputTokens: 140, outputTokens: 64 } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
  return { kind: 'chunks', chunks }
}

function textReplyEntry(text: string): ReplayEntry {
  const chunks: StreamChunk[] = [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: { inputTokens: 120, outputTokens: 32 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  return { kind: 'chunks', chunks }
}

/**
 * Build the deterministic 3-turn replay document exercising Phases C, D, and E.
 * @returns complete `ReplayOverrideDoc` consumable by `dsh-llm-replay`.
 */
export function buildPhaseCDEReplayDoc(): ReplayOverrideDoc {
  return [
    // ── Turn 1: instant start (podcast mode) + learner_memory + Whiteboard + Mindmap + Timeline + Dual-Voice Beats ──
    toolCallEntry('cde-1', 'course_start_planning', {
      topic: COURSE_TOPIC,
      title: COURSE_TITLE,
      outline_goal: 'Explore Wave 1 micro-widgets, dual-voice podcast beats, progressive hints, and Personal Learning Brain',
      target_level: 'intermediate',
      planned_beats_count: 5,
      start_mode: 'instant',
      pedagogy_mode: 'podcast',
    }),
    toolCallEntry('cde-2', 'learner_memory', {
      action: 'save_analogy',
      analogy: 'Cooking',
    }),
    toolCallEntry('cde-3', 'learner_memory', {
      action: 'save_analogy',
      analogy: 'Music theory',
    }),
    toolCallEntry('cde-4', 'learner_memory', {
      action: 'upsert_concept',
      concept_id: 'perspective-vp',
      label: 'One-Point Perspective',
      domain: 'art',
      score: 0.85,
      note: 'All parallel receding lines converge at a single vanishing point on the horizon.',
    }),
    toolCallEntry('cde-5', 'learner_memory', {
      action: 'upsert_concept',
      concept_id: 'dom-cssom',
      label: 'DOM & CSSOM',
      domain: 'web',
      score: 0.9,
      note: 'Parsed structure and style trees merge into the Render Tree.',
    }),
    toolCallEntry('cde-6', 'learner_memory', {
      action: 'upsert_concept',
      concept_id: 'gpu-compositing',
      label: 'GPU Compositing',
      domain: 'web',
      score: 0.55,
      prerequisite_ids: ['dom-cssom'],
      note: 'Animating transform and opacity skips Layout and Paint.',
    }),
    toolCallEntry('cde-7', 'learner_memory', {
      action: 'upsert_concept',
      concept_id: 'french-cafe',
      label: 'Polite French Ordering',
      domain: 'language',
      score: 0.45,
      note: 'Use conditional "Je voudrais..." with "Bonjour" and "s\'il vous plait".',
    }),
    toolCallEntry('cde-8', 'learner_memory', {
      action: 'add_flashcard',
      front: 'Why do transform animations stay smoothly at 60 fps?',
      back: 'CSS transform runs on the GPU compositor thread without triggering Layout (reflow) or Paint.',
      reading: 'Critical Rendering Path · Compositing',
      tags: ['web', 'performance'],
    }),
    toolCallEntry('cde-9', 'learner_memory', {
      action: 'add_flashcard',
      front: 'How do you say "For here, please" in a French cafe?',
      back: 'Sur place, s\'il vous plait! (Contrast with "A emporter" for takeaway.)',
      reading: 'soor plahs, seel voo play',
      tags: ['french', 'roleplay'],
    }),
    toolCallEntry('cde-10', 'stage_present', {
      beat_id: 'beat-1',
      module_id: WHITEBOARD_MODULE_ID,
      kind: 'widget',
      title: 'Whiteboard · One-Point Perspective',
      subtitle: 'Draw along the vanishing-point rays',
      layout: 'focus',
      widget_type: 'whiteboard',
      spec: {
        width: 640,
        height: 360,
        grid: 'perspective',
        background: 'paper',
        prompt: 'Trace the right building facade along the converging rays toward VP (Eye Level).',
        allowDrawing: true,
        activeStep: 2,
        strokes: [
          { id: 'h1', kind: 'line', x: 20, y: 175, x2: 620, y2: 175, color: '#64748b', strokeWidth: 1.5, step: 1, label: 'Horizon line' },
          { id: 'vp-dot', kind: 'ellipse', x: 314, y: 169, width: 12, height: 12, color: '#dc2626', strokeWidth: 2, step: 1, label: 'VP' },
          { id: 'vp-lbl', kind: 'text', x: 332, y: 166, text: 'VP (Eye Level)', color: '#dc2626', step: 1 },
          { id: 'ray-1', kind: 'line', x: 60, y: 65, x2: 320, y2: 175, color: '#93c5fd', strokeWidth: 1.2, step: 1 },
          { id: 'ray-2', kind: 'line', x: 60, y: 295, x2: 320, y2: 175, color: '#93c5fd', strokeWidth: 1.2, step: 1 },
          { id: 'ray-3', kind: 'line', x: 580, y: 75, x2: 320, y2: 175, color: '#93c5fd', strokeWidth: 1.2, step: 1 },
          { id: 'ray-4', kind: 'line', x: 580, y: 290, x2: 320, y2: 175, color: '#93c5fd', strokeWidth: 1.2, step: 1 },
          { id: 'front', kind: 'rect', x: 90, y: 82, width: 92, height: 196, color: '#1d4ed8', strokeWidth: 2.5, step: 2, label: 'Front facade' },
          { id: 'roof', kind: 'line', x: 182, y: 82, x2: 268, y2: 142, color: '#1d4ed8', strokeWidth: 2.5, step: 2 },
          { id: 'base', kind: 'line', x: 182, y: 278, x2: 268, y2: 208, color: '#1d4ed8', strokeWidth: 2.5, step: 2 },
          { id: 'back', kind: 'line', x: 268, y: 142, x2: 268, y2: 208, color: '#1d4ed8', strokeWidth: 2.5, step: 2 },
          { id: 'arr', kind: 'arrow', x: 228, y: 60, x2: 228, y2: 108, color: '#0f766e', strokeWidth: 2, step: 2 },
          { id: 'note', kind: 'text', x: 188, y: 50, text: 'Receding roofline -> VP', color: '#0f766e', step: 2 },
        ],
      },
    }),
    toolCallEntry('cde-11', 'speak_beat', {
      beat_id: 'beat-1',
      speaker: 'host',
      spoken_script: 'Welcome to our dual-host studio tour! Start on the perspective whiteboard: every receding edge aims straight for the single vanishing point on the horizon.',
      sync_target: { module_id: WHITEBOARD_MODULE_ID },
      speech_rate: 1,
      pause_after_ms: 200,
    }),
    toolCallEntry('cde-12', 'stage_present', {
      beat_id: 'beat-2',
      module_id: MINDMAP_MODULE_ID,
      kind: 'widget',
      title: 'Mindmap · Browser Rendering Pipeline',
      subtitle: 'Click nodes to inspect or fill missing concepts',
      layout: 'focus',
      keep_existing: true,
      widget_type: 'mindmap',
      spec: {
        rootId: 'render',
        layout: 'tree-right',
        activeNodeId: 'render-tree',
        highlightedPath: ['render', 'cssom', 'render-tree', 'paint'],
        nodes: [
          { id: 'render', label: 'Browser Rendering', summary: 'Critical rendering path from HTML/CSS bytes to pixels.', color: '#2563eb', badge: 'Core' },
          { id: 'dom', label: 'DOM Tree', parentId: 'render', summary: 'Parsed HTML hierarchy constructed from token streams.', color: '#0ea5e9', badge: 'HTML' },
          { id: 'cssom', label: 'CSSOM', parentId: 'render', summary: 'Cascaded style rules resolved across all matching selectors.', color: '#6366f1', badge: 'CSS' },
          { id: 'render-tree', label: 'Render Tree', parentId: 'cssom', summary: 'Combines visible DOM nodes with computed CSSOM styles (omits display:none).', color: '#10b981', badge: 'Visible' },
          { id: 'layout', label: 'Layout (Reflow)', parentId: 'render-tree', summary: 'Calculates exact box geometry in viewport coordinates.', color: '#f59e0b' },
          { id: 'paint', label: 'Paint & Composite', parentId: 'render-tree', summary: 'Rasterizes GPU layers and composites frames at 60 to 120 fps.', color: '#8b5cf6' },
          { id: 'gpu-promote', label: 'GPU Layer Promotion', parentId: 'paint', missing: true, hint: 'Which stage animates transform without Layout?' },
        ],
        edges: [
          { from: 'dom', to: 'render-tree', label: 'merges with CSSOM', dashed: true },
        ],
      },
    }),
    toolCallEntry('cde-13', 'speak_beat', {
      beat_id: 'beat-2',
      speaker: 'cohost',
      spoken_script: 'Great framing! Now jump over to the browser rendering mindmap. Think of the DOM and CSSOM like recipe ingredients that combine into the Render Tree before cooking.',
      sync_target: { module_id: MINDMAP_MODULE_ID },
      speech_rate: 1,
      pause_after_ms: 200,
    }),
    toolCallEntry('cde-14', 'stage_present', {
      beat_id: 'beat-3',
      module_id: TIMELINE_MODULE_ID,
      kind: 'widget',
      title: 'Timeline · Evolution of Interactive Computing',
      subtitle: 'Multi-track causal milestones (1947-2026)',
      layout: 'focus',
      keep_existing: true,
      widget_type: 'timeline',
      spec: {
        orientation: 'horizontal',
        tracks: [
          { id: 'hardware', label: 'Hardware', color: '#0ea5e9' },
          { id: 'networks', label: 'Networks & Web', color: '#10b981' },
          { id: 'ai', label: 'AI & Pedagogy', color: '#8b5cf6' },
        ],
        eras: [
          { id: 'foundations', label: 'Foundations', range: '1947-1989' },
          { id: 'intelligence', label: 'Intelligence Era', range: '2017-2026' },
        ],
        events: [
          {
            id: 'e1',
            date: '1947',
            title: 'Point-Contact Transistor',
            summary: 'Bell Labs demonstrates solid-state amplification.',
            detail: 'Replaced fragile vacuum tubes and unlocked exponential silicon scaling.',
            trackId: 'hardware',
            eraId: 'foundations',
            tags: ['silicon'],
            order: 1,
          },
          {
            id: 'e2',
            date: '1969',
            title: 'ARPANET First Packet',
            summary: 'First host-to-host packet links UCLA and SRI.',
            detail: 'Packet switching proved decentralized networks could scale globally.',
            trackId: 'networks',
            eraId: 'foundations',
            tags: ['packets'],
            order: 2,
          },
          {
            id: 'e3',
            date: '1989',
            title: 'World Wide Web Proposal',
            summary: 'Tim Berners-Lee unites hypertext with Internet protocols.',
            detail: 'URLs, HTTP, and HTML turned networks into a universal publishing canvas.',
            trackId: 'networks',
            eraId: 'foundations',
            tags: ['web'],
            order: 3,
          },
          {
            id: 'e4',
            date: '2017',
            title: 'Transformer Architecture',
            summary: 'Self-attention replaces recurrence for parallel sequence modeling.',
            detail: 'Scaled reasoning across natural language, code, mathematics, and vision.',
            trackId: 'ai',
            eraId: 'intelligence',
            tags: ['attention'],
            order: 4,
          },
          {
            id: 'e5',
            date: '2026',
            title: 'Universal Interactive Studio',
            summary: 'Live dual-voice narration, declarative widgets, and FSRS memory unite.',
            detail: 'Learners practice any subject interactively with persistent mastery tracking.',
            trackId: 'ai',
            eraId: 'intelligence',
            tags: ['studio'],
            order: 5,
          },
        ],
        causalLinks: [
          { fromId: 'e1', toId: 'e2', label: 'compact switching hardware' },
          { fromId: 'e2', toId: 'e3', label: 'global packet substrate' },
          { fromId: 'e3', toId: 'e4', label: 'open knowledge corpora' },
          { fromId: 'e4', toId: 'e5', label: 'multimodal tutoring' },
        ],
        activeEventId: 'e4',
      },
    }),
    toolCallEntry('cde-15', 'speak_beat', {
      beat_id: 'beat-3',
      speaker: 'host',
      spoken_script: 'Finally in part one, trace the causal links on our multi-track timeline from the nineteen forty-seven transistor all the way to interactive AI studios.',
      sync_target: { module_id: TIMELINE_MODULE_ID },
      speech_rate: 1,
      pause_after_ms: 200,
    }),
    textReplyEntry(TURN1_REPLY),

    // ── Turn 2: Practice Cards + Roleplay Theater + Dual-Voice Beat + 3-Hint Checkpoint ──
    toolCallEntry('cde-16', 'stage_present', {
      beat_id: 'beat-4',
      module_id: CARDS_MODULE_ID,
      kind: 'widget',
      title: 'Practice Cards · Pipeline Mastery Deck',
      subtitle: 'Match, sort, and flip flashcards with instant feedback',
      layout: 'focus',
      keep_existing: true,
      widget_type: 'practice_cards',
      spec: {
        deckTitle: 'Rendering Pipeline Check Deck',
        prompt: 'Pair each browser engine stage with the structure it produces.',
        activeCardId: 'pc-match',
        cards: [
          {
            id: 'pc-match',
            kind: 'matching',
            prompt: 'Match each browser pipeline stage with its primary output:',
            pairs: [
              { id: 'p1', left: 'HTML Parser', right: 'DOM Tree' },
              { id: 'p2', left: 'Style Engine', right: 'CSSOM' },
              { id: 'p3', left: 'Layout Pass', right: 'Box Geometry' },
              { id: 'p4', left: 'Compositor', right: 'GPU Layers' },
            ],
            hint: 'Follow the data flow from raw HTML bytes to final GPU layers.',
            explanation: 'Each rendering stage refines the representation for the next pass.',
          },
          {
            id: 'pc-flash',
            kind: 'flashcard',
            front: 'What skips Layout and Paint during CSS animation?',
            back: 'Compositor-only properties like transform and opacity animate directly on the GPU.',
            tags: ['performance'],
          },
          {
            id: 'pc-sort',
            kind: 'drag_sort',
            prompt: 'Order the Critical Rendering Path from start to finish:',
            items: [
              { id: 's1', label: 'Parse HTML -> DOM' },
              { id: 's2', label: 'Merge Render Tree' },
              { id: 's3', label: 'Compute Layout' },
              { id: 's4', label: 'Composite GPU Layers' },
            ],
            correctOrder: ['s1', 's2', 's3', 's4'],
            explanation: 'DOM and CSSOM merge into the Render Tree prior to Layout and Compositing.',
          },
        ],
      },
    }),
    toolCallEntry('cde-17', 'stage_present', {
      beat_id: 'beat-5',
      module_id: ROLEPLAY_MODULE_ID,
      kind: 'widget',
      title: 'Roleplay · Parisian Cafe Morning Order',
      subtitle: 'Bilingual dialogue with phrasebook & voice input',
      layout: 'focus',
      keep_existing: true,
      widget_type: 'roleplay_stage',
      spec: {
        sceneTitle: 'Parisian Cafe · Morning Order',
        setting: 'A sunlit sidewalk cafe in Saint-Germain. Order your coffee politely and choose for here or to go.',
        backdropStyle: 'cafe',
        learnerRole: {
          name: 'You',
          role: 'Traveler',
          avatarLabel: 'Y',
          goal: 'Greet politely, order a cafe creme, and reply for here or to go.',
        },
        partnerRole: {
          name: 'Camille',
          role: 'Barista',
          avatarLabel: 'C',
          persona: 'Friendly Parisian barista giving encouraging pronunciation notes.',
        },
        turns: [
          { id: 't1', speaker: 'narrator', text: 'Fresh espresso steams behind the marble counter as morning light hits the terrace.' },
          {
            id: 't2',
            speaker: 'partner',
            text: 'Bonjour ! Bienvenue au Cafe Flore. Qu\'est-ce que je vous sers ce matin ?',
            translation: 'Hello! Welcome to Cafe Flore. What can I get you this morning?',
            reading: 'bohn-zhoor! byan-vuh-noo oh kah-fay flor',
          },
          {
            id: 't3',
            speaker: 'learner',
            text: 'Bonjour ! Je voudrais un cafe creme et un croissant, s\'il vous plait.',
            translation: 'Hello! I would like a coffee with steamed milk and a croissant, please.',
            feedback: 'Natural polite phrasing using conditional "Je voudrais" + "s\'il vous plait"!',
          },
          {
            id: 't4',
            speaker: 'partner',
            text: 'Tres bien ! Sur place ou a emporter ?',
            translation: 'Very good! For here or to go?',
            reading: 'tray byan! soor plahs oo ah ahm-por-tay?',
            highlight: true,
          },
        ],
        objectives: [
          { id: 'obj-1', label: 'Open with "Bonjour"', done: true },
          { id: 'obj-2', label: 'Order politely with "Je voudrais..."', done: true },
          { id: 'obj-3', label: 'Answer "Sur place" or "A emporter"', done: false },
        ],
        phrasebook: [
          { phrase: 'Sur place, s\'il vous plait', reading: 'soor plahs', meaning: 'For here, please' },
          { phrase: 'A emporter', reading: 'ah ahm-por-tay', meaning: 'To go / takeaway' },
          { phrase: 'L\'addition, s\'il vous plait', reading: 'lah-dee-syohn', meaning: 'The check, please' },
        ],
        suggestedReplies: [
          'Sur place, s\'il vous plait !',
          'A emporter, merci beaucoup.',
        ],
      },
    }),
    toolCallEntry('cde-18', 'speak_beat', {
      beat_id: 'beat-5',
      speaker: 'cohost',
      spoken_script: 'Listen to Camille ask sur place ou a emporter. Try the quick checkpoint below, and click Get a hint whenever you want a nudge without spoiling the answer.',
      sync_target: { module_id: ROLEPLAY_MODULE_ID },
      speech_rate: 1,
      pause_after_ms: 200,
    }),
    toolCallEntry('cde-19', 'checkpoint_prompt', {
      beat_id: 'beat-5',
      checkpoint_id: CHECKPOINT_ID,
      kind: 'single_choice',
      question: 'Which CSS property animates smoothly on the **GPU compositor** without triggering Layout or Paint?',
      spoken_prompt: 'Quick check: which CSS property stays purely on the GPU compositor thread?',
      options: [
        { id: 'A', label: 'transform: translateX(40px)' },
        { id: 'B', label: 'width: 320px' },
        { id: 'C', label: 'margin-left: 40px' },
      ],
      allow_skip: true,
      hints: [
        'Directional nudge: ask yourself which property changes box geometry versus sliding an already-painted layer.',
        'Key clue: width and margin-left force the Layout pass to recalculate neighbor boxes.',
        'Worked skeleton: only transform and opacity bypass both Layout and Paint on modern browsers.',
      ],
    }),

    // ── Turn 3: learner submits checkpoint -> course_complete -> auto-extracts FSRS cards into course-brain ──
    toolCallEntry('cde-20', 'course_complete', {
      summary: 'Mastered perspective drawing, browser rendering pipeline, computing timeline, Parisian cafe dialogue, and saved FSRS flashcards.',
    }),
    textReplyEntry(TURN3_REPLY),
  ]
}
