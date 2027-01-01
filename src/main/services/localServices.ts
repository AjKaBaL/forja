// Serviços de IA no próprio computador (Ollama, LM Studio, Automatic1111/Forge): a Forja abre
// junto com ela, reabre se fecharem com o app aberto e fecha ao sair — cada um só se a pessoa
// deixar ligado em Configurações. Janelas desses serviços abrem escondidas.

import { dirname, join } from 'node:path'

export type ServiceId = 'ollama' | 'lmstudio' | 'a1111'

export interface ServiceConfig {
  /** Abrir com a Forja, manter aberto e fechar ao sair. */
  autoStart: boolean
  /** Automatic1111/Forge: caminho do webui-user.bat (ou webui.bat / run.bat). */
  path?: string
}
export type ServicesConfig = Partial<Record<ServiceId, ServiceConfig>>

export interface ServiceStatus {
  id: ServiceId
  label: string
  installed: boolean
  running: boolean
  autoStart: boolean
  /** Aberto pela Forja nesta sessão. */
  managed: boolean
  path: string | null
  note: string
  restarts: number
}

export interface Launch {
  cmd: string
  args: string[]
  cwd?: string
  env?: Record<string, string>
}

export interface ServiceDeps {
  env: Record<string, string | undefined>
  exists: (p: string) => boolean
  /** Inicia escondido e solto do app; devolve o PID. */
  spawn: (l: Launch) => number | null
  /** Roda e espera (para "lms server stop"). */
  run: (l: Launch) => void
  /** Encerra a árvore de um processo. */
  killTree: (pid: number) => void
  /** Encerra todos os processos com este nome de executável. */
  killImage: (name: string) => void
  probe: (url: string) => Promise<boolean>
  /** O processo aberto pela Forja ainda existe? (subindo devagar não é "caiu": não abre outra cópia) */
  alive?: (pid: number) => boolean
  log: (level: 'info' | 'warn', msg: string) => void
  now: () => number
}

interface Def {
  id: ServiceId
  label: string
  health: string
  /** Comando para abrir (null = não instalado). */
  launch(cfg: ServiceConfig | undefined): Launch | null
  /** Comando para fechar, além de encerrar o processo aberto pela Forja. */
  stop?(cfg: ServiceConfig | undefined): { run?: Launch; images?: string[] }
  /** Tempo para subir antes de contar como falha. */
  graceMs: number
  note: string
}

export function serviceDefs(d: Pick<ServiceDeps, 'env' | 'exists'>): Def[] {
  const local = d.env.LOCALAPPDATA ?? ''
  const home = d.env.USERPROFILE ?? ''
  const ollamaExe = [join(local, 'Programs', 'Ollama', 'ollama.exe'), join(d.env.ProgramFiles ?? 'C:\\Program Files', 'Ollama', 'ollama.exe')].find((p) => d.exists(p))
  const lms = [join(home, '.lmstudio', 'bin', 'lms.exe'), join(home, '.cache', 'lm-studio', 'bin', 'lms.exe')].find((p) => d.exists(p))
  return [
    {
      id: 'ollama',
      label: 'Ollama',
      health: 'http://127.0.0.1:11434/api/version',
      launch: () => (ollamaExe ? { cmd: ollamaExe, args: ['serve'], cwd: dirname(ollamaExe) } : null),
      // o Ollama tem o ícone da bandeja e os processos dos modelos: fecha todos
      stop: () => ({ images: ['ollama app.exe', 'ollama.exe', 'ollama_llama_server.exe'] }),
      graceMs: 30_000,
      note: ollamaExe ? 'Servidor de modelos de texto no seu PC.' : 'Não instalado (ollama.com).'
    },
    {
      id: 'lmstudio',
      label: 'LM Studio',
      health: 'http://127.0.0.1:1234/v1/models',
      launch: () => (lms ? { cmd: lms, args: ['server', 'start'] } : null),
      stop: () => (lms ? { run: { cmd: lms, args: ['server', 'stop'] } } : {}),
      graceMs: 45_000,
      note: lms ? 'Servidor local do LM Studio (pela ferramenta "lms").' : 'Não instalado (lmstudio.ai), ou a ferramenta "lms" não foi ativada.'
    },
    {
      id: 'a1111',
      label: 'Automatic1111 / Forge',
      // /internal/ping responde assim que a API sobe (no Forge a lista de modelos às vezes dá erro 500)
      health: 'http://127.0.0.1:7860/internal/ping',
      launch: (cfg) => {
        const bat = cfg?.path
        if (!bat || !/\.(bat|cmd)$/i.test(bat) || !d.exists(bat)) return null
        // --api liga a interface que a Forja usa; o resto dos argumentos da pessoa é mantido
        return { cmd: 'cmd.exe', args: ['/d', '/c', bat], cwd: dirname(bat), env: { COMMANDLINE_ARGS: `${d.env.COMMANDLINE_ARGS ?? ''} --api`.trim() } }
      },
      graceMs: 180_000,
      note: 'Gerador de imagens no seu PC. Escolha o arquivo webui-user.bat da pasta dele.'
    }
  ]
}

const RESTART_WINDOW = 10 * 60_000
const MAX_RESTARTS = 5

export class LocalServices {
  private pids = new Map<ServiceId, number>()
  private startedAt = new Map<ServiceId, number>()
  private restarts = new Map<ServiceId, number[]>()
  private running = new Map<ServiceId, boolean>()
  private timer: ReturnType<typeof setInterval> | null = null
  private ticking = false

  constructor(
    private readonly deps: ServiceDeps,
    private readonly config: () => ServicesConfig
  ) {}

  private defs(): Def[] {
    return serviceDefs(this.deps)
  }

  async status(): Promise<ServiceStatus[]> {
    const cfg = this.config()
    return Promise.all(
      this.defs().map(async (s) => {
        const running = await this.deps.probe(s.health)
        this.running.set(s.id, running)
        const now = this.deps.now()
        return {
          id: s.id,
          label: s.label,
          installed: !!s.launch(cfg[s.id]) || running,
          running,
          autoStart: !!cfg[s.id]?.autoStart,
          managed: this.pids.has(s.id),
          path: cfg[s.id]?.path ?? null,
          note: s.note,
          restarts: (this.restarts.get(s.id) ?? []).filter((t) => now - t < RESTART_WINDOW).length
        }
      })
    )
  }

  /** Abre um serviço (se já estiver rodando, não faz nada). */
  async start(id: ServiceId): Promise<void> {
    const s = this.defs().find((x) => x.id === id)
    if (!s) throw new Error('Serviço desconhecido.')
    if (await this.deps.probe(s.health)) return
    const l = s.launch(this.config()[id])
    if (!l) throw new Error(`${s.label} não está instalado${id === 'a1111' ? ' (escolha o webui-user.bat em Configurações)' : ''}.`)
    const pid = this.deps.spawn(l)
    if (pid) this.pids.set(id, pid)
    this.startedAt.set(id, this.deps.now())
    this.deps.log('info', `Serviço ${s.label} aberto pela Forja${pid ? ` (pid ${pid})` : ''}`)
  }

  /** Fecha um serviço: o que a Forja abriu e, se for o caso, os processos do próprio serviço. */
  stop(id: ServiceId): void {
    const s = this.defs().find((x) => x.id === id)
    if (!s) return
    const pid = this.pids.get(id)
    if (pid) this.deps.killTree(pid)
    this.pids.delete(id)
    this.startedAt.delete(id)
    const extra = s.stop?.(this.config()[id])
    if (extra?.run) this.deps.run(extra.run)
    for (const img of extra?.images ?? []) this.deps.killImage(img)
    this.deps.log('info', `Serviço ${s.label} fechado`)
  }

  /** Uma volta do vigia: abre o que está ligado e caiu (com limite de tentativas). */
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      const cfg = this.config()
      const now = this.deps.now()
      for (const s of this.defs()) {
        if (!cfg[s.id]?.autoStart || !s.launch(cfg[s.id])) continue
        const up = await this.deps.probe(s.health)
        this.running.set(s.id, up)
        if (up) continue
        const since = this.startedAt.get(s.id)
        if (since !== undefined && now - since < s.graceMs) continue // ainda subindo
        // passou do tempo mas o processo ainda existe (ex.: a primeira abertura do Forge instala coisas)
        const pid = this.pids.get(s.id)
        if (pid && this.deps.alive?.(pid)) continue
        if (pid) this.pids.delete(s.id)
        const recent = (this.restarts.get(s.id) ?? []).filter((t) => now - t < RESTART_WINDOW)
        if (recent.length >= MAX_RESTARTS) continue // caindo sem parar: para de insistir por um tempo
        if (since !== undefined) {
          recent.push(now)
          this.deps.log('warn', `Serviço ${s.label} fechou com a Forja aberta: abrindo de novo`)
        }
        this.restarts.set(s.id, recent)
        try {
          await this.start(s.id)
        } catch (e) {
          this.deps.log('warn', (e as Error).message)
        }
      }
    } finally {
      this.ticking = false
    }
  }

  /** Começa a vigiar (abre agora o que estiver ligado). */
  begin(intervalMs = 15_000): void {
    void this.tick()
    this.timer = setInterval(() => void this.tick(), intervalMs)
  }

  /** Ao fechar a Forja: fecha todos os serviços ligados (síncrono). */
  private closed = false
  shutdown(): void {
    if (this.closed) return
    this.closed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const cfg = this.config()
    for (const s of this.defs()) if (cfg[s.id]?.autoStart || this.pids.has(s.id)) this.stop(s.id)
  }
}

/** Valida a configuração vinda da interface. */
export function cleanServicesConfig(raw: unknown): ServicesConfig {
  const out: ServicesConfig = {}
  const r = (raw ?? {}) as Record<string, unknown>
  for (const id of ['ollama', 'lmstudio', 'a1111'] as ServiceId[]) {
    const c = r[id] as Partial<ServiceConfig> | undefined
    if (!c || typeof c !== 'object') continue
    const path = typeof c.path === 'string' && c.path.length < 500 && /\.(bat|cmd)$/i.test(c.path) ? c.path : undefined
    out[id] = { autoStart: c.autoStart === true, ...(path ? { path } : {}) }
  }
  return out
}

