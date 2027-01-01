// Conceito IA: tema(s), paleta e intenção → conceito descrito, paletas, elementos, variações e uma
// textura-base utilizável (no tamanho do documento, sem emenda quando o estilo repete o padrão).
// Nada é enviado sem provedor configurado; serviço pago mostra o custo e pede confirmação.

import { useEffect, useState } from 'react'
import type { Collection, FinishStyleInfo, Project, Weapon } from '@shared/types'
import { conceptMessages, forbiddenContent, parseConcept, texturePrompt, THEMES, type ConceptInput, type ConceptResult } from '@shared/ai'
import { extractPalette, makeSeamless, seamScore, fromHex } from '@shared/imaging/analysis'
import { STYLE_TRAITS, styleCode } from '@shared/finishModel'
import { paramKey } from '@shared/finish'
import type { AtelierEngine } from './engine'
import { confirmAiUse, pngToImageData } from '../aiGuard'
import { AiReadyBanner } from '../components/AiReadyBanner'

type Run = (fn: () => void | Promise<void>) => void

interface Saved {
  input: ConceptInput
  result: ConceptResult | null
  at: string
}

export function ConceptPanel({ engine, project, style, weapon, run }: { engine: AtelierEngine; project: Project; style: FinishStyleInfo | null; weapon: Weapon | undefined; run: Run }) {
  const traits = style ? STYLE_TRAITS[styleCode(style.templateFile)] : null
  const [input, setInput] = useState<ConceptInput>({
    weapon: weapon?.name ?? project.weaponId,
    themes: [],
    customTheme: project.theme,
    palette: [],
    finishStyle: style?.name ?? project.finishStyle,
    intensity: 3,
    detail: 3,
    artStyle: '',
    kind: 'padrao',
    complexity: 3,
    seamless: traits ? traits.mapping !== 'uv' : false
  })
  const [result, setResult] = useState<ConceptResult | null>(null)
  const [busy, setBusy] = useState('')
  const [texture, setTexture] = useState<{ img: ImageData; url: string } | null>(null)
  const [collection, setCollection] = useState<Collection | null>(null)
  useEffect(() => {
    if (project.collectionId === null) return setCollection(null)
    window.forja.collections.list().then((l) => setCollection(l.find((c) => c.id === project.collectionId) ?? null))
  }, [project.collectionId])

  useEffect(() => {
    window.forja.projectData.get<Saved>(project.id, 'concept').then((s) => {
      if (!s) return
      setInput((cur) => ({ ...cur, ...s.input }))
      setResult(s.result)
    })
  }, [project.id])

  const persist = (inp: ConceptInput, res: ConceptResult | null) => window.forja.projectData.set(project.id, 'concept', { input: inp, result: res, at: new Date().toISOString() } satisfies Saved)

  const task = (label: string, fn: () => Promise<void>) =>
    run(async () => {
      setBusy(label)
      try {
        await fn()
      } finally {
        setBusy('')
      }
    })

  const generate = () =>
    task('conceito', async () => {
      const bad = forbiddenContent(`${input.customTheme} ${input.artStyle}`)
      if (bad) throw new Error(`O tema cita "${bad}". Marcas, personagens, pessoas reais, URL e símbolos de terceiros são proibidos na Workshop.`)
      await confirmAiUse('text', 1500, 'Gerar o conceito')
      const text = await window.forja.ai.chat(conceptMessages(input), true)
      const r = parseConcept(text)
      const badOut = forbiddenContent(`${r.title} ${r.description} ${r.elements.join(' ')} ${r.texturePrompt}`)
      if (badOut) throw new Error(`A IA sugeriu algo proibido ("${badOut}"). Gere de novo ou mude o tema.`)
      setResult(r)
      await persist(input, r)
      await window.forja.knowledge.add(project.id, 'conceito', `${r.title}: ${r.description.slice(0, 200)}`)
    })

  const genTexture = () =>
    task('textura', async () => {
      if (!result) return
      await confirmAiUse('image', 1, 'Gerar a textura-base')
      const png = await window.forja.ai.image(texturePrompt(result, input.palette, input.seamless), engine.width)
      const img = await pngToImageData(png)
      showTexture(img)
    })

  const showTexture = (img: ImageData) => {
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    c.getContext('2d')!.putImageData(img, 0, 0)
    setTexture({ img, url: c.toDataURL('image/png') })
  }

  const usePalette = (colors: string[]) =>
    run(async () => {
      const next = { ...input, palette: colors.slice(0, 6) }
      setInput(next)
      await persist(next, result)
      // Estilos de pintura por números: as 4 primeiras cores viram Base / R / G / B do acabamento.
      const spec = style?.spec
      if (spec && traits && traits.color !== 'pattern') {
        engine.setFinish('Paleta do Conceito IA', (f) => {
          colors.slice(0, 4).forEach((hex, i) => {
            const p = spec.params.find((x) => x.name === `g_vColor${i}`)
            const rgb = fromHex(hex)
            if (p && rgb) f.values[paramKey(p)] = rgb
          })
        })
      }
    })

  const sendToAtelier = () =>
    run(async () => {
      if (!texture) return
      const c = document.createElement('canvas')
      c.width = engine.width
      c.height = engine.height
      const g = c.getContext('2d')!
      const src = document.createElement('canvas')
      src.width = texture.img.width
      src.height = texture.img.height
      src.getContext('2d')!.putImageData(texture.img, 0, 0)
      g.imageSmoothingQuality = 'high'
      g.drawImage(src, 0, 0, c.width, c.height)
      if (engine.meta.activeMapId !== 'TexturePattern') engine.switchMap('TexturePattern')
      engine.addLayer(`Conceito IA — ${result?.title ?? 'textura'}`, c)
    })

  const seam = texture ? seamScore(texture.img) : null
  const texPalette = texture ? extractPalette(texture.img, 5) : []

  return (
    <div className="side-tab-body" data-testid="concept-panel">
      <h3>Conceito IA</h3>
      <AiReadyBanner kind="text" />
      <p className="muted tiny">Combine temas e gere ideias, paletas e uma textura-base original. Marcas, personagens e pessoas reais são bloqueados.</p>
      {collection && (
        <div className="collection-box">
          <span className="tiny">
            Coleção <strong translate="no">{collection.name}</strong>
            {collection.identity.symbols ? ` · ${collection.identity.symbols}` : ''}
          </span>
          <span className="swatches">
            {collection.identity.palette.map((c) => (
              <span key={c} className="swatch" style={{ background: c }} />
            ))}
          </span>
          <button className="btn sm" onClick={() => usePalette(collection.identity.palette)}>
            Usar paleta da coleção
          </button>
        </div>
      )}
      <div className="theme-chips" role="group" aria-label="Temas">
        {THEMES.map((t) => {
          const on = input.themes.includes(t)
          return (
            <button key={t} className={`chip-btn${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setInput({ ...input, themes: on ? input.themes.filter((x) => x !== t) : [...input.themes, t] })}>
              {t}
            </button>
          )
        })}
      </div>
      <label className="tiny-label">
        Tema personalizado
        <input className="input sm" value={input.customTheme} aria-label="Tema personalizado" onChange={(e) => setInput({ ...input, customTheme: e.target.value })} />
      </label>
      <label className="tiny-label">
        Estilo artístico
        <input className="input sm" placeholder="ex.: geométrico plano, aquarela, gravura" value={input.artStyle} aria-label="Estilo artístico" onChange={(e) => setInput({ ...input, artStyle: e.target.value })} />
      </label>
      <div className="slider-grid">
        {(
          [
            ['intensity', 'Intensidade'],
            ['detail', 'Detalhe'],
            ['complexity', 'Complexidade']
          ] as const
        ).map(([k, l]) => (
          <label key={k} className="tiny-label">
            {l}: {input[k]}
            <input type="range" min={1} max={5} value={input[k]} aria-label={l} onChange={(e) => setInput({ ...input, [k]: Number(e.target.value) })} />
          </label>
        ))}
      </div>
      <div className="row wrap">
        <label className="check-label">
          <input type="radio" name="kind" checked={input.kind === 'padrao'} onChange={() => setInput({ ...input, kind: 'padrao' })} /> Padrão
        </label>
        <label className="check-label">
          <input type="radio" name="kind" checked={input.kind === 'ilustracao'} onChange={() => setInput({ ...input, kind: 'ilustracao' })} /> Ilustração
        </label>
        <label className="check-label" title="Necessário nos estilos de padrão repetido/projetado">
          <input type="checkbox" checked={input.seamless} onChange={(e) => setInput({ ...input, seamless: e.target.checked })} /> Sem emenda
        </label>
      </div>
      <PaletteEditor colors={input.palette} onChange={(palette) => setInput({ ...input, palette })} />
      <button className="btn primary" disabled={!!busy} onClick={generate}>
        {busy === 'conceito' ? 'Gerando conceito…' : 'Gerar conceito'}
      </button>

      {result && (
        <div className="concept-result" data-testid="concept-result">
          <h4 translate="no">{result.title}</h4>
          <p className="tiny" translate="no">{result.description}</p>
          {result.palettes.map((p) => (
            <div key={p.name} className="palette-row">
              <span className="tiny" translate="no">{p.name}</span>
              <span className="swatches">
                {p.colors.map((c) => (
                  <span key={c} className="swatch" style={{ background: c }} title={c} />
                ))}
              </span>
              <button className="btn sm" onClick={() => usePalette(p.colors)}>
                Usar paleta
              </button>
            </div>
          ))}
          {result.elements.length > 0 && (
            <>
              <div className="subhead">Elementos</div>
              <ul className="tiny">
                {result.elements.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </>
          )}
          {result.variations.length > 0 && (
            <>
              <div className="subhead">Variações</div>
              <ul className="tiny">
                {result.variations.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </>
          )}
          <button className="btn" disabled={!!busy} onClick={genTexture}>
            {busy === 'textura' ? 'Gerando textura…' : 'Gerar textura-base'}
          </button>
        </div>
      )}

      {texture && (
        <div className="concept-texture" data-testid="concept-texture">
          <img src={texture.url} alt="Textura-base gerada" />
          <p className="tiny">
            {texture.img.width}×{texture.img.height} · emenda: {seam !== null ? `${(seam * 100).toFixed(1)}%` : '—'} {seam !== null && seam <= 0.04 ? '(sem emenda)' : ''}
          </p>
          <span className="swatches">
            {texPalette.map((c) => (
              <span key={c.hex} className="swatch" style={{ background: c.hex }} title={`${c.hex} · ${(c.share * 100).toFixed(0)}%`} />
            ))}
          </span>
          <div className="row wrap">
            <button className="btn sm" onClick={() => showTexture(new ImageData(new Uint8ClampedArray(makeSeamless(texture.img).data), texture.img.width, texture.img.height))}>
              Tornar sem emenda
            </button>
            <button className="btn sm" onClick={() => usePalette(texPalette.map((c) => c.hex))}>
              Usar estas cores
            </button>
            <button className="btn sm primary" onClick={sendToAtelier}>
              Enviar ao Ateliê como camada
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function PaletteEditor({ colors, onChange }: { colors: string[]; onChange(c: string[]): void }) {
  return (
    <div className="palette-editor">
      <span className="tiny">Paleta desejada</span>
      {colors.map((c, i) => (
        <span key={i} className="palette-slot">
          <input type="color" value={c} aria-label={`Cor ${i + 1}`} onChange={(e) => onChange(colors.map((x, k) => (k === i ? e.target.value : x)))} />
          <button className="icon-btn tiny" aria-label={`Tirar cor ${i + 1}`} onClick={() => onChange(colors.filter((_, k) => k !== i))}>
            ×
          </button>
        </span>
      ))}
      {colors.length < 6 && (
        <button className="btn sm" onClick={() => onChange([...colors, '#808080'])}>
          + cor
        </button>
      )}
    </div>
  )
}
