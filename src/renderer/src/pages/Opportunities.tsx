// Painel de oportunidades: novidades oficiais do CS2, o que está em alta na Workshop, mudanças na
// ferramenta instalada e nas páginas oficiais — para achar temas e armas pouco explorados.

import { locale } from '@shared/i18n'
import { useEffect, useMemo, useState } from 'react'
import type { SourceWatch, WorkshopItem } from '@shared/types'
import { errorText, useStore } from '../store'

export function OpportunitiesPage() {
  const { env, rules, notify, go } = useStore()
  const [news, setNews] = useState<{ title: string; url: string; date: number; contents: string; feed: string }[] | null>(null)
  const [trend, setTrend] = useState<{ items: WorkshopItem[]; total: number } | null>(null)
  const [trendError, setTrendError] = useState<string | null>(null)
  const [sources, setSources] = useState<SourceWatch[]>([])

  useEffect(() => {
    window.forja.steam.news().then(setNews).catch((e) => notify('error', `Novidades: ${errorText(e)}`))
    window.forja.steam
      .trending(1)
      .then(setTrend)
      .catch((e) => setTrendError(errorText(e)))
    window.forja.sources.list().then(setSources)
  }, [notify])

  // tags e armas mais frequentes entre os itens em alta
  const analysis = useMemo(() => {
    if (!trend || !rules) return null
    const tagCount = new Map<string, number>()
    for (const it of trend.items) for (const t of it.tags) tagCount.set(t, (tagCount.get(t) ?? 0) + 1)
    const tags = [...tagCount].sort((a, b) => b[1] - a[1])
    const weaponHits = rules.weapons.map((w) => ({ w, n: trend.items.filter((it) => it.tags.some((t) => t.toLowerCase() === w.name.toLowerCase()) || it.title.toLowerCase().includes(w.name.toLowerCase())).length }))
    const absent = weaponHits.filter((x) => x.n === 0).map((x) => x.w.name)
    return { tags, absent, top: weaponHits.filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 6) }
  }, [trend, rules])

  const changedSources = sources.filter((s) => s.changed)
  const changes = env?.registry?.changes ?? []

  return (
    <div className="page" data-testid="opportunities">
      <h1>Oportunidades</h1>
      <p className="muted">Acompanhe o que a Valve anunciou, o que está em alta na Workshop e o que mudou nas regras e na ferramenta oficial — e encontre espaço para algo diferente.</p>

      {(changedSources.length > 0 || changes.length > 0) && (
        <section className="card warn-card" data-testid="opp-changes">
          <h2>Mudanças que pedem atenção</h2>
          {changedSources.length > 0 && (
            <p className="tiny">
              {changedSources.length} página(s) oficial(is) mudaram desde a última verificação: {changedSources.map((s) => s.title).join(', ')}.{' '}
              <button className="link" onClick={() => go('rules')}>
                Revisar nas Regras
              </button>
            </p>
          )}
          {changes.length > 0 && <p className="tiny">A ferramenta oficial mudou na build {env?.registry?.build}: {changes.slice(0, 5).join('; ')}.</p>}
        </section>
      )}

      <section className="card" data-testid="opp-news">
        <h2>Novidades oficiais do CS2</h2>
        {!news && <p className="muted tiny">Buscando…</p>}
        {news?.length === 0 && <p className="muted tiny">Nenhuma novidade encontrada.</p>}
        <ul className="news-list">
          {news?.map((n) => (
            <li key={n.url + n.date}>
              <a href={n.url} target="_blank" rel="noreferrer" className="strong">
                {n.title}
              </a>{' '}
              <span className="muted tiny">
                · {new Date(n.date * 1000).toLocaleDateString(locale())} · {n.feed}
              </span>
              <p className="tiny">{n.contents.slice(0, 280)}{n.contents.length > 280 ? '…' : ''}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="card" data-testid="opp-trend">
        <h2>Em alta na Workshop (últimos 7 dias)</h2>
        {trendError && (
          <p className="warn-text tiny">
            {trendError}{' '}
            <button className="link" onClick={() => go('references')}>
              Guardar a chave na tela Referências
            </button>
          </p>
        )}
        {analysis && (
          <>
            <p className="tiny">
              <strong>Tags mais comuns:</strong> {analysis.tags.slice(0, 12).map(([t, n]) => `${t} (${n})`).join(' · ') || '—'}
            </p>
            <p className="tiny">
              <strong>Armas em destaque:</strong> {analysis.top.map((x) => `${x.w.name} (${x.n})`).join(' · ') || '—'}
            </p>
            <p className="tiny ok-text">
              <strong>Oportunidade — armas sem nenhum item em alta agora:</strong> {analysis.absent.slice(0, 15).join(', ') || 'nenhuma'}
            </p>
            <div className="ref-grid">
              {trend!.items.slice(0, 12).map((it) => (
                <div key={it.id} className="ref-card">
                  <span className="strong tiny" translate="no">{it.title}</span>
                  <span className="muted tiny">
                    {it.votesUp !== null ? `👍 ${it.votesUp}` : ''} {it.comments != null ? `· 💬 ${it.comments}` : ''} {it.subscriptions !== null ? `· ${it.subscriptions} inscritos` : ''}
                  </span>
                  <button className="btn sm" onClick={() => void window.forja.steam.openUrl(it.url)}>
                    Abrir na Steam
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
