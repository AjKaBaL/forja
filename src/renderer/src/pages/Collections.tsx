// Coleções: várias armas com a mesma identidade visual (paleta, símbolos, padrões). Cada arma é um
// projeto próprio, com o UV e a escala da sua arma; a coleção guarda o que é comum.

import { useEffect, useState } from 'react'
import type { Collection } from '@shared/types'
import { styleLabel } from '../labels'
import { errorText, useStore } from '../store'
import { uiConfirm } from '../components/Dialogs'

export function CollectionsPage() {
  const { projects, rules, env, notify, loadProjects, openProject } = useStore()
  const [list, setList] = useState<Collection[]>([])
  const [name, setName] = useState('')
  const [theme, setTheme] = useState('')
  const [palette, setPalette] = useState<string[]>(['#1d3557', '#457b9d', '#a8dadc', '#f1faee'])
  const [symbols, setSymbols] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const [weapon, setWeapon] = useState('')
  const [style, setStyle] = useState('')
  const styles = env?.workshop.finishStyles ?? []

  const refresh = () => window.forja.collections.list().then(setList)
  useEffect(() => {
    refresh().catch((e) => notify('error', errorText(e)))
  }, [notify])
  useEffect(() => {
    if (!weapon && rules?.weapons[0]) setWeapon(rules.weapons[0].id)
    if (!style && styles[0]) setStyle(styleLabel(styles[0]))
  }, [rules, styles, weapon, style])

  const run = async (fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (e) {
      notify('error', errorText(e))
    }
  }

  return (
    <div className="page" data-testid="collections">
      <h1>Coleções</h1>
      <p className="muted">Crie várias armas com a mesma identidade visual. Cada arma é um projeto com o UV e o tamanho dela (a escala por tamanho da arma vem do jogo); a coleção guarda a paleta, os símbolos e as notas em comum.</p>

      <section className="card">
        <h2>Nova coleção</h2>
        <div className="form-grid">
          <label className="tiny-label">
            Nome
            <input className="input" value={name} aria-label="Nome da coleção" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="tiny-label">
            Tema
            <input className="input" value={theme} aria-label="Tema da coleção" onChange={(e) => setTheme(e.target.value)} />
          </label>
        </div>
        <div className="palette-editor">
          <span className="tiny">Paleta comum</span>
          {palette.map((c, i) => (
            <input key={i} type="color" value={c} aria-label={`Cor da coleção ${i + 1}`} onChange={(e) => setPalette(palette.map((x, k) => (k === i ? e.target.value : x)))} />
          ))}
          {palette.length < 8 && (
            <button className="btn sm" onClick={() => setPalette([...palette, '#808080'])}>
              + cor
            </button>
          )}
        </div>
        <label className="tiny-label">
          Símbolos e padrões em comum
          <textarea className="input" rows={2} value={symbols} aria-label="Símbolos da coleção" onChange={(e) => setSymbols(e.target.value)} />
        </label>
        <button
          className="btn primary"
          disabled={!name.trim()}
          onClick={() =>
            run(async () => {
              await window.forja.collections.create(name, theme, { palette, symbols, notes: '' })
              setName('')
              setTheme('')
              setSymbols('')
              await refresh()
            })
          }
        >
          Criar coleção
        </button>
      </section>

      {list.map((c) => {
        const members = projects.filter((p) => p.collectionId === c.id)
        return (
          <section key={c.id} className="card" data-testid="collection">
            <div className="row wrap">
              <h2 className="grow" translate="no">{c.name}</h2>
              <span className="swatches">
                {c.identity.palette.map((h) => (
                  <span key={h} className="swatch" style={{ background: h }} title={h} />
                ))}
              </span>
              <button className="btn sm" onClick={() => setOpen(open === c.id ? null : c.id)}>
                {open === c.id ? 'Fechar' : 'Adicionar arma'}
              </button>
              <button className="btn sm" onClick={async () => (await uiConfirm(`Desfazer a coleção "${c.name}"? Os projetos continuam existindo.`, 'Desfazer')) && run(async () => (await window.forja.collections.remove(c.id), await refresh(), await loadProjects()))}>
                Desfazer coleção
              </button>
            </div>
            <p className="muted tiny">
              Tema: {c.theme || '—'} · Símbolos: {c.identity.symbols || '—'}
            </p>
            <ul className="tiny">
              {members.length === 0 && <li className="muted">Nenhuma arma ainda.</li>}
              {members.map((p) => (
                <li key={p.id}>
                  <button className="link" translate="no" onClick={() => openProject(p.id)}>
                    {p.name}
                  </button>{' '}
                  <span className="muted">· {rules?.weapons.find((w) => w.id === p.weaponId)?.name ?? p.weaponId} · {p.finishStyle}</span>
                </li>
              ))}
            </ul>
            {open === c.id && (
              <div className="row wrap">
                <select className="input sm" value={weapon} aria-label="Arma da coleção" onChange={(e) => setWeapon(e.target.value)}>
                  {rules?.weapons.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <select className="input sm" value={style} aria-label="Estilo da arma da coleção" onChange={(e) => setStyle(e.target.value)}>
                  {styles.map((s) => (
                    <option key={s.templateFile} value={styleLabel(s)}>
                      {styleLabel(s)}
                    </option>
                  ))}
                </select>
                <button
                  className="btn sm primary"
                  disabled={!weapon || !style}
                  onClick={() =>
                    run(async () => {
                      const wName = rules?.weapons.find((w) => w.id === weapon)?.name ?? weapon
                      await window.forja.projects.create({ name: `${c.name} — ${wName}`, weaponId: weapon, finishStyle: style, theme: c.theme, collectionId: c.id })
                      await loadProjects()
                      notify('success', `${wName} adicionada à coleção.`)
                    })
                  }
                >
                  Criar projeto desta arma
                </button>
                <select className="input sm" value="" aria-label="Adicionar projeto existente" onChange={(e) => e.target.value && run(async () => (await window.forja.collections.assign(Number(e.target.value), c.id), await loadProjects()))}>
                  <option value="">Ou adicionar um projeto existente…</option>
                  {projects
                    .filter((p) => p.collectionId !== c.id)
                    .map((p) => (
                      <option key={p.id} value={p.id} translate="no">
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
