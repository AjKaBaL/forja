import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { aiStatus, chat, estimateCost, generateImage, hfRoute, inpaint, noThinking, providerSize, testProvider, type ProviderContext } from '../src/main/ai/providers'
import { DEFAULT_SETTINGS, isLocalUrl, mergeSettings, SecretStore } from '../src/main/settings'
import { queryWorkshop, workshopDetails, workshopId, fetchPreview } from '../src/main/steam/workshop'
import { compareVersions, downloadRelease, listReleases } from '../src/main/updates'
import { ForjaDb } from '../src/main/db'
import { DocumentStore } from '../src/main/documents'
import { newDocMeta } from '../src/shared/document'
import { conceptMessages, forbiddenContent, parseAssistant, parseConcept, texturePrompt } from '../src/shared/ai'
import { colorHistogram, dHash, extractPalette, fingerprint, imageStats, makeSeamless, seamScore, similarity, type Rgba } from '../src/shared/imaging/analysis'
import type { AiSettings } from '../src/shared/types'

const tmp = mkdtempSync(join(tmpdir(), 'forja-stages-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const PNG1 = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
const b64 = Buffer.from(PNG1).toString('base64')

/** fetch falso: registra as chamadas e responde conforme a rota. */
function fakeFetch(routes: Record<string, (init?: RequestInit) => unknown | Response>) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fn = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init })
    const key = Object.keys(routes).find((k) => url.includes(k))
    if (!key) return new Response('não encontrado', { status: 404 })
    const r = routes[key](init)
    return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { fn, calls }
}

const ai = (patch: Partial<AiSettings['text']> = {}, img: Partial<AiSettings['image']> = {}): AiSettings => ({
  text: { ...DEFAULT_SETTINGS.ai.text, provider: 'openai-compat', model: 'llama3', ...patch },
  image: { ...DEFAULT_SETTINGS.ai.image, provider: 'a1111', ...img }
})

describe('configurações e cofre de chaves', () => {
  it('valida endereços, preços e repositório', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, { ai: { ...DEFAULT_SETTINGS.ai, text: { ...DEFAULT_SETTINGS.ai.text, provider: 'openai-compat', baseUrl: 'https://api.openai.com/v1/', model: 'x' } }, updatesRepo: 'AjKaBaL/forja' })
    expect(s.ai.text.baseUrl).toBe('https://api.openai.com/v1')
    expect(s.updatesRepo).toBe('AjKaBaL/forja')
    expect(() => mergeSettings(DEFAULT_SETTINGS, { ai: { ...DEFAULT_SETTINGS.ai, text: { ...DEFAULT_SETTINGS.ai.text, baseUrl: 'file:///c:/x' } } })).toThrow(/Endereço/)
    expect(() => mergeSettings(DEFAULT_SETTINGS, { ai: { ...DEFAULT_SETTINGS.ai, image: { ...DEFAULT_SETTINGS.ai.image, pricePerImageUsd: -1 } } })).toThrow(/Preço/)
    expect(() => mergeSettings(DEFAULT_SETTINGS, { updatesRepo: 'não é repo' })).toThrow(/Repositório/)
    expect(isLocalUrl('http://127.0.0.1:11434/v1')).toBe(true)
    expect(isLocalUrl('https://api.openai.com/v1')).toBe(false)
  })

  it('guarda a chave cifrada e nunca em texto puro', () => {
    const cipher = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)), decryptString: (b: Buffer) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString() }
    const file = join(tmp, 'secrets.json')
    const store = new SecretStore(file, cipher)
    store.set('ai.text', 'sk-segredo-123')
    expect(readFileSync(file, 'utf8')).not.toContain('sk-segredo-123')
    expect(store.get('ai.text')).toBe('sk-segredo-123')
    expect(store.status()).toEqual({ 'ai.text': true, 'ai.image': false, 'steam.webapi': false })
    store.set('ai.text', null)
    expect(store.get('ai.text')).toBeNull()
    const noVault = new SecretStore(join(tmp, 's2.json'), { ...cipher, isEncryptionAvailable: () => false })
    expect(() => noVault.set('ai.image', 'x')).toThrow(/cofre/)
  })
})

describe('provedores de IA', () => {
  it('status explica o que falta e marca o que é pago', () => {
    expect(aiStatus({ settings: DEFAULT_SETTINGS.ai, textKey: null, imageKey: null }).text.reason).toMatch(/Nenhum serviço/)
    const paid = aiStatus({ settings: ai({ baseUrl: 'https://api.openai.com/v1' }, { provider: 'openai-images', baseUrl: 'https://api.openai.com/v1', model: '' }), textKey: null, imageKey: null })
    expect(paid.text).toMatchObject({ ready: false, paid: true })
    expect(paid.text.reason).toMatch(/chave/)
    expect(paid.image.reason).toMatch(/modelo/)
    expect(aiStatus({ settings: ai(), textKey: null, imageKey: null })).toMatchObject({ text: { ready: true, paid: false }, image: { ready: true, paid: false, inpaint: true } })
  })

  it('custo: local é grátis; pago sem preço informado fica desconhecido (nunca inventado)', () => {
    expect(estimateCost(ai(), 'image', 3)).toMatchObject({ paid: false, usd: 0 })
    const s = ai({}, { provider: 'openai-images', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1' })
    expect(estimateCost(s, 'image', 2)).toMatchObject({ paid: true, usd: null })
    expect(estimateCost({ ...s, image: { ...s.image, pricePerImageUsd: 0.04 } }, 'image', 2)).toMatchObject({ paid: true, usd: 0.08 })
  })

  it('texto pelo formato compatível com OpenAI (Ollama/LM Studio/OpenAI)', async () => {
    const f = fakeFetch({ '/chat/completions': () => ({ choices: [{ message: { content: '{"ok":true}' } }] }), '/models': () => ({ data: [{ id: 'llama3' }] }) })
    const ctx: ProviderContext = { settings: ai(), textKey: null, imageKey: null, fetch: f.fn }
    expect(await chat(ctx, [{ role: 'user', content: 'oi' }], true)).toBe('{"ok":true}')
    const body = JSON.parse(String(f.calls[0].init?.body))
    expect(body).toMatchObject({ model: 'llama3', response_format: { type: 'json_object' } })
    expect((f.calls[0].init?.headers as Record<string, string>).Authorization).toBeUndefined() // local: sem chave
    expect(await testProvider(ctx, 'text')).toMatchObject({ ok: true })
    const bad = await testProvider({ ...ctx, settings: ai({ model: 'outro' }) }, 'text')
    expect(bad.message).toMatch(/não tem o modelo/)
  })

  it('imagem e retoque com máscara no Automatic1111 (tiling para padrão sem emenda)', async () => {
    const f = fakeFetch({ '/sdapi/v1/txt2img': () => ({ images: [b64] }), '/sdapi/v1/img2img': () => ({ images: [b64] }) })
    const ctx: ProviderContext = { settings: ai(), textKey: null, imageKey: null, fetch: f.fn }
    expect(await generateImage(ctx, 'padrão', 2048, true)).toEqual(PNG1)
    const sd = () => f.calls.filter((c) => c.url.includes('/sdapi/'))
    // Ollama no mesmo PC: o modelo de texto sai da memória antes de cada desenho (placas de 4 GB)
    // (confere o que está carregado e descarrega com keep_alive 0, ANTES do primeiro desenho)
    const unload = f.calls.findIndex((c) => c.url.includes(':11434/api/generate'))
    expect(unload).toBeGreaterThanOrEqual(0)
    expect(unload).toBeLessThan(f.calls.findIndex((c) => c.url.includes('/sdapi/')))
    expect(JSON.parse(String(f.calls[unload].init?.body))).toMatchObject({ keep_alive: 0 })
    expect(JSON.parse(String(sd()[0].init?.body))).toMatchObject({ tiling: true, width: 1024, height: 1024 })
    expect(await inpaint(ctx, PNG1, PNG1, 'arrume', 512)).toEqual(PNG1)
    const body = JSON.parse(String(sd()[1].init?.body))
    expect(body.mask).toBe(b64)
    expect(providerSize(ai(), 700)).toBe(704)
  })

  it('Hugging Face FLUX (parceiro fal): chave no cabeçalho, imagem larga, configuração antiga migrada', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ images: [{ url: `data:image/png;base64,${Buffer.from(PNG1).toString('base64')}` }] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as ProviderContext['fetch']
    // configuração salva antes da mudança do Hugging Face (hf-inference respondia 410)
    const ctx: ProviderContext = { settings: ai({}, { provider: 'huggingface', baseUrl: 'https://router.huggingface.co/hf-inference', model: 'black-forest-labs/FLUX.1-schnell' }), textKey: null, imageKey: 'hf_x', fetch: fn }
    expect(aiStatus({ ...ctx, imageKey: null }).image.ready).toBe(false)
    expect(await generateImage(ctx, 'rosa encantada', 1024, false, 0.4)).toEqual(PNG1)
    expect(calls[0].url).toBe('https://router.huggingface.co/fal-ai/fal-ai/flux/schnell')
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer hf_x')
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.image_size.width).toBeGreaterThan(body.image_size.height)
    expect(hfRoute('https://router.huggingface.co/fal-ai', 'fal-ai/flux/schnell')).toEqual({ url: 'https://router.huggingface.co/fal-ai/fal-ai/flux/schnell', fal: true })
    expect(hfRoute('https://router.huggingface.co/hf-inference', 'stabilityai/stable-diffusion-3-medium-diffusers').fal).toBe(false)
  })

  it('OpenAI Images: chave no cabeçalho, máscara em multipart', async () => {
    const f = fakeFetch({ '/images/generations': () => ({ data: [{ b64_json: b64 }] }), '/images/edits': () => ({ data: [{ b64_json: b64 }] }) })
    const ctx: ProviderContext = { settings: ai({}, { provider: 'openai-images', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1' }), textKey: null, imageKey: 'sk-x', fetch: f.fn }
    await generateImage(ctx, 'p', 1024, false)
    expect((f.calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-x')
    await inpaint(ctx, PNG1, PNG1, 'p', 1024)
    expect(f.calls[1].init?.body).toBeInstanceOf(FormData)
  })

  it('erros do provedor viram mensagens claras; resposta que não é PNG é recusada', async () => {
    const f = fakeFetch({ '/chat/completions': () => new Response('quota', { status: 429, headers: { 'retry-after': '1' } }), '/sdapi/v1/txt2img': () => ({ images: [Buffer.from('not png').toString('base64')] }) })
    const ctx: ProviderContext = { settings: ai(), textKey: null, imageKey: null, fetch: f.fn, waitScale: 0 }
    // limite do plano grátis: espera e tenta UMA vez de novo; se continuar, explica o erro
    await expect(chat(ctx, [{ role: 'user', content: 'x' }], false)).rejects.toThrow(/erro 429/)
    expect(f.calls.filter((c) => c.url.includes('/chat/completions'))).toHaveLength(2)
    await expect(generateImage(ctx, 'x', 512, false)).rejects.toThrow(/não devolveu uma imagem/)
    await expect(chat({ ...ctx, settings: DEFAULT_SETTINGS.ai }, [], false)).rejects.toThrow(/Nenhum serviço/)
  })

  it('Ollama: desliga o raciocínio escrito (modelos que pensam ficam ~8× mais lentos)', () => {
    expect(noThinking('http://127.0.0.1:11434/v1')).toEqual({ reasoning_effort: 'none' })
    expect(noThinking('https://text.pollinations.ai/openai')).toEqual({})
  })

  it('serviço cheio (503, "tente em 10 s"): espera e tenta de novo até 3 vezes', async () => {
    let n = 0
    const f = fakeFetch({ '/chat/completions': () => (++n < 3 ? new Response('cheio', { status: 503 }) : { choices: [{ message: { content: 'ok' } }] }) })
    const ctx: ProviderContext = { settings: ai(), textKey: null, imageKey: null, fetch: f.fn, waitScale: 0 }
    await chat(ctx, [{ role: 'user', content: 'x' }], false)
    expect(n).toBe(3)
    n = -10
    await expect(chat(ctx, [{ role: 'user', content: 'x' }], false)).rejects.toThrow(/erro 503/)
  })
})

describe('Conceito IA e assistente', () => {
  it('monta o pedido com as regras e lê a resposta com segurança', () => {
    const msgs = conceptMessages({ weapon: 'AK-47', themes: ['Futurista', 'Oriental'], customTheme: '', palette: ['#112233'], finishStyle: 'Custom Paint Job', intensity: 3, detail: 2, artStyle: 'flat', kind: 'padrao', complexity: 2, seamless: true })
    expect(msgs[0].content).toMatch(/logos/)
    expect(msgs[1].content).toMatch(/Futurista \+ Oriental/)
    const c = parseConcept('```json\n{"title":"Maré","description":"Ondas.","palettes":[{"name":"A","colors":["#112233","nao-cor"]}],"elements":["ondas"],"texturePrompt":"waves","variations":["v1"]}\n```')
    expect(c.palettes[0].colors).toEqual(['#112233'])
    expect(texturePrompt(c, ['#112233'], true)).toMatch(/no logo.*Seamless/s)
    expect(() => parseConcept('{"title":"x"}')).toThrow(/incompleta/)
    // pedidos por peça (em inglês) para a ilustração de cada parte da arma
    const pc = parseConcept('{"title":"C","description":"d","palettes":[],"elements":[],"texturePrompt":"t","variations":[],"partPrompts":{"body":"castle","magazine":"fairies","stock":"forest","handguard":"roses"}}')
    expect(pc.partPrompts).toEqual({ body: 'castle', magazine: 'fairies', stock: 'forest', handguard: 'roses' })
    expect(forbiddenContent('uma skin com logo da Nike')).toBe('Nike')
    expect(forbiddenContent('padrão geométrico azul')).toBeNull()
  })

  it('assistente só propõe ações (alfinete/seleção) dentro da textura', () => {
    const r = parseAssistant('{"reply":"Veja","actions":[{"type":"pin","x":5000,"y":10,"text":"pequeno"},{"type":"select","x":10,"y":10,"w":9999,"h":20,"label":"faixa"},{"type":"delete"}]}', 2048, 2048)
    expect(r.actions).toEqual([
      { type: 'pin', x: 2047, y: 10, text: 'pequeno' },
      { type: 'select', x: 10, y: 10, w: 2038, h: 20, label: 'faixa' }
    ])
    expect(parseAssistant('texto solto', 10, 10)).toEqual({ reply: 'texto solto', actions: [] })
  })
})

describe('análises de imagem', () => {
  const make = (w: number, h: number, f: (x: number, y: number) => [number, number, number]): Rgba => {
    const d = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...f(x, y), 255], (y * w + x) * 4)
    return { width: w, height: h, data: d }
  }
  it('paleta, contraste e complexidade', () => {
    const half = make(64, 64, (x) => (x < 32 ? [255, 0, 0] : [0, 0, 255]))
    const pal = extractPalette(half, 3)
    expect(pal.map((p) => p.hex).sort()).toEqual(['#0000ff', '#ff0000'])
    expect(pal[0].share).toBeCloseTo(0.5, 1)
    const flat = imageStats(make(64, 64, () => [128, 128, 128]))
    expect(flat.contrast).toBe(0)
    expect(flat.complexity).toBe(0)
    const noise = imageStats(make(64, 64, (x, y) => ((x * 7 + y * 13) % 3 ? [255, 255, 255] : [0, 0, 0])))
    expect(noise.complexity).toBeGreaterThan(0.3)
    expect(noise.distantContrast).toBeLessThan(noise.contrast) // detalhe fino some de longe
  })
  it('padrão sem emenda: bordas opostas ficam iguais', () => {
    const grad = make(64, 64, (x, y) => [x * 4, y * 4, 0])
    expect(seamScore(grad)).toBeGreaterThan(0.3)
    expect(seamScore(makeSeamless(grad))).toBe(0)
  })
  it('semelhança: igual ≈ 1, diferente baixo', () => {
    const a = make(64, 64, (x, y) => [x * 4, y * 4, 128])
    const b = make(64, 64, (x) => (x % 16 < 8 ? [255, 255, 0] : [0, 0, 0]))
    expect(similarity(fingerprint(a), fingerprint(a)).overall).toBeCloseTo(1, 5)
    expect(similarity(fingerprint(a), fingerprint(b)).overall).toBeLessThan(0.5)
    expect(dHash(a)).toHaveLength(16)
    expect(colorHistogram(a).reduce((s, v) => s + v, 0)).toBeCloseTo(1, 5)
  })
})

describe('referências da Workshop (Steam Web API)', () => {
  it('pesquisa exige a chave do usuário e usa a API oficial', async () => {
    await expect(queryWorkshop(fetchMock().fn, null, 'ak', [], 1)).rejects.toThrow(/chave/)
    const f = fetchMock()
    const r = await queryWorkshop(f.fn, 'KEY', 'neon', ['AK-47'], 1)
    expect(r.total).toBe(1)
    expect(r.items[0]).toMatchObject({ id: '123456', title: 'Neon', votesUp: 10, tags: ['AK-47'] })
    expect(f.calls[0].url).toContain('IPublishedFileService/QueryFiles')
    expect(f.calls[0].url).toContain('requiredtags%5B0%5D=AK-47')
  })
  it('detalhes públicos pelo link, sem chave', async () => {
    expect(workshopId('https://steamcommunity.com/sharedfiles/filedetails/?id=123456')).toBe('123456')
    expect(workshopId('https://evil.com/?id=123456')).toBeNull()
    const f = fetchMock()
    const items = await workshopDetails(f.fn, ['https://steamcommunity.com/sharedfiles/filedetails/?id=123456'])
    expect(items[0].title).toBe('Neon')
    expect(String(f.calls[0].init?.body)).toContain('publishedfileids%5B0%5D=123456')
  })
  it('prévias só dos servidores da Steam', async () => {
    await expect(fetchPreview(fetchMock().fn, 'https://evil.com/x.png')).rejects.toThrow(/Steam/)
    const f = fakeFetch({ 'images.steamusercontent.com': () => new Response(PNG1, { headers: { 'content-type': 'image/png' } }) })
    expect(await fetchPreview(f.fn, 'https://images.steamusercontent.com/ugc/1/x.png')).toEqual(PNG1)
  })
  function fetchMock() {
    const item = { publishedfileid: '123456', result: 1, title: 'Neon', short_description: 'd', preview_url: 'https://images.steamusercontent.com/ugc/1/x.png', creator: '7656', tags: [{ tag: 'AK-47' }], vote_data: { votes_up: 10, votes_down: 2 }, subscriptions: 5, time_created: 1700000000 }
    return fakeFetch({ QueryFiles: () => ({ response: { total: 1, publishedfiledetails: [item] } }), GetPublishedFileDetails: () => ({ response: { publishedfiledetails: [item] } }) })
  }
})

describe('atualizações (GitHub releases)', () => {
  const exe = new Uint8Array([77, 90, 1, 2, 3])
  const sha = createHash('sha256').update(exe).digest('hex')
  const releases = [
    { tag_name: 'v1.1.0', name: 'Forja 1.1.0', published_at: '2026-11-10', body: 'novidades', assets: [{ name: 'Forja-Portable-1.1.0.exe', browser_download_url: 'https://github.com/AjKaBaL/forja/releases/download/v1.1.0/Forja-Portable-1.1.0.exe', size: 9, digest: `sha256:${'a'.repeat(64)}` }, { name: 'Forja-Setup-1.1.0.exe', browser_download_url: 'https://github.com/AjKaBaL/forja/releases/download/v1.1.0/Forja-Setup-1.1.0.exe', size: 5, digest: `sha256:${sha}` }] },
    { tag_name: 'v1.0.0', name: 'Forja 1.0.0', published_at: '2026-11-01', body: '', assets: [{ name: 'Forja-Setup-1.0.0.exe', browser_download_url: 'https://github.com/AjKaBaL/forja/releases/download/v1.0.0/Forja-Setup-1.0.0.exe', size: 5, digest: null }] }
  ]
  it('lista versões (mais nova primeiro) e confere o SHA-256 antes de entregar o instalador', async () => {
    const f = fakeFetch({ '/releases?': () => releases, 'Forja-Setup-1.1.0.exe': () => new Response(exe), 'Forja-Setup-1.0.0.exe': () => new Response(exe) })
    const info = await listReleases(f.fn, 'AjKaBaL/forja', '1.0.0')
    expect(info.releases.map((r) => r.version)).toEqual(['1.1.0', '1.0.0'])
    expect(info.releases[0].assetName).toBe('Forja-Setup-1.1.0.exe') // nunca o portátil
    expect(info.releases[0].sha256).toBe(sha)
    const file = await downloadRelease(f.fn, info.releases[0], join(tmp, 'upd'))
    expect(existsSync(file)).toBe(true)
    await expect(downloadRelease(f.fn, info.releases[1], join(tmp, 'upd'))).rejects.toThrow(/SHA-256/)
    await expect(downloadRelease(f.fn, { ...info.releases[0], sha256: '0'.repeat(64) }, join(tmp, 'upd'))).rejects.toThrow(/não confere/)
    await expect(downloadRelease(f.fn, { ...info.releases[0], assetUrl: 'https://evil.com/x.exe' }, join(tmp, 'upd'))).rejects.toThrow(/GitHub/)
    await expect(listReleases(f.fn, '', '1.0.0')).rejects.toThrow(/repositório/)
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0)
  })
})

describe('banco: configurações, dados do projeto, coleções, conhecimento', () => {
  it('guarda e lê', () => {
    const db = new ForjaDb(join(tmp, 'db.sqlite'))
    try {
      expect(db.schemaVersion).toBe(3)
      db.setSetting('app', { a: 1 })
      expect(db.getSetting('app')).toEqual({ a: 1 })
      const col = db.createCollection('Maré', 'oceano', { palette: ['#001122'], symbols: 'ondas', notes: '' })
      const p = db.createProject({ name: 'AK Maré', weaponId: 'weapon_ak47', finishStyle: 'Custom Paint Job', theme: 't', collectionId: col.id })
      expect(p.collectionId).toBe(col.id)
      db.setProjectData(p.id, 'concept', { title: 'x' })
      expect(db.getProjectData(p.id, 'concept')).toEqual({ title: 'x' })
      db.addKnowledge(p.id, 'inspeção', 'Detalhes finos somem de longe')
      expect(db.listKnowledge()[0]).toMatchObject({ projectName: 'AK Maré', kind: 'inspeção' })
      db.removeCollection(col.id)
      expect(db.getProject(p.id)?.collectionId).toBeNull() // o projeto continua, só sai da coleção
      expect(db.listCollections()).toEqual([])
    } finally {
      db.close()
    }
  })
})

describe('versões do documento e troca da pasta de projetos', () => {
  it('cria, lista e restaura versões sem perder o estado atual', () => {
    const root = join(tmp, 'projects')
    const store = new DocumentStore(root)
    const meta = newDocMeta(8, 8, 'layer-1')
    store.save(1, { meta, changedLayers: { 'layer-1': PNG1 } })
    const v1 = store.snapshotVersion(1, 'Primeira')
    store.save(1, { meta: { ...meta, pins: [{ id: 'p', mapId: 'TexturePattern', x: 1, y: 1, text: 'n', resolved: false, createdAt: '' }] }, changedLayers: {} })
    store.restoreVersion(1, v1.id)
    expect(store.load(1).meta?.pins).toEqual([])
    expect(store.listVersions(1).map((v) => v.label)).toEqual(expect.arrayContaining(['Primeira', 'Antes de restaurar']))
    const target = join(tmp, 'novo-lugar')
    expect(store.copyAllTo(target)).toBe(1)
    expect(new DocumentStore(target).load(1).meta).toBeTruthy()
    expect(existsSync(join(root, '1', 'document.json'))).toBe(true) // a pasta antiga continua
    writeFileSync(join(tmp, 'x'), '')
    expect(() => store.copyAllTo(target)).toThrow(/vazia/)
  })
})

describe('Inspeção', () => {
  it('aponta problemas técnicos com a área exata e confirma itens manuais', async () => {
    const { inspect } = await import('../src/shared/inspection')
    const { Mask, maskFromRle } = await import('../src/shared/imaging/mask')
    const rules = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'rules', 'cs2-workshop.json'), 'utf8'))
    const W = 64
    const data = new Uint8Array(W * W * 4)
    for (let i = 0; i < W * W; i++) data.set([120, 110, 100, 255], i * 4)
    // canto preto puro (fora da faixa de brilho e cor extrema) e um buraco transparente
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) data.set([0, 0, 0, 255], (y * W + x) * 4)
    for (let y = 40; y < 44; y++) for (let x = 40; x < 44; x++) data[(y * W + x) * 4 + 3] = 0
    const cov = new Mask(W, W)
    for (let y = 0; y < 50; y++) cov.data.fill(255, y * W, y * W + 50)
    const rep = inspect({ rules, styleCode: 'cu', styleName: 'Custom Paint Job', uvFollowing: true, metallic: false, width: W, height: W, pattern: { width: W, height: W, data }, patternAlpha: null, hasNormalMap: false, uvCoverage: cov, legibility: null, similarity: [{ title: 'Ref', overall: 0.95 }], openPins: 1, manual: { 'art.original': true } })
    const by = Object.fromEntries(rep.items.map((i) => [i.id, i]))
    expect(by['tex.square_pow2'].status).toBe('ok')
    expect(by['tex.fitted_size'].status).toBe('erro') // 64 ≠ 2048
    expect(by['tex.unpainted'].status).toBe('aviso') // 0,6% da área: aviso (acima de 1% vira erro)
    const hole = maskFromRle(W, W, by['tex.unpainted'].area!.rle)
    expect(hole.data[41 * W + 41]).toBe(255)
    expect(hole.data[10 * W + 10]).toBe(0)
    expect(by['tex.albedo_range'].area!.bounds).toEqual({ x: 0, y: 0, w: 16, h: 16 })
    expect(by['tex.albedo_range'].rule?.sourceUrl).toMatch(/counter-strike\.net/)
    expect(by['cont.similarity'].status).toBe('erro')
    expect(by['manual.art.original'].status).toBe('ok')
    expect(by['manual.art.no_advertising'].status).toBe('manual')
    expect(by['pins.open'].status).toBe('aviso')
    expect(rep.score).toBeLessThan(100)
  })
  it('padrão repetido: detecta emenda', async () => {
    const { inspect } = await import('../src/shared/inspection')
    const rules = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'rules', 'cs2-workshop.json'), 'utf8'))
    const W = 32
    const data = new Uint8Array(W * W * 4)
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) data.set([x * 8, 100, y * 8, 255], (y * W + x) * 4)
    const rep = inspect({ rules, styleCode: 'hy', styleName: 'Hydrographic', uvFollowing: false, metallic: false, width: W, height: W, pattern: { width: W, height: W, data }, patternAlpha: null, hasNormalMap: true, uvCoverage: null, legibility: null, similarity: null, openPins: 0, manual: {} })
    const seam = rep.items.find((i) => i.id === 'tex.seamless')!
    expect(seam.status).toBe('erro')
    expect(rep.items.find((i) => i.id === 'tex.normal_support')?.status).toBe('aviso')
  })
})

describe('atualização do banco', () => {
  it('banco da versão 1 (com projetos) sobe para a atual sem perder nada', async () => {
    const { DatabaseSync } = await import('node:sqlite')
    const file = join(tmp, 'antigo.sqlite')
    const old = new DatabaseSync(file)
    old.exec(`CREATE TABLE schema_version (version INTEGER NOT NULL); INSERT INTO schema_version VALUES (1);
      CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, weapon_id TEXT NOT NULL, finish_style TEXT NOT NULL, theme TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
      CREATE TABLE project_history (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id), action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
      INSERT INTO projects (name, weapon_id, finish_style, theme, created_at, updated_at) VALUES ('Antigo', 'weapon_ak47', 'Custom Paint Job', '', '2026-01-01', '2026-01-01');`)
    old.close()
    const db = new ForjaDb(file)
    try {
      expect(db.schemaVersion).toBe(3)
      expect(db.listProjects()).toMatchObject([{ name: 'Antigo', collectionId: null, folder: '', tags: [], docSize: 2048 }])
      db.setProjectData(db.listProjects()[0].id, 'notes', { ok: true })
    } finally {
      db.close()
    }
  })
})


describe('serviços de IA prontos (grátis)', () => {
  it('Pollinations: imagem sem chave, limite gratuito com espera e nova tentativa', async () => {
    const { AI_PRESETS } = await import('../src/shared/aiPresets')
    const pol = AI_PRESETS.find((p) => p.id === 'pollinations-image')!
    let n = 0
    const f = fakeFetch({ 'image.pollinations.ai/prompt/': () => (++n === 1 ? new Response('', { status: 402, headers: { 'retry-after': '45' } }) : new Response(PNG1, { headers: { 'content-type': 'image/jpeg' } })) })
    const s = ai({}, { provider: 'pollinations', baseUrl: pol.baseUrl, preset: pol.id })
    const ctx: ProviderContext = { settings: s, textKey: null, imageKey: null, fetch: f.fn, waitScale: 0 }
    expect(aiStatus(ctx).image).toMatchObject({ ready: true, paid: false, inpaint: false })
    expect(await generateImage(ctx, 'ondas', 2048, true)).toEqual(PNG1)
    expect(f.calls).toHaveLength(2)
    expect(f.calls[1].url).toMatch(/width=768&height=768/)
    expect(decodeURIComponent(f.calls[1].url)).toMatch(/Seamless tileable/)
    await expect(inpaint(ctx, PNG1, PNG1, 'x', 512)).rejects.toThrow(/não faz retoque por máscara/)
  })

  it('serviços grátis com chave não contam como pagos; falta de chave é explicada', async () => {
    const { textIsPaid } = await import('../src/main/ai/providers')
    const groq = ai({ baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', preset: 'groq' })
    expect(textIsPaid(groq)).toBe(false)
    expect(aiStatus({ settings: groq, textKey: null, imageKey: null }).text.reason).toMatch(/chave.*grátis/)
    expect(aiStatus({ settings: groq, textKey: 'gsk', imageKey: null }).text.ready).toBe(true)
    // endereço trocado à mão deixa de valer o preset: volta a ser tratado como serviço externo
    expect(textIsPaid({ ...groq, text: { ...groq.text, baseUrl: 'https://outro.com/v1' } })).toBe(true)
  })

  it('lista de modelos (OpenAI, Ollama, só :free no OpenRouter) e detecção local', async () => {
    const { listModels, detectLocal } = await import('../src/main/ai/providers')
    const { parseModelList } = await import('../src/shared/aiPresets')
    expect(parseModelList({ data: [{ id: 'a' }, { id: 'b:free' }] }, true)).toEqual(['b:free'])
    expect(parseModelList({ models: [{ name: 'llama3.2:latest' }] })).toEqual(['llama3.2:latest'])
    const f = fakeFetch({ '/api/tags': () => ({ models: [{ name: 'llama3.2' }] }), '/sdapi/v1/sd-models': () => [{ title: 'sd15' }] })
    const s = ai({ baseUrl: 'http://127.0.0.1:11434/v1', model: '', preset: 'ollama' })
    expect(await listModels({ settings: s, textKey: null, imageKey: null, fetch: f.fn }, 'text')).toEqual(['llama3.2'])
    const found = await detectLocal(f.fn)
    expect(found.map((x) => x.preset).sort()).toEqual(['a1111', 'ollama'])
    expect(found.find((x) => x.preset === 'ollama')?.models).toEqual(['llama3.2'])
  })

  it('serviço que recusa o "modo JSON" recebe o pedido de novo sem ele', async () => {
    let first = true
    const f = fakeFetch({ '/chat/completions': (init) => {
      const body = JSON.parse(String(init?.body))
      if (body.response_format && first) {
        first = false
        return new Response('response_format not supported', { status: 400 })
      }
      return { choices: [{ message: { content: '{"ok":1}' } }] }
    } })
    expect(await chat({ settings: ai(), textKey: null, imageKey: null, fetch: f.fn }, [{ role: 'user', content: 'x' }], true)).toBe('{"ok":1}')
  })
})


describe('projetos: pastas, tags, duplicar, exportar e templates', () => {
  it('organiza, duplica (documento e dados) e guarda templates', async () => {
    const { TemplateStore } = await import('../src/main/documents')
    const db = new ForjaDb(join(tmp, 'proj.sqlite'))
    try {
      const store = new DocumentStore(join(tmp, 'proj-docs'))
      const p = db.createProject({ name: 'Base', weaponId: 'weapon_ak47', finishStyle: 'Custom Paint Job', theme: 't', folder: 'Oceano', tags: ['azul', 'azul', ' ondas '], docSize: 1024 })
      expect(p).toMatchObject({ folder: 'Oceano', tags: ['azul', 'ondas'], docSize: 1024 })
      expect(() => db.createProject({ name: 'x', weaponId: 'weapon_ak47', finishStyle: 'a', theme: '', docSize: 1000 })).toThrow(/Tamanho/)
      expect(db.updateProjectInfo(p.id, { tags: ['novo'] }).tags).toEqual(['novo'])
      const meta = newDocMeta(8, 8, 'layer-1')
      store.save(p.id, { meta, changedLayers: { 'layer-1': PNG1 } })
      db.setProjectData(p.id, 'concept', { title: 'c' })
      db.setProjectData(p.id, 'publish', { published: { id: '1' } })
      const copy = db.duplicateProject(p.id)
      store.copyDocument(p.id, copy.id)
      expect(copy.name).toBe('Base (cópia)')
      expect(db.getProjectData(copy.id, 'concept')).toEqual({ title: 'c' })
      expect(db.getProjectData(copy.id, 'publish')).toBeNull() // a publicação não é copiada
      expect(new Uint8Array(store.load(copy.id).layers['layer-1'])).toEqual(PNG1)
      // exportar/importar: pacote do documento ida e volta
      const b = store.bundle(p.id)!
      const q = db.createProject({ name: 'Importado', weaponId: 'weapon_ak47', finishStyle: 'Custom Paint Job', theme: '' })
      store.writeBundle(q.id, JSON.parse(JSON.stringify(b)))
      expect(store.load(q.id).meta?.width).toBe(8)
      expect(() => store.writeBundle(q.id + 100, { meta: b.meta, layers: { 'layer-1': Buffer.from('xx').toString('base64') } })).toThrow(/Camada inválida/)
      // templates
      const tpl = new TemplateStore(join(tmp, 'templates'))
      const t = tpl.save(store, p.id, 'Meu template')
      expect(tpl.list().map((x) => x.name)).toEqual(['Meu template'])
      const r = db.createProject({ name: 'Do template', weaponId: 'weapon_ak47', finishStyle: 'Custom Paint Job', theme: '' })
      tpl.apply(t.id, store, r.id)
      expect(store.load(r.id).meta?.width).toBe(8)
      expect(() => tpl.apply('../x', store, r.id)).toThrow(/inválido/)
      tpl.remove(t.id)
      expect(tpl.list()).toEqual([])
    } finally {
      db.close()
    }
  })
})
