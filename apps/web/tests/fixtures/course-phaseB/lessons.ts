/**
 * Deterministic keyless replay script for `apps/web/tests/course-phaseB.e2e.ts`
 * (ROADMAP "Phase B 验收标准"). One instant-start course drives four turns, each
 * presenting a different universal stage module through `stage_present`:
 *   1. classical-poem close reading on an Annotated Canvas (pinyin + glosses + EN parallel text);
 *   2. an editable, runnable SQL lab (real `ctx.shell` sqlite run on the learner's edit);
 *   3. a PDF textbook page grounded on a Source stage, side-by-side with a canvas board;
 *   4. a scrollable WebGL (2D fallback) Creative Studio demo.
 * No live LLM is involved: every model call is a scripted `ReplayEntry`.
 */
import { readFileSync } from 'node:fs'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry, ReplayOverrideDoc } from '@deepseek-ai/dsh-llm-replay'

export const COURSE_TOPIC = 'Universal stage acceptance tour'
export const COURSE_TITLE = 'Phase B Stage Tour'

// ── Scenario 1 · Classical poem close reading (AnnotatedCanvas) ──────────────
export const POEM_MODULE_ID = 'poem-canvas'
export const POEM_TITLE = 'Quiet Night Thought · Close reading'
export const POEM_LINES = '床前明月光，  \n疑是地上霜。  \n举头望明月，  \n低头思故乡。'
export const POEM_TRANSLATION =
  'Before my bed the bright moonlight, I take it for frost upon the ground. I lift my head to gaze at the moon, then lower it and long for home.'
export const POEM_TERM = '霜'
export const POEM_TERM_READING = 'shuāng'
export const POEM_TERM_NOTE = 'Frost: the poet mistakes moonlight for frost, a visual metaphor for cold loneliness.'
export const POEM_PROMPT = 'Walk me through a close reading of Li Bai\'s Quiet Night Thought with annotations.'
export const POEM_BEAT_SCRIPT =
  'Read the four lines aloud first. Notice how frost on the ground is really moonlight, and how the final line turns the scene toward home.'
export const POEM_CLOSING_REPLY = 'The annotated poem is on the stage: tap any highlighted term for its reading and gloss.'

// ── Scenario 2 · Editable + runnable SQL lab ─────────────────────────────────
export const SQL_MODULE_ID = 'sql-lab'
export const SQL_TITLE = 'SQL Lab · Top customers'
export const SQL_FILE_PATH = 'top_customers.sql'
export const SQL_CONTENT = [
  'CREATE TABLE orders (customer TEXT, total INTEGER);',
  "INSERT INTO orders VALUES ('Ada', 120), ('Grace', 340), ('Linus', 90), ('Ada', 60);",
  'SELECT customer, SUM(total) AS spent',
  'FROM orders',
  'GROUP BY customer',
  'ORDER BY spent DESC;',
].join('\n')
/** Pre-verified output of {@link SQL_CONTENT} attached by the tutor. */
export const SQL_TUTOR_STDOUT = ['customer | spent', '---------+------', 'Grace | 340', 'Ada | 180', 'Linus | 90'].join('\n')
/** Extra statement the learner types into the editor before pressing Run. */
export const SQL_LEARNER_EDIT = 'SELECT COUNT(*) AS big_orders FROM orders WHERE total > 100;'
export const SQL_PROMPT = 'Now give me a hands-on SQL lab I can edit and run.'
export const SQL_BEAT_SCRIPT =
  'Here is a small orders table. Run the query, then add your own statement that counts orders above one hundred and run it again.'
export const SQL_CLOSING_REPLY = 'The SQL lab is editable and runnable: change the query and press Run to execute it in an in-memory database.'

// ── Scenario 3 · PDF/image source material on stage (SourceStage) ────────────
export const SOURCE_MODULE_ID = 'textbook-source'
export const SOURCE_TITLE = 'Econ textbook · p.2'
/** Workspace-relative path of the dropped PDF (the test copies the fixture PDF there). */
export const SOURCE_PDF_NAME = 'econ-textbook.pdf'
export const SOURCE_PAGE = 2
export const SOURCE_TOTAL_PAGES = 2
export const SOURCE_EXCERPT = 'Setting Qd = Qs gives 150 = 5P, so P* = 30. Substituting back: Q* = 60.'
export const SOURCE_CAPTION = 'Worked example 3.2 from the uploaded chapter, explained on the board alongside.'
export const BOARD_MODULE_ID = 'equilibrium-board'
export const BOARD_TITLE = 'Board · Solving the equilibrium'
export const BOARD_MARKDOWN = [
  'Set demand equal to supply:',
  '',
  '$$120 - 2P = 3P - 30 \\;\\Rightarrow\\; 5P = 150 \\;\\Rightarrow\\; P^* = 30$$',
  '',
  'Then $Q^* = 120 - 2 \\cdot 30 = 60$, matching the crossing point in Figure 3.2.',
].join('\n')
export const SOURCE_PROMPT = 'I dropped my econ textbook PDF into the workspace. Explain page 2 next to the original.'
export const SOURCE_BEAT_SCRIPT =
  'On the left is page two of your textbook. On the right we solve the same system step by step, so you can match every line to the original.'
export const SOURCE_CLOSING_REPLY = 'Your textbook page sits beside the board so each step can be checked against the original.'

// ── Scenario 4 · Scrollable HTML/WebGL interactive demo (studio) ─────────────
export const STUDIO_MODULE_ID = 'wave-studio'
export const STUDIO_SIM_ID = 'wave-interference-studio'
export const STUDIO_TITLE = 'Wave Interference Studio'
export const STUDIO_PROMPT = 'Finish with an interactive WebGL demo I can scroll through.'
export const STUDIO_BEAT_SCRIPT =
  'Drag the frequency slider to change the ripple spacing, then scroll down inside the demo to read how constructive and destructive interference work.'
export const STUDIO_CLOSING_REPLY = 'The interference demo is live on the stage; scroll inside it for the explanation sections.'

/**
 * Compact `window.DshSim` studio bundle: a WebGL fragment-shader interference
 * pattern (falls back to Canvas 2D when WebGL is unavailable in headless runs)
 * above long explanatory sections that make the document scroll. Reports
 * `freq`, `renderer`, `ackCount`, and the current `scrollY` via telemetry so the
 * host stage can verify hot param updates and in-iframe scrolling.
 */
export const STUDIO_HTML_BUNDLE = `<style>
#hero{position:relative;height:220px;background:#0b1020}
#gl{width:100%;height:100%;display:block}
.sec{padding:14px 18px;font:14px/1.6 system-ui,sans-serif}
.sec h4{margin:0 0 6px;font-size:15px}
</style>
<div id="hero"><canvas id="gl" width="480" height="220"></canvas></div>
<div class="sec" id="s1"><h4>1. Two coherent sources</h4><p>Each source emits circular ripples. Where crests meet crests the amplitude doubles; where crests meet troughs the waves cancel.</p></div>
<div class="sec" id="s2" style="background:#eef2ff"><h4>2. Constructive interference</h4><p>Path difference = m * wavelength gives bright fringes. Raising the frequency shortens the wavelength, so fringes crowd together.</p></div>
<div class="sec" id="s3"><h4>3. Destructive interference</h4><p>Path difference = (m + 1/2) * wavelength gives dark nodal lines between the bright fringes.</p></div>
<div class="sec" id="s4" style="background:#ecfdf5;height:240px"><h4>4. Try it</h4><p>Change the frequency and watch the nodal lines move.</p></div>
<script>
(function(){
var p={freq:6},ack=0,cv=document.getElementById('gl'),mode='2d',gl=null,u=null,c2=null,t=0;
try{gl=cv.getContext('webgl')}catch(e){gl=null}
if(gl){var vs='attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
var fs='precision mediump float;uniform float f,t;void main(){vec2 q=gl_FragCoord.xy/vec2(480.,220.);float d1=distance(q,vec2(.35,.5)),d2=distance(q,vec2(.65,.5));float w=sin(d1*f*6.283-t)+sin(d2*f*6.283-t);gl_FragColor=vec4(.2+.2*w,.45+.25*w,.9,1.);}';
function sh(k,s){var o=gl.createShader(k);gl.shaderSource(o,s);gl.compileShader(o);return o}
var pr=gl.createProgram();gl.attachShader(pr,sh(gl.VERTEX_SHADER,vs));gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,fs));gl.linkProgram(pr);
if(gl.getProgramParameter(pr,gl.LINK_STATUS)){gl.useProgram(pr);var b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);
gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);var a=gl.getAttribLocation(pr,'a');
gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);u={f:gl.getUniformLocation(pr,'f'),t:gl.getUniformLocation(pr,'t')};mode='webgl'}else{gl=null}}
if(!gl){c2=cv.getContext('2d')}
function draw(){if(gl){gl.uniform1f(u.f,Number(p.freq));gl.uniform1f(u.t,t);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);return}
var img=c2.createImageData(240,110);for(var y=0;y<110;y++)for(var x=0;x<240;x++){var qx=x/240,qy=y/110;
var w=Math.sin(Math.hypot(qx-.35,qy-.5)*p.freq*6.283-t)+Math.sin(Math.hypot(qx-.65,qy-.5)*p.freq*6.283-t);var i=(y*240+x)*4;
img.data[i]=50+50*w;img.data[i+1]=115+60*w;img.data[i+2]=230;img.data[i+3]=255}c2.putImageData(img,0,0);c2.drawImage(cv,0,0,240,110,0,0,480,220)}
function sy(){return Math.round(Math.max(window.scrollY||0,document.body.scrollTop||0,document.documentElement.scrollTop||0))}
function rd(){return{freq:Number(p.freq),renderer:mode,ackCount:ack,scrollY:sy()}}
function rep(){window.DshSim.reportTelemetry(rd())}
document.addEventListener('scroll',rep,true);
window.DshSim.onInit(function(i){ack+=1;Object.assign(p,i.params||{});draw();rep()});
window.DshSim.onParamSet(function(n){Object.assign(p,n||{});draw();rep()});
window.DshSim.onControl(function(){draw();rep()});
window.DshSim.onSnapshotRequest(rd);
setInterval(function(){t+=.15;draw()},120);
})();
</script>`

function toolCallEntry(callId: string, name: string, args: Record<string, unknown>): ReplayEntry {
  const id = brandString<ToolCallId>(callId)
  const argumentsJson = JSON.stringify(args)
  const chunks: StreamChunk[] = [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: argumentsJson },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: argumentsJson } },
    { type: 'usage', usage: { inputTokens: 120, outputTokens: 48 } },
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

/** `data:image/png;base64,...` preview of the rendered PDF page 2 shipped beside this file. */
export function textbookPagePreviewDataUrl(): string {
  const png = readFileSync(new URL('./textbook-page-2.png', import.meta.url))
  return `data:image/png;base64,${png.toString('base64')}`
}

/**
 * Build the primary-session replay script: 4 user turns, 15 model calls.
 * @returns complete `ReplayOverrideDoc` consumable by `dsh-llm-replay`.
 */
export function buildPhaseBReplayDoc(): ReplayOverrideDoc {
  return [
    // ── Turn 1: instant start + annotated poem canvas ──
    toolCallEntry('pb-call-1', 'course_start_planning', {
      topic: COURSE_TOPIC,
      title: COURSE_TITLE,
      outline_goal: 'Close-read a poem, practise SQL, study a textbook page, and explore a WebGL demo',
      target_level: 'beginner',
      planned_beats_count: 4,
      start_mode: 'instant',
    }),
    toolCallEntry('pb-call-2', 'stage_present', {
      beat_id: 'beat-1',
      module_id: POEM_MODULE_ID,
      kind: 'canvas',
      title: POEM_TITLE,
      subtitle: 'Li Bai · Tang dynasty',
      layout: 'focus',
      blocks: [
        {
          block_id: 'poem-text',
          kind: 'quote',
          title: '静夜思 · 李白',
          content: POEM_LINES,
          annotations: [
            { term: '床', reading: 'chuáng', tag: 'noun', note: 'Bed, or possibly the railing of a well; scholars still debate the image.' },
            { term: POEM_TERM, reading: POEM_TERM_READING, tag: 'imagery', note: POEM_TERM_NOTE },
            { term: '思故乡', reading: 'sī gùxiāng', tag: 'theme', note: 'To long for one\'s hometown: the emotional turn of the quatrain.' },
          ],
        },
        {
          block_id: 'poem-parallel',
          kind: 'comparison',
          title: 'Original vs. translation',
          content: POEM_LINES,
          parallel_label: 'English',
          parallel_content: POEM_TRANSLATION,
        },
        {
          block_id: 'poem-structure',
          kind: 'callout',
          title: 'Structure: 起承转合',
          badge: 'Form',
          content: 'Line 1 sets the scene, line 2 develops the frost image, line 3 turns upward to the moon, and line 4 resolves in homesickness.',
        },
      ],
      highlighted_block_id: 'poem-text',
    }),
    toolCallEntry('pb-call-3', 'speak_beat', {
      beat_id: 'beat-1',
      spoken_script: POEM_BEAT_SCRIPT,
      sync_target: { module_id: POEM_MODULE_ID, block_id: 'poem-text' },
      speech_rate: 1,
      pause_after_ms: 200,
    }),
    textReplyEntry(POEM_CLOSING_REPLY),

    // ── Turn 2: editable + runnable SQL lab ──
    toolCallEntry('pb-call-4', 'stage_present', {
      beat_id: 'beat-2',
      module_id: SQL_MODULE_ID,
      kind: 'lab',
      title: SQL_TITLE,
      layout: 'focus',
      file_path: SQL_FILE_PATH,
      language: 'sql',
      content: SQL_CONTENT,
      starter_content: SQL_CONTENT,
      lab_mode: 'editable',
      runnable: true,
      highlight_lines: [3, 4, 5, 6],
      run_output: { command: 'sqlite3 (in-memory)', stdout: SQL_TUTOR_STDOUT, stderr: '', exit_code: 0 },
    }),
    toolCallEntry('pb-call-5', 'speak_beat', {
      beat_id: 'beat-2',
      spoken_script: SQL_BEAT_SCRIPT,
      sync_target: { module_id: SQL_MODULE_ID },
      speech_rate: 1,
      pause_after_ms: 200,
    }),
    textReplyEntry(SQL_CLOSING_REPLY),

    // ── Turn 3: PDF source + board side by side ──
    toolCallEntry('pb-call-6', 'stage_present', {
      beat_id: 'beat-3',
      module_id: SOURCE_MODULE_ID,
      kind: 'source',
      title: SOURCE_TITLE,
      layout: 'focus',
      source_kind: 'document',
      uri: SOURCE_PDF_NAME,
      preview_image_url: textbookPagePreviewDataUrl(),
      page: SOURCE_PAGE,
      total_pages: SOURCE_TOTAL_PAGES,
      excerpt: SOURCE_EXCERPT,
      caption: SOURCE_CAPTION,
    }),
    toolCallEntry('pb-call-7', 'stage_present', {
      beat_id: 'beat-3',
      module_id: BOARD_MODULE_ID,
      kind: 'canvas',
      title: BOARD_TITLE,
      layout: 'split-horizontal',
      keep_existing: true,
      markdown: BOARD_MARKDOWN,
    }),
    toolCallEntry('pb-call-8', 'speak_beat', {
      beat_id: 'beat-3',
      spoken_script: SOURCE_BEAT_SCRIPT,
      sync_target: { module_id: SOURCE_MODULE_ID },
      speech_rate: 1,
      pause_after_ms: 200,
    }),
    textReplyEntry(SOURCE_CLOSING_REPLY),

    // ── Turn 4: scrollable WebGL studio ──
    toolCallEntry('pb-call-9', 'stage_present', {
      beat_id: 'beat-4',
      module_id: STUDIO_MODULE_ID,
      kind: 'studio',
      title: STUDIO_TITLE,
      layout: 'focus',
      renderer: 'webgl',
      html_bundle: STUDIO_HTML_BUNDLE,
      scrollable: true,
      aspect_ratio: '4:3',
      auto_play: true,
      controls: [
        { kind: 'slider', name: 'freq', label: 'Frequency', unit: 'Hz', min: 2, max: 16, step: 1, default_value: 6 },
      ],
    }),
    toolCallEntry('pb-call-10', 'speak_beat', {
      beat_id: 'beat-4',
      spoken_script: STUDIO_BEAT_SCRIPT,
      sync_target: { module_id: STUDIO_MODULE_ID },
      speech_rate: 1,
      pause_after_ms: 200,
    }),
    textReplyEntry(STUDIO_CLOSING_REPLY),
  ]
}
