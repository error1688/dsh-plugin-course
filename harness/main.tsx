import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '/workspace/work/deepseek-harness/node_modules/.pnpm/katex@0.18.7/node_modules/katex/dist/katex.min.css'
import { CourseStageView, zh } from '/workspace/work/deepseek-harness/packages/experimental/course/src/client/index.ts'
import type { CourseLocaleKey } from '/workspace/work/deepseek-harness/packages/experimental/course/src/client/index.ts'

type DemoPreset = 'autoplay' | 'math' | 'code' | 'sim' | 'qa'

function translate(key: CourseLocaleKey, params?: Record<string, string | number>): string {
  let template: string = zh[key]
  if (params !== undefined) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v))
    }
  }
  return template
}

function readInitialPreset(): DemoPreset {
  const value = new URLSearchParams(window.location.search).get('demo')
  if (value === 'math' || value === 'code' || value === 'sim' || value === 'qa') return value
  return 'autoplay'
}

function syncUrlQuery(preset: DemoPreset): void {
  try {
    const url = new URL(window.location.href)
    if (preset === 'autoplay') {
      url.searchParams.delete('demo')
    } else {
      url.searchParams.set('demo', preset)
    }
    window.history.replaceState(null, '', url.toString())
  } catch {
    // Ignore history API restrictions when opened directly over file://
  }
}

function findButtonByText(container: HTMLElement, label: string): HTMLButtonElement | null {
  const buttons = container.querySelectorAll('button')
  for (const button of buttons) {
    if (button.textContent?.trim() === label) return button
  }
  return null
}

function readInitialVoice(): boolean {
  const value = new URLSearchParams(window.location.search).get('voice')
  if (value === '0' || value === 'false') return false
  return true
}

function HarnessApp() {
  const [preset, setPreset] = useState<DemoPreset>(readInitialPreset)
  const [runSeq, setRunSeq] = useState(0)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(readInitialVoice)
  const stageContainerRef = useRef<HTMLDivElement | null>(null)

  const selectPreset = useCallback((next: DemoPreset) => {
    syncUrlQuery(next)
    setPreset(next)
    setRunSeq(seq => seq + 1)
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  // Drive the mounted CourseStageView cleanly via its public controls so all 5 beats,
  // incremental CodeMirror patches (r1 -> r2), and full interactive controls remain intact.
  useEffect(() => {
    let cancelled = false
    const timers: number[] = []
    const rafs: number[] = []

    const scheduleStep = (fn: () => void, delayMs: number) => {
      const id = window.setTimeout(() => {
        if (!cancelled) fn()
      }, delayMs)
      timers.push(id)
    }

    const runAfterMount = () => {
      const container = stageContainerRef.current
      if (cancelled || container === null) return

      if (preset === 'autoplay') {
        const playBtn = findButtonByText(container, zh['stage.play'])
        playBtn?.click()
        return
      }

      // Beat indices in MOCK_PENDULUM_COURSE_SCRIPT (initial mount is Beat 1 / index 0):
      // - demo=math -> 1 click  -> Beat 2 (Math Board step-3 highlighted)
      // - demo=sim  -> 1 click  -> Beat 2 (Interactive Pendulum Sim mounted)
      // - demo=qa   -> 1 click  -> Beat 2, then click "针对此步提问" on step-3 to open QA overlay directly
      // - demo=code -> 3 clicks -> Beat 3 (r1) then Beat 4 (r2 incremental patch + line highlight + output)
      const clicksNeeded = preset === 'code' ? 3 : 1
      for (let i = 0; i < clicksNeeded; i += 1) {
        scheduleStep(() => {
          const nextBtn = findButtonByText(container, zh['stage.nextBeat'])
          nextBtn?.click()
        }, i * 60)
      }

      if (preset === 'qa') {
        scheduleStep(() => {
          const step3 = container.querySelector('[data-step-id="step-3"]')
          const askBtn = step3 instanceof HTMLElement ? findButtonByText(step3, zh['math.askStep']) : null
          askBtn?.click()
        }, clicksNeeded * 60 + 80)
        scheduleStep(() => {
          const overlay = container.querySelector('[data-testid="course-qa-overlay"]')
          if (overlay instanceof HTMLElement) {
            overlay.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
          }
        }, clicksNeeded * 60 + 180)
        return
      }

      scheduleStep(() => {
        const targetLabel =
          preset === 'math'
            ? zh['math.title']
            : preset === 'code'
              ? zh['code.title']
              : zh['sim.title']
        const section = container.querySelector(`section[aria-label="${targetLabel}"]`)
        if (section instanceof HTMLElement) {
          section.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
        }
      }, clicksNeeded * 60 + 80)
    }

    const rafId = window.requestAnimationFrame(runAfterMount)
    rafs.push(rafId)

    return () => {
      cancelled = true
      for (const id of timers) window.clearTimeout(id)
      for (const id of rafs) window.cancelAnimationFrame(id)
    }
  }, [preset, runSeq])

  const presets: readonly { readonly id: DemoPreset; readonly label: string }[] = [
    { id: 'autoplay', label: '自动播放全部 Beat' },
    { id: 'math', label: '板书第 3 步 (?demo=math)' },
    { id: 'code', label: '代码 Patch 高亮 (?demo=code)' },
    { id: 'sim', label: '交互仿真 (?demo=sim)' },
    { id: 'qa', label: '举手答疑 (?demo=qa)' },
  ]

  return (
    <div className="harness-shell">
      <div className="harness-bar">
        <div className="harness-title">
          <span>@deepseek-ai/dsh-course</span>
          <span className="harness-pill">Phase 2 Mock Harness</span>
        </div>
        <div className="harness-actions">
          {presets.map(item => (
            <button
              key={item.id}
              type="button"
              className={preset === item.id ? 'harness-btn harness-btn-active' : 'harness-btn'}
              onClick={() => selectPreset(item.id)}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            className={voiceEnabled ? 'harness-btn harness-btn-active' : 'harness-btn'}
            aria-pressed={voiceEnabled}
            onClick={() => setVoiceEnabled(prev => !prev)}
          >
            {voiceEnabled ? '语音开关：开' : '语音开关：关'}
          </button>
          <button
            type="button"
            className="harness-btn"
            onClick={() => setTheme(prev => (prev === 'light' ? 'dark' : 'light'))}
          >
            {theme === 'light' ? '切换深色' : '切换浅色'}
          </button>
        </div>
      </div>

      <div ref={stageContainerRef} className="harness-stage">
        <CourseStageView
          key={`${preset}-${runSeq}`}
          projection={null}
          initialSourcePreference="mock"
          voiceEnabled={voiceEnabled}
          onVoiceEnabledChange={setVoiceEnabled}
          t={translate as never}
        />
      </div>
    </div>
  )
}

const rootEl = document.getElementById('root')
if (rootEl !== null) {
  createRoot(rootEl).render(<HarnessApp />)
}
