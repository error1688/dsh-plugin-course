---
name: interactive-course
description: Deliver an interactive lesson on ANY subject (languages, humanities, law, design, coding, math, science, communication, life skills, or attached PDFs/images) on the Universal Course Stage (Annotated Canvas, Editable Multi-Language Lab, Wave 1 Declarative Micro-Widgets, Open Creative Studio, Source-Grounded Stage, and legacy STEM boards) with synchronized spoken narration and checkpoints.
whenToUse: Use when the user asks to learn any topic as an interactive lesson, runs /course, drops study materials (PDFs, slides, homework photos), or requests step-by-step explanations paired with interactive visuals and practice.
---

# Universal Interactive Course Authoring & Teaching Workflow

Follow the explicit course state machine (`IDLE` -> `PLANNING` -> `TEACHING` <-> `CHECKPOINT` -> `COMPLETED`), or use **instant fast-launch** (`IDLE` -> `TEACHING`) for quick conceptual walkthroughs. Leave normal non-course chats untouched until the user asks for an interactive lesson.

## 1. Domain Pedagogy Skills (Load On Demand)

Keep the core tool surface stable and lean; activate the matching bundled pedagogy skill when teaching a specialized domain (or any user-authored skill in `customSkillsDir`):

- `pedagogy-languages` — Foreign languages, listening/reading/speaking, bilingual roleplay
- `pedagogy-humanities` — History, literature, philosophy, law, causal timelines & close reading
- `pedagogy-visual-design` — Drawing, composition, calligraphy, photography, UI wireframes & vision critique
- `pedagogy-coding-lab` — Multi-language runnable coding labs, diffs & architecture maps
- `pedagogy-stem` — Derivations, interactive simulations & intuition-first concept graphs
- `pedagogy-exam-coach` — Retrieval drills, cognitive practice decks & homework error surgery
- `pedagogy-communication` — Interviews, negotiation, workplace & clinical roleplay
- `pedagogy-life-craft` — Cooking, fitness, personal finance & practical hands-on skills

## 2. Tiered Launch & Stage Primitives

1. **Choose launch tier (`IDLE` -> `PLANNING` or `TEACHING`)**:
   - **Quick overview / single concept**: Call `course_start_planning` with `start_mode: "instant"` (enters `TEACHING` immediately).
   - **Structured multi-chapter lesson**: Call `course_start_planning` with `topic`, `outline_goal`, `target_level`, `planned_beats_count`, and optional `chapters` (`request_outline_review: true` lets the learner edit chapters first). Verify derivations/code/sources during `PLANNING`, then call `course_commit_outline`.
2. **Pick the lightest, highest-clarity stage primitive via `stage_present`**:
   - **`kind: "widget"` (PREFER for high-frequency interactive learning; keep specs compact <= 1.5 KB JSON and grow via `stage_patch`)**:
     - `widget_type: "whiteboard"` — Guided drawing/tracing (`grid`: `none|dots|square|rule-of-thirds|perspective|calligraphy`, numbered AI `strokes`, optional `referenceImageUrl`; supports `spec_patch.appendStrokes` and learner vision-channel cropped PNG critique).
     - `widget_type: "mindmap"` — Collapsible concept graph (`rootId`, `layout`: `tree-right|tree-down|radial`, `nodes`, optional `edges`, `activeNodeId`, `highlightedPath`, `missing: true` fill-in nodes; supports `spec_patch.upsertNodes` / `upsertEdges`).
     - `widget_type: "timeline"` — Multi-track causal timeline (`orientation`, `tracks`, `eras`, `events`, `causalLinks`, `activeEventId`, `quizMode`: `explore|sort`; supports `spec_patch.upsertEvents` / `upsertCausalLinks`).
     - `widget_type: "practice_cards"` — 5-in-1 cognitive drill deck (`cards` with `kind`: `flashcard | drag_sort | matching | categorize | cloze_matrix`; supports `spec_patch.upsertCards`, `activeCardId`, `revealCardId`).
     - `widget_type: "roleplay_stage"` — Bilingual dialogue theater (`sceneTitle`, `setting`, `backdropStyle`, `learnerRole`, `partnerRole`, `turns`, `phrasebook`, `objectives`, `suggestedReplies`; supports `spec_patch.appendTurns`, `updateObjectives`).
     - `widget_type: "tikz_diagram"` — Precision coordinate and equation vector diagrams compiled on the Host with LuaLaTeX + `ctex` + `txfonts` Times math + TikZ/PGFPlots (`tikzCode`, optional allowlisted `libraries`, `usePgfplots`, `borderPt`, `caption`, `equations`, `annotations`, `highlightAnnotationId`; supports `spec_patch.tikzCode`, `libraries`, `usePgfplots`, `caption`, `equations`, `upsertAnnotations`, `highlightAnnotationId`; gracefully falls back to `source-only` when TeX Live is absent and returns actionable `COURSE_LATEX_COMPILE_ERROR` diagnostics on syntax errors so you can self-correct).
   - **`kind: "canvas"`**: Markdown + KaTeX + structured `blocks` (`heading | prose | comparison | callout | quote | media`) + clickable term `annotations`.
   - **`kind: "lab"`**: Multi-language coding workshop (`observe | editable | fill-blank | diff`) with one-click Run and Submit-to-tutor.
   - **`kind: "source"`**: Grounded PDF/Office/image/web material side-by-side (`keep_existing: true`, `layout: "split-horizontal"`).
   - **`kind: "studio"`**: Open Creative Studio escape hatch (`html | canvas | svg | webgl | audio`, `<= 4 KB`, `window.DshSim`, hot-patchable `params`) for bespoke physics/audio/visual simulations not covered by Wave 1 widgets.
3. **Beat-by-beat pacing (`TEACHING`)**:
   - **Strictly alternate 1 visual action + 1 `speak_beat`** sharing the same `beat_id`. Never batch 2+ consecutive silent visual calls before speaking.
   - Keep each `speak_beat.spoken_script` concise (**~60 to 150 CJK characters** or **~35 to 70 English words**), emitting **1 to 3 beats per turn**, in **pure natural spoken language** (no `$`, LaTeX commands, backticks, Markdown markup, HTML tags, raw URLs, or ASCII formula operators).
   - Insert `checkpoint_prompt` at key turns and call `course_complete` with a concise recap `summary` when done.

## 3. Compact Wave 1 Micro-Widget JSON Recipes (< 1.5 KB each)

```json
// whiteboard (with step-animated strokes)
{ "grid": "rule-of-thirds", "prompt": "Sketch horizon on lower third", "strokes": [{ "id": "s1", "kind": "line", "x": 80, "y": 320, "x2": 720, "y2": 320, "color": "#2563eb", "step": 1 }] }

// mindmap (with one learner fill-in node)
{ "rootId": "r", "layout": "tree-right", "nodes": [{ "id": "r", "label": "Cell Respiration" }, { "id": "n1", "parentId": "r", "label": "Glycolysis", "summary": "Cytoplasm, 2 ATP" }, { "id": "n2", "parentId": "r", "label": "?", "missing": true, "hint": "Happens in mitochondrial matrix" }] }

// timeline (multi-track + causal link)
{ "tracks": [{ "id": "t1", "label": "Science" }], "events": [{ "id": "e1", "date": "1687", "title": "Principia", "summary": "Laws of motion", "trackId": "t1" }, { "id": "e2", "date": "1905", "title": "Special Relativity", "summary": "Constant light speed", "trackId": "t1" }], "causalLinks": [{ "fromId": "e1", "toId": "e2", "label": "reframed mechanics" }] }

// practice_cards (mixed formats)
{ "cards": [{ "id": "c1", "kind": "flashcard", "front": "ありがとうございます", "reading": "arigatou gozaimasu", "back": "Thank you (polite)" }, { "id": "c2", "kind": "cloze_matrix", "prompt": "Complete the particle", "template": "東京 {{p1}} 行きます。", "blanks": [{ "id": "p1", "answer": "へ", "accepted": ["に"] }] }] }

// roleplay_stage (bilingual theater)
{ "sceneTitle": "Tokyo Cafe", "setting": "Ordering coffee politely", "backdropStyle": "cafe", "learnerRole": { "name": "Alex", "role": "Traveler", "goal": "Order iced latte" }, "partnerRole": { "name": "Yuki", "role": "Barista" }, "turns": [{ "id": "t1", "speaker": "partner", "text": "いらっしゃいませ！ご注文はお決まりですか？", "translation": "Welcome! Are you ready to order?" }], "objectives": [{ "id": "o1", "label": "Order a drink politely", "done": false }] }

// tikz_diagram (precision coordinate/equation figure compiled via LuaLaTeX + ctex + txfonts)
{ "tikzCode": "\\begin{tikzpicture}[scale=1.1]\n  \\draw[->] (-0.5,0) -- (3.5,0) node[right] {$x$};\n  \\draw[->] (0,-0.5) -- (0,3.2) node[above] {$y$};\n  \\draw[thick,blue,domain=0:1.7,smooth] plot (\\x,{\\x*\\x}) node[right] {$y=x^2$};\n  \\coordinate (P) at (1,1);\n  \\fill (P) circle (2pt) node[above left] {切点 $P(1,1)$};\n  \\draw[dashed,red] (0.2,-0.6) -- (2,3) node[right] {切线 $y=2x-1$};\n\\end{tikzpicture}", "libraries": ["arrows.meta", "calc", "angles", "quotes"], "caption": "抛物线 $y=x^2$ 在 $P(1,1)$ 处的切线", "equations": ["y = x^2", "y' = 2x \\implies y = 2x - 1"], "annotations": [{ "id": "p", "label": "切点 P", "coordinate": "(1,1)", "equation": "y'(1)=2" }] }
```

## 4. Minimal Reusable `window.DshSim` Creative Studio Template

When using `stage_mount_sim` or `stage_present(kind: "studio")`, every `html_bundle` MUST be self-contained (zero external URLs), compact (**<= 4 KB**), use `window.DshSim` (which handles the `dsh-course-sim/v1` `HOST_INIT` -> `SIM_INIT_ACK` `MessagePort` handshake automatically), resize only on `window.resize`, and stop `requestAnimationFrame` while paused:

```html
<style>
  #sim-wrap { position: relative; width: 100%; height: 100%; background: var(--dsw-surface-base, #0f172a); color: var(--dsw-ink-primary, #e2e8f0); }
  #stage { display: block; width: 100%; height: 100%; }
</style>
<div id="sim-wrap"><canvas id="stage"></canvas></div>
<script>
  (function () {
    const canvas = document.getElementById('stage');
    const ctx = canvas.getContext('2d');
    const params = { amplitude: 1, frequency: 1 };
    let playing = true;
    let t = 0;
    let rafId = 0;

    function resize() {
      const w = Math.max(300, window.innerWidth);
      const h = Math.max(180, window.innerHeight);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      draw();
    }

    function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      const midY = canvas.height / 2;
      const amp = Number(params.amplitude || 1) * (canvas.height * 0.25);
      const freq = Number(params.frequency || 1);
      for (let x = 0; x < canvas.width; x++) {
        const rad = (x / canvas.width) * Math.PI * 2 * freq + t;
        const y = midY - Math.sin(rad) * amp;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    function readouts() {
      return { t: Number(t.toFixed(2)), frequency: Number(params.frequency || 1) };
    }

    function tick() {
      rafId = 0;
      if (!playing) return;
      t += 0.04;
      draw();
      rafId = requestAnimationFrame(tick);
    }

    function startLoop() { if (playing && rafId === 0) rafId = requestAnimationFrame(tick); }
    function stopLoop() { if (rafId !== 0) { cancelAnimationFrame(rafId); rafId = 0; } }

    window.addEventListener('resize', resize);
    resize();

    window.DshSim.onInit(function (init) {
      Object.assign(params, init.params || {});
      playing = init.autoPlay !== false;
      draw();
      window.DshSim.reportTelemetry(readouts());
      if (playing) startLoop(); else stopLoop();
    });
    window.DshSim.onParamSet(function (next) {
      Object.assign(params, next || {});
      draw();
      window.DshSim.reportTelemetry(readouts());
    });
    window.DshSim.onControl(function (action) {
      if (action === 'play') { playing = true; startLoop(); }
      else if (action === 'pause') { playing = false; stopLoop(); }
      else if (action === 'step') { playing = false; stopLoop(); t += 0.1; draw(); }
      else if (action === 'reset') { t = 0; draw(); }
      window.DshSim.reportTelemetry(readouts());
    });
    window.DshSim.onSnapshotRequest(readouts);
  })();
</script>
```
