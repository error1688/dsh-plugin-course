/**
 * Real-composition Web E2E for `@deepseek-ai/dsh-course-bundle`.
 * Boots the shipped Web Loader tree with `course-bundle` enabled, a keyless deterministic
 * replay fixture (parent 3-beat lesson + forked Q&A child answer), and a loopback
 * `/v1/tools/tts` double bound via `ctx.deepseekAuth`. Verifies `/course` + auto-open
 * stage tab, Math/Code/Sim tri-pane rendering, Sim slider parameter updates without
 * re-handshaking, authenticated per-beat TTS streaming, raised-hand forked Q&A,
 * Back-to-class resume, and zero console tripwire errors/warnings.
 */
import { createServer, type Server } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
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
  BEAT_1_SCRIPT,
  BEAT_2_SCRIPT,
  BEAT_3_SCRIPT,
  CODE_FILE_PATH,
  CODE_STDOUT,
  COURSE_TITLE,
  COURSE_TOPIC,
  LESSON_CLOSING_REPLY,
  MATH_STEP_ID,
  QA_ANSWER_TEXT,
  SIM_TITLE,
} from './fixtures/course/lesson.ts'

const COURSE_BUNDLE = fileURLToPath(new URL('../../../packages/experimental/course-bundle', import.meta.url))
const REPLAY_OVERRIDE = fileURLToPath(new URL('./fixtures/course/replay.override.json', import.meta.url))
const QA_CHILD_FIXTURE = fileURLToPath(new URL('./fixtures/course/qa-child.v3.jsonl', import.meta.url))
const MODE = webSnapshotMode()
const KEY = 'sk-course-web-e2e'
const KEY_REFERENCE = 'DSH_COURSE_WEB_E2E_KEY'

/** One `/v1/tools/tts` synthesis request observed by the loopback double. */
interface SynthesisRequest {
  readonly at: number
  readonly authorization: string | undefined
  readonly body: { text: string; voice_id: string; format: string; filter_markdown: boolean }
}

/**
 * Loopback `/v1/tools/tts` synthesis double (modeled on `apps/web/tests/read-aloud.e2e.ts:71-98`).
 * Returns 24 kHz 16-bit mono PCM silence sized to ~600 ms per beat so the live beat queue
 * advances cleanly across all three beats during the browser scenario.
 */
async function synthesisDouble() {
  const requests: SynthesisRequest[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/v1/tools/tts') {
        res.writeHead(404).end()
        return
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as SynthesisRequest['body']
      requests.push({ at: performance.now(), authorization: req.headers.authorization, body })
      // 600 ms of 24 kHz 16-bit mono PCM -> 3 x 200ms frames per beat.
      const samples = Math.round(0.6 * 24_000)
      res.writeHead(200, { 'content-type': 'audio/pcm' }).end(Buffer.alloc(samples * 2))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('course synthesis double: missing listener address')
  }
  return {
    origin: `http://127.0.0.1:${String(address.port)}`,
    requests,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => { resolve() })
    }),
  }
}

describe.skipIf(MODE === 'record')('web e2e: interactive course stage, streamed TTS, and forked Q&A', () => {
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
    replayRoot = await mkdtemp(join(tmpdir(), 'dsh-web-course-'))
    scaffold = await launchWebScaffold({
      profile: { packages: [{ dir: COURSE_BUNDLE, enabled: true }] },
      replayFixture: join(replayRoot, 'override-only.jsonl'),
      replayOverride: REPLAY_OVERRIDE,
      replayChildFixtures: [QA_CHILD_FIXTURE],
      compareReplaySession: false,
      paceMs: 5,
    })

    // Connect the loopback `/v1/tools/tts` double to `ctx.deepseekAuth` without enabling
    // the real `llm-deepseek` adapter (so `dsh-llm-replay` owns `deepseek-official` cleanly).
    const keyRef = brandString<CredentialRef>(KEY_REFERENCE)
    scaffold.ctx.effect(
      () => scaffold.ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => ({
        baseURL: `${services.origin}/anthropic`,
        reference: keyRef,
        owner: 'course-e2e-tts',
      })),
      'course e2e: loopback tts auth',
    )
    scaffold.ctx.emit('credentials/reference-updated', keyRef)

    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    await page.setViewportSize({ width: 1680, height: 1000 })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd, 'course-web-e2e')
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    await services?.close()
    if (replayRoot !== undefined) await rm(replayRoot, { recursive: true, force: true })
    if (previousKey === undefined) Reflect.deleteProperty(process.env, KEY_REFERENCE)
    else process.env[KEY_REFERENCE] = previousKey
  })

  it('opens /course stage, renders Math/Code/Sim, adjusts Sim slider without re-handshaking, streams authenticated per-beat TTS, and completes forked Q&A', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-course'))

    const mainInput = page.locator('[data-composer-input][contenteditable="true"]:not([data-sidebar-chat] *)').first()
    const stageTab = page.getByRole('tab', { name: 'Interactive course stage' })
    const stageRoot = page.getByTestId('course-stage-root')

    // 1. `/course` slash command unlocks audio and opens the right-sidebar stage tab.
    await mainInput.waitFor({ timeout: 15_000 })
    await mainInput.fill('/course')
    await mainInput.press('Enter')
    await page.locator('[data-composer-command="course"]').waitFor({ timeout: 10_000 })
    await mainInput.press('Enter')
    await stageTab.waitFor({ timeout: 15_000 })
    await stageRoot.waitFor({ timeout: 15_000 })
    await expect.poll(() => mainInput.textContent(), { timeout: 10_000 }).toBe('')

    // Close the stage tab so we also verify automatic opening on PLANNING/TEACHING.
    const closeTabButton = stageTab.locator('..').getByRole('button').last()
    if (await closeTabButton.isVisible()) {
      await closeTabButton.click()
      await expect.poll(() => stageRoot.count(), { timeout: 10_000 }).toBe(0)
    }

    // 2. Start a lesson via the main composer; replay drives PLANNING -> TEACHING (3 beats).
    const lessonSettled = scaffold.whenTurnSettled(60_000)
    await mainInput.fill('Teach me an interactive lesson on simple harmonic motion.')
    await mainInput.press('Enter')

    // Entering PLANNING/TEACHING auto-opens the right-sidebar course stage tab
    // (whose chip title updates from the idle label to the active course title/topic).
    const activeStageTab = page.getByRole('tab', {
      name: new RegExp(`Interactive course stage|${COURSE_TITLE}|${COURSE_TOPIC}`),
    })
    await activeStageTab.waitFor({ timeout: 20_000 })
    await stageRoot.waitFor({ timeout: 20_000 })
    await page.getByText(LESSON_CLOSING_REPLY, { exact: true }).waitFor({ timeout: 30_000 })
    await lessonSettled

    // If headless autoplay policy suspended AudioContext, unlock via user gesture button.
    const autoplayUnlock = page.getByTestId('course-autoplay-unlock')
    if (await autoplayUnlock.isVisible()) {
      await autoplayUnlock.click()
    }

    // Wait for all 3 beats to reach the stage (jump to latest if still buffering earlier beats).
    const jumpLatest = page.getByTestId('course-jump-to-latest')
    await expect.poll(() => stageRoot.getByText(COURSE_TITLE).count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
    await expect.poll(() => page.getByTestId('course-tts-backend-badge').textContent(), { timeout: 15_000 }).toContain('Cloud voice')

    // 3. Verify per-beat authenticated `/v1/tools/tts` streaming requests.
    await expect.poll(() => services.requests.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(3)
    const beatRequests = services.requests.slice(0, 3)
    for (const req of beatRequests) {
      expect(req.authorization).toBe(`Bearer ${KEY}`)
      expect(req.body.format).toBe('pcm')
      expect(req.body.filter_markdown).toBe(false)
    }
    expect(beatRequests.map(req => req.body.text)).toEqual([
      BEAT_1_SCRIPT,
      BEAT_2_SCRIPT,
      BEAT_3_SCRIPT,
    ])

    if (await jumpLatest.isVisible()) {
      await jumpLatest.click()
    }

    // Switch from narrow-sidebar auto-Focus to Split layout so Math, Code, and Sim are simultaneously visible.
    const splitTab = stageRoot.getByRole('tab', { name: 'Split', exact: true })
    const moreMenuBtn = stageRoot.getByTestId('course-more-menu-button')
    await moreMenuBtn.waitFor({ timeout: 15_000 })
    if (await splitTab.isVisible()) {
      await splitTab.click()
    } else {
      await moreMenuBtn.click()
      const splitItem = page.getByRole('menuitem', { name: 'Split', exact: true })
      await splitItem.waitFor({ timeout: 10_000 })
      await splitItem.click()
    }

    // 4. Verify Math / Code / Sim 3-pane rendering.
    const mathPane = stageRoot.locator('section[aria-label="Math board"]')
    const mathStep = mathPane.locator(`[data-step-id="${MATH_STEP_ID}"]`)
    await mathStep.waitFor({ timeout: 15_000 })
    await expect.poll(() => mathStep.locator('.katex').count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(1)

    const codePane = stageRoot.locator('section[aria-label="Code stage"]')
    await codePane.getByText(CODE_FILE_PATH, { exact: true }).waitFor({ timeout: 15_000 })
    await codePane.getByTestId('course-codemirror-host').waitFor({ timeout: 10_000 })
    await codePane.getByText(CODE_STDOUT).waitFor({ timeout: 10_000 })

    const simPane = stageRoot.locator('section[aria-label="Interactive sim"]')
    await simPane.getByText(SIM_TITLE, { exact: true }).waitFor({ timeout: 15_000 })
    await expect.poll(() => simPane.getAttribute('data-sim-status'), { timeout: 15_000 }).toBe('running')
    const simIframe = simPane.locator('iframe[sandbox="allow-scripts"]')
    expect(await simIframe.count()).toBe(1)

    // 5. Adjust Sim slider parameter without triggering a re-handshake (`ackCount: 1` unchanged).
    const telemetry = simPane.locator('[aria-label="Live readouts"]')
    await expect.poll(() => telemetry.locator('[data-readout-key="ackCount"]').textContent(), { timeout: 15_000 }).toContain('1')
    await expect.poll(() => telemetry.locator('[data-readout-key="k"]').textContent(), { timeout: 10_000 }).toContain('4')

    await simIframe.evaluate((el) => { el.setAttribute('data-e2e-mount-marker', 'initial-mount') })
    const stiffnessSlider = simPane.locator('input[type="range"]').first()
    await stiffnessSlider.fill('16')
    await stiffnessSlider.dispatchEvent('change')

    await expect.poll(() => telemetry.locator('[data-readout-key="k"]').textContent(), { timeout: 10_000 }).toContain('16')
    await expect.poll(() => telemetry.locator('[data-readout-key="ackCount"]').textContent(), { timeout: 10_000 }).toContain('1')
    expect(await simIframe.getAttribute('data-e2e-mount-marker')).toBe('initial-mount')

    // 6. Raise hand on Math Board step -> intent popover -> forked side Q&A session streams real replayed answer.
    const qaTurnSettled = scaffold.whenTurnSettled(30_000)
    await mathStep.getByRole('button', { name: 'Ask about step', exact: true }).click()
    await page.getByTestId('course-raise-hand-popover').waitFor({ timeout: 5_000 })
    await page.getByTestId('course-qa-intent-explain').click()

    const qaOverlay = page.getByTestId('course-qa-overlay')
    await qaOverlay.waitFor({ timeout: 15_000 })
    expect(await qaOverlay.getAttribute('data-qa-mode')).toBe('live')

    const qaConversation = page.getByTestId('course-qa-live-conversation')
    await qaConversation.waitFor({ timeout: 15_000 })
    await qaConversation.getByText(QA_ANSWER_TEXT, { exact: true }).waitFor({ timeout: 20_000 })
    await qaTurnSettled

    await expect.poll(
      () => page.getByTestId('course-qa-summary-input').inputValue(),
      { timeout: 10_000 },
    ).toContain('restoring force')

    // 7. Back to class restores Teaching state and preserves stage + slider progress without polluting main chat.
    await qaOverlay.getByRole('button', { name: 'Back to class', exact: true }).click()
    await expect.poll(() => qaOverlay.count(), { timeout: 15_000 }).toBe(0)
    await expect.poll(() => stageRoot.getAttribute('data-course-phase'), { timeout: 15_000 }).toBe('TEACHING')
    await expect.poll(() => telemetry.locator('[data-readout-key="k"]').textContent(), { timeout: 10_000 }).toContain('16')
    expect(await page.locator('[data-chat-flow]').first().getByText(QA_ANSWER_TEXT).count()).toBe(0)

    // 8. Console tripwires remain completely clean.
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 150_000)
})
