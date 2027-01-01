// Processo principal do Electron: janela, segurança e canais IPC.

import { app, BrowserWindow, dialog, ipcMain, net, shell } from 'electron'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { SaveDocumentInput } from '@shared/document'
import type { NewProjectInput, RulesFile } from '@shared/types'
import { ForjaDb } from './db'
import { DocumentStore, TemplateStore } from './documents'
import { buildEnvironmentReport } from './env/environment'
import { getLang, t } from '@shared/i18n'
import { applyLanguage } from './language'
import { initLog, log } from './log'
import { ModelService } from './models/service'
import { findVrfCli, installVrf, VRF_VERSION, vrfVersion } from './models/vrf'
import { detectWorkshopEnvironment } from './env/steam'
import { loadRules } from './rules'
import { registerStageIpc } from './ipcStages'
import { cs2Exe, ITEM_EDITOR_ARGS, startItemEditor } from './cs2/launch'
import { execFile, spawn as spawnChild, spawnSync } from 'node:child_process'
import { existsSync as fileExists } from 'node:fs'
import { cleanServicesConfig, LocalServices, serviceDefs, type ServiceId, type ServicesConfig } from './services/localServices'
import type { AppSettings } from '@shared/types'

// Pasta de dados separada quando FORJA_DATA_DIR é definido (usado nos testes automáticos).
if (process.env.FORJA_DATA_DIR) app.setPath('userData', process.env.FORJA_DATA_DIR)

// Em notebooks com duas placas, pede ao Windows a placa de alto desempenho (dedicada).
app.commandLine.appendSwitch('force_high_performance_gpu')

const dataDir = app.getPath('userData')
mkdirSync(dataDir, { recursive: true })
const logFile = initLog(dataDir)
let db: ForjaDb
let docs: DocumentStore
let rules: RulesFile

const appRoots = () => (app.isPackaged ? [process.resourcesPath] : [app.getAppPath()])
const vrfCli = () => findVrfCli(dataDir, appRoots())
const models = new ModelService(join(dataDir, 'cache', 'models'), vrfCli)

async function readerStatus() {
  const cli = vrfCli()
  return { installed: !!cli, version: cli ? await vrfVersion(cli) : null, expectedVersion: VRF_VERSION }
}

function bundledRulesDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'rules') : join(app.getAppPath(), 'rules')
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#111317',
    title: 'Forja',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })
  if (process.env.FORJA_TEST_HIDDEN === '1') {
    // Testes automáticos: a janela existe e desenha normalmente (WebGL, capturas), mas fica fora da
    // tela, sem foco e sem ícone na barra de tarefas — não pisca na frente do usuário.
    win.setSkipTaskbar(true)
    win.setFocusable(false)
    win.setPosition(-32000, -32000)
    win.once('ready-to-show', () => win.showInactive())
  } else win.once('ready-to-show', () => win.show())

  // Antes de fechar, a interface salva o que estiver aberto. Se não responder em 8 s, fecha assim mesmo.
  let closeAllowed = false
  win.on('close', (e) => {
    if (closeAllowed) return
    e.preventDefault()
    const done = () => {
      closeAllowed = true
      clearTimeout(timer)
      if (!win.isDestroyed()) win.close()
    }
    const timer = setTimeout(() => {
      log('warn', 'A interface não confirmou o salvamento a tempo; fechando.')
      done()
    }, 8000)
    ipcMain.once(IPC.appCloseReady, done)
    win.webContents.send(IPC.appBeforeClose)
  })

  // Links externos abrem no navegador do sistema, nunca dentro do app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}

/** Registra um canal IPC com log de erros. Erros chegam à interface como mensagem simples. */
function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return await fn(...(args as A))
    } catch (err) {
      log('error', `${channel}: ${(err as Error).stack ?? err}`)
      throw new Error((err as Error).message)
    }
  })
}

function registerIpc(): void {
  handle(IPC.envScan, () => buildEnvironmentReport(dataDir, readerStatus))
  handle(IPC.envOpenWorkshopTools, async () => {
    // Abre a janela de opções de inicialização do CS2 na Steam; o usuário escolhe "Workshop Tools".
    await shell.openExternal('steam://launch/730/dialog')
    return { ok: true, message: 'A Steam vai mostrar as opções do CS2. Escolha "Launch CS2 Workshop Tools".' }
  })
  handle(IPC.envLaunchItemEditor, async () => {
    // mesmas opções que o "Launch Workshop Item Tools" usa: o CS2 abre direto no Item Editor
    const args = ITEM_EDITOR_ARGS
    if (testMode) return { ok: true, message: `teste: cs2.exe ${args.join(' ')}` }
    // direto pelo cs2.exe (com a Steam aberta): o link steam://run com opções faz a Steam pedir confirmação
    const exe = await cs2Exe()
    if (!exe) {
      await shell.openExternal('steam://launch/730/dialog')
      return { ok: true, message: 'Não achei o cs2.exe: a Steam vai mostrar as opções do CS2. Escolha "Launch CS2 Workshop Tools".' }
    }
    const running = await new Promise<boolean>((resolve) =>
      execFile('tasklist', ['/FI', 'IMAGENAME eq cs2.exe', '/NH'], { windowsHide: true }, (_e, out) => resolve(/cs2\.exe/i.test(String(out ?? ''))))
    )
    if (running) return { ok: false, message: 'O CS2 já está aberto. Feche o jogo e clique de novo (o editor só abre com o CS2 fechado).' }
    startItemEditor(exe)
    return { ok: true, message: 'O CS2 está abrindo no Workshop Item Editor (leva cerca de 1 minuto).' }
  })
  handle(IPC.projectsList, () => db.listProjects())
  const templates = new TemplateStore(join(dataDir, 'templates'))
  handle(IPC.projectsCreate, (input: NewProjectInput) => {
    if (!rules.weapons.some((w) => w.id === input?.weaponId)) throw new Error('Arma desconhecida.')
    const tpl = input.templateId ? templates.list().find((t) => t.id === input.templateId) : null
    if (input.templateId && !tpl) throw new Error('Template não encontrado.')
    const p = db.createProject({ ...input, docSize: tpl ? tpl.width : input.docSize })
    if (tpl) templates.apply(tpl.id, docs, p.id)
    return p
  })
  handle(IPC.projectsUpdate, (id: number, info: { folder?: string; tags?: string[]; theme?: string }) => db.updateProjectInfo(Number(id), info ?? {}))
  handle(IPC.projectsDuplicate, (id: number) => {
    const copy = db.duplicateProject(Number(id))
    docs.copyDocument(Number(id), copy.id)
    log('info', `Projeto ${id} duplicado como ${copy.id}`)
    return copy
  })
  handle(IPC.projectsExport, async (id: number) => {
    const p = db.getProject(Number(id))
    if (!p) throw new Error('Projeto não encontrado.')
    const bundle = {
      format: 'forja-project',
      version: 1,
      exportedAt: new Date().toISOString(),
      app: app.getVersion(),
      project: { name: p.name, weaponId: p.weaponId, finishStyle: p.finishStyle, theme: p.theme, folder: p.folder, tags: p.tags, docSize: p.docSize },
      data: db.allProjectData(p.id),
      document: docs.bundle(p.id)
    }
    const fileName = `${p.name.replace(/[<>:"/\\|?*]+/g, '_')}.forja`
    let target: string | undefined
    if (process.env.FORJA_TEST_EXPORT_DIR) target = join(process.env.FORJA_TEST_EXPORT_DIR, fileName)
    else {
      const r = await dialog.showSaveDialog({ title: t('Exportar projeto'), defaultPath: join(app.getPath('documents'), fileName), filters: [{ name: t('Projeto da Forja'), extensions: ['forja'] }] })
      if (r.canceled || !r.filePath) return null
      target = r.filePath
    }
    writeFileSync(target, JSON.stringify(bundle))
    log('info', `Projeto ${p.id} exportado para ${target}`)
    return target
  })
  handle(IPC.projectsImport, async () => {
    let file = process.env.FORJA_TEST_PROJECT_FILE
    if (!file) {
      const r = await dialog.showOpenDialog({ title: t('Importar projeto'), properties: ['openFile'], filters: [{ name: t('Projeto da Forja'), extensions: ['forja'] }] })
      if (r.canceled || !r.filePaths[0]) return null
      file = r.filePaths[0]
    }
    if (statSync(file).size > 1024 * 1024 * 1024) throw new Error('Arquivo grande demais.')
    const b = JSON.parse(readFileSync(file, 'utf8')) as { format?: string; version?: number; project?: NewProjectInput; data?: Record<string, unknown>; document?: { meta: unknown; layers: Record<string, string> } | null }
    if (b.format !== 'forja-project' || b.version !== 1 || !b.project) throw new Error('Não é um arquivo de projeto da Forja.')
    if (!rules.weapons.some((w) => w.id === b.project!.weaponId)) throw new Error('O projeto usa uma arma desconhecida.')
    const p = db.createProject({ name: String(b.project.name).slice(0, 120), weaponId: b.project.weaponId, finishStyle: String(b.project.finishStyle), theme: String(b.project.theme ?? ''), folder: b.project.folder, tags: b.project.tags, docSize: b.project.docSize })
    try {
      if (b.document) docs.writeBundle(p.id, b.document)
      for (const [k, v] of Object.entries(b.data ?? {})) if (['concept', 'references', 'inspection', 'publish', 'assistant', 'notes'].includes(k)) db.setProjectData(p.id, k, v)
    } catch (e) {
      db.removeProject(p.id) // projeto incompleto vai para a lixeira, não fica pela metade na lista
      throw new Error(`Arquivo de projeto inválido: ${(e as Error).message}`)
    }
    log('info', `Projeto importado de ${file} como ${p.id}`)
    return db.getProject(p.id)
  })
  handle(IPC.templatesList, () => templates.list())
  handle(IPC.templatesSave, (projectId: number, name: string) => templates.save(docs, Number(projectId), String(name ?? '')))
  handle(IPC.templatesRemove, (id: string) => templates.remove(String(id)))
  handle(IPC.projectsRename, (id: number, name: string) => db.renameProject(Number(id), String(name)))
  handle(IPC.projectsRemove, (id: number) => db.removeProject(Number(id)))
  handle(IPC.rulesGet, () => rules)
  handle(IPC.docLoad, (projectId: number) => {
    if (!db.getProject(Number(projectId))) throw new Error('Projeto não encontrado.')
    return docs.load(Number(projectId))
  })
  handle(IPC.docSave, (projectId: number, input: SaveDocumentInput) => {
    const id = Number(projectId)
    if (!db.getProject(id)) throw new Error('Projeto não encontrado.')
    const savedAt = docs.save(id, input)
    db.touchProject(id)
    return savedAt
  })
  // Teste automático: FORJA_TEST_IMPORT_FILE pode listar vários arquivos separados por "|", usados em ordem.
  let testImportIndex = 0
  handle(IPC.filesImportImage, async () => {
    const testFiles = process.env.FORJA_TEST_IMPORT_FILE?.split('|').filter(Boolean) ?? []
    let file = testFiles.length ? testFiles[Math.min(testImportIndex++, testFiles.length - 1)] : undefined
    if (!file) {
      const win = BrowserWindow.getFocusedWindow()
      const opts = { title: t('Importar imagem'), properties: ['openFile' as const], filters: [{ name: t('Imagens'), extensions: ['png', 'jpg', 'jpeg', 'tga', 'webp', 'psd'] }] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      file = r.filePaths[0]
    }
    if (!/\.(png|jpe?g|tga|webp|psd)$/i.test(file)) throw new Error('Formato não suportado. Use PNG, JPG, TGA, WEBP ou PSD.')
    if (statSync(file).size > 256 * 1024 * 1024) throw new Error('Imagem grande demais (máximo de 256 MB).')
    log('info', `Importando imagem ${basename(file)}`)
    return { name: basename(file), bytes: readFileSync(file) }
  })
  handle(IPC.filesExport, async (defaultName: string, bytes: Uint8Array) => {
    const ext = extname(String(defaultName)).slice(1).toLowerCase()
    if (!['tga', 'png'].includes(ext)) throw new Error('Exportação só em TGA ou PNG.')
    const safeName = basename(String(defaultName)).replace(/[<>:"/\\|?*]/g, '_')
    let target: string
    if (process.env.FORJA_TEST_EXPORT_DIR) {
      target = join(process.env.FORJA_TEST_EXPORT_DIR, safeName)
    } else {
      const win = BrowserWindow.getFocusedWindow()
      const opts = { title: t('Exportar textura'), defaultPath: join(app.getPath('documents'), safeName), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return null
      target = r.filePath
    }
    writeFileSync(target, Buffer.from(bytes))
    log('info', `Exportado ${target}`)
    return target
  })
  handle(IPC.modelsStatus, readerStatus)
  handle(IPC.modelsClearCache, () => {
    // cache refeito sozinho a partir do CS2 instalado; os projetos não ficam aqui
    rmSync(join(dataDir, 'cache', 'models'), { recursive: true, force: true })
    log('info', 'Cache de modelos apagado (será refeito quando preciso)')
  })
  handle(IPC.modelsInstall, async () => {
    log('info', 'Instalando o leitor de modelos (Source2Viewer CLI)')
    await installVrf(join(dataDir, 'tools', 'source2viewer'), async (url) => {
      const res = await net.fetch(url)
      if (!res.ok) throw new Error(`Download falhou (HTTP ${res.status}). Verifique a internet.`)
      return new Uint8Array(await res.arrayBuffer())
    })
    return readerStatus()
  })
  handle(IPC.modelsLoad, async (weaponId: string) => {
    const env = await detectWorkshopEnvironment()
    if (!env.cs2Path) throw new Error('CS2 não encontrado. Os modelos oficiais vêm do jogo instalado.')
    const cs2 = { path: env.cs2Path, buildId: env.cs2BuildId }
    const t0 = Date.now()
    const r = await models.model(cs2, String(weaponId))
    log('info', `Modelo ${weaponId} (${r.modelPath}) ${r.fromCache ? 'do cache' : 'extraído'} em ${Date.now() - t0} ms`)
    return { weaponId: String(weaponId), modelPath: r.modelPath, cs2Build: cs2.buildId, bytes: r.bytes, fromCache: r.fromCache }
  })
  handle(IPC.modelsCompositeInputs, async (weaponId: string) => {
    const env = await detectWorkshopEnvironment()
    if (!env.cs2Path) throw new Error('CS2 não encontrado. As texturas de desgaste vêm do jogo instalado.')
    const cs2 = { path: env.cs2Path, buildId: env.cs2BuildId }
    const id = String(weaponId)
    const t0 = Date.now()
    const r = await models.compositeInputs(cs2, id)
    const textures: Record<string, Uint8Array> = {}
    for (const [key, file] of Object.entries(r.files)) textures[key] = readFileSync(models.compositeFile(cs2, id, file))
    log('info', `Texturas de composição ${id} ${r.fromCache ? 'do cache' : 'extraídas'} em ${Date.now() - t0} ms (${Object.keys(textures).join(', ')})`)
    return { weaponId: id, uvScale: r.uvScale, weaponLength: r.weaponLength, textures, sources: r.sources, fromCache: r.fromCache }
  })
  handle(IPC.modelsStyleAsset, async (runtimePath: string) => {
    const env = await detectWorkshopEnvironment()
    if (!env.cs2Path) throw new Error('CS2 não encontrado.')
    return models.styleAsset({ path: env.cs2Path, buildId: env.cs2BuildId }, String(runtimePath))
  })
  registerStageIpc(
    {
      handle,
      db: () => db,
      docs: () => docs,
      setDocs: (d) => (docs = d),
      makeDocs: (root) => new DocumentStore(root),
      dataDir,
      fetch: (url, init) => net.fetch(url, init),
      getRules: () => rules,
      setRules: (r) => (rules = r),
      // gerador no modo lento: fecha e abre de novo (com a placa livre ele volta à velocidade normal)
      restartImage: async () => {
        if (testMode) return
        log('warn', 'Gerador de imagem lento demais: reiniciando o Forge')
        services.stop('a1111')
        await new Promise((r) => setTimeout(r, 3_000))
        await services.start('a1111')
      }
    },
    IPC
  )
  handle(IPC.appInfo, () => ({ version: app.getVersion(), dataDir, logFile }))

  // ---------- serviços de IA no PC ----------
  const sid = (id: unknown): ServiceId => {
    if (id !== 'ollama' && id !== 'lmstudio' && id !== 'a1111') throw new Error('Serviço desconhecido.')
    return id
  }
  handle(IPC.servicesList, () => services.status())
  handle(IPC.servicesStart, async (id: string) => {
    await services.start(sid(id))
    // espera um pouco o serviço responder
    for (let i = 0; i < 20; i++) {
      const st = await services.status()
      if (st.find((s) => s.id === id)?.running) return st
      await new Promise((r) => setTimeout(r, 500))
    }
    return services.status()
  })
  handle(IPC.servicesStop, (id: string) => {
    services.stop(sid(id))
    return services.status()
  })
  handle(IPC.servicesConfig, (id: string, cfg: { autoStart: boolean; path?: string }) => {
    const cur = servicesConfig()
    const next = cleanServicesConfig({ ...cur, [sid(id)]: { ...cur[sid(id)], ...cfg } })
    db.setSetting('localServices', next)
    if (next[sid(id)]?.autoStart) void services.tick()
    return services.status()
  })
  handle(IPC.servicesPickPath, async () => {
    const win = BrowserWindow.getFocusedWindow()
    const opts = { title: t('Escolha o webui-user.bat do Automatic1111 / Forge'), properties: ['openFile' as const], filters: [{ name: t('Arquivo de início'), extensions: ['bat', 'cmd'] }] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
}

/** Configuração dos serviços; na primeira vez, liga os que estão instalados (Ollama, LM Studio). */
function servicesConfig(): ServicesConfig {
  const saved = db?.getSetting<ServicesConfig>('localServices')
  if (saved) return cleanServicesConfig(saved)
  const defs = serviceDefs({ env: process.env, exists: fileExists })
  const first: ServicesConfig = {}
  for (const d of defs) if (d.id !== 'a1111' && d.launch(undefined)) first[d.id] = { autoStart: true }
  db?.setSetting('localServices', first)
  return first
}

// Nos testes automáticos nada é aberto nem fechado de verdade (só as consultas de estado).
// FORJA_REAL_TEAM: criação de verdade com a janela escondida — aí a IA local (Ollama, Forge) abre normalmente
const testMode = !!process.env.FORJA_TEST_HIDDEN && !process.env.FORJA_REAL_TEAM
const services = new LocalServices(
  {
    env: process.env,
    exists: fileExists,
    spawn: (l) => {
      if (testMode) return null
      // sem "detached": o serviço ganha um console ESCONDIDO que os processos filhos dele herdam
      // (com detached, cada processo interno do Ollama abria uma janela de prompt nova)
      // sem NoDefaultCurrentDirectoryInExePath: com ela o cmd não acha os .bat da própria pasta
      // (o run.bat do Forge chama "environment.bat" e "webui-user.bat" pelo nome) e o Forge não abre
      const env: NodeJS.ProcessEnv = { ...process.env, ...l.env }
      delete env.NoDefaultCurrentDirectoryInExePath
      const c = spawnChild(l.cmd, l.args, { cwd: l.cwd, env, detached: false, windowsHide: true, stdio: 'ignore' })
      c.on('error', (e) => log('warn', `Não deu para abrir ${l.cmd}: ${e.message}`))
      c.unref()
      return c.pid ?? null
    },
    run: (l) => {
      if (!testMode) spawnSync(l.cmd, l.args, { cwd: l.cwd, windowsHide: true, timeout: 15_000 })
    },
    killTree: (pid) => {
      if (!testMode) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 })
    },
    killImage: (name) => {
      if (!testMode) spawnSync('taskkill', ['/IM', name, '/F'], { windowsHide: true, timeout: 10_000 })
    },
    probe: async (url) => {
      if (testMode) return false
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 1500)
      try {
        return (await net.fetch(url, { signal: ctrl.signal })).ok
      } catch {
        return false
      } finally {
        clearTimeout(t)
      }
    },
    alive: (pid) => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    },
    log,
    now: () => Date.now()
  },
  servicesConfig
)

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(() => {
    log('info', `Forja ${app.getVersion()} iniciando; dados em ${dataDir}`)
    db = new ForjaDb(join(dataDir, 'forja.sqlite'))
    // A pasta dos projetos pode ter sido trocada em Configurações (a padrão fica em dataDir/projects).
    const projectsDir = db.getSetting<AppSettings>('app')?.projectsDir
    docs = new DocumentStore(projectsDir ?? join(dataDir, 'projects'))
    rules = loadRules(bundledRulesDir(), join(dataDir, 'rules'))
    applyLanguage(db.getSetting<AppSettings>('app')?.language)
    ipcMain.on(IPC.langGet, (e) => (e.returnValue = getLang()))
    registerIpc()
    createWindow()
    // serviços de IA no PC: abre os ligados e vigia (reabre se fecharem com a Forja aberta)
    if (!testMode) services.begin()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  // ao fechar a Forja, fecha os serviços que ela mantém abertos
  app.on('will-quit', () => services.shutdown())

  app.on('window-all-closed', () => {
    services.shutdown()
    db?.close()
    app.quit()
  })

  process.on('uncaughtException', (err) => log('error', `Exceção não tratada: ${err.stack ?? err}`))
}
