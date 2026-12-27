import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CourseError } from '../src/errors.ts'
import {
  buildStandaloneTikzTex,
  containsCjkText,
  CourseLatexCompiler,
  extractLatexErrorSummary,
  normalizeTikzLibraries,
  sanitizeCompiledSvg,
  validateTikzSource,
  type LatexCommandExecutionResult,
  type LatexCommandRunner,
} from '../src/latex-compiler.ts'

const OK: LatexCommandExecutionResult = {
  exitCode: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  aborted: false,
}

const FAIL: LatexCommandExecutionResult = {
  exitCode: 1,
  stdout: '',
  stderr: '',
  timedOut: false,
  aborted: false,
}

const MINIMAL_SVG = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="120pt" height="80pt" viewBox="0 0 120 80">',
  '<defs><g id="glyph-0-0"><path d="M0 0 L5 5"/></g></defs>',
  '<use xlink:href="#glyph-0-0" x="10" y="20"/>',
  '</svg>',
].join('\n')

const MINIMAL_PDF = Buffer.from('%PDF-1.5\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8')

interface ChromiumSvgMetrics {
  readonly w: number
  readonly h: number
  readonly nonWhite: number
}

function execFileStdout(command: string, args: readonly string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      {
        shell: false,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error !== null) {
          reject(new Error(error.message, { cause: error }))
          return
        }
        resolve(stdout)
      },
    )
  })
}

async function discoverChromiumExecutable(): Promise<string | null> {
  const fromEnv = process.env.CHROMIUM_PATH
  if (fromEnv !== undefined && fromEnv.length > 0 && existsSync(fromEnv)) {
    return fromEnv
  }

  const playwrightCache = join(homedir(), '.cache', 'ms-playwright')
  if (existsSync(playwrightCache)) {
    const chromiumDirs = (await readdir(playwrightCache))
      .filter(name => name.startsWith('chromium'))
      .sort()
      .reverse()
    for (const chromiumDir of chromiumDirs) {
      const parent = join(playwrightCache, chromiumDir)
      let entries: string[]
      try {
        entries = await readdir(parent)
      } catch (err) {
        // Ignore unreadable or non-directory cache entries during discovery.
        void err
        continue
      }
      for (const entry of entries) {
        if (!entry.startsWith('chrome-linux')) continue
        const candidate = join(parent, entry, 'chrome')
        if (existsSync(candidate)) {
          return candidate
        }
      }
    }
  }

  for (const bin of ['chromium', 'chromium-browser', 'google-chrome']) {
    let rawFound = ''
    try {
      rawFound = await execFileStdout('which', [bin], 5_000)
    } catch (err) {
      // Binary may not be installed on PATH; keep checking fallbacks.
      void err
      continue
    }
    const found = rawFound.trim()
    if (found.length > 0 && existsSync(found)) {
      return found
    }
  }

  return null
}

async function measureSvgInChromium(
  chromiumPath: string,
  tempDir: string,
  fileName: string,
  dataUrl: string,
): Promise<ChromiumSvgMetrics> {
  const htmlPath = join(tempDir, fileName)
  const html = [
    '<!doctype html>',
    '<html><head><meta charset="utf-8"><title>pending</title></head>',
    '<body style="margin:0;background:#ffffff">',
    `<img id="i" src="${dataUrl}" alt="diagram">`,
    '<canvas id="c"></canvas>',
    '<script>',
    '(function () {',
    '  var img = document.getElementById("i");',
    '  var done = false;',
    '  function render() {',
    '    if (done) return;',
    '    done = true;',
    '    var w = img.naturalWidth || img.width;',
    '    var h = img.naturalHeight || img.height;',
    '    var canvas = document.getElementById("c");',
    '    canvas.width = w;',
    '    canvas.height = h;',
    '    var ctx = canvas.getContext("2d");',
    '    ctx.fillStyle = "#ffffff";',
    '    ctx.fillRect(0, 0, w, h);',
    '    ctx.drawImage(img, 0, 0, w, h);',
    '    var data = ctx.getImageData(0, 0, w, h).data;',
    '    var nonWhite = 0;',
    '    for (var i = 0; i < data.length; i += 4) {',
    '      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) nonWhite += 1;',
    '    }',
    '    document.title = JSON.stringify({ w: w, h: h, nonWhite: nonWhite });',
    '  }',
    '  img.addEventListener("load", render);',
    '  img.addEventListener("error", function () { document.title = JSON.stringify({ error: "img-load-failed" }); });',
    '  if (img.complete && img.naturalWidth > 0) render();',
    '})();',
    '</script></body></html>',
  ].join('\n')
  await writeFile(htmlPath, html, 'utf8')

  const dom = await execFileStdout(
    chromiumPath,
    ['--headless=new', '--no-sandbox', '--disable-gpu', '--virtual-time-budget=3000', '--dump-dom', `file://${htmlPath}`],
    20_000,
  )
  const titleMatch = dom.match(/<title>([^<]*)<\/title>/i)
  const rawTitle = (titleMatch?.[1] ?? '').replaceAll('&quot;', '"').replaceAll('&amp;', '&').trim()
  if (rawTitle.length === 0 || rawTitle === 'pending') {
    throw new Error(`Chromium did not populate title metrics for ${fileName}: ${rawTitle || '(empty)'}`)
  }
  const parsed: unknown = JSON.parse(rawTitle)
  if (
    parsed === null
    || typeof parsed !== 'object'
    || !('w' in parsed)
    || !('h' in parsed)
    || !('nonWhite' in parsed)
    || typeof parsed.w !== 'number'
    || typeof parsed.h !== 'number'
    || typeof parsed.nonWhite !== 'number'
  ) {
    throw new Error(`Unexpected Chromium metrics payload for ${fileName}: ${rawTitle}`)
  }
  return { w: parsed.w, h: parsed.h, nonWhite: parsed.nonWhite }
}

function createMockProbeRunner(options: {
  readonly lualatex?: boolean
  readonly ctex?: boolean
  readonly txfonts?: boolean
  readonly tikz?: boolean
  readonly pgfplots?: boolean
  readonly pdftocairo?: boolean
  readonly dvisvgm?: boolean
  readonly onCommand?: LatexCommandRunner
}): LatexCommandRunner {
  return async (command, args, runOpts) => {
    if (command === 'lualatex' && args[0] === '--version') {
      return (options.lualatex ?? true) ? { ...OK, stdout: 'This is LuaHBTeX, Version 1.18.0' } : FAIL
    }
    if (command === 'kpsewhich') {
      const target = args[0]
      if (target === 'ctex.sty' || target === 'ctexart.cls') {
        return (options.ctex ?? false) ? { ...OK, stdout: `/tex/${target}\n` } : FAIL
      }
      if (target === 'txfonts.sty') {
        return (options.txfonts ?? true) ? { ...OK, stdout: '/tex/txfonts.sty\n' } : FAIL
      }
      if (target === 'tikz.sty') {
        return (options.tikz ?? true) ? { ...OK, stdout: '/tex/tikz.sty\n' } : FAIL
      }
      if (target === 'pgfplots.sty') {
        return (options.pgfplots ?? true) ? { ...OK, stdout: '/tex/pgfplots.sty\n' } : FAIL
      }
    }
    if (command === 'pdftocairo' && args[0] === '-v') {
      return (options.pdftocairo ?? true) ? { ...OK, stderr: 'pdftocairo version 25.03.0' } : FAIL
    }
    if (command === 'dvisvgm' && args[0] === '--version') {
      return (options.dvisvgm ?? false) ? { ...OK, stdout: 'dvisvgm 3.0' } : FAIL
    }
    if (options.onCommand !== undefined) {
      return options.onCommand(command, args, runOpts)
    }
    return FAIL
  }
}

describe('latex-compiler static helpers', () => {
  it('detects CJK text while ignoring ASCII, Greek/LaTeX math, and accented Latin', () => {
    expect(containsCjkText('抛物线切线斜率')).toBe(true)
    expect(containsCjkText('グラフを描く')).toBe(true)
    expect(containsCjkText('함수 그래프')).toBe(true)
    expect(containsCjkText('x = 1，y = 1')).toBe(true)
    expect(containsCjkText('（a, b）')).toBe(true)
    expect(containsCjkText('\\draw[->] (-2,0) -- (3,0) node {$\\alpha + \\beta$};')).toBe(false)
    expect(containsCjkText('Tangent at café (x_0, f(x_0))')).toBe(false)
  })

  it('accepts valid TikZ and PGFPlots snippets including comments and escaped line breaks', () => {
    const valid = [
      '% \\directlua{os.execute("id")} in comment is ignored',
      '\\draw[->] (-2,0) -- (3,0) node[right] {$x$};',
      '\\pgfmathsetmacro{\\slope}{2}',
      '\\foreach \\x in {-1,0,1} { \\fill (\\x, \\x*\\x) circle (1.5pt); }',
      '\\node[align=center] at (1,2) {layer\\\\input};',
      '\\begin{axis}[xlabel=$x$, ylabel=$y$] \\addplot {x^2}; \\end{axis}',
    ].join('\n')
    expect(validateTikzSource(valid, 4096)).toBe(valid)
  })

  it('rejects empty, null-byte, and oversized TikZ source with COURSE_INVALID_INPUT', () => {
    expect(() => validateTikzSource('   \n\t ', 1024)).toThrow(CourseError)
    try {
      validateTikzSource('', 1024)
    } catch (err) {
      expect((err as CourseError).code).toBe('COURSE_INVALID_INPUT')
    }

    try {
      validateTikzSource('\\draw (0,0) -- (1,1);\u0000', 1024)
      expect.unreachable()
    } catch (err) {
      expect((err as CourseError).code).toBe('COURSE_INVALID_INPUT')
    }

    try {
      validateTikzSource('\\draw (0,0) -- (1,1);', 8)
      expect.unreachable()
    } catch (err) {
      expect((err as CourseError).code).toBe('COURSE_INVALID_INPUT')
    }
  })

  it('rejects forbidden TeX/LuaTeX escape primitives and hex obfuscation', () => {
    const badInputs: readonly [string, string][] = [
      ['\\directlua{os.execute("id")}', 'directlua'],
      ['\\latelua{print(1)}', 'latelua'],
      ['\\luaexec{print(1)}', 'luaexec'],
      ['\\luacode{print(1)}', 'luacode'],
      ['\\write18{id}', 'write18'],
      ['\\write 18{id}', 'write18'],
      ['\\immediate\\write\\foo{x}', 'immediate'],
      ['\\openin\\fh=/etc/passwd', 'openin'],
      ['\\openout\\fh=out.txt', 'openout'],
      ['\\read\\fh to \\line', 'read'],
      ['\\readline\\fh to \\line', 'readline'],
      ['\\newwrite\\fh', 'newwrite'],
      ['\\newread\\fh', 'newread'],
      ['\\input{/etc/passwd}', 'input'],
      ['\\@@input /etc/passwd', '@@input'],
      ['\\include{secret}', 'include'],
      ['\\catcode`\\@=11', 'catcode'],
      ['\\csname directlua\\endcsname', 'csname'],
      ['\\scantokens{\\input{a}}', 'scantokens'],
      ['\\special{ps:showpage}', 'special'],
      ['\\pdfobj{/Type /Page}', 'pdfobj'],
      ['\\ShellEscape{id}', 'ShellEscape'],
      ['\\documentclass{article}', 'documentclass'],
      ['\\usepackage{shellesc}', 'usepackage'],
      ['\\RequirePackage{shellesc}', 'RequirePackage'],
      ['\\begin{document}', 'document'],
      ['\\end{document}', 'document'],
      ['\\begin{filecontents*}{x.tex}', 'filecontents*'],
      ['\\begin{luacode}print(1)\\end{luacode}', 'luacode'],
      ['\\begin{luacode*}print(1)\\end{luacode*}', 'luacode*'],
      ['\\begin{luacodestar}print(1)\\end{luacodestar}', 'luacodestar'],
      ['\\node {^^5cinput};', '^^'],
      ['\\node {50\\% \\directlua{x}};', 'directlua'],
      ['\\node {a\\\\\\input{/etc/passwd}};', 'input'],
    ]
    for (const [snippet, token] of badInputs) {
      let caught: unknown
      try {
        validateTikzSource(snippet, 4096)
      } catch (err) {
        caught = err
      }
      expect(caught, `expected rejection for ${snippet}`).toBeInstanceOf(CourseError)
      expect((caught as CourseError).code).toBe('COURSE_LATEX_COMPILE_ERROR')
      expect((caught as CourseError).message.toLowerCase()).toContain(token.toLowerCase())
    }
  })

  it('validates and deduplicates allowlisted TikZ libraries', () => {
    expect(normalizeTikzLibraries(undefined)).toEqual([])
    expect(normalizeTikzLibraries([])).toEqual([])
    expect(normalizeTikzLibraries(['arrows.meta', ' calc ', 'arrows.meta', 'angles'])).toEqual([
      'arrows.meta',
      'calc',
      'angles',
    ])
    try {
      normalizeTikzLibraries(['arrows.meta', 'shellesc'])
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(CourseError)
      expect((err as CourseError).code).toBe('COURSE_INVALID_INPUT')
    }
  })

  it('builds standalone LuaLaTeX source with tight-cropping box and proper package order', () => {
    const tex = buildStandaloneTikzTex({
      tikzCode: '\\begin{axis}\\addplot {x^2};\\end{axis}',
      libraries: ['arrows.meta', 'calc'],
      includeCtex: true,
      borderPt: 8,
    })
    expect(tex).toContain('% !TEX program = lualatex')
    expect(tex).toContain('\\PassOptionsToPackage{no-math}{fontspec}')
    expect(tex).toContain('\\usepackage[UTF8,scheme=plain]{ctex}')
    expect(tex.indexOf('\\usepackage{amsmath}')).toBeLessThan(tex.indexOf('\\usepackage{txfonts}'))
    expect(tex).toContain('\\let\\dshSavedRmDefault\\rmdefault')
    expect(tex).toContain('\\let\\dshSavedSfDefault\\sfdefault')
    expect(tex).toContain('\\let\\dshSavedTtDefault\\ttdefault')
    expect(tex.indexOf('\\let\\dshSavedRmDefault\\rmdefault')).toBeLessThan(tex.indexOf('\\usepackage{txfonts}'))
    expect(tex.indexOf('\\usepackage{txfonts}')).toBeLessThan(tex.indexOf('\\let\\rmdefault\\dshSavedRmDefault'))
    expect(tex).not.toContain('amssymb')
    expect(tex).not.toContain('standalone')
    expect(tex).toContain('\\usepackage{pgfplots}')
    expect(tex).toContain('\\pgfplotsset{compat=1.18}')
    expect(tex).toContain('\\usetikzlibrary{arrows.meta,calc}')
    expect(tex).toContain('\\IfFontExistsTF{Times New Roman}')
    expect(tex).toContain('\\setmainfont{TeX Gyre Termes}')
    expect(tex).toContain('\\setmainfont{Nimbus Roman}')
    expect(tex.indexOf('\\let\\ttdefault\\dshSavedTtDefault')).toBeLessThan(tex.indexOf('\\IfFontExistsTF{Times New Roman}'))
    expect(tex).toContain('\\edef\\dshborder{8pt}')
    expect(tex).toContain('\\begin{tikzpicture}')
    expect(tex).toContain('\\end{tikzpicture}')
    expect(tex).toContain('\\pdfvariable horigin=0pt')
    expect(tex).toContain('\\shipout\\vbox')
    expect(tex).not.toContain('\\oddsidemargin')
    expect(tex).not.toContain('\\topmargin')

    const alreadyWrapped = buildStandaloneTikzTex({
      tikzCode: '\\begin{tikzpicture}\n\\draw (0,0) -- (1,1);\n\\end{tikzpicture}',
      includeCtex: false,
    })
    expect(alreadyWrapped).not.toContain('\\usepackage[UTF8,scheme=plain]{ctex}')
    expect(alreadyWrapped).not.toContain('\\dshSavedRmDefault')
    expect(alreadyWrapped).not.toContain('\\IfFontExistsTF{Times New Roman}')
    expect(alreadyWrapped).not.toContain('\\usepackage{pgfplots}')
    expect(alreadyWrapped.match(/\\begin\{tikzpicture\}/g)?.length).toBe(1)
  })

  it('sanitizes compiled SVG while preserving internal refs and extracting dimensions', () => {
    const dirty = [
      '<?xml version="1.0"?>',
      '<!-- secret comment -->',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="144pt" height="96pt" viewBox="0 0 144 96" onload="alert(1)">',
      '<script>alert(2)</script>',
      '<script/>',
      '<foreignObject width="10" height="10"><div>xss</div></foreignObject>',
      '<g onclick="evil()" style="background:url(https://evil.example/a.png)">',
      '<use xlink:href="#glyph-0-0"/>',
      '<a href="#clip-0">ok</a>',
      '<a href="https://evil.example">bad</a>',
      '<a xlink:href="javascript:alert(3)">bad2</a>',
      '</g>',
      '</svg>',
    ].join('\n')

    const result = sanitizeCompiledSvg(dirty, 10_000)
    expect(result.svg.startsWith('<svg')).toBe(true)
    expect(result.svg.endsWith('</svg>')).toBe(true)
    expect(result.svg).not.toContain('<!--')
    expect(result.svg).not.toContain('<script')
    expect(result.svg).not.toContain('foreignObject')
    expect(result.svg).not.toContain('onload=')
    expect(result.svg).not.toContain('onclick=')
    expect(result.svg).not.toContain('javascript:')
    expect(result.svg).not.toContain('https://evil.example')
    expect(result.svg).toContain('xlink:href="#glyph-0-0"')
    expect(result.svg).toContain('href="#clip-0"')
    expect(result.width).toBe(144)
    expect(result.height).toBe(96)
    expect(result.dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(Buffer.from(result.dataUrl.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8')).toBe(result.svg)

    // Falls back to width/height attributes when viewBox is absent.
    const noViewBox = sanitizeCompiledSvg('<svg width="72.5pt" height="36px"><path d="M0 0"/></svg>', 1024)
    expect(noViewBox.width).toBe(72.5)
    expect(noViewBox.height).toBe(36)

    // Rejects invalid root or oversized SVG.
    expect(() => sanitizeCompiledSvg('<html>nope</html>', 1024)).toThrow(CourseError)
    expect(() => sanitizeCompiledSvg(MINIMAL_SVG, 10)).toThrow(CourseError)
  })

  it('unwraps SVG 1.2 pageSet and page wrappers to the first non-empty page', () => {
    const wrapped = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="120pt" height="80pt" viewBox="0 0 120 80">',
      '<defs><g id="glyph-0-0"><path d="M0 0 L5 5"/></g></defs>',
      '<pageSet>',
      '<page/>',
      '<page><script>alert(1)</script></page>',
      '<page><g id="surface1"><path d="M10 10 L90 70" stroke="#111"/><use xlink:href="#glyph-0-0"/></g></page>',
      '<page></page>',
      '<page><path d="M0 0 L1 1"/></page>',
      '</pageSet>',
      '</svg>',
    ].join('\n')

    const unwrapped = sanitizeCompiledSvg(wrapped, 10_000)
    expect(unwrapped.svg).not.toContain('<pageSet')
    expect(unwrapped.svg).not.toContain('</pageSet')
    expect(unwrapped.svg).not.toContain('<page>')
    expect(unwrapped.svg).not.toContain('<page ')
    expect(unwrapped.svg).not.toContain('<page/')
    expect(unwrapped.svg).not.toContain('</page')
    expect(unwrapped.svg).not.toContain('<script')
    expect(unwrapped.svg).toContain('<defs><g id="glyph-0-0"><path d="M0 0 L5 5"/></g></defs>')
    expect(unwrapped.svg).toContain('<g id="surface1"><path d="M10 10 L90 70" stroke="#111"/><use xlink:href="#glyph-0-0"/></g>')
    expect(unwrapped.svg).not.toContain('M0 0 L1 1')
    expect(unwrapped.width).toBe(120)
    expect(unwrapped.height).toBe(80)

    const standalonePages = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40" viewBox="0 0 60 40">',
      '<page id="p1"></page>',
      '<page id="p2"><rect x="5" y="5" width="20" height="20" fill="#222"/></page>',
      '<page id="p3"><rect x="30" y="5" width="20" height="20" fill="#444"/></page>',
      '</svg>',
    ].join('\n')
    const standaloneResult = sanitizeCompiledSvg(standalonePages, 10_000)
    expect(standaloneResult.svg).not.toContain('<page')
    expect(standaloneResult.svg).not.toContain('</page')
    expect(standaloneResult.svg).toContain('x="5"')
    expect(standaloneResult.svg).not.toContain('x="30"')
  })

  it('extracts concise LaTeX error summaries with line context', () => {
    const log = [
      'This is LuaHBTeX, Version 1.18.0',
      '! Undefined control sequence.',
      'l.24 \\badcmd',
      '            {x}',
      'Type  H <return>  for immediate help.',
    ].join('\n')
    expect(extractLatexErrorSummary(log)).toBe('! Undefined control sequence. | l.24 \\badcmd')
    expect(extractLatexErrorSummary('! Emergency stop.\n<*> figure.tex')).toContain('Emergency stop')
    expect(extractLatexErrorSummary('')).toBe('Unknown LaTeX compilation failure.')
  })
})

describe('CourseLatexCompiler mocked toolchain', () => {
  it('short-circuits when disabled by configuration', async () => {
    let called = 0
    const compiler = new CourseLatexCompiler({
      enabled: false,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: async () => {
        called += 1
        return OK
      },
    })
    const status = await compiler.probe()
    expect(status.enabled).toBe(false)
    expect(status.available).toBe(false)
    expect(called).toBe(0)
    await expect(compiler.compileTikzToSvg({ tikzCode: '\\draw (0,0)--(1,1);' })).rejects.toMatchObject({
      code: 'COURSE_LATEX_UNAVAILABLE',
    })
    await expect(compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}Hi\\end{document}')).rejects.toMatchObject({
      code: 'COURSE_LATEX_UNAVAILABLE',
    })
  })

  it('coalesces concurrent probe calls and caches status per instance', async () => {
    let probeCalls = 0
    const compiler = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: async (cmd, args) => {
        probeCalls += 1
        await new Promise(resolve => setTimeout(resolve, 10))
        return createMockProbeRunner({})(cmd, args, { timeoutMs: 5000, maxBufferBytes: 1024 })
      },
    })
    const [a, b] = await Promise.all([compiler.probe(), compiler.probe()])
    const c = await compiler.probe()
    expect(a).toEqual(b)
    expect(b).toEqual(c)
    // 8 checks total (lualatex, 5 kpsewhich, pdftocairo, dvisvgm) executed only once.
    expect(probeCalls).toBe(8)
  })

  it('fails unavailable when toolchain or required packages are missing', async () => {
    const noLualatex = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: createMockProbeRunner({ lualatex: false }),
    })
    await expect(noLualatex.compileTikzToSvg({ tikzCode: '\\draw (0,0)--(1,1);' })).rejects.toMatchObject({
      code: 'COURSE_LATEX_UNAVAILABLE',
    })

    const noCtex = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: createMockProbeRunner({ ctex: false }),
    })
    await expect(noCtex.compileTikzToSvg({ tikzCode: '\\node {中文标注};' })).rejects.toThrow(/ctex|texlive-lang-chinese/)
    await expect(
      noCtex.compileLatexDocumentToPdf('\\documentclass{ctexart}\\begin{document}你好\\end{document}'),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_UNAVAILABLE' })
    await expect(
      noCtex.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}Hi\\end{document}', { requireCtex: true }),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_UNAVAILABLE' })

    const noPgfplots = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: createMockProbeRunner({ pgfplots: false }),
    })
    await expect(
      noPgfplots.compileTikzToSvg({ tikzCode: '\\begin{axis}\\addplot {x};\\end{axis}' }),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_UNAVAILABLE' })
  })

  it('uses dvisvgm fallback when pdftocairo is unavailable and cleans temp dir', async () => {
    let observedCwd = ''
    let converterCmd = ''
    let converterArgs: readonly string[] = []
    const compiler = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: createMockProbeRunner({
        pdftocairo: false,
        dvisvgm: true,
        onCommand: async (command, args, opts) => {
          observedCwd = opts.cwd ?? ''
          if (command === 'lualatex') {
            expect(opts.env?.openin_any).toBe('r')
            expect(opts.env?.openout_any).toBe('p')
            expect(opts.env?.shell_escape).toBe('f')
            expect(args).toContain('--safer')
            expect(args).toContain('--no-shell-escape')
            await writeFile(join(observedCwd, 'figure.pdf'), MINIMAL_PDF)
            return OK
          }
          converterCmd = command
          converterArgs = args
          await writeFile(join(observedCwd, 'figure.svg'), MINIMAL_SVG, 'utf8')
          return OK
        },
      }),
    })

    const res = await compiler.compileTikzToSvg({ tikzCode: '\\draw (0,0)--(1,1);' })
    expect(converterCmd).toBe('dvisvgm')
    expect(converterArgs).toEqual(['--pdf', '--no-fonts', '-o', 'figure.svg', 'figure.pdf'])
    expect(res.width).toBe(120)
    expect(res.height).toBe(80)
    expect(existsSync(observedCwd)).toBe(false)
  })

  it('invokes pdftocairo with single-page flags (-f 1 -l 1)', async () => {
    let converterCmd = ''
    let converterArgs: readonly string[] = []
    const compiler = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: createMockProbeRunner({
        pdftocairo: true,
        onCommand: async (command, args, opts) => {
          const cwd = opts.cwd ?? ''
          if (command === 'lualatex') {
            await writeFile(join(cwd, 'figure.pdf'), MINIMAL_PDF)
            return OK
          }
          converterCmd = command
          converterArgs = args
          await writeFile(join(cwd, 'figure.svg'), MINIMAL_SVG, 'utf8')
          return OK
        },
      }),
    })

    const res = await compiler.compileTikzToSvg({ tikzCode: '\\draw (0,0)--(1,1);' })
    expect(converterCmd).toBe('pdftocairo')
    expect(converterArgs).toEqual(['-svg', '-f', '1', '-l', '1', 'figure.pdf', 'figure.svg'])
    expect(res.svg).not.toContain('<pageSet')
    expect(res.svg).not.toContain('<page>')
  })

  it('reports timeout, abort, and log-file errors while cleaning up temp dir', async () => {
    let timedOutDir = ''
    const timeoutCompiler = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 250,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: createMockProbeRunner({
        onCommand: async (_cmd, _args, opts) => {
          timedOutDir = opts.cwd ?? ''
          return { ...FAIL, timedOut: true }
        },
      }),
    })
    await expect(timeoutCompiler.compileTikzToSvg({ tikzCode: '\\draw (0,0)--(1,1);' })).rejects.toThrow(/timed out/)
    expect(existsSync(timedOutDir)).toBe(false)

    const aborted = new AbortController()
    aborted.abort()
    const abortCompiler = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: createMockProbeRunner({}),
    })
    await expect(abortCompiler.compileTikzToSvg({ tikzCode: '\\draw (0,0)--(1,1);' }, aborted.signal)).rejects.toMatchObject({
      code: 'COURSE_LATEX_UNAVAILABLE',
    })

    let logErrDir = ''
    const logErrCompiler = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: createMockProbeRunner({
        onCommand: async (_cmd, _args, opts) => {
          logErrDir = opts.cwd ?? ''
          await writeFile(join(logErrDir, 'figure.log'), '! Undefined control sequence.\nl.18 \\oops\n', 'utf8')
          return FAIL
        },
      }),
    })
    await expect(logErrCompiler.compileTikzToSvg({ tikzCode: '\\oops' })).rejects.toThrow(/Undefined control sequence/)
    expect(existsSync(logErrDir)).toBe(false)
  })

  it('validates PDF documents, runs a second pass for cross-refs, extracts warnings, and enforces output cap', async () => {
    let passes = 0
    const compiler = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024,
      runner: createMockProbeRunner({
        onCommand: async (command, _args, opts) => {
          expect(command).toBe('lualatex')
          passes += 1
          await writeFile(join(opts.cwd!, 'handout.pdf'), MINIMAL_PDF)
          const stdout = passes === 1
            ? 'LaTeX Warning: Reference `eq:a` on page 1 undefined.\nLaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.'
            : 'LaTeX Warning: Overfull \\hbox in paragraph.'
          return { ...OK, stdout }
        },
      }),
    })

    await expect(
      compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}\\directlua{os.execute("id")}\\end{document}'),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_COMPILE_ERROR' })
    await expect(
      compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}\\write18{id}\\end{document}'),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_COMPILE_ERROR' })
    await expect(
      compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}\\immediate\\write\\fh{x}\\end{document}'),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_COMPILE_ERROR' })
    await expect(
      compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}\\csname directlua\\endcsname\\end{document}'),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_COMPILE_ERROR' })
    await expect(
      compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}^^5cinput{a}\\end{document}'),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_COMPILE_ERROR' })
    await expect(
      compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}\\begin{luacode}os.execute("id")\\end{luacode}\\end{document}'),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_COMPILE_ERROR' })
    await expect(
      compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}\\begin{luacode*}print(1)\\end{luacode*}\\end{document}'),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_COMPILE_ERROR' })
    await expect(
      compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}\\begin{luacodestar}print(1)\\end{luacodestar}\\end{document}'),
    ).rejects.toMatchObject({ code: 'COURSE_LATEX_COMPILE_ERROR' })

    const pdf = await compiler.compileLatexDocumentToPdf(
      '\\documentclass{article}\\begin{document}\\tableofcontents\\eqref{eq:a}\\end{document}',
    )
    expect(passes).toBe(2)
    expect(pdf.usedCtex).toBe(false)
    expect(pdf.byteLength).toBe(MINIMAL_PDF.byteLength)
    expect(Buffer.from(pdf.pdfBase64, 'base64').subarray(0, 5).toString('ascii')).toBe('%PDF-')
    expect(pdf.warnings).toEqual(['LaTeX Warning: Overfull \\hbox in paragraph.'])

    const tinyCap = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 8,
      runner: createMockProbeRunner({
        onCommand: async (_cmd, _args, opts) => {
          await writeFile(join(opts.cwd!, 'handout.pdf'), MINIMAL_PDF)
          return OK
        },
      }),
    })
    await expect(
      tinyCap.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}Hi\\end{document}'),
    ).rejects.toThrow(/exceeds maximum allowed size/)
  })

  it('passes --safer only when luaotfload is not needed while always enforcing --no-shell-escape and safe env', async () => {
    const calls: { readonly args: readonly string[]; readonly env: NodeJS.ProcessEnv | undefined }[] = []
    const compiler = new CourseLatexCompiler({
      enabled: true,
      timeoutMs: 5000,
      maxTikzBytes: 4096,
      maxLatexOutputBytes: 1024 * 1024,
      runner: createMockProbeRunner({
        ctex: true,
        onCommand: async (command, args, opts) => {
          if (command === 'lualatex') {
            calls.push({ args, env: opts.env })
            const target = args.at(-1) ?? ''
            await writeFile(join(opts.cwd!, target.replace(/\.tex$/i, '.pdf')), MINIMAL_PDF)
            return OK
          }
          await writeFile(join(opts.cwd!, 'figure.svg'), MINIMAL_SVG, 'utf8')
          return OK
        },
      }),
    })

    await compiler.compileTikzToSvg({ tikzCode: '\\draw (0,0)--(1,1);', includeCtex: false })
    await compiler.compileTikzToSvg({ tikzCode: '\\node {切点 $(1,1)$};', includeCtex: true })
    await compiler.compileLatexDocumentToPdf('\\documentclass{article}\\begin{document}Hi\\end{document}')
    await compiler.compileLatexDocumentToPdf('\\documentclass{ctexart}\\begin{document}你好\\end{document}')
    await compiler.compileLatexDocumentToPdf('\\documentclass{article}\\usepackage{fontspec}\\begin{document}Hi\\end{document}')
    await compiler.compileLatexDocumentToPdf('\\documentclass{article}\\usepackage[no-math]{luatexja-fontspec}\\begin{document}Hi\\end{document}')
    await compiler.compileLatexDocumentToPdf('\\documentclass{article}\\usepackage{amsmath, luatexja}\\begin{document}Hi\\end{document}')

    expect(calls).toHaveLength(7)
    for (const call of calls) {
      expect(call.args).toContain('--no-shell-escape')
      expect(call.args).toContain('--interaction=nonstopmode')
      expect(call.args).toContain('--halt-on-error')
      expect(call.env?.openin_any).toBe('r')
      expect(call.env?.openout_any).toBe('p')
      expect(call.env?.shell_escape).toBe('f')
      expect(call.env?.max_print_line).toBe('1000')
    }
    expect(calls[0]?.args).toContain('--safer')
    expect(calls[1]?.args).not.toContain('--safer')
    expect(calls[2]?.args).toContain('--safer')
    expect(calls[3]?.args).not.toContain('--safer')
    expect(calls[4]?.args).not.toContain('--safer')
    expect(calls[5]?.args).not.toContain('--safer')
    expect(calls[6]?.args).not.toContain('--safer')
  })
})

describe('CourseLatexCompiler real LuaLaTeX integration', () => {
  const compiler = new CourseLatexCompiler({
    enabled: true,
    timeoutMs: 30_000,
    maxTikzBytes: 32_768,
    maxLatexOutputBytes: 4 * 1024 * 1024,
  })

  it('probes the real host LuaLaTeX + txfonts + tikz + pgfplots + pdftocairo toolchain', async () => {
    const status = await compiler.probe()
    expect(status.enabled).toBe(true)
    expect(status.available).toBe(true)
    expect(status.lualatex).toBe(true)
    expect(status.txfonts).toBe(true)
    expect(status.tikz).toBe(true)
    expect(status.pgfplots).toBe(true)
    expect(status.svgConverter).toBe('pdftocairo')
  })

  it('compiles a parabola and tangent TikZ diagram to tight-cropped vector SVG', async () => {
    const status = await compiler.probe()
    if (!status.available) return

    const res = await compiler.compileTikzToSvg({
      tikzCode: [
        '\\draw[->, >=Latex] (-2,0) -- (2.8,0) node[right] {$x$};',
        '\\draw[->, >=Latex] (0,-0.6) -- (0,4.2) node[above] {$y$};',
        '\\draw[domain=-1.8:2.0, smooth, thick, blue] plot (\\x, {\\x*\\x});',
        '\\draw[domain=-0.2:2.2, thick, red, dashed] plot (\\x, {2*\\x - 1});',
        '\\fill (1,1) circle (2pt) node[below right] {$(1,1)$};',
      ].join('\n'),
      libraries: ['arrows.meta'],
      borderPt: 6,
    })

    expect(res.usedPgfplots).toBe(false)
    expect(res.dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(res.svg).toContain('<svg')
    expect(res.byteLength).toBeGreaterThan(100)
    expect(res.width).toBeGreaterThan(0)
    expect(res.width).toBeLessThan(600)
    expect(res.height).toBeGreaterThan(0)
    expect(res.height).toBeLessThan(600)
  }, 30_000)

  it('compiles a PGFPlots equation plot to tight-cropped vector SVG', async () => {
    const status = await compiler.probe()
    if (!status.available || !status.pgfplots) return

    const res = await compiler.compileTikzToSvg({
      tikzCode: [
        '\\begin{axis}[',
        '  width=6cm, height=4.5cm,',
        '  axis lines=middle,',
        '  xlabel={$x$}, ylabel={$y$},',
        '  domain=-2:2, samples=41',
        ']',
        '\\addplot[blue, thick] {x^2};',
        '\\addplot[red, dashed] {2*x - 1};',
        '\\end{axis}',
      ].join('\n'),
    })

    expect(res.usedPgfplots).toBe(true)
    expect(res.dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(res.svg).toContain('<svg')
    expect(res.byteLength).toBeGreaterThan(100)
    expect(res.width).toBeGreaterThan(0)
    expect(res.width).toBeLessThan(600)
    expect(res.height).toBeGreaterThan(0)
    expect(res.height).toBeLessThan(600)
  }, 30_000)

  it('reports actionable diagnostics on invalid TikZ syntax', async () => {
    const status = await compiler.probe()
    if (!status.available) return

    let caught: unknown
    try {
      await compiler.compileTikzToSvg({ tikzCode: '\\thiscommanddoesnotexist{1};' })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(CourseError)
    expect((caught as CourseError).code).toBe('COURSE_LATEX_COMPILE_ERROR')
    expect((caught as CourseError).message).toContain('Undefined control sequence')
  }, 30_000)

  it('compiles an article + txfonts + tikz document to a valid PDF binary', async () => {
    const status = await compiler.probe()
    if (!status.lualatex || !status.txfonts || !status.tikz) return

    const doc = [
      '\\documentclass{article}',
      '\\usepackage{amsmath}',
      '\\usepackage{txfonts}',
      '\\usepackage{tikz}',
      '\\begin{document}',
      '\\section{Derivative of a Parabola}',
      'For $f(x) = x^2$, the derivative is $f\\prime(x) = 2x$.',
      '\\begin{equation}',
      '  \\int_0^1 x^2 \\, dx = \\frac{1}{3}.',
      '\\end{equation}',
      '\\begin{center}',
      '\\begin{tikzpicture}',
      '\\draw[->] (-1,0) -- (2,0) node[right] {$x$};',
      '\\draw[->] (0,-0.5) -- (0,2.5) node[above] {$y$};',
      '\\draw[blue, thick, domain=-1:1.5] plot (\\x, {\\x*\\x});',
      '\\end{tikzpicture}',
      '\\end{center}',
      '\\end{document}',
    ].join('\n')

    const res = await compiler.compileLatexDocumentToPdf(doc)
    expect(res.usedCtex).toBe(false)
    expect(res.byteLength).toBeGreaterThan(1000)
    const header = Buffer.from(res.pdfBase64, 'base64').subarray(0, 5).toString('ascii')
    expect(header).toBe('%PDF-')
  }, 30_000)

  it('compiles Chinese ctex TikZ diagrams to tight-cropped vector SVG', async () => {
    const status = await compiler.probe()
    if (!status.available || !status.ctex) return

    const reproCode = '\\begin{tikzpicture}\\node {切点 $(1,1)$};\\end{tikzpicture}'
    const reproTex = buildStandaloneTikzTex({ tikzCode: reproCode, includeCtex: true })
    expect(reproTex).toContain('\\usepackage[UTF8,scheme=plain]{ctex}')
    expect(reproTex).toContain('\\let\\dshSavedRmDefault\\rmdefault')

    const simple = await compiler.compileTikzToSvg({ tikzCode: reproCode, includeCtex: true })
    expect(simple.usedCtex).toBe(true)
    expect(simple.dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(simple.svg).toContain('<svg')
    expect(simple.svg).not.toContain('<pageSet')
    expect(simple.svg).not.toContain('<page>')
    expect(simple.byteLength).toBeGreaterThan(100)
    expect(simple.width).toBeGreaterThan(0)
    expect(simple.width).toBeLessThan(500)
    expect(simple.height).toBeGreaterThan(0)
    expect(simple.height).toBeLessThan(500)

    const parabola = await compiler.compileTikzToSvg({
      tikzCode: [
        '\\begin{tikzpicture}[scale=1.1]',
        '  \\draw[->] (-0.5,0) -- (3,0) node[right] {$x$};',
        '  \\draw[->] (0,-0.5) -- (0,2.5) node[above] {$y$};',
        '  \\draw[thick,blue,domain=0:2.5,samples=50] plot (\\x, {0.25*\\x*\\x});',
        '  \\fill[red] (2,1) circle (2pt) node[above left] {切点 $(2,1)$};',
        '\\end{tikzpicture}',
      ].join('\n'),
      includeCtex: true,
    })
    expect(parabola.usedCtex).toBe(true)
    expect(parabola.dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(parabola.svg).toContain('<svg')
    expect(parabola.svg).not.toContain('<pageSet')
    expect(parabola.svg).not.toContain('<page>')
    expect(parabola.byteLength).toBeGreaterThan(100)
    expect(parabola.width).toBeGreaterThan(0)
    expect(parabola.width).toBeLessThan(500)
    expect(parabola.height).toBeGreaterThan(0)
    expect(parabola.height).toBeLessThan(500)
  }, 60_000)

  it('renders compiled Chinese + Times math TikZ SVG visibly in headless Chromium and rejects pageSet regression', async () => {
    const status = await compiler.probe()
    expect(status.available).toBe(true)
    expect(status.ctex).toBe(true)

    const chromiumPath = await discoverChromiumExecutable()
    expect(chromiumPath, 'headless Chromium executable must be available on this host').not.toBeNull()

    const compiled = await compiler.compileTikzToSvg({
      tikzCode: [
        '\\begin{tikzpicture}[scale=1.2]',
        '  \\draw[->] (-0.5,0) -- (2.8,0) node[right] {$x$};',
        '  \\draw[->] (0,-0.5) -- (0,2.8) node[above] {$y$};',
        '  \\draw[thick,blue,domain=-0.4:1.6,samples=50] plot (\\x, {\\x*\\x});',
        '  \\draw[thick,red,dashed,domain=0:2.0] plot (\\x, {2*\\x - 1});',
        '  \\fill[red] (1,1) circle (2pt) node[above left] {切点 $(1,1)$};',
        '  \\node[right, font=\\small] at (1.5,2.0) {DeepSeek 切线 $y = 2x - 1$};',
        '\\end{tikzpicture}',
      ].join('\n'),
      includeCtex: true,
    })
    expect(compiled.svg).not.toContain('<pageSet')
    expect(compiled.svg).not.toContain('<page>')

    const rawPageSetSvg = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80">',
      '<pageSet>',
      '<page><rect x="10" y="10" width="100" height="60" fill="#111111"/></page>',
      '<page></page>',
      '</pageSet>',
      '</svg>',
    ].join('\n')
    const rawPageSetDataUrl = `data:image/svg+xml;base64,${Buffer.from(rawPageSetSvg, 'utf8').toString('base64')}`
    const unwrappedPageSet = sanitizeCompiledSvg(rawPageSetSvg, 10_000)

    const tempDir = await mkdtemp(join(tmpdir(), 'dsh-course-chromium-'))
    try {
      const compiledMetrics = await measureSvgInChromium(chromiumPath!, tempDir, 'compiled.html', compiled.dataUrl)
      expect(compiledMetrics.w).toBeGreaterThan(40)
      expect(compiledMetrics.h).toBeGreaterThan(20)
      expect(compiledMetrics.nonWhite).toBeGreaterThan(200)

      const rawMetrics = await measureSvgInChromium(chromiumPath!, tempDir, 'raw-pageset.html', rawPageSetDataUrl)
      expect(rawMetrics.nonWhite).toBe(0)

      const unwrappedMetrics = await measureSvgInChromium(chromiumPath!, tempDir, 'unwrapped-pageset.html', unwrappedPageSet.dataUrl)
      expect(unwrappedMetrics.nonWhite).toBeGreaterThan(100)
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  }, 60_000)

  it('compiles a Chinese ctexart + txfonts + tikz document to PDF without TU/txr warnings', async () => {
    const status = await compiler.probe()
    if (!status.available || !status.ctex) return

    const doc = [
      '\\PassOptionsToPackage{no-math}{fontspec}',
      '\\documentclass[UTF8]{ctexart}',
      '\\usepackage{amsmath}',
      '\\let\\dshSavedRmDefault\\rmdefault',
      '\\let\\dshSavedSfDefault\\sfdefault',
      '\\let\\dshSavedTtDefault\\ttdefault',
      '\\usepackage{txfonts}',
      '\\let\\rmdefault\\dshSavedRmDefault',
      '\\let\\sfdefault\\dshSavedSfDefault',
      '\\let\\ttdefault\\dshSavedTtDefault',
      '\\usepackage{tikz}',
      '\\begin{document}',
      '\\section{抛物线切线斜率}',
      '对于曲线 $f(x) = x^2$，在切点 $(1,1)$ 处有 $f\\prime(1) = 2$。',
      '\\begin{center}',
      '\\begin{tikzpicture}',
      '\\draw[->] (-0.5,0) -- (2.5,0) node[right] {$x$};',
      '\\draw[->] (0,-0.5) -- (0,2.5) node[above] {$y$};',
      '\\draw[thick,blue,domain=0:1.5] plot (\\x, {\\x*\\x});',
      '\\fill[red] (1,1) circle (2pt) node[above left] {切点 $(1,1)$};',
      '\\end{tikzpicture}',
      '\\end{center}',
      '\\end{document}',
    ].join('\n')

    const res = await compiler.compileLatexDocumentToPdf(doc, { requireCtex: true })
    expect(res.usedCtex).toBe(true)
    expect(res.byteLength).toBeGreaterThan(2000)
    const header = Buffer.from(res.pdfBase64, 'base64').subarray(0, 5).toString('ascii')
    expect(header).toBe('%PDF-')
    expect(res.warnings.join('\n')).not.toContain('TU/txr')
  }, 60_000)
})
