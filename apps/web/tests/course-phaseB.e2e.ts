/**
 * Phase B acceptance Web E2E for `@deepseek-ai/dsh-course-bundle` (ROADMAP "Phase B 验收标准").
 * Boots the shipped Web Loader tree with `course-bundle` enabled and a keyless deterministic
 * replay script (`fixtures/course-phaseB/lessons.ts`), plus the same loopback `/v1/tools/tts`
 * double `course.e2e.ts` uses. One instant-start course walks four universal-stage scenarios:
 *   1. classical-poem close reading with clickable annotations (AnnotatedCanvas);
 *   2. an editable SQL lab the learner edits and runs for real through Host `ctx.shell`;
 *   3. a dropped PDF textbook page grounded on a SourceStage beside a KaTeX board;
 *   4. a scrollable WebGL/HTML Creative Studio demo with hot param updates.
 * A second suite replays the Phase 4–8 legacy `math_append_step` / `code_apply_patch` /
 * `stage_mount_sim` lesson and verifies it still renders after a full page reload from the
 * persisted session log. Each scenario saves one PNG under `DSH_COURSE_PHASEB_SHOTS`
 * (default `/workspace/work/dsh-phaseB-shots`).
 */
import { createServer, type Server } from 'node:http'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-deepseek-auth'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'
import {
  BOARD_MODULE_ID,
  buildPhaseBReplayDoc,
  COURSE_TITLE,
  POEM_CLOSING_REPLY,
  POEM_MODULE_ID,
  POEM_PROMPT,
  POEM_TERM,
  POEM_TERM_NOTE,
  POEM_TERM_READING,
  POEM_TRANSLATION,
  SOURCE_CAPTION,
  SOURCE_CLOSING_REPLY,
  SOURCE_EXCERPT,
  SOURCE_MODULE_ID,
  SOURCE_PDF_NAME,
  SOURCE_PROMPT,
  SQL_CLOSING_REPLY,
  SQL_FILE_PATH,
  SQL_LEARNER_EDIT,
  SQL_MODULE_ID,
  SQL_PROMPT,
  STUDIO_CLOSING_REPLY,
  STUDIO_MODULE_ID,
  STUDIO_PROMPT,
  STUDIO_TITLE,
} from './fixtures/course-phaseB/lessons.ts'
import {
  CODE_FILE_PATH as LEGACY_CODE_FILE_PATH,
  CODE_STDOUT as LEGACY_CODE_STDOUT,
  COURSE_TITLE as LEGACY_COURSE_TITLE,
  LESSON_CLOSING_REPLY as LEGACY_CLOSING_REPLY,
  MATH_STEP_ID as LEGACY_MATH_STEP_ID,
  SIM_TITLE as LEGACY_SIM_TITLE,
} from './fixtures/course/lesson.ts'

const COURSE_BUNDLE = fileURLToPath(new URL('../../../packages/experimental/course-bundle', import.meta.url))
const SOURCE_PDF = fileURLToPath(new URL('./fixtures/course-phaseB/econ-textbook.pdf', import.meta.url))
/**
 * Glyph subset of Noto Sans SC (SIL OFL 1.1) covering only the poem's characters. Headless
 * CI images often ship no CJK system font; the subset is registered with a CJK-only
 * `unicode-range` under the page's own font-family names so screenshots show real glyphs
 * instead of tofu, without changing any Latin text metrics.
 */
const CJK_SUBSET_FONT = fileURLToPath(new URL('./fixtures/course-phaseB/cjk-subset.otf', import.meta.url))
const LEGACY_REPLAY_OVERRIDE = fileURLToPath(new URL('./fixtures/course/replay.override.json', import.meta.url))
const SHOT_DIR = process.env.DSH_COURSE_PHASEB_SHOTS ?? '/workspace/work/dsh-phaseB-shots'
const MODE = webSnapshotMode()
const KEY = 'sk-course-phaseb-web-e2e'
const KEY_REFERENCE = 'DSH_COURSE_PHASEB_WEB_E2E_KEY'
const WORKSPACE_NAME = 'course-phaseb-e2e'

/** Loopback `/v1/tools/tts` double (same contract as `course.e2e.ts`): 600 ms PCM silence per beat. */
async function synthesisDouble() {
  const requests: string[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/v1/tools/tts') {
        res.writeHead(404).end()
        return
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { text: string }
      requests.push(body.text)
      res.writeHead(200, { 'content-type': 'audio/pcm' }).end(Buffer.alloc(Math.round(0.6 * 24_000) * 2))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('course phaseB tts double: no address')
  return {
    origin: `http://127.0.0.1:${String(address.port)}`,
    requests,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => { resolve() })
    }),
  }
}

/** Bind the loopback TTS double to `ctx.deepseekAuth` exactly like `course.e2e.ts`. */
function bindTts(scaffold: WebScaffold, origin: string): void {
  const keyRef = brandString<CredentialRef>(KEY_REFERENCE)
  scaffold.ctx.effect(
    () => scaffold.ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => ({
      baseURL: `${origin}/anthropic`,
      reference: keyRef,
      owner: 'course-phaseb-e2e-tts',
    })),
    'course phaseB e2e: loopback tts auth',
  )
  scaffold.ctx.emit('credentials/reference-updated', keyRef)
}

/**
 * Register the CJK glyph subset under every named font family the stage uses, limited to
 * CJK code points, so Chinese text renders in screenshots on font-less CI images.
 */
async function installCjkFallback(page: Page): Promise<void> {
  const fontBase64 = (await readFile(CJK_SUBSET_FONT)).toString('base64')
  await page.evaluate((b64) => {
    if (document.getElementById('dsh-e2e-cjk-fallback') !== null) return
    const generic = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif',
      'ui-serif', 'ui-monospace', 'math', 'emoji', '-apple-system', 'inherit', 'initial'])
    const families = new Set<string>(['DSH E2E CJK'])
    for (const el of [document.body, ...document.querySelectorAll('body *')]) {
      for (const raw of getComputedStyle(el).fontFamily.split(',')) {
        const name = raw.trim().replace(/^["']|["']$/g, '')
        if (name.length > 0 && !generic.has(name.toLowerCase())) families.add(name)
      }
    }
    const faces = [...families].map(name =>
      `@font-face{font-family:${JSON.stringify(name)};src:url(data:font/otf;base64,${b64}) format("opentype");`
      + 'unicode-range:U+2E80-9FFF,U+F900-FAFF,U+FE30-FE4F,U+FF00-FFEF;}')
    const style = document.createElement('style')
    style.id = 'dsh-e2e-cjk-fallback'
    style.textContent = faces.join('\n')
    document.head.append(style)
  }, fontBase64)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
}

async function shot(page: Page, name: string): Promise<string> {
  await mkdir(SHOT_DIR, { recursive: true })
  await installCjkFallback(page)
  await page.waitForTimeout(300)
  const path = join(SHOT_DIR, name)
  await page.screenshot({ path })
  return path
}

describe.skipIf(MODE === 'record')('web e2e: course Phase B universal stage acceptance', () => {
  let replayRoot: string | undefined
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let services: Awaited<ReturnType<typeof synthesisDouble>>
  const previousKey = process.env[KEY_REFERENCE]

  beforeAll(async () => {
    services = await synthesisDouble()
    process.env[KEY_REFERENCE] = KEY
    replayRoot = await mkdtemp(join(tmpdir(), 'dsh-web-course-phaseb-'))
    const overridePath = join(replayRoot, 'replay.override.json')
    await writeFile(overridePath, `${JSON.stringify(buildPhaseBReplayDoc(), null, 2)}\n`, 'utf8')
    scaffold = await launchWebScaffold({
      profile: { packages: [{ dir: COURSE_BUNDLE, enabled: true }] },
      replayFixture: join(replayRoot, 'override-only.jsonl'),
      replayOverride: overridePath,
      compareReplaySession: false,
      paceMs: 5,
    })
    bindTts(scaffold, services.origin)

    // "Drop" the PDF into the learner workspace so the Source stage's relative uri resolves.
    const workspaceDir = join(scaffold.workspaceCwd, WORKSPACE_NAME)
    await mkdir(workspaceDir, { recursive: true })
    await copyFile(SOURCE_PDF, join(workspaceDir, SOURCE_PDF_NAME))

    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    await page.setViewportSize({ width: 1680, height: 1000 })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd, WORKSPACE_NAME)

    // Grant session-scoped full access via `/permission` so the SQL lab's Host `ctx.shell`
    // run works on CI hosts without bubblewrap/Landlock, verifying `lab-runner.ts` honors the
    // session's resolved `sandboxPolicy` instead of falling back to deployment defaults.
    const mainInput = page.locator('[data-composer-input][contenteditable="true"]:not([data-sidebar-chat] *)').first()
    await mainInput.waitFor({ timeout: 15_000 })
    await mainInput.fill('/permission danger-full-access')
    await mainInput.press('Enter')
    const accessTrigger = page.locator('button[aria-label*="Full access"], button[aria-label*="完全权限"]').first()
    await accessTrigger.waitFor({ timeout: 10_000 })

    // `/course` opens the stage tab (and unlocks audio) without a model call.
    await mainInput.fill('/course')
    await mainInput.press('Enter')
    await page.locator('[data-composer-command="course"]').waitFor({ timeout: 10_000 })
    await mainInput.press('Enter')
    await page.getByTestId('course-stage-root').waitFor({ timeout: 15_000 })
  }, 180_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    await services?.close()
    if (replayRoot !== undefined) await rm(replayRoot, { recursive: true, force: true })
    if (previousKey === undefined) Reflect.deleteProperty(process.env, KEY_REFERENCE)
    else process.env[KEY_REFERENCE] = previousKey
  })

  const mainInput = () => page.locator('[data-composer-input][contenteditable="true"]:not([data-sidebar-chat] *)').first()
  const stageRoot = () => page.getByTestId('course-stage-root')
  const moduleSlot = (id: string) => stageRoot().locator(`[data-stage-module="${id}"]`)

  async function sendTurn(prompt: string, closingReply: string): Promise<void> {
    const settled = scaffold.whenTurnSettled(60_000)
    await mainInput().fill(prompt)
    await mainInput().press('Enter')
    await page.getByText(closingReply, { exact: true }).waitFor({ timeout: 30_000 })
    await settled
    const unlock = page.getByTestId('course-autoplay-unlock')
    if (await unlock.isVisible()) await unlock.click()
  }

  async function pickLayout(name: 'Focus' | 'Split' | 'Gallery'): Promise<void> {
    const tab = stageRoot().getByRole('tab', { name, exact: true })
    const moreMenuBtn = stageRoot().getByTestId('course-more-menu-button')
    await moreMenuBtn.waitFor({ timeout: 10_000 })
    if (await tab.isVisible()) {
      await tab.click()
      return
    }
    await moreMenuBtn.click()
    const item = page.getByRole('menuitem', { name, exact: true })
    await item.waitFor({ timeout: 10_000 })
    await item.click()
  }

  it('1 · classical poem close reading with clickable annotations on the AnnotatedCanvas', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-course-phaseb-poem'))
    await sendTurn(POEM_PROMPT, POEM_CLOSING_REPLY)

    await expect.poll(() => stageRoot().getAttribute('data-course-phase'), { timeout: 15_000 }).toBe('TEACHING')
    await expect.poll(() => stageRoot().getByText(COURSE_TITLE).count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
    const canvas = moduleSlot(POEM_MODULE_ID).getByTestId('course-annotated-canvas')
    await canvas.waitFor({ timeout: 15_000 })
    await expect.poll(() => moduleSlot(POEM_MODULE_ID).isVisible()).toBe(true)

    // Quote / comparison / callout blocks, with the quote highlighted by the beat sync.
    const quote = canvas.locator('[data-block-id="poem-text"]')
    await expect.poll(() => quote.getAttribute('data-block-kind')).toBe('quote')
    await expect.poll(() => quote.getAttribute('data-highlighted')).toBe('true')
    await canvas.locator('[data-block-id="poem-parallel"]').getByText(POEM_TRANSLATION).waitFor({ timeout: 10_000 })
    await canvas.locator('[data-block-id="poem-structure"]').waitFor({ timeout: 10_000 })

    // Annotation chip -> term card with reading + gloss.
    const chip = canvas.getByTestId(`canvas-term-${POEM_TERM}`)
    await expect.poll(() => chip.textContent()).toContain(POEM_TERM_READING)
    await chip.click()
    const termCard = canvas.getByTestId('canvas-term-popover')
    await termCard.getByText(POEM_TERM_NOTE).waitFor({ timeout: 10_000 })
    expect(await chip.getAttribute('aria-pressed')).toBe('true')

    const path = await shot(page, '1-poem-annotated-canvas.png')
    console.info(`[phaseB] screenshot ${path}`)

    // Asking about the annotated term opens the raise-hand intent popover anchored to it.
    await termCard.getByTestId('canvas-ask-term').click()
    const raiseHand = page.getByTestId('course-raise-hand-popover')
    await raiseHand.waitFor({ timeout: 5_000 })
    await page.keyboard.press('Escape')
    await expect.poll(() => raiseHand.count(), { timeout: 5_000 }).toBe(0)
  }, 90_000)

  it('2 · editable SQL lab: learner edits the query and runs it for real', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-course-phaseb-sql'))
    await sendTurn(SQL_PROMPT, SQL_CLOSING_REPLY)

    const lab = moduleSlot(SQL_MODULE_ID)
    await expect.poll(() => lab.isVisible(), { timeout: 15_000 }).toBe(true)
    await lab.getByText(SQL_FILE_PATH, { exact: true }).first().waitFor({ timeout: 15_000 })
    await lab.getByTestId('course-lab-bar').waitFor({ timeout: 10_000 })
    // Tutor-verified output is shown before the learner runs anything.
    await lab.getByText('Grace | 340').waitFor({ timeout: 10_000 })

    // Edit inside CodeMirror: append a new statement at the end of the buffer.
    const editor = lab.locator('.cm-content[contenteditable="true"]')
    await editor.waitFor({ timeout: 15_000 })
    await editor.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type(SQL_LEARNER_EDIT)
    await expect.poll(() => editor.textContent(), { timeout: 5_000 }).toContain('big_orders')
    await lab.getByTestId('course-lab-reset').waitFor({ timeout: 5_000 })

    // Run executes the edited buffer through the Host sandbox shell (python3 sqlite3 in-memory).
    // Capture the drawer as soon as the real run replaces the tutor's pre-verified output, so the
    // screenshot records what the learner sees whether the run succeeded or not.
    await lab.getByTestId('course-lab-run').click()
    const runOutput = lab.locator('pre', { hasText: /big_orders|Error|error|refus/ }).first()
    await runOutput.waitFor({ timeout: 30_000 })
    const path = await shot(page, '2-sql-lab-edit-run.png')
    console.info(`[phaseB] screenshot ${path}`)

    const stdout = lab.locator('pre', { hasText: 'big_orders' })
    await stdout.waitFor({ timeout: 5_000 })
    const text = await stdout.textContent() ?? ''
    expect(text).toContain('Grace | 340')
    expect(text).toMatch(/big_orders\n-+\n2\b/)
    await lab.getByText('Exit 0').first().waitFor({ timeout: 5_000 })
  }, 90_000)

  it('3 · dropped PDF page taught on a SourceStage beside the board', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-course-phaseb-source'))
    await sendTurn(SOURCE_PROMPT, SOURCE_CLOSING_REPLY)

    // The narrow sidebar auto-collapses the scene's `split-horizontal` layout to Focus, so
    // the switcher shows Focus active and a single click on Split overrides directly to Split.
    await pickLayout('Split')
    const dynamic = stageRoot().getByTestId('course-dynamic-stage')
    await expect.poll(() => dynamic.getAttribute('data-stage-layout'), { timeout: 10_000 }).toBe('split-horizontal')
    await expect.poll(() => moduleSlot(SOURCE_MODULE_ID).isVisible(), { timeout: 10_000 }).toBe(true)
    await expect.poll(() => moduleSlot(BOARD_MODULE_ID).isVisible(), { timeout: 10_000 }).toBe(true)

    const source = moduleSlot(SOURCE_MODULE_ID).getByTestId('course-source-stage')
    expect(await source.getAttribute('data-source-kind')).toBe('document')
    await source.getByText('Page 2 of 2').waitFor({ timeout: 10_000 })
    await source.getByText(SOURCE_PDF_NAME).first().waitFor({ timeout: 10_000 })
    const preview = source.getByTestId('course-source-preview').locator('img')
    await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth), { timeout: 10_000 }).toBe(640)
    await source.getByTestId('course-source-excerpt').getByText(SOURCE_EXCERPT).waitFor({ timeout: 10_000 })
    await source.getByText(SOURCE_CAPTION).waitFor({ timeout: 10_000 })

    const board = moduleSlot(BOARD_MODULE_ID).getByTestId('course-annotated-canvas')
    await expect.poll(() => board.locator('.katex').count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2)

    const path = await shot(page, '3-pdf-source-stage.png')
    console.info(`[phaseB] screenshot ${path}`)

    // "Open document" hands the original PDF to the right-sidebar document preview.
    await source.getByTestId('course-source-open-external').click()
    await expect.poll(
      () => page.getByRole('tab', { name: new RegExp(SOURCE_PDF_NAME.replace('.', '\\.')) }).count(),
      { timeout: 15_000 },
    ).toBeGreaterThanOrEqual(1)
  }, 90_000)

  it('4 · scrollable WebGL Creative Studio with hot param updates', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-course-phaseb-studio'))
    // Return to the course stage tab if the document preview took focus.
    const courseTab = page.getByRole('tab', { name: new RegExp(`Interactive course stage|${COURSE_TITLE}`) })
    await courseTab.first().click()
    await sendTurn(STUDIO_PROMPT, STUDIO_CLOSING_REPLY)
    await pickLayout('Focus')

    const studioSlot = moduleSlot(STUDIO_MODULE_ID)
    await expect.poll(() => studioSlot.isVisible(), { timeout: 15_000 }).toBe(true)
    const studio = studioSlot.locator('section[data-sim-status]')
    await studio.getByText(STUDIO_TITLE, { exact: true }).first().waitFor({ timeout: 15_000 })
    await expect.poll(() => studio.getAttribute('data-sim-status'), { timeout: 15_000 }).toBe('running')
    const iframe = studio.locator('iframe[sandbox="allow-scripts"]')
    expect(await iframe.count()).toBe(1)

    const readout = (key: string) => studio.locator(`[data-readout-key="${key}"]`)
    await expect.poll(() => readout('freq').textContent(), { timeout: 15_000 }).toContain('6')
    await expect.poll(() => readout('ackCount').textContent(), { timeout: 10_000 }).toContain('1')
    const renderer = (await readout('renderer').textContent()) ?? ''
    console.info(`[phaseB] studio renderer readout: ${renderer}`)

    // Hot param update keeps the same iframe (no re-handshake).
    await iframe.evaluate((el) => { el.setAttribute('data-e2e-mount-marker', 'initial-mount') })
    const slider = studio.locator('input[type="range"]').first()
    await slider.fill('12')
    await slider.dispatchEvent('change')
    await expect.poll(() => readout('freq').textContent(), { timeout: 10_000 }).toContain('12')
    await expect.poll(() => readout('ackCount').textContent(), { timeout: 10_000 }).toContain('1')
    expect(await iframe.getAttribute('data-e2e-mount-marker')).toBe('initial-mount')

    // The studio document is taller than its viewport and scrolls inside the sandboxed iframe.
    const frame = studio.frameLocator('iframe[sandbox="allow-scripts"]')
    const overflow = await frame.locator('body').evaluate(() => {
      const se = document.body.scrollHeight > document.body.clientHeight ? document.body : document.documentElement
      return { scrollHeight: se.scrollHeight, clientHeight: se.clientHeight, overflowY: getComputedStyle(se).overflowY }
    })
    expect(overflow.scrollHeight).toBeGreaterThan(overflow.clientHeight)
    expect(overflow.overflowY).toBe('auto')
    const box = await iframe.boundingBox()
    if (box === null) throw new Error('studio iframe has no bounding box')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, 140)
    await expect.poll(async () => Number((await readout('scrollY').textContent())?.replace(/\D+/g, '') ?? '0'), { timeout: 10_000 })
      .toBeGreaterThan(0)
    await frame.locator('#s3').waitFor({ timeout: 5_000 })

    const path = await shot(page, '4-webgl-studio-scrolled.png')
    console.info(`[phaseB] screenshot ${path}`)

    // All four modules remain mounted in the scene for later recall.
    for (const id of [POEM_MODULE_ID, SQL_MODULE_ID, SOURCE_MODULE_ID, BOARD_MODULE_ID, STUDIO_MODULE_ID]) {
      expect(await moduleSlot(id).count()).toBe(1)
    }
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 90_000)
})

describe.skipIf(MODE === 'record')('web e2e: course Phase 4–8 legacy math/code/sim snapshot still renders', () => {
  let replayRoot: string | undefined
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let services: Awaited<ReturnType<typeof synthesisDouble>>
  const previousKey = process.env[KEY_REFERENCE]

  beforeAll(async () => {
    services = await synthesisDouble()
    process.env[KEY_REFERENCE] = KEY
    replayRoot = await mkdtemp(join(tmpdir(), 'dsh-web-course-legacy-'))
    scaffold = await launchWebScaffold({
      profile: { packages: [{ dir: COURSE_BUNDLE, enabled: true }] },
      replayFixture: join(replayRoot, 'override-only.jsonl'),
      replayOverride: LEGACY_REPLAY_OVERRIDE,
      compareReplaySession: false,
      paceMs: 5,
    })
    bindTts(scaffold, services.origin)
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    await page.setViewportSize({ width: 1680, height: 1000 })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd, 'course-legacy-e2e')
  }, 180_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    await services?.close()
    if (replayRoot !== undefined) await rm(replayRoot, { recursive: true, force: true })
    if (previousKey === undefined) Reflect.deleteProperty(process.env, KEY_REFERENCE)
    else process.env[KEY_REFERENCE] = previousKey
  })

  it('replays math_append_step / code_apply_patch / stage_mount_sim and re-renders them after reload', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-course-phaseb-legacy'))
    const mainInput = page.locator('[data-composer-input][contenteditable="true"]:not([data-sidebar-chat] *)').first()
    await mainInput.waitFor({ timeout: 15_000 })
    const settled = scaffold.whenTurnSettled(60_000)
    await mainInput.fill('Teach me an interactive lesson on simple harmonic motion.')
    await mainInput.press('Enter')
    await page.getByText(LEGACY_CLOSING_REPLY, { exact: true }).waitFor({ timeout: 30_000 })
    await settled

    // Full reload: the stage is rebuilt purely from the persisted session log / projection.
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await page.getByText(LEGACY_CLOSING_REPLY, { exact: true }).waitFor({ timeout: 30_000 })
    const stageRoot = page.getByTestId('course-stage-root')
    if (await stageRoot.count() === 0) {
      await page.getByRole('tab', { name: new RegExp(`Interactive course stage|${LEGACY_COURSE_TITLE}`) }).first().click()
    }
    await stageRoot.waitFor({ timeout: 20_000 })
    const unlock = page.getByTestId('course-autoplay-unlock')
    if (await unlock.isVisible()) await unlock.click()
    const jumpLatest = page.getByTestId('course-jump-to-latest')
    if (await jumpLatest.isVisible()) await jumpLatest.click()

    // Legacy events keep the classic tri-pane (no dynamic-stage migration needed).
    expect(await stageRoot.getByTestId('course-dynamic-stage').count()).toBe(0)
    const legacySplitTab = stageRoot.getByRole('tab', { name: 'Split', exact: true })
    const legacyMoreMenuBtn = stageRoot.getByTestId('course-more-menu-button')
    await legacyMoreMenuBtn.waitFor({ timeout: 10_000 })
    if (await legacySplitTab.isVisible()) {
      await legacySplitTab.click()
    } else {
      await legacyMoreMenuBtn.click()
      const legacySplitItem = page.getByRole('menuitem', { name: 'Split', exact: true })
      await legacySplitItem.waitFor({ timeout: 10_000 })
      await legacySplitItem.click()
    }
    const mathStep = stageRoot.locator(`section[aria-label="Math board"] [data-step-id="${LEGACY_MATH_STEP_ID}"]`)
    await mathStep.waitFor({ timeout: 15_000 })
    await expect.poll(() => mathStep.locator('.katex').count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(1)
    const codePane = stageRoot.locator('section[aria-label="Code stage"]')
    await codePane.getByText(LEGACY_CODE_FILE_PATH, { exact: true }).waitFor({ timeout: 15_000 })
    await codePane.getByText(LEGACY_CODE_STDOUT).waitFor({ timeout: 10_000 })
    const simPane = stageRoot.locator('section[aria-label="Interactive sim"]')
    await simPane.getByText(LEGACY_SIM_TITLE, { exact: true }).waitFor({ timeout: 15_000 })
    await expect.poll(() => simPane.getAttribute('data-sim-status'), { timeout: 15_000 }).toBe('running')

    const path = await shot(page, '5-legacy-math-code-sim-after-reload.png')
    console.info(`[phaseB] screenshot ${path}`)
  }, 120_000)
})
