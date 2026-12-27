import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { CourseError } from '../src/errors.ts'
import {
  buildCourseExportArtifact,
  convertMarkdownToLatex,
  escapeLatexText,
  exportCourseLatex,
  exportCourseMarkdown,
  exportCourseOfflineHtml,
  type CourseStudyCard,
} from '../src/export.ts'
import { exportCourseLatex as exportCourseLatexDirect } from '../src/latex-export.ts'
import { createInitialCourseState } from '../src/state-machine.ts'
import type { CourseState } from '../src/types.ts'

const execFileAsync = promisify(execFile)

const SAMPLE_SVG_DATA_URL = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><path d="M0 80 Q60 0 120 80" stroke="#1d4ed8" fill="none"/></svg>',
  'utf8',
).toString('base64')}`

function buildEnglishRichCourse(): CourseState {
  return {
    ...createInitialCourseState('A complete visual lesson on derivatives and tangent lines.'),
    phase: 'TEACHING',
    pedagogyMode: 'lecture',
    outline: {
      courseId: 'c-calc-1',
      title: 'Calculus & Tangent Lines: 100% Visual Guide',
      topic: 'Derivatives and Tangent Lines',
      targetLevel: 'undergraduate',
      beatsCount: 2,
      verifiedArtifacts: [],
      chapters: [
        { chapterId: 'ch1', title: 'Secant to Tangent', summary: 'Limit definition with $h \\to 0$.', included: true },
        { chapterId: 'ch2', title: 'Bonus Taylor Series', summary: 'Optional preview.', included: false },
      ],
    },
    math: {
      steps: [
        {
          stepId: 'def_deriv',
          beatId: 'b1',
          latex: "f'(x) = \\lim_{h \\to 0} \\frac{f(x+h) - f(x)}{h}",
          label: 'Difference Quotient Limit',
          displayMode: true,
          derivedFrom: [],
        },
        {
          stepId: 'parabola/slope',
          beatId: 'b2',
          latex: 'f(x) = x^2 \\implies f\'(1) = 2',
          label: 'Slope at x = 1',
          displayMode: true,
          derivedFrom: ['def_deriv', 'missing_step'],
        },
      ],
      highlightedStepId: 'parabola/slope',
    },
    code: {
      activeFilePath: 'legacy.ts',
      files: {
        'legacy.ts': {
          filePath: 'legacy.ts',
          language: 'typescript',
          content: 'const slope = (x: number) => 2 * x\nconsole.log(slope(1))',
          revision: 1,
          highlightLines: [1],
          lastAnnotations: [],
          runOutput: null,
        },
      },
    },
    stage: {
      layout: 'split-horizontal',
      activeModuleIds: ['tikz-1', 'canvas-1'],
      moduleOrder: ['tikz-1', 'canvas-1', 'lab-1', 'src-1', 'mm-1', 'tl-1', 'rp-1', 'pc-1', 'wb-1'],
      modules: {
        'tikz-1': {
          kind: 'widget',
          moduleId: 'tikz-1',
          beatId: 'b1',
          title: 'Parabola and Tangent',
          widgetType: 'tikz_diagram',
          revision: 1,
          spec: {
            tikzCode: [
              '\\begin{tikzpicture}',
              '\\begin{axis}[width=9cm,height=6cm,axis lines=middle,xlabel={$x$},ylabel={$y$},xmin=-1,xmax=3,ymin=-0.5,ymax=5]',
              '  \\addplot[domain=-0.5:2.2,samples=80,thick,blue] {x^2};',
              '  \\addplot[domain=0:2.2,samples=2,thick,red,dashed] {2*x - 1};',
              '  \\fill (axis cs:1,1) circle (2pt) node[above left] {$(1,1)$};',
              '\\end{axis}',
              '\\end{tikzpicture}',
            ].join('\n'),
            libraries: ['calc', 'intersections', 'not_allowed_lib'],
            usePgfplots: false,
            borderPt: 6,
            caption: 'Tangent line to $y = x^2$ at $(1, 1)$',
            equations: ['y = x^2', '$$y - 1 = 2(x - 1)$$'],
            annotations: [
              { id: 'a1', label: 'Point of tangency', coordinate: '(1, 1)', equation: 'f(1) = 1', note: 'Shared point on both curves.' },
              { id: 'a2', label: 'Slope', equation: 'm = 2', note: 'Derivative evaluated at $x = 1$.' },
            ],
            compiledSvgDataUrl: SAMPLE_SVG_DATA_URL,
            svgWidth: 120,
            svgHeight: 80,
            renderStatus: 'compiled',
          },
        },
        'canvas-1': {
          kind: 'canvas',
          moduleId: 'canvas-1',
          beatId: 'b1',
          title: 'Core Concepts',
          markdown: [
            '# Intuition',
            '',
            'Keep 50% attention on the limit $h \\to 0$ and 50% on geometry.',
            '',
            '| Term | Meaning |',
            '| :--- | ---: |',
            '| Secant | Average rate of change |',
            '| Tangent | Instantaneous rate $f\'(x)$ |',
          ].join('\n'),
          blocks: [
            {
              blockId: 'blk-callout',
              kind: 'callout',
              title: 'Exam Tip',
              content: 'Always verify continuity before differentiating.',
            },
            {
              blockId: 'blk-cmp',
              kind: 'comparison',
              title: 'Algebraic View',
              content: 'Evaluate $\\frac{f(x+h)-f(x)}{h}$ as $h \\to 0$.',
              parallelLabel: 'Geometric View',
              parallelContent: 'Rotate the secant line until both points merge.',
              annotations: [
                { term: 'Derivative', reading: 'duh-RIV-uh-tiv', tag: 'calculus', note: 'Instantaneous slope at $x$.' },
              ],
            },
            {
              blockId: 'blk-quote',
              kind: 'quote',
              title: 'Historic Note',
              content: 'Newton and Leibniz formalized this ratio independently.',
            },
          ],
          highlightedBlockId: null,
          revision: 1,
        },
        'lab-1': {
          kind: 'lab',
          moduleId: 'lab-1',
          beatId: 'b2',
          title: 'Numerical Derivative Lab',
          activeFilePath: 'slope.py',
          mode: 'editable',
          runnable: true,
          revision: 1,
          files: {
            'slope.py': {
              filePath: 'slope.py',
              language: 'python',
              content: 'def f(x):\n    return x * x\nprint((f(1.0001) - f(1.0)) / 0.0001)\n# literal \\end{lstlisting} inside comment',
              revision: 1,
              highlightLines: [3],
              lastAnnotations: [],
              runOutput: { stdout: '2.0001\n', stderr: '', exit_code: 0 },
            },
          },
        },
        'src-1': {
          kind: 'source',
          moduleId: 'src-1',
          beatId: 'b1',
          title: 'Textbook Reference',
          sourceKind: 'document',
          uri: 'docs/calculus_ch2.pdf',
          page: 42,
          totalPages: 120,
          excerpt: 'The slope of a curve at a point equals the limit of secant slopes.',
          caption: 'Chapter 2 introduction.',
          revision: 1,
        },
        'mm-1': {
          kind: 'widget',
          moduleId: 'mm-1',
          beatId: 'b2',
          title: 'Derivative Concept Map',
          widgetType: 'mindmap',
          revision: 1,
          spec: {
            rootId: 'r',
            layout: 'tree-right',
            nodes: [
              { id: 'r', label: 'Derivatives', summary: 'Measure instantaneous change.' },
              { id: 'n1', label: 'Geometric', parentId: 'r', summary: 'Tangent line slope.' },
              { id: 'n2', label: 'Algebraic', parentId: 'r', summary: 'Limit of difference quotient.' },
              { id: 'n3', label: 'Physical', parentId: 'n1', summary: 'Instantaneous velocity.' },
            ],
            edges: [{ from: 'n2', to: 'n3', label: 'models', dashed: true }],
          },
        },
        'tl-1': {
          kind: 'widget',
          moduleId: 'tl-1',
          beatId: 'b2',
          title: 'History of Calculus',
          widgetType: 'timeline',
          revision: 1,
          spec: {
            orientation: 'horizontal',
            events: [
              { id: 'e1', date: '1637', title: 'Fermat', summary: 'Method of adequality.' },
              { id: 'e2', date: '1666', title: 'Newton', summary: 'Fluxions and fluents.' },
              { id: 'e3', date: '1684', title: 'Leibniz', summary: 'Published $dy/dx$ notation.', detail: 'Nova Methodus.' },
            ],
          },
        },
        'rp-1': {
          kind: 'widget',
          moduleId: 'rp-1',
          beatId: 'b2',
          title: 'Office Hours Dialogue',
          widgetType: 'roleplay_stage',
          revision: 1,
          spec: {
            sceneTitle: 'Clarifying Slope',
            setting: 'Professor office hours after lecture.',
            learnerRole: { name: 'Student', role: 'Learner' },
            partnerRole: { name: 'Dr. Ada', role: 'Instructor' },
            turns: [
              { id: 't1', speaker: 'learner', text: 'Why cannot we just plug in $h = 0$?', translation: 'Zero denominator problem' },
              { id: 't2', speaker: 'partner', text: 'Because $0/0$ is indeterminate until we simplify.' },
            ],
            phrasebook: [{ phrase: 'indeterminate form', meaning: 'Expression whose limit needs analysis.' }],
            objectives: [{ id: 'o1', label: 'Explain why $h$ approaches 0', done: true }],
          },
        },
        'pc-1': {
          kind: 'widget',
          moduleId: 'pc-1',
          beatId: 'b2',
          title: 'Quick Review Deck',
          widgetType: 'practice_cards',
          revision: 1,
          spec: {
            deckTitle: 'Tangent Essentials',
            prompt: 'Flip each card to test recall.',
            cards: [
              { id: 'c1', kind: 'flashcard', front: 'Power rule for $x^n$', back: '$n x^{n-1}$' },
            ],
          },
        },
        'wb-1': {
          kind: 'widget',
          moduleId: 'wb-1',
          beatId: 'b2',
          title: 'Sketch Pad',
          widgetType: 'whiteboard',
          revision: 1,
          spec: {
            prompt: 'Sketch the tangent line at $x = 1$.',
            strokes: [{ id: 's1', kind: 'line', x: 0, y: 0, x2: 100, y2: 100, label: 'Rise over run' }],
          },
        },
      },
    },
    beats: [
      { beatId: 'b1', beatSeq: 1, spokenScript: 'Today we connect secant lines to tangent slopes.', speechRate: 1, pauseAfterMs: 250, speaker: 'host' },
      { beatId: 'b2', beatSeq: 2, spokenScript: 'Notice how the tangent matches $f\'(1) = 2$.', speechRate: 1, pauseAfterMs: 250, speaker: 'cohost' },
    ],
  }
}

function buildChineseCourse(): CourseState {
  return {
    ...createInitialCourseState('本节课程用 LuaLaTeX 与 TikZ 讲解二次函数与切线。'),
    phase: 'TEACHING',
    pedagogyMode: 'lecture',
    outline: {
      courseId: 'c-zh-1',
      title: '导数与切线几何精讲',
      topic: '导数与切线',
      beatsCount: 1,
      verifiedArtifacts: [],
      chapters: [
        { chapterId: 'ch1', title: '从割线到切线', summary: '理解瞬时变化率 $f\'(x)$。', included: true },
      ],
    },
    beats: [
      { beatId: 'b1', beatSeq: 1, spokenScript: '我们先看抛物线在点 $(1,1)$ 处的切线斜率。', speechRate: 1, pauseAfterMs: 300, speaker: 'host' },
    ],
  }
}

function buildRichChineseCourse(): CourseState {
  return {
    ...createInitialCourseState('本节课程用 LuaLaTeX 与 TikZ 讲解二次函数在点 $(2,1)$ 处的切线。'),
    phase: 'TEACHING',
    pedagogyMode: 'lecture',
    lastSummary: '掌握函数 $f(x)=\\frac{1}{4}x^2$ 在切点 $(2,1)$ 处的导数与切线方程 $y = x - 1$。',
    outline: {
      courseId: 'c-zh-rich',
      title: '导数与切线几何精讲',
      topic: '导数与切线',
      targetLevel: 'undergraduate',
      beatsCount: 2,
      verifiedArtifacts: [],
      chapters: [
        { chapterId: 'ch1', title: '从割线到切线', summary: '理解瞬时变化率 $f\'(x)$。', included: true },
        { chapterId: 'ch2', title: '高阶近似选读', summary: '泰勒展开预览。', included: false },
      ],
    },
    math: {
      steps: [
        {
          stepId: 'zh_deriv',
          beatId: 'b1',
          latex: "f'(x) = \\frac{1}{2}x \\quad \\text{（一阶导数）}",
          label: '求导公式',
          displayMode: true,
          derivedFrom: [],
        },
        {
          stepId: 'zh_tangent',
          beatId: 'b2',
          latex: "y - 1 = f'(2)(x - 2) \\implies y = x - 1",
          label: '切线方程',
          displayMode: true,
          derivedFrom: ['zh_deriv'],
        },
      ],
      highlightedStepId: 'zh_tangent',
    },
    stage: {
      layout: 'split-horizontal',
      activeModuleIds: ['tikz-zh', 'canvas-zh'],
      moduleOrder: ['tikz-zh', 'canvas-zh', 'lab-zh', 'mm-zh', 'tl-zh', 'pc-zh'],
      modules: {
        'tikz-zh': {
          kind: 'widget',
          moduleId: 'tikz-zh',
          beatId: 'b1',
          title: '抛物线与切线示意图',
          widgetType: 'tikz_diagram',
          revision: 1,
          spec: {
            tikzCode: [
              '\\begin{tikzpicture}',
              '\\begin{axis}[width=9cm,height=6cm,axis lines=middle,xlabel={$x$},ylabel={$y$},xmin=-0.5,xmax=4,ymin=-1,ymax=4]',
              '  \\addplot[domain=0:3.5,samples=80,thick,blue] {0.25*x^2};',
              '  \\addplot[domain=0.5:3.8,samples=2,thick,red,dashed] {x - 1};',
              '  \\fill[red] (axis cs:2,1) circle (2pt) node[above left] {切点 $(2,1)$};',
              '  \\node[red,below right] at (axis cs:3,2) {切线 $y = x - 1$};',
              '\\end{axis}',
              '\\end{tikzpicture}',
            ].join('\n'),
            libraries: ['calc'],
            usePgfplots: true,
            borderPt: 6,
            caption: '抛物线在切点 $(2,1)$ 处的切线 $y = x - 1$',
            equations: ['y = \\frac{1}{4}x^2', 'y = x - 1'],
            annotations: [
              { id: 'az1', label: '切点', coordinate: '(2, 1)', equation: 'f(2) = 1', note: '曲线与切线的公共点。' },
              { id: 'az2', label: '斜率', equation: "f'(2) = 1", note: '瞬时变化率为 1。' },
            ],
            renderStatus: 'source-only',
          },
        },
        'canvas-zh': {
          kind: 'canvas',
          moduleId: 'canvas-zh',
          beatId: 'b1',
          title: '几何与代数对比',
          blocks: [
            {
              blockId: 'zh-cmp',
              kind: 'comparison',
              title: '代数视角',
              content: '计算差商极限 $\\lim_{h\\to 0}\\frac{f(2+h)-f(2)}{h}$ 得到斜率 $1$。',
              parallelLabel: '几何视角',
              parallelContent: '割线围绕切点 $(2,1)$ 旋转并逼近切线 $y = x - 1$。',
            },
          ],
          highlightedBlockId: null,
          revision: 1,
        },
        'lab-zh': {
          kind: 'lab',
          moduleId: 'lab-zh',
          beatId: 'b2',
          title: '数值导数实验',
          activeFilePath: 'tangent.py',
          mode: 'editable',
          runnable: true,
          revision: 1,
          files: {
            'tangent.py': {
              filePath: 'tangent.py',
              language: 'python',
              content: '# 计算点 x = 2 处的导数与切线值\ndef f(x):\n    return 0.25 * x * x\nprint((f(2.0001) - f(2.0)) / 0.0001)\n',
              revision: 1,
              highlightLines: [3],
              lastAnnotations: [],
              runOutput: { stdout: '1.000025\n', stderr: '', exit_code: 0 },
            },
          },
        },
        'mm-zh': {
          kind: 'widget',
          moduleId: 'mm-zh',
          beatId: 'b2',
          title: '导数知识导图',
          widgetType: 'mindmap',
          revision: 1,
          spec: {
            rootId: 'r',
            layout: 'tree-right',
            nodes: [
              { id: 'r', label: '导数与切线', summary: '刻画瞬时变化率。' },
              { id: 'n1', label: '切点坐标', parentId: 'r', summary: '满足曲线方程。' },
              { id: 'n2', label: '切线斜率', parentId: 'r', summary: '等于该点导数值。' },
            ],
            edges: [],
          },
        },
        'tl-zh': {
          kind: 'widget',
          moduleId: 'tl-zh',
          beatId: 'b2',
          title: '微积分发展脉络',
          widgetType: 'timeline',
          revision: 1,
          spec: {
            orientation: 'horizontal',
            events: [
              { id: 'e1', date: '1637', title: '费马求极值', summary: '引入切线思想。' },
              { id: 'e2', date: '1666', title: '牛顿流数法', summary: '描述瞬时速度。' },
              { id: 'e3', date: '1684', title: '莱布尼茨微分', summary: '提出 $dy/dx$ 记号。' },
            ],
          },
        },
        'pc-zh': {
          kind: 'widget',
          moduleId: 'pc-zh',
          beatId: 'b2',
          title: '中文复习闪卡',
          widgetType: 'practice_cards',
          revision: 1,
          spec: {
            deckTitle: '切线基础',
            cards: [
              { id: 'cz1', kind: 'flashcard', front: '切点 $(2,1)$ 处的切线斜率是多少？', back: '$f\'(2) = 1$' },
            ],
          },
        },
      },
    },
    beats: [
      { beatId: 'b1', beatSeq: 1, spokenScript: '我们先看抛物线在切点 $(2,1)$ 处的切线斜率。', speechRate: 1, pauseAfterMs: 300, speaker: 'host' },
      { beatId: 'b2', beatSeq: 2, spokenScript: '代入点斜式即可得到切线方程 $y = x - 1$。', speechRate: 1, pauseAfterMs: 300, speaker: 'cohost' },
    ],
  }
}

describe('LuaLaTeX course handout export', () => {
  it('emits ctexart + amsmath before txfonts without amssymb for Chinese courses', () => {
    const tex = exportCourseLatex(buildChineseCourse())
    expect(tex.startsWith('% !TEX program = lualatex\n')).toBe(true)
    expect(tex).toContain('\\PassOptionsToPackage{no-math}{fontspec}')
    expect(tex).toContain('\\documentclass[UTF8,11pt,a4paper]{ctexart}')
    expect(tex).not.toContain('amssymb')
    const amsmathIdx = tex.indexOf('\\usepackage{amsmath}')
    const saveRmIdx = tex.indexOf('\\let\\dshSavedRmDefault\\rmdefault')
    const txfontsIdx = tex.indexOf('\\usepackage{txfonts}')
    const restoreTtIdx = tex.indexOf('\\let\\ttdefault\\dshSavedTtDefault')
    expect(amsmathIdx).toBeGreaterThan(-1)
    expect(saveRmIdx).toBeGreaterThan(amsmathIdx)
    expect(txfontsIdx).toBeGreaterThan(saveRmIdx)
    expect(restoreTtIdx).toBeGreaterThan(txfontsIdx)
    expect(tex).toContain('\\let\\dshSavedSfDefault\\sfdefault')
    expect(tex).toContain('\\let\\dshSavedTtDefault\\ttdefault')
    expect(tex).toContain('\\let\\rmdefault\\dshSavedRmDefault')
    expect(tex).toContain('\\let\\sfdefault\\dshSavedSfDefault')
    expect(tex).toContain('\\IfFontExistsTF{Times New Roman}')
    expect(tex).toContain('\\IfFontExistsTF{TeX Gyre Termes}')
    expect(tex).toContain('\\IfFontExistsTF{Nimbus Roman}')
    expect(tex).toContain('\\setmainfont{Nimbus Roman}')
    expect(tex).toContain('extendedchars=false,')
    expect(tex).toContain('导数与切线几何精讲')
    expect(tex).toContain('\\end{document}\n')
    expect(tex.endsWith('\n\n')).toBe(false)
  })

  it('detects CJK inside math step.latex when preambleMode is auto', () => {
    const state: CourseState = {
      ...createInitialCourseState('Tangent line lesson'),
      outline: {
        courseId: 'c-math-cjk',
        title: 'Tangent Geometry',
        topic: 'Tangent Geometry',
        beatsCount: 1,
        verifiedArtifacts: [],
        chapters: [],
      },
      math: {
        steps: [
          {
            stepId: 's1',
            beatId: 'b1',
            latex: 'y = x - 1 \\quad \\text{切线}',
            displayMode: true,
            derivedFrom: [],
          },
        ],
        highlightedStepId: 's1',
      },
      beats: [],
    }
    const tex = exportCourseLatex(state, { preambleMode: 'auto' })
    expect(tex).toContain('\\documentclass[UTF8,11pt,a4paper]{ctexart}')
    expect(tex).toContain('\\let\\dshSavedRmDefault\\rmdefault')
    expect(tex).toContain('\\let\\ttdefault\\dshSavedTtDefault')
  })

  it('switches cleanly between article and ctex preambles via auto and explicit preambleMode', () => {
    const enState = buildEnglishRichCourse()
    const autoEn = exportCourseLatex(enState)
    expect(autoEn).toContain('\\documentclass[11pt,a4paper]{article}')
    expect(autoEn).toContain('\\usepackage[T1]{fontenc}')
    expect(autoEn.indexOf('\\usepackage{amsmath}')).toBeLessThan(autoEn.indexOf('\\usepackage{txfonts}'))
    expect(autoEn).not.toContain('\\dshSavedRmDefault')
    expect(autoEn).not.toContain('amssymb')

    const forcedCtex = exportCourseLatex(enState, { preambleMode: 'ctex' })
    expect(forcedCtex).toContain('\\PassOptionsToPackage{no-math}{fontspec}')
    expect(forcedCtex).toContain('\\documentclass[UTF8,11pt,a4paper]{ctexart}')

    const forcedArticleOnZh = exportCourseLatex(buildChineseCourse(), { preambleMode: 'article', language: 'en' })
    expect(forcedArticleOnZh).toContain('\\documentclass[11pt,a4paper]{article}')
    expect(forcedArticleOnZh).toContain('\\usepackage[T1]{fontenc}')
    expect(exportCourseLatexDirect).toBe(exportCourseLatex)
  })

  it('escapes LaTeX specials outside math while preserving inline and display math untouched', () => {
    const escaped = escapeLatexText('50% & #1 _foo_ ~ ^ { } \\ $')
    expect(escaped).toBe('50\\% \\& \\#1 \\_foo\\_ \\textasciitilde{} \\textasciicircum{} \\{ \\} \\textbackslash{} \\$')
    expect(escapeLatexText('DeepSeek Harness · Guided lecture')).toBe('DeepSeek Harness $\\cdot$ Guided lecture')
    expect(escapeLatexText('a — b – c … • × ÷ ± ≤ ≥ ≠ ≈ → ← ↔')).toBe(
      'a --- b -- c \\ldots{} \\textbullet{} $\\times$ $\\div$ $\\pm$ $\\le$ $\\ge$ $\\ne$ $\\approx$ $\\rightarrow$ $\\leftarrow$ $\\leftrightarrow$',
    )

    const headingCodeLatex = convertMarkdownToLatex('#### Example\n\n```python\nprint(1)\n```')
    expect(headingCodeLatex).toContain('\\paragraph*{Example}\\mbox{}\\par\n\n\\begin{lstlisting}[language=Python]')

    const md = [
      '# Main Heading',
      '## Sub Heading',
      '### Minor Heading',
      '#### Deep Heading',
      '',
      'Check 50% & #1 _foo_ ~ ^ { } \\ with $x^2 + y_1$, $$\\frac{a}{b}$$, \\(u_0\\), and \\[v_1\\].',
      'Prices are $10 and $25.50 for **bold** and *italic* and `code_name`.',
      '![Diagram](https://evil.example/a.png) and ![Data](data:image/png;base64,AAAA)',
      '',
      '- item one',
      '- item two',
      '',
      '1. first',
      '2. second',
      '',
      '> quoted **line**',
      '',
      '| Col A | Col B |',
      '| :--- | ---: |',
      '| 100% | $x_1$ |',
      '',
      '```python',
      'print("ok")',
      '\\end{lstlisting}',
      '```',
    ].join('\n')

    const latex = convertMarkdownToLatex(md)
    expect(latex).toContain('\\subsection*{Main Heading}')
    expect(latex).toContain('\\subsubsection*{Sub Heading}')
    expect(latex).toContain('\\paragraph*{Minor Heading}')
    expect(latex).toContain('\\paragraph*{Deep Heading}')
    expect(latex).toContain('50\\% \\& \\#1 \\_foo\\_ \\textasciitilde{} \\textasciicircum{} \\{ \\} \\textbackslash{}')
    expect(latex).toContain('$x^2 + y_1$')
    expect(latex).toContain('$$\\frac{a}{b}$$')
    expect(latex).toContain('\\(u_0\\)')
    expect(latex).toContain('\\[v_1\\]')
    expect(latex).toContain('\\$10 and \\$25.50')
    expect(latex).toContain('\\textbf{bold}')
    expect(latex).toContain('\\emph{italic}')
    expect(latex).toContain('\\texttt{code\\_name}')
    expect(latex).not.toContain('\\includegraphics')
    expect(latex).not.toContain('https://evil.example')
    expect(latex).not.toContain('data:image/png')
    expect(latex).toContain('\\begin{itemize}')
    expect(latex).toContain('\\begin{enumerate}')
    expect(latex).toContain('\\begin{quote}')
    expect(latex).toContain('\\toprule')
    expect(latex).toContain('\\midrule')
    expect(latex).toContain('\\bottomrule')
    expect(latex).toContain('\\begin{lstlisting}[language=Python]')
    expect(latex).toContain('\\end {lstlisting}')
  })

  it('embeds tikz_diagram with allowlisted libraries, auto-detected pgfplots, equations, annotations, and primitive filtering', () => {
    const state = buildEnglishRichCourse()
    const tex = exportCourseLatex(state)
    expect(tex).toContain('\\usepackage{pgfplots}')
    expect(tex).toContain('\\pgfplotsset{compat=1.18}')
    expect(tex).toContain('\\usetikzlibrary{arrows.meta,calc,angles,quotes,positioning,intersections}')
    expect(tex).not.toContain('not_allowed_lib')
    expect(tex).toContain('\\begin{figure}[htbp]')
    expect(tex).toContain('\\begin{tikzpicture}')
    expect(tex).toContain('\\caption{Tangent line to $y = x^2$ at $(1, 1)$}')
    expect(tex).toContain('\\[\ny = x^2\n\\]')
    expect(tex).toContain('\\[\ny - 1 = 2(x - 1)\n\\]')
    expect(tex).toContain('\\texttt{(1, 1)}')
    expect(tex).toContain('Shared point on both curves.')

    // Verify unsafe primitives are sanitized out and bare TikZ snippets are wrapped cleanly.
    const unsafeState: CourseState = {
      ...createInitialCourseState(),
      stage: {
        layout: 'focus',
        activeModuleIds: ['bad-tikz'],
        moduleOrder: ['bad-tikz'],
        modules: {
          'bad-tikz': {
            kind: 'widget',
            moduleId: 'bad-tikz',
            beatId: 'b1',
            title: 'Untrusted Diagram',
            widgetType: 'tikz_diagram',
            revision: 1,
            spec: {
              tikzCode: [
                '\\directlua{os.execute("id")}',
                '\\write18{echo pwn}',
                '\\input{/etc/passwd}',
                '^^5cinput{secret}',
                '\\draw (0,0) -- (2,1);',
              ].join('\n'),
              libraries: [],
              usePgfplots: false,
            },
          },
        },
      },
    }
    const unsafeTex = exportCourseLatex(unsafeState)
    expect(unsafeTex).not.toMatch(/^[^%]*\\directlua/m)
    expect(unsafeTex).not.toMatch(/^[^%]*\\write18/m)
    expect(unsafeTex).not.toMatch(/^[^%]*\\input\{/m)
    expect(unsafeTex).not.toMatch(/^[^%]*\^\^/m)
    expect(unsafeTex).toContain('\\begin{tikzpicture}\n% [sanitized unsafe TeX primitive omitted]')
    expect(unsafeTex).toContain('\\draw (0,0) -- (2,1);')
  })

  it('covers MathBoard lineage, canvas comparison, lab listings, mindmap/timeline TikZ, flashcards, and transcript toggle', () => {
    const extraCards: readonly CourseStudyCard[] = [
      { id: 'ext-1', front: 'Chain rule', back: '$\\frac{d}{dx} f(g(x)) = f\'(g(x)) g\'(x)$', tags: ['calculus'] },
    ]
    const tex = exportCourseLatex(buildEnglishRichCourse(), { extraCards })
    expect(tex).toContain('\\label{step:def_deriv}')
    expect(tex).toContain('\\label{step:parabola-slope}')
    expect(tex).toContain('\\eqref{step:def_deriv}')
    expect(tex).not.toContain('\\eqref{step:missing_step}')
    expect(tex).toContain('\\begin{minipage}[t]{0.47\\textwidth}')
    expect(tex).toContain('Geometric View')
    expect(tex).toContain('\\noindent\\textbf{Output}\\par\\nopagebreak\\smallskip')
    expect(tex).not.toContain('\\paragraph*{Output}')
    expect(tex).not.toContain('\\paragraph*{Roles}')
    expect(tex).not.toContain('\\paragraph*{Dialogue}')
    expect(tex).not.toContain('\\paragraph*{Phrasebook}')
    expect(tex).not.toContain('\\paragraph*{Objectives}')
    expect(tex).toContain('DeepSeek Harness $\\cdot$ Pedagogy mode: Guided lecture')
    expect(tex).not.toContain('DeepSeek Harness · Pedagogy mode')
    expect(tex).toContain('Derivative Concept Map')
    expect(tex).toContain('History of Calculus')
    expect(tex).toContain('Chain rule')
    expect(tex).toContain('Today we connect secant lines')

    const noTranscript = exportCourseLatex(buildEnglishRichCourse(), { includeTranscript: false })
    expect(noTranscript).not.toContain('\\section{Spoken Transcript}')
    expect(noTranscript).not.toContain('Today we connect secant lines')
  })

  it('renders tikz_diagram in Markdown and CSP-compliant offline HTML and handles buildCourseExportArtifact formats', () => {
    const state = buildEnglishRichCourse()
    const md = exportCourseMarkdown(state, 'en')
    expect(md).toContain(`![Tangent line to $y = x^2$ at $(1, 1)$](${SAMPLE_SVG_DATA_URL})`)
    expect(md).toContain('**Plotted equations**')
    expect(md).toContain('$$y = x^2$$')
    expect(md).toContain('**Coordinates and callouts**')
    expect(md).toContain('```latex')

    const html = exportCourseOfflineHtml(state, 'en')
    const cspMatch = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)
    const csp = cspMatch?.[1] ?? ''
    expect(csp).toMatch(/^default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-[A-Za-z0-9+/]+=*'$/)
    const scriptBody = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
    const expectedHash = createHash('sha256').update(scriptBody, 'utf8').digest('base64')
    expect(csp).toContain(`script-src 'sha256-${expectedHash}'`)
    expect(html).toContain('class="tikz-figure"')
    expect(html).toContain(`src="${SAMPLE_SVG_DATA_URL}"`)
    expect(html).toContain('<details class="tikz-source">')
    expect(html).toContain('<math class="math-display"')
    expect(html).not.toMatch(/<img\b[^>]*https?:\/\//i)

    const texArtifact = buildCourseExportArtifact(state, 'latex_tex', 'en')
    expect(texArtifact.filename.endsWith('-handout.tex')).toBe(true)
    expect(texArtifact.mimeType).toBe('text/x-tex;charset=utf-8')
    expect(texArtifact.encoding).toBe('utf8')
    expect(texArtifact.content.startsWith('% !TEX program = lualatex')).toBe(true)

    try {
      buildCourseExportArtifact(state, 'latex_pdf', 'en')
      expect.unreachable('latex_pdf should throw synchronously')
    } catch (error) {
      expect(error).toBeInstanceOf(CourseError)
      expect((error as CourseError).code).toBe('COURSE_LATEX_UNAVAILABLE')
    }
  })

  it('compiles a generated English article+txfonts+tikz+pgfplots handout with real lualatex when installed', async () => {
    let hasLuaLatex = false
    try {
      await execFileAsync('lualatex', ['--version'])
      hasLuaLatex = true
    } catch {
      hasLuaLatex = false
    }
    if (!hasLuaLatex) return

    const tex = exportCourseLatex(buildEnglishRichCourse(), { preambleMode: 'article', language: 'en' })
    const dir = await mkdtemp(join(tmpdir(), 'dsh-course-latex-export-'))
    try {
      const texPath = join(dir, 'handout.tex')
      const pdfPath = join(dir, 'handout.pdf')
      await writeFile(texPath, tex, 'utf8')
      const env = {
        ...process.env,
        openin_any: 'r',
        openout_any: 'p',
        shell_escape: 'f',
        max_print_line: '1000',
      }
      const args = ['--safer', '--no-shell-escape', '--interaction=nonstopmode', '--halt-on-error', 'handout.tex']
      await execFileAsync('lualatex', args, { cwd: dir, env, timeout: 60_000 })
      const pass2 = await execFileAsync('lualatex', args, { cwd: dir, env, timeout: 60_000 })
      expect(pass2.stdout).not.toContain('There were undefined references')
      const pdfBytes = await readFile(pdfPath)
      expect(pdfBytes.byteLength).toBeGreaterThan(1000)
      expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-')

      let hasPdftotext = false
      try {
        await execFileAsync('pdftotext', ['-v'])
        hasPdftotext = true
      } catch {
        hasPdftotext = false
      }
      if (hasPdftotext) {
        const { stdout: extracted } = await execFileAsync('pdftotext', [pdfPath, '-'])
        expect(extracted).toContain('DeepSeek Harness')
        expect(extracted).toContain('Pedagogy mode: Guided lecture')
        expect(extracted).not.toContain('ů')
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 90_000)

  it('compiles a rich Chinese ctexart+txfonts+tikz+pgfplots+listings handout with real lualatex when ctexart is installed', async () => {
    let hasCtex = false
    try {
      await execFileAsync('lualatex', ['--version'])
      const { stdout } = await execFileAsync('kpsewhich', ['ctexart.cls'])
      hasCtex = stdout.trim().length > 0
    } catch {
      hasCtex = false
    }
    if (!hasCtex) return

    const tex = exportCourseLatex(buildRichChineseCourse(), { language: 'zh' })
    const dir = await mkdtemp(join(tmpdir(), 'dsh-course-latex-zh-'))
    try {
      const texPath = join(dir, 'handout.tex')
      const pdfPath = join(dir, 'handout.pdf')
      const logPath = join(dir, 'handout.log')
      await writeFile(texPath, tex, 'utf8')
      const env = {
        ...process.env,
        openin_any: 'r',
        openout_any: 'p',
        shell_escape: 'f',
        max_print_line: '1000',
      }
      const args = ['--no-shell-escape', '--interaction=nonstopmode', '--halt-on-error', 'handout.tex']
      await execFileAsync('lualatex', args, { cwd: dir, env, timeout: 120_000 })
      const pass2 = await execFileAsync('lualatex', args, { cwd: dir, env, timeout: 120_000 })
      const logText = await readFile(logPath, 'utf8')
      expect(pass2.stdout).not.toContain('There were undefined references')
      expect(logText).not.toContain('There were undefined references')
      expect(logText).not.toContain('TU/txr')
      expect(logText).not.toContain('TU/txtt')
      const pdfBytes = await readFile(pdfPath)
      expect(pdfBytes.byteLength).toBeGreaterThan(1000)
      expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-')

      let hasPdftotext = false
      try {
        await execFileAsync('pdftotext', ['-v'])
        hasPdftotext = true
      } catch {
        hasPdftotext = false
      }
      if (hasPdftotext) {
        const { stdout: extracted } = await execFileAsync('pdftotext', [pdfPath, '-'])
        expect(extracted).toContain('切点')
        expect(extracted).not.toContain('ů')
      }

      let hasPdffonts = false
      try {
        await execFileAsync('pdffonts', ['-v'])
        hasPdffonts = true
      } catch {
        hasPdffonts = false
      }
      if (hasPdffonts) {
        const { stdout: fontsOutput } = await execFileAsync('pdffonts', [pdfPath])
        expect(fontsOutput).toMatch(/NimbusRoman|Termes|Times/)
        expect(fontsOutput).not.toContain('LMRoman10-Regular')
        expect(fontsOutput).not.toContain('LMRoman12-Regular')
        expect(fontsOutput).toContain('FandolSong')
        expect(fontsOutput).toMatch(/rtxmi|rtxr|txsy/)
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 180_000)
})
