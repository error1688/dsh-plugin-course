import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import TextToSpeech, { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
import type { SynthesisInput, SynthesisProvider, SynthesisProviderId } from '@deepseek-ai/dsh-text-to-speech/types'
import {
  CourseError,
  createEdgeTtsSynthesisProviderStub,
  createHostTextToSpeechBackend,
  EDGE_TTS_PROVIDER_ID,
} from '../src/index.ts'

function createMockPcmProvider(
  id: SynthesisProviderId,
  received: SynthesisInput[],
  chunksToYield: readonly Uint8Array[],
): SynthesisProvider {
  return {
    info: {
      id,
      name: 'Mock Host TTS',
      location: 'host-local',
      audio: { encoding: 'pcm-s16le', sampleRate: 24_000 },
      maxCharacters: 600,
      voices: ['zh-female-1', 'zh-male-1'],
    },
    async *synthesize(input: SynthesisInput, signal: AbortSignal): AsyncIterable<Uint8Array> {
      signal.throwIfAborted()
      received.push(input)
      for (const chunk of chunksToYield) {
        signal.throwIfAborted()
        yield chunk
      }
    },
  }
}

describe('Host ctx.textToSpeech backend & Edge-TTS SynthesisProvider stub', () => {
  it('synthesizes pure spoken beats via ctx.textToSpeech and rejects LaTeX/code before calling provider', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    const backend = createHostTextToSpeechBackend(ctx)
    // Absent before ctx.textToSpeech mounts
    expect(backend.isAvailable()).toBe(false)

    const providerId = brandString<SynthesisProviderId>('mock-course-tts')
    await ctx.plugin(TextToSpeech, { defaultProvider: providerId })
    // Still unavailable until a provider registers under defaultProvider
    expect(backend.isAvailable()).toBe(false)

    const received: SynthesisInput[] = []
    // 24000 Hz * 0.1s * 2 bytes/sample = 4800 bytes => 100 ms PCM
    const chunkA = new Uint8Array(2400).fill(1)
    const chunkB = new Uint8Array(2400).fill(2)
    const disposeProvider = ctx.textToSpeech.register(
      createMockPcmProvider(providerId, received, [chunkA, chunkB]),
    )
    onTestFinished(() => disposeProvider())

    expect(backend.isAvailable()).toBe(true)

    const prepared = await backend.synthesize(
      { beatId: 'b1', text: '欢迎来到今天的力学小课堂。', voice: 'zh-male-1' },
      new AbortController().signal,
    )
    expect(prepared.kind).toBe('pcm-s16le')
    if (prepared.kind === 'pcm-s16le') {
      expect(prepared.backend).toBe('host-text-to-speech')
      expect(prepared.sampleRate).toBe(24_000)
      expect(prepared.pcmBytes.byteLength).toBe(4800)
      expect(prepared.durationMs).toBe(100)
    }
    expect(received).toEqual([{ text: '欢迎来到今天的力学小课堂。', voice: 'zh-male-1' }])

    // Rejects LaTeX before touching ctx.textToSpeech
    await expect(
      backend.synthesize(
        { beatId: 'b2', text: '能量公式是 $E = mc^2$' },
        new AbortController().signal,
      ),
    ).rejects.toThrow(CourseError)
    expect(received).toHaveLength(1)

    // Pre-aborted signal rejects immediately without calling provider
    const aborted = new AbortController()
    aborted.abort(new Error('jumped beat'))
    await expect(
      backend.synthesize({ beatId: 'b3', text: '这一拍已经被跳过了。' }, aborted.signal),
    ).rejects.toThrow()
    expect(received).toHaveLength(1)
  })

  it('registers Edge-TTS offline SynthesisProvider stub on ctx.textToSpeech without network access', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    await ctx.plugin(TextToSpeech, { defaultProvider: EDGE_TTS_PROVIDER_ID })
    const stub = createEdgeTtsSynthesisProviderStub({ voice: 'zh-CN-XiaoxiaoNeural', rate: '+5%' })
    const dispose = ctx.textToSpeech.register(stub)
    onTestFinished(() => dispose())

    const backend = createHostTextToSpeechBackend(ctx)
    // Stub reports failed availability so Host backend knows not to route live traffic to it
    expect(backend.isAvailable()).toBe(false)
    expect(stub.config.rate).toBe('+5%')

    await expect(
      backend.synthesize({ beatId: 'b1', text: '离线桩测试文本。' }, new AbortController().signal),
    ).rejects.toThrow(SpeechSynthesisError)
  })
})
