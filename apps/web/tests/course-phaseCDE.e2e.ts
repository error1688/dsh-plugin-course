/**
 * Comprehensive keyless Web E2E acceptance & visual screenshot suite for
 * `@deepseek-ai/dsh-course` Phases C, D, and E.
 * Boots the shipped DSH Web server + Chromium browser with `course-bundle` enabled,
 * a deterministic 3-turn replay script (`fixtures/course-phaseCDE/lessons.ts`), and
 * a loopback `/v1/tools/tts` double that records dual-voice routing (`stella`/`tide`).
 * Captures 14 PNG screenshots under `DSH_COURSE_PHASECDE_SHOTS`
 * (default `/workspace/work/dsh-phaseCDE-shots`).
 */
import { createServer, type Server } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
  buildPhaseCDEReplayDoc,
  CARDS_MODULE_ID,
  COURSE_TITLE,
  MINDMAP_MODULE_ID,
  ROLEPLAY_MODULE_ID,
  TIMELINE_MODULE_ID,
  TURN1_PROMPT,
  TURN1_REPLY,
  TURN2_PROMPT,
  TURN3_REPLY,
  WHITEBOARD_MODULE_ID,
} from './fixtures/course-phaseCDE/lessons.ts'

const COURSE_BUNDLE = fileURLToPath(new URL('../../../packages/experimental/course-bundle', import.meta.url))
const SHOT_DIR = process.env.DSH_COURSE_PHASECDE_SHOTS ?? '/workspace/work/dsh-final-shots'
const MODE = webSnapshotMode()
const KEY = 'sk-course-phasecde-web-e2e'
const KEY_REFERENCE = 'DSH_COURSE_PHASECDE_WEB_E2E_KEY'
const WORKSPACE_NAME = 'course-phasecde-e2e'

interface RecordedTtsRequest {
  readonly text: string
  readonly voiceId: string | undefined
}

/** Loopback `/v1/tools/tts` double recording requested `voice_id` for dual-voice verification. */
async function synthesisDouble() {
  const requests: RecordedTtsRequest[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/v1/tools/tts') {
        res.writeHead(404).end()
        return
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        text: string
        voice_id?: string
      }
      requests.push({ text: body.text, voiceId: body.voice_id })
      res.writeHead(200, { 'content-type': 'audio/pcm' }).end(Buffer.alloc(Math.round(0.4 * 24_000) * 2))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('course phaseCDE tts double: no address')
  return {
    origin: `http://127.0.0.1:${String(address.port)}`,
    requests,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => { resolve() })
    }),
  }
}

function bindTts(scaffold: WebScaffold, origin: string): void {
  const keyRef = brandString<CredentialRef>(KEY_REFERENCE)
  scaffold.ctx.effect(
    () => scaffold.ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => ({
      baseURL: `${origin}/anthropic`,
      reference: keyRef,
      owner: 'course-phasecde-e2e-tts',
    })),
    'course phaseCDE e2e: loopback tts auth',
  )
  scaffold.ctx.emit('credentials/reference-updated', keyRef)
}

async function shot(page: Page, name: string): Promise<string> {
  await mkdir(SHOT_DIR, { recursive: true })
  await page.waitForTimeout(350)
  const path = join(SHOT_DIR, name)
  await page.screenshot({ path })
  console.info(`[phaseCDE] screenshot ${path}`)
  return path
}

describe.skipIf(MODE === 'record')('web e2e: course Phases C, D & E acceptance and screenshots', () => {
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
    replayRoot = await mkdtemp(join(tmpdir(), 'dsh-web-course-phasecde-'))
    const overridePath = join(replayRoot, 'replay.override.json')
    await writeFile(overridePath, `${JSON.stringify(buildPhaseCDEReplayDoc(), null, 2)}\n`, 'utf8')
    scaffold = await launchWebScaffold({
      profile: { packages: [{ dir: COURSE_BUNDLE, enabled: true }] },
      replayFixture: join(replayRoot, 'override-only.jsonl'),
      replayOverride: overridePath,
      compareReplaySession: false,
      paceMs: 5,
    })
    bindTts(scaffold, services.origin)

    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    await page.setViewportSize({ width: 1680, height: 1000 })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd, WORKSPACE_NAME)

    const mainInput = page.locator('[data-composer-input][contenteditable="true"]:not([data-sidebar-chat] *)').first()
    await mainInput.waitFor({ timeout: 15_000 })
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

  async function selectStageModule(titleRegex: RegExp): Promise<void> {
    const tab = stageRoot().getByTestId('course-dynamic-stage').getByRole('tab', { name: titleRegex }).first()
    await tab.waitFor({ timeout: 10_000 })
    await tab.click()
  }

  it('1 · Phase C Wave 1 Micro-Widgets (Whiteboard, Mindmap, Timeline) + Dual-Voice Podcast TTS', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-course-phasecde-1'))
    await sendTurn(TURN1_PROMPT, TURN1_REPLY)

    await expect.poll(() => stageRoot().getAttribute('data-course-phase'), { timeout: 15_000 }).toBe('TEACHING')
    await expect.poll(() => stageRoot().getByText(COURSE_TITLE).count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)

    // Verify dual-voice TTS routing fired both stella (host) and tide (cohost)
    await expect.poll(
      () => new Set(services.requests.map(r => r.voiceId)).size,
      { timeout: 15_000 },
    ).toBeGreaterThanOrEqual(2)
    const voices = new Set(services.requests.map(r => r.voiceId))
    expect(voices.has('stella')).toBe(true)
    expect(voices.has('tide')).toBe(true)

    // 01: Whiteboard Studio (with real learner drawing stroke on vector SVG!)
    await selectStageModule(/Whiteboard/i)
    const wbSlot = moduleSlot(WHITEBOARD_MODULE_ID)
    await expect.poll(() => wbSlot.isVisible(), { timeout: 10_000 }).toBe(true)
    const wbSvg = wbSlot.getByTestId('whiteboard-svg')
    await wbSvg.waitFor({ timeout: 10_000 })
    const box = await wbSvg.boundingBox()
    if (box !== null) {
      await page.mouse.move(box.x + box.width * 0.68, box.y + box.height * 0.34)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.80, box.y + box.height * 0.38, { steps: 6 })
      await page.mouse.move(box.x + box.width * 0.80, box.y + box.height * 0.72, { steps: 6 })
      await page.mouse.move(box.x + box.width * 0.68, box.y + box.height * 0.64, { steps: 6 })
      await page.mouse.up()
    }
    await shot(page, '01-phaseC-whiteboard.png')

    // 02: Interactive Mindmap
    await selectStageModule(/Mindmap/i)
    const mmSlot = moduleSlot(MINDMAP_MODULE_ID)
    await expect.poll(() => mmSlot.isVisible(), { timeout: 10_000 }).toBe(true)
    await mmSlot.getByText('Browser Rendering').first().waitFor({ timeout: 10_000 })
    await mmSlot.getByText('Render Tree').first().click()
    await shot(page, '02-phaseC-mindmap.png')

    // 03: Multi-Track Causal Timeline
    await selectStageModule(/Timeline/i)
    const tlSlot = moduleSlot(TIMELINE_MODULE_ID)
    await expect.poll(() => tlSlot.isVisible(), { timeout: 10_000 }).toBe(true)
    await tlSlot.getByText('Transformer Architecture').first().waitFor({ timeout: 10_000 })
    await tlSlot.getByText('Transformer Architecture').first().click()
    await shot(page, '03-phaseC-timeline.png')
  }, 120_000)

  it('2 · Phase C Practice Cards & Roleplay + Phase D Hints, Steering, Speed & 5-View Switcher', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-course-phasecde-2'))
    const turn2Settled = scaffold.whenTurnSettled(60_000)
    await mainInput().fill(TURN2_PROMPT)
    await mainInput().press('Enter')
    await expect.poll(() => stageRoot().getAttribute('data-course-phase'), { timeout: 30_000 }).toBe('CHECKPOINT')
    await turn2Settled
    const unlock = page.getByTestId('course-autoplay-unlock')
    if (await unlock.isVisible()) await unlock.click()

    // Temporarily collapse checkpoint so Practice Cards & Roleplay widgets shine cleanly in full view
    const collapseCheckpointBtn = stageRoot().locator('section[data-testid="course-checkpoint-card"] button[aria-expanded="true"]').first()
    if (await collapseCheckpointBtn.isVisible()) {
      await collapseCheckpointBtn.click()
    }

    // 04: Practice Cards (pair matching interaction)
    await selectStageModule(/Practice Cards/i)
    const pcSlot = moduleSlot(CARDS_MODULE_ID)
    await expect.poll(() => pcSlot.isVisible(), { timeout: 10_000 }).toBe(true)
    await pcSlot.getByText('HTML Parser').first().waitFor({ timeout: 10_000 })
    await pcSlot.getByText('HTML Parser').first().click()
    await pcSlot.getByText('DOM Tree').first().click()
    await pcSlot.getByText('Compositor').first().click()
    await pcSlot.getByText('GPU Layers').first().click()
    await shot(page, '04-phaseC-practice-cards.png')

    // 05: Roleplay Stage (Parisian Cafe + phrasebook + objectives + Voice mic button)
    await selectStageModule(/Roleplay/i)
    const rpSlot = moduleSlot(ROLEPLAY_MODULE_ID)
    await expect.poll(() => rpSlot.isVisible(), { timeout: 10_000 }).toBe(true)
    await rpSlot.getByText(/Parisian Cafe/i).first().waitFor({ timeout: 10_000 })

    const assertRoleplayInputClearOfCheckpoint = async (label: string): Promise<void> => {
      const rpInput = rpSlot.getByTestId('roleplay-reply-input')
      const rpSendBtn = rpSlot.getByTestId('roleplay-send-btn')
      const cpDock = stageRoot().getByTestId('course-checkpoint-dock')
      const [slotBox, inputBox, sendBox, cpBox] = await Promise.all([
        rpSlot.boundingBox(),
        rpInput.boundingBox(),
        rpSendBtn.boundingBox(),
        cpDock.boundingBox(),
      ])
      expect(slotBox, `${label}: roleplay slot box`).not.toBeNull()
      expect(inputBox, `${label}: roleplay input box`).not.toBeNull()
      expect(sendBox, `${label}: roleplay send box`).not.toBeNull()
      expect(cpBox, `${label}: checkpoint dock box`).not.toBeNull()
      if (slotBox === null || inputBox === null || sendBox === null || cpBox === null) return

      // Roleplay composer sits strictly above the docked checkpoint panel and stays unclipped inside its slot.
      expect(inputBox.y + inputBox.height, `${label}: input above checkpoint`).toBeLessThanOrEqual(cpBox.y + 1)
      expect(sendBox.y + sendBox.height, `${label}: send button above checkpoint`).toBeLessThanOrEqual(cpBox.y + 1)
      expect(inputBox.y, `${label}: input inside slot top`).toBeGreaterThanOrEqual(slotBox.y - 1)
      expect(inputBox.y + inputBox.height, `${label}: input inside slot bottom`).toBeLessThanOrEqual(slotBox.y + slotBox.height + 1)

      // Hit-testing the center of the input box reaches the input directly with no covering overlay.
      const hitTestId = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('data-testid') ?? null,
        { x: inputBox.x + inputBox.width / 2, y: inputBox.y + inputBox.height / 2 },
      )
      expect(hitTestId, `${label}: hit target at roleplay input center`).toBe('roleplay-reply-input')
    }

    const assertDockControlsClear = async (label: string): Promise<void> => {
      const rootBox = await stageRoot().boundingBox()
      const beatBox = await stageRoot().getByTestId('course-live-beat-progress').boundingBox()
      const transcriptBox = await stageRoot().getByTestId('course-transcript-toggle').boundingBox()
      const speedBox = await stageRoot().getByTestId('course-speed-button').boundingBox()
      const raiseHandBox = await stageRoot().getByTestId('course-raise-hand-button').boundingBox()
      expect(rootBox, `${label}: stage root box`).not.toBeNull()
      expect(beatBox, `${label}: beat progress box`).not.toBeNull()
      expect(transcriptBox, `${label}: transcript toggle box`).not.toBeNull()
      expect(speedBox, `${label}: speed button box`).not.toBeNull()
      expect(raiseHandBox, `${label}: raise hand button box`).not.toBeNull()
      if (rootBox === null || beatBox === null || transcriptBox === null || speedBox === null || raiseHandBox === null) return

      interface BoxRect {
        readonly x: number
        readonly y: number
        readonly width: number
        readonly height: number
      }
      const overlaps = (a: BoxRect, b: BoxRect): boolean =>
        a.x < b.x + b.width - 1 && a.x + a.width > b.x + 1
        && a.y < b.y + b.height - 1 && a.y + a.height > b.y + 1

      expect(overlaps(beatBox, transcriptBox), `${label}: Beat progress must not overlap transcript toggle`).toBe(false)
      expect(overlaps(beatBox, speedBox), `${label}: Beat progress must not overlap speed button`).toBe(false)
      expect(overlaps(transcriptBox, speedBox), `${label}: transcript toggle must not overlap speed button`).toBe(false)
      expect(speedBox.x + speedBox.width, `${label}: speed button inside stage right edge`).toBeLessThanOrEqual(rootBox.x + rootBox.width + 1)
      expect(raiseHandBox.x + raiseHandBox.width, `${label}: raise hand button inside stage right edge`).toBeLessThanOrEqual(rootBox.x + rootBox.width + 1)
    }

    await assertRoleplayInputClearOfCheckpoint('collapsed checkpoint')
    await assertDockControlsClear('desktop light collapsed checkpoint')
    await shot(page, '05-phaseC-roleplay-stage.png')

    // Re-expand checkpoint for Phase D screenshot
    const expandCheckpointBtn = stageRoot().locator('section[data-testid="course-checkpoint-card"] button[aria-expanded="false"]').first()
    if (await expandCheckpointBtn.isVisible()) {
      await expandCheckpointBtn.click()
    }

    // 06: Phase D — Progressive 3-level Hints + WSOLA 1.25x Speed + Ambient Steering Bar + Pedagogy Mode
    const hintBtn = stageRoot().getByTestId('course-checkpoint-reveal-hint')
    await hintBtn.waitFor({ timeout: 10_000 })
    await hintBtn.click()
    await stageRoot().getByTestId('course-checkpoint-hint-1').waitFor({ timeout: 5_000 })
    await hintBtn.click()
    await stageRoot().getByTestId('course-checkpoint-hint-2').waitFor({ timeout: 5_000 })

    // Even with the checkpoint expanded and 2 progressive hints revealed, the Roleplay input stays unblocked and editable.
    await assertRoleplayInputClearOfCheckpoint('expanded checkpoint with hints')
    const rpInput = rpSlot.getByTestId('roleplay-reply-input')
    await rpInput.click()
    await rpInput.fill('Sur place, s\'il vous plait !')
    expect(await rpInput.inputValue()).toBe('Sur place, s\'il vous plait !')
    await rpInput.fill('')

    // Cycle WSOLA speed from 1x -> 1.25x
    const speedBtn = stageRoot().getByTestId('course-speed-button')
    await speedBtn.click()
    await expect.poll(() => speedBtn.textContent(), { timeout: 5_000 }).toContain('1.25x')

    // Trigger Ambient Steering ("Try an analogy")
    await stageRoot().getByTestId('course-steer-analogy').click()
    await stageRoot().getByTestId('course-steering-feedback').waitFor({ timeout: 5_000 })
    await assertDockControlsClear('desktop light expanded checkpoint')
    await shot(page, '06-phaseD-checkpoint-hints-steering.png')

    // Verify constrained height + narrow stage + dark theme keep Roleplay spacious, dock controls uncollided, and phrasebook readable.
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => page.locator('body').evaluate(el => el.hasAttribute('data-ds-dark-theme')), { timeout: 5_000 }).toBe(true)
    await page.setViewportSize({ width: 1024, height: 680 })
    await assertRoleplayInputClearOfCheckpoint('compact dark expanded checkpoint')
    await assertDockControlsClear('compact dark expanded checkpoint')
    const compactBodyBox = await rpSlot.getByTestId('roleplay-stage-body').boundingBox()
    expect(compactBodyBox, 'compact dark roleplay stage body box').not.toBeNull()
    expect(compactBodyBox?.height ?? 0, 'compact dark roleplay stage body retains readable height').toBeGreaterThanOrEqual(100)
    await shot(page, '14-phaseD-roleplay-compact-dark.png')

    const phrasebookBtn = rpSlot.getByTestId('roleplay-phrasebook-toggle')
    await phrasebookBtn.click()
    const phrasebook = rpSlot.getByTestId('roleplay-phrasebook')
    await phrasebook.waitFor({ timeout: 5_000 })
    const phrasebookBox = await phrasebook.boundingBox()
    expect(phrasebookBox?.height ?? 0, 'compact dark phrasebook stays unclipped').toBeGreaterThanOrEqual(40)
    await assertRoleplayInputClearOfCheckpoint('compact dark expanded checkpoint with phrasebook')
    await phrasebookBtn.click()
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => page.locator('body').evaluate(el => el.hasAttribute('data-ds-dark-theme')), { timeout: 5_000 }).toBe(false)
    await page.setViewportSize({ width: 1680, height: 1000 })

    // 07: Phase D5 — 5-View Switcher -> Notes View
    await stageRoot().getByTestId('course-view-tab-notes').click()
    await stageRoot().getByTestId('course-multiview-notes').waitFor({ timeout: 10_000 })
    await shot(page, '07-phaseD-multiview-notes.png')

    // 08: Phase D5 — 5-View Switcher -> Dual-Voice Audio Podcast Player View
    await stageRoot().getByTestId('course-view-tab-audio').click()
    const audioView = stageRoot().getByTestId('course-multiview-audio')
    await audioView.waitFor({ timeout: 10_000 })
    await audioView.getByText(/Stella/i).first().waitFor({ timeout: 5_000 })
    await audioView.getByText(/Tide/i).first().waitFor({ timeout: 5_000 })
    await shot(page, '08-phaseD-multiview-audio.png')

    // 09: Phase D5 — 5-View Switcher -> Course Flashcards View
    await stageRoot().getByTestId('course-view-tab-flashcards').click()
    await stageRoot().getByTestId('course-multiview-flashcards').waitFor({ timeout: 10_000 })
    await shot(page, '09-phaseD-multiview-flashcards.png')

    // Return to Theater view, answer Checkpoint A, and complete the course (Turn 3)
    await stageRoot().getByTestId('course-view-tab-theater').click()
    const settled = scaffold.whenTurnSettled(60_000)
    await stageRoot().getByRole('radio', { name: /transform: translateX/i }).click()
    await stageRoot().getByRole('button', { name: /Submit answer/i }).click()
    await page.getByText(TURN3_REPLY, { exact: true }).waitFor({ timeout: 30_000 })
    await settled
    await expect.poll(() => stageRoot().getAttribute('data-course-phase'), { timeout: 15_000 }).toBe('COMPLETED')
    await stageRoot().getByTestId('course-completed-banner').waitFor({ timeout: 10_000 })
  }, 120_000)

  it('3 · Phase E Personal Learning Brain, Left-Sidebar Learning Hub & Phase D2 Bundle Settings', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-course-phasecde-3'))

    // Verify FSRS due badge matches the full set of due cards (22) on the left-sidebar Learning Hub entry
    await expect.poll(() => page.getByTestId('course-hub-due-badge').textContent(), { timeout: 15_000 }).toBe('22')

    // Open Learning Hub from left sidebar
    const hubNavBtn = page.getByRole('button', { name: /Learning Hub/i }).first()
    await hubNavBtn.waitFor({ timeout: 10_000 })
    await hubNavBtn.click()
    const hub = page.getByTestId('course-learning-hub')
    await hub.waitFor({ timeout: 15_000 })

    // 10: Learning Hub — Course Library tab
    await hub.getByTestId('course-hub-library-grid').waitFor({ timeout: 10_000 })
    await hub.getByText(COURSE_TITLE).first().waitFor({ timeout: 10_000 })
    await shot(page, '10-phaseE-hub-library.png')

    // 11: Learning Hub — FSRS Due Reviews tab (flip card + schedule daily review)
    await hub.getByTestId('course-hub-tab-reviews').click()
    await hub.getByTestId('course-hub-review-card').waitFor({ timeout: 10_000 })
    await hub.getByTestId('course-hub-review-card').click()
    await hub.getByTestId('course-hub-review-back').waitFor({ timeout: 5_000 })
    await hub.getByTestId('course-hub-schedule-btn').click()
    const receipt = hub.getByTestId('course-hub-schedule-receipt')
    await receipt.waitFor({ timeout: 10_000 })
    expect(await receipt.textContent()).toContain('Daily review scheduled')
    await shot(page, '11-phaseE-hub-fsrs-reviews.png')

    // Rate card Good (3) to verify live FSRS update (22 -> 21)
    await hub.getByTestId('course-hub-rate-3').click()
    await expect.poll(() => page.getByTestId('course-hub-due-badge').textContent(), { timeout: 10_000 }).toBe('21')

    // 12: Learning Hub — Knowledge Star Map tab
    await hub.getByTestId('course-hub-tab-starmap').click()
    const starMap = hub.getByTestId('course-hub-starmap')
    await starMap.waitFor({ timeout: 10_000 })
    const vpNode = starMap.locator('[data-mindmap-node="perspective-vp"]')
    await vpNode.waitFor({ timeout: 10_000 })
    await vpNode.click()
    await shot(page, '12-phaseE-hub-starmap.png')

    // 13: Learning Hub — Learner Profile & Personal Analogy Library tab
    await hub.getByTestId('course-hub-tab-profile').click()
    const profile = hub.getByTestId('course-hub-profile')
    await profile.waitFor({ timeout: 10_000 })
    await profile.locator('#course-hub-name').fill('Alex')
    await profile.locator('#course-hub-bg').fill('Frontend engineer exploring drawing, browser internals, history, and French.')
    await profile.getByTestId('course-hub-analogy-input').fill('Frontend engineering')
    await profile.getByTestId('course-hub-add-analogy').click()
    await profile.getByTestId('course-hub-save-profile').click()
    await profile.getByTestId('course-hub-profile-saved').waitFor({ timeout: 10_000 })
    await shot(page, '13-phaseE-hub-profile.png')

    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 120_000)
})
