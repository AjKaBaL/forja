import { locale } from '@shared/i18n'
import { useState } from 'react'
import type { FinishStyleInfo } from '@shared/types'
import { errorText, useStore } from '../store'
import { Icon } from '../components/Icon'
import { uiConfirm } from '../components/Dialogs'
import { STATUS_LABEL, styleLabel } from '../labels'

export function EnvironmentPage() {
  const { env, envLoading, scanEnv, notify, mode } = useStore()
  const [open, setOpen] = useState<string | null>(null)
  const [installing, setInstalling] = useState(false)

  const installReader = async () => {
    setInstalling(true)
    try {
      const st = await window.forja.models.install()
      notify('success', `Leitor de modelos ${st.version ?? ''} instalado e conferido.`)
      await scanEnv()
    } catch (e) {
      notify('error', errorText(e))
    } finally {
      setInstalling(false)
    }
  }

  const openTools = async () => {
    try {
      const r = await window.forja.env.openWorkshopTools()
      notify('info', r.message)
    } catch (e) {
      notify('error', errorText(e))
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Ambiente</h1>
          <p className="muted">
            Verificação somente leitura do seu computador e das ferramentas oficiais. Nada é instalado ou alterado sem você pedir.
            {env && ` Última verificação: ${new Date(env.generatedAt).toLocaleTimeString(locale())}.`}
          </p>
        </div>
        <div className="head-actions">
          <button className="btn" onClick={openTools} disabled={!env?.workshop.workshopToolsInstalled}>
            <Icon name="external" /> Abrir Workshop Tools
          </button>
          <button className="btn primary" onClick={() => void scanEnv()} disabled={envLoading}>
            <Icon name="refresh" /> {envLoading ? 'Verificando…' : 'Verificar de novo'}
          </button>
        </div>
      </header>

      {!env && envLoading && <div className="progress" role="progressbar" aria-label="Verificando o ambiente" />}

      {env && (
        <>
          <ul className="checks">
            {env.checks.map((c) => (
              <li key={c.id} className={`check ${c.status}`}>
                <span className="dot" aria-hidden />
                <div className="check-body">
                  <div className="check-top">
                    <span className="strong">{c.label}</span>
                    <span className={`pill ${c.status}`}>{STATUS_LABEL[c.status]}</span>
                  </div>
                  <div className="muted">{c.detail}</div>
                  {c.action && <div className="action">{c.action}</div>}
                  {c.id === 'reader' && c.status === 'missing' && (
                    <button className="btn primary" style={{ marginTop: 8 }} onClick={() => void installReader()} disabled={installing}>
                      <Icon name="import" /> {installing ? 'Baixando e conferindo…' : 'Instalar leitor de modelos'}
                    </button>
                  )}
                  {c.id === 'reader' && c.status !== 'missing' && (
                    <div className="row wrap" style={{ marginTop: 8 }}>
                      <button className="btn sm" onClick={() => void installReader()} disabled={installing} title="Baixa de novo do GitHub oficial e confere o SHA-256">
                        {installing ? 'Baixando e conferindo…' : 'Reparar / reinstalar leitor'}
                      </button>
                      <button
                        className="btn sm"
                        onClick={async () => {
                          if (!(await uiConfirm('Apagar o cache dos modelos e texturas extraídos do CS2? Ele é refeito sozinho quando preciso; seus projetos não são afetados.', 'Limpar cache'))) return
                          await window.forja.models.clearCache()
                          useStore.getState().notify('success', 'Cache limpo. Os modelos serão extraídos de novo quando você abrir o 3D.')
                        }}
                      >
                        Limpar cache dos modelos
                      </button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {env.registry && (
            <section className="card" data-testid="registry">
              <h2>Recursos desta versão do CS2</h2>
              <p className="muted">
                Build {env.registry.build}: {env.registry.styleCount} estilos e {env.registry.paramCount} parâmetros registrados (vista pela primeira vez em{' '}
                {new Date(env.registry.firstSeen).toLocaleDateString(locale())}).
              </p>
              {!env.registry.previousBuild ? (
                <p className="muted tiny">Primeira build registrada. Quando o CS2 atualizar, a Forja mostra aqui o que mudou nos estilos e parâmetros.</p>
              ) : env.registry.changes.length === 0 ? (
                <p className="muted tiny">Sem mudanças nos estilos e parâmetros desde a build {env.registry.previousBuild}.</p>
              ) : (
                <>
                  <p className="warn-text tiny">
                    {env.registry.changes.length} mudança(s) desde a build {env.registry.previousBuild}. Revise os projetos que usam estes estilos:
                  </p>
                  <ul className="tiny">
                    {env.registry.changes.slice(0, 50).map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}

          {env.workshop.finishStyles.length > 0 && (
            <section className="card">
              <h2>Estilos de acabamento encontrados na ferramenta oficial</h2>
              <p className="muted">
                Lidos agora dos templates do CS2 Workshop Tools instalado (build {env.workshop.cs2BuildId}). O painel "Acabamento e desgaste" do Ateliê usa exatamente estes parâmetros.
              </p>
              <div className="styles">
                {env.workshop.finishStyles.map((s) => (
                  <StyleRow key={s.templateFile} s={s} open={open === s.templateFile} advanced={mode === 'avancado'} onToggle={() => setOpen(open === s.templateFile ? null : s.templateFile)} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}

function StyleRow({ s, open, advanced, onToggle }: { s: FinishStyleInfo; open: boolean; advanced: boolean; onToggle(): void }) {
  const params = Object.keys(s.parameters).length
  const textures = Object.keys(s.textures)
  return (
    <div className="style-row">
      <button className="style-head" onClick={onToggle} aria-expanded={open}>
        <span className="strong">{styleLabel(s)}</span>
        <span className="muted small">
          estilo nº {s.paintStyle} · {params} parâmetros · {textures.length} texturas
        </span>
      </button>
      {open && (
        <div className="style-body">
          <div>
            <div className="label">Texturas usadas</div>
            <div className="chips">
              {textures.map((t) => (
                <span key={t} className="chip">
                  {t.replace(/^Texture/, '')}
                </span>
              ))}
            </div>
          </div>
          {advanced && (
            <div>
              <div className="label">Parâmetros (valor padrão no template)</div>
              <table className="table compact">
                <tbody>
                  {Object.entries(s.parameters).map(([k, v]) => (
                    <tr key={k}>
                      <td className="mono">{k}</td>
                      <td className="mono">{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="muted small mono">Arquivo: {s.templateFile}</div>
            </div>
          )}
          {!advanced && <p className="muted small">Ative o modo Avançado para ver todos os parâmetros.</p>}
        </div>
      )}
    </div>
  )
}
