import { locale } from '@shared/i18n'
import { useEffect, useMemo, useState } from 'react'
import type { SourceWatch } from '@shared/types'
import { errorText, useStore } from '../store'
import { Icon } from '../components/Icon'

const STATUS_CLASS = { confirmada: 'ok', 'a verificar': 'pending', divergente: 'warning', obsoleta: 'missing' } as const

export function RulesPage() {
  const { rules, notify } = useStore()
  const [cat, setCat] = useState<string>('todas')
  const [sources, setSources] = useState<SourceWatch[]>([])
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    window.forja.sources.list().then(setSources)
  }, [])
  const check = async () => {
    setChecking(true)
    try {
      const r = await window.forja.sources.check()
      setSources(r)
      const ch = r.filter((s) => s.changed).length
      notify(ch ? 'info' : 'success', ch ? `${ch} página(s) oficial(is) mudaram: revise as regras ligadas a elas.` : 'As páginas oficiais não mudaram desde a última verificação.')
    } catch (e) {
      notify('error', errorText(e))
    } finally {
      setChecking(false)
    }
  }

  const categories = useMemo(() => ['todas', ...new Set(rules?.rules.map((r) => r.category) ?? [])], [rules])
  if (!rules) return <div className="page muted">Carregando regras…</div>
  const list = rules.rules.filter((r) => cat === 'todas' || r.category === cat)
  const count = (s: string) => rules.rules.filter((r) => r.status === s).length

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Regras oficiais</h1>
          <p className="muted">
            Critérios da Valve usados pela Inspeção. Cada regra mostra a fonte e quando foi conferida. Versão {rules.version} de {rules.updatedAt} · {count('confirmada')} confirmadas ·{' '}
            {count('a verificar')} a verificar · {count('divergente')} com divergência.
          </p>
        </div>
      </header>

      <section className="card sources-watch" data-testid="sources-watch">
        <div className="row wrap">
          <h2 className="grow">Acompanhamento das fontes oficiais</h2>
          <button className="btn sm" disabled={checking} onClick={check}>
            {checking ? 'Conferindo…' : 'Verificar agora'}
          </button>
          {sources.some((s) => s.changed) && (
            <button className="btn sm" onClick={() => void window.forja.sources.acknowledge().then(setSources)}>
              Já revisei as mudanças
            </button>
          )}
        </div>
        <p className="muted tiny">A Forja confere as páginas oficiais da Valve usadas nas regras (automaticamente a cada 30 dias) e avisa quando o texto de alguma mudou.</p>
        {sources.length > 0 && (
          <ul className="tiny">
            {sources.map((s) => (
              <li key={s.url} className={s.changed ? 'warn-text' : ''}>
                {s.changed ? '⚠ mudou' : s.error ? '✗ erro' : '✓ igual'} · <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> · conferida em {new Date(s.checkedAt).toLocaleDateString(locale())}
                {s.error ? ` (${s.error})` : ''}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="tabs" role="tablist">
        {categories.map((c) => (
          <button key={c} role="tab" aria-selected={cat === c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>
            {c === 'todas' ? 'Todas' : c}
          </button>
        ))}
      </div>

      <ul className="rules">
        {list.map((r) => (
          <li key={r.id} className="card rule">
            <div className="check-top">
              <span className="muted small mono">{r.id}</span>
              <span className={`pill ${STATUS_CLASS[r.status]}`}>{r.status}</span>
            </div>
            <p>{r.description}</p>
            {r.notes && <p className="action">{r.notes}</p>}
            <div className="muted small">
              Fonte:{' '}
              {r.sourceUrl ? (
                <a href={r.sourceUrl} target="_blank" rel="noreferrer">
                  {r.source} <Icon name="external" size={12} />
                </a>
              ) : (
                r.source
              )}{' '}
              · verificada em {r.verifiedAt}
              {r.cs2Build && ` · CS2 build ${r.cs2Build}`}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
