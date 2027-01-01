// Referências — estudar skins publicadas sem copiar. Pesquisa pela Steam Web API (chave do usuário)
// ou adição pelo link (sem chave). Análises a partir das imagens públicas de prévia: paleta,
// contraste, complexidade, leitura à distância. As referências alimentam a checagem de
// semelhança da Inspeção. Nada é baixado para reuso; nenhuma textura de outro artista é extraída.

import { locale } from '@shared/i18n'
import { useEffect, useMemo, useState } from 'react'
import type { WorkshopItem } from '@shared/types'
import { extractPalette, fingerprint, imageStats, type Fingerprint, type ImageStats } from '@shared/imaging/analysis'
import { errorText, useStore } from '../store'

export interface StoredReference {
  id: string
  title: string
  url: string
  previewUrl: string
  category: string
  creator: string
  votesUp: number | null
  votesDown: number | null
  subscriptions: number | null
  tags: string[]
  fp: Fingerprint | null
  palette: { hex: string; share: number }[]
  stats: ImageStats | null
  addedAt: string
}

const toImageData = async (bytes: Uint8Array): Promise<ImageData> => {
  // prévias podem ser JPEG/PNG/GIF: o navegador decodifica
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]))
  const c = new OffscreenCanvas(bmp.width, bmp.height)
  c.getContext('2d')!.drawImage(bmp, 0, 0)
  bmp.close()
  return c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
}

export function ReferencesPage() {
  const { projects, notify, rules } = useStore()
  const [projectId, setProjectId] = useState<number | null>(projects[0]?.id ?? null)
  const [refs, setRefs] = useState<StoredReference[]>([])
  const [text, setText] = useState('')
  const [tag, setTag] = useState('')
  const [results, setResults] = useState<{ items: WorkshopItem[]; total: number } | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState('')
  const project = projects.find((p) => p.id === projectId)
  const weaponName = rules?.weapons.find((w) => w.id === project?.weaponId)?.name ?? ''

  useEffect(() => {
    if (projectId === null && projects[0]) setProjectId(projects[0].id)
  }, [projects, projectId])
  useEffect(() => {
    if (projectId === null) return
    window.forja.projectData.get<{ items: StoredReference[] }>(projectId, 'references').then((d) => setRefs(d?.items ?? []))
  }, [projectId])

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    try {
      await fn()
    } catch (e) {
      notify('error', errorText(e))
    } finally {
      setBusy('')
    }
  }

  const loadThumbs = async (items: WorkshopItem[]) => {
    for (const it of items) {
      if (!it.previewUrl || thumbs[it.id]) continue
      try {
        const bytes = await window.forja.steam.preview(it.previewUrl)
        const url = URL.createObjectURL(new Blob([bytes as BlobPart]))
        setThumbs((t) => ({ ...t, [it.id]: url }))
      } catch {
        // sem prévia: mostra só o texto
      }
    }
  }

  const search = (page = 1) =>
    run('pesquisa', async () => {
      const r = await window.forja.steam.search(text, tag ? [tag] : [], page)
      setResults(r)
      void loadThumbs(r.items)
    })

  const save = async (next: StoredReference[]) => {
    if (projectId === null) throw new Error('Escolha um projeto.')
    setRefs(next)
    await window.forja.projectData.set(projectId, 'references', { items: next })
  }

  const addCore = async (it: WorkshopItem, category: string) => {
      if (refs.some((r) => r.id === it.id)) throw new Error('Essa referência já está salva.')
      let fp: Fingerprint | null = null
      let palette: StoredReference['palette'] = []
      let stats: ImageStats | null = null
      if (it.previewUrl) {
        const img = await toImageData(await window.forja.steam.preview(it.previewUrl))
        fp = fingerprint(img)
        palette = extractPalette(img, 5)
        stats = imageStats(img)
      }
      await save([
        ...refs,
        { id: it.id, title: it.title, url: it.url, previewUrl: it.previewUrl, category: category || 'Geral', creator: it.creator, votesUp: it.votesUp, votesDown: it.votesDown, subscriptions: it.subscriptions, tags: it.tags, fp, palette, stats, addedAt: new Date().toISOString() }
      ])
      void loadThumbs([it])
      notify('success', `"${it.title}" salva como referência (análise feita sobre a imagem pública de prévia).`)
  }
  const addItem = (it: WorkshopItem, category: string) => run('salvar', () => addCore(it, category))

  const addByLink = () =>
    run('link', async () => {
      const items = await window.forja.steam.details([link])
      if (!items.length) throw new Error('A Steam não encontrou esse item.')
      setLink('')
      await addCore(items[0], 'Geral')
    })

  useEffect(() => {
    void loadThumbs(refs.map((r) => ({ id: r.id, previewUrl: r.previewUrl }) as WorkshopItem))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs.length])

  const report = useMemo(() => buildReport(refs), [refs])
  const categories = [...new Set(refs.map((r) => r.category))]

  return (
    <div className="page" data-testid="references">
      <h1>Referências</h1>
      <p className="muted">Estude skins publicadas para aprender princípios — nunca para copiar. A Forja usa só dados públicos e a imagem de prévia; nada é reaproveitado no seu trabalho, e a Inspeção avisa se o seu projeto ficar parecido demais com alguma referência.</p>

      <div className="row wrap">
        <label className="tiny-label inline">
          Projeto
          <select className="input sm" value={projectId ?? ''} aria-label="Projeto das referências" onChange={(e) => setProjectId(Number(e.target.value))}>
            {projects.map((p) => (
              <option key={p.id} value={p.id} translate="no">
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!project && <p className="warn-text">Crie um projeto para guardar referências.</p>}

      {project && (
        <>
          <section className="card">
            <h2>Pesquisar na Workshop (Steam Web API)</h2>
            <SteamKeyInline />
            <div className="row wrap">
              <input className="input" placeholder={`Ex.: ${weaponName || 'AK-47'} neon geométrico`} value={text} aria-label="Pesquisa na Workshop" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search(1)} />
              <select className="input sm" value={tag} aria-label="Filtro por tag" onChange={(e) => setTag(e.target.value)}>
                <option value="">Sem filtro de tag</option>
                {weaponName && <option value={weaponName}>{weaponName}</option>}
                <option value="Weapon Finish">Weapon Finish</option>
              </select>
              <button className="btn primary" disabled={!!busy} onClick={() => search(1)}>
                Pesquisar
              </button>
            </div>
            <div className="row wrap">
              <input className="input" placeholder="Ou cole o link de um item da Workshop (não precisa de chave)" value={link} aria-label="Link de referência" onChange={(e) => setLink(e.target.value)} />
              <button className="btn" disabled={!!busy || !link.trim()} onClick={addByLink}>
                Adicionar pelo link
              </button>
            </div>
            {results && (
              <>
                <p className="muted tiny">{results.total.toLocaleString(locale())} resultados</p>
                <div className="ref-grid" data-testid="ref-results">
                  {results.items.map((it) => (
                    <div key={it.id} className="ref-card">
                      {thumbs[it.id] ? <img src={thumbs[it.id]} alt="" /> : <div className="ref-noimg" />}
                      <span className="strong tiny" translate="no">{it.title}</span>
                      <span className="muted tiny">
                        {it.votesUp !== null ? `👍 ${it.votesUp} · 👎 ${it.votesDown ?? 0}` : ''} {it.subscriptions !== null ? `· ${it.subscriptions} inscritos` : ''} {it.comments != null ? `· 💬 ${it.comments} comentários` : ''}
                      </span>
                      <div className="row wrap">
                        <button className="btn sm" disabled={refs.some((r) => r.id === it.id)} onClick={() => addItem(it, 'Geral')}>
                          Salvar
                        </button>
                        <button className="btn sm" onClick={() => void window.forja.steam.openUrl(it.url)}>
                          Abrir na Steam
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="card" data-testid="ref-saved">
            <h2>Referências salvas ({refs.length})</h2>
            {refs.length === 0 && <p className="muted tiny">Nenhuma ainda.</p>}
            {categories.map((cat) => (
              <div key={cat}>
                <div className="subhead">{cat}</div>
                <div className="ref-grid">
                  {refs
                    .filter((r) => r.category === cat)
                    .map((r) => (
                      <div key={r.id} className="ref-card">
                        {thumbs[r.id] ? <img src={thumbs[r.id]} alt="" /> : <div className="ref-noimg" />}
                        <span className="strong tiny" translate="no">{r.title}</span>
                        <span className="swatches">
                          {r.palette.map((c) => (
                            <span key={c.hex} className="swatch" style={{ background: c.hex }} title={`${c.hex} · ${(c.share * 100).toFixed(0)}%`} />
                          ))}
                        </span>
                        {r.stats && (
                          <span className="muted tiny">
                            contraste {(r.stats.contrast * 100).toFixed(0)} · de longe {(r.stats.distantContrast * 100).toFixed(0)} · detalhe {(r.stats.complexity * 100).toFixed(0)} · saturação {(r.stats.saturation * 100).toFixed(0)}
                          </span>
                        )}
                        <div className="row wrap">
                          <input className="input sm" defaultValue={r.category} aria-label={`Categoria de ${r.title}`} onBlur={(e) => run('cat', () => save(refs.map((x) => (x.id === r.id ? { ...x, category: e.target.value.trim() || 'Geral' } : x))))} />
                          <button className="btn sm" onClick={() => void window.forja.steam.openUrl(r.url)}>
                            Abrir
                          </button>
                          <button className="btn sm" onClick={() => run('apagar', () => save(refs.filter((x) => x.id !== r.id)))}>
                            Remover
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            ))}
          </section>

          {report && (
            <section className="card" data-testid="ref-report">
              <h2>Relatório das referências</h2>
              <p className="tiny">{report.summary}</p>
              <ul className="tiny">
                {report.tips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
              <table className="ref-table tiny">
                <thead>
                  <tr>
                    <th>Referência</th>
                    <th>Contraste</th>
                    <th>De longe</th>
                    <th>Detalhe</th>
                    <th>Saturação</th>
                    <th>Aprovação</th>
                  </tr>
                </thead>
                <tbody>
                  {refs
                    .filter((r) => r.stats)
                    .map((r) => (
                      <tr key={r.id}>
                        <td translate="no">{r.title}</td>
                        <td>{(r.stats!.contrast * 100).toFixed(0)}</td>
                        <td>{(r.stats!.distantContrast * 100).toFixed(0)}</td>
                        <td>{(r.stats!.complexity * 100).toFixed(0)}</td>
                        <td>{(r.stats!.saturation * 100).toFixed(0)}</td>
                        <td>{r.votesUp !== null ? `${Math.round((100 * r.votesUp) / Math.max(1, r.votesUp + (r.votesDown ?? 0)))}%` : '—'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <p className="muted tiny">Medidas feitas sobre as imagens públicas de prévia (que mostram a arma inteira), por isso servem para comparar entre si, não como nota absoluta.</p>
            </section>
          )}
        </>
      )}
    </div>
  )
}

const HUES = ['vermelhos', 'laranjas', 'amarelos', 'verdes', 'cianos', 'azuis', 'roxos', 'magentas']
function hueBucket(hex: string): number | null {
  const n = parseInt(hex.slice(1), 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  if (mx - mn < 0.15 || mx < 0.15) return null // neutro
  let h = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4
  h = (h * 60 + 360) % 360
  return Math.floor(((h + 22.5) % 360) / 45)
}

/** Relatório com recomendações gerais e oportunidades de diferenciação. */
export function buildReport(refs: StoredReference[]): { summary: string; tips: string[] } | null {
  const withStats = refs.filter((r) => r.stats)
  if (!withStats.length) return null
  const avg = (f: (s: ImageStats) => number) => withStats.reduce((s, r) => s + f(r.stats!), 0) / withStats.length
  const hueCount = new Array(8).fill(0)
  let neutral = 0
  for (const r of withStats) for (const c of r.palette) {
    const b = hueBucket(c.hex)
    if (b === null) neutral += c.share
    else hueCount[b] += c.share
  }
  const totalHue = hueCount.reduce((a, b) => a + b, 0) || 1
  const used = HUES.map((n, i) => ({ n, f: hueCount[i] / totalHue })).sort((a, b) => b.f - a.f)
  const rare = used.filter((u) => u.f < 0.05).map((u) => u.n)
  const tips: string[] = []
  tips.push(`Cores mais usadas nas referências: ${used.slice(0, 3).map((u) => u.n).join(', ')}.${rare.length ? ` Pouco exploradas: ${rare.slice(0, 3).join(', ')} — possível diferenciação.` : ''}`)
  const dc = avg((s) => s.distantContrast)
  tips.push(dc < 0.08 ? 'As referências têm pouco contraste visto de longe; um design com valores claros/escuros bem separados se destaca.' : 'As referências mantêm contraste visto de longe: garanta o mesmo no seu projeto (veja "Leitura à distância" na Inspeção).')
  const cx = avg((s) => s.complexity)
  tips.push(cx > 0.25 ? 'Muitas referências são bem detalhadas; um design mais limpo, com áreas de descanso visual, pode chamar atenção.' : 'As referências são relativamente limpas; detalhe extra precisa continuar legível de longe.')
  const voted = withStats.filter((r) => r.votesUp !== null && r.votesUp + (r.votesDown ?? 0) >= 10)
  if (voted.length >= 2) {
    const best = [...voted].sort((a, b) => b.votesUp! / (b.votesUp! + (b.votesDown ?? 0)) - a.votesUp! / (a.votesUp! + (a.votesDown ?? 0)))[0]
    tips.push(`A mais bem avaliada entre as salvas é "${best.title}" — estude os princípios (contraste, composição), não os elementos.`)
  }
  tips.push('Lembre: não reproduza símbolos, composições ou paletas exclusivas de outros artistas.')
  return {
    summary: `${withStats.length} referência(s) analisada(s): contraste médio ${(avg((s) => s.contrast) * 100).toFixed(0)}, de longe ${(dc * 100).toFixed(0)}, detalhe ${(cx * 100).toFixed(0)}, saturação ${(avg((s) => s.saturation) * 100).toFixed(0)}; ${(neutral / Math.max(1, withStats.length) * 100).toFixed(0)}% das paletas em tons neutros.`,
    tips
  }
}

/** Chave da Steam Web API direto aqui (sem ir a Configurações). */
function SteamKeyInline() {
  const { notify } = useStore()
  const [has, setHas] = useState<boolean | null>(null)
  const [key, setKey] = useState('')
  useEffect(() => {
    window.forja.settings.secrets().then((s) => setHas(s['steam.webapi']))
  }, [])
  if (has !== false) return null
  return (
    <div className="banner warn steam-key">
      <span>A pesquisa usa a sua chave grátis da Steam Web API (adicionar pelo link funciona sem chave).</span>
      <input className="input sm" type="password" autoComplete="off" placeholder="Cole a chave aqui" value={key} aria-label="Chave da Steam Web API (referências)" onChange={(e) => setKey(e.target.value)} />
      <button
        className="btn sm primary"
        disabled={!key.trim()}
        onClick={async () => {
          try {
            const s = await window.forja.settings.setSecret('steam.webapi', key.trim())
            setHas(s['steam.webapi'])
            setKey('')
            notify('success', 'Chave guardada no cofre do Windows.')
          } catch (e) {
            notify('error', errorText(e))
          }
        }}
      >
        Guardar
      </button>
      <a className="btn sm" href="https://steamcommunity.com/dev/apikey" target="_blank" rel="noreferrer">
        Pegar chave grátis ↗
      </a>
    </div>
  )
}
