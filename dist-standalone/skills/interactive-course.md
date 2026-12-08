---
name: interactive-course
description: Deliver an interactive math, physics, or programming lesson on the three-in-one Course Stage (Math Board, Code Stage, and Interactive Sim) with synchronized spoken narration and comprehension checkpoints.
whenToUse: Use when the user asks to learn a topic as an interactive lesson, runs /course, or requests step-by-step derivations paired with live code and interactive simulations.
---

# Interactive Course Authoring & Teaching Workflow

Follow the explicit course state machine (`IDLE` -> `PLANNING` -> `TEACHING` <-> `CHECKPOINT` -> `IDLE`). Never skip verification during `PLANNING`, and leave normal non-course chats untouched until the user asks for an interactive course.

## 1. Lifecycle Flow

1. **Start planning (`IDLE` -> `PLANNING`)**: Call `course_start_planning` with `topic`, optional `outline_goal`, `target_level`, and `planned_beats_count`.
2. **Verify before teaching (`PLANNING`)**:
   - Verify mathematical derivations and numerical results with `bash` / Python so every formula and number is exact (if no shell tool is available, verify analytically and do not stall).
   - Run every code snippet you plan to teach to confirm it executes cleanly without syntax or runtime errors.
   - Verify your interactive simulation HTML is self-contained (zero external URLs or CDNs), compact (**<= 4 KB / 4096 bytes**), and conforms to `dsh-course-sim/v1` (`HOST_INIT` -> `SIM_INIT_ACK`, `PARAM_SET`, `SIM_CONTROL`, `TELEMETRY_SNAPSHOT`).
3. **Commit outline (`PLANNING` -> `TEACHING`)**: Call `course_commit_outline` with `title`, `beats_count`, and `verified_artifacts`. This unlocks the 5 teaching tools (`math_append_step`, `code_apply_patch`, `stage_mount_sim`, `speak_beat`, `checkpoint_prompt`).
4. **Teach beat by beat (`TEACHING`)**:
   - **Strictly alternate 1 visual action + 1 `speak_beat`** (`math_append_step`, `code_apply_patch`, or `stage_mount_sim` immediately followed by `speak_beat` sharing the same `beat_id`). NEVER call 2 or more consecutive `math_append_step` or visual tools silently before speaking one long narration.
   - Keep each `speak_beat.spoken_script` concise at **60 to 150 Chinese characters**, emitting **1 to 3 beats per turn**.
   - Call `checkpoint_prompt` (`single_choice`, `short_answer`, or `predict_sim`) at key conceptual turns; it pauses the turn until the learner answers or skips.
   - Keep `speak_beat.spoken_script` **pure natural spoken Chinese**: never include `$`, LaTeX commands (`\frac`, `\sqrt`, `\sin`), backticks, Markdown (`**`, `#`, code fences), HTML tags, or bare ASCII variable/Greek tokens (`omega`, `k`, `m`, `x`, `A`, `t`). Pronounce variables and Greek letters in Chinese (e.g. `ω` -> "欧米伽" or "角频率", `k` -> "劲度系数", `m` -> "质量", `A` -> "振幅").
5. **Complete course (`TEACHING` -> `IDLE`)**: After all planned beats finish, call `course_complete` with a concise recap `summary`.

## 2. Minimal Reusable `dsh-course-sim/v1` Simulation HTML Template

Every `stage_mount_sim.html_bundle` MUST be self-contained, compact (**<= 4 KB**), contain the `dsh-course-sim/v1` protocol identifier and `SIM_INIT_ACK` handshake, and declare only parameters listed in `stage_mount_sim.controls`. The host wraps the fragment with CSP and `window.DshSim`; including the standalone `HOST_INIT` -> `SIM_INIT_ACK` fallback below guarantees compliance both inside the host wrapper and standalone:

```html
<style>
  #sim-wrap { position: relative; width: 100%; height: 100%; background: var(--dsw-surface-base, #0f172a); color: var(--dsw-ink-primary, #e2e8f0); }
  #stage { display: block; width: 100%; height: 100%; }
</style>
<div id="sim-wrap"><canvas id="stage"></canvas></div>
<script>
  (function () {
    const PROTOCOL = 'dsh-course-sim/v1';
    const canvas = document.getElementById('stage');
    const ctx = canvas.getContext('2d');
    const params = { amplitude: 1, frequency: 1 };
    let playing = true;
    let t = 0;

    function resize() {
      canvas.width = Math.max(300, window.innerWidth);
      canvas.height = Math.max(180, window.innerHeight);
    }

    function draw() {
      resize();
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

    function applyControl(action) {
      if (action === 'play') playing = true;
      else if (action === 'pause') playing = false;
      else if (action === 'step') { t += 0.1; draw(); }
      else if (action === 'reset') { t = 0; draw(); }
    }

    function readouts() {
      return { t: Number(t.toFixed(2)), frequency: Number(params.frequency || 1) };
    }

    if (window.DshSim) {
      window.DshSim.onInit(function (init) {
        Object.assign(params, init.params || {});
        playing = init.autoPlay !== false;
        draw();
      });
      window.DshSim.onParamSet(function (next) {
        Object.assign(params, next || {});
        draw();
      });
      window.DshSim.onControl(applyControl);
      window.DshSim.onSnapshotRequest(readouts);
    } else {
      let port = null;
      let simId = '';
      let nonce = '';
      let outSeq = 0;

      function send(type, extra) {
        if (!port) return;
        port.postMessage(Object.assign({ protocol: PROTOCOL, simId: simId, nonce: nonce, seq: outSeq++, type: type }, extra || {}));
      }

      window.addEventListener('message', function (ev) {
        const msg = ev.data;
        if (!msg || msg.protocol !== PROTOCOL || msg.type !== 'HOST_INIT' || !ev.ports || !ev.ports[0]) return;
        port = ev.ports[0];
        simId = msg.simId;
        nonce = msg.nonce;
        Object.assign(params, msg.initialParams || {});
        playing = msg.autoPlay !== false;
        port.onmessage = function (pe) {
          const m = pe.data;
          if (!m || m.protocol !== PROTOCOL || m.nonce !== nonce) return;
          if (m.type === 'PARAM_SET' && m.params) { Object.assign(params, m.params); draw(); }
          if (m.type === 'SIM_CONTROL') applyControl(m.action);
          if (m.type === 'SNAPSHOT_REQUEST') {
            send('TELEMETRY_SNAPSHOT', { requestId: m.requestId, params: Object.assign({}, params), readouts: readouts() });
          }
        };
        port.start();
        send('SIM_INIT_ACK', { appliedParams: Object.assign({}, params) });
      });
    }

    function tick() {
      if (playing) t += 0.04;
      draw();
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  })();
</script>
```
