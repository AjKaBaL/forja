import { useState } from 'react'
import { BLEND_LABELS, EDITABLE_MAPS, MAP_LABELS, type BlendMode } from '@shared/document'
import { t } from '@shared/i18n'
import { featherMask, growMask } from '@shared/imaging/mask'
import type { Adjustment, Channel } from '@shared/imaging/adjust'
import { Icon } from '../components/Icon'
import { BLEND_MODES, type AtelierEngine } from './engine'
import { hexToRgba } from './tools'
import { uiPrompt } from '../components/Dialogs'

type Run = (fn: () => void | Promise<void>) => void

export function Section({ title, children, defaultOpen = true, testId }: { title: string; children: React.ReactNode; defaultOpen?: boolean; testId?: string }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="panel" data-testid={testId}>
      <button className="panel-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>{title}</span>
        <span className="muted">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="panel-body">{children}</div>}
    </section>
  )
}

// ---------------- Mapas ----------------
export function MapsPanel({ engine, styleTextures, run }: { engine: AtelierEngine; styleTextures: string[]; run: Run }) {
  const available = ['TexturePattern', 'PatternAlpha', ...EDITABLE_MAPS.filter((m) => m !== 'TexturePattern' && m !== 'PatternAlpha' && styleTextures.includes(m))]
  const missing = available.filter((m) => !engine.meta.maps.some((x) => x.id === m))
  const [toAdd, setToAdd] = useState('')
  return (
    <Section title="Mapas de textura">
      <div className="map-list">
        {engine.meta.maps.map((m) => (
          <button key={m.id} className={`map-item${m.id === engine.meta.activeMapId ? ' active' : ''}`} onClick={() => engine.switchMap(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      {missing.length > 0 && (
        <div className="row">
          <select className="input sm" value={toAdd} onChange={(e) => setToAdd(e.target.value)} aria-label="Mapa para adicionar">
            <option value="">Adicionar mapa…</option>
            {missing.map((m) => (
              <option key={m} value={m}>
                {MAP_LABELS[m] ?? m}
              </option>
            ))}
          </select>
          <button className="btn sm" disabled={!toAdd} onClick={() => run(() => (engine.addMap(toAdd), setToAdd('')))}>
            Adicionar
          </button>
        </div>
      )}
      <p className="muted tiny">Mapas oferecidos conforme as texturas do estilo escolhido no template oficial.</p>
    </Section>
  )
}

// ---------------- Camadas ----------------
export function LayersPanel({ engine, run }: { engine: AtelierEngine; run: Run }) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const map = engine.activeMap
  const active = engine.activeLayer
  return (
    <Section title="Camadas" testId="layers-panel">
      {active && (
        <div className="layer-props">
          <label className="tiny-label">
            Opacidade {Math.round(active.opacity * 100)}%
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(active.opacity * 100)}
              onChange={(e) => engine.updateLayer(active.id, { opacity: Number(e.target.value) / 100 }, 'Opacidade da camada')}
            />
          </label>
          <select className="input sm" value={active.blend} onChange={(e) => engine.updateLayer(active.id, { blend: e.target.value as BlendMode }, 'Modo de mesclagem')} aria-label="Modo de mesclagem">
            {BLEND_MODES.map((b) => (
              <option key={b} value={b}>
                {BLEND_LABELS[b]}
              </option>
            ))}
          </select>
        </div>
      )}
      <ul className="layers">
        {[...map.layers].reverse().map((l, idx, arr) => (
          <LayerRowWrap key={l.id} group={l.group} prevGroup={arr[idx - 1]?.group} engine={engine} groupVisible={map.layers.filter((x) => x.group === l.group).some((x) => x.visible)}>
          <li className={`${l.id === active?.id ? 'active' : ''}${l.group ? ' grouped' : ''}`} onClick={() => engine.setActiveLayer(l.id)}>
            <button className="icon-btn" title={l.visible ? 'Ocultar' : 'Mostrar'} aria-label={l.visible ? `Ocultar ${l.name}` : `Mostrar ${l.name}`} onClick={(e) => (e.stopPropagation(), engine.updateLayer(l.id, { visible: !l.visible }, l.visible ? 'Ocultar camada' : 'Mostrar camada'))}>
              <Icon name={l.visible ? 'eye' : 'eyeOff'} size={15} />
            </button>
            {renaming === l.id ? (
              <input
                className="input sm"
                autoFocus
                defaultValue={t(l.name)}
                aria-label="Nome da camada"
                onClick={(e) => e.stopPropagation()}
                onBlur={(e) => (engine.updateLayer(l.id, { name: e.target.value.trim() || l.name }, 'Renomear camada'), setRenaming(null))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  if (e.key === 'Escape') setRenaming(null)
                  e.stopPropagation()
                }}
              />
            ) : (
              <span className="layer-name" onDoubleClick={() => setRenaming(l.id)} title="Clique duplo para renomear">
                {l.name}
              </span>
            )}
            {l.opacity < 1 && <span className="muted tiny">{Math.round(l.opacity * 100)}%</span>}
            {l.mask && (
              <span className={`chip mask-chip${l.mask.enabled ? '' : ' off'}`} title={l.mask.enabled ? 'Tem máscara de camada' : 'Máscara desligada'}>
                M
              </span>
            )}
            <button className="icon-btn" title={l.locked ? 'Destravar' : 'Travar'} aria-label={l.locked ? `Destravar ${l.name}` : `Travar ${l.name}`} onClick={(e) => (e.stopPropagation(), engine.updateLayer(l.id, { locked: !l.locked }, l.locked ? 'Destravar camada' : 'Travar camada'))}>
              <Icon name={l.locked ? 'lock' : 'unlock'} size={14} />
            </button>
          </li>
          </LayerRowWrap>
        ))}
      </ul>
      {active && (
        <div className="row wrap mask-tools" data-testid="mask-tools">
          {!active.mask ? (
            <button className="btn sm" onClick={() => run(() => engine.addLayerMask())} title="A seleção vira a máscara (sem seleção, a camada continua toda visível)">
              Criar máscara{engine.selection ? ' da seleção' : ''}
            </button>
          ) : (
            <>
              <button className={`btn sm${engine.editingMask ? ' on' : ''}`} aria-pressed={engine.editingMask} onClick={() => run(() => engine.setEditingMask(!engine.editingMask))} title="Pincel revela, borracha esconde">
                {engine.editingMask ? 'Pintando na máscara' : 'Pintar na máscara'}
              </button>
              <button className="btn sm" onClick={() => run(() => engine.invertLayerMask())}>
                Inverter
              </button>
              <button className="btn sm" onClick={() => run(() => engine.toggleLayerMask())}>
                {active.mask.enabled ? 'Desligar' : 'Ligar'}
              </button>
              <button className="btn sm" onClick={() => run(() => engine.applyLayerMask())} title="Apaga de vez o que a máscara esconde">
                Aplicar
              </button>
              <button className="btn sm" onClick={() => run(() => engine.deleteLayerMask())}>
                Apagar máscara
              </button>
            </>
          )}
          <button
            className="btn sm"
            onClick={() =>
              run(async () => {
                const g = await uiPrompt('Grupo da camada (vazio = sem grupo):', active.group ?? '', 'Agrupar')
                if (g !== null) engine.setLayerGroup(active.id, g)
              })
            }
          >
            Grupo…
          </button>
        </div>
      )}
      <div className="row icons">
        <button className="icon-btn" title="Nova camada" aria-label="Nova camada" onClick={() => run(() => void engine.addLayer())}>
          <Icon name="plus" size={16} />
        </button>
        <button className="icon-btn" title="Duplicar camada" aria-label="Duplicar camada" onClick={() => run(() => engine.duplicateLayer())}>
          <Icon name="copy" size={16} />
        </button>
        <button className="icon-btn" title="Subir" aria-label="Subir camada" onClick={() => active && engine.moveLayer(active.id, 1)}>
          <Icon name="up" size={16} />
        </button>
        <button className="icon-btn" title="Descer" aria-label="Descer camada" onClick={() => active && engine.moveLayer(active.id, -1)}>
          <Icon name="down" size={16} />
        </button>
        <button className="icon-btn" title="Juntar com a de baixo" aria-label="Juntar com a camada de baixo" onClick={() => run(() => engine.mergeDown())}>
          <Icon name="merge" size={16} />
        </button>
        <button className="icon-btn danger" title="Apagar camada" aria-label="Apagar camada" onClick={() => run(() => engine.deleteLayer())}>
          <Icon name="trash" size={16} />
        </button>
      </div>
    </Section>
  )
}

// ---------------- Retoque (seleção + ajustes) ----------------
export function RetouchPanel({ engine, color, run }: { engine: AtelierEngine; color: string; run: Run }) {
  const [px, setPx] = useState(4)
  const [selName, setSelName] = useState('')
  const [channels, setChannels] = useState<Record<Channel, boolean>>({ r: true, g: true, b: true, a: true })
  const [hsl, setHsl] = useState({ hue: 0, saturation: 0, lightness: 0 })
  const [bc, setBc] = useState({ brightness: 0, contrast: 0 })
  const [blur, setBlur] = useState(3)
  const [sharp, setSharp] = useState(80)
  const sel = engine.selection
  const bounds = sel?.bounds()
  const chosen = (Object.keys(channels) as Channel[]).filter((c) => channels[c])

  const apply = (label: string, adj: Adjustment) => run(() => engine.adjust(label, adj, chosen))

  return (
    <Section title="Retoque — corrigir só a seleção" testId="retouch-panel">
      <div className="sel-info">
        {bounds ? (
          <span>
            Seleção: {bounds.w}×{bounds.h} px em ({bounds.x}, {bounds.y})
          </span>
        ) : (
          <span className="muted">Sem seleção — os ajustes valem para a camada inteira.</span>
        )}
      </div>
      <div className="row wrap">
        <button className="btn sm" onClick={() => engine.selectAll()} title="Ctrl+A">
          Tudo
        </button>
        <button className="btn sm" disabled={!sel} onClick={() => engine.setSelection(null)} title="Ctrl+D">
          Desmarcar
        </button>
        <button className="btn sm" disabled={!sel} onClick={() => engine.invertSelection()} title="Ctrl+Shift+I">
          Inverter
        </button>
      </div>
      <div className="row wrap">
        <input className="input sm num" type="number" min={1} max={200} value={px} onChange={(e) => setPx(Math.max(1, Number(e.target.value)))} aria-label="Pixels" />
        <span className="muted tiny">px</span>
        <button className="btn sm" disabled={!sel} onClick={() => sel && engine.setSelection(featherMask(sel, px))}>
          Suavizar borda
        </button>
        <button className="btn sm" disabled={!sel} onClick={() => sel && engine.setSelection(growMask(sel, px))}>
          Expandir
        </button>
        <button className="btn sm" disabled={!sel} onClick={() => sel && engine.setSelection(growMask(sel, -px))}>
          Contrair
        </button>
      </div>

      <div className="subhead">Canais afetados</div>
      <div className="row">
        {(['r', 'g', 'b', 'a'] as Channel[]).map((c) => (
          <label key={c} className="check-label">
            <input type="checkbox" checked={channels[c]} onChange={(e) => setChannels({ ...channels, [c]: e.target.checked })} /> {c.toUpperCase()}
          </label>
        ))}
      </div>

      <div className="subhead">Matiz / saturação / luminosidade</div>
      <Slider label="Matiz" min={-180} max={180} value={hsl.hue} onChange={(v) => setHsl({ ...hsl, hue: v })} />
      <Slider label="Saturação" min={-100} max={100} value={hsl.saturation} onChange={(v) => setHsl({ ...hsl, saturation: v })} />
      <Slider label="Luminosidade" min={-100} max={100} value={hsl.lightness} onChange={(v) => setHsl({ ...hsl, lightness: v })} />
      <button className="btn sm full" disabled={!chosen.length} onClick={() => apply('Matiz/saturação', { kind: 'hsl', ...hsl })}>
        Aplicar matiz/saturação
      </button>

      <div className="subhead">Brilho / contraste</div>
      <Slider label="Brilho" min={-100} max={100} value={bc.brightness} onChange={(v) => setBc({ ...bc, brightness: v })} />
      <Slider label="Contraste" min={-100} max={100} value={bc.contrast} onChange={(v) => setBc({ ...bc, contrast: v })} />
      <button className="btn sm full" disabled={!chosen.length} onClick={() => apply('Brilho/contraste', { kind: 'brightnessContrast', ...bc })}>
        Aplicar brilho/contraste
      </button>

      <div className="subhead">Filtros rápidos</div>
      <div className="row wrap">
        <input className="input sm num" type="number" min={1} max={50} value={blur} onChange={(e) => setBlur(Number(e.target.value))} aria-label="Raio do desfoque" />
        <button className="btn sm" onClick={() => apply('Desfocar', { kind: 'blur', radius: blur })}>
          Desfocar
        </button>
        <input className="input sm num" type="number" min={10} max={300} value={sharp} onChange={(e) => setSharp(Number(e.target.value))} aria-label="Intensidade da nitidez" />
        <button className="btn sm" onClick={() => apply('Nitidez', { kind: 'sharpen', amount: sharp })}>
          Nitidez
        </button>
      </div>
      <div className="row wrap">
        <button className="btn sm" onClick={() => apply('Preencher', { kind: 'fill', color: hexToRgba(color) })}>
          <span className="swatch" style={{ background: color }} /> Preencher
        </button>
        <button className="btn sm" onClick={() => apply('Dessaturar', { kind: 'desaturate' })}>
          Dessaturar
        </button>
        <button className="btn sm" onClick={() => apply('Inverter cores', { kind: 'invert' })}>
          Inverter cores
        </button>
      </div>
      <MoreFilters apply={apply} />

      <div className="subhead">Seleções salvas</div>
      <div className="row">
        <input className="input sm" placeholder="Ex.: faixa do guarda-mão" value={selName} onChange={(e) => setSelName(e.target.value)} aria-label="Nome da seleção" />
        <button className="btn sm" disabled={!sel} onClick={() => run(() => (engine.saveSelection(selName), setSelName('')))}>
          Salvar
        </button>
      </div>
      <ul className="saved-sel">
        {engine.meta.selections.map((s) => (
          <li key={s.id}>
            <span translate="no">{s.name}</span>
            <button className="link" onClick={() => run(() => engine.loadSelection(s.id))}>
              carregar
            </button>
            <button className="link" onClick={() => run(() => engine.loadSelection(s.id, 'add'))} title="Somar à seleção atual">
              +
            </button>
            <button className="link" onClick={() => run(() => engine.loadSelection(s.id, 'subtract'))} title="Tirar da seleção atual">
              −
            </button>
            <button className="icon-btn danger" aria-label={`Apagar seleção ${s.name}`} onClick={() => engine.deleteSelection(s.id)}>
              <Icon name="trash" size={13} />
            </button>
          </li>
        ))}
      </ul>
      <p className="muted tiny">Correção por IA dentro da seleção (inpainting) chega na Etapa 5. A verificação automática garante que nada fora da seleção muda: se algo mudar, a alteração é cancelada.</p>
    </Section>
  )
}

function Slider({ label, min, max, value, onChange }: { label: string; min: number; max: number; value: number; onChange(v: number): void }) {
  return (
    <label className="slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="muted tiny num-out">{value}</span>
    </label>
  )
}

// ---------------- Alfinetes ----------------
export function PinsPanel({
  engine,
  focusPin,
  onFocused,
  onGo,
  onSelectPart,
  run
}: {
  engine: AtelierEngine
  focusPin: string | null
  onFocused(): void
  onGo(x: number, y: number): void
  /** Seleciona a peça da arma (ilha do UV) no ponto; null se o modelo 3D não está disponível. */
  onSelectPart: ((x: number, y: number) => void) | null
  run(fn: () => void | Promise<void>): void
}) {
  const [showResolved, setShowResolved] = useState(false)
  // escolhe a camada que aparece naquele ponto (nas skins automáticas: grafismo ou ilustração)
  const pickLayer = (x: number, y: number) => {
    const l = engine.layerAt(x, y)
    if (l && l.id !== engine.activeLayer?.id) engine.setActiveLayer(l.id)
  }
  const selectPart = (x: number, y: number) =>
    run(() => {
      onSelectPart!(x, y)
      pickLayer(x, y)
      onGo(x, y)
    })
  const selectColor = (x: number, y: number) =>
    run(() => {
      engine.selectSameColor(x, y)
      pickLayer(x, y)
      onGo(x, y)
    })
  const pins = engine.meta.pins
  const open = pins.filter((p) => !p.resolved).length
  const list = pins.map((p, i) => ({ p, n: i + 1 })).filter(({ p }) => showResolved || !p.resolved)
  return (
    <Section title={`Alfinetes (${open} em aberto)`} testId="pins-panel">
      {pins.length === 0 && <p className="muted tiny">Use a ferramenta Alfinete (P) para marcar um problema na textura.</p>}
      <ul className="pins">
        {list.map(({ p, n }) => (
          <li key={p.id} className={p.resolved ? 'resolved' : ''}>
            <button className="pin-num" onClick={() => onGo(p.x, p.y)} title="Ir até o alfinete">
              {n}
            </button>
            <input
              key={p.text}
              className="input sm"
              autoFocus={p.id === focusPin}
              onFocus={() => p.id === focusPin && onFocused()}
              defaultValue={p.text}
              placeholder="Descreva o problema…"
              aria-label={`Nota do alfinete ${n}`}
              onBlur={(e) => e.target.value !== p.text && engine.updatePin(p.id, { text: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
            <button className="btn xs" title="Selecionar a peça da arma neste ponto (ilha do UV)" aria-label={`Selecionar a parte do alfinete ${n}`} disabled={!onSelectPart} onClick={() => selectPart(p.x, p.y)}>
              Parte
            </button>
            <button className="btn xs" title="Selecionar a mancha da mesma cor neste ponto" aria-label={`Selecionar a cor do alfinete ${n}`} onClick={() => selectColor(p.x, p.y)}>
              Cor
            </button>
            <label className="check-label tiny" title="Resolvido">
              <input type="checkbox" checked={p.resolved} onChange={(e) => engine.updatePin(p.id, { resolved: e.target.checked })} />✓
            </label>
            <button className="icon-btn danger" aria-label={`Apagar alfinete ${n}`} onClick={() => engine.deletePin(p.id)}>
              <Icon name="trash" size={13} />
            </button>
          </li>
        ))}
      </ul>
      {pins.some((p) => p.resolved) && (
        <label className="check-label tiny">
          <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> mostrar resolvidos
        </label>
      )}
      {engine.selection && <p className="muted tiny">A área está selecionada: use o painel "Local selecionado" no topo da aba para mudar ou refazer.</p>}
    </Section>
  )
}

/** Mais filtros (todos respeitam a seleção e os canais escolhidos). */
function MoreFilters({ apply }: { apply(label: string, adj: Adjustment): void }) {
  const [kind, setKind] = useState<'posterize' | 'threshold' | 'levels' | 'noise' | 'pixelate' | 'emboss'>('posterize')
  const [v, setV] = useState({ posterize: 6, threshold: 128, black: 20, white: 235, gamma: 1, noise: 15, pixelate: 16, emboss: 100 })
  const run = () => {
    if (kind === 'posterize') apply('Posterizar', { kind, levels: v.posterize })
    else if (kind === 'threshold') apply('Limiar', { kind, level: v.threshold })
    else if (kind === 'levels') apply('Níveis', { kind, black: v.black, white: v.white, gamma: v.gamma })
    else if (kind === 'noise') apply('Ruído', { kind, amount: v.noise, seed: Math.floor(Math.random() * 1e9) })
    else if (kind === 'pixelate') apply('Pixelizar', { kind, size: v.pixelate })
    else apply('Relevo', { kind, strength: v.emboss })
  }
  const num = (k: keyof typeof v, label: string, min: number, max: number, step = 1) => (
    <label className="tiny-label inline">
      {label}
      <input className="input sm num" type="number" min={min} max={max} step={step} value={v[k]} aria-label={label} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} />
    </label>
  )
  return (
    <div className="row wrap more-filters">
      <select className="input sm" value={kind} aria-label="Filtro" onChange={(e) => setKind(e.target.value as typeof kind)}>
        <option value="posterize">Posterizar</option>
        <option value="threshold">Limiar (preto e branco)</option>
        <option value="levels">Níveis</option>
        <option value="noise">Ruído</option>
        <option value="pixelate">Pixelizar</option>
        <option value="emboss">Relevo</option>
      </select>
      {kind === 'posterize' && num('posterize', 'Níveis', 2, 64)}
      {kind === 'threshold' && num('threshold', 'Limiar', 0, 255)}
      {kind === 'levels' && (
        <>
          {num('black', 'Preto', 0, 254)}
          {num('white', 'Branco', 1, 255)}
          {num('gamma', 'Gama', 0.1, 9.99, 0.05)}
        </>
      )}
      {kind === 'noise' && num('noise', 'Quantidade', 1, 100)}
      {kind === 'pixelate' && num('pixelate', 'Bloco', 2, 256)}
      {kind === 'emboss' && num('emboss', 'Força', 10, 200)}
      <button className="btn sm" onClick={run}>
        Aplicar filtro
      </button>
    </div>
  )
}

/** Cabeçalho do grupo (pasta) antes da primeira camada de cada grupo, com o "olho" do grupo inteiro. */
function LayerRowWrap({ group, prevGroup, engine, groupVisible, children }: { group?: string; prevGroup?: string; engine: AtelierEngine; groupVisible: boolean; children: React.ReactNode }) {
  return (
    <>
      {group && group !== prevGroup && (
        <li className="layer-group" data-testid="layer-group">
          <button className="icon-btn" title={groupVisible ? 'Ocultar o grupo' : 'Mostrar o grupo'} aria-label={groupVisible ? `Ocultar o grupo ${group}` : `Mostrar o grupo ${group}`} onClick={() => engine.setGroupVisible(group, !groupVisible)}>
            <Icon name={groupVisible ? 'eye' : 'eyeOff'} size={15} />
          </button>
          <span className="strong tiny">📁 {group}</span>
        </li>
      )}
      {children}
    </>
  )
}

/** Mudanças rápidas na parte selecionada (cor, matiz, intensidade, luz, apagar), sempre só dentro da seleção. */
export function QuickEdit({ engine, run }: { engine: AtelierEngine; run(fn: () => void | Promise<void>): void }) {
  const [color, setColor] = useState('#e0403a')
  const [hue, setHue] = useState(40)
  const layer = engine.activeLayer
  const apply = (label: string, adj: Adjustment) => run(() => engine.adjust(label, adj))
  const rgb = (): [number, number, number] => {
    const n = parseInt(color.slice(1), 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  return (
    <div className="quick-edit" data-testid="quick-edit">
      <div className="label">Mudar a parte selecionada{layer ? ` · camada "${layer.name}"` : ''}</div>
      <div className="row wrap">
        <input type="color" value={color} aria-label="Cor nova da parte" onChange={(e) => setColor(e.target.value)} />
        <button className="btn sm primary" onClick={() => apply('Trocar a cor da parte', { kind: 'recolor', color: rgb() })} title="Troca a cor e mantém as sombras e os detalhes">
          Trocar cor
        </button>
        <button className="btn sm" onClick={() => apply('Pintar a parte', { kind: 'fill', color: [...rgb(), 255] })} title="Cor chapada, sem sombras">
          Cor chapada
        </button>
      </div>
      <div className="row wrap">
        <label className="tiny-label inline">
          Matiz
          <input type="range" min={-180} max={180} value={hue} aria-label="Girar matiz" onChange={(e) => setHue(Number(e.target.value))} />
        </label>
        <button className="btn sm" onClick={() => apply('Girar matiz da parte', { kind: 'hsl', hue, saturation: 0, lightness: 0 })}>
          Girar matiz
        </button>
      </div>
      <div className="row wrap">
        <button className="btn sm" onClick={() => apply('Parte mais viva', { kind: 'hsl', hue: 0, saturation: 30, lightness: 0 })}>
          Mais viva
        </button>
        <button className="btn sm" onClick={() => apply('Parte mais suave', { kind: 'hsl', hue: 0, saturation: -30, lightness: 0 })}>
          Mais suave
        </button>
        <button className="btn sm" onClick={() => apply('Clarear a parte', { kind: 'brightnessContrast', brightness: 15, contrast: 0 })}>
          Clarear
        </button>
        <button className="btn sm" onClick={() => apply('Escurecer a parte', { kind: 'brightnessContrast', brightness: -15, contrast: 0 })}>
          Escurecer
        </button>
        <button className="btn sm danger" onClick={() => apply('Apagar a parte', { kind: 'fill', color: [0, 0, 0, 0] })} title="Deixa a parte transparente nesta camada (aparece a camada de baixo)">
          Apagar nesta camada
        </button>
      </div>
      <p className="muted tiny">Tudo fica só dentro da seleção e pode ser desfeito (Ctrl+Z)." Para juntar áreas, use Shift com as ferramentas de seleção.</p>
    </div>
  )
}
