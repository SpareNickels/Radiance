// Runs Whisper in a worker so the page never stalls. Guessing the language is a single pass through the model; transcribing
// and translating run the full decoder. The model is downloaded on first use and kept in the browser's cache.

import { AutoProcessor, AutoTokenizer, WhisperForConditionalGeneration, Tensor, env } from '@huggingface/transformers'
import { LANGUAGE_COUNT, FIRST_LANGUAGE_TOKEN } from './languages'

env.allowLocalModels = false

type In =
  | { type: 'load'; repo: string; webgpu: boolean; encoder: string }
  | { type: 'detect'; id: number; audio: Float32Array }
  | { type: 'transcribe'; id: number; audio: Float32Array; language: string | null; task: 'transcribe' | 'translate' }

type Model = Awaited<ReturnType<typeof WhisperForConditionalGeneration.from_pretrained>>
let processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>> | null = null
let tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>> | null = null
let model: Model | null = null
let sot = 50258

const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer)

async function load(repo: string, webgpu: boolean, encoder: string) {
  const files = new Map<string, { loaded: number; total: number }>()
  const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status === 'progress' && p.file && p.total) {
      files.set(p.file, { loaded: p.loaded ?? 0, total: p.total })
      let l = 0, t = 0
      for (const f of files.values()) { l += f.loaded; t += f.total }
      post({ type: 'progress', loaded: l, total: t })
    }
  }
  processor = await AutoProcessor.from_pretrained(repo, { progress_callback })
  tokenizer = await AutoTokenizer.from_pretrained(repo, { progress_callback })
  sot = tokenizer.convert_tokens_to_ids('<|startoftranscript|>') as number
  const opts = { dtype: { encoder_model: encoder, decoder_model_merged: 'q8' }, progress_callback } as const
  try {
    model = await WhisperForConditionalGeneration.from_pretrained(repo, { ...opts, device: webgpu ? 'webgpu' : 'wasm' } as never)
    post({ type: 'ready', device: webgpu ? 'webgpu' : 'wasm' })
  } catch (e) {
    if (!webgpu || encoder === 'fp16') throw e       // fp16 does not run on the processor
    model = await WhisperForConditionalGeneration.from_pretrained(repo, { ...opts, device: 'wasm' } as never)   // no usable GPU: fall back
    post({ type: 'ready', device: 'wasm' })
  }
}

async function detect(id: number, audio: Float32Array) {
  if (!processor || !model) return
  const t0 = performance.now()
  const inputs = await processor(audio)
  const out = await (model as unknown as (i: unknown) => Promise<{ logits: { data: Float32Array } }>)({
    input_features: inputs.input_features,
    decoder_input_ids: new Tensor('int64', BigInt64Array.from([BigInt(sot)]), [1, 1]),
  })
  // The language is the model's choice among the language tokens right after the start token.
  const logp = new Float32Array(LANGUAGE_COUNT)
  let mx = -Infinity
  for (let i = 0; i < LANGUAGE_COUNT; i++) { const v = out.logits.data[FIRST_LANGUAGE_TOKEN + i]; logp[i] = v; if (v > mx) mx = v }
  let z = 0
  for (let i = 0; i < LANGUAGE_COUNT; i++) z += Math.exp(logp[i] - mx)
  const lz = mx + Math.log(z)
  for (let i = 0; i < LANGUAGE_COUNT; i++) logp[i] -= lz       // log-probabilities among languages
  post({ type: 'result', id, logp, ms: Math.round(performance.now() - t0) }, [logp.buffer])
}

async function transcribe(id: number, audio: Float32Array, language: string | null, task: 'transcribe' | 'translate') {
  if (!processor || !model || !tokenizer) return
  const t0 = performance.now()
  const inputs = await processor(audio)
  const args: Record<string, unknown> = { ...inputs, task, max_new_tokens: Math.min(440, Math.ceil(audio.length / 16000 * 25)), no_repeat_ngram_size: 5, repetition_penalty: 1.1 }
  if (language) args.language = language
  const ids = await (model as unknown as { generate: (a: unknown) => Promise<unknown> }).generate(args)
  const text = (tokenizer.batch_decode(ids as never, { skip_special_tokens: true }) as string[])[0] ?? ''
  post({ type: 'text', id, text: text.trim(), ms: Math.round(performance.now() - t0) })
}

// One job at a time: the model cannot do two things at once.
let chain: Promise<void> = Promise.resolve()
self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data
  chain = chain.then(async () => {
    try {
      if (m.type === 'load') await load(m.repo, m.webgpu, m.encoder)
      else if (m.type === 'detect') await detect(m.id, m.audio)
      else await transcribe(m.id, m.audio, m.language, m.task)
    } catch (err) {
      post({ type: 'error', id: 'id' in m ? m.id : 0, message: err instanceof Error ? err.message : String(err) })
    }
  })
}
