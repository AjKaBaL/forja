// Laboratório de Acabamentos e Desgaste: os parâmetros do Workshop Item Editor (lidos do .vcompmat
// oficial), a semente, o desgaste, variações salvas, prévias das 5 faixas e o alerta de legibilidade.

import { useEffect, useMemo, useState } from 'react'
import type { CompositeInputs, FinishParam, FinishStyleInfo, RulesFile } from '@shared/types'
import {
  bandOf,
  bandSamples,
  isRangeParam,
  isVisible,
  paramKey,
  SEED_MAX,
  valueMap,
  valueOf,
  wearBands,
  type FinishSettings,
  type FinishValue
} from '@shared/finish'
import { LEGIBILITY_LOSS_LIMIT, maskPaintLoss, previewValues, STYLE_TRAITS, styleCode, type Raster } from '@shared/finishModel'
import { maskFromRle } from '@shared/imaging/mask'
import type { AtelierEngine } from './engine'
import { pngChannel } from './model3d'
import { Section } from './Panels'

type Run = (fn: () => void | Promise<void>) => void

const GROUP_LABELS: Record<string, string> = {
  Geral: 'Textura',
  Color: 'Cores',
  'Texture Placement': 'Posição da textura',
  Materials: 'Materiais',
  Normals: 'Normais',
  Effects: 'Efeitos',
  'Wear and Grunge': 'Desgaste e sujeira'
}

/** Tradução dos nomes do editor; o nome oficial em inglês fica no "title". */
const PARAM_LABELS: Record<string, string> = {
  'Wear Range': 'Faixa de desgaste',
  'Paint Durability': 'Durabilidade da tinta',
  'Pearlescent Scale': 'Perolado (intensidade)',
  'Use Pearlescence Mask': 'Usar máscara perolada',
  'Pearlescence Mask': 'Máscara perolada',
  'Use Custom Normal Map': 'Usar normal map próprio',
  'Normal Map Texture': 'Normal map',
  'Use Custom Ambient Occlusion': 'Usar oclusão própria',
  'Ambient Occlusion': 'Oclusão de ambiente',
  'Paint Roughness': 'Rugosidade da tinta',
  'Use Roughness Texture': 'Usar textura de rugosidade',
  'Roughness Texture': 'Textura de rugosidade',
  'Use Roughness By Color': 'Rugosidade por cor',
  'Roughness By Color': 'Rugosidade de cada cor',
  'Paint Metalness': 'Metalicidade da tinta',
  'Texture Offset': 'Deslocamento',
  'Texture Rotation': 'Rotação',
  'Texture Scale': 'Escala',
  'Ignore Weapon Size Scale': 'Ignorar escala pelo tamanho da arma',
  'Albedo Texture': 'Textura de cor (albedo)',
  'Pattern Mask': 'Textura-máscara do padrão',
  'Base Coat': 'Cor base',
  'Red Mask': 'Cor da máscara vermelha (R)',
  'Green Mask': 'Cor da máscara verde (G)',
  'Blue Mask': 'Cor da máscara azul (B)',
  'Use Custom Paint-By-Number Masks': 'Usar máscaras próprias de pintura por números',
  'Paint-By-Number Masks': 'Máscaras de pintura por números',
  'Use Paint-By-Number Masks': 'Usar máscaras de pintura por números',
  'Spray Blend': 'Mistura do spray',
  'Base Metal': 'Metal base',
  'Patina Tint': 'Tom da pátina',
  'Patina Wear': 'Desgaste da pátina',
  Grime: 'Sujeira',
  'Patina Mask': 'Máscara da pátina',
  'Material Mask': 'Máscara de material'
}

/** Textura do editor → mapa do Ateliê que a fornece. */
const TEXTURE_SOURCE: Record<string, string> = {
  color: 'Padrão / Cor (TexturePattern)',
  normalmap: 'Normal (TextureNormal)',
  roughness: 'Rugosidade (TexturePaintRoughness)',
  pearlescence_mask: 'Máscara perolada (TexturePearlescenceMask)',
  masks: 'máscaras de pintura por números',
  ao: 'oclusão de ambiente'
}

/** Textura pelo nome do parâmetro (tem prioridade sobre o tipo). */
const TEXTURE_BY_NAME: Record<string, string> = {
  g_tPattern: 'Padrão / Cor (TexturePattern)',
  g_tOverlay: 'Overlay (TextureOverlay)',
  g_tOverlayMask: 'Máscara do overlay (TextureOverlayMask)',
  g_tPatinaAgeMask: 'Máscara de idade da patina (TexturePatinaAgeMask)'
}

function textureSource(p: FinishParam): string {
  const map = TEXTURE_BY_NAME[p.name] ?? (p.textureType && p.textureType !== 'color' ? TEXTURE_SOURCE[p.textureType] : undefined)
  if (map) return `vem do mapa ${map} do Ateliê`
  if (p.runtimePath) return `textura oficial do jogo (${String(p.default).split('/').pop()})`
  return String(p.default)
}

const AXIS = ['X', 'Y', 'Z', 'W']
const MASK_AXIS = ['base', 'R', 'G', 'B']

interface Props {
  engine: AtelierEngine
  style: FinishStyleInfo | null
  rules: RulesFile | null
  composite: { data: CompositeInputs | null; loading: boolean; error: string | null; retry(): void }
  bodyName: string | null
  preview: boolean
  onPreview(on: boolean): void
  /** Renderiza a Bancada 3D com cada desgaste (null se o 3D não estiver aberto). */
  capture: ((wears: number[]) => string[]) | null
  /** Variação mostrada ao lado no 3D (comparação). */
  compareId: string | null
  onCompare(id: string | null): void
  run: Run
}

export function FinishPanel({ engine, style, rules, composite, bodyName, preview, onPreview, capture, compareId, onCompare, run }: Props) {
  const spec = style?.spec ?? null
  const settings: FinishSettings | undefined = engine.meta.finish && engine.meta.finish.style === style?.templateFile ? engine.meta.finish : undefined
  const values = useMemo(() => (spec ? valueMap(spec, settings) : {}), [spec, settings])
  const bands = useMemo(() => wearBands(rules?.rules.find((r) => r.id === 'wear.bands')?.value), [rules])
  const bandRule = rules?.rules.find((r) => r.id === 'wear.bands')
  const [variantName, setVariantName] = useState('')
  const [shots, setShots] = useState<{ label: string; wear: number; url: string }[]>([])
  const [legibility, setLegibility] = useState<{ name: string; loss: number }[] | null>(null)

  const wearParam = spec?.params.find((p) => p.name === 'g_flWearAmount')
  const wearRange = wearParam ? (valueOf(wearParam, settings) as { min: number[]; max: number[] } | null) : null
  const range = wearRange ? { min: wearRange.min[0], max: wearRange.max[0] } : { min: 0, max: 1 }
  const previewWear = settings?.previewWear ?? 0
  const band = bandOf(bands, previewWear)

  // A prévia muda: as capturas antigas deixam de valer.
  useEffect(() => {
    setShots([])
  }, [engine.meta.finish])

  if (!style) {
    return (
      <Section title="Acabamento e desgaste" testId="finish-panel">
        <p className="warn-text tiny">O estilo deste projeto não foi encontrado na ferramenta oficial instalada. Verifique a tela Ambiente.</p>
      </Section>
    )
  }
  if (!spec) {
    return (
      <Section title="Acabamento e desgaste" testId="finish-panel">
        <p className="warn-text tiny">Não foi possível ler os parâmetros oficiais deste estilo (arquivo .vcompmat do CS2 Workshop Tools).</p>
      </Section>
    )
  }

  const traits = STYLE_TRAITS[styleCode(style.templateFile)]
  const setValue = (p: FinishParam, v: FinishValue, coalesce = true) =>
    run(() => engine.setFinish(`Ajustar ${p.label}`, (f) => void (f.values[paramKey(p)] = v), coalesce ? `finish:${paramKey(p)}` : undefined))
  const resetAll = () => run(() => engine.setFinish('Restaurar padrões do acabamento', (f) => void (f.values = {})))

  const visible = spec.params.filter((p) => isVisible(p, values))
  const groups: [string, FinishParam[]][] = []
  for (const p of visible) {
    const g = groups.find((x) => x[0] === p.group)
    if (g) g[1].push(p)
    else groups.push([p.group, [p]])
  }

  const takeShots = () =>
    run(() => {
      if (!capture) throw new Error('Abra o 3D (botão "3D") para gerar as prévias.')
      if (!preview) throw new Error('Ligue "Mostrar acabamento no 3D" para gerar as prévias.')
      const samples = bandSamples(bands, range)
      if (!samples.length) throw new Error('Nenhuma faixa de desgaste cabe na faixa escolhida.')
      const urls = capture(samples.map((s) => s.wear))
      setShots(samples.map((s, i) => ({ label: s.band.name, wear: s.wear, url: urls[i] })))
    })

  const checkLegibility = () =>
    run(async () => {
      if (!composite.data?.textures.wear) throw new Error('As texturas de desgaste do CS2 ainda não foram carregadas.')
      if (!engine.meta.selections.length) throw new Error('Salve com nome as seleções dos elementos importantes (texto, logo próprio, detalhes) no painel Retoque.')
      const pv = previewValues(spec, settings, style.templateFile, composite.data.uvScale, range.max)
      const wear: Raster = await pngChannel(composite.data.textures.wear, 0)
      const cavitySrc = composite.data.textures.cavity ?? composite.data.textures.aopacked
      const cavity = cavitySrc && bodyName === 'hd' ? await pngChannel(cavitySrc, 0) : null
      let patternAlpha: Raster | null = null
      if (traits.alphaDurability && engine.meta.maps.some((m) => m.id === 'PatternAlpha')) {
        const img = engine.flatten('PatternAlpha')
        const d = new Uint8Array(img.width * img.height)
        for (let i = 0; i < d.length; i++) d[i] = img.data[i * 4]
        patternAlpha = { width: img.width, height: img.height, data: d }
      }
      const out = engine.meta.selections.map((s) => ({
        name: s.name,
        loss: maskPaintLoss(maskFromRle(s.width, s.height, s.rle), { wearTex: wear, cavity, patternAlpha, wearScale: pv.wearScale, wearRotation: pv.wearRotation, wearOffset: pv.wearOffset }, range.max)
      }))
      setLegibility(out)
    })

  return (
    <Section title="Acabamento e desgaste" testId="finish-panel">
      <p className="muted tiny">
        {style.name}
        {style.variant !== 'base' ? ` (${style.variant})` : ''} · parâmetros lidos de <code>{spec.file}</code> do CS2 Workshop Tools instalado
      </p>
      <label className="check-label">
        <input type="checkbox" checked={preview} onChange={(e) => onPreview(e.target.checked)} /> Mostrar acabamento no 3D
      </label>
      {preview && composite.loading && <p className="muted tiny">Extraindo as texturas de desgaste da arma do CS2…</p>}
      {preview && composite.error && (
        <p className="warn-text tiny">
          {composite.error}{' '}
          <button className="btn sm" onClick={composite.retry}>
            Tentar de novo
          </button>
        </p>
      )}
      {preview && bodyName && bodyName !== 'hd' && <p className="warn-text tiny">As texturas de composição do jogo são do modelo atual (HD). No modelo legado, a prévia não usa cavidade nem máscaras.</p>}

      <div className="finish-row">
        <label className="tiny-label inline" title="Pattern seed: escolhe os valores sorteados dentro das faixas">
          Semente
          <input
            type="number"
            className="input sm num"
            min={0}
            max={SEED_MAX}
            value={settings?.seed ?? 0}
            aria-label="Semente"
            onChange={(e) => run(() => engine.setFinish('Mudar semente', (f) => void (f.seed = Math.max(0, Math.min(SEED_MAX, Math.round(Number(e.target.value) || 0)))), 'finish:seed'))}
          />
        </label>
        <button className="btn sm" onClick={() => run(() => engine.setFinish('Sortear semente', (f) => void (f.seed = Math.floor(Math.random() * (SEED_MAX + 1)))))}>
          Sortear
        </button>
      </div>
      <p className="muted tiny">A semente da Forja mostra a variação dentro das faixas oficiais, mas não reproduz o sorteio interno do jogo.</p>

      <label className="tiny-label">
        Desgaste da prévia: {previewWear.toFixed(3)} {band ? `· ${band.name}` : ''}
        <input
          type="range"
          min={range.min}
          max={range.max}
          step={0.001}
          value={Math.min(range.max, Math.max(range.min, previewWear))}
          aria-label="Desgaste da prévia"
          onChange={(e) => run(() => engine.setFinish('Mudar desgaste da prévia', (f) => void (f.previewWear = Number(e.target.value)), 'finish:previewWear'))}
        />
      </label>

      {groups.map(([group, params]) => (
        <fieldset key={group} className="finish-group">
          <legend>{GROUP_LABELS[group] ?? group}</legend>
          {params.map((p) => (
            <ParamControl key={paramKey(p)} p={p} value={valueOf(p, settings)} onChange={(v, c) => setValue(p, v, c)} />
          ))}
        </fieldset>
      ))}
      <button className="btn sm" onClick={resetAll}>
        Restaurar padrões oficiais
      </button>

      <fieldset className="finish-group">
        <legend>Variações</legend>
        <div className="finish-row">
          <input className="input sm" placeholder="Nome da variação" value={variantName} aria-label="Nome da variação" onChange={(e) => setVariantName(e.target.value)} />
          <button
            className="btn sm"
            onClick={() =>
              run(() => {
                engine.saveFinishVariant(variantName)
                setVariantName('')
              })
            }
          >
            Salvar variação
          </button>
        </div>
        {(engine.meta.finishVariants ?? []).filter((v) => v.settings.style === style.templateFile).length === 0 && <p className="muted tiny">Nenhuma variação salva. Salve antes de experimentar: a original continua guardada.</p>}
        <ul className="finish-variants" data-testid="finish-variants">
          {(engine.meta.finishVariants ?? [])
            .filter((v) => v.settings.style === style.templateFile)
            .map((v) => (
              <li key={v.id}>
                <span className="grow">
                  {v.name} <span className="muted tiny">· semente {v.settings.seed}</span>
                </span>
                <button className="btn sm" onClick={() => run(() => engine.applyFinishVariant(v.id))}>
                  Usar
                </button>
                <button
                  className={`btn sm${compareId === v.id ? ' on' : ''}`}
                  aria-pressed={compareId === v.id}
                  disabled={!capture || !preview}
                  title="Mostrar esta variação ao lado da configuração atual no 3D"
                  onClick={() => onCompare(compareId === v.id ? null : v.id)}
                >
                  Comparar
                </button>
                <button className="btn sm" onClick={() => run(() => engine.deleteFinishVariant(v.id))} aria-label={`Apagar variação ${v.name}`}>
                  Apagar
                </button>
              </li>
            ))}
        </ul>
      </fieldset>

      <fieldset className="finish-group">
        <legend>Simulador de desgaste</legend>
        <p className="muted tiny">
          Faixas: {bands.map((b) => `${b.short} ${b.min}–${b.max}`).join(' · ')}
          {bandRule?.status === 'divergente' ? ' (a página oficial e o jogo divergem nos limites; veja Regras)' : ''}
        </p>
        <button className="btn sm" onClick={takeShots} disabled={!capture || !preview}>
          Prévias de todas as faixas
        </button>
        {shots.length > 0 && (
          <div className="wear-shots" data-testid="wear-shots">
            {shots.map((s) => (
              <figure key={s.label}>
                <img src={s.url} alt={`Prévia ${s.label}`} />
                <figcaption>
                  {s.label} · {s.wear.toFixed(2)}
                </figcaption>
              </figure>
            ))}
          </div>
        )}
        <button className="btn sm" onClick={checkLegibility} disabled={!composite.data}>
          Conferir legibilidade no desgaste máximo
        </button>
        <p className="muted tiny">Usa as seleções salvas com nome como "elementos importantes" e calcula quanto da tinta delas sai no desgaste {range.max.toFixed(2)}.</p>
        {legibility && (
          <ul className="legibility" data-testid="legibility">
            {legibility.map((l) => (
              <li key={l.name} className={l.loss > LEGIBILITY_LOSS_LIMIT ? 'warn-text' : ''}>
                {l.name}: perde {(l.loss * 100).toFixed(0)}% da tinta{l.loss > LEGIBILITY_LOSS_LIMIT ? ' — pode deixar de ser legível' : ''}
              </li>
            ))}
          </ul>
        )}
      </fieldset>
    </Section>
  )
}

function ParamControl({ p, value, onChange }: { p: FinishParam; value: FinishValue | null; onChange(v: FinishValue, coalesce?: boolean): void }) {
  const label = PARAM_LABELS[p.label] ?? p.label
  const title = `${p.label} (${p.name})${p.rolled ? ' — a semente sorteia dentro desta faixa' : ''}`
  if (value === null) return null
  const step = (i: number) => (p.min && p.max ? Math.max(0.001, (p.max[i] - p.min[i]) / 1000) : 0.01)
  const axisNames = p.type === 'float4' && p.name !== 'g_vPaintRoughness' && p.name !== 'g_vPaintMetalness' && p.name !== 'g_vPaintDurability' ? AXIS : MASK_AXIS

  if (p.type === 'bool') {
    return (
      <label className="check-label" title={title}>
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked, false)} /> {label}
      </label>
    )
  }
  if (p.type === 'color' && Array.isArray(value)) {
    const hex = '#' + value.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')
    return (
      <label className="tiny-label inline finish-color" title={title}>
        <input type="color" value={hex} aria-label={label} onChange={(e) => onChange([1, 3, 5].map((i) => parseInt(e.target.value.slice(i, i + 2), 16)))} />
        {label}
      </label>
    )
  }
  if (p.type === 'texture' || p.type === 'material') {
    return (
      <p className="tiny finish-texture" title={title}>
        {label}: <span className="muted">{textureSource(p)}</span>
      </p>
    )
  }
  if (isRangeParam(p) && typeof value === 'object' && !Array.isArray(value)) {
    return (
      <div className="finish-param" title={title}>
        <span className="tiny">
          {label} {p.rolled && <span className="chip">semente</span>}
        </span>
        {value.min.map((lo, i) => (
          <div key={i} className="finish-range">
            {value.min.length > 1 && <span className="tiny muted">{AXIS[i]}</span>}
            <input type="range" min={p.min![i]} max={p.max![i]} step={step(i)} value={lo} aria-label={`${label} mínimo ${AXIS[i]}`} onChange={(e) => onChange({ min: value.min.map((x, k) => (k === i ? Number(e.target.value) : x)), max: value.max })} />
            <input type="range" min={p.min![i]} max={p.max![i]} step={step(i)} value={value.max[i]} aria-label={`${label} máximo ${AXIS[i]}`} onChange={(e) => onChange({ min: value.min, max: value.max.map((x, k) => (k === i ? Number(e.target.value) : x)) })} />
            <span className="num-out">
              {fmt(lo)}–{fmt(value.max[i])}
            </span>
          </div>
        ))}
      </div>
    )
  }
  if (Array.isArray(value)) {
    return (
      <div className="finish-param" title={title}>
        <span className="tiny">{label}</span>
        {value.map((x, i) =>
          p.min && p.max ? (
            <div key={i} className="finish-range">
              {value.length > 1 && <span className="tiny muted">{axisNames[i]}</span>}
              <input type="range" min={p.min[i]} max={p.max[i]} step={step(i)} value={x} aria-label={`${label}${value.length > 1 ? ` ${axisNames[i]}` : ''}`} onChange={(e) => onChange(value.map((y, k) => (k === i ? Number(e.target.value) : y)))} />
              <span className="num-out">{fmt(x)}</span>
            </div>
          ) : (
            <input key={i} type="number" className="input sm num" value={x} aria-label={label} onChange={(e) => onChange(value.map((y, k) => (k === i ? Number(e.target.value) || 0 : y)))} />
          )
        )}
      </div>
    )
  }
  return null
}

const fmt = (n: number): string => (Math.abs(n) >= 10 ? n.toFixed(0) : n.toFixed(2))


const BAND_PT: Record<string, string> = {
  'Factory New': 'Nova de Fábrica',
  'Minimal Wear': 'Pouco Usada',
  'Field-Tested': 'Testada em Campo',
  'Well-Worn': 'Bem Desgastada',
  'Battle-Scarred': 'Veterana de Guerra'
}

/**
 * Barra de desgaste direto na prévia 3D: os 5 níveis oficiais (Nova de Fábrica … Veterana de
 * Guerra) e um controle fino. Liga a prévia do acabamento se estiver desligada.
 */
export function WearBar({ engine, style, rules, preview, onPreview, run }: { engine: AtelierEngine; style: FinishStyleInfo | null | undefined; rules: Props['rules']; preview: boolean; onPreview(on: boolean): void; run: Props['run'] }) {
  const spec = style?.spec ?? null
  const bands = useMemo(() => wearBands(rules?.rules.find((r) => r.id === 'wear.bands')?.value), [rules])
  if (!spec) return <div className="wear-bar muted tiny">Este estilo não tem parâmetros oficiais lidos: sem prévia de desgaste.</div>
  const settings: FinishSettings | undefined = engine.meta.finish && engine.meta.finish.style === style?.templateFile ? engine.meta.finish : undefined
  const wearParam = spec.params.find((p) => p.name === 'g_flWearAmount')
  const wr = wearParam ? (valueOf(wearParam, settings) as { min: number[]; max: number[] } | null) : null
  const range = wr ? { min: wr.min[0], max: wr.max[0] } : { min: 0, max: 1 }
  const wear = settings?.previewWear ?? 0
  const current = bandOf(bands, wear)
  const setWear = (w: number) =>
    run(() => {
      if (!preview) onPreview(true)
      engine.setFinish('Mudar desgaste da prévia', (f) => void (f.previewWear = Math.min(range.max, Math.max(range.min, w))), 'finish:previewWear')
    })
  return (
    <div className="wear-bar" data-testid="wear-bar">
      <span className="tiny strong">Desgaste:</span>
      {bands.map((b) => {
        const mid = Math.min(b.max, b.min + (b.max - b.min) * (b.max >= 1 ? 0.25 : 0.5))
        const out = b.min > range.max || b.max < range.min
        return (
          <button
            key={b.name}
            className={`btn xs${current?.name === b.name && preview ? ' on' : ''}`}
            disabled={out}
            title={out ? 'Fora da faixa de desgaste desta skin (ajuste em Acabamento e desgaste)' : `${BAND_PT[b.name] ?? b.name} (${b.min}–${b.max})`}
            onClick={() => setWear(mid)}
          >
            {BAND_PT[b.name] ?? b.name}
          </button>
        )
      })}
      <input type="range" min={range.min} max={range.max} step={0.001} value={Math.min(range.max, Math.max(range.min, wear))} aria-label="Desgaste na prévia 3D" onChange={(e) => setWear(Number(e.target.value))} />
      <input
        className="input xs wear-float"
        type="number"
        min={range.min}
        max={range.max}
        step={0.001}
        value={Number(wear.toFixed(3))}
        aria-label="Desgaste exato (float)"
        title={`Digite o float exato (${range.min}–${range.max} nesta skin), como no "Wear" dos sites de inspeção`}
        onChange={(e) => e.target.value !== '' && setWear(Number(e.target.value))}
      />
      <span className="tiny muted">{current ? (BAND_PT[current.name] ?? current.name) : ''}</span>
    </div>
  )
}
