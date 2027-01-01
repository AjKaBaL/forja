// Configurações: provedores de IA, chave da Steam Web API, pasta dos projetos, atualizações do app,
// atualização das regras e base de conhecimento. As chaves vão direto para o cofre do Windows.

import { locale } from '@shared/i18n'
import { useEffect, useState } from 'react'
import type { AiStatus, AppSettings, KnowledgeEntry, SecretName, UpdatesInfo } from '@shared/types'
import { LANG_NAMES, LANGS } from '@shared/i18n'
import { errorText, useStore } from '../store'
import { AiSetup } from './AiSetup'
import { uiConfirm } from '../components/Dialogs'

export function SettingsPage() {
  const { notify, loadRules, refreshLang, theme, setTheme } = useStore()
  const [s, setS] = useState<AppSettings | null>(null)
  const [secrets, setSecrets] = useState<Record<SecretName, boolean> | null>(null)
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [info, setInfo] = useState<{ version: string; dataDir: string } | null>(null)
  const [updates, setUpdates] = useState<UpdatesInfo | null>(null)
  const [knowledge, setKnowledge] = useState<KnowledgeEntry[]>([])
  const [busy, setBusy] = useState('')

  const refresh = async () => {
    const [a, b, c, d, k] = await Promise.all([window.forja.settings.get(), window.forja.settings.secrets(), window.forja.ai.status(), window.forja.app.info(), window.forja.knowledge.list()])
    setS(a)
    setSecrets(b)
    setStatus(c)
    setInfo(d)
    setKnowledge(k)
  }
  useEffect(() => {
    refresh().catch((e) => notify('error', errorText(e)))
  }, [notify])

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
  const save = (patch: Partial<AppSettings>) =>
    run('salvar', async () => {
      setS(await window.forja.settings.set(patch))
      setStatus(await window.forja.ai.status())
    })

  if (!s || !secrets || !status) return <div className="page muted">Carregando configurações…</div>

  return (
    <div className="page settings-page" data-testid="settings">
      <h1>Configurações</h1>

      <section className="card" data-testid="look">
        <h2>Idioma e aparência</h2>
        <div className="form-row">
          <label className="muted small">
            Idioma
            <select className="input" value={s.language ?? 'auto'} data-testid="language" onChange={(e) => void save({ language: e.target.value as AppSettings['language'] }).then(refreshLang)}>
              <option value="auto">Automático (o do Windows)</option>
              {LANGS.map((l) => (
                <option key={l} value={l} translate="no">
                  {LANG_NAMES[l]}
                </option>
              ))}
            </select>
          </label>
          <label className="muted small">
            Aparência
            <select className="input" value={theme} data-testid="theme" onChange={(e) => setTheme(e.target.value as typeof theme)}>
              <option value="dark">Escuro</option>
              <option value="light">Claro</option>
            </select>
          </label>
        </div>
      </section>

      <AiSetup
        settings={s}
        secrets={secrets}
        onChange={(next, sec) => {
          setS(next)
          if (sec) setSecrets(sec)
          void window.forja.ai.status().then(setStatus)
        }}
      />

      <section className="card">
        <h2>Steam Web API (pesquisa de referências)</h2>
        <p className="muted">
          A pesquisa na Workshop usa a API oficial com a sua chave (grátis em <code>steamcommunity.com/dev/apikey</code>). A Forja nunca pede a sua senha da Steam. Adicionar uma referência pelo link funciona sem chave.
        </p>
        <KeyField hasKey={secrets['steam.webapi']} label="Chave da Steam Web API" onSave={(v) => run('chave', async () => void setSecrets(await window.forja.settings.setSecret('steam.webapi', v)))} />
      </section>

      <section className="card">
        <h2>Pasta dos projetos</h2>
        <p className="muted">
          Agora: <code>{s.projectsDir ?? `${info?.dataDir ?? ''}\\projects`}</code>. Ao trocar, os projetos são copiados para a nova pasta; a pasta antiga não é apagada.
        </p>
        <button className="btn" disabled={!!busy} onClick={() => run('pasta', async () => {
          const r = await window.forja.settings.chooseProjectsDir()
          if (r) {
            setS(r)
            notify('success', `Projetos copiados para ${r.projectsDir}. A pasta antiga continua guardada.`)
          }
        })}>
          Escolher outra pasta…
        </button>
      </section>

      <section className="card" data-testid="updates">
        <h2>Versões do app</h2>
        <p className="muted">
          Versão instalada: <strong>{info?.version}</strong>. As versões vêm do GitHub do projeto; você pode instalar uma mais nova ou voltar para uma anterior. O instalador é conferido (SHA-256) e nunca apaga seus projetos.
        </p>
        <div className="row">
          <input className="input" placeholder="dono/repositorio" defaultValue={s.updatesRepo} aria-label="Repositório de versões" onBlur={(e) => e.target.value !== s.updatesRepo && save({ updatesRepo: e.target.value })} />
          <button className="btn" disabled={!!busy} onClick={() => run('versões', async () => setUpdates(await window.forja.updates.check()))}>
            Procurar versões
          </button>
        </div>
        {updates && (
          <ul className="release-list">
            {updates.releases.length === 0 && <li className="muted">Nenhuma versão publicada ainda.</li>}
            {updates.releases.map((r) => (
              <li key={r.version}>
                <span className="strong">{r.version}</span> <span className="muted tiny">{r.date ? new Date(r.date).toLocaleDateString(locale()) : ''}</span>
                {r.version === updates.current && <span className="chip">instalada</span>}
                <button
                  className="btn sm"
                  disabled={!!busy || r.version === updates.current || !r.assetUrl}
                  title={!r.assetUrl ? 'Sem instalador publicado' : !r.sha256 ? 'Sem SHA-256 publicado: não será instalada' : ''}
                  onClick={() =>
                    void uiConfirm(`Baixar e abrir o instalador da versão ${r.version}? Seus projetos não serão apagados.`, 'Baixar e abrir').then((ok) => void (ok &&
                    run('instalar', async () => notifyResult(await window.forja.updates.install(r.version)))))
                  }
                >
                  {versionCmp(r.version, updates.current) < 0 ? 'Voltar para esta' : 'Instalar'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>Regras oficiais</h2>
        <p className="muted">Quando a Valve mudar a documentação, um arquivo de regras mais novo pode ser importado sem instalar outra versão do app.</p>
        <button className="btn" disabled={!!busy} onClick={() => run('regras', async () => {
          const r = await window.forja.rulesUpdate.importFile()
          if (r) {
            await loadRules()
            notify('success', `Regras atualizadas para a versão ${r.version}.`)
          }
        })}>
          Importar arquivo de regras…
        </button>
      </section>

      <section className="card" data-testid="knowledge">
        <h2>Base de conhecimento</h2>
        <p className="muted">O que funcionou e os erros encontrados nos seus projetos (Inspeção, Conceito, notas). O Assistente usa esta lista.</p>
        {knowledge.length === 0 ? (
          <p className="muted tiny">Ainda vazia. Ela cresce quando você roda a Inspeção e salva conceitos e notas.</p>
        ) : (
          <ul className="knowledge-list">
            {knowledge.slice(0, 60).map((k) => (
              <li key={k.id}>
                <span className="chip">{k.kind}</span> {k.text} <span className="muted tiny">· {k.projectName ?? 'geral'} · {new Date(k.at).toLocaleDateString(locale())}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )

  function notifyResult(r: { ok: boolean; message: string }) {
    notify(r.ok ? 'success' : 'error', r.message)
  }
}

const versionCmp = (a: string, b: string): number => {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let k = 0; k < 3; k++) if ((pa[k] || 0) !== (pb[k] || 0)) return (pa[k] || 0) - (pb[k] || 0)
  return 0
}

function KeyField({ hasKey, label, onSave }: { hasKey: boolean; label: string; onSave(v: string | null): void }) {
  const [v, setV] = useState('')
  return (
    <div className="row wrap key-field">
      <input className="input" type="password" autoComplete="off" placeholder={hasKey ? 'Chave guardada no cofre do Windows' : label} value={v} aria-label={label} onChange={(e) => setV(e.target.value)} />
      <button className="btn sm" disabled={!v.trim()} onClick={() => (onSave(v.trim()), setV(''))}>
        Guardar chave
      </button>
      {hasKey && (
        <button className="btn sm" onClick={() => onSave(null)}>
          Apagar chave
        </button>
      )}
    </div>
  )
}
