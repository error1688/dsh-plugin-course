import { describe, expect, it } from 'vitest'
import {
  checkPureSpokenScript,
  createEdgeTtsStubBackend,
  estimateSpokenDurationMs,
} from '../src/tts-types.ts'
import type { TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from '../src/tts-types.ts'
import { TtsQueue } from '../src/client/audio/tts-queue.ts'
import type { TtsQueueBeat } from '../src/client/audio/tts-queue.ts'
import type { TtsPlaybackEngine, TtsPlaybackHandle } from '../src/client/audio/tts-backends.ts'

const SAMPLE_BEATS: readonly TtsQueueBeat[] = [
  { beatId: 'beat-0', spokenScript: '第一拍，我们建立单摆在小角近似下的振动方程。' },
  { beatId: 'beat-1', spokenScript: '第二拍，从角频率公式可以直接读出单摆的固有周期。' },
  { beatId: 'beat-2', spokenScript: '第三拍，我们用欧拉克罗默方法写出数值积分循环。' },
  { beatId: 'beat-3', spokenScript: '第四拍，对比数值周期与解析周期的微小差异。' },
  { beatId: 'beat-4', spokenScript: '第五拍，检查无阻尼情况下的机械能守恒关系。' },
]

interface ControllablePlayback {
  readonly audio: TtsPreparedAudio
  paused: boolean
  cancelled: boolean
  pauseCalls: number
  resumeCalls: number
  finish: () => void
  fail: (err: Error) => void
}

function createManualPlayer(): {
  readonly player: TtsPlaybackEngine
  readonly plays: ControllablePlayback[]
} {
  const plays: ControllablePlayback[] = []
  const player: TtsPlaybackEngine = {
    play(audio, signal): TtsPlaybackHandle {
      const deferred = Promise.withResolvers<undefined>()
      let settled = false
      const record: ControllablePlayback = {
        audio,
        paused: false,
        cancelled: false,
        pauseCalls: 0,
        resumeCalls: 0,
        finish() {
          if (settled) return
          settled = true
          deferred.resolve(undefined)
        },
        fail(err) {
          if (settled) return
          settled = true
          deferred.reject(err)
        },
      }
      plays.push(record)

      const onAbort = () => {
        record.cancelled = true
        record.finish()
      }
      if (signal.aborted) {
        onAbort()
      } else {
        signal.addEventListener('abort', onAbort, { once: true })
      }

      return {
        finished: deferred.promise.then(() => undefined),
        pause() {
          record.paused = true
          record.pauseCalls += 1
        },
        resume() {
          record.paused = false
          record.resumeCalls += 1
        },
        cancel() {
          record.cancelled = true
          record.finish()
        },
      }
    },
  }
  return { player, plays }
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve()
  }
}

describe('TtsQueue N+1 prefetch, cancellation, degradation, and pause/resume', () => {
  it('prefetches beat N+1 exactly once while playing beat N and aligns visual beat progression to audio completion', async () => {
    const requestedBeatIds: string[] = []
    const primaryBackend: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      async synthesize(request: TtsSynthesizeRequest): Promise<TtsPreparedAudio> {
        requestedBeatIds.push(request.beatId)
        return {
          kind: 'pcm-s16le',
          sampleRate: 24_000,
          pcmBytes: new Uint8Array(480),
          durationMs: 10,
          backend: 'host-text-to-speech',
        }
      },
    }

    const { player, plays } = createManualPlayer()
    const started: number[] = []
    const completed: number[] = []
    let queueFinished = 0

    const queue = new TtsQueue({
      primaryBackend,
      player,
      callbacks: {
        onBeatStart: idx => started.push(idx),
        onBeatComplete: idx => completed.push(idx),
        onQueueComplete: () => { queueFinished += 1 },
      },
    })
    queue.setBeats(SAMPLE_BEATS.slice(0, 3))

    // Play beat 0 -> immediately requests beat-0 and prefetches beat-1 (NOT beat-2)
    queue.playFrom(0)
    await flushMicrotasks()

    expect(started).toEqual([0])
    expect(completed).toEqual([])
    expect(requestedBeatIds).toEqual(['beat-0', 'beat-1'])
    expect(plays).toHaveLength(1)
    expect(queue.getSnapshot().prefetchedIndex).toBe(1)
    expect(queue.getSnapshot().prefetchStatus).toBe('ready')

    // Finish beat 0 -> advances to beat 1 using cached prefetch (beat-1 NOT re-requested), and prefetches beat-2
    plays[0]!.finish()
    await flushMicrotasks()

    expect(completed).toEqual([0])
    expect(started).toEqual([0, 1])
    expect(requestedBeatIds).toEqual(['beat-0', 'beat-1', 'beat-2'])
    expect(plays).toHaveLength(2)

    // Finish beat 1 -> advances to beat 2 without re-requesting beat-2
    plays[1]!.finish()
    await flushMicrotasks()

    expect(completed).toEqual([0, 1])
    expect(started).toEqual([0, 1, 2])
    expect(requestedBeatIds).toEqual(['beat-0', 'beat-1', 'beat-2'])
    expect(plays).toHaveLength(3)

    // Finish final beat 2 -> completes queue cleanly
    plays[2]!.finish()
    await flushMicrotasks()

    expect(completed).toEqual([0, 1, 2])
    expect(queueFinished).toBe(1)
    expect(queue.getSnapshot().status).toBe('idle')
    queue.dispose()
  })

  it('cancels active playback and aborts in-flight N+1 prefetch AbortSignal when jumping to another beat', async () => {
    const signalsByBeat = new Map<string, AbortSignal>()
    const pendingByBeat = new Map<string, PromiseWithResolvers<TtsPreparedAudio>>()

    const primaryBackend: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
        signalsByBeat.set(request.beatId, signal)
        if (request.beatId === 'beat-1') {
          const deferred = Promise.withResolvers<TtsPreparedAudio>()
          pendingByBeat.set(request.beatId, deferred)
          signal.addEventListener('abort', () => {
            deferred.reject(new Error('aborted'))
          }, { once: true })
          return deferred.promise
        }
        return Promise.resolve({
          kind: 'pcm-s16le',
          sampleRate: 24_000,
          pcmBytes: new Uint8Array(480),
          durationMs: 10,
          backend: 'host-text-to-speech',
        })
      },
    }

    const { player, plays } = createManualPlayer()
    const started: number[] = []
    const queue = new TtsQueue({
      primaryBackend,
      player,
      callbacks: { onBeatStart: idx => started.push(idx) },
    })
    queue.setBeats(SAMPLE_BEATS)

    // Start beat 0; beat-1 prefetch is in flight
    queue.playFrom(0)
    await flushMicrotasks()
    expect(signalsByBeat.get('beat-1')?.aborted).toBe(false)
    expect(plays).toHaveLength(1)

    // Jump directly to beat 3 -> cancels beat 0 playback AND aborts in-flight beat-1 prefetch
    queue.jumpTo(3)
    await flushMicrotasks()

    expect(plays[0]!.cancelled).toBe(true)
    expect(signalsByBeat.get('beat-1')?.aborted).toBe(true)
    expect(started).toEqual([0, 3])
    expect(signalsByBeat.has('beat-3')).toBe(true)
    expect(signalsByBeat.has('beat-4')).toBe(true)
    expect(queue.getSnapshot().currentIndex).toBe(3)
    expect(queue.getSnapshot().prefetchedIndex).toBe(4)

    queue.dispose()
  })

  it('degrades smoothly from failing primary to speechSynthesis fallback and then silent timer without blocking visual track', async () => {
    const failingPrimary: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      async synthesize(request: TtsSynthesizeRequest): Promise<TtsPreparedAudio> {
        if (request.beatId === 'beat-1') {
          throw new Error('Host TTS transient 503')
        }
        return {
          kind: 'pcm-s16le',
          sampleRate: 24_000,
          pcmBytes: new Uint8Array(480),
          durationMs: 10,
          backend: 'host-text-to-speech',
        }
      },
    }

    const fallbackCalls: string[] = []
    const fallbackBackend: TtsBackend = {
      kind: 'browser-speech-synthesis',
      isAvailable: () => true,
      async synthesize(request: TtsSynthesizeRequest): Promise<TtsPreparedAudio> {
        fallbackCalls.push(request.beatId)
        return {
          kind: 'browser-utterance',
          text: request.text,
          speechRate: 1,
          lang: 'zh-CN',
          estimatedDurationMs: 20,
          backend: 'browser-speech-synthesis',
        }
      },
    }

    const { player, plays } = createManualPlayer()
    const completed: number[] = []
    const queue = new TtsQueue({
      primaryBackend: failingPrimary,
      fallbackBackend,
      player,
      callbacks: { onBeatComplete: idx => completed.push(idx) },
    })
    queue.setBeats(SAMPLE_BEATS.slice(0, 3))

    queue.playFrom(0)
    await flushMicrotasks()
    // beat-1 prefetch failed on primary and degraded to browser-speech-synthesis
    expect(fallbackCalls).toEqual(['beat-1'])
    expect(queue.getSnapshot().prefetchStatus).toBe('fallback')

    // Finish beat 0 -> plays beat 1 via degraded fallback backend without stalling
    plays[0]!.finish()
    await flushMicrotasks()
    expect(plays[1]!.audio.backend).toBe('browser-speech-synthesis')
    expect(queue.getSnapshot().degraded).toBe(true)
    expect(queue.getSnapshot().lastWarning).toContain('Host TTS transient 503')

    // Finish beat 1 and beat 2 -> visual progression completes uninterrupted
    plays[1]!.finish()
    await flushMicrotasks()
    expect(plays[2]!.audio.backend).toBe('host-text-to-speech')
    plays[2]!.finish()
    await flushMicrotasks()
    expect(completed).toEqual([0, 1, 2])
    queue.dispose()
  })

  it('suspends active playback and holds beat advancement while paused, resuming cleanly afterward', async () => {
    const primaryBackend: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      async synthesize(): Promise<TtsPreparedAudio> {
        return {
          kind: 'pcm-s16le',
          sampleRate: 24_000,
          pcmBytes: new Uint8Array(480),
          durationMs: 10,
          backend: 'host-text-to-speech',
        }
      },
    }

    const { player, plays } = createManualPlayer()
    const started: number[] = []
    const completed: number[] = []
    const queue = new TtsQueue({
      primaryBackend,
      player,
      callbacks: {
        onBeatStart: idx => started.push(idx),
        onBeatComplete: idx => completed.push(idx),
      },
    })
    queue.setBeats(SAMPLE_BEATS.slice(0, 2))

    queue.playFrom(0)
    await flushMicrotasks()
    expect(started).toEqual([0])

    // Pause while beat 0 is playing
    queue.pause()
    expect(queue.getSnapshot().status).toBe('paused')
    expect(plays[0]!.paused).toBe(true)
    expect(plays[0]!.pauseCalls).toBe(1)

    // Even if underlying audio finishes while paused, beat advancement stays gated until resume
    plays[0]!.finish()
    await flushMicrotasks()
    expect(completed).toEqual([])
    expect(started).toEqual([0])

    // Resume unblocks beat 0 completion and starts beat 1
    queue.resume()
    await flushMicrotasks()
    expect(queue.getSnapshot().status).toBe('playing')
    expect(completed).toEqual([0])
    expect(started).toEqual([0, 1])

    plays[1]!.finish()
    await flushMicrotasks()
    expect(completed).toEqual([0, 1])
    queue.dispose()
  })

  it('blocks LaTeX/code tokens from reaching TTS backends, verifies Edge-TTS offline stub, and honors muted silent mode', async () => {
    expect(checkPureSpokenScript('欢迎来到力学课堂。').ok).toBe(true)
    expect(checkPureSpokenScript('公式是 $x^2 + 1$').ok).toBe(false)
    expect(checkPureSpokenScript('推导 \\frac{g}{L} 项').ok).toBe(false)
    expect(checkPureSpokenScript('```python\nx = 1\n```').ok).toBe(false)
    expect(checkPureSpokenScript('查看 `pendulum.py` 文件').ok).toBe(false)
    expect(estimateSpokenDurationMs('欢迎来到力学课堂', 1.0)).toBeGreaterThanOrEqual(800)

    // Edge-TTS stub is strictly offline and exposes validated config defaults
    const edgeStub = createEdgeTtsStubBackend({ voice: 'zh-CN-YunxiNeural' })
    expect(edgeStub.kind).toBe('edge-tts-stub')
    expect(edgeStub.isAvailable()).toBe(false)
    expect(edgeStub.config.voice).toBe('zh-CN-YunxiNeural')
    await expect(
      edgeStub.synthesize({ beatId: 'b1', text: '测试纯口语文本' }, new AbortController().signal),
    ).rejects.toThrow(/offline stub/i)

    // TtsQueue never sends raw LaTeX to primary/fallback backends, degrading to silent timer instead
    const backendCalls: string[] = []
    const trackingBackend: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      async synthesize(req): Promise<TtsPreparedAudio> {
        backendCalls.push(req.text)
        return {
          kind: 'silent',
          durationMs: 10,
          backend: 'host-text-to-speech',
        }
      },
    }

    const { player, plays } = createManualPlayer()
    const completed: number[] = []
    const queue = new TtsQueue({
      primaryBackend: trackingBackend,
      fallbackBackend: trackingBackend,
      player,
      voiceEnabled: true,
      callbacks: { onBeatComplete: idx => completed.push(idx) },
    })
    queue.setBeats([
      { beatId: 'bad-latex', spokenScript: '这里混入了公式 $\\ddot{\\theta} = 0$' },
      { beatId: 'muted-clean', spokenScript: '这一拍在静音模式下只走字数估时。' },
    ])

    queue.playFrom(0)
    await flushMicrotasks()
    expect(backendCalls).not.toContain('这里混入了公式 $\\ddot{\\theta} = 0$')
    expect(plays[0]!.audio.backend).toBe('silent-timer')
    expect(queue.getSnapshot().degraded).toBe(true)

    // Switch to muted mode before beat 1 plays -> uses silent-timer cleanly
    queue.setVoiceEnabled(false)
    plays[0]!.finish()
    await flushMicrotasks()
    expect(plays[1]!.audio.backend).toBe('silent-timer')
    plays[1]!.finish()
    await flushMicrotasks()
    expect(completed).toEqual([0, 1])
    queue.dispose()
  })
})
