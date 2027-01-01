import { create } from 'zustand'
import { getLang, setLang, type Lang } from '@shared/i18n'
import { applyTheme, readTheme, type Theme } from './theme'
import type { EnvironmentReport, Project, RulesFile } from '@shared/types'
import { gpuCheckFromProbe, probeGpu, type GpuProbe } from './gpuProbe'

export type Page = 'home' | 'projects' | 'environment' | 'rules' | 'atelier' | 'references' | 'collections' | 'settings' | 'autocreate' | 'opportunities'
/** Aba do painel lateral do Ateliê. */
export type AtelierTab = 'editar' | 'arte' | 'conceito' | 'assistente' | 'inspecao' | 'publicacao'
export type Mode = 'iniciante' | 'avancado'

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'error'
  text: string
}

function readMode(): Mode {
  try {
    return localStorage.getItem('forja.mode') === 'avancado' ? 'avancado' : 'iniciante'
  } catch {
    return 'iniciante'
  }
}

interface State {
  page: Page
  mode: Mode
  lang: Lang
  theme: Theme
  toasts: Toast[]
  projects: Project[]
  rules: RulesFile | null
  env: EnvironmentReport | null
  envLoading: boolean
  openProjectId: number | null
  atelierTab: AtelierTab
  setAtelierTab(t: AtelierTab): void
  /** Projeto recém-criado pela IA: o Ateliê roda a Inspeção e marca os pontos a revisar. */
  autoReview: number | null
  go(page: Page): void
  openProject(id: number): void
  setMode(mode: Mode): void
  /** Relê o idioma em uso (depois de mudar em Configurações) e redesenha tudo. */
  refreshLang(): void
  setTheme(theme: Theme): void
  notify(kind: Toast['kind'], text: string): void
  dismiss(id: number): void
  loadProjects(): Promise<void>
  loadRules(): Promise<void>
  scanEnv(): Promise<void>
}

let toastSeq = 0

export const useStore = create<State>((set, get) => ({
  page: 'home',
  mode: readMode(),
  lang: getLang(),
  theme: readTheme(),
  toasts: [],
  projects: [],
  rules: null,
  env: null,
  envLoading: false,
  openProjectId: null,
  atelierTab: 'editar',
  autoReview: null,
  setAtelierTab: (atelierTab) => set({ atelierTab }),
  go: (page) => set({ page }),
  openProject: (id) => set({ openProjectId: id, page: 'atelier' }),
  setMode: (mode) => {
    try {
      localStorage.setItem('forja.mode', mode)
    } catch {
      /* sem armazenamento: só não lembra a preferência */
    }
    set({ mode })
  },
  refreshLang: () => {
    const lang = window.forja.lang()
    setLang(lang)
    document.documentElement.lang = lang
    set({ lang })
  },
  setTheme: (theme) => {
    applyTheme(theme)
    set({ theme })
  },
  notify: (kind, text) => {
    const id = ++toastSeq
    set({ toasts: [...get().toasts, { id, kind, text }] })
    setTimeout(() => get().dismiss(id), kind === 'error' ? 8000 : 4000)
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  loadProjects: async () => set({ projects: await window.forja.projects.list() }),
  loadRules: async () => set({ rules: await window.forja.rules.get() }),
  scanEnv: async () => {
    set({ envLoading: true })
    try {
      const env = await window.forja.env.scan()
      let probe: GpuProbe
      try {
        probe = probeGpu()
      } catch {
        probe = { webgl2: false, renderer: '', maxTextureSize: 0 }
      }
      set({ env: { ...env, checks: env.checks.map((c) => (c.id === 'gpu' ? gpuCheckFromProbe(c, probe) : c)) } })
    } catch (e) {
      get().notify('error', `Falha ao verificar o ambiente: ${(e as Error).message}`)
    } finally {
      set({ envLoading: false })
    }
  }
}))

/** Mensagem de erro limpa (o Electron acrescenta um prefixo técnico). */
export const errorText = (e: unknown): string =>
  String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
