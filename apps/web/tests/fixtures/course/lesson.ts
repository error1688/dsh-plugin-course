/**
 * Deterministic keyless replay script and simulation fixture for `apps/web/tests/course.e2e.ts`.
 * Drives the full real `@deepseek-ai/dsh-course` lifecycle (`IDLE -> PLANNING -> TEACHING`
 * across Math Board, Code Stage, Interactive Sim, and 3 spoken beats) plus a forked Q&A
 * child session reply, without requiring a live LLM API key.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry, ReplayOverrideDoc } from '@deepseek-ai/dsh-llm-replay'

export const COURSE_TOPIC = 'Simple harmonic motion'
export const COURSE_TITLE = 'Simple Harmonic Motion'
export const MATH_STEP_ID = 'eq-1'
export const MATH_LATEX = 'T = 2\\pi\\sqrt{\\frac{m}{k}}'
export const CODE_FILE_PATH = 'shm.py'
export const CODE_CONTENT = [
  'import math',
  'm, k = 1.0, 4.0',
  'period = 2 * math.pi * math.sqrt(m / k)',
  'print(f"T = {period:.3f}s")',
].join('\n')
export const CODE_STDOUT = 'T = 3.142s'
export const SIM_ID = 'shm-spring-sim'
export const SIM_TITLE = 'Spring Oscillator Sim'

/**
 * Pure natural spoken scripts (no LaTeX, backticks, Markdown, or HTML tags;
 * kept crisp under 150 chars so Host soft-advisories stay silent).
 */
export const BEAT_1_SCRIPT =
  'Start with the period formula. Period equals two pi times the square root of mass divided by spring stiffness, independent of amplitude.'
export const BEAT_2_SCRIPT =
  'Next inspect the short Python script on the code stage. With unit mass and stiffness four, the computed period is three point one four two seconds.'
export const BEAT_3_SCRIPT =
  'Now try the spring oscillator simulation. Drag the stiffness slider to increase rigidity and watch the live readout update immediately.'

export const LESSON_CLOSING_REPLY =
  'All three beats are on the interactive course stage: formula derivation, Python verification, and interactive spring simulation.'

export const QA_ANSWER_TEXT =
  'Because the restoring force scales linearly with displacement, doubling amplitude doubles acceleration too, so the total period stays constant.'

/**
 * Compact (< 2 KB) self-contained `dsh-course-sim/v1` HTML simulation bundle.
 * Uses `window.DshSim` inside the Host wrapper (with standalone `HOST_INIT` ->
 * `SIM_INIT_ACK` fallback) and reports `ackCount` + live `k` via `TELEMETRY_SNAPSHOT`
 * so the browser test verifies slider updates happen without re-handshaking.
 */
export const SIM_HTML_BUNDLE = `<div id="wrap" style="width:100%;height:100%;background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;">
  <canvas id="stage" width="320" height="160" style="width:100%;height:100%;display:block;"></canvas>
</div>
<script>
(function () {
  var PROTOCOL = 'dsh-course-sim/v1';
  var canvas = document.getElementById('stage');
  var ctx = canvas.getContext('2d');
  var params = { k: 4, showVector: true };
  var ackCount = 0;
  var t = 0;
  var playing = true;

  function periodOf() {
    return Number((2 * Math.PI * Math.sqrt(1 / Math.max(1, Number(params.k || 4)))).toFixed(2));
  }

  function readouts() {
    return { k: Number(params.k || 4), periodS: periodOf(), ackCount: ackCount };
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    var omega = Math.sqrt(Math.max(1, Number(params.k || 4)));
    var x = 160 + Math.cos(omega * t) * 70;
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(24, 80);
    ctx.lineTo(x, 80);
    ctx.stroke();
    ctx.fillStyle = '#f472b6';
    ctx.beginPath();
    ctx.arc(x, 80, 14, 0, Math.PI * 2);
    ctx.fill();
  }

  if (window.DshSim) {
    window.DshSim.onInit(function (init) {
      ackCount += 1;
      Object.assign(params, init.params || {});
      playing = init.autoPlay !== false;
      draw();
      window.DshSim.reportTelemetry(readouts());
    });
    window.DshSim.onParamSet(function (next) {
      Object.assign(params, next || {});
      draw();
      window.DshSim.reportTelemetry(readouts());
    });
    window.DshSim.onControl(function (action) {
      if (action === 'play') playing = true;
      else if (action === 'pause') playing = false;
      else if (action === 'step') { t += 0.1; draw(); }
      else if (action === 'reset') { t = 0; draw(); }
      window.DshSim.reportTelemetry(readouts());
    });
    window.DshSim.onSnapshotRequest(readouts);
  } else {
    var port = null;
    var simId = '';
    var nonce = '';
    var seq = 0;
    window.addEventListener('message', function (ev) {
      var msg = ev.data;
      if (!msg || msg.protocol !== PROTOCOL || msg.type !== 'HOST_INIT' || !ev.ports || !ev.ports[0]) return;
      port = ev.ports[0];
      simId = msg.simId;
      nonce = msg.nonce;
      ackCount += 1;
      Object.assign(params, msg.initialParams || {});
      port.start();
      port.postMessage({ protocol: PROTOCOL, simId: simId, nonce: nonce, seq: seq++, type: 'SIM_INIT_ACK', appliedParams: Object.assign({}, params) });
    });
  }

  function tick() {
    if (playing) t += 0.03;
    draw();
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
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

/**
 * Construct the deterministic 9-step primary-session `ReplayOverrideDoc` covering
 * `IDLE -> PLANNING -> TEACHING` across Math Board, Code Stage, Interactive Sim,
 * and 3 alternating spoken beats.
 * @returns complete `ReplayOverrideDoc` consumable by `dsh-llm-replay`.
 */
export function buildMainCourseReplayDoc(): ReplayOverrideDoc {
  return [
    toolCallEntry('course-call-1', 'course_start_planning', {
      topic: COURSE_TOPIC,
      outline_goal: 'Derive the spring period formula, verify in Python, and explore stiffness interactively',
      target_level: 'undergraduate',
      planned_beats_count: 3,
    }),
    toolCallEntry('course-call-2', 'course_commit_outline', {
      course_id: 'course-shm-e2e',
      title: COURSE_TITLE,
      beats_count: 3,
      verified_artifacts: [
        { kind: 'math', label: MATH_STEP_ID, summary: 'Verified T = 2*pi*sqrt(m/k)' },
        { kind: 'code', label: CODE_FILE_PATH, summary: 'Verified T = 3.142s' },
        { kind: 'sim', label: SIM_ID, summary: 'Verified dsh-course-sim/v1 handshake' },
      ],
    }),
    toolCallEntry('course-call-3', 'math_append_step', {
      beat_id: 'beat-1',
      step_id: MATH_STEP_ID,
      latex: MATH_LATEX,
      label: 'Spring period formula',
      display_mode: true,
      highlight: true,
    }),
    toolCallEntry('course-call-4', 'speak_beat', {
      beat_id: 'beat-1',
      spoken_script: BEAT_1_SCRIPT,
      sync_target: { pane: 'math', math_step_id: MATH_STEP_ID },
      speech_rate: 1,
      pause_after_ms: 250,
    }),
    toolCallEntry('course-call-5', 'code_apply_patch', {
      beat_id: 'beat-2',
      file_path: CODE_FILE_PATH,
      language: 'python',
      mode: 'replace',
      full_content: CODE_CONTENT,
      highlight_lines: [2, 3],
      run_output: {
        command: 'python3 shm.py',
        stdout: CODE_STDOUT,
        stderr: '',
        exit_code: 0,
      },
    }),
    toolCallEntry('course-call-6', 'speak_beat', {
      beat_id: 'beat-2',
      spoken_script: BEAT_2_SCRIPT,
      sync_target: { pane: 'code', code_lines: [2, 3] },
      speech_rate: 1,
      pause_after_ms: 250,
    }),
    toolCallEntry('course-call-7', 'stage_mount_sim', {
      beat_id: 'beat-3',
      sim_id: SIM_ID,
      title: SIM_TITLE,
      renderer: 'canvas',
      html_bundle: SIM_HTML_BUNDLE,
      controls: [
        { kind: 'slider', name: 'k', label: 'Stiffness k', unit: 'N/m', min: 1, max: 25, step: 1, default_value: 4 },
        { kind: 'toggle', name: 'showVector', label: 'Show vector', default_value: true },
      ],
      auto_play: true,
      aspect_ratio: '16:9',
    }),
    toolCallEntry('course-call-8', 'speak_beat', {
      beat_id: 'beat-3',
      spoken_script: BEAT_3_SCRIPT,
      sync_target: { pane: 'sim', sim_id: SIM_ID },
      speech_rate: 1,
      pause_after_ms: 250,
    }),
    textReplyEntry(LESSON_CLOSING_REPLY),
  ]
}
