/**
 * Three-in-one Interactive Course Stage shell: subscribes to Host `CourseService`
 * Session Projections (`useProjection('course')`) so backend tool calls
 * (`math_append_step`, `code_apply_patch`, `stage_mount_sim`, `speak_beat`,
 * `checkpoint_prompt`) drive Math Board, Code Stage, and Interactive Sim live,
 * with the local Mock Course Beat Player retained as an automatic fallback and
 * explicit demo switch when no backend course is active.
 * @module @deepseek-ai/dsh-course/client/stage/CourseStage
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  CheckpointKind,
  CoursePane,
  CoursePhase,
  CourseState,
  MathStep,
  QaAnchor,
  SimParamValue,
  SimStageState,
} from '../../types.ts'
import {
  clearStageQuestion,
  createBeatPlayerState,
  highlightMathStep,
  raiseStageQuestion,
  resetBeatPlayer,
  resumeFromMockQa,
  seekBeat,
  selectCodeFile,
  setStageActivePane,
  setStageLayoutMode,
  stepBeatBackward,
  stepBeatForward,
  toggleBeatPlayback,
  updateMockQaSession,
  updateStageSimParams,
} from '../beat-player.ts'
import type { MockCourseScript } from '../beat-player.ts'
import { buildMockQaAnswerChunks } from '../../qa-context.ts'
import type { SerializedQaContext } from '../../qa-context.ts'
import { createHostRpcTtsBackend } from '../audio/tts-backends.ts'
import { TtsQueue } from '../audio/tts-queue.ts'
import type { TtsQueueSnapshot } from '../audio/tts-queue.ts'
import type { TtsBackend, TtsBackendKind } from '../../tts-types.ts'
import {
  createLiveStageUiState,
  hasActiveCourseProjection,
  mergeLiveSimParamOverrides,
  projectCourseStateToStage,
  resolveEffectiveStageSource,
} from '../projection-stage.ts'
import type { StageSourcePreference } from '../projection-stage.ts'
import { MOCK_PENDULUM_COURSE_SCRIPT } from '../mock-course.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import { MathBoard } from './MathBoard.tsx'
import { CodeStage } from './CodeStage.tsx'
import { SimStage } from './SimStage.tsx'
import { QaOverlay } from './QaOverlay.tsx'
import css from './CourseStage.module.css'

/** Standalone props for {@link CourseStageView}. */
export interface CourseStageViewProps extends PropsLocale<typeof NS> {
  /** Live backend projection from `useProjection('course')`; absent/null falls back to Mock mode. */
  readonly projection?: CourseState | null | undefined
  /** Initial data source preference (`'auto'` uses live projection when active, else Mock). */
  readonly initialSourcePreference?: StageSourcePreference | undefined
  /** Mock course script played in Mock mode; defaults to {@link MOCK_PENDULUM_COURSE_SCRIPT}. */
  readonly script?: MockCourseScript | undefined
  /** Optional controlled voice toggle; omit to manage voice state internally. */
  readonly voiceEnabled?: boolean | undefined
  /** Initial internal voice toggle when `voiceEnabled` is uncontrolled (defaults to `true`). */
  readonly initialVoiceEnabled?: boolean | undefined
  /** Optional callback when the user toggles voice inside the stage toolbar. */
  readonly onVoiceEnabledChange?: ((enabled: boolean) => void) | undefined
  /** Optional primary TTS backend (e.g. Host `ctx.textToSpeech` transport); falls back to browser `speechSynthesis`. */
  readonly ttsBackend?: TtsBackend | undefined
  /** Optional external hook invoked whenever the learner clicks a math step, code line, or sim question button. */
  readonly onRaiseHand?: ((anchor: QaAnchor) => void) | undefined
  /** Optional external hook invoked when the learner clicks Back to class in Live mode. */
  readonly onResumeFromQa?: ((qaSessionId: string) => void) | undefined
}

/** Composed right-Sidebar tab props for {@link CourseStageTab}. */
export type CourseStageTabProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<typeof NS>

function phaseLocaleKey(phase: CoursePhase): CourseLocaleKey {
  switch (phase) {
    case 'IDLE': return 'stage.phaseIdle'
    case 'PLANNING': return 'stage.phasePlanning'
    case 'TEACHING': return 'stage.phaseTeaching'
    case 'PAUSED_QA': return 'stage.phasePausedQa'
    case 'CHECKPOINT': return 'stage.phaseCheckpoint'
  }
}

function checkpointKindLocaleKey(kind: CheckpointKind): CourseLocaleKey {
  switch (kind) {
    case 'single_choice': return 'stage.checkpointKindSingleChoice'
    case 'short_answer': return 'stage.checkpointKindShortAnswer'
    case 'predict_sim': return 'stage.checkpointKindPredictSim'
  }
}

function audioBackendLocaleKey(kind: TtsBackendKind | null): CourseLocaleKey | null {
  switch (kind) {
    case 'host-text-to-speech': return 'stage.audioBackendHost'
    case 'browser-speech-synthesis': return 'stage.audioBackendSpeech'
    case 'silent-timer': return 'stage.audioBackendSilent'
    case 'edge-tts-stub': return 'stage.audioDegraded'
    case null: return null
  }
}

/**
 * Render the three-in-one course stage from either the live Host Session
 * Projection or the local Mock Course Beat Player fallback.
 * @param props - optional backend projection, mock script, localized translator, and ask callback.
 * @returns tri-pane course stage shell.
 */
export function CourseStageView({
  projection = null,
  initialSourcePreference = 'auto',
  script = MOCK_PENDULUM_COURSE_SCRIPT,
  voiceEnabled: controlledVoiceEnabled,
  initialVoiceEnabled = true,
  onVoiceEnabledChange,
  ttsBackend,
  onRaiseHand,
  onResumeFromQa,
  t,
}: CourseStageViewProps): ReactNode {
  const [player, setPlayer] = useState(() => createBeatPlayerState(script, true))
  const [liveUi, setLiveUi] = useState(() => createLiveStageUiState(initialSourcePreference))
  const [uncontrolledVoiceEnabled, setUncontrolledVoiceEnabled] = useState(initialVoiceEnabled)

  const voiceEnabled = controlledVoiceEnabled ?? uncontrolledVoiceEnabled
  const handleToggleVoice = useCallback(() => {
    const next = !voiceEnabled
    if (controlledVoiceEnabled === undefined) {
      setUncontrolledVoiceEnabled(next)
    }
    onVoiceEnabledChange?.(next)
  }, [voiceEnabled, controlledVoiceEnabled, onVoiceEnabledChange])

  const prevProjectionRef = useRef<CourseState | null | undefined>(null)

  const ttsQueueRef = useRef<TtsQueue | null>(null)
  const initialVoiceRef = useRef(voiceEnabled)
  initialVoiceRef.current = voiceEnabled
  const [ttsSnapshot, setTtsSnapshot] = useState<TtsQueueSnapshot>({
    status: 'idle',
    voiceEnabled,
    currentIndex: -1,
    prefetchedIndex: null,
    prefetchStatus: 'idle',
    activeBackend: null,
    degraded: false,
    lastWarning: null,
  })

  useEffect(() => {
    const queue = new TtsQueue({
      primaryBackend: ttsBackend ?? createHostRpcTtsBackend(),
      voiceEnabled: initialVoiceRef.current,
      callbacks: {
        onBeatStart(index) {
          setPlayer(prev => {
            const aligned = seekBeat(prev, index)
            return aligned.isPlaying ? aligned : { ...aligned, isPlaying: true }
          })
        },
        onQueueComplete() {
          setPlayer(prev => (prev.isPlaying ? { ...prev, isPlaying: false } : prev))
        },
      },
    })
    ttsQueueRef.current = queue
    setTtsSnapshot(queue.getSnapshot())
    const unsub = queue.subscribe(() => {
      setTtsSnapshot(queue.getSnapshot())
    })
    return () => {
      unsub()
      queue.dispose()
      if (ttsQueueRef.current === queue) ttsQueueRef.current = null
    }
  }, [ttsBackend])

  // Sync voice toggle into TtsQueue.
  useEffect(() => {
    ttsQueueRef.current?.setVoiceEnabled(voiceEnabled)
  }, [voiceEnabled])

  // Sync Mock script playlist into TtsQueue and reset player on script change.
  useEffect(() => {
    setPlayer(createBeatPlayerState(script, true))
  }, [script])

  useEffect(() => {
    ttsQueueRef.current?.setBeats(
      script.beats.map(beat => ({
        beatId: beat.beatId,
        spokenScript: beat.spokenScript,
        speechRate: 1,
        pauseAfterMs: 300,
      })),
    )
  }, [script, ttsBackend])

  const backendActive = hasActiveCourseProjection(projection)
  const effectiveSource = resolveEffectiveStageSource(projection, liveUi.sourcePreference)
  const isLive = effectiveSource === 'live' && projection !== null && projection !== undefined

  // Track previous projection for +1 revision incremental CodeMirror diffing.
  const projectedView = useMemo(() => {
    if (!isLive || projection === null || projection === undefined) return null
    return projectCourseStateToStage(projection, liveUi, prevProjectionRef.current)
  }, [isLive, projection, liveUi])

  useEffect(() => {
    prevProjectionRef.current = projection
  }, [projection])

  // Clear ephemeral pane/step overrides when backend advances to a new pane or math step.
  useEffect(() => {
    if (!isLive || projection === null || projection === undefined) return
    setLiveUi(prev => ({
      ...prev,
      paneOverride: null,
      selectedMathStepId: null,
    }))
  }, [
    isLive,
    projection?.activePane,
    projection?.math.highlightedStepId,
    projection?.beats.length,
  ])

  // Align Mock playback with TtsQueue (plays beat N, prefetches N+1, advances only after N completes).
  useEffect(() => {
    const queue = ttsQueueRef.current
    if (queue === null) return
    if (isLive) {
      queue.stop()
      return
    }
    const snap = queue.getSnapshot()
    if (player.isPlaying) {
      const targetIndex = Math.max(0, player.currentBeatIndex)
      if (snap.status === 'paused' && snap.currentIndex === targetIndex) {
        queue.resume()
      } else if (snap.status !== 'playing' || snap.currentIndex !== targetIndex) {
        queue.playFrom(targetIndex)
      }
    } else if (snap.status === 'playing') {
      queue.pause()
    }
  }, [isLive, player.isPlaying, player.currentBeatIndex])

  const mockQaTimersRef = useRef<number[]>([])
  const cancelMockQaStream = useCallback(() => {
    for (const id of mockQaTimersRef.current) {
      window.clearTimeout(id)
    }
    mockQaTimersRef.current = []
  }, [])

  useEffect(() => () => cancelMockQaStream(), [cancelMockQaStream])

  const startMockQaStream = useCallback(
    (serialized: SerializedQaContext, questionText: string) => {
      cancelMockQaStream()
      const chunks = buildMockQaAnswerChunks(serialized, questionText)
      let accumulated = ''
      chunks.forEach((chunk, index) => {
        const timerId = window.setTimeout(() => {
          accumulated += chunk
          const done = index === chunks.length - 1
          setPlayer(prev => updateMockQaSession(prev, {
            question: questionText,
            answerStatus: done ? 'completed' : 'streaming',
            answerText: accumulated,
          }))
        }, (index + 1) * 180)
        mockQaTimersRef.current.push(timerId)
      })
    },
    [cancelMockQaStream],
  )

  const activeLayoutMode = isLive ? liveUi.layoutMode : player.layoutMode
  const activePane = isLive && projectedView !== null ? projectedView.activePane : player.activePane
  const raisedQuestion = isLive ? liveUi.raisedQuestion : player.raisedQuestion

  const triggerRaiseHand = useCallback(
    (anchor: QaAnchor, label: string) => {
      // Immediately pause active voice playback AND abort any in-flight N+1 prefetch
      ttsQueueRef.current?.pause({ abortPrefetch: true })
      if (isLive) {
        setLiveUi(prev => ({
          ...prev,
          raisedQuestion: { anchor, beatId: projectedView?.latestBeat?.beatId ?? null, label },
        }))
      } else {
        setPlayer((prev) => {
          const paused = raiseStageQuestion(prev, anchor, label)
          if (paused.activeQa !== null) {
            startMockQaStream(paused.activeQa.serialized, paused.activeQa.question)
          }
          return paused
        })
      }
      onRaiseHand?.(anchor)
    },
    [isLive, projectedView?.latestBeat?.beatId, startMockQaStream, onRaiseHand],
  )

  const handleAskStep = useCallback(
    (step: MathStep) => {
      const anchor: QaAnchor = {
        pane: 'math',
        refId: step.stepId,
        excerpt: step.label ?? step.latex,
      }
      triggerRaiseHand(anchor, `${step.stepId} · ${step.label ?? step.latex}`)
    },
    [triggerRaiseHand],
  )

  const handleAskLine = useCallback(
    (filePath: string, lineNumber: number, lineText: string) => {
      const anchor: QaAnchor = {
        pane: 'code',
        refId: filePath,
        lines: [lineNumber],
        excerpt: lineText.trim(),
      }
      triggerRaiseHand(anchor, `${filePath}:L${lineNumber} · ${lineText.trim()}`)
    },
    [triggerRaiseHand],
  )

  const handleAskSim = useCallback(
    (sim: SimStageState, readouts: Readonly<Record<string, number | string>>) => {
      const summary = Object.entries(readouts)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(', ')
      const anchor: QaAnchor = {
        pane: 'sim',
        refId: sim.simId,
        excerpt: summary.length > 0 ? `${sim.title} (${summary})` : sim.title,
      }
      triggerRaiseHand(anchor, anchor.excerpt ?? sim.title)
    },
    [triggerRaiseHand],
  )

  const handleSubmitMockQaFollowup = useCallback(
    (nextQuestion: string) => {
      if (player.activeQa === null) return
      const serialized = player.activeQa.serialized
      setPlayer(prev => updateMockQaSession(prev, {
        question: nextQuestion,
        answerStatus: 'streaming',
        answerText: '',
      }))
      startMockQaStream(serialized, nextQuestion)
    },
    [player.activeQa, startMockQaStream],
  )

  const handleBackToClass = useCallback(() => {
    cancelMockQaStream()
    if (isLive) {
      const qaId = projectedView?.qa?.qaSessionId
      setLiveUi(prev => ({ ...prev, raisedQuestion: null }))
      if (qaId !== undefined) onResumeFromQa?.(qaId)
    } else {
      setPlayer(prev => resumeFromMockQa(prev))
    }
  }, [cancelMockQaStream, isLive, projectedView?.qa?.qaSessionId, onResumeFromQa])

  const handleSimParamsChange = useCallback(
    (patch: Readonly<Record<string, SimParamValue>>) => {
      if (isLive) {
        setLiveUi(prev => mergeLiveSimParamOverrides(prev, projectedView?.sim ?? null, patch))
      } else {
        setPlayer(prev => updateStageSimParams(prev, patch))
      }
    },
    [isLive, projectedView?.sim],
  )

  const handleSetLayoutMode = useCallback(
    (mode: 'split' | 'tabs') => {
      setLiveUi(prev => ({ ...prev, layoutMode: mode }))
      setPlayer(prev => setStageLayoutMode(prev, mode))
    },
    [],
  )

  const handleSelectPane = useCallback(
    (pane: CoursePane) => {
      if (isLive) {
        setLiveUi(prev => ({ ...prev, paneOverride: pane }))
      } else {
        setPlayer(prev => setStageActivePane(prev, pane))
      }
    },
    [isLive],
  )

  const handleSelectMathStep = useCallback(
    (stepId: string) => {
      if (isLive) {
        setLiveUi(prev => ({ ...prev, selectedMathStepId: stepId }))
      } else {
        setPlayer(prev => highlightMathStep(prev, stepId))
      }
    },
    [isLive],
  )

  const handleSelectCodeFile = useCallback(
    (filePath: string) => {
      if (isLive) {
        setLiveUi(prev => ({ ...prev, selectedCodeFile: filePath }))
      } else {
        setPlayer(prev => selectCodeFile(prev, filePath))
      }
    },
    [isLive],
  )

  const handleDismissQa = useCallback(() => {
    if (isLive) {
      setLiveUi(prev => ({ ...prev, raisedQuestion: null }))
    } else {
      setPlayer(prev => clearStageQuestion(prev))
    }
  }, [isLive])

  const totalMockBeats = player.script.beats.length
  const displayMockIndex = player.currentBeatIndex >= 0 ? player.currentBeatIndex + 1 : 0
  const canStepPrev = player.currentBeatIndex > 0
  const canStepNext = player.currentBeatIndex < totalMockBeats - 1

  const panes: readonly { readonly id: CoursePane; readonly label: string }[] = [
    { id: 'math', label: t('stage.paneMath') },
    { id: 'code', label: t('stage.paneCode') },
    { id: 'sim', label: t('stage.paneSim') },
  ]

  const headerTitle = isLive && projectedView !== null
    ? (projectedView.title.length > 0 ? projectedView.title : t('tab.title'))
    : player.script.title
  const headerSubtitle = isLive && projectedView !== null
    ? projectedView.subtitle
    : player.script.subtitle

  const mathSteps = isLive && projectedView !== null ? projectedView.mathSteps : player.mathSteps
  const highlightedMathStepId = isLive && projectedView !== null
    ? projectedView.highlightedMathStepId
    : player.highlightedMathStepId
  const codeFiles = isLive && projectedView !== null ? projectedView.codeFiles : player.codeFiles
  const activeCodeFile = isLive && projectedView !== null
    ? projectedView.activeCodeFile
    : player.activeCodeFile
  const latestCodePatch = isLive && projectedView !== null
    ? projectedView.latestCodePatch
    : player.latestCodePatch
  const sim = isLive && projectedView !== null ? projectedView.sim : player.sim
  const simParams = isLive && projectedView !== null ? projectedView.simParams : player.simParams

  const captionTitle = isLive && projectedView !== null
    ? (projectedView.latestBeat?.prefetchHint ?? projectedView.latestBeat?.beatId ?? '')
    : (player.currentBeat?.title ?? '')
  const captionScript = isLive && projectedView !== null
    ? (projectedView.latestBeat?.spokenScript ?? null)
    : (player.currentBeat?.spokenScript ?? null)

  return (
    <div
      className={css.root}
      data-testid="course-stage-root"
      data-stage-source={isLive ? 'live' : 'mock'}
    >
      <header className={css.topBar}>
        <div className={css.titleRow}>
          <div>
            <h2 className={css.courseTitle}>{headerTitle}</h2>
            {headerSubtitle.length > 0 && <p className={css.courseSubtitle}>{headerSubtitle}</p>}
          </div>
          <div className={css.badgeGroup}>
            {isLive && projectedView !== null ? (
              <>
                <span className={css.liveBadge}>{t('stage.liveBadge')}</span>
                <span className={css.phaseBadge}>{t(phaseLocaleKey(projectedView.phase))}</span>
                <button
                  type="button"
                  className={css.btn}
                  onClick={() => setLiveUi(prev => ({ ...prev, sourcePreference: 'mock' }))}
                >
                  {t('stage.switchToMock')}
                </button>
              </>
            ) : (
              <>
                <span className={css.mockBadge}>{t('stage.mockBadge')}</span>
                {backendActive && (
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnPrimary}`}
                    onClick={() => setLiveUi(prev => ({ ...prev, sourcePreference: 'auto' }))}
                  >
                    {t('stage.switchToLive')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className={css.playerRow}>
          {isLive && projectedView !== null ? (
            <div className={css.playerControls}>
              <span className={css.progressPill}>
                {projectedView.plannedBeatsCount !== null
                  ? t('stage.liveBeatProgress', {
                      count: String(projectedView.beats.length),
                      total: String(projectedView.plannedBeatsCount),
                    })
                  : t('stage.liveBeatCount', { count: String(projectedView.beats.length) })}
              </span>
            </div>
          ) : (
            <div className={css.playerControls}>
              <button
                type="button"
                className={css.btn}
                disabled={!canStepPrev}
                onClick={() => {
                  ttsQueueRef.current?.stop()
                  setPlayer(prev => stepBeatBackward(prev))
                }}
              >
                {t('stage.prevBeat')}
              </button>
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                disabled={totalMockBeats === 0}
                onClick={() => setPlayer(prev => toggleBeatPlayback(prev))}
              >
                {player.isPlaying ? t('stage.pause') : t('stage.play')}
              </button>
              <button
                type="button"
                className={css.btn}
                disabled={!canStepNext}
                onClick={() => {
                  ttsQueueRef.current?.stop()
                  setPlayer(prev => stepBeatForward(prev))
                }}
              >
                {t('stage.nextBeat')}
              </button>
              <button
                type="button"
                className={css.btn}
                onClick={() => {
                  ttsQueueRef.current?.stop()
                  setPlayer(prev => resetBeatPlayer(prev))
                }}
              >
                {t('stage.reset')}
              </button>
              <button
                type="button"
                className={voiceEnabled ? `${css.btn} ${css.btnPrimary}` : css.btn}
                aria-pressed={voiceEnabled}
                onClick={handleToggleVoice}
              >
                {voiceEnabled ? t('stage.voiceOn') : t('stage.voiceOff')}
              </button>
              <span className={css.progressPill}>
                {t('stage.beatProgress', {
                  current: String(displayMockIndex),
                  total: String(totalMockBeats),
                })}
              </span>
              {ttsSnapshot.status === 'playing' && audioBackendLocaleKey(ttsSnapshot.activeBackend) !== null && (
                <span className={css.phaseBadge}>
                  {t(audioBackendLocaleKey(ttsSnapshot.activeBackend)!)}
                </span>
              )}
              {ttsSnapshot.status === 'playing' && ttsSnapshot.prefetchedIndex !== null && (
                <span className={css.phaseBadge}>
                  {ttsSnapshot.prefetchStatus === 'fetching'
                    ? t('stage.audioPrefetching', { next: String(ttsSnapshot.prefetchedIndex + 1) })
                    : t('stage.audioPrefetchReady', { next: String(ttsSnapshot.prefetchedIndex + 1) })}
                </span>
              )}
              {ttsSnapshot.degraded && (
                <span className={css.phaseBadge}>{t('stage.audioDegraded')}</span>
              )}
            </div>
          )}

          <div className={css.paneSwitcher}>
            <button
              type="button"
              className={activeLayoutMode === 'split' ? `${css.btn} ${css.btnPrimary}` : css.btn}
              onClick={() => handleSetLayoutMode('split')}
            >
              {t('stage.layoutSplit')}
            </button>
            <button
              type="button"
              className={activeLayoutMode === 'tabs' ? `${css.btn} ${css.btnPrimary}` : css.btn}
              onClick={() => handleSetLayoutMode('tabs')}
            >
              {t('stage.layoutTabs')}
            </button>
          </div>
        </div>

        {activeLayoutMode === 'tabs' && (
          <div className={css.paneSwitcher} role="tablist">
            {panes.map(pane => (
              <button
                key={pane.id}
                type="button"
                role="tab"
                aria-selected={activePane === pane.id}
                className={activePane === pane.id ? `${css.btn} ${css.btnPrimary}` : css.btn}
                onClick={() => handleSelectPane(pane.id)}
              >
                {pane.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {isLive && projectedView !== null && projectedView.phase === 'PLANNING' && (
        <div className={css.infoBanner} role="status">
          {t('stage.planningNotice', { topic: projectedView.title })}
        </div>
      )}

      {isLive && projectedView !== null && projectedView.phase === 'IDLE' && projectedView.lastSummary !== null && (
        <div className={css.infoBanner} role="status">
          {t('stage.completedNotice', { summary: projectedView.lastSummary })}
        </div>
      )}

      {captionScript !== null && (
        <div className={css.captionCard}>
          <div className={css.captionHeader}>
            <span>{t('stage.captionLabel')}</span>
            {captionTitle.length > 0 && <span>{captionTitle}</span>}
          </div>
          <p className={css.captionText}>{captionScript}</p>
        </div>
      )}

      {isLive && projectedView?.activeCheckpoint !== null && projectedView?.activeCheckpoint !== undefined && (
        <section className={css.checkpointCard} aria-label={t('stage.phaseCheckpoint')}>
          <div className={css.checkpointHeader}>
            <span>
              {t('stage.checkpointTitle', {
                kind: t(checkpointKindLocaleKey(projectedView.activeCheckpoint.kind)),
              })}
            </span>
            <span>
              {projectedView.activeCheckpoint.allowSkip
                ? t('stage.checkpointAllowSkip')
                : t('stage.checkpointNoSkip')}
            </span>
          </div>
          <p className={css.checkpointQuestion}>{projectedView.activeCheckpoint.question}</p>
          {projectedView.activeCheckpoint.options !== undefined && projectedView.activeCheckpoint.options.length > 0 && (
            <ul className={css.checkpointOptions}>
              {projectedView.activeCheckpoint.options.map(option => (
                <li key={option.id} className={css.checkpointOption}>
                  <span className={css.checkpointOptionId}>{option.id}.</span>
                  <span>{option.label}</span>
                </li>
              ))}
            </ul>
          )}
          <div className={css.checkpointFooter}>{t('stage.checkpointWaiting')}</div>
        </section>
      )}

      {isLive && projectedView?.qa !== null && projectedView?.qa !== undefined && (
        <QaOverlay
          qaSessionId={projectedView.qa.qaSessionId}
          contextTitle={projectedView.qa.anchor.refId ?? projectedView.qa.anchor.pane}
          serializedContext={projectedView.qa.serializedContext ?? projectedView.qa.anchor.excerpt ?? ''}
          question={projectedView.qa.question}
          answerStatus={projectedView.qa.answerStatus}
          answerText={projectedView.qa.answerText}
          resumeBeatLabel={projectedView.qa.resumeCursor.beatId ?? t('stage.phaseTeaching')}
          onBackToClass={handleBackToClass}
          t={t}
        />
      )}

      {!isLive && player.activeQa !== null && (
        <QaOverlay
          qaSessionId={player.activeQa.qaSessionId}
          contextTitle={player.activeQa.serialized.title}
          serializedContext={player.activeQa.serialized.promptBlock}
          question={player.activeQa.question}
          answerStatus={player.activeQa.answerStatus}
          answerText={player.activeQa.answerText}
          resumeBeatLabel={player.activeQa.resumeCursor.beatId ?? t('stage.beatProgress', {
            current: String(player.activeQa.resumeCursor.beatIndex + 1),
            total: String(totalMockBeats),
          })}
          onSubmitQuestion={handleSubmitMockQaFollowup}
          onBackToClass={handleBackToClass}
          t={t}
        />
      )}

      {isLive && projectedView?.qa === null && raisedQuestion !== null && (
        <div className={css.qaBanner} role="status">
          <div className={css.qaBannerBody}>
            <span className={css.qaBannerTitle}>{t('stage.qaBannerTitle')}</span>
            <span className={css.qaBannerDetail}>
              [{raisedQuestion.anchor.pane}] {raisedQuestion.label}
            </span>
          </div>
          <button
            type="button"
            className={css.btn}
            onClick={handleDismissQa}
          >
            {t('stage.qaDismiss')}
          </button>
        </div>
      )}

      {!isLive && player.lastError !== null && (
        <div className={css.errorBanner} role="alert">
          {t('stage.errorPrefix', { message: player.lastError })}
        </div>
      )}

      <div className={activeLayoutMode === 'split' ? css.stageSplit : css.stageFocused}>
        {(activeLayoutMode === 'split' || activePane === 'math') && (
          <MathBoard
            steps={mathSteps}
            highlightedStepId={highlightedMathStepId}
            onSelectStep={handleSelectMathStep}
            onAskStep={handleAskStep}
            t={t}
          />
        )}

        {(activeLayoutMode === 'split' || activePane === 'code') && (
          <CodeStage
            files={codeFiles}
            activeFilePath={activeCodeFile}
            latestPatch={latestCodePatch}
            onSelectFile={handleSelectCodeFile}
            onAskLine={handleAskLine}
            t={t}
          />
        )}

        {(activeLayoutMode === 'split' || activePane === 'sim') && (
          <SimStage
            sim={sim}
            params={simParams}
            onParamsChange={handleSimParamsChange}
            onAskSim={handleAskSim}
            t={t}
          />
        )}
      </div>
    </div>
  )
}

/**
 * Right-Sidebar tab body registered under `sidebar.right.pane.tab` with key
 * `@deepseek-ai/dsh-course`. Subscribes to the Session's `'course'` projection
 * via `useProjection('course')` and falls back to the local Mock Beat Player
 * whenever no backend course is active.
 * @param props - composed slot runtime, Session projection hook, and locale props.
 * @returns three-in-one course stage tab body.
 */
export function CourseStageTab({ useProjection, t }: CourseStageTabProps): ReactNode {
  const projection = useProjection('course')
  return <CourseStageView projection={projection} t={t} />
}
