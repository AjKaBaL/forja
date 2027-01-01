// Provedores de IA intercambiáveis. Tudo roda no processo principal (a chave nunca vai para a
// interface). Nenhum provedor é usado sem estar configurado pelo usuário em Configurações.
//
// Texto:  formato "chat completions" compatível com a OpenAI — serve para a OpenAI (paga, com chave)
//         e para servidores locais como Ollama e LM Studio (grátis, sem chave).
// Imagem: OpenAI Images (paga; gera e edita com máscara) ou Automatic1111/Forge local
//         (grátis; gera, faz padrão sem emenda com "tiling" e retoque com máscara).

import type { AiChatMessage, AiSettings, AiStatus, CostEstimate } from '@shared/types'
import { isLocalUrl } from '../settings'
import { parseModelList, presetById } from '@shared/aiPresets'

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>

export interface ProviderContext {
  settings: AiSettings
  textKey: string | null
  imageKey: string | null
  fetch: FetchFn
  /** Tempo máximo de cada chamada (ms). */
  timeoutMs?: number
  /** Só nos testes: encurta a espera do limite gratuito. */
  waitScale?: number
  /** Reinicia o gerador de imagem do PC (Forge) — quando ele fica no modo lento. */
  restartImage?: () => Promise<void>
}

const TEXT_LABEL = { none: 'Nenhum', 'openai-compat': 'Compatível com OpenAI' }
const IMAGE_LABEL = { none: 'Nenhum', 'openai-images': 'OpenAI Images', a1111: 'Automatic1111 / Forge (local)', pollinations: 'Pollinations', huggingface: 'Hugging Face FLUX' }

/** Serviço pronto (preset) que ainda corresponde ao endereço configurado. */
const presetOf = (id: string | undefined, baseUrl: string) => {
  const p = presetById(id)
  return p && p.baseUrl.replace(/\/+$/, '') === baseUrl.replace(/\/+$/, '') ? p : undefined
}

export function textIsPaid(s: AiSettings): boolean {
  if (s.text.provider !== 'openai-compat') return false
  const p = presetOf(s.text.preset, s.text.baseUrl)
  return p ? !p.free : !isLocalUrl(s.text.baseUrl)
}
export function imageIsPaid(s: AiSettings): boolean {
  // Hugging Face: as imagens gastam créditos pré-pagos da conta (a conta grátis não tem créditos para isso)
  if (s.image.provider === 'huggingface') return true
  if (s.image.provider === 'pollinations' || s.image.provider === 'a1111') return false
  return s.image.provider === 'openai-images' && !isLocalUrl(s.image.baseUrl)
}

export function aiStatus(ctx: Omit<ProviderContext, 'fetch'>): AiStatus {
  const { settings: s } = ctx
  const t = s.text
  const i = s.image
  const tp = presetOf(t.preset, t.baseUrl)
  const textReason =
    t.provider === 'none'
      ? 'Nenhum serviço de texto configurado (Configurações → IA).'
      : !t.model
        ? 'Escolha o modelo de texto em Configurações (botão "Atualizar lista").'
        : (tp?.needsKey || textIsPaid(s)) && !ctx.textKey
          ? `Falta a chave do serviço de texto${tp?.keyUrl ? ' (é grátis: botão "Pegar chave grátis")' : ''}.`
          : undefined
  const imageReason =
    i.provider === 'none'
      ? 'Nenhum provedor de imagem configurado (Configurações → IA).'
      : i.provider === 'openai-images' && !i.model
        ? 'Informe o modelo de imagem em Configurações.'
        : (imageIsPaid(s) || i.provider === 'huggingface') && !ctx.imageKey
          ? i.provider === 'huggingface'
            ? 'Falta a chave do Hugging Face (é grátis: botão "Pegar chave grátis").'
            : 'Falta a chave do provedor de imagem.'
          : undefined
  return {
    text: { ready: !textReason, paid: textIsPaid(s), label: TEXT_LABEL[t.provider], reason: textReason },
    image: { ready: !imageReason, paid: imageIsPaid(s), inpaint: i.provider === 'a1111' || i.provider === 'openai-images', label: IMAGE_LABEL[i.provider], reason: imageReason }
  }
}

/** Custo estimado antes de uma chamada. Sem preço informado, o valor fica desconhecido (nunca inventado). */
export function estimateCost(s: AiSettings, kind: 'text' | 'image', count: number): CostEstimate {
  if (kind === 'image') {
    if (!imageIsPaid(s)) return { paid: false, usd: 0, note: 'Provedor local: sem custo.' }
    const p = s.image.pricePerImageUsd ?? (s.image.provider === 'huggingface' ? HF_PRICE : null)
    if (s.image.pricePerImageUsd === null && p !== null)
      return { paid: true, usd: +(p * count).toFixed(4), note: `${count} imagem(ns) × ~US$ ${p} (preço aproximado do FLUX schnell no Hugging Face; confira na sua conta).` }
    return p === null
      ? { paid: true, usd: null, note: 'Serviço pago. Informe o preço por imagem da sua conta em Configurações para ver a estimativa.' }
      : { paid: true, usd: +(p * count).toFixed(4), note: `${count} imagem(ns) × US$ ${p} (preço informado por você).` }
  }
  if (!textIsPaid(s)) return { paid: false, usd: 0, note: 'Provedor local: sem custo.' }
  const p = s.text.pricePer1kTokensUsd
  return p === null
    ? { paid: true, usd: null, note: 'Serviço pago. Informe o preço por 1000 tokens em Configurações para ver a estimativa.' }
    : { paid: true, usd: +((p * count) / 1000).toFixed(4), note: `~${count} tokens × US$ ${p}/1000 (preço informado por você).` }
}

/** Preço aproximado de uma imagem FLUX.1-schnell (~0,5 megapixel) no Hugging Face, em dólares. */
const HF_PRICE = 0.003

/** Espera (em ms) pedida pelo serviço quando o limite gratuito é atingido; null = não esperar. */
export function retryAfterMs(res: Response): number | null {
  // 402/429: limite do plano grátis; 503: serviço cheio ou modelo carregando ("tente em 10 s")
  if (res.status !== 402 && res.status !== 429 && res.status !== 503) return null
  // 402 do Hugging Face é falta de créditos, não limite por tempo: esperar não adianta
  if (res.status === 402 && /huggingface\.co/.test(res.url)) return null
  const h = res.headers.get('retry-after')
  const s = h ? Number(h) : NaN
  return Number.isFinite(s) && s >= 0 && s <= 90 ? s * 1000 : res.status === 503 ? 12_000 : 46_000
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function call(ctx: ProviderContext, url: string, init: RequestInit, tries = 0): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ctx.timeoutMs ?? 180_000)
  try {
    const res = await ctx.fetch(url, { ...init, signal: ctrl.signal })
    // limite do plano grátis (402/429): espera e tenta uma vez; serviço cheio (503): até 3 vezes
    const wait = tries >= (res.status === 503 ? 3 : 1) ? null : retryAfterMs(res)
    if (wait !== null) {
      // Limite do plano grátis: espera o tempo pedido pelo serviço e tenta mais uma vez.
      clearTimeout(timer)
      await sleep(ctx.waitScale !== undefined ? wait * ctx.waitScale : wait)
      return call(ctx, url, init, tries + 1)
    }
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 300)
      if (res.status === 402 && /pre-paid credits|included credits/i.test(body))
        throw new Error('O provedor respondeu com erro 402: o Hugging Face pede créditos pré-pagos para gerar imagens (a conta grátis não tem créditos para isso).')
      throw new Error(`O provedor respondeu com erro ${res.status}${body ? `: ${body}` : ''}`)
    }
    return res
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('O provedor demorou demais para responder.')
    if ((e as Error).message.startsWith('O provedor')) throw e
    throw new Error(`Não foi possível falar com o provedor (${new URL(url).host}): ${(e as Error).message}`)
  } finally {
    clearTimeout(timer)
  }
}

const auth = (key: string | null): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {})

function requireReady(ctx: ProviderContext, kind: 'text' | 'image'): void {
  const st = aiStatus(ctx)[kind]
  if (!st.ready) throw new Error(st.reason)
}

// ---------------- texto ----------------

/**
 * Ollama com modelos que "pensam" (qwen3, deepseek-r1…): o raciocínio escrito deixa a resposta
 * ~8× mais lenta e não é usado pela Forja. Desliga só no Ollama (porta 11434).
 */
/**
 * Endereço do Hugging Face. O FLUX.1-schnell saiu do "hf-inference" (erro 410) e hoje roda pelo
 * parceiro fal; configurações antigas são levadas para o endereço novo.
 */
export function hfRoute(baseUrl: string, model: string): { url: string; fal: boolean } {
  const base = (baseUrl || '').replace(/\/+$/, '')
  if (!base || (/\/hf-inference$/.test(base) && (!model || model === 'black-forest-labs/FLUX.1-schnell'))) return { url: 'https://router.huggingface.co/fal-ai/fal-ai/flux/schnell', fal: true }
  if (/\/fal-ai$/.test(base)) return { url: `${base}/${model || 'fal-ai/flux/schnell'}`, fal: true }
  return { url: `${base}/models/${model}`, fal: false }
}

/**
 * Ollama no mesmo PC que o Forge: tira o modelo de texto da memória antes de desenhar. Placas de 4 GB
 * (e 16 GB de RAM) não comportam os dois juntos — o Forge fecha sozinho no meio do desenho.
 */
export async function freeLocalText(ctx: ProviderContext): Promise<void> {
  const t = ctx.settings.text
  if (ctx.settings.image.provider !== 'a1111' || !/\/\/(127\.0\.0\.1|localhost):11434(\/|$)/.test(t.baseUrl) || !t.model) return
  const root = t.baseUrl.replace(/\/v1\/?$/, '')
  // descarrega TODOS os modelos que o Ollama tem na placa (o time de IAs pode ter usado outro além do
  // configurado) e espera a placa ficar livre — com o texto ocupando 2+ GB, o gerador de imagem dava erro 500
  const loaded = async (): Promise<string[]> => {
    try {
      const r = await ctx.fetch(`${root}/api/ps`, { method: 'GET' })
      const d = (await r.json()) as { models?: { name?: string; model?: string }[] }
      return (d.models ?? []).map((m) => m.model || m.name || '').filter(Boolean)
    } catch {
      return []
    }
  }
  try {
    const names = new Set([t.model, ...(await loaded())])
    for (const m of names) await ctx.fetch(`${root}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m, keep_alive: 0 }) }).catch(() => null)
    for (let i = 0; i < 20 && (await loaded()).length; i++) await new Promise((r) => setTimeout(r, 300))
  } catch {
    // sem Ollama aberto não há o que liberar
  }
}

/**
 * Teto da resposta da IA de texto. Sem ele, o Ollama em modo JSON às vezes fica gerando espaços para sempre
 * (mesmo depois da Forja desistir de esperar) e segura a placa de vídeo: a imagem seguinte levava 30 min.
 */
export const MAX_TEXT_TOKENS = 3000

export function noThinking(baseUrl: string): Record<string, string> {
  return /:11434(\/|$)/.test(baseUrl) ? { reasoning_effort: 'none' } : {}
}

export async function chat(ctx: ProviderContext, messages: AiChatMessage[], json: boolean): Promise<string> {
  requireReady(ctx, 'text')
  const t = ctx.settings.text
  const send = (withJson: boolean) =>
    // IA de texto do PC: divide a placa com o gerador de imagem — até 5 min (o padrão de 3 parava a criação)
    call(isLocalUrl(t.baseUrl) && ctx.timeoutMs === undefined ? { ...ctx, timeoutMs: 300_000 } : ctx, `${t.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth(ctx.textKey) },
      body: JSON.stringify({ model: t.model, messages, ...(withJson ? { response_format: { type: 'json_object' } } : {}), temperature: 0.8, max_tokens: MAX_TEXT_TOKENS, ...noThinking(t.baseUrl) })
    })
  let res: Response
  try {
    res = await send(json)
  } catch (e) {
    // Alguns serviços gratuitos não aceitam o "modo JSON": tenta de novo sem ele (a Forja lê o JSON do texto).
    if (!json || !/erro 4\d\d/.test((e as Error).message)) throw e
    res = await send(false)
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  const content = data.choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) throw new Error('O provedor de texto não devolveu resposta.')
  return content
}

// ---------------- imagem ----------------

const b64ToBytes = (b: string): Uint8Array => new Uint8Array(Buffer.from(b, 'base64'))
const isPng = (b: Uint8Array): boolean => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
const isJpeg = (b: Uint8Array): boolean => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
const isImage = (b: Uint8Array): boolean => isPng(b) || isJpeg(b)

/** Tamanho aceito pelo provedor (lado do quadrado). */
export function providerSize(s: AiSettings, wanted: number): number {
  if (s.image.provider === 'openai-images') return 1024
  if (s.image.provider === 'pollinations') return 768 // limite documentado: até 768×768 de área
  if (s.image.provider === 'huggingface') return 1024
  // Automatic1111: múltiplo de 64, até 1024 (placas com pouca memória costumam aguentar 512–768).
  return Math.max(256, Math.min(1024, Math.round(wanted / 64) * 64))
}

/** Nome do modelo ControlNet instalado no gerador do PC para o tipo pedido (ex.: 'depth'), ou null. */
async function controlNetModel(ctx: ProviderContext, kind: string): Promise<string | null> {
  try {
    const res = await call(ctx, `${ctx.settings.image.baseUrl}/controlnet/model_list`, { method: 'GET' })
    const list = ((await res.json()) as { model_list?: string[] }).model_list ?? []
    return list.find((m) => m !== 'None' && m.toLowerCase().includes(kind) && /xl/i.test(m)) ?? null
  } catch {
    return null
  }
}

export async function generateImage(ctx: ProviderContext, prompt: string, size: number, seamless: boolean, aspect = 1, avoid = '', sketch?: { image: Uint8Array; depth?: Uint8Array; denoise: number }): Promise<Uint8Array> {
  requireReady(ctx, 'image')
  const i = ctx.settings.image
  const px = providerSize(ctx.settings, size)
  // imagem larga (arma vista de lado) ou em pé (carregador): mesma área do quadrado, na proporção pedida
  const a = Math.max(0.25, Math.min(4, aspect))
  const wpx = a < 1 ? Math.round(px / Math.sqrt(a) / 64) * 64 : a > 1 ? Math.max(256, Math.round(px / Math.sqrt(a) / 64) * 64) : px
  const hpx = a < 1 ? Math.max(256, Math.round((wpx * a) / 64) * 64) : a > 1 ? Math.round((wpx * a) / 64) * 64 : px
  let out: Uint8Array
  if (i.provider === 'pollinations') {
    const seed = Math.floor(Math.random() * 1e9)
    const q = new URLSearchParams({ width: String(wpx), height: String(hpx), seed: String(seed), safe: 'true', nologo: 'true' })
    const text = seamless ? `${prompt}. Seamless tileable texture, edges wrap perfectly.` : prompt
    const res = await call(ctx, `${i.baseUrl}/prompt/${encodeURIComponent(text.slice(0, 1500))}?${q}`, { method: 'GET' })
    out = new Uint8Array(await res.arrayBuffer())
  } else if (i.provider === 'huggingface') {
    const hf = hfRoute(i.baseUrl, i.model)
    const width = Math.round(wpx / 16) * 16
    const height = Math.round(hpx / 16) * 16
    if (hf.fal) {
      // FLUX.1-schnell pelo Hugging Face (parceiro fal): usa os créditos mensais grátis da conta
      const res = await call(ctx, hf.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth(ctx.imageKey) },
        body: JSON.stringify({ prompt, image_size: { width, height }, num_inference_steps: 4, num_images: 1, sync_mode: true, enable_safety_checker: true })
      })
      const data = (await res.json()) as { images?: { url?: string }[] }
      const url = data.images?.[0]?.url ?? ''
      if (url.startsWith('data:')) out = b64ToBytes(url.slice(url.indexOf(',') + 1))
      else if (/^https:\/\//.test(url)) out = new Uint8Array(await (await call(ctx, url, {})).arrayBuffer())
      else throw new Error('O Hugging Face não devolveu a imagem.')
    } else {
      // Hugging Face Inference direto: devolve os bytes da imagem
      const res = await call(ctx, hf.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'image/png', ...auth(ctx.imageKey) },
        body: JSON.stringify({ inputs: prompt, parameters: { width, height } })
      })
      out = new Uint8Array(await res.arrayBuffer())
    }
  } else if (i.provider === 'openai-images') {
    const res = await call(ctx, `${i.baseUrl}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth(ctx.imageKey) },
      body: JSON.stringify({ model: i.model, prompt: seamless ? `${prompt}\nSeamless tileable texture: edges must wrap perfectly.` : prompt, size: `${px}x${px}`, n: 1 })
    })
    const data = (await res.json()) as { data?: { b64_json?: string }[] }
    const b = data.data?.[0]?.b64_json
    if (!b) throw new Error('O provedor de imagem não devolveu a imagem.')
    out = b64ToBytes(b)
  } else {
    // gerador no PC (Forge/A1111): a primeira imagem carrega o modelo e placas de 4 GB levam alguns minutos
    await freeLocalText(ctx)
    const base = { prompt, negative_prompt: avoid.trim() ? `${avoid.trim()}, ${NEGATIVE}` : NEGATIVE, width: wpx, height: hpx, steps: 25, cfg_scale: 7, tiling: seamless, ...(i.model ? { override_settings: { sd_model_checkpoint: i.model } } : {}) }
    // com esboço: termina a pintura a partir dele (as posições ficam), com o guia de profundidade se houver
    const depthModel = sketch?.depth ? await controlNetModel(ctx, 'depth') : null
    const body = sketch
      ? {
          ...base,
          init_images: [Buffer.from(sketch.image).toString('base64')],
          denoising_strength: sketch.denoise,
          ...(depthModel && sketch.depth
            ? { alwayson_scripts: { controlnet: { args: [{ enabled: true, image: Buffer.from(sketch.depth).toString('base64'), module: 'None', model: depthModel, weight: 0.7, guidance_start: 0, guidance_end: 0.8, resize_mode: 'Crop and Resize', control_mode: 'Balanced', pixel_perfect: false }] } } }
            : {})
        }
      : base
    let sent: Promise<Response>
    const send = () =>
      call({ ...ctx, timeoutMs: Math.max(ctx.timeoutMs ?? 0, 600_000) }, `${i.baseUrl}/sdapi/v1/${sketch ? 'img2img' : 'txt2img'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    // VIGIA de lentidão: se o Forge abriu com a placa ocupada ele fica no "modo lento" (roda quase tudo no
    // processador: uma imagem levava 6+ min em vez de ~1). Se depois de 1 min a previsão passar de 5 min,
    // interrompe, reinicia o gerador do zero (com a placa livre) e desenha de novo.
    if (ctx.restartImage) {
      let slow = false
      const first = send()
      const watch = (async () => {
        await new Promise((r) => setTimeout(r, 60_000))
        for (let k = 0; k < 6; k++) {
          const p = (await call({ ...ctx, timeoutMs: 8_000 }, `${i.baseUrl}/sdapi/v1/progress?skip_current_image=true`, { method: 'GET' })
            .then((r) => r.json())
            .catch(() => null)) as { eta_relative?: number; progress?: number } | null
          if (!p || (p.progress ?? 0) <= 0) return
          if ((p.eta_relative ?? 0) > 300) {
            slow = true
            await call({ ...ctx, timeoutMs: 8_000 }, `${i.baseUrl}/sdapi/v1/interrupt`, { method: 'POST' }).catch(() => null)
            return
          }
          await new Promise((r) => setTimeout(r, 15_000))
        }
      })()
      const res0 = await first.catch((e: unknown) => e)
      await Promise.race([watch, new Promise((r) => setTimeout(r, 1_000))])
      if (slow) {
        await freeLocalText(ctx)
        await ctx.restartImage()
        const until = Date.now() + 300_000
        for (;;) {
          const up = await call({ ...ctx, timeoutMs: 5_000 }, `${i.baseUrl}/sdapi/v1/options`, { method: 'GET' })
            .then(() => true)
            .catch(() => false)
          if (up || Date.now() > until) break
          await new Promise((r) => setTimeout(r, 3_000))
        }
        sent = send()
      } else sent = res0 instanceof Error ? Promise.reject(res0) : Promise.resolve(res0 as Response)
    } else sent = send()
    // gerador fora do ar (caiu e a Forja está reabrindo) ou erro do servidor (quase sempre falta de memória na
    // placa): libera o texto, ESPERA o gerador voltar (até 4 min) e tenta de novo — antes a skin saía sem arte
    const res = await sent.catch(async (e: unknown) => {
      const msg = String(e)
      if (!/\b5\d\d\b|ERR_CONNECTION_REFUSED|ECONNREFUSED|ECONNRESET|socket hang up|fetch failed|não foi possível falar/i.test(msg)) throw e
      await freeLocalText(ctx)
      const until = Date.now() + 240_000
      for (;;) {
        const up = await call({ ...ctx, timeoutMs: 5_000 }, `${i.baseUrl}/sdapi/v1/options`, { method: 'GET' })
          .then(() => true)
          .catch(() => false)
        if (up || Date.now() > until) break
        await new Promise((r) => setTimeout(r, 3_000))
      }
      return send()
    })
    const data = (await res.json()) as { images?: string[] }
    const b = data.images?.[0]
    if (!b) throw new Error('O Automatic1111 não devolveu a imagem.')
    out = b64ToBytes(b.replace(/^data:image\/png;base64,/, ''))
  }
  if (!isImage(out)) throw new Error('O serviço de imagem não devolveu uma imagem (PNG/JPEG).')
  return out
}

/**
 * Retoque por IA: `mask` é um PNG em que o branco marca a área a refazer. A interface só aplica o
 * resultado dentro da seleção (a garantia "nada fora da seleção muda" continua valendo).
 */
export async function inpaint(ctx: ProviderContext, image: Uint8Array, mask: Uint8Array, prompt: string, size: number, maskForOpenAi?: Uint8Array, opts?: { width: number; height: number; denoise: number; fill: number; avoid: string }): Promise<Uint8Array> {
  requireReady(ctx, 'image')
  if (!isPng(image) || !isPng(mask)) throw new Error('Imagem ou máscara inválida (precisa ser PNG).')
  const i = ctx.settings.image
  if (i.provider === 'pollinations' || i.provider === 'huggingface') throw new Error('Este serviço não faz retoque por máscara. Use "Gerar e preencher" ou o Automatic1111 local.')
  // continuar uma imagem (tamanho livre, desenho novo na área): só no gerador do PC (grátis)
  if (opts && i.provider !== 'a1111') throw new Error('Continuar a imagem só funciona com o gerador do PC (Forge/Automatic1111).')
  const px = providerSize(ctx.settings, size)
  let out: Uint8Array
  if (i.provider === 'openai-images') {
    // A OpenAI espera a máscara com transparência onde deve editar.
    const form = new FormData()
    form.append('model', i.model)
    form.append('prompt', prompt)
    form.append('size', `${px}x${px}`)
    form.append('image', new Blob([image as BlobPart], { type: 'image/png' }), 'image.png')
    form.append('mask', new Blob([(maskForOpenAi ?? mask) as BlobPart], { type: 'image/png' }), 'mask.png')
    const res = await call(ctx, `${i.baseUrl}/images/edits`, { method: 'POST', headers: { ...auth(ctx.imageKey) }, body: form })
    const data = (await res.json()) as { data?: { b64_json?: string }[] }
    const b = data.data?.[0]?.b64_json
    if (!b) throw new Error('O provedor de imagem não devolveu a imagem.')
    out = b64ToBytes(b)
  } else {
    await freeLocalText(ctx)
    const res = await call(opts ? { ...ctx, timeoutMs: Math.max(ctx.timeoutMs ?? 0, 600_000) } : ctx, `${i.baseUrl}/sdapi/v1/img2img`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        init_images: [Buffer.from(image).toString('base64')],
        mask: Buffer.from(mask).toString('base64'),
        prompt,
        negative_prompt: opts?.avoid ? `${opts.avoid}, ${NEGATIVE}` : NEGATIVE,
        width: opts?.width ?? px,
        height: opts?.height ?? px,
        steps: 25,
        cfg_scale: 7,
        denoising_strength: opts?.denoise ?? 0.75,
        inpainting_fill: opts?.fill ?? 1,
        inpaint_full_res: false,
        mask_blur: opts ? 24 : 4,
        ...(opts && i.model ? { override_settings: { sd_model_checkpoint: i.model } } : {})
      })
    })
    const data = (await res.json()) as { images?: string[] }
    const b = data.images?.[0]
    if (!b) throw new Error('O Automatic1111 não devolveu a imagem.')
    out = b64ToBytes(b.replace(/^data:image\/png;base64,/, ''))
  }
  if (!isPng(out)) throw new Error('O provedor devolveu um arquivo que não é PNG.')
  return out
}

/** Confere se o provedor responde, sem gerar nada pago. */
export async function testProvider(ctx: ProviderContext, kind: 'text' | 'image'): Promise<{ ok: boolean; message: string }> {
  try {
    requireReady(ctx, kind)
    if (kind === 'text') {
      const t = ctx.settings.text
      const ids = await listModels(ctx, 'text')
      if (ids.length && !ids.includes(t.model)) return { ok: false, message: `O provedor respondeu, mas não tem o modelo "${t.model}". Disponíveis: ${ids.slice(0, 8).join(', ')}` }
      return { ok: true, message: `Provedor de texto respondeu${ids.length ? ` (${ids.length} modelos)` : ''}.` }
    }
    const i = ctx.settings.image
    if (i.provider === 'pollinations') {
      const res = await ctx.fetch(i.baseUrl, { method: 'GET' }).catch((e) => {
        throw new Error(`Não foi possível acessar a Pollinations: ${(e as Error).message}`)
      })
      return { ok: res.status < 500, message: res.status < 500 ? 'Pollinations acessível. Uma imagem leva de 10 a 60 s (e há espera de ~45 s entre imagens no plano grátis).' : `A Pollinations respondeu com erro ${res.status}.` }
    }
    if (i.provider === 'huggingface') {
      const res = await call({ ...ctx, timeoutMs: 15000 }, 'https://huggingface.co/api/whoami-v2', { headers: auth(ctx.imageKey) })
      const who = (await res.json()) as { name?: string }
      return { ok: true, message: `Hugging Face aceitou a chave${who.name ? '' : ''}. Uma imagem FLUX leva de 5 a 30 s.` }
    }
    if (i.provider === 'openai-images') {
      await call({ ...ctx, timeoutMs: 15000 }, `${i.baseUrl}/models`, { headers: auth(ctx.imageKey) })
      return { ok: true, message: 'Provedor de imagem respondeu (a chave foi aceita).' }
    }
    const models = await a1111Models(ctx, i.baseUrl)
    return { ok: true, message: `Automatic1111 respondeu (${models.length} modelo(s): ${models.slice(0, 3).join(', ')}).` }
  } catch (e) {
    return { ok: false, message: (e as Error).message }
  }
}

const NEGATIVE = 'logo, brand, trademark, text, watermark, signature, letters, words, copyrighted character, celebrity, person, face, nsfw, gun, weapon, rifle, frame, border, blurry, low quality'

/** Modelos do serviço configurado (texto: lista do serviço; imagem: modelos do Automatic1111). */
export async function listModels(ctx: ProviderContext, kind: 'text' | 'image'): Promise<string[]> {
  if (kind === 'text') {
    const t = ctx.settings.text
    if (t.provider === 'none') return []
    const preset = presetOf(t.preset, t.baseUrl)
    const url = preset?.modelsUrl ?? `${t.baseUrl}/models`
    const res = await call({ ...ctx, timeoutMs: 15000 }, url, { headers: auth(ctx.textKey) })
    return parseModelList(await res.json(), preset?.id === 'openrouter')
  }
  const i = ctx.settings.image
  if (i.provider !== 'a1111') return []
  return a1111Models(ctx, i.baseUrl)
}

/** Modelos do Automatic1111/Forge. No Forge a lista às vezes dá erro 500: usa o modelo carregado (options). */
async function a1111Models(ctx: ProviderContext, baseUrl: string): Promise<string[]> {
  try {
    const res = await call({ ...ctx, timeoutMs: 15000 }, `${baseUrl}/sdapi/v1/sd-models`, {})
    return parseModelList(((await res.json()) as { title?: string; model_name?: string }[]).map((m) => m.title ?? m.model_name ?? ''))
  } catch (e) {
    const res = await call({ ...ctx, timeoutMs: 15000 }, `${baseUrl}/sdapi/v1/options`, {}).catch(() => null)
    const cur = res ? ((await res.json()) as { sd_model_checkpoint?: string }).sd_model_checkpoint : undefined
    if (cur) return [cur]
    throw e
  }
}

/** Procura serviços de IA abertos neste computador (resposta rápida; nada é instalado). */
export async function detectLocal(fetchFn: FetchFn): Promise<{ preset: string; models: string[] }[]> {
  const probe = async (preset: string, url: string, pick: (j: unknown) => string[]) => {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 1500)
    try {
      const res = await fetchFn(url, { signal: ctrl.signal })
      if (!res.ok) return null
      return { preset, models: pick(await res.json()) }
    } catch {
      return null
    } finally {
      clearTimeout(t)
    }
  }
  const found = await Promise.all([
    probe('ollama', 'http://127.0.0.1:11434/api/tags', (j) => parseModelList(j)),
    probe('lmstudio', 'http://127.0.0.1:1234/v1/models', (j) => parseModelList(j)),
    probe('a1111', 'http://127.0.0.1:7860/sdapi/v1/sd-models', (j) => parseModelList(Array.isArray(j) ? j.map((m) => (m as { title?: string }).title ?? '') : []))
  ])
  return found.filter((x): x is { preset: string; models: string[] } => !!x)
}

// ---------------- time de IAs ----------------

export interface TeamMember {
  label: string
  local: boolean
  ctx: ProviderContext
}

/**
 * Quem trabalha junto: a IA configurada e as grátis que funcionam sem chave — Pollinations e as
 * instaladas no computador (Ollama, LM Studio). Nos testes automáticos não sai para a internet.
 */
export async function teamMembers(ctx: ProviderContext): Promise<TeamMember[]> {
  const out: TeamMember[] = []
  const s = ctx.settings
  const st = aiStatus(ctx)
  const same = (url: string) => s.text.baseUrl.replace(/\/+$/, '') === url.replace(/\/+$/, '')
  if (st.text.ready) out.push({ label: st.text.label, local: isLocalUrl(s.text.baseUrl), ctx })
  if (s.team === false) return out
  const member = (label: string, baseUrl: string, model: string, local: boolean, preset?: string): TeamMember => ({
    label,
    local,
    ctx: { ...ctx, textKey: null, settings: { ...s, text: { provider: 'openai-compat', baseUrl, model, pricePer1kTokensUsd: null, preset } } }
  })
  // FORJA_REAL_TEAM: teste manual escondido com o time de verdade (serviços reais da pessoa)
  if (process.env.FORJA_TEST_HIDDEN && !process.env.FORJA_REAL_TEAM) {
    const extra = process.env.FORJA_TEST_TEAM_BASE
    if (extra && !same(extra)) out.push(member('IA de teste 2', extra, 'modelo-teste-2', true))
    return out
  }
  const pol = presetById('pollinations-text')
  if (pol && !same(pol.baseUrl)) out.push(member(pol.label, pol.baseUrl, pol.model, false, pol.id))
  for (const found of await detectLocal(ctx.fetch)) {
    const p = presetById(found.preset)
    if (!p || p.kind !== 'text' || !found.models.length || same(p.baseUrl)) continue
    out.push(member(p.label, p.baseUrl, found.models[0], true, p.id))
  }
  return out
}

/** Mesmo pedido para todos do time, em paralelo; cada um com o seu tempo máximo. */
export async function chatTeam(ctx: ProviderContext, messages: AiChatMessage[], json: boolean): Promise<{ label: string; content: string | null; error: string | null; ms: number }[]> {
  const members = await teamMembers(ctx)
  if (!members.length) throw new Error(aiStatus(ctx).text.reason ?? 'Nenhuma IA de texto disponível.')
  return Promise.all(
    members.map(async (m) => {
      const t0 = Date.now()
      try {
        // a IA de texto do PC divide a placa com o gerador de imagem e às vezes passa de 2 min: espera até 5
        const content = await chat({ ...m.ctx, timeoutMs: m.ctx.timeoutMs ?? (m.local ? 300_000 : 120_000) }, messages, json)
        return { label: m.label, content, error: null, ms: Date.now() - t0 }
      } catch (e) {
        return { label: m.label, content: null, error: (e as Error).message, ms: Date.now() - t0 }
      }
    })
  )
}

// ---------------- revisão da arte pela IA ----------------

/**
 * A IA de texto revisa uma arte: com visão (quando o serviço aceita imagem) olha a própria imagem;
 * sem visão, revisa pelas medidas que a Forja calculou. Devolve o texto (JSON) da resposta.
 */
export async function reviewArt(ctx: ProviderContext, png: Uint8Array, brief: string): Promise<{ content: string; vision: boolean }> {
  requireReady(ctx, 'text')
  const t = ctx.settings.text
  const sys = 'Você é um revisor de arte de skins de armas do CS2 (Steam Workshop). Avalie a ilustração para virar a arte de uma skin vista de lado. Responda só em JSON: {"score": 0-10, "problems": ["..."], "improvedPrompt": "prompt em inglês para gerar uma versão melhor"}. Seja exigente: tema claro, ponto focal forte, cores vivas, contraste, detalhe rico, sem texto, sem logos, sem marcas.'
  const send = (withImage: boolean) =>
    // IA de texto do PC: divide a placa com o gerador de imagem — até 5 min (o padrão de 3 parava a criação)
    call(isLocalUrl(t.baseUrl) && ctx.timeoutMs === undefined ? { ...ctx, timeoutMs: 300_000 } : ctx, `${t.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth(ctx.textKey) },
      body: JSON.stringify({
        model: t.model,
        temperature: 0.4,
        max_tokens: MAX_TEXT_TOKENS,
        ...noThinking(t.baseUrl),
        messages: [
          { role: 'system', content: sys },
          {
            role: 'user',
            content: withImage
              ? [
                  { type: 'text', text: brief },
                  { type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.from(png).toString('base64')}` } }
                ]
              : `${brief}\n(Sem acesso à imagem: avalie pelas medidas acima.)`
          }
        ]
      })
    })
  let vision = true
  let res: Response
  try {
    res = await send(true)
  } catch {
    vision = false
    res = await send(false)
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  const content = data.choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) throw new Error('A IA não devolveu a revisão.')
  return { content, vision }
}
