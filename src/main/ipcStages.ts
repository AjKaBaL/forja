// Canais IPC das Etapas 5–9: configurações, IA, dados do projeto, coleções, base de conhecimento,
// referências da Workshop, versões, publicação, atualizações e atualização das regras.
// Toda entrada vinda da interface é validada aqui.

import { t } from '@shared/i18n'
import { applyLanguage } from './language'
import { parseMemory } from '@shared/designMemory'
import { app, BrowserWindow, dialog, nativeImage, safeStorage, shell } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { findCs2, findSteamPath, steamLibraries } from './env/steam'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { extname, join } from 'node:path'
import { retryWhileOpening } from '@shared/retry'
import { characterCrop, LOW_WEAPON, POSE_H, POSE_W, weaponPoses, type PoseFrame } from '@shared/weaponPose'
import { bestInHands, SHARP_H, SHARP_W, sharpArea, calmest, cleanCrop, coverCrop, coverPhoto, isBlank, pickShots, SAME_POSE, shotDiff, SIG_H, SIG_W, sortShots, type ShotSig } from '@shared/shots'
import { materialReady, resetHalfCompiled, type AddonDirs } from './cs2/compiled'
import { shootInGame, Vcon } from './cs2/inGame'
import { cs2Exe, startItemEditor } from './cs2/launch'
import { chooseMap, isBothSidesPistol, isLongWeapon, isPistol, lastInspected, sideTurn } from '@shared/vconsole'
import { uploadPreviews } from './steam/previewUpload'
import { fakeWorkshopUi, startWorkshopUi, type WorkshopUi } from './cs2/workshopUi'
import type { WorkshopCover, WorkshopFill } from '@shared/types'
import type { AiChatMessage, AppSettings, CollectionIdentity, RulesFile, SecretName } from '@shared/types'
import { aiStatus, chat, detectLocal, estimateCost, generateImage, inpaint, listModels, testProvider, type FetchFn, type ProviderContext, chatTeam, reviewArt, teamMembers } from './ai/providers'
import type { ForjaDb } from './db'
import type { DocumentStore } from './documents'
import { log } from './log'
import { validateRules } from './rules'
import { DEFAULT_SETTINGS, mergeSettings, SECRET_NAMES, SecretStore } from './settings'
import { cs2News, fetchPreview, queryWorkshop, workshopDetails } from './steam/workshop'
import { createHash } from 'node:crypto'
import type { SourceWatch } from '@shared/types'
import { downloadRelease, listReleases } from './updates'

type Handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>) => void

export interface StageDeps {
  handle: Handle
  db: () => ForjaDb
  docs: () => DocumentStore
  setDocs: (d: DocumentStore) => void
  makeDocs: (root: string) => DocumentStore
  dataDir: string
  fetch: FetchFn
  getRules: () => RulesFile
  setRules: (r: RulesFile) => void
  /** Reinicia o gerador de imagem do PC (Forge). */
  restartImage?: () => Promise<void>
}

export const PROJECT_DATA_KEYS = ['concept', 'references', 'inspection', 'publish', 'assistant', 'notes', 'autoVariant', 'autoFeedback', 'thumb'] as const

const PNG = (b: unknown): Uint8Array => {
  if (!(b instanceof Uint8Array) || b.length < 8 || b[0] !== 0x89 || b[1] !== 0x50) throw new Error('Imagem inválida (esperado PNG).')
  if (b.length > 64 * 1024 * 1024) throw new Error('Imagem grande demais.')
  return b
}

export function registerStageIpc(d: StageDeps, IPC: Record<string, string>): void {
  const { handle } = d
  const secrets = new SecretStore(join(d.dataDir, 'secrets.json'), safeStorage)
  const settings = (): AppSettings => {
    const s = d.db().getSetting<AppSettings>('app')
    return s ? { ...DEFAULT_SETTINGS, ...s, ai: { text: { ...DEFAULT_SETTINGS.ai.text, ...s.ai?.text }, image: { ...DEFAULT_SETTINGS.ai.image, ...s.ai?.image } } } : DEFAULT_SETTINGS
  }
  const ctx = (): ProviderContext => ({ settings: settings().ai, textKey: secrets.get('ai.text'), imageKey: secrets.get('ai.image'), fetch: d.fetch, restartImage: d.restartImage })

  // ---------- configurações ----------
  handle(IPC.settingsGet, () => settings())
  handle(IPC.settingsSet, (patch: Partial<AppSettings>) => {
    const next = mergeSettings(settings(), { ...patch, projectsDir: undefined })
    d.db().setSetting('app', next)
    applyLanguage(next.language)
    return next
  })
  handle(IPC.settingsSetSecret, (name: SecretName, value: string | null) => {
    if (!SECRET_NAMES.includes(name)) throw new Error('Chave desconhecida.')
    secrets.set(name, value === null ? null : String(value))
    log('info', `Chave "${name}" ${value ? 'guardada no cofre' : 'apagada'}`)
    return secrets.status()
  })
  handle(IPC.settingsSecrets, () => secrets.status())
  handle(IPC.settingsChooseProjectsDir, async () => {
    const target =
      process.env.FORJA_TEST_PROJECTS_DIR ??
      (await dialog.showOpenDialog({ title: t('Escolha a pasta dos projetos'), properties: ['openDirectory', 'createDirectory'] })).filePaths[0]
    if (!target) return null
    const n = d.docs().copyAllTo(target)
    const next = mergeSettings(settings(), { projectsDir: target })
    d.db().setSetting('app', next)
    d.setDocs(d.makeDocs(target))
    log('info', `Pasta dos projetos trocada para ${target} (${n} projetos copiados; a pasta antiga foi mantida)`)
    return next
  })

  // ---------- IA ----------
  handle(IPC.aiStatus, () => aiStatus(ctx()))
  handle(IPC.aiTest, (kind: 'text' | 'image') => testProvider(ctx(), kind === 'image' ? 'image' : 'text'))
  handle(IPC.aiModels, (kind: 'text' | 'image') => listModels(ctx(), kind === 'image' ? 'image' : 'text'))
  handle(IPC.aiDetectLocal, () => detectLocal(d.fetch))
  handle(IPC.aiEstimate, (kind: 'text' | 'image', count: number) => estimateCost(settings().ai, kind === 'image' ? 'image' : 'text', Math.max(1, Math.min(1e6, Number(count) || 1))))
  handle(IPC.aiChat, (messages: AiChatMessage[], json: boolean) => {
    if (!Array.isArray(messages) || !messages.length || messages.length > 60) throw new Error('Conversa inválida.')
    const clean = messages.map((m) => ({ role: (['system', 'user', 'assistant'] as const).includes(m.role) ? m.role : 'user', content: String(m.content).slice(0, 40000) }))
    log('info', `IA (texto): ${clean.length} mensagens`)
    return chat(ctx(), clean, !!json)
  })
  handle(IPC.aiChatTeam, (messages: AiChatMessage[], json: boolean) => {
    if (!Array.isArray(messages) || !messages.length || messages.length > 60) throw new Error('Conversa inválida.')
    const clean = messages.map((m) => ({ role: (['system', 'user', 'assistant'] as const).includes(m.role) ? m.role : 'user', content: String(m.content).slice(0, 40000) }))
    log('info', `IA (time): ${clean.length} mensagens`)
    return chatTeam(ctx(), clean, !!json)
  })
  // memória de design: só dados (JSON pequeno), validados antes de gravar
  handle(IPC.memoryGet, () => parseMemory(d.db().getSetting('designMemory')))
  handle(IPC.memorySet, (mem: unknown) => {
    const m = parseMemory(mem)
    if (JSON.stringify(m).length > 200_000) throw new Error('Memória de design grande demais.')
    d.db().setSetting('designMemory', m)
  })
  handle(IPC.aiTeam, async () => (await teamMembers(ctx())).map((m) => ({ label: m.label, local: m.local })))
  handle(IPC.aiImage, (prompt: string, size: number, aspect?: number, avoid?: string, sketch?: { image?: unknown; depth?: unknown; denoise?: unknown }) => {
    const p = String(prompt).slice(0, 4000)
    if (!p.trim()) throw new Error('Descreva a imagem.')
    log('info', sketch ? 'IA (imagem): gerar a partir do esboço' : 'IA (imagem): gerar')
    const sk =
      sketch && sketch.image instanceof Uint8Array
        ? { image: PNG(sketch.image), depth: sketch.depth instanceof Uint8Array ? PNG(sketch.depth) : undefined, denoise: Math.max(0.3, Math.min(1, Number(sketch.denoise) || 0.85)) }
        : undefined
    const out = generateImage(ctx(), p, Number(size) || 1024, /seamless|tileable/i.test(p), Number(aspect) || 1, typeof avoid === 'string' ? avoid.slice(0, 500) : '', sk)
    // diagnóstico (só quando pedido por variável de ambiente): guarda o pedido, o esboço e o resultado
    const dbg = process.env.FORJA_DEBUG_DIR
    if (dbg)
      void out
        .then((img) => {
          const stamp = Date.now()
          mkdirSync(dbg, { recursive: true })
          writeFileSync(join(dbg, `${stamp}-prompt.txt`), `${p}

AVOID: ${avoid ?? ''}
ASPECT: ${aspect}
DENOISE: ${sk?.denoise ?? '-'}`)
          if (sk) writeFileSync(join(dbg, `${stamp}-sketch.png`), sk.image)
          if (sk?.depth) writeFileSync(join(dbg, `${stamp}-depth.png`), sk.depth)
          writeFileSync(join(dbg, `${stamp}-out.png`), img)
        })
        .catch(() => {})
    return out
  })
  handle(IPC.aiReview, (png: Uint8Array, brief: string) => {
    log('info', 'IA (texto): revisar arte')
    return reviewArt(ctx(), PNG(png), String(brief).slice(0, 4000))
  })
  handle(IPC.aiInpaint, (image: Uint8Array, mask: Uint8Array, prompt: string, size: number, maskAlpha?: Uint8Array, opts?: { width?: unknown; height?: unknown; denoise?: unknown; fill?: unknown; avoid?: unknown }) => {
    log('info', 'IA (imagem): retoque com máscara')
    const o =
      opts && typeof opts === 'object' && Number(opts.width) > 0 && Number(opts.height) > 0
        ? {
            width: Math.max(256, Math.min(2048, Math.round(Number(opts.width) / 64) * 64)),
            height: Math.max(256, Math.min(2048, Math.round(Number(opts.height) / 64) * 64)),
            denoise: Math.max(0, Math.min(1, Number(opts.denoise ?? 0.75))),
            fill: [0, 1, 2, 3].includes(Number(opts.fill)) ? Number(opts.fill) : 1,
            avoid: typeof opts.avoid === 'string' ? opts.avoid.slice(0, 500) : ''
          }
        : undefined
    return inpaint(ctx(), PNG(image), PNG(mask), String(prompt).slice(0, 4000), Number(size) || 1024, maskAlpha ? PNG(maskAlpha) : undefined, o)
  })

  // ---------- dados do projeto ----------
  const key = (k: string): string => {
    if (!(PROJECT_DATA_KEYS as readonly string[]).includes(k)) throw new Error('Dado de projeto desconhecido.')
    return k
  }
  handle(IPC.projectDataGet, (projectId: number, k: string) => d.db().getProjectData(Number(projectId), key(String(k))))
  handle(IPC.projectDataSet, (projectId: number, k: string, value: unknown) => d.db().setProjectData(Number(projectId), key(String(k)), value))

  // ---------- coleções ----------
  const identity = (i: CollectionIdentity): CollectionIdentity => ({
    palette: (Array.isArray(i?.palette) ? i.palette : []).filter((c) => /^#[0-9a-f]{6}$/i.test(String(c))).slice(0, 12).map(String),
    symbols: String(i?.symbols ?? '').slice(0, 2000),
    notes: String(i?.notes ?? '').slice(0, 4000)
  })
  handle(IPC.collectionsList, () => d.db().listCollections())
  handle(IPC.collectionsCreate, (name: string, theme: string, id: CollectionIdentity) => d.db().createCollection(String(name), String(theme ?? ''), identity(id)))
  handle(IPC.collectionsUpdate, (id: number, ident: CollectionIdentity) => d.db().updateCollectionIdentity(Number(id), identity(ident)))
  handle(IPC.collectionsRemove, (id: number) => d.db().removeCollection(Number(id)))
  handle(IPC.collectionsAssign, (projectId: number, collectionId: number | null) => d.db().setProjectCollection(Number(projectId), collectionId === null ? null : Number(collectionId)))

  // ---------- base de conhecimento ----------
  handle(IPC.knowledgeList, () => d.db().listKnowledge())
  handle(IPC.knowledgeAdd, (projectId: number | null, kind: string, text: string) => d.db().addKnowledge(projectId === null ? null : Number(projectId), String(kind).slice(0, 40), String(text)))

  // ---------- referências (Steam Web API) ----------
  handle(IPC.steamSearch, (text: string, tags: string[], page: number) => queryWorkshop(d.fetch, secrets.get('steam.webapi'), String(text ?? ''), Array.isArray(tags) ? tags.map(String) : [], Number(page) || 1))
  handle(IPC.steamDetails, (ids: string[]) => workshopDetails(d.fetch, Array.isArray(ids) ? ids.map(String) : []))
  handle(IPC.steamPreview, (url: string) => fetchPreview(d.fetch, String(url)))
  handle(IPC.steamTrending, (page: number) => queryWorkshop(d.fetch, secrets.get('steam.webapi'), '', [], Number(page) || 1, 'trend'))
  handle(IPC.steamNews, () => cs2News(d.fetch))

  // ---------- monitor das fontes oficiais ----------
  type Watched = Record<string, { hash: string; checkedAt: string; changedAt: string | null; changed: boolean; error?: string }>
  const OFFICIAL = /^(www\.)?(counter-strike\.net|steamcommunity\.com|partner\.steamgames\.com|developer\.valvesoftware\.com|store\.steampowered\.com|help\.steampowered\.com)$/
  const sourcesList = (): SourceWatch[] => {
    const w = d.db().getSetting<Watched>('sourcesWatch') ?? {}
    const titles = new Map(d.getRules().rules.filter((r) => r.sourceUrl).map((r) => [r.sourceUrl!, r.source]))
    return Object.entries(w).map(([url, v]) => ({ url, title: titles.get(url) ?? url, checkedAt: v.checkedAt, changedAt: v.changedAt, changed: v.changed, error: v.error }))
  }
  handle(IPC.sourcesList, () => sourcesList())
  handle(IPC.sourcesCheck, async (auto?: boolean) => {
    // a verificação automática não roda nos testes (não acessa a internet de verdade)
    if (auto && process.env.FORJA_TEST_HIDDEN) return sourcesList()
    const urls = [...new Set(d.getRules().rules.map((r) => r.sourceUrl).filter((u): u is string => !!u))].filter((u) => {
      try {
        const x = new URL(u)
        return x.protocol === 'https:' && OFFICIAL.test(x.hostname)
      } catch {
        return false
      }
    })
    const w = d.db().getSetting<Watched>('sourcesWatch') ?? {}
    const now = new Date().toISOString()
    for (const url of urls.slice(0, 30)) {
      try {
        const target = process.env.FORJA_TEST_SOURCES_BASE ? `${process.env.FORJA_TEST_SOURCES_BASE}/source/${encodeURIComponent(url)}` : url
        const res = await d.fetch(target, { headers: { 'User-Agent': 'Forja' } })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const html = await res.text()
        // só o texto visível: muda quando o conteúdo muda, não quando um script ou anúncio muda
        const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        const hash = createHash('sha256').update(text).digest('hex')
        const prev = w[url]
        const changed = !!prev && prev.hash !== hash
        w[url] = { hash, checkedAt: now, changedAt: changed ? now : (prev?.changedAt ?? null), changed: changed || !!prev?.changed }
      } catch (e) {
        w[url] = { ...(w[url] ?? { hash: '', changedAt: null, changed: false }), checkedAt: now, error: (e as Error).message }
      }
    }
    d.db().setSetting('sourcesWatch', w)
    d.db().setSetting('sourcesCheckedAt', now)
    log('info', `Fontes oficiais conferidas: ${urls.length}`)
    return sourcesList()
  })
  handle(IPC.sourcesAck, () => {
    const w = d.db().getSetting<Watched>('sourcesWatch') ?? {}
    for (const k of Object.keys(w)) w[k].changed = false
    d.db().setSetting('sourcesWatch', w)
    return sourcesList()
  })
  handle(IPC.steamOpenUrl, async (url: string) => {
    const u = new URL(String(url))
    if (u.protocol !== 'https:' || !/(^|\.)steamcommunity\.com$/.test(u.hostname)) throw new Error('Só links da Steam Community.')
    await shell.openExternal(u.toString())
  })

  // ---------- versões ----------
  handle(IPC.versionsSnapshot, (projectId: number, label: string) => {
    const v = d.docs().snapshotVersion(Number(projectId), String(label ?? ''))
    d.db().touchProject(Number(projectId), `versão "${v.label}" criada`)
    return v
  })
  handle(IPC.versionsList, (projectId: number) => d.docs().listVersions(Number(projectId)))
  handle(IPC.versionsRestore, (projectId: number, id: string) => {
    d.docs().restoreVersion(Number(projectId), String(id))
    d.db().touchProject(Number(projectId), 'versão restaurada')
  })

  // ---------- publicação ----------
  handle(IPC.publishExport, async (folderName: string, files: { name: string; bytes: Uint8Array }[]) => {
    // letras com acento são válidas em nomes de pasta do Windows; o resto vira "_"
    const name = String(folderName).replace(/[^\p{L}\p{N}_\- ]+/gu, '_').trim().slice(0, 80) || 'Forja'
    if (!Array.isArray(files) || !files.length || files.length > 100) throw new Error('Nada para exportar.')
    const base = process.env.FORJA_TEST_EXPORT_DIR ?? (await dialog.showOpenDialog({ title: t('Escolha onde salvar os arquivos de envio'), properties: ['openDirectory', 'createDirectory'] })).filePaths[0]
    if (!base) return null
    const dir = join(base, name)
    mkdirSync(dir, { recursive: true })
    for (const f of files) {
      const fn = String(f.name)
      if (!/^[\w\-. ]{1,120}$/.test(fn) || fn.startsWith('.')) throw new Error(`Nome de arquivo inválido: ${fn}`)
      if (!(f.bytes instanceof Uint8Array)) throw new Error('Arquivo inválido.')
      writeFileSync(join(dir, fn), f.bytes)
    }
    log('info', `Arquivos de envio gravados em ${dir}`)
    return dir
  })
  // As texturas só carregam no Item Editor se estiverem dentro do addon "workshop_items"
  // (na pasta de modelos do jogo elas aparecem rosa, como textura faltando).
  handle(IPC.publishInstallCs2, async (files: { name: string; bytes: Uint8Array }[], item: { name: string; text: string } | null) => {
    if (!Array.isArray(files) || !files.length || files.length > 20) throw new Error('Nada para copiar.')
    let addon = process.env.FORJA_TEST_CS2_ADDON ?? ''
    if (!addon) {
      const steamPath = await findSteamPath()
      const cs2 = steamPath ? findCs2(steamLibraries(steamPath)) : null
      if (!cs2) throw new Error('Não achei o CS2 instalado pela Steam.')
      addon = join(cs2.path, 'content', 'csgo_addons', 'workshop_items')
    }
    if (!existsSync(addon)) throw new Error('Abra o CS2 Workshop Tools uma vez (ele cria a pasta do addon) e tente de novo.')
    const editorDir = 'items/assets/paintkits/workshop'
    const dir = join(addon, ...editorDir.split('/'))
    mkdirSync(dir, { recursive: true })
    for (const f of files) {
      const fn = String(f.name)
      if (!/^[a-z0-9_]{1,80}\.tga$/.test(fn)) throw new Error(`Nome de textura inválido: ${fn}`)
      if (!(f.bytes instanceof Uint8Array)) throw new Error('Arquivo inválido.')
      writeFileSync(join(dir, fn), f.bytes)
    }
    // O item (.econitem) faz a skin aparecer pronta na lista do Item Editor, com as texturas ligadas.
    let itemFile: string | null = null
    if (item) {
      const name = String(item.name)
      const text = String(item.text)
      if (!/^[a-z0-9_]{1,80}$/.test(name)) throw new Error(`Nome de item inválido: ${name}`)
      if (!text.startsWith('<!-- kv3') || text.length > 200_000) throw new Error('Item do editor inválido.')
      itemFile = join(addon, 'items', 'assets', 'paintkits', `${name}.econitem`)
      writeFileSync(itemFile, text, 'utf8')
    }
    // o editor só lê a lista de itens ao abrir: se o CS2 já está aberto, é preciso reabrir
    let cs2Running = false
    if (process.platform === 'win32' && !process.env.FORJA_TEST_CS2_ADDON) {
      try {
        const { stdout } = await promisify(execFile)('tasklist', ['/FI', 'IMAGENAME eq cs2.exe', '/NH'], { windowsHide: true })
        cs2Running = /cs2\.exe/i.test(stdout)
      } catch {
        // sem tasklist: segue sem saber
      }
    }
    log('info', `Skin instalada no CS2 em ${dir}${itemFile ? ` (item ${itemFile})` : ''}`)
    return { dir, editorDir, itemFile, cs2Running }
  })
  // Fotos do botão Screenshot do editor (game/csgo_addons/workshop_items/screenshots) → Imagens\Forja Workshop\<skin>
  const shotsDir = async (): Promise<string> => {
    if (process.env.FORJA_TEST_CS2_ADDON) return join(process.env.FORJA_TEST_CS2_ADDON, 'screenshots')
    const steamPath = await findSteamPath()
    const cs2 = steamPath ? findCs2(steamLibraries(steamPath)) : null
    if (!cs2) throw new Error('Não achei o CS2 instalado pela Steam.')
    return join(cs2.path, 'game', 'csgo_addons', 'workshop_items', 'screenshots')
  }
  /** Pastas do addon onde o editor guarda a skin (fonte e compilada). */
  const addonDirs = async (): Promise<AddonDirs> => {
    const steamPath = await findSteamPath()
    const cs2 = steamPath ? findCs2(steamLibraries(steamPath)) : null
    if (!cs2) throw new Error('Não achei o CS2 instalado pela Steam.')
    return { content: join(cs2.path, 'content', 'csgo_addons', 'workshop_items'), game: join(cs2.path, 'game', 'csgo_addons', 'workshop_items') }
  }
  /** Miniatura colorida, para comparar fotos. */
  const shotSig = (file: string): ShotSig => {
    const bmp = nativeImage.createFromPath(file).resize({ width: SIG_W, height: SIG_H }).toBitmap()
    const rgb = new Uint8Array(SIG_W * SIG_H * 3)
    for (let i = 0; i < SIG_W * SIG_H && i * 4 + 2 < bmp.length; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = bmp[i * 4 + c]
    return { rgb }
  }
  const isPhoto = (f: string) => /\.(png|jpe?g)$/i.test(f)
  /** Próximo número de foto da skin (as fotos guardadas em "anteriores" também contam: nome nunca se repete). */
  const nextShot = (dir: string): number => {
    const names = [dir, join(dir, 'anteriores'), join(dir, 'outras poses')].flatMap((p) => (existsSync(p) ? readdirSync(p) : []))
    return Math.max(0, ...names.map((f) => Number(/^foto_(\d+)/.exec(f)?.[1] ?? 0))) + 1
  }
  const shotsTarget = (folderName: string): string => {
    const name = String(folderName).replace(/[^\p{L}\p{N}_\- ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Skin'
    return join(process.env.FORJA_TEST_EXPORT_DIR ?? app.getPath('pictures'), 'Forja Workshop', name)
  }
  /** Monta a miniatura da Steam a partir da foto de lado da skin; null se ainda não há foto de lado. */
  const coverFile = (folderName: string): string | null => {
    const dir = shotsTarget(folderName)
    const name = existsSync(dir) ? coverPhoto(readdirSync(dir)) : null
    const img = name ? nativeImage.createFromPath(join(dir, name)) : null
    if (!img || img.isEmpty()) return null
    const { width, height } = img.getSize()
    const out = join(d.dataDir, 'miniatura-steam.jpg')
    writeFileSync(out, img.crop(coverCrop(width, height)).resize({ width: 1280, height: 720, quality: 'best' }).toJPEG(93))
    return out
  }
  /** Move as fotos da pasta do editor para a pasta da skin e descarta as repetidas. */
  const collectShots = async (folderName: string) => {
    const src = await shotsDir()
    const dir = shotsTarget(folderName)
    const shots = existsSync(src)
      ? readdirSync(src)
          .filter((f) => /\.(png|jpe?g)$/i.test(f))
          .map((f) => ({ f, t: statSync(join(src, f)).mtimeMs }))
          .sort((a, b) => a.t - b.t)
      : []
    if (!shots.length) throw new Error('Nenhuma foto nova no editor. Use o botão Screenshot do Workshop Item Editor e tente de novo.')
    mkdirSync(dir, { recursive: true })
    let n = nextShot(dir) - 1
    for (const s of shots) {
      n++
      const to = join(dir, `foto_${String(n).padStart(2, '0')}${extname(s.f).toLowerCase()}`)
      try {
        renameSync(join(src, s.f), to)
      } catch {
        copyFileSync(join(src, s.f), to) // outro disco: copia e apaga
        rmSync(join(src, s.f), { force: true })
      }
    }
    // fotos em sequência (animação em mãos): a pose parada sai igual várias vezes — fica só uma
    const all = readdirSync(dir).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort()
    const keep = pickShots(all.map((f) => shotSig(join(dir, f))))
    let removed = 0
    all.forEach((f, i) => {
      if (!keep[i]) {
        rmSync(join(dir, f), { force: true })
        removed++
      }
    })
    const files = readdirSync(dir).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort()
    log('info', `${shots.length} foto(s) do editor do CS2 guardadas em ${dir} (${removed} repetida(s) descartada(s))`)
    return { dir, files, removed }
  }
  /**
   * Fotos do roteiro: uma por ângulo; da sequência em mãos fica só a melhor. Cada uma é enquadrada sem o
   * título e os botões do painel. As fotos de antes vão para a subpasta "anteriores" (nada é apagado).
   */
  const sharpness = (file: string): number => {
    const px = nativeImage.createFromPath(file).resize({ width: SHARP_W, height: SHARP_H, quality: 'better' }).toBitmap()
    const gray = new Uint8Array(SHARP_W * SHARP_H)
    for (let i = 0; i < gray.length; i++) gray[i] = Math.round(px[i * 4] * 0.114 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.299)
    return sharpArea(gray)
  }
  const poseFrame = (file: string): PoseFrame => {
    const bmp = nativeImage.createFromPath(file).resize({ width: POSE_W, height: POSE_H, quality: 'better' }).toBitmap()
    const rgb = new Uint8Array(POSE_W * POSE_H * 3)
    // o bitmap do Electron vem em BGRA
    for (let i = 0; i < POSE_W * POSE_H; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = bmp[i * 4 + 2 - c]
    return { rgb }
  }
  const keepBest = async (folderName: string, taken: string[]) => {
    const src = await shotsDir()
    const dir = shotsTarget(folderName)
    const label = (f: string) => /^forja_\d+_(.+?)_\d{4}\./.exec(f)?.[1] ?? f.replace(/\.\w+$/, '')
    const groups = new Map<string, string[]>()
    for (const f of taken) if (!isBlank(shotSig(join(src, f)))) groups.set(label(f), [...(groups.get(label(f)) ?? []), f])
    const chosen: { label: string; file: string }[] = []
    const spare: { label: string; file: string }[] = []
    let low = false
    for (const [name, list] of groups) {
      if (name.startsWith('personagem') && list.length > 1) {
        // a pose que mostra melhor a arma (aprendida nas fotos só da arma, a de lado primeiro)
        const angles = [...groups].filter(([l]) => /^(lateral|frente|tras)_/.test(l)).map(([, l]) => l[0])
        const poses = weaponPoses(angles.map((f) => poseFrame(join(src, f))), list.map((f) => poseFrame(join(src, f))))
        const order = poses?.map((_, i) => i).sort((a, b) => poses[b].score - poses[a].score) ?? []
        const top = poses && poses[order[0]].score > 0 ? order[0] : calmest(list.map((f) => shotSig(join(src, f))))
        low = !!poses && poses[top].height > LOW_WEAPON
        chosen.push({ label: name, file: list[top] })
        // mais duas poses diferentes ficam guardadas, para quem preferir outra
        const sigs = new Map(order.map((i) => [i, shotSig(join(src, list[i]))]))
        const kept = [top]
        for (const i of order) if (kept.length < 3 && kept.every((k) => shotDiff(sigs.get(k)!, sigs.get(i)!) > SAME_POSE)) kept.push(i)
        for (const i of kept.slice(1)) spare.push({ label: name, file: list[i] })
        log('info', `Fotos no CS2: pose do personagem ${top + 1} de ${list.length}${poses ? ` (nota ${Math.round(poses[top].score)})` : ' (a mais calma: não deu para reconhecer a arma)'}`)
        continue
      }
      chosen.push({ label: name, file: list.length > 1 ? list[bestInHands(list.map((f) => sharpness(join(src, f))))] : list[0] })
    }
    // conferência final: se dois ângulos saíram iguais (ex.: o jogo não girou a arma), fica um só
    const keep = pickShots(chosen.map((c) => shotSig(join(src, c.file))), { same: SAME_POSE })
    const old = existsSync(dir) ? readdirSync(dir).filter(isPhoto) : []
    let n = nextShot(dir)
    if (old.length) {
      mkdirSync(join(dir, 'anteriores'), { recursive: true })
      for (const f of old) {
        const to = existsSync(join(dir, 'anteriores', f)) ? `${Date.now()}_${f}` : f
        renameSync(join(dir, f), join(dir, 'anteriores', to))
      }
    }
    mkdirSync(dir, { recursive: true })
    const cropped = (c: { label: string; file: string }) => {
      const img = nativeImage.createFromPath(join(src, c.file))
      const { width, height } = img.getSize()
      return img.crop(c.label.startsWith('personagem') ? characterCrop(width, height, { pistol: isPistol(folderName), low }) : cleanCrop(c.label, width, height, isLongWeapon(folderName)))
    }
    chosen.forEach((c, i) => {
      if (!keep[i]) return
      writeFileSync(join(dir, `foto_${String(n++).padStart(2, '0')}_${c.label}.png`), cropped(c).toPNG())
    })
    if (spare.length) {
      const other = join(dir, 'outras poses')
      mkdirSync(other, { recursive: true })
      for (const c of spare) writeFileSync(join(other, `foto_${String(n++).padStart(2, '0')}_${c.label}.png`), cropped(c).toPNG())
    }
    for (const f of taken) rmSync(join(src, f), { force: true })
    const files = readdirSync(dir).filter(isPhoto).sort()
    log('info', `Fotos no CS2: ${taken.length} tirada(s), ${files.length} escolhida(s) em ${dir}; ${old.length} anterior(es) guardada(s)`)
    return { dir, files, removed: taken.length - files.length, archived: old.length }
  }
  handle(IPC.publishCollectShots, (folderName: string) => collectShots(folderName))
  // Fotos no próprio CS2: a Forja passa pelas vistas do Inspect e tira as fotos sozinha
  /** Botão da vista aceso = quadrado branco com o desenho escuro; apagado = fundo escuro com o desenho branco. */
  const buttonOn = (file: string, x: number, y: number): boolean => {
    const img = nativeImage.createFromPath(file)
    const { width, height } = img.getSize()
    const r = Math.round((14 * height) / 960)
    if (x < r || y < r || x + r > width || y + r > height) return true
    const px = img.crop({ x: x - r, y: y - r, width: r * 2, height: r * 2 }).toBitmap()
    let light = 0
    for (let i = 0; i < px.length; i += 4) if ((px[i] + px[i + 1] + px[i + 2]) / 3 > 200) light++
    return light / (px.length / 4) > 0.5
  }
  /** Processo do CS2 (para achar a janela do jogo). Nos testes não há jogo: devolve null. */
  const findCs2Pid = async (): Promise<number | null> => {
    try {
      const { stdout } = await promisify(execFile)('tasklist', ['/FI', 'IMAGENAME eq cs2.exe', '/NH', '/FO', 'CSV'], { windowsHide: true })
      const m = /"cs2\.exe","(\d+)"/i.exec(stdout)
      return m ? Number(m[1]) : null
    } catch {
      return null
    }
  }
  const cs2Pid = async (): Promise<number | null> => {
    if (process.platform !== 'win32' || process.env.FORJA_TEST_HIDDEN) return null
    const pid = await findCs2Pid()
    if (pid) return pid
    throw new Error('O CS2 não está aberto. Abra o editor (passo 5), clique na skin e em Inspect, e tente de novo.')
  }
  /** Deixa a skin no Inspect sozinha: abre o CS2 no editor se precisar, abre a skin e aperta Inspect. */
  const inspectItem = async (item: string): Promise<void> => {
    if (process.env.FORJA_TEST_HIDDEN) {
      await withWorkshop((ui) => ui.openItem(item))
      return
    }
    if (process.platform !== 'win32') return
    const dirs = await addonDirs()
    if (!(await findCs2Pid())) {
      const exe = await cs2Exe()
      if (!exe) throw new Error('Não achei o CS2 instalado. Abra o editor pela Steam (Launch CS2 Workshop Tools) e tente de novo.')
      log('info', 'Fotos no CS2: abrindo o CS2 no Item Editor')
      if (resetHalfCompiled(dirs, item)) log('info', `Fotos no CS2: ${item} estava compilada pela metade; o editor vai refazer`)
      startItemEditor(exe)
    }
    // abre a skin e aperta Inspect; logo depois de abrir o editor pode ignorar o Inspect, então confere
    // no console do jogo ("Inspect: <skin>") e aperta de novo se precisar
    const inspected = async (ms: number): Promise<boolean> => {
      const end = Date.now() + ms
      while (Date.now() < end) {
        try {
          const v = await Vcon.connect(vconPort)
          const now = lastInspected(v.history)
          v.close()
          if (now === item) return true
        } catch {
          // o jogo ainda está abrindo
        }
        await new Promise((r) => setTimeout(r, 2000))
      }
      return false
    }
    let ok = false
    let missing = 0
    for (let i = 0; i < 6 && !ok; i++) {
      await retryWhileOpening(() => withWorkshop((ui) => ui.openItem(item)), {
        tries: 12,
        wait: () => new Promise((r) => setTimeout(r, 6000)),
        // logo que abre, a lista de skins ainda está enchendo e a busca não acha nada: só vale depois de insistir
        fatal: (m) => /não está no editor do CS2/.test(m) && ++missing >= 5,
        alive: async () => !!(await findCs2Pid()),
        closed: 'O CS2 foi fechado antes de tirar as fotos. Clique em "Tirar fotos no CS2" de novo e deixe o jogo aberto até a Forja voltar.'
      })
      ok = await inspected(20000)
    }
    if (!ok) throw new Error(`O editor do CS2 não abriu o Inspect de "${item}". Clique na skin e em Inspect no editor, e tente de novo.`)
    // logo depois de abrir, o editor compila a skin (a arma fica rosa até o material ficar pronto)
    const end = Date.now() + 60000
    while (!materialReady(dirs, item) && Date.now() < end) await new Promise((r) => setTimeout(r, 1000))
    if (!materialReady(dirs, item)) throw new Error('O editor do CS2 não terminou de preparar esta skin (a arma ficaria rosa nas fotos). Feche o CS2 e clique em "Tirar fotos no CS2" de novo.')
    await new Promise((r) => setTimeout(r, 6000))
  }
  const forjaWindow = () => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
    return { win, hwnd: win && process.platform === 'win32' ? win.getNativeWindowHandle().readBigUInt64LE(0).toString() : null }
  }
  const vconPort = process.env.FORJA_TEST_VCON_PORT ? Number(process.env.FORJA_TEST_VCON_PORT) : undefined
  handle(IPC.publishShootInGame, async (folderName: string, item?: string) => {
    const { win, hwnd: forjaHwnd } = forjaWindow()
    if (item) await inspectItem(String(item))
    // um mapa por skin: olha o que as outras skins já usaram e pega um dos menos usados
    const root = join(shotsTarget(folderName), '..')
    const photos = existsSync(root)
      ? readdirSync(root, { withFileTypes: true })
          .flatMap((e) => (e.isDirectory() ? readdirSync(join(root, e.name)).map((f) => ({ f, t: statSync(join(root, e.name, f)).mtimeMs })) : []))
          .sort((a, b) => a.t - b.t)
          .map((x) => x.f)
      : []
    const map = chooseMap(photos)
    const src = await shotsDir()
    const blanks: string[] = []
    const blank = (f: string) => {
      const b = isBlank(shotSig(join(src, f)))
      if (b) blanks.push(f)
      return b
    }
    const r = await shootInGame({ map, long: isLongWeapon(folderName), pistol: isPistol(folderName), bothSides: isBothSidesPistol(folderName), side: sideTurn(folderName), buttonOn: (f, x, y) => buttonOn(join(src, f), x, y), isBlank: blank, diff: (a, b) => shotDiff(shotSig(join(src, a)), shotSig(join(src, b))), port: vconPort, cs2Pid: await cs2Pid(), forjaHwnd, expectedItem: item ? String(item) : undefined, fast: !!vconPort })
    if (!process.env.FORJA_TEST_HIDDEN) win?.focus()
    log('info', `Fotos no CS2 (${r.inspected}): ${r.files.length} tirada(s)`)
    if (!r.files.length) throw new Error('O jogo não salvou nenhuma foto. Confira se a arma aparece no Inspect e tente de novo.')
    const c = await keepBest(folderName, r.files)
    for (const f of [...blanks, ...r.probes]) rmSync(join(src, f), { force: true })
    return { ...c, taken: r.files.length, inspected: r.inspected }
  })
  // ---------- envio pela janela oficial do CS2 (Workshop Manager) ----------
  let wsUi: WorkshopUi | null = null
  const workshopUi = async (): Promise<WorkshopUi> => {
    if (!wsUi)
      wsUi = process.env.FORJA_TEST_HIDDEN
        ? fakeWorkshopUi({ doc: `C:/fake/paintkits/${process.env.FORJA_TEST_WS_ITEM ?? 'skin'}.econitem`, nextId: '3900000001' })
        : await startWorkshopUi()
    return wsUi
  }
  /** Roda um comando no Workshop Manager; se der erro, religa o ajudante na próxima vez. */
  const withWorkshop = async <T>(fn: (ui: WorkshopUi) => Promise<T>): Promise<T> => {
    const ui = await workshopUi()
    try {
      return await fn(ui)
    } catch (e) {
      if (!process.env.FORJA_TEST_HIDDEN) {
        ui.stop()
        wsUi = null
      }
      throw e
    }
  }
  /** Volta a Forja para a frente depois de mexer nas janelas do CS2 (o focus() do Electron perde para o bloqueio do Windows). */
  const bringForjaBack = async (): Promise<void> => {
    if (process.env.FORJA_TEST_HIDDEN) return
    const { win, hwnd } = forjaWindow()
    if (hwnd && wsUi) await wsUi.front(hwnd).catch(() => undefined)
    win?.focus()
  }
  handle(IPC.publishWorkshopPrepare, async (fill: WorkshopFill) => {
    const f: WorkshopFill = {
      item: String(fill.item),
      title: String(fill.title).slice(0, 128),
      description: String(fill.description).slice(0, 8000),
      visibility: fill.visibility === 'Public' || fill.visibility === 'Friends-Only' ? fill.visibility : 'Hidden',
      weapon: String(fill.weapon ?? ''),
      callToArms: fill.callToArms ? String(fill.callToArms) : undefined
    }
    if (!f.title.trim()) throw new Error('Preencha o título da skin (passo 2) antes de enviar.')
    // miniatura na Steam: a foto de lado da skin, em 16:9 e sem os textos do painel; sem ela, a tela do Inspect
    let cover: WorkshopCover = null
    const photo = fill.folderName ? coverFile(String(fill.folderName)) : null
    if (!photo) try {
      const { hwnd } = forjaWindow()
      await shootInGame({ port: vconPort, cs2Pid: await cs2Pid(), forjaHwnd: hwnd, expectedItem: f.item, plan: [{ kind: 'view', view: 'arma', wait: 1500 }], fast: !!vconPort })
      cover = 'inspect'
    } catch (e) {
      log('warn', `Capa do envio: não consegui pôr a arma de lado (${(e as Error).message})`)
    }
    const form = await withWorkshop(async (ui) => {
      const r = await ui.prepare(f)
      if (photo)
        try {
          await ui.cover(photo)
          cover = 'foto'
        } catch (e) {
          log('warn', `Miniatura do envio: ${(e as Error).message}`)
        }
      else if (cover) await ui.capture()
      return r
    })
    await bringForjaBack()
    log('info', `Envio preenchido no CS2: ${form.title} (${form.files.length} arquivo(s), ${form.size})`)
    return { form, cover }
  })
  handle(IPC.publishWorkshopSubmit, async (title: string) => {
    log('info', `Envio para a Workshop confirmado na Forja: ${title}`)
    const r = await withWorkshop((ui) => ui.submit(String(title)))
    await bringForjaBack()
    log(r.ok ? 'info' : 'warn', `Envio para a Workshop: ${r.ok ? 'ok' : 'falhou'} id=${r.id ?? '-'} ${r.messages.join(' | ')}`)
    return r
  })
  handle(IPC.publishWorkshopCancel, () => withWorkshop((ui) => ui.cancel()))
  handle(IPC.publishUploadPreviews, async (itemId: string, folderName: string, skip?: string[]) => {
    const dir = shotsTarget(folderName)
    if (!existsSync(dir)) throw new Error('Ainda não há fotos desta skin. Tire as fotos no CS2 (passo 3).')
    const done = new Set(Array.isArray(skip) ? skip.map(String) : [])
    const folder = sortShots(readdirSync(dir))
    const names = folder.filter((f) => !done.has(f))
    if (!names.length) throw new Error(done.size ? 'Todas as fotos desta skin já foram enviadas para a Steam.' : 'Ainda não há fotos desta skin. Tire as fotos no CS2 (passo 3).')
    const big = names.filter((f) => statSync(join(dir, f)).size > 8 * 1024 * 1024)
    if (big.length) throw new Error(`Foto maior que 8 MB (limite da Steam): ${big.join(', ')}`)
    const r = await uploadPreviews({ itemId: String(itemId), files: names.map((f) => join(dir, f)), folder, hidden: !!process.env.FORJA_TEST_HIDDEN })
    log('info', `Fotos na Steam (item ${itemId}): ${r.uploaded.length} enviada(s), ${r.failed.length} com problema; ordem ${r.ordered ? 'gravada' : 'não gravada'}`)
    const base = (f: string) => f.split(/[\\/]/).pop() ?? f
    return { ordered: r.ordered, uploaded: r.uploaded.map(base), failed: r.failed.map((x) => ({ file: base(x.file), reason: x.reason })) }
  })
  handle(IPC.publishListShots, (folderName: string) => {
    const dir = shotsTarget(folderName)
    if (!existsSync(dir)) return []
    return sortShots(readdirSync(dir)).map((name) => {
        // o GIF dos desgastes vai inteiro, para aparecer mexendo
        if (/\.gif$/i.test(name)) return { name, thumb: `data:image/gif;base64,${readFileSync(join(dir, name)).toString('base64')}` }
        const img = nativeImage.createFromPath(join(dir, name))
        return { name, thumb: img.isEmpty() ? '' : `data:image/jpeg;base64,${img.resize({ width: 240 }).toJPEG(75).toString('base64')}` }
      })
  })
  handle(IPC.publishDeleteShot, (folderName: string, name: string) => {
    const n = String(name)
    if (!/^[\p{L}\p{N}_\- .]{1,120}\.(png|jpe?g|gif)$/iu.test(n) || n.includes('..')) throw new Error('Foto inválida.')
    rmSync(join(shotsTarget(folderName), n), { force: true })
  })
  handle(IPC.publishOpenShots, async (folderName: string) => {
    const dir = shotsTarget(folderName)
    if (!existsSync(dir)) throw new Error('Ainda não há fotos desta skin.')
    if (process.env.FORJA_TEST_HIDDEN) return
    const err = await shell.openPath(dir)
    if (err) throw new Error(err)
  })

  // ---------- atualizações ----------
  handle(IPC.updatesCheck, () => listReleases(d.fetch, settings().updatesRepo, app.getVersion()))
  handle(IPC.updatesInstall, async (version: string) => {
    const info = await listReleases(d.fetch, settings().updatesRepo, app.getVersion())
    const rel = info.releases.find((r) => r.version === String(version))
    if (!rel) throw new Error('Versão não encontrada.')
    const file = await downloadRelease(d.fetch, rel, join(d.dataDir, 'updates'))
    log('info', `Instalador ${rel.version} conferido (SHA-256) em ${file}`)
    if (process.env.FORJA_TEST_NO_LAUNCH) return { ok: true, message: `Instalador conferido: ${file}` }
    const err = await shell.openPath(file)
    if (err) throw new Error(`Não foi possível abrir o instalador: ${err}`)
    return { ok: true, message: `O instalador da versão ${rel.version} foi aberto. Seus projetos não são apagados.` }
  })

  // ---------- regras atualizáveis sem nova versão do app ----------
  handle(IPC.rulesImport, async () => {
    const file = process.env.FORJA_TEST_RULES_FILE ?? (await dialog.showOpenDialog({ title: t('Arquivo de regras (cs2-workshop.json)'), filters: [{ name: t('Regras'), extensions: ['json'] }], properties: ['openFile'] })).filePaths[0]
    if (!file) return null
    const next = validateRules(JSON.parse(readFileSync(file, 'utf8')))
    const cur = d.getRules()
    if (next.version <= cur.version) throw new Error(`Este arquivo é a versão ${next.version}; a Forja já usa a versão ${cur.version}.`)
    const dir = join(d.dataDir, 'rules')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'cs2-workshop.json'), JSON.stringify(next, null, 2))
    d.setRules(next)
    log('info', `Regras atualizadas para a versão ${next.version}`)
    return next
  })
}
