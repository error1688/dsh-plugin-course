/**
 * Self-contained Mock Course Script and Canvas 2D Pendulum Simulation bundle
 * used in Phase 2 Step 1 to drive the three-in-one course stage end-to-end.
 * @module @deepseek-ai/dsh-course/client/mock-course
 */

import type { MockCourseScript } from './beat-player.ts'

/**
 * Self-contained CSP-safe Canvas 2D interactive pendulum simulation.
 * Communicates exclusively through `window.DshSim` (`dsh-course-sim/v1`):
 * - Supports bidirectional sync: drag the bob directly on the canvas to update
 *   `initialAngle` back to the host slider, or drag host sliders to update physics.
 * - Reports live mechanical telemetry (angle, angular velocity, period, energy).
 */
export const PENDULUM_SIM_HTML_BUNDLE = `<div id="sim-root" style="position:relative;width:100%;height:100%;display:flex;flex-direction:column;">
  <canvas id="pendulum-canvas" style="width:100%;height:100%;display:block;cursor:grab;touch-action:none;"></canvas>
  <div id="sim-hud" style="position:absolute;left:12px;top:10px;font-size:11px;line-height:1.45;font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,monospace);font-variant-numeric:tabular-nums;padding:4px 9px;border-radius:8px;backdrop-filter:blur(8px);pointer-events:none;"></div>
</div>
<script>
(function () {
  var canvas = document.getElementById('pendulum-canvas');
  var hud = document.getElementById('sim-hud');
  var ctx = canvas.getContext('2d');
  var G = 9.81;

  var state = {
    length: 1.0,
    damping: 0.05,
    initialAngle: 35,
    showVectors: true,
    theta: 35 * Math.PI / 180,
    omega: 0,
    running: true,
    dragging: false,
    lastTime: 0,
    dark: false
  };

  function resize() {
    var rect = canvas.getBoundingClientRect();
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function geometry() {
    var rect = canvas.getBoundingClientRect();
    var w = rect.width || 400;
    var h = rect.height || 240;
    var pivotX = w * 0.5;
    var pivotY = Math.max(28, h * 0.14);
    var maxArm = Math.min(w * 0.42, h * 0.72);
    var armPx = maxArm * (0.35 + 0.65 * ((state.length - 0.5) / 2.5));
    var bobX = pivotX + armPx * Math.sin(state.theta);
    var bobY = pivotY + armPx * Math.cos(state.theta);
    return { w: w, h: h, pivotX: pivotX, pivotY: pivotY, armPx: armPx, bobX: bobX, bobY: bobY };
  }

  function stepPhysics(dt) {
    var sub = 4;
    var h = Math.min(dt, 0.05) / sub;
    for (var i = 0; i < sub; i += 1) {
      var alpha = -(G / state.length) * Math.sin(state.theta) - state.damping * state.omega;
      state.omega += alpha * h;
      state.theta += state.omega * h;
    }
  }

  function computeReadouts() {
    var period = 2 * Math.PI * Math.sqrt(state.length / G);
    var deg = state.theta * 180 / Math.PI;
    var kinetic = 0.5 * state.length * state.length * state.omega * state.omega;
    var potential = G * state.length * (1 - Math.cos(state.theta));
    return {
      angleDeg: Number(deg.toFixed(1)),
      omegaRadS: Number(state.omega.toFixed(2)),
      periodS: Number(period.toFixed(3)),
      energyJ: Number((kinetic + potential).toFixed(2))
    };
  }

  function drawArrow(x1, y1, x2, y2, color) {
    var dx = x2 - x1;
    var dy = y2 - y1;
    var len = Math.hypot(dx, dy);
    if (len < 3) return;
    var ux = dx / len;
    var uy = dy / len;
    var head = Math.min(8, len * 0.4);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - ux * head - uy * head * 0.55, y2 - uy * head + ux * head * 0.55);
    ctx.lineTo(x2 - ux * head + uy * head * 0.55, y2 - uy * head - ux * head * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function applyHudTheme() {
    hud.style.background = state.dark ? 'rgba(24,26,32,0.72)' : 'rgba(255,255,255,0.78)';
    hud.style.color = state.dark ? '#d1d5db' : '#334155';
    hud.style.boxShadow = state.dark ? '0 0 0 0.5px rgba(255,255,255,0.14)' : '0 0 0 0.5px rgba(15,23,42,0.12)';
  }

  function draw() {
    var g = geometry();
    ctx.clearRect(0, 0, g.w, g.h);

    var gridColor = state.dark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.035)';
    var strokeMuted = state.dark ? 'rgba(226,232,240,0.22)' : 'rgba(15,23,42,0.16)';
    var arcColor = state.dark ? 'rgba(148,163,184,0.16)' : 'rgba(100,116,139,0.16)';
    var rodColor = state.dark ? '#cbd5e1' : '#334155';
    var pivotFill = state.dark ? '#94a3b8' : '#475569';
    var bobFill = state.dark ? '#60a5fa' : '#4d6bfe';
    var bobRing = state.dark ? 'rgba(96,165,250,0.28)' : 'rgba(77,107,254,0.18)';
    var vecVel = state.dark ? '#34d399' : '#059669';
    var vecForce = state.dark ? '#fb7185' : '#dc2626';

    // Subtle lab grid
    ctx.save();
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    var step = 28;
    for (var gx = step; gx < g.w; gx += step) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, g.h);
      ctx.stroke();
    }
    for (var gy = step; gy < g.h; gy += step) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(g.w, gy);
      ctx.stroke();
    }
    ctx.restore();

    // Swing path arc
    ctx.save();
    ctx.strokeStyle = arcColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    var maxRad = Math.max(Math.abs(state.theta), state.initialAngle * Math.PI / 180);
    ctx.beginPath();
    ctx.arc(g.pivotX, g.pivotY, g.armPx, Math.PI / 2 - maxRad, Math.PI / 2 + maxRad);
    ctx.stroke();
    ctx.restore();

    // Equilibrium dashed vertical axis
    ctx.save();
    ctx.strokeStyle = strokeMuted;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(g.pivotX, g.pivotY);
    ctx.lineTo(g.pivotX, g.pivotY + g.armPx + 18);
    ctx.stroke();
    ctx.restore();

    // Pivot bar & pin
    ctx.strokeStyle = rodColor;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(g.pivotX - 28, g.pivotY);
    ctx.lineTo(g.pivotX + 28, g.pivotY);
    ctx.stroke();

    // Rod
    ctx.beginPath();
    ctx.moveTo(g.pivotX, g.pivotY);
    ctx.lineTo(g.bobX, g.bobY);
    ctx.stroke();

    ctx.fillStyle = pivotFill;
    ctx.beginPath();
    ctx.arc(g.pivotX, g.pivotY, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Optional tangential velocity & restoring acceleration vectors with arrowheads
    if (state.showVectors) {
      var tx = Math.cos(state.theta);
      var ty = -Math.sin(state.theta);
      var vScale = Math.max(-56, Math.min(56, state.omega * state.length * 16));
      drawArrow(g.bobX, g.bobY, g.bobX + tx * vScale, g.bobY + ty * vScale, vecVel);

      var fScale = Math.max(-56, Math.min(56, -Math.sin(state.theta) * 44));
      drawArrow(g.bobX, g.bobY, g.bobX + tx * fScale, g.bobY + ty * fScale, vecForce);
    }

    // Bob outer halo & sphere
    ctx.fillStyle = bobRing;
    ctx.beginPath();
    ctx.arc(g.bobX, g.bobY, 18, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = bobFill;
    ctx.beginPath();
    ctx.arc(g.bobX, g.bobY, 12.5, 0, Math.PI * 2);
    ctx.fill();

    var r = computeReadouts();
    hud.textContent = 'θ ' + r.angleDeg + '° · ω ' + r.omegaRadS + ' rad/s · T ≈ ' + r.periodS + ' s';
  }

  function applyParams(params) {
    if (typeof params.length === 'number') state.length = params.length;
    if (typeof params.damping === 'number') state.damping = params.damping;
    if (typeof params.showVectors === 'boolean') state.showVectors = params.showVectors;
    if (typeof params.initialAngle === 'number') {
      state.initialAngle = params.initialAngle;
      state.theta = params.initialAngle * Math.PI / 180;
      state.omega = 0;
    }
    draw();
  }

  function pointerToAngle(ev) {
    var rect = canvas.getBoundingClientRect();
    var g = geometry();
    var dx = (ev.clientX - rect.left) - g.pivotX;
    var dy = (ev.clientY - rect.top) - g.pivotY;
    var angleRad = Math.atan2(dx, Math.max(8, dy));
    var angleDeg = Math.max(-75, Math.min(75, Math.round(angleRad * 180 / Math.PI)));
    state.theta = angleDeg * Math.PI / 180;
    state.omega = 0;
    state.initialAngle = Math.abs(angleDeg) < 5 ? 5 : Math.abs(angleDeg);
    draw();
    window.DshSim.emitParamChange({ initialAngle: state.initialAngle });
  }

  canvas.addEventListener('pointerdown', function (ev) {
    state.dragging = true;
    canvas.style.cursor = 'grabbing';
    if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
    pointerToAngle(ev);
  });
  canvas.addEventListener('pointermove', function (ev) {
    if (!state.dragging) return;
    pointerToAngle(ev);
  });
  canvas.addEventListener('pointerup', function () {
    state.dragging = false;
    canvas.style.cursor = 'grab';
  });

  var telemetryTick = 0;
  function loop(ts) {
    if (!state.lastTime) state.lastTime = ts;
    var dt = (ts - state.lastTime) / 1000;
    state.lastTime = ts;
    if (state.running && !state.dragging) {
      stepPhysics(dt);
      telemetryTick += 1;
      if (telemetryTick % 18 === 0) {
        window.DshSim.reportTelemetry(computeReadouts());
      }
    }
    draw();
    requestAnimationFrame(loop);
  }

  window.addEventListener('resize', function () { resize(); draw(); });

  window.DshSim.onInit(function (init) {
    state.dark = !!(init.theme && init.theme.mode === 'dark');
    state.running = init.autoPlay !== false;
    applyHudTheme();
    resize();
    applyParams(init.params || {});
    window.DshSim.reportTelemetry(computeReadouts());
    requestAnimationFrame(loop);
  });

  window.DshSim.onParamSet(function (params) {
    applyParams(params);
    window.DshSim.reportTelemetry(computeReadouts());
  });

  window.DshSim.onControl(function (action) {
    if (action === 'play') state.running = true;
    else if (action === 'pause') state.running = false;
    else if (action === 'reset') {
      state.theta = state.initialAngle * Math.PI / 180;
      state.omega = 0;
      draw();
      window.DshSim.reportTelemetry(computeReadouts());
    } else if (action === 'step') {
      state.running = false;
      stepPhysics(0.05);
      draw();
      window.DshSim.reportTelemetry(computeReadouts());
    }
  });

  window.DshSim.onTheme(function (theme) {
    state.dark = theme.mode === 'dark';
    applyHudTheme();
    draw();
  });

  window.DshSim.onSnapshotRequest(function () {
    return computeReadouts();
  });
})();
</script>`

/** Default 5-beat Mock Course Script showcasing Math Board, Code Stage, and Interactive Sim. */
export const MOCK_PENDULUM_COURSE_SCRIPT: MockCourseScript = {
  courseId: 'mock-pendulum-101',
  title: '简谐振动与单摆：从微分方程到数值仿真',
  subtitle: 'Mock 课程演示 · 5 个教学节拍联动公式推导、增量代码演练与沙盒仿真',
  beats: [
    {
      beatId: 'beat-1',
      title: '建立单摆动力学方程与小角近似',
      spokenScript: '欢迎来到今天的力学小课堂。我们先看单摆的受力：重力沿着切线方向的分力始终把摆球拉回平衡位置。当摆角比较小时，正弦函数几乎等于弧度本身，于是方程化简为标准的简谐振动方程。',
      durationMs: 4500,
      syncTarget: { pane: 'math', mathStepId: 'step-2' },
      actions: [
        {
          tool: 'math_append_step',
          payload: {
            beatId: 'beat-1',
            stepId: 'step-1',
            label: '切向力矩与角加速度',
            latex: '\\ddot{\\theta} + \\frac{g}{L}\\sin\\theta = 0',
            displayMode: true,
            highlight: false,
          },
        },
        {
          tool: 'math_append_step',
          payload: {
            beatId: 'beat-1',
            stepId: 'step-2',
            label: '小角线性近似 (sin θ ≈ θ)',
            latex: '\\ddot{\\theta} + \\frac{g}{L}\\theta = 0 \\quad (|\\theta| \\ll 1)',
            displayMode: true,
            highlight: true,
            derivedFrom: ['step-1'],
          },
        },
      ],
    },
    {
      beatId: 'beat-2',
      title: '固有周期公式与交互式单摆仿真',
      spokenScript: '从这个线性微分方程可以立刻读出角频率等于根号下重力加速度除以摆长，因此周期只和摆长有关，和小球质量无关。现在右侧仿真已经挂载好了，你可以拖动摆长滑块或者直接拖动画布上的摆球试试看。',
      durationMs: 5000,
      syncTarget: { pane: 'sim', simId: 'pendulum-sim' },
      actions: [
        {
          tool: 'math_append_step',
          payload: {
            beatId: 'beat-2',
            stepId: 'step-3',
            label: '角频率与固有周期',
            latex: '\\omega_0 = \\sqrt{\\frac{g}{L}}, \\qquad T = 2\\pi\\sqrt{\\frac{L}{g}}',
            displayMode: true,
            highlight: true,
            derivedFrom: ['step-2'],
          },
        },
        {
          tool: 'stage_mount_sim',
          payload: {
            beatId: 'beat-2',
            simId: 'pendulum-sim',
            title: '交互式单摆动力学仿真',
            renderer: 'canvas',
            htmlBundle: PENDULUM_SIM_HTML_BUNDLE,
            autoPlay: true,
            aspectRatio: '16:9',
            controls: [
              {
                kind: 'slider',
                name: 'length',
                label: '摆长 L',
                unit: 'm',
                min: 0.5,
                max: 3.0,
                step: 0.1,
                default_value: 1.0,
              },
              {
                kind: 'slider',
                name: 'damping',
                label: '阻尼系数',
                min: 0,
                max: 0.4,
                step: 0.01,
                default_value: 0.05,
              },
              {
                kind: 'slider',
                name: 'initialAngle',
                label: '初始摆角',
                unit: '°',
                min: 5,
                max: 75,
                step: 1,
                default_value: 35,
              },
              {
                kind: 'toggle',
                name: 'showVectors',
                label: '显示速度与回复力矢量',
                default_value: true,
              },
            ],
          },
        },
      ],
    },
    {
      beatId: 'beat-3',
      title: '用 Python 初始化数值积分骨架',
      spokenScript: '当摆角不再很小的时候，小角近似就会产生误差。接下来我们在代码演练场里写一个简短的数值积分器，先定义摆长、重力加速度以及初始角度和角速度。',
      durationMs: 4500,
      syncTarget: { pane: 'code', codeLines: [1, 2, 3, 4, 5, 6] },
      actions: [
        {
          tool: 'code_apply_patch',
          payload: {
            beatId: 'beat-3',
            filePath: 'pendulum.py',
            language: 'python',
            mode: 'replace',
            fullContent: [
              'import math',
              '',
              'G = 9.81',
              'L = 1.0          # 摆长 (m)',
              'theta = math.radians(15.0)',
              'omega = 0.0',
              'dt = 0.002',
            ].join('\n'),
            highlightLines: [3, 4, 5, 6],
          },
        },
      ],
    },
    {
      beatId: 'beat-4',
      title: '增量 Patch：补全欧拉-克罗默迭代并验证周期',
      spokenScript: '现在我们通过增量补丁加上欧拉克罗默时间推进循环：先更新角速度，再用新的角速度更新摆角。下面运行输出可以看到，数值模拟测得的周期和理论公式只相差千分之一秒。',
      durationMs: 5000,
      syncTarget: { pane: 'code', codeLines: [9, 10, 11, 12, 13, 14] },
      actions: [
        {
          tool: 'code_apply_patch',
          payload: {
            beatId: 'beat-4',
            filePath: 'pendulum.py',
            language: 'python',
            mode: 'hunks',
            baseRevision: 1,
            hunks: [
              {
                start_line: 8,
                delete_count: 0,
                insert_lines: [
                  '',
                  'def simulate_period(steps=2000):',
                  '    th, om, crossings = theta, omega, []',
                  '    for k in range(steps):',
                  '        alpha = -(G / L) * math.sin(th)',
                  '        om += alpha * dt',
                  '        th_next = th + om * dt',
                  '        if th > 0 >= th_next:',
                  '            crossings.append(k * dt)',
                  '        th = th_next',
                  '    return 2.0 * (crossings[1] - crossings[0])',
                  '',
                  'print(f"T_num={simulate_period():.3f}s, T_theory={2*math.pi*math.sqrt(L/G):.3f}s")',
                ],
                annotation: '欧拉-克罗默辛积分与过零点周期测量',
              },
            ],
            highlightLines: [12, 13, 14, 15, 16],
            runOutput: {
              command: 'python3 pendulum.py',
              stdout: 'T_num=2.015s, T_theory=2.006s\n',
              stderr: '',
              exit_code: 0,
            },
          },
        },
      ],
    },
    {
      beatId: 'beat-5',
      title: '机械能守恒与大摆角对比实验',
      spokenScript: '最后我们把单摆的机械能表达式写上黑板，同时在代码里补上能量守恒检查。你可以把仿真里的阻尼调到零、把初始摆角拉大到六十度，对比大小摆角的周期差异；遇到任何一步有疑问，直接点击对应公式或代码行就可以发起提问。',
      durationMs: 5000,
      syncTarget: { pane: 'math', mathStepId: 'step-4' },
      actions: [
        {
          tool: 'math_append_step',
          payload: {
            beatId: 'beat-5',
            stepId: 'step-4',
            label: '无阻尼机械能守恒',
            latex: 'E = \\frac{1}{2}mL^2\\dot{\\theta}^2 + mgL(1 - \\cos\\theta) = \\text{const}',
            displayMode: true,
            highlight: true,
            derivedFrom: ['step-1', 'step-3'],
          },
        },
        {
          tool: 'code_apply_patch',
          payload: {
            beatId: 'beat-5',
            filePath: 'pendulum.py',
            language: 'python',
            mode: 'hunks',
            baseRevision: 2,
            hunks: [
              {
                start_line: 20,
                delete_count: 1,
                insert_lines: [
                  'def mechanical_energy(th, om):',
                  '    return 0.5 * (L ** 2) * (om ** 2) + G * L * (1.0 - math.cos(th))',
                  '',
                  'print(f"T_num={simulate_period():.3f}s, E0={mechanical_energy(theta, omega):.4f}J")',
                ],
                annotation: '补充机械能守恒验算函数',
              },
            ],
            highlightLines: [20, 21, 23],
            runOutput: {
              command: 'python3 pendulum.py',
              stdout: 'T_num=2.015s, E0=0.3342J\n',
              stderr: '',
              exit_code: 0,
            },
          },
        },
      ],
    },
  ],
}
