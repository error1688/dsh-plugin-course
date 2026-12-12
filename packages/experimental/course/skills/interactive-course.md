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
   - Verify your interactive simulation HTML is self-contained (zero external URLs or CDNs), compact (**<= 4 KB / 4096 bytes**), and uses the host-injected `window.DshSim` bridge (`onInit`, `onParamSet`, `onControl`, `onSnapshotRequest`, `reportTelemetry`).
3. **Commit outline (`PLANNING` -> `TEACHING`)**: Call `course_commit_outline` with `title`, `beats_count`, and `verified_artifacts`. This unlocks the 5 teaching tools (`math_append_step`, `code_apply_patch`, `stage_mount_sim`, `speak_beat`, `checkpoint_prompt`).
4. **Teach beat by beat (`TEACHING`)**:
   - **Strictly alternate 1 visual action + 1 `speak_beat`** (`math_append_step`, `code_apply_patch`, or `stage_mount_sim` immediately followed by `speak_beat` sharing the same `beat_id`). NEVER call 2 or more consecutive `math_append_step` or visual tools silently before speaking one long narration.
   - Keep each `speak_beat.spoken_script` concise (**~60 to 150 CJK characters** or **~35 to 70 English words**), emitting **1 to 3 beats per turn**.
   - Call `checkpoint_prompt` (`single_choice`, `short_answer`, or `predict_sim`) at key conceptual turns; it pauses the turn until the learner answers or skips.
   - Keep `speak_beat.spoken_script` **pure natural spoken language matching the learner's language**: never include `$`, LaTeX commands (`\frac`, `\sqrt`, `\sin`), backticks, Markdown (`**`, `#`, code fences), HTML tags, or bare ASCII variable/Greek tokens mixed into CJK text (`omega`, `k`, `m`, `x`, `t`). Pronounce variables and Greek letters naturally (e.g. `ω` -> "欧米伽"/"角频率" or "omega", `k` -> "劲度系数" or "spring stiffness", `m` -> "质量" or "mass").
5. **Complete course (`TEACHING` -> `IDLE`)**: After all planned beats finish, call `course_complete` with a concise recap `summary`.

## 2. Minimal Reusable `window.DshSim` Simulation HTML Template

Every `stage_mount_sim.html_bundle` MUST be self-contained, compact (**<= 4 KB**), use the host-injected `window.DshSim` bridge (which handles the `dsh-course-sim/v1` `HOST_INIT` -> `SIM_INIT_ACK` `MessagePort` handshake automatically), and declare only parameters listed in `stage_mount_sim.controls`. Resize only on `window.resize` (never inside `draw()`) and stop `requestAnimationFrame` while paused:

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

    function startLoop() {
      if (playing && rafId === 0) rafId = requestAnimationFrame(tick);
    }

    function stopLoop() {
      if (rafId !== 0) { cancelAnimationFrame(rafId); rafId = 0; }
    }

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
