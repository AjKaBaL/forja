import { lazy, Suspense, useEffect, useState } from 'react'
import { useStore, type Page } from './store'
import { Icon, type IconName } from './components/Icon'
import { Toasts } from './components/Toasts'
import { BusyBar } from './components/BusyBar'
import { DialogHost } from './components/Dialogs'
import { HomePage } from './pages/Home'
import { ProjectsPage } from './pages/Projects'
import { EnvironmentPage } from './pages/Environment'
import { RulesPage } from './pages/Rules'
// Telas pesadas (3D, IA, referências) carregam só quando abertas: a tela inicial abre mais rápido.
const AtelierPage = lazy(() => import('./atelier/AtelierPage').then((m) => ({ default: m.AtelierPage })))
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })))
const ReferencesPage = lazy(() => import('./pages/References').then((m) => ({ default: m.ReferencesPage })))
const AutoCreatePage = lazy(() => import('./pages/AutoCreate').then((m) => ({ default: m.AutoCreatePage })))
const OpportunitiesPage = lazy(() =>
  import('./pages/Opportunities').then((m) => ({
    default: m.OpportunitiesPage
  }))
)
const CollectionsPage = lazy(() => import('./pages/Collections').then((m) => ({ default: m.CollectionsPage })))

const NAV: {
  page: Page
  label: string
  icon: IconName
  key: string
  group?: string
}[] = [
  { page: 'home', label: 'Início', icon: 'home', key: '1' },
  { page: 'autocreate', label: 'Criar com IA', icon: 'spark', key: '9' },
  { page: 'projects', label: 'Projetos', icon: 'folder', key: '2' },
  { page: 'atelier', label: 'Ateliê', icon: 'brush', key: '5' },
  // páginas de consulta, separadas das de criar
  {
    page: 'references',
    label: 'Referências',
    icon: 'search',
    key: '6',
    group: 'Consulta'
  },
  { page: 'collections', label: 'Coleções', icon: 'layers', key: '7' },
  { page: 'opportunities', label: 'Oportunidades', icon: 'gauge', key: '0' },
  { page: 'rules', label: 'Regras oficiais', icon: 'book', key: '4' },
  {
    page: 'environment',
    label: 'Ambiente',
    icon: 'pulse',
    key: '3',
    group: 'App'
  },
  { page: 'settings', label: 'Configurações', icon: 'flask', key: '8' }
]

export function App() {
  const { page, go, lang, mode, setMode, loadProjects, loadRules, scanEnv, notify, openProjectId } = useStore()
  const [newProjectSignal, setNewProjectSignal] = useState(0)

  useEffect(() => {
    Promise.all([loadProjects(), loadRules()]).catch((e) => notify('error', `Falha ao carregar dados: ${(e as Error).message}`))
    void scanEnv()
    // acompanhamento mensal das fontes oficiais (em segundo plano)
    window.forja.sources
      .list()
      .then((list) => {
        const last = Math.max(0, ...list.map((s) => Date.parse(s.checkedAt) || 0))
        if (Date.now() - last > 30 * 24 * 3600 * 1000) void window.forja.sources.check(true).catch(() => undefined)
      })
      .catch(() => undefined)
  }, [loadProjects, loadRules, scanEnv, notify])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey) return
      const nav = NAV.find((n) => n.key === e.key)
      if (nav) {
        e.preventDefault()
        go(nav.page)
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault()
        go('projects')
        setNewProjectSignal((n) => n + 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go])

  const startNewProject = () => {
    go('projects')
    setNewProjectSignal((n) => n + 1)
  }

  return (
    <div className="shell" key={lang}>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            <Icon name="anvil" size={22} />
          </span>
          <div>
            <div className="brand-name">Forja</div>
            <div className="brand-sub">acabamentos para CS2</div>
          </div>
        </div>
        <nav>
          {NAV.map((n) => [
            n.group && (
              <div key={`g-${n.group}`} className="nav-group">
                {n.group}
              </div>
            ),
            <button key={n.page} className={`nav-item${page === n.page ? ' active' : ''}`} onClick={() => go(n.page)} title={`Ctrl+${n.key}`}>
              <Icon name={n.icon} />
              <span>{n.label}</span>
            </button>
          ])}
        </nav>
        <div className="sidebar-foot">
          <div className="mode-switch" role="radiogroup" aria-label="Modo de uso">
            <button role="radio" aria-checked={mode === 'iniciante'} className={mode === 'iniciante' ? 'on' : ''} onClick={() => setMode('iniciante')}>
              Iniciante
            </button>
            <button role="radio" aria-checked={mode === 'avancado'} className={mode === 'avancado' ? 'on' : ''} onClick={() => setMode('avancado')}>
              Avançado
            </button>
          </div>
          <p className="disclaimer">Projeto independente, sem afiliação com a Valve. Counter-Strike e Steam são marcas da Valve Corporation.</p>
        </div>
      </aside>
      <main className={`content${page === 'atelier' ? ' full' : ''}`}>
        <Suspense fallback={<div className="page muted">Carregando…</div>}>
          {page === 'atelier' && openProjectId !== null && <AtelierPage projectId={openProjectId} />}
          {page === 'atelier' && openProjectId === null && (
            <div className="page">
              <h1>Ateliê</h1>
              <p className="muted">Abra um projeto para editar a textura.</p>
              <button className="btn primary" onClick={() => go('projects')}>
                Escolher projeto
              </button>
            </div>
          )}
          {page === 'home' && <HomePage onNewProject={startNewProject} />}
          {page === 'projects' && <ProjectsPage newProjectSignal={newProjectSignal} />}
          {page === 'environment' && <EnvironmentPage />}
          {page === 'rules' && <RulesPage />}
          {page === 'settings' && <SettingsPage />}
          {page === 'references' && <ReferencesPage />}
          {page === 'collections' && <CollectionsPage />}
          {page === 'autocreate' && <AutoCreatePage />}
          {page === 'opportunities' && <OpportunitiesPage />}
        </Suspense>
      </main>
      <BusyBar />
      <DialogHost />
      <Toasts />
    </div>
  )
}
