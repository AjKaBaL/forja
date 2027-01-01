import { locale } from '@shared/i18n'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, Fragment } from 'react'
import type { FinishStyleInfo, Project } from '@shared/types'
import { previewValues, styleCode } from '@shared/finishModel'
import { errorText, useStore } from '../store'
import { Icon } from '../components/Icon'
import { styleLabel } from '../labels'
import { AtelierEngine, type ChannelView } from './engine'
import { LayersPanel, MapsPanel, PinsPanel, RetouchPanel } from './Panels'
import { DEFAULT_OPTIONS, TOOLS, type Tool, type ToolOptions } from './tools'
import { Viewport, type ViewportHandle } from './Viewport'
import { Bench3D, LIGHTING_LABELS, type Bench3DHandle, type Bench3DMode, type BenchLighting } from './Bench3D'
import { drawUvWire, loadNoPaint, useCompositeInputs, useWeaponModel } from './model3d'
import { paintsEverywhere } from '@shared/noPaint'
import { ModelPanel } from './ModelPanel'
import { FinishPanel, WearBar } from './FinishPanel'
import { ConceptPanel } from './ConceptPanel'
import { AssistantPanel } from './AssistantPanel'
import { InspectionPanel } from './InspectionPanel'
import { PublishPanel } from './PublishPanel'
import { AiRetouchPanel } from './AiRetouchPanel'
import { TilePreview, TransformPanel } from './TransformPanel'
import { SelectionActions } from './SelectionActions'
import { DecalPanel } from './DecalPanel'
import { highlightParts } from './partsFinish'
import { FeedbackCard } from './FeedbackCard'
import { FREE_FONTS, preloadFonts, SYSTEM_FONTS } from '../fonts'
import { PanelOrganizer, readPanelLayout, writePanelLayout, type PanelLayout } from './PanelOrganizer'
import type { AtelierTab } from '../store'

const TABS: [AtelierTab, string][] = [
  ['editar', 'Editar'],
  ['arte', 'Arte'],
  ['conceito', 'Conceito IA'],
  ['assistente', 'Assistente'],
  ['inspecao', 'Inspeção']
  // (a publicação virou o botão "Publicar" no alto, com janela de passo a passo)
]
import { islandAt, islandMask, locateUv, uvDistortionMask } from '@shared/model/uv'
import { artSwatches, FINISHES, woodTones, type Finish } from '@shared/materials'

const AUTOSAVE_MS = 15_000
/** Tamanho padrão do documento: 2048×2048 (regra texture.fitted_size). */
const DEFAULT_SIZE = 2048

type SaveState = { kind: 'saved'; at: string } | { kind: 'dirty' } | { kind: 'saving' } | { kind: 'error'; msg: string } | { kind: 'new' }

export function AtelierPage({ projectId }: { projectId: number }) {
  const { projects, env, rules, notify, go, loadProjects, loadRules } = useStore()
  const project = projects.find((p) => p.id === projectId)
  const [engine, setEngine] = useState<AtelierEngine | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.forja.doc
      .load(projectId)
      .then(async (doc) => {
        const size = useStore.getState().projects.find((p) => p.id === projectId)?.docSize ?? DEFAULT_SIZE
        const e = doc.meta ? await AtelierEngine.load(doc.meta, doc.layers) : AtelierEngine.createBlank(size, size)
        if (!cancelled) setEngine(e)
      })
      .catch((err) => !cancelled && setLoadError(errorText(err)))
    return () => {
      cancelled = true
    }
  }, [projectId])

  if (loadError)
    return (
      <div className="page">
        <h1>Não foi possível abrir o projeto</h1>
        <p className="warn-text">{loadError}</p>
        <button className="btn" onClick={() => go('projects')}>
          Voltar aos projetos
        </button>
      </div>
    )
  useEffect(() => {
    if (!rules) void loadRules().catch(() => undefined)
  }, [rules, loadRules])

  if (!engine || !project) return <div className="page muted">Abrindo projeto…</div>
  const style = env?.workshop.finishStyles.find((x) => styleLabel(x) === project.finishStyle) ?? null
  engine.finishStyle = style?.templateFile ?? null
  return <Editor key={projectId} engine={engine} project={project} style={style} notify={notify} onBack={() => (void loadProjects(), go('projects'))} />
}

function Editor({
  engine,
  project,
  style,
  notify,
  onBack
}: {
  engine: AtelierEngine
  project: Project
  style: FinishStyleInfo | null
  notify: (k: 'info' | 'success' | 'error', t: string) => void
  onBack(): void
}) {
  const version = useSyncExternalStore(
    useCallback((cb) => engine.subscribe(cb), [engine]),
    () => engine.version
  )
  const [tool, setTool] = useState<Tool>('brush')
  const [opts, setOpts] = useState<ToolOptions>(DEFAULT_OPTIONS)
  const [save, setSave] = useState<SaveState>(engine.isDirty ? { kind: 'new' } : { kind: 'saved', at: engine.meta.savedAt ?? '' })
  const [status, setStatus] = useState('')
  const [focusPin, setFocusPin] = useState<string | null>(null)
  const vp = useRef<ViewportHandle>(null)
  const [show3d, setShow3d] = useState(() => readPref('forja.atelier.3d', true))
  const [showUv, setShowUv] = useState(() => readPref('forja.atelier.uv', false))
  const [showRulers, setShowRulers] = useState(() => readPref('forja.atelier.rulers', false))
  const [grid, setGrid] = useState(0)
  const [tilePreview, setTilePreview] = useState(false)
  const [benchMode, setBenchMode] = useState<Bench3DMode>('orbit')
  // "Cor da peça" em metal: os metais que já estão na arma, para usar em outra peça
  const [partFinish, setPartFinish] = useState<Finish>('metal')
  // clique da cor da peça: só a parte lisa (até as quinas) ou a peça (ilha UV) inteira
  const [partScope, setPartScope] = useState<'plana' | 'face' | 'peca'>('plana')
  // paletas (metais, cores da arte, madeiras) recolhidas por padrão: a barra fica baixa e sobra espaço para a arma
  const [showSwatches, setShowSwatches] = useState(() => localStorage.getItem('forja.bench.swatches') === '1')
  useEffect(() => localStorage.setItem('forja.bench.swatches', showSwatches ? '1' : '0'), [showSwatches])
  const hasMetalMap = engine.meta.maps.some((m) => m.id === 'TexturePaintMetalness')
  const [metals, setMetals] = useState<string[]>([])
  // metal de destaque escolhido à mão (null = o automático, que contrasta com a arte)
  const [customMetal, setCustomMetal] = useState<string | null>(null)
  // cores da própria arte e madeiras que combinam com ela, para variar uma peça na hora
  const [artCols, setArtCols] = useState<string[]>([])
  const [woods, setWoods] = useState<string[]>([])
  useEffect(() => {
    if (benchMode !== 'part') return
    try {
      setMetals(hasMetalMap ? engine.metalColors() : [])
      const flat = engine.flatten('TexturePattern')
      const img = { width: flat.width, height: flat.height, data: new Uint8Array(flat.data.buffer) }
      const mt = hasMetalMap ? engine.flatten('TexturePaintMetalness').data : null
      setArtCols(artSwatches(img, 6, mt ? (i) => mt[i * 4] > 150 : undefined))
      setWoods(woodTones(img))
    } catch {
      setMetals([])
      setArtCols([])
      setWoods([])
    }
  }, [benchMode, hasMetalMap, engine])
  const [radiusMm, setRadiusMm] = useState(15)
  const [lighting, setLighting] = useState<BenchLighting>('estudio')
  const [hover2d, setHover2d] = useState<{ x: number; y: number } | null>(null)
  const [hover3d, setHover3d] = useState<{ x: number; y: number } | null>(null)
  const [showFinish, setShowFinish] = useState(() => readPref('forja.atelier.finish', true))
  const needModel = show3d || showUv || tool === 'island'
  const model = useWeaponModel(project.weaponId, engine.meta.modelBody, needModel)
  const md = model.data
  // fontes livres embutidas: carregadas antes do primeiro texto (o canvas não espera a fonte)
  useEffect(() => void preloadFonts(), [])
  const styleTextures = style ? Object.keys(style.textures) : []
  const rules = useStore((st) => st.rules)
  const tab = useStore((st) => st.atelierTab)
  // publicação: janela grande com passo a passo (pedido antigo da aba 'publicacao' abre a janela)
  const [publishOpen, setPublishOpen] = useState(false)
  const setTab = useStore((st) => st.setAtelierTab)
  useEffect(() => {
    if (tab === 'publicacao') {
      setPublishOpen(true)
      setTab('editar')
    }
  }, [tab, setTab])
  const [panelLayout, setPanelLayoutState] = useState<PanelLayout>(readPanelLayout)
  const setPanelLayout = (l: PanelLayout) => {
    setPanelLayoutState(l)
    writePanelLayout(l)
  }
  const asideRef = useRef<HTMLElement>(null)
  // trocar de aba volta o painel lateral para o topo (senão a aba nova abre no meio)
  useEffect(() => {
    if (asideRef.current) asideRef.current.scrollTop = 0
  }, [tab])
  const weapon = rules?.weapons.find((w) => w.id === project.weaponId)
  const composite = useCompositeInputs(project.weaponId, show3d && showFinish && !!style?.spec)
  // peças da máscara "sem pintura" da arma: a exportação baixa o alpha nelas para o jogo pintar
  const styleKey = style ? styleCode(style.templateFile) : null
  const hdBody = (engine.meta.modelBody ?? 'hd') === 'hd'
  useEffect(() => {
    engine.setNoPaint(styleKey && paintsEverywhere(styleKey) && hdBody ? loadNoPaint(project.weaponId) : Promise.resolve(null))
  }, [engine, project.weaponId, styleKey, hdBody])
  const bench = useRef<Bench3DHandle>(null)
  useEffect(() => writePref('forja.atelier.finish', showFinish), [showFinish])
  const finishMeta = engine.meta.finish
  const finishValues = useMemo(() => {
    if (!showFinish || !style?.spec) return null
    const s = finishMeta && finishMeta.style === style.templateFile ? finishMeta : undefined
    return previewValues(style.spec, s, style.templateFile, composite.data?.uvScale ?? null)
  }, [showFinish, style, finishMeta, composite.data])
  // Comparação lado a lado com uma variação salva (mesmo desgaste de prévia da configuração atual).
  const [compareId, setCompareId] = useState<string | null>(null)
  const compareVariant = engine.meta.finishVariants?.find((v) => v.id === compareId) ?? null
  const compareValues = useMemo(() => {
    if (!finishValues || !style?.spec || !compareVariant) return null
    return previewValues(style.spec, compareVariant.settings, style.templateFile, composite.data?.uvScale ?? null, finishMeta?.previewWear ?? 0)
  }, [finishValues, style, compareVariant, composite.data, finishMeta])
  useEffect(() => writePref('forja.atelier.3d', show3d), [show3d])
  useEffect(() => writePref('forja.atelier.uv', showUv), [showUv])
  useEffect(() => writePref('forja.atelier.rulers', showRulers), [showRulers])
  const uvWire = useMemo(() => (showUv && md ? drawUvWire(md, engine.width, engine.height) : null), [showUv, md, engine.width, engine.height])
  const marker3d = useMemo(() => {
    if (!md || !hover2d || !show3d) return null
    return locateUv(md.body, md.islands, hover2d.x / engine.width, hover2d.y / engine.height)?.position ?? null
  }, [md, hover2d, show3d, engine.width, engine.height])
  const saving = useRef<Promise<void> | null>(null)
  // Miniatura da arma (vista de lado no 3D) para a lista de projetos: gravada ao salvar e ao abrir.
  const thumbRef = useRef<(tries?: number) => void>(() => {})
  thumbRef.current = (tries = 0) => {
    if (!show3d || !md) return
    const c = bench.current?.captureView('lado', 480)
    if (!c) return
    // foto vazia (a arma ainda não apareceu no 3D): tenta de novo em instantes
    if (blankCanvas(c)) {
      if (tries < 4) setTimeout(() => thumbRef.current(tries + 1), 2000)
      return
    }
    window.forja.projectData.set(project.id, 'thumb', { url: c.toDataURL('image/jpeg', 0.82), at: new Date().toISOString() }).catch(() => {})
  }
  const thumbOnOpen = useRef(false)
  useEffect(() => {
    if (thumbOnOpen.current || !show3d || !md) return
    // espera a textura chegar ao 3D antes de fotografar
    const t = setTimeout(() => {
      thumbOnOpen.current = true
      thumbRef.current()
    }, 2500)
    return () => clearTimeout(t)
  }, [show3d, md])

  const run = useCallback(
    (fn: () => void | Promise<void>) => {
      try {
        const r = fn()
        if (r instanceof Promise) r.catch((e) => notify('error', errorText(e)))
      } catch (e) {
        notify('error', errorText(e))
      }
    },
    [notify]
  )

  // ---- salvar ----
  const doSave = useCallback(async () => {
    if (saving.current) return saving.current
    if (!engine.isDirty) return
    const p = (async () => {
      setSave({ kind: 'saving' })
      try {
        const changes = await engine.takeChanges()
        const at = await window.forja.doc.save(project.id, changes)
        engine.markSaved(changes.meta, Object.keys(changes.changedLayers))
        thumbRef.current()
        setSave(engine.isDirty ? { kind: 'dirty' } : { kind: 'saved', at })
      } catch (e) {
        setSave({ kind: 'error', msg: errorText(e) })
        notify('error', `Falha ao salvar: ${errorText(e)}`)
      } finally {
        saving.current = null
      }
    })()
    saving.current = p
    return p
  }, [engine, project.id, notify])

  useEffect(() => {
    if (engine.isDirty && save.kind === 'saved') setSave({ kind: 'dirty' })
  }, [version, engine, save.kind])

  // Primeiro salvamento imediato (documento novo) e salvamento automático depois de cada pausa.
  useEffect(() => {
    if (!engine.isDirty) return
    const t = setTimeout(() => void doSave(), save.kind === 'new' ? 0 : AUTOSAVE_MS)
    return () => clearTimeout(t)
  }, [version, engine, doSave, save.kind])

  // Salva antes de fechar a janela do app e ao sair do Ateliê por qualquer caminho.
  useEffect(() => window.forja.app.onBeforeClose(() => doSave()), [doSave])
  const saveRef = useRef(doSave)
  saveRef.current = doSave
  useEffect(() => () => void saveRef.current(), [])

  const leave = async () => {
    await doSave()
    onBack()
  }

  const pickIsland = (x: number, y: number, op: Parameters<AtelierEngine['setSelection']>[1]) => {
    if (!md) throw new Error(model.error ?? 'O modelo 3D ainda está carregando.')
    const id = islandAt(md.body, md.islands, x / engine.width, y / engine.height)
    if (id < 0) {
      if (op === 'replace') engine.setSelection(null)
      setStatus('Nenhuma ilha UV neste ponto (área sem uso na textura).')
      return
    }
    engine.setSelection(islandMask(md.body, md.islands, [id], engine.width, engine.height), op)
  }

  // ---- importar / exportar ----
  const importImage = () =>
    run(async () => {
      const f = await window.forja.files.importImage()
      if (!f) return
      if (/\.psd$/i.test(f.name)) {
        const r = engine.importPsd(f.bytes)
        notify('success', `"${f.name}": ${r.imported} camada(s) importada(s) do PSD.${r.skipped.length ? ` Camadas de ajuste puladas (não têm pixels): ${r.skipped.join(', ')}.` : ''}`)
        return
      }
      const r = await engine.importImage(f.name, f.bytes)
      notify('success', r.alphaSplit ? `"${f.name}" importada. O alpha foi para o mapa "Alpha do padrão".` : `"${f.name}" importada como nova camada.`)
    })

  const safeName = project.name.replace(/[^\w\-]+/g, '_')
  const exportTga = () =>
    run(async () => {
      const mapId = engine.meta.activeMapId === 'PatternAlpha' ? 'TexturePattern' : engine.meta.activeMapId
      await engine.noPaint
      const { bytes, withAlpha } = engine.exportTga(mapId)
      const path = await window.forja.files.exportFile(`${safeName}_${mapId}.tga`, bytes)
      if (path) notify('success', `TGA ${withAlpha ? '32 bits (com alpha)' : '24 bits'} ${engine.width}×${engine.height} salvo em ${path}`)
    })
  const exportPng = () =>
    run(async () => {
      const path = await window.forja.files.exportFile(`${safeName}_${engine.meta.activeMapId}.png`, await engine.exportPng())
      if (path) notify('success', `PNG salvo em ${path}`)
    })

  // ---- atalhos ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return
      const k = e.key.toLowerCase()
      if (e.ctrlKey) {
        if (k === 'z' && !e.shiftKey) engine.undo()
        else if ((k === 'z' && e.shiftKey) || k === 'y') engine.redo()
        else if (k === 'd') engine.setSelection(null)
        else if (k === 'a') engine.selectAll()
        else if (k === 'i' && e.shiftKey) engine.invertSelection()
        else if (k === 's') void doSave()
        else if (k === '0') vp.current?.fit()
        else return
        e.preventDefault()
        return
      }
      if (e.altKey) return
      if (k === 'enter') return vp.current?.finishPolygon()
      if (k === 'escape') return vp.current?.cancelPolygon()
      if (k === 'x') return setOpts((o) => ({ ...o, color: o.color2, color2: o.color }))
      if (k === '[') return setOpts((o) => ({ ...o, brushSize: Math.max(1, Math.round(o.brushSize / 1.2)) }))
      if (k === ']') return setOpts((o) => ({ ...o, brushSize: Math.min(1000, Math.round(o.brushSize * 1.2)) }))
      if (k === '+' || k === '=') return vp.current?.zoomBy(1.25)
      if (k === '-') return vp.current?.zoomBy(0.8)
      const def = TOOLS.find((d) => d.key === k && !!d.shift === e.shiftKey)
      if (def) setTool(def.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [engine, doSave])

  const toolDef = TOOLS.find((t) => t.id === tool)!
  const saveText = useMemo(() => {
    switch (save.kind) {
      case 'saved':
        return save.at ? `Salvo às ${new Date(save.at).toLocaleTimeString(locale())}` : 'Salvo'
      case 'saving':
        return 'Salvando…'
      case 'dirty':
        return 'Alterações não salvas'
      case 'new':
        return 'Novo documento'
      case 'error':
        return 'Erro ao salvar'
    }
  }, [save])

  return (
    <div className="atelier" data-testid="atelier">
      {tilePreview && <TilePreview engine={engine} onClose={() => setTilePreview(false)} />}
      <header className="atelier-bar">
        {/* com nome: só a seta parecia "voltar a pintura" — ele saiu do projeto achando que desfazia */}
        <button className="btn sm" onClick={leave} title="Voltar aos projetos" aria-label="Voltar aos projetos">
          <Icon name="back" /> Projetos
        </button>
        <div className="atelier-title">
          <span className="strong" translate="no">{project.name}</span>
          <span className="muted tiny">
            {project.finishStyle} · {engine.width}×{engine.height} · {engine.activeMap.label}
          </span>
        </div>
        <div className="bar-group">
          {/* desfazer/refazer bem visíveis, com nome (ícone sozinho passava despercebido) */}
          <button className={`btn sm undo-btn${engine.canUndo ? ' ready' : ''}`} disabled={!engine.canUndo} onClick={() => engine.undo()} title={`Desfazer ${engine.undoLabel ?? ''} (Ctrl+Z)`} aria-label="Desfazer">
            <Icon name="undo" /> Desfazer
          </button>
          <button className="btn sm undo-btn" disabled={!engine.canRedo} onClick={() => engine.redo()} title={`Refazer ${engine.redoLabel ?? ''} (Ctrl+Shift+Z)`} aria-label="Refazer">
            <Icon name="redo" /> Refazer
          </button>
        </div>
        <div className="bar-group">
          <button className="btn sm primary" onClick={() => setPublishOpen(true)} title="Passo a passo para publicar na Steam Workshop" aria-label="Publicar">
            Publicar
          </button>
        </div>
        <div className="bar-group">
          <label className="tiny-label inline">
            Canal
            <select className="input sm" value={opts.channelView} onChange={(e) => setOpts({ ...opts, channelView: e.target.value as ChannelView })} aria-label="Canal exibido">
              <option value="rgba">RGB</option>
              <option value="r">R</option>
              <option value="g">G</option>
              <option value="b">B</option>
              <option value="a">A</option>
            </select>
          </label>
        </div>
        <div className="bar-group">
          <button className={`btn sm${show3d ? ' on' : ''}`} aria-pressed={show3d} onClick={() => setShow3d(!show3d)} title="Mostrar a arma em 3D ao lado">
            <Icon name="cube" size={15} /> 3D
          </button>
          <button className={`btn sm${showUv ? ' on' : ''}`} aria-pressed={showUv} onClick={() => setShowUv(!showUv)} title="Mostrar a malha UV da arma sobre a textura">
            Malha UV
          </button>
          <button className={`btn sm${showRulers ? ' on' : ''}`} aria-pressed={showRulers} onClick={() => setShowRulers(!showRulers)} title="Réguas em pixels; arraste a partir delas para criar guias">
            Réguas
          </button>
          <select className="input sm" value={grid} aria-label="Grade" title="Grade" onChange={(e) => setGrid(Number(e.target.value))}>
            <option value={0}>Sem grade</option>
            {[32, 64, 128, 256].map((g) => (
              <option key={g} value={g}>
                Grade {g}px
              </option>
            ))}
          </select>
          <button className="btn sm" onClick={() => setTilePreview(true)} title="Ver a textura repetida 3×3 (emenda)">
            Repetição
          </button>
        </div>
        <div className="bar-spacer" />
        <span className={`save-state ${save.kind}`} data-testid="save-state">
          {saveText}
        </span>
        <button className="btn sm" onClick={() => void doSave()} title="Ctrl+S">
          <Icon name="save" size={15} /> Salvar
        </button>
        <button className="btn sm" onClick={importImage}>
          <Icon name="import" size={15} /> Importar
        </button>
        <button className="btn sm" onClick={exportPng}>
          PNG
        </button>
        <button className="btn sm primary" onClick={exportTga} title="Textura no formato pedido pela Valve">
          <Icon name="upload" size={15} /> Exportar TGA
        </button>
      </header>

      <div className="atelier-main">
        <nav className="toolbox" aria-label="Ferramentas">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              className={`tool${tool === t.id ? ' on' : ''}`}
              onClick={() => setTool(t.id)}
              title={`${t.label} (${t.shift ? 'Shift+' : ''}${t.key.toUpperCase()})`}
              aria-label={t.label}
              aria-pressed={tool === t.id}
            >
              <Icon name={t.icon} />
            </button>
          ))}
          <input type="color" className="color-well" value={opts.color} onChange={(e) => setOpts({ ...opts, color: e.target.value })} title="Cor" aria-label="Cor" />
          <input type="color" className="color-well second" value={opts.color2} onChange={(e) => setOpts({ ...opts, color2: e.target.value })} title="Cor secundária (gradiente, contorno)" aria-label="Cor secundária" />
          <button className="icon-btn tiny" title="Trocar as cores (X)" aria-label="Trocar as cores" onClick={() => setOpts({ ...opts, color: opts.color2, color2: opts.color })}>
            ⇄
          </button>
        </nav>

        <div className="center">
          <div className="options-bar">
            <span className="strong">{toolDef.label}</span>
            {(tool === 'brush' || tool === 'eraser' || tool === 'quickmask') && (
              <>
                <label className="tiny-label inline">
                  Tamanho
                  <input type="range" min={1} max={500} value={opts.brushSize} onChange={(e) => setOpts({ ...opts, brushSize: Number(e.target.value) })} />
                  <span className="num-out">{opts.brushSize}px</span>
                </label>
                <label className="tiny-label inline">
                  Dureza
                  <input type="range" min={0} max={100} value={Math.round(opts.hardness * 100)} onChange={(e) => setOpts({ ...opts, hardness: Number(e.target.value) / 100 })} />
                </label>
                {tool !== 'quickmask' && (
                  <label className="tiny-label inline">
                    Opacidade
                    <input type="range" min={1} max={100} value={Math.round(opts.opacity * 100)} onChange={(e) => setOpts({ ...opts, opacity: Number(e.target.value) / 100 })} />
                    <span className="num-out">{Math.round(opts.opacity * 100)}%</span>
                  </label>
                )}
              </>
            )}
            {tool === 'gradient' && (
              <div className="seg" role="radiogroup" aria-label="Tipo de gradiente">
                {(
                  [
                    ['linear', 'Linear'],
                    ['radial', 'Radial']
                  ] as const
                ).map(([k, l]) => (
                  <button key={k} role="radio" aria-checked={opts.gradientType === k} className={opts.gradientType === k ? 'on' : ''} onClick={() => setOpts({ ...opts, gradientType: k })}>
                    {l}
                  </button>
                ))}
              </div>
            )}
            {tool === 'shape' && (
              <>
                <div className="seg" role="radiogroup" aria-label="Forma">
                  {(
                    [
                      ['rect', 'Retângulo'],
                      ['ellipse', 'Elipse'],
                      ['line', 'Linha']
                    ] as const
                  ).map(([k, l]) => (
                    <button key={k} role="radio" aria-checked={opts.shapeKind === k} className={opts.shapeKind === k ? 'on' : ''} onClick={() => setOpts({ ...opts, shapeKind: k })}>
                      {l}
                    </button>
                  ))}
                </div>
                {opts.shapeKind !== 'line' && (
                  <label className="check-label">
                    <input type="checkbox" checked={opts.shapeFill} onChange={(e) => setOpts({ ...opts, shapeFill: e.target.checked })} /> Preencher
                  </label>
                )}
                <label className="tiny-label inline">
                  Contorno
                  <input type="range" min={0} max={80} value={opts.shapeStroke} aria-label="Espessura do contorno" onChange={(e) => setOpts({ ...opts, shapeStroke: Number(e.target.value) })} />
                  <span className="num-out">{opts.shapeStroke}px</span>
                </label>
              </>
            )}
            {tool === 'text' && (
              <>
                <select className="input sm" value={opts.fontFamily} aria-label="Fonte" onChange={(e) => setOpts({ ...opts, fontFamily: e.target.value })}>
                  <optgroup label="Fontes livres (OFL) — podem ir na skin">
                    {FREE_FONTS.map((f) => (
                      <option key={f.name} value={f.name} style={{ fontFamily: f.name }}>
                        {f.name} — {f.desc}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Fontes do Windows (confira a licença antes de publicar)">
                    {SYSTEM_FONTS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <label className="tiny-label inline">
                  Tamanho
                  <input type="number" className="input sm num" min={8} max={1024} value={opts.fontSize} aria-label="Tamanho da fonte" onChange={(e) => setOpts({ ...opts, fontSize: Math.max(8, Math.min(1024, Number(e.target.value) || 96)) })} />
                </label>
                <label className="check-label">
                  <input type="checkbox" checked={opts.fontBold} onChange={(e) => setOpts({ ...opts, fontBold: e.target.checked })} /> Negrito
                </label>
              </>
            )}
            {(tool === 'gradient' || tool === 'shape' || tool === 'text') && (
              <label className="tiny-label inline">
                Opacidade
                <input type="range" min={1} max={100} value={Math.round(opts.opacity * 100)} onChange={(e) => setOpts({ ...opts, opacity: Number(e.target.value) / 100 })} />
                <span className="num-out">{Math.round(opts.opacity * 100)}%</span>
              </label>
            )}
            {(tool === 'brush' || tool === 'eraser') && (
              <label className="check-label" title="Com caneta (mesa digitalizadora), a pressão muda o tamanho e a opacidade">
                <input type="checkbox" checked={opts.pressure} onChange={(e) => setOpts({ ...opts, pressure: e.target.checked })} /> Pressão da caneta
              </label>
            )}
            {['rect', 'ellipse', 'lasso', 'polylasso', 'maglasso', 'wand', 'island'].includes(tool) && (
              <div className="seg" role="radiogroup" aria-label="Modo da seleção">
                {(
                  [
                    ['replace', 'Nova'],
                    ['add', 'Somar'],
                    ['subtract', 'Subtrair'],
                    ['intersect', 'Interseção']
                  ] as const
                ).map(([op, label]) => (
                  <button key={op} role="radio" aria-checked={opts.selOp === op} className={opts.selOp === op ? 'on' : ''} onClick={() => setOpts({ ...opts, selOp: op })}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {tool === 'wand' && (
              <>
                <label className="tiny-label inline">
                  Tolerância
                  <input type="range" min={0} max={255} value={opts.wandTolerance} onChange={(e) => setOpts({ ...opts, wandTolerance: Number(e.target.value) })} />
                  <span className="num-out">{opts.wandTolerance}</span>
                </label>
                <label className="check-label">
                  <input type="checkbox" checked={opts.wandContiguous} onChange={(e) => setOpts({ ...opts, wandContiguous: e.target.checked })} /> Contígua
                </label>
              </>
            )}
            <span className="muted tiny hint-text">{toolDef.hint}</span>
          </div>
          <div className={`work-split${show3d ? ' with-3d' : ''}`}>
            <Viewport
              engine={engine}
              tool={tool}
              options={opts}
              version={version}
              handleRef={vp}
              onColorPicked={(c) => setOpts((o) => ({ ...o, color: c }))}
              onPinCreated={(id) => setFocusPin(id)}
              onError={(m) => notify('error', m)}
              onStatus={setStatus}
              uvOverlay={uvWire}
              marker={hover3d}
              onHoverPixel={setHover2d}
              onIslandPick={md ? pickIsland : undefined}
              gridSize={grid}
              showRulers={showRulers}
            />
            {show3d && (
              <div className="bench-pane">
                <div className="bench-bar">
                  <div className="seg" role="radiogroup" aria-label="Modo da Bancada 3D">
                    {(
                      [
                        ['orbit', 'Girar'],
                        ['part', 'Cor da peça'],
                        ['paint3d', 'Pintar à mão'],
                        ['brush3d', 'Marcar área']
                      ] as const
                    ).map(([m, label]) => (
                      <button key={m} role="radio" aria-checked={benchMode === m} className={benchMode === m ? 'on' : ''} onClick={() => setBenchMode(m)}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <select
                    className="input sm"
                    aria-label="Mais modos da Bancada 3D"
                    value={benchMode === 'island' || benchMode === 'pin' ? benchMode : ''}
                    onChange={(e) => e.target.value && setBenchMode(e.target.value as Bench3DMode)}
                  >
                    <option value="">Mais…</option>
                    <option value="island">Selecionar peça (para editar no 2D)</option>
                    <option value="pin">Marcar problema (alfinete)</option>
                  </select>
                  {(benchMode === 'part' || benchMode === 'paint3d') && (
                    <label className="tiny-label inline">
                      Cor
                      <input type="color" value={opts.color} aria-label="Cor para pintar na 3D" onChange={(e) => setOpts((o) => ({ ...o, color: e.target.value }))} />
                    </label>
                  )}
                  {benchMode === 'part' && md && (
                    <button
                      className="btn sm"
                      title="Pinta o mecanismo, o ferrolho, as peças pequenas e a frente da arma num metal que contrasta com a arte (ou na cor escolhida em Outra cor) (o cano numa segunda cor de metal no tom da arte) e deixa a empunhadura em borracha, sem mexer no desenho"
                      onClick={() =>
                        run(async () => {
                          const { light } = await highlightParts(engine, md, { style, customMetal })
                          setOpts((o) => ({ ...o, color: light }))
                          setMetals(engine.metalColors())
                        })
                      }
                    >
                      Destacar metais
                    </button>
                  )}
                  {benchMode === 'part' && (
                    <>
                      <span className="seg" role="radiogroup" aria-label="Área pintada no clique">
                        {(
                          [
                            ['plana', 'Só a face plana', 'Face', 'Pinta só a face virada para o mesmo lado de onde clicou (ex.: só o fundo do pegador, sem subir pela borda arredondada para a lateral)'],
                            ['face', 'Só até as quinas', 'Até a quina', 'Pinta só a parte lisa onde clicou, até a primeira quina (ex.: só o friso do carregador, só a borda do poço)'],
                            ['peca', 'Peça inteira', 'Peça toda', 'Pinta a peça toda (a ilha UV inteira), como antes']
                          ] as const
                        ).map(([id, name, short, hint]) => (
                          <button key={id} role="radio" aria-checked={partScope === id} aria-label={name} className={partScope === id ? 'on' : ''} title={`${name}: ${hint}`} onClick={() => setPartScope(id)}>
                            {short}
                          </button>
                        ))}
                      </span>
                      <span className="seg" role="radiogroup" aria-label="Acabamento da peça">
                        {FINISHES.map((f) => (
                          <button key={f.id} role="radio" aria-checked={partFinish === f.id} className={partFinish === f.id ? 'on' : ''} title={f.hint} onClick={() => setPartFinish(f.id)}>
                            {f.label}
                          </button>
                        ))}
                      </span>
                      <button className={`btn sm${showSwatches ? ' on' : ''}`} aria-expanded={showSwatches} title="Mostrar ou esconder os metais, as cores da arte e as madeiras para reusar" onClick={() => setShowSwatches((v) => !v)}>
                        Cores {showSwatches ? '▴' : '▾'}
                      </button>
                      {showSwatches && (
                        <span className="row metal-swatches" aria-label="Metais da arma">
                          <span className="muted tiny">Metais:</span>
                          {metals.map((c) => (
                            <button
                              key={c}
                              className="swatch"
                              style={{ background: c }}
                              title={`Usar este metal (${c})`}
                              aria-label={`Metal ${c}`}
                              onClick={() => {
                                setOpts((o) => ({ ...o, color: c }))
                                setPartFinish((f) => (f === 'escovado' ? f : 'metal'))
                              }}
                            />
                          ))}
                          {/* cor fora da lista: vira o metal da peça clicada e o destaque do "Destacar metais" */}
                          <label className="tiny-label inline" title="Escolha qualquer cor para ser metal: clique numa peça para pintá-la assim, ou use Destacar metais para trocar o destaque da arma toda">
                            Outra cor
                            <input
                              type="color"
                              value={customMetal ?? opts.color}
                              aria-label="Outra cor de metal"
                              onChange={(e) => {
                                const c = e.target.value
                                setCustomMetal(c)
                                setOpts((o) => ({ ...o, color: c }))
                                setPartFinish((f) => (f === 'escovado' ? f : 'metal'))
                              }}
                            />
                          </label>
                          {customMetal && (
                            <button className="btn sm" title="Voltar ao metal de destaque automático (que contrasta com a arte)" onClick={() => setCustomMetal(null)}>
                              Automático
                            </button>
                          )}
                        </span>
                      )}
                      {showSwatches && artCols.length > 0 && (
                        <span className="row metal-swatches" aria-label="Cores da arte">
                          <span className="muted tiny">Arte:</span>
                          {artCols.map((c) => (
                            <button key={c} className="swatch" style={{ background: c }} title={`Usar esta cor da arte (${c}) com o acabamento escolhido`} aria-label={`Cor da arte ${c}`} onClick={() => setOpts((o) => ({ ...o, color: c }))} />
                          ))}
                        </span>
                      )}
                      {showSwatches && woods.length > 0 && (
                        <span className="row metal-swatches" aria-label="Madeiras">
                          <span className="muted tiny">Madeira:</span>
                          {woods.map((c, i) => (
                            <button
                              key={c}
                              className="swatch"
                              style={{ background: c }}
                              title={i === woods.length - 1 ? `Madeira tingida no tom da arte (${c})` : `Madeira ${['natural', 'nogueira', 'clara'][i] ?? ''} (${c})`}
                              aria-label={`Madeira ${c}`}
                              onClick={() => {
                                setOpts((o) => ({ ...o, color: c }))
                                setPartFinish('madeira')
                              }}
                            />
                          ))}
                        </span>
                      )}
                    </>
                  )}
                  {(benchMode === 'brush3d' || benchMode === 'paint3d') && (
                    <label className="tiny-label inline">
                      Raio
                      <input type="range" min={2} max={80} value={radiusMm} onChange={(e) => setRadiusMm(Number(e.target.value))} aria-label="Raio do pincel 3D" />
                      <span className="num-out">{radiusMm} mm</span>
                    </label>
                  )}
                </div>
                <div className="bench-howto tiny" data-testid="bench-howto">
                  {
                    {
                      orbit: 'Arraste para girar a arma. Para mudar a cor de uma parte, use "Cor da peça".',
                      part: 'Clique na peça para pintar (Face / Até a quina / Peça toda). Alt+clique copia a cor. Ctrl+Z desfaz.',
                      paint3d: 'Pinte direto na arma como um pincel. O tamanho fica em "Raio". Ctrl+Z desfaz.',
                      island: 'Clique numa parte para selecioná-la; depois edite no quadro da esquerda (Shift soma, Alt tira).',
                      brush3d: 'Passe o pincel sobre a área (Shift soma, Alt tira). Depois escreva logo abaixo o que fazer nela, ou use as ferramentas no quadro da esquerda.',
                      pin: 'Clique na arma para marcar um problema e escrever uma nota.'
                    }[benchMode]
                  }
                </div>
                {md ? (
                  <div className="bench-stage">
                  <Bench3D
                    engine={engine}
                    version={version}
                    data={md}
                    mode={benchMode}
                    selOp={opts.selOp}
                    brushRadiusMm={radiusMm}
                    paintColor={opts.color}
                    paintOpacity={opts.opacity}
                    hardness={opts.hardness}
                    showSelection
                    marker={marker3d}
                    onHoverPixel={setHover3d}
                    onPinCreated={(id) => setFocusPin(id)}
                    onError={(m) => notify('error', m)}
                    onColorPicked={(c) => setOpts((o) => ({ ...o, color: c }))}
                    partFinish={partFinish}
                    partScope={partScope}
                    finish={finishValues}
                    composite={composite.data}
                    styleCode={style ? styleCode(style.templateFile) : 'cu'}
                    compare={compareValues}
                    lighting={lighting}
                    ref={bench}
                  />
                  {/* marcou uma área: o pedido aparece por cima da arma (sem empurrar a 3D) */}
                  {engine.selection && <SelectionActions engine={engine} project={project} md={md} run={run} compact />}
                  </div>
                ) : (
                  <div className="bench-empty">
                    {model.loading && <p className="muted">Extraindo o modelo oficial da arma do CS2…</p>}
                    {model.error && (
                      <>
                        <p className="warn-text">{model.error}</p>
                        <button className="btn sm" onClick={model.retry}>
                          Tentar de novo
                        </button>
                      </>
                    )}
                  </div>
                )}
                <div className="bench-views row wrap">
                  {(
                    [
                      ['lado', 'Esquerda'],
                      ['outro-lado', 'Direita'],
                      ['cima', 'Cima'],
                      ['baixo', 'Baixo'],
                      ['inspecao', 'Inspeção'],
                      ['primeira-pessoa', '1ª pessoa']
                    ] as const
                  ).map(([v, l]) => (
                    <button key={v} className="btn sm" onClick={() => bench.current?.setView(v)}>
                      {l}
                    </button>
                  ))}
                  <select className="input sm" value={lighting} aria-label="Iluminação" onChange={(e) => setLighting(e.target.value as BenchLighting)}>
                    {(Object.keys(LIGHTING_LABELS) as BenchLighting[]).map((k) => (
                      <option key={k} value={k}>
                        Luz: {LIGHTING_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <WearBar engine={engine} style={style} rules={rules} preview={showFinish} onPreview={setShowFinish} run={run} />
                <div className="bench-hint muted tiny">
                  {benchMode === 'orbit' ? 'Arraste para girar · roda: zoom · botão do meio: mover' : 'Botão direito: girar · roda: zoom'}
                </div>
              </div>
            )}
          </div>
          <div className="status-bar">
            <span>{status}</span>
            <span className="muted">Roda do mouse: zoom · Espaço + arrastar: mover · Ctrl+0: ajustar à tela</span>
          </div>
        </div>

        <aside className="side-panels" ref={asideRef}>
          <FeedbackCard projectId={project.id} />
          <div className="side-tabs" role="tablist" aria-label="Painéis do Ateliê">
            {TABS.map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
          {tab === 'arte' && <DecalPanel engine={engine} md={md} style={style} run={run} onPartsDone={() => setMetals(engine.metalColors())} />}
          {tab === 'conceito' && <ConceptPanel engine={engine} project={project} style={style} weapon={weapon} run={run} />}
          {tab === 'assistente' && <AssistantPanel engine={engine} project={project} style={style} rules={rules} run={run} onGo={(x, y) => vp.current?.centerOn(x, y)} />}
          {tab === 'inspecao' && (
            <InspectionPanel
              engine={engine}
              project={project}
              style={style}
              rules={rules}
              composite={composite.data}
              bodyName={md?.body.name ?? null}
              uvCoverage={() => (md ? islandMask(md.body, md.islands, Array.from({ length: md.islands.count }, (_, i) => i), engine.width, engine.height) : null)}
              uvDistortion={() => (md && md.body.name === 'hd' ? uvDistortionMask(md.body, md.tris, engine.width, engine.height) : null)}
              capture3d={
                show3d && md
                  ? () => {
                      const c = bench.current?.captureView('lado', 512)
                      return c ? c.getContext('2d')!.getImageData(0, 0, c.width, c.height) : null
                    }
                  : null
              }
              run={run}
              onGo={(x, y) => vp.current?.centerOn(x, y)}
              onFix={() => setTab('editar')}
              autoRun={useStore.getState().autoReview === project.id && !!md}
              onAutoDone={() => useStore.setState({ autoReview: null })}
            />
          )}
          {publishOpen && (
            <PublishPanel
              engine={engine}
              project={project}
              style={style}
              weapon={weapon}
              capture={show3d && md ? (view, w) => bench.current?.captureView(view, w) ?? null : null}
              captureWears={show3d && md && showFinish ? (wears, w) => bench.current?.captureWears(wears, w) ?? [] : null}
              run={run}
              onSave={doSave}
              onClose={() => setPublishOpen(false)}
              onOpenInspection={() => (setPublishOpen(false), setTab('inspecao'))}
            />
          )}
          {tab === 'editar' && (
            <>
              {engine.selection && <SelectionActions engine={engine} project={project} md={md} run={run} />}
              <PanelOrganizer layout={panelLayout} onChange={setPanelLayout} />
              {panelLayout.order
                .filter((id) => !panelLayout.hidden.includes(id))
                .map((id) => {
                  const el =
                    id === 'mapas' ? (
                      <MapsPanel engine={engine} styleTextures={styleTextures} run={run} />
                    ) : id === 'modelo' ? (
                      needModel && <ModelPanel engine={engine} data={md} loading={model.loading} error={model.error} run={run} composite={composite.data} />
                    ) : id === 'acabamento' ? (
                      <FinishPanel
            engine={engine}
            style={style}
            rules={rules}
            composite={composite}
            bodyName={md?.body.name ?? null}
            preview={showFinish}
            onPreview={setShowFinish}
            capture={show3d && md ? (wears) => bench.current?.captureWears(wears, 240) ?? [] : null}
            compareId={compareVariant ? compareId : null}
            onCompare={setCompareId}
            run={run}
          />
                    ) : id === 'camadas' ? (
                      <LayersPanel engine={engine} run={run} />
                    ) : id === 'documento' ? (
                      <TransformPanel
            engine={engine}
            run={run}
            beforeDocumentChange={async (label) => {
              await doSave()
              await window.forja.versions.snapshot(project.id, label)
            }}
          />
                    ) : id === 'retoque' ? (
                      <RetouchPanel engine={engine} color={opts.color} run={run} />
                    ) : id === 'ia' ? (
                      <AiRetouchPanel engine={engine} run={run} />
                    ) : id === 'alfinetes' ? (
                      <PinsPanel engine={engine} focusPin={focusPin} onFocused={() => setFocusPin(null)} onGo={(x, y) => vp.current?.centerOn(x, y)} onSelectPart={md ? (x, y) => pickIsland(x, y, 'replace') : null} run={run} />
                    ) : null
                  return el ? <Fragment key={id}>{el}</Fragment> : null
                })}
            </>
          )}
        </aside>
      </div>
    </div>
  )
}

function readPref(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key)
    return v === null ? fallback : v === '1'
  } catch {
    return fallback
  }
}

function writePref(key: string, v: boolean): void {
  try {
    localStorage.setItem(key, v ? '1' : '0')
  } catch {
    // preferência só desta tela; sem armazenamento, segue com o padrão
  }
}

/** Imagem quase toda de uma cor só (o 3D ainda não desenhou a arma). */
function blankCanvas(c: HTMLCanvasElement): boolean {
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
  let lo = 255
  let hi = 0
  for (let i = 0; i < d.length; i += 4 * 97) {
    const v = (d[i] + d[i + 1] + d[i + 2]) / 3
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return hi - lo < 24
}
