import { locale } from '@shared/i18n'
import { useStore, type Page } from '../store'
import { Icon, type IconName } from '../components/Icon'
import { useProjectThumbs } from '../components/projectThumbs'

interface ModuleCard {
  title: string
  desc: string
  icon: IconName
  /** Página disponível agora; sem isso o módulo aparece com a etapa em que será construído. */
  page?: Page
  newProject?: boolean
  /** Aba do Ateliê aberta pelo módulo. */
  tab?: 'editar' | 'conceito' | 'assistente' | 'inspecao' | 'publicacao'
}

// Só os pontos de partida: os painéis do Ateliê (retoque, 3D, desgaste, inspeção, publicação…)
// ficam dentro do projeto aberto, e as páginas de consulta estão no menu ao lado.
const MODULES: ModuleCard[] = [
  {
    title: 'Criar skin com IA',
    desc: 'Automático: a IA cria, revisa e melhora a arte seguindo as regras oficiais. Você só avalia.',
    icon: 'spark',
    page: 'autocreate'
  },
  {
    title: 'Novo projeto',
    desc: 'Escolha a arma, o estilo de acabamento e o tema, e pinte você mesmo.',
    icon: 'plus',
    newProject: true
  },
  {
    title: 'Meus projetos',
    desc: 'Abra, renomeie e organize seus projetos.',
    icon: 'folder',
    page: 'projects'
  },
  {
    title: 'Ambiente',
    desc: 'Steam, CS2, Workshop Tools e seu computador.',
    icon: 'pulse',
    page: 'environment'
  }
]

export function HomePage({ onNewProject }: { onNewProject: () => void }) {
  const { go, projects, env, mode, setAtelierTab, openProject } = useStore()
  const recent = projects.slice(0, 6)
  const thumbs = useProjectThumbs(recent)
  const problems = env?.checks.filter((c) => c.status !== 'ok' && c.status !== 'warning') ?? []

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Bem-vindo à Forja</h1>
          <p className="muted">
            {mode === 'iniciante'
              ? 'Comece verificando o Ambiente e depois crie sua primeira skin. As ferramentas de edição ficam no Ateliê, dentro do projeto.'
              : 'Atalhos: Ctrl+N novo projeto · Ctrl+0 a Ctrl+9 navegação.'}
          </p>
        </div>
      </header>

      {problems.length > 0 && (
        <button className="banner warn" onClick={() => go('environment')}>
          <Icon name="pulse" />
          <span>
            {problems.length === 1 ? 'Um item do ambiente precisa' : `${problems.length} itens do ambiente precisam`} de atenção: {problems.map((p) => p.label).join(', ')}.
          </span>
        </button>
      )}

      <section className="module-grid">
        {MODULES.map((m) => {
          const available = !!m.page || m.newProject
          return (
            <button
              key={m.title}
              className={`module${available ? '' : ' locked'}`}
              disabled={!available}
              onClick={() => {
                if (m.newProject) return onNewProject()
                if (m.tab) setAtelierTab(m.tab)
                if (m.page) go(m.page)
              }}
            >
              <span className="module-icon">
                <Icon name={m.icon} size={22} />
              </span>
              <span className="module-title">{m.title}</span>
              <span className="module-desc">{m.desc}</span>
            </button>
          )
        })}
      </section>

      {projects.length > 0 && (
        <section className="recent">
          <h2>Projetos recentes</h2>
          <div className="recent-grid">
            {recent.map((p) => (
              <button key={p.id} className="recent-card" onClick={() => openProject(p.id)} title="Abrir no Ateliê">
                <span className="recent-img">{thumbs[p.id] ? <img src={thumbs[p.id]} alt="" /> : <span className="muted tiny">sem prévia — abra uma vez</span>}</span>
                <span className="recent-name" translate="no">{p.name}</span>
                <span className="muted tiny">atualizado em {new Date(p.updatedAt).toLocaleString(locale())}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
