// Configuração da IA em poucos cliques: serviços prontos (grátis), detecção do que já está instalado
// no computador, lista de modelos para escolher e chave guardada no cofre do Windows.

import { useEffect, useState } from 'react'
import type { AiStatus, AppSettings, LocalServiceStatus, SecretName } from '@shared/types'
import { AI_PRESETS, presetById, type AiPreset } from '@shared/aiPresets'
import { errorText, useStore } from '../store'
import { autoSetupAi } from '../aiAuto'

type Kind = 'text' | 'image'

export function AiSetup({ settings, secrets, onChange }: { settings: AppSettings; secrets: Record<SecretName, boolean>; onChange(s: AppSettings, secrets?: Record<SecretName, boolean>): void }) {
  const { notify } = useStore()
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [busy, setBusy] = useState('')
  const [local, setLocal] = useState<{ preset: string; models: string[] }[] | null>(null)
  const refreshStatus = () => window.forja.ai.status().then(setStatus)
  useEffect(() => {
    void refreshStatus()
  }, [settings])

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

  /** Aplica um serviço pronto e já escolhe um modelo da lista (quando o serviço responde). */
  const usePreset = async (p: AiPreset, model?: string) => {
    const base = p.kind === 'text' ? settings.ai.text : settings.ai.image
    const next = { ...base, provider: p.provider, baseUrl: p.baseUrl, model: model ?? p.model, preset: p.id } as typeof base
    let s = await window.forja.settings.set({ ai: { ...settings.ai, [p.kind]: next } })
    if (!next.model && !(p.needsKey && !secrets[p.kind === 'text' ? 'ai.text' : 'ai.image'])) {
      try {
        const models = await window.forja.ai.models(p.kind)
        if (models[0]) s = await window.forja.settings.set({ ai: { ...s.ai, [p.kind]: { ...(p.kind === 'text' ? s.ai.text : s.ai.image), model: models[0] } } })
      } catch {
        // o serviço ainda não respondeu (ex.: falta a chave): o usuário escolhe o modelo depois
      }
    }
    onChange(s)
  }

  /** Um clique: usa o que estiver instalado no PC; senão, os serviços grátis sem chave. */
  const autoSetup = () =>
    run('auto', async () => {
      const found = await window.forja.ai.detectLocal()
      setLocal(found)
      const r = await autoSetupAi()
      setStatus(r.status)
      onChange(await window.forja.settings.get())
      notify(r.status.text.ready && r.status.image.ready ? 'success' : 'info', r.message)
    })

  return (
    <section className="card ai-setup" data-testid="ai-setup">
      <div className="row wrap">
        <h2 className="grow">Inteligência artificial</h2>
        <button className="btn primary" disabled={!!busy} onClick={autoSetup} data-testid="ai-auto">
          {busy === 'auto' ? 'Configurando…' : 'Configurar IA grátis automaticamente'}
        </button>
      </div>
      <p className="muted">
        Um clique escolhe sozinho: o que estiver instalado no seu computador (Ollama, LM Studio, Automatic1111) ou, se não houver, os serviços grátis da Pollinations, que funcionam sem conta. Você pode trocar abaixo a qualquer momento. Nada pago é usado sem você escolher e confirmar o custo.
      </p>
      {local && <p className="tiny muted">No seu PC: {local.length ? local.map((l) => `${presetById(l.preset)?.label} (${l.models.length} modelo(s))`).join(' · ') : 'nenhum serviço de IA local aberto agora.'}</p>}
      <TeamSetup settings={settings} onChange={onChange} />
      <LocalServicesSetup />
      <KindSetup kind="text" title="Texto — conceitos e assistente" settings={settings} hasKey={secrets['ai.text']} status={status?.text} busy={busy} run={run} usePreset={usePreset} onChange={onChange} />
      <KindSetup kind="image" title="Imagem — texturas e retoque" settings={settings} hasKey={secrets['ai.image']} status={status?.image} busy={busy} run={run} usePreset={usePreset} onChange={onChange} />
    </section>
  )
}

function KindSetup(props: {
  kind: Kind
  title: string
  settings: AppSettings
  hasKey: boolean
  status: { ready: boolean; paid: boolean; label: string; reason?: string } | undefined
  busy: string
  run(label: string, fn: () => Promise<void>): Promise<void>
  usePreset(p: AiPreset, model?: string): Promise<void>
  onChange(s: AppSettings, secrets?: Record<SecretName, boolean>): void
}) {
  const { kind, settings, run } = props
  const cfg = kind === 'text' ? settings.ai.text : settings.ai.image
  const current = presetById(cfg.preset)
  const [models, setModels] = useState<string[]>([])
  const [key, setKey] = useState('')
  const [advanced, setAdvanced] = useState(!current && cfg.provider !== 'none')
  const secretName: SecretName = kind === 'text' ? 'ai.text' : 'ai.image'

  const loadModels = () =>
    run(`models-${kind}`, async () => {
      const m = await window.forja.ai.models(kind)
      setModels(m)
      if (!m.length) throw new Error('O serviço não informou modelos. Confira se ele está aberto (e a chave, se precisar).')
    })
  useEffect(() => {
    if (cfg.provider === 'none') return
    window.forja.ai.models(kind).then(setModels).catch(() => setModels([]))
  }, [kind, cfg.provider, cfg.baseUrl, props.hasKey])

  const setModel = (model: string) =>
    run('model', async () => {
      props.onChange(await window.forja.settings.set({ ai: { ...settings.ai, [kind]: { ...cfg, model } } }))
    })

  const presets = AI_PRESETS.filter((p) => p.kind === kind)
  return (
    <div className="kind-setup" data-testid={`ai-kind-${kind}`}>
      <div className="row wrap">
        <h3 className="grow">{props.title}</h3>
        <span className={props.status?.ready ? 'ok-text tiny' : 'warn-text tiny'} data-testid={`ai-status-${kind}`}>
          {props.status ? (props.status.ready ? `✓ Pronto · ${current?.label ?? props.status.label}${props.status.paid ? ' · PAGO' : ' · grátis'}` : props.status.reason) : '…'}
        </span>
      </div>
      <div className="preset-grid">
        {presets.map((p) => (
          <button key={p.id} className={`preset${current?.id === p.id ? ' on' : ''}`} aria-pressed={current?.id === p.id} onClick={() => run(`preset-${p.id}`, () => props.usePreset(p))} title={p.note}>
            <span className="strong">{p.label}</span>
            <span className="preset-badges">
              <span className="chip">{p.free ? 'grátis' : 'pago'}</span>
              {p.local && <span className="chip">no seu PC</span>}
              {p.needsKey ? <span className="chip">precisa de chave</span> : <span className="chip">sem chave</span>}
            </span>
          </button>
        ))}
      </div>
      {current && <p className="tiny muted">{current.note}</p>}
      {cfg.provider !== 'none' && cfg.provider !== 'pollinations' && (
        <div className="row wrap">
          <label className="tiny-label inline">
            Modelo
            {models.length ? (
              <select className="input sm" value={cfg.model} aria-label={`Modelo de ${kind === 'text' ? 'texto' : 'imagem'}`} onChange={(e) => setModel(e.target.value)}>
                {!models.includes(cfg.model) && <option value={cfg.model}>{cfg.model || 'escolha…'}</option>}
                {models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            ) : (
              <input className="input sm" value={cfg.model} placeholder={kind === 'text' ? 'atualize a lista' : 'opcional'} aria-label={`Modelo de ${kind === 'text' ? 'texto' : 'imagem'}`} onChange={(e) => setModel(e.target.value)} />
            )}
          </label>
          <button className="btn sm" disabled={!!props.busy} onClick={loadModels}>
            Atualizar lista
          </button>
          <button className="btn sm" disabled={!!props.busy} onClick={() => run('test', async () => {
            const r = await window.forja.ai.test(kind)
            if (!r.ok) throw new Error(r.message)
            useStore.getState().notify('success', r.message)
          })}>
            Testar
          </button>
        </div>
      )}
      {(current?.needsKey || (!current && cfg.provider !== 'none')) && (
        <div className="row wrap key-field">
          <input className="input" type="password" autoComplete="off" placeholder={props.hasKey ? 'Chave guardada no cofre do Windows' : 'Cole aqui a chave'} value={key} aria-label={`Chave de ${kind === 'text' ? 'texto' : 'imagem'}`} onChange={(e) => setKey(e.target.value)} />
          <button
            className="btn sm"
            disabled={!key.trim()}
            onClick={() =>
              run('key', async () => {
                const sec = await window.forja.settings.setSecret(secretName, key.trim())
                setKey('')
                props.onChange(settings, sec)
                if (current) await props.usePreset(current)
              })
            }
          >
            Guardar chave
          </button>
          {props.hasKey && (
            <button className="btn sm" onClick={() => run('key', async () => props.onChange(settings, await window.forja.settings.setSecret(secretName, null)))}>
              Apagar chave
            </button>
          )}
          {current?.keyUrl && (
            <a className="btn sm" href={current.keyUrl} target="_blank" rel="noreferrer">
              Pegar chave grátis ↗
            </a>
          )}
        </div>
      )}
      <button className="link tiny" onClick={() => setAdvanced(!advanced)}>
        {advanced ? 'Esconder configuração avançada' : 'Configuração avançada (outro endereço, serviço pago, preço)'}
      </button>
      {advanced && <Advanced kind={kind} settings={settings} onChange={props.onChange} run={run} />}
    </div>
  )
}

function Advanced({ kind, settings, onChange, run }: { kind: Kind; settings: AppSettings; onChange(s: AppSettings): void; run(label: string, fn: () => Promise<void>): Promise<void> }) {
  const cfg = kind === 'text' ? settings.ai.text : settings.ai.image
  const [provider, setProvider] = useState<string>(cfg.provider)
  const [baseUrl, setBaseUrl] = useState(cfg.baseUrl)
  const [model, setModel] = useState(cfg.model)
  const price0 = kind === 'text' ? settings.ai.text.pricePer1kTokensUsd : settings.ai.image.pricePerImageUsd
  const [price, setPrice] = useState(price0 === null ? '' : String(price0))
  const label = kind === 'text' ? 'texto' : 'imagem'
  const providers: [string, string][] =
    kind === 'text'
      ? [
          ['none', 'Nenhum'],
          ['openai-compat', 'Compatível com OpenAI']
        ]
      : [
          ['none', 'Nenhum'],
          ['a1111', 'Automatic1111 / Forge'],
          ['pollinations', 'Pollinations'],
          ['huggingface', 'Hugging Face FLUX (grátis com chave)'],
          ['openai-images', 'OpenAI Images (pago)']
        ]
  return (
    <div className="provider-form" data-testid={`provider-${kind}`}>
      <div className="form-grid">
        <label className="tiny-label">
          Provedor
          <select className="input" value={provider} aria-label={`Provedor de ${label}`} onChange={(e) => setProvider(e.target.value)}>
            {providers.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="tiny-label">
          Endereço
          <input className="input" value={baseUrl} aria-label={`Endereço do provedor de ${label}`} onChange={(e) => setBaseUrl(e.target.value)} />
        </label>
        <label className="tiny-label">
          Modelo
          <input className="input" value={model} aria-label={`Modelo de ${label} (avançado)`} onChange={(e) => setModel(e.target.value)} />
        </label>
        <label className="tiny-label">
          {kind === 'text' ? 'Preço por 1000 tokens (US$), só serviço pago' : 'Preço por imagem (US$), só serviço pago'}
          <input className="input" type="number" min={0} step="0.0001" value={price} aria-label={`Preço do provedor de ${label}`} onChange={(e) => setPrice(e.target.value)} />
        </label>
      </div>
      <button
        className="btn sm primary"
        onClick={() =>
          run('adv', async () => {
            const p = price === '' ? null : Number(price)
            const next = kind === 'text' ? { ...settings.ai.text, provider, baseUrl, model, pricePer1kTokensUsd: p, preset: undefined } : { ...settings.ai.image, provider, baseUrl, model, pricePerImageUsd: p, preset: undefined }
            onChange(await window.forja.settings.set({ ai: { ...settings.ai, [kind]: next } as AppSettings['ai'] }))
          })
        }
      >
        Salvar configuração avançada
      </button>
    </div>
  )
}

/** IAs trabalhando juntas: o mesmo pedido vai para todas as IAs de texto disponíveis e fica a melhor resposta. */
function TeamSetup({ settings, onChange }: { settings: AppSettings; onChange(s: AppSettings): void }) {
  const on = settings.ai.team !== false
  const [members, setMembers] = useState<{ label: string; local: boolean }[] | null>(null)
  useEffect(() => {
    window.forja.ai.team().then(setMembers).catch(() => setMembers([]))
  }, [settings])
  return (
    <div className="team-setup" data-testid="ai-team">
      <label className="check-label">
        <input
          type="checkbox"
          checked={on}
          aria-label="IAs trabalhando juntas"
          onChange={async (e) => onChange(await window.forja.settings.set({ ai: { ...settings.ai, team: e.target.checked } }))}
        />{' '}
        <strong>IAs trabalhando juntas</strong>
      </label>
      <p className="muted tiny">
        Na criação automática, o mesmo pedido vai para todas as IAs de texto grátis disponíveis (a escolhida abaixo, a Pollinations e as instaladas no seu PC, como Ollama e LM Studio). Cada resposta ganha uma nota e a Forja usa a melhor. Demora um pouco mais e não gasta nada.
      </p>
      {members && (
        <p className="tiny">
          Participando agora: {members.length ? members.map((m) => `${m.label}${m.local ? ' (no seu PC)' : ''}`).join(' · ') : 'nenhuma IA pronta'}
        </p>
      )}
    </div>
  )
}

/** Onde baixar e como configurar cada serviço (abre no navegador do sistema). */
const SETUP_GUIDE: Record<string, { url: string; site: string; steps: string[] }> = {
  ollama: {
    url: 'https://ollama.com/download',
    site: 'ollama.com',
    steps: ['Baixe e instale o Ollama para Windows.', 'Ligue "Abrir com a Forja" aqui.', 'Em Texto, escolha "Ollama" e um modelo (ex.: qwen3 ou llama3.2).']
  },
  lmstudio: {
    url: 'https://lmstudio.ai/download',
    site: 'lmstudio.ai',
    steps: ['Baixe e instale o LM Studio.', 'Abra o LM Studio uma vez e baixe um modelo (aba Discover).', 'Em Developer, ative o servidor local: isso instala a ferramenta "lms", que a Forja usa para abrir e fechar.']
  },
  a1111: {
    url: 'https://github.com/lllyasviel/stable-diffusion-webui-forge',
    site: 'github.com (Forge)',
    steps: ['Baixe o pacote "one-click" do Forge (ou o Automatic1111) e descompacte.', 'Rode o webui-user.bat uma vez para ele terminar de instalar.', 'Clique em "Escolher webui-user.bat…" e ligue "Abrir com a Forja" — a Forja liga o --api sozinha.']
  }
}

/** Serviços de IA no PC: abrir com a Forja, reabrir se fecharem e fechar ao sair. */
function LocalServicesSetup() {
  const [list, setList] = useState<LocalServiceStatus[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const refresh = () => window.forja.services.list().then(setList).catch(() => setList([]))
  useEffect(() => {
    void refresh()
    const t = setInterval(() => void refresh(), 5000)
    return () => clearInterval(t)
  }, [])
  const act = async (id: string, fn: () => Promise<LocalServiceStatus[]>) => {
    setBusy(id)
    try {
      setList(await fn())
    } catch (e) {
      useStore.getState().notify('error', errorText(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="local-services" data-testid="local-services">
      <strong>Serviços de IA no seu computador</strong>
      <p className="muted tiny">Ligado: a Forja abre o serviço junto com ela (escondido, sem janela), abre de novo se ele fechar enquanto a Forja estiver aberta e fecha quando você fechar a Forja.</p>
      <ul className="svc-list">
        {list?.map((s) => (
          <li key={s.id} className="svc">
            <span className={`svc-dot ${s.running ? 'on' : s.installed ? 'off' : 'none'}`} aria-hidden />
            <div className="grow">
              <div className="strong tiny">
                {s.label} <span className="muted">· {s.running ? 'rodando' : s.installed ? 'parado' : 'não instalado'}{s.restarts ? ` · reaberto ${s.restarts}× nos últimos 10 min` : ''}</span>
              </div>
              {(s.installed || s.path) && <div className="muted tiny">{s.id === 'a1111' && s.path ? s.path : s.note}</div>}
            </div>
            <button className="icon-btn" title="Configuração rápida: onde baixar e como configurar" aria-label={`Configurar ${s.label}`} aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
              ⚙
            </button>
            {s.id === 'a1111' && (s.installed || open === s.id) && (
              <button
                className="btn xs"
                onClick={() =>
                  void act(s.id, async () => {
                    const p = await window.forja.services.pickPath()
                    return p ? window.forja.services.configure('a1111', { autoStart: s.autoStart, path: p }) : window.forja.services.list()
                  })
                }
              >
                {s.path ? 'Trocar arquivo…' : 'Escolher webui-user.bat…'}
              </button>
            )}
            {s.installed && <label className="check-label tiny" title="Abrir com a Forja, manter aberto e fechar ao sair">
              <input type="checkbox" checked={s.autoStart} disabled={!s.installed || busy === s.id} aria-label={`Abrir ${s.label} com a Forja`} onChange={(e) => void act(s.id, () => window.forja.services.configure(s.id, { autoStart: e.target.checked }))} />{' '}
              Abrir com a Forja
            </label>}
            {s.installed && (s.running ? (
              <button className="btn xs" disabled={busy === s.id} onClick={() => void act(s.id, () => window.forja.services.stop(s.id))}>
                Fechar
              </button>
            ) : (
              <button className="btn xs" disabled={busy === s.id} onClick={() => void act(s.id, () => window.forja.services.start(s.id))}>
                {busy === s.id ? 'Abrindo…' : 'Abrir agora'}
              </button>
            ))}
            {open === s.id && (
              <div className="svc-guide" data-testid={`svc-guide-${s.id}`}>
                <a href={SETUP_GUIDE[s.id].url} target="_blank" rel="noreferrer" className="btn xs primary">
                  Baixar em {SETUP_GUIDE[s.id].site} ↗
                </a>
                <ol className="tiny">
                  {SETUP_GUIDE[s.id].steps.map((st) => (
                    <li key={st}>{st}</li>
                  ))}
                </ol>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
