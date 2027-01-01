import { locale } from '@shared/i18n'
import { useEffect, useMemo, useState } from 'react'
import type { FinishStyleInfo, Project, TemplateInfo } from '@shared/types'
import { errorText, useStore } from '../store'
import { Icon } from '../components/Icon'
import { styleLabel } from '../labels'
import { uiConfirm, uiPrompt } from '../components/Dialogs'
import { useProjectThumbs } from '../components/projectThumbs'

/** Último pedido de "novo projeto" (Ctrl+N / botão da Início) já atendido. */
let consumedSignal = 0

export function ProjectsPage({ newProjectSignal }: { newProjectSignal: number }) {
  const { projects, rules, env, loadProjects, notify, openProject } = useStore()
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null)
  const [folder, setFolder] = useState<string>('')
  const [tag, setTag] = useState<string>('')
  const [info, setInfo] = useState<{ id: number; folder: string; tags: string } | null>(null)
  const thumbs = useProjectThumbs(projects)
  const folders = useMemo(() => [...new Set(projects.map((p) => p.folder).filter(Boolean))].sort(), [projects])
  const allTags = useMemo(() => [...new Set(projects.flatMap((p) => p.tags))].sort(), [projects])
  const act = async (fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (e) {
      notify('error', errorText(e))
    }
  }

  useEffect(() => {
    if (newProjectSignal > consumedSignal) {
      consumedSignal = newProjectSignal
      setCreating(true)
    }
  }, [newProjectSignal])

  const weaponName = (id: string) => rules?.weapons.find((w) => w.id === id)?.name ?? id
  const filtered = projects.filter(
    (p) =>
      `${p.name} ${weaponName(p.weaponId)} ${p.theme} ${p.tags.join(' ')} ${p.folder}`.toLowerCase().includes(query.toLowerCase()) &&
      (!folder || p.folder === folder) &&
      (!tag || p.tags.includes(tag))
  )

  const saveRename = async () => {
    if (!editing) return
    const p = projects.find((x) => x.id === editing.id)
    if (!p || editing.name.trim() === p.name) {
      setEditing(null)
      return
    }
    try {
      await window.forja.projects.rename(editing.id, editing.name)
      await loadProjects()
      setEditing(null)
      notify('success', 'Projeto renomeado.')
    } catch (e) {
      notify('error', errorText(e))
    }
  }

  const remove = async (p: Project) => {
    if (!(await uiConfirm(`Mover "${p.name}" para a lixeira? O projeto continua guardado no banco e pode ser recuperado.`, 'Mover para a lixeira'))) return
    try {
      await window.forja.projects.remove(p.id)
      await loadProjects()
      notify('info', `"${p.name}" foi para a lixeira.`)
    } catch (e) {
      notify('error', errorText(e))
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Meus projetos</h1>
          <p className="muted">{projects.length === 0 ? 'Nenhum projeto ainda.' : `${projects.length} projeto(s).`}</p>
        </div>
        <div className="head-actions">
          <input className="input" placeholder="Pesquisar…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Pesquisar projetos" />
          <button className="btn" onClick={() => act(async () => {
            const p = await window.forja.projects.importFile()
            if (p) {
              await loadProjects()
              notify('success', `Projeto "${p.name}" importado.`)
            }
          })}>
            <Icon name="import" /> Importar projeto
          </button>
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Icon name="plus" /> Novo projeto
          </button>
        </div>
      </header>
      {(folders.length > 0 || allTags.length > 0) && (
        <div className="row wrap project-filters">
          <label className="tiny-label inline">
            Pasta
            <select className="input sm" value={folder} aria-label="Filtrar por pasta" onChange={(e) => setFolder(e.target.value)}>
              <option value="">Todas</option>
              {folders.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <span className="tiny">Tags:</span>
          {allTags.map((t) => (
            <button key={t} className={`chip-btn${tag === t ? ' on' : ''}`} onClick={() => setTag(tag === t ? '' : t)}>
              {t}
            </button>
          ))}
        </div>
      )}

      {creating && rules && (
        <NewProjectForm
          weapons={rules.weapons}
          folders={folders}
          styles={env?.workshop.finishStyles ?? []}
          envReady={!!env}
          onCancel={() => setCreating(false)}
          onCreated={async (p) => {
            setCreating(false)
            await loadProjects()
            notify('success', `Projeto "${p.name}" criado.`)
            openProject(p.id)
          }}
        />
      )}

      {filtered.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th aria-label="Prévia" />
              <th>Nome</th>
              <th>Arma</th>
              <th>Estilo</th>
              <th>Tema</th>
              <th>Pasta / tags</th>
              <th>Atualizado</th>
              <th aria-label="Ações" />
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={p.id}>
                <td className="proj-thumb-cell">
                  <button className="proj-thumb" onClick={() => openProject(p.id)} aria-label={`Prévia de ${p.name}`} title="Abrir">
                    {thumbs[p.id] ? <img src={thumbs[p.id]} alt="" data-testid="project-thumb" /> : <span className="muted tiny">sem prévia</span>}
                  </button>
                </td>
                <td className="strong" translate="no">
                  {editing?.id === p.id ? (
                    <input
                      className="input"
                      autoFocus
                      aria-label="Novo nome"
                      value={editing.name}
                      maxLength={120}
                      onChange={(e) => setEditing({ id: p.id, name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveRename()
                        if (e.key === 'Escape') setEditing(null)
                      }}
                      onBlur={() => void saveRename()}
                    />
                  ) : (
                    p.name
                  )}
                </td>
                <td>{weaponName(p.weaponId)}</td>
                <td>{p.finishStyle}</td>
                <td>{p.theme || <span className="muted">—</span>}</td>
                <td>
                  {info?.id === p.id ? (
                    <div className="row wrap">
                      <input className="input sm" placeholder="Pasta" value={info.folder} aria-label="Pasta do projeto" onChange={(e) => setInfo({ ...info, folder: e.target.value })} />
                      <input className="input sm" placeholder="tags, separadas, por vírgula" value={info.tags} aria-label="Tags do projeto" onChange={(e) => setInfo({ ...info, tags: e.target.value })} />
                      <button
                        className="btn sm"
                        onClick={() =>
                          act(async () => {
                            await window.forja.projects.update(p.id, { folder: info.folder, tags: info.tags.split(',').map((t) => t.trim()).filter(Boolean) })
                            setInfo(null)
                            await loadProjects()
                          })
                        }
                      >
                        OK
                      </button>
                    </div>
                  ) : (
                    <button className="link tiny" onClick={() => setInfo({ id: p.id, folder: p.folder, tags: p.tags.join(', ') })} aria-label={`Organizar ${p.name}`}>
                      {p.folder ? `📁 ${p.folder}` : ''} {p.tags.map((t) => `#${t}`).join(' ') || (p.folder ? '' : 'organizar…')}
                    </button>
                  )}
                </td>
                <td className="muted">{new Date(p.updatedAt).toLocaleString(locale())}</td>
                <td className="row-actions">
                  <button className="btn sm primary" onClick={() => openProject(p.id)} aria-label={`Abrir ${p.name}`}>
                    Abrir
                  </button>
                  <button className="icon-btn" title="Duplicar" aria-label={`Duplicar ${p.name}`} onClick={() => act(async () => {
                    const c = await window.forja.projects.duplicate(p.id)
                    await loadProjects()
                    notify('success', `Cópia criada: "${c.name}".`)
                  })}>
                    <Icon name="copy" size={16} />
                  </button>
                  <button className="icon-btn" title="Exportar (.forja)" aria-label={`Exportar ${p.name}`} onClick={() => act(async () => {
                    const f = await window.forja.projects.exportFile(p.id)
                    if (f) notify('success', `Projeto exportado em ${f}`)
                  })}>
                    <Icon name="upload" size={16} />
                  </button>
                  <button className="icon-btn" title="Salvar como template" aria-label={`Template de ${p.name}`} onClick={() => act(async () => {
                    const name = await uiPrompt('Nome do template:', p.name, 'Salvar template')
                    if (name === null) return
                    const t = await window.forja.templates.save(p.id, name)
                    notify('success', `Template "${t.name}" salvo (${t.width}×${t.height}, ${t.maps.length} mapa(s)).`)
                  })}>
                    <Icon name="layers" size={16} />
                  </button>
                  <button className="icon-btn" onClick={() => setEditing({ id: p.id, name: p.name })} title="Renomear" aria-label={`Renomear ${p.name}`}>
                    <Icon name="edit" size={16} />
                  </button>
                  <button className="icon-btn danger" onClick={() => remove(p)} title="Mover para a lixeira" aria-label={`Mover ${p.name} para a lixeira`}>
                    <Icon name="trash" size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        !creating && (
          <div className="empty">
            <p>{projects.length === 0 ? 'Crie seu primeiro projeto para começar.' : 'Nenhum projeto corresponde à pesquisa.'}</p>
          </div>
        )
      )}
    </div>
  )
}

function NewProjectForm(props: {
  weapons: { id: string; name: string; category: string }[]
  folders: string[]
  styles: FinishStyleInfo[]
  envReady: boolean
  onCancel(): void
  onCreated(p: Project): void
}) {
  const { notify } = useStore()
  const [name, setName] = useState('')
  const [weaponId, setWeaponId] = useState('weapon_ak47')
  const [style, setStyle] = useState('')
  const [theme, setTheme] = useState('')
  const [busy, setBusy] = useState(false)
  const [size, setSize] = useState(2048)
  const [folder, setFolder] = useState('')
  const [templateId, setTemplateId] = useState('')
  const [templates, setTemplates] = useState<TemplateInfo[]>([])
  useEffect(() => {
    window.forja.templates.list().then(setTemplates).catch(() => setTemplates([]))
  }, [])
  const tpl = templates.find((t) => t.id === templateId)

  const styleOptions = useMemo(() => props.styles.map((s) => styleLabel(s)), [props.styles])
  useEffect(() => {
    if (!style && styleOptions.length) setStyle(styleOptions.find((s) => s === 'Custom Paint Job') ?? styleOptions[0])
  }, [style, styleOptions])

  const byCategory = useMemo(() => {
    const map = new Map<string, typeof props.weapons>()
    for (const w of props.weapons) map.set(w.category, [...(map.get(w.category) ?? []), w])
    return [...map]
  }, [props.weapons])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      props.onCreated(await window.forja.projects.create({ name, weaponId, finishStyle: style, theme, docSize: size, folder, templateId: templateId || undefined }))
    } catch (err) {
      notify('error', errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card form" onSubmit={submit}>
      <h2>Novo projeto</h2>
      <label>
        Nome
        <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Ex.: AK-47 Maré Neon" required />
      </label>
      <div className="form-row">
        <label>
          Arma
          <select className="input" value={weaponId} onChange={(e) => setWeaponId(e.target.value)}>
            {byCategory.map(([cat, list]) => (
              <optgroup key={cat} label={cat}>
                {list.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          Estilo de acabamento
          <select className="input" value={style} onChange={(e) => setStyle(e.target.value)} required disabled={styleOptions.length === 0}>
            {styleOptions.length === 0 && <option value="">{props.envReady ? 'Workshop Tools não encontrado' : 'Verificando…'}</option>}
            {styleOptions.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>
      {props.envReady && styleOptions.length === 0 && (
        <p className="hint warn-text">Os estilos são lidos da ferramenta oficial. Instale o CS2 Workshop Tools (veja a página Ambiente) para criar projetos.</p>
      )}
      <div className="form-row">
        <label>
          Resolução da textura
          <select className="input" value={tpl ? tpl.width : size} disabled={!!tpl} aria-label="Resolução da textura" onChange={(e) => setSize(Number(e.target.value))}>
            <option value={2048}>2048×2048 — padrão que segue o UV (oficial)</option>
            <option value={4096}>4096×4096 — trabalho em alta (exporte em 2048)</option>
            <option value={1024}>1024×1024 — padrão repetido</option>
            <option value={512}>512×512 — padrão repetido pequeno</option>
            <option value={256}>256×256</option>
          </select>
        </label>
        <label>
          Começar de um template
          <select className="input" value={templateId} aria-label="Template" onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">Documento vazio</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id} translate="no">
                {t.name} ({t.width}×{t.height})
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="hint muted tiny">Estilos que seguem o UV da arma pedem 2048×2048 (regra oficial). Padrões repetidos usam a menor potência de 2 que mantém o detalhe — a Inspeção confere.</p>
      <label>
        Pasta (opcional)
        <input className="input" list="forja-folders" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="Ex.: Coleção Oceano" maxLength={80} aria-label="Pasta" />
        <datalist id="forja-folders">
          {props.folders.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </label>
      <label>
        Tema (opcional)
        <input className="input" value={theme} onChange={(e) => setTheme(e.target.value)} placeholder="Ex.: Futurista + Oriental + Minimalista" maxLength={200} />
      </label>
      <div className="form-actions">
        <button type="button" className="btn" onClick={props.onCancel}>
          Cancelar
        </button>
        <button type="submit" className="btn primary" disabled={busy || !style || !name.trim()}>
          Criar projeto
        </button>
      </div>
    </form>
  )
}
