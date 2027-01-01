// Painel "Arte na arma": a pessoa escolhe uma imagem sua e posiciona na arma vista de lado
// (arrastar = mover, roda = tamanho, Shift+roda = girar), com prévia ao vivo no 2D e no 3D.
// "Aplicar" projeta a arte no modelo oficial e cria uma camada própria (editável, com desfazer).

import { useEffect, useMemo, useRef, useState } from 'react'
import type { Rgba } from '@shared/imaging/analysis'
import type { FinishStyleInfo } from '@shared/types'
import { DEFAULT_PLACEMENT, projectDecal, sideSilhouette, type DecalPlacement } from '@shared/decal'
import { cutWhiteBackground } from '@shared/motifs'
import type { AtelierEngine } from './engine'
import type { ModelData } from './model3d'
import { Section } from './Panels'
import { pngToImageData } from '../aiGuard'
import { highlightParts } from './partsFinish'

type Run = (fn: () => void | Promise<void>) => void

const MINI_W = 480

export function DecalPanel({ engine, md, style, run, onPartsDone }: { engine: AtelierEngine; md: ModelData | null; style?: FinishStyleInfo | null; run: Run; onPartsDone?: () => void }) {
  const [art, setArt] = useState<{ name: string; raw: Rgba } | null>(null)
  const [cutWhite, setCutWhite] = useState(false)
  const [pl, setPl] = useState<DecalPlacement>(DEFAULT_PLACEMENT)
  const [busy, setBusy] = useState(false)
  // depois de aplicar a imagem: metais, cano e pegador como nas skins da criação automática
  const [fixParts, setFixParts] = useState(true)
  const [partsNote, setPartsNote] = useState('')
  // 'completo' = todos os metais; 'corpo' = sem as peças de cima do corpo (ali fica a arte principal, pintadas à mão)
  const [partsMode, setPartsMode] = useState<'completo' | 'corpo'>('completo')
  const mini = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; cu: number; cv: number } | null>(null)

  const img = useMemo(() => (art ? (cutWhite ? cutWhiteBackground(art.raw) : art.raw) : null), [art, cutWhite])
  const sil = useMemo(() => (md ? sideSilhouette(md.body, md.tris, MINI_W) : null), [md])
  const artCanvas = useMemo(() => {
    if (!img) return null
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
    return c
  }, [img])

  // miniatura: silhueta da arma + arte no lugar escolhido
  useEffect(() => {
    const c = mini.current
    if (!c || !sil) return
    c.width = sil.width
    c.height = sil.height
    const g = c.getContext('2d')!
    const im = g.createImageData(sil.width, sil.height)
    for (let i = 0; i < sil.data.length; i++) {
      const v = sil.data[i] ? 70 : 24
      im.data.set([v, v + 2, v + 8, 255], i * 4)
    }
    g.putImageData(im, 0, 0)
    if (artCanvas) {
      const hpx = pl.size * sil.height
      const wpx = (hpx * artCanvas.width) / artCanvas.height
      g.save()
      g.globalAlpha = 0.85 * pl.opacity
      g.translate(pl.cu * sil.width, pl.cv * sil.height)
      g.rotate((pl.rotation * Math.PI) / 180)
      if (pl.flip) g.scale(-1, 1)
      g.drawImage(artCanvas, -wpx / 2, -hpx / 2, wpx, hpx)
      g.restore()
      g.strokeStyle = '#e8772e'
      g.setLineDash([4, 3])
      g.save()
      g.translate(pl.cu * sil.width, pl.cv * sil.height)
      g.rotate((pl.rotation * Math.PI) / 180)
      g.strokeRect(-wpx / 2, -hpx / 2, wpx, hpx)
      g.restore()
    }
  }, [sil, artCanvas, pl])

  // prévia ao vivo no 2D e no 3D (resolução menor, sem entrar no desfazer)
  useEffect(() => {
    if (!md || !img) {
      engine.setPreviewOverlay(null)
      return
    }
    const id = setTimeout(() => {
      const S = Math.min(1024, engine.width)
      const t = projectDecal(md.body, md.tris, S, img, pl)
      const c = document.createElement('canvas')
      c.width = S
      c.height = S
      c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(t.data), S, S), 0, 0)
      engine.setPreviewOverlay(c)
    }, 180)
    return () => clearTimeout(id)
  }, [md, img, pl, engine])
  useEffect(() => () => engine.setPreviewOverlay(null), [engine])

  // teclado enquanto a arte está sendo posicionada: setas movem (Shift = passo maior),
  // + / - mudam o tamanho, Q / E giram. Captura antes dos atalhos do ateliê.
  const placing = !!(md && art)
  useEffect(() => {
    if (!placing) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if ((t instanceof HTMLInputElement && t.type !== 'checkbox') || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const k = e.key.toLowerCase()
      const step = e.shiftKey ? 0.01 : 0.002
      let patch: ((p: DecalPlacement) => Partial<DecalPlacement>) | null = null
      if (k === 'arrowleft') patch = (p) => ({ cu: Math.max(-0.2, p.cu - step) })
      else if (k === 'arrowright') patch = (p) => ({ cu: Math.min(1.2, p.cu + step) })
      else if (k === 'arrowup') patch = (p) => ({ cv: Math.max(-0.3, p.cv - step * 2) })
      else if (k === 'arrowdown') patch = (p) => ({ cv: Math.min(1.3, p.cv + step * 2) })
      else if (k === '+' || k === '=') patch = (p) => ({ size: Math.min(2, p.size * (e.shiftKey && k === '=' ? 1.05 : 1.01)) })
      else if (k === '-' || k === '_') patch = (p) => ({ size: Math.max(0.05, p.size / (k === '_' ? 1.05 : 1.01)) })
      else if (k === 'q' || k === 'e') {
        const d = (k === 'q' ? -1 : 1) * (e.shiftKey ? 5 : 1)
        patch = (p) => ({ rotation: ((p.rotation + d + 540) % 360) - 180 })
      }
      if (!patch) return
      e.preventDefault()
      e.stopPropagation()
      const fn = patch
      setPl((p) => ({ ...p, ...fn(p) }))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [placing])

  const choose = () =>
    run(async () => {
      const f = await window.forja.files.importImage()
      if (!f) return
      if (!/\.(png|jpe?g|webp)$/i.test(f.name)) throw new Error('Para arte na arma use PNG, JPG ou WEBP (PNG com fundo transparente fica melhor).')
      const d = await pngToImageData(f.bytes)
      // imagens enormes ficam lentas na prévia: limita o lado maior a 2048
      let raw: Rgba = { width: d.width, height: d.height, data: new Uint8Array(d.data.buffer) }
      const big = Math.max(d.width, d.height)
      if (big > 2048) {
        const k = 2048 / big
        const c = new OffscreenCanvas(Math.round(d.width * k), Math.round(d.height * k))
        const src = new OffscreenCanvas(d.width, d.height)
        src.getContext('2d')!.putImageData(d, 0, 0)
        c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
        const r = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
        raw = { width: r.width, height: r.height, data: new Uint8Array(r.data.buffer) }
      }
      // fundo branco sólido nas bordas: sugere tirar
      const corner = (x: number, y: number) => raw.data[(y * raw.width + x) * 4] > 240 && raw.data[(y * raw.width + x) * 4 + 1] > 240 && raw.data[(y * raw.width + x) * 4 + 2] > 240 && raw.data[(y * raw.width + x) * 4 + 3] > 240
      setCutWhite(corner(0, 0) && corner(raw.width - 1, 0) && corner(0, raw.height - 1) && corner(raw.width - 1, raw.height - 1))
      setArt({ name: f.name.replace(/\.[^.]+$/, ''), raw })
      setPl(DEFAULT_PLACEMENT)
    })

  const apply = () =>
    run(async () => {
      if (!md || !img || !art) return
      setBusy(true)
      try {
        const t = projectDecal(md.body, md.tris, engine.width, img, pl)
        const c = document.createElement('canvas')
        c.width = engine.width
        c.height = engine.height
        c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(t.data), t.width, t.height), 0, 0)
        engine.setPreviewOverlay(null)
        const id = engine.addLayer(`Arte — ${art.name}`.slice(0, 60), c)
        engine.setActiveLayer(id)
        setArt(null)
        if (fixParts) await adjustParts()
      } finally {
        setBusy(false)
      }
    })

  // metais (mecanismo, ferrolho, peças pequenas, frente e cano) e pegador em borracha, por cima da arte;
  // a coronha e os painéis continuam com a imagem
  const adjustParts = async () => {
    if (!md) return
    setPartsNote('')
    const keepBody = partsMode === 'corpo'
    await highlightParts(engine, md, { style, keepBody })
    onPartsDone?.()
    setPartsNote(
      keepBody
        ? 'Metais, cano e pegador ajustados, menos as peças do corpo (ficaram com a sua arte para você pintar à mão). Camada "Metais e pegador"; dá para desfazer com Ctrl+Z.'
        : 'Metais, cano e pegador ajustados (a coronha e os painéis ficaram com a sua arte). Camada "Metais e pegador"; dá para desfazer com Ctrl+Z.'
    )
  }
  const fixNow = () =>
    run(async () => {
      setBusy(true)
      try {
        await adjustParts()
      } finally {
        setBusy(false)
      }
    })

  const toUv = (e: { clientX: number; clientY: number }) => {
    const r = mini.current!.getBoundingClientRect()
    return { u: (e.clientX - r.left) / r.width, v: (e.clientY - r.top) / r.height }
  }
  const set = (patch: Partial<DecalPlacement>) => setPl((p) => ({ ...p, ...patch }))

  const modeSel = (
    <label className="tiny" title="Completo: todos os metais. Sem o corpo: as peças de metal em cima do corpo (onde fica a arte principal, dos dois lados) continuam com a arte, para você pintar à mão">
      Destacar{' '}
      <select value={partsMode} onChange={(e) => setPartsMode(e.target.value as 'completo' | 'corpo')} data-testid="decal-parts-mode">
        <option value="completo">completo</option>
        <option value="corpo">sem as peças do corpo</option>
      </select>
    </label>
  )

  return (
    <Section title="Arte na arma" testId="decal-panel">
      <p className="muted tiny">Coloque uma arte sua na arma (ilustração, desenho, logo próprio). PNG com fundo transparente fica melhor. Nada de marcas ou personagens de terceiros: a Workshop recusa.</p>
      <div className="row wrap">
        <button className="btn sm primary" onClick={choose} disabled={busy}>
          {art ? 'Trocar imagem…' : 'Escolher imagem…'}
        </button>
        {art && (
          <label className="check-label tiny">
            <input type="checkbox" checked={cutWhite} onChange={(e) => setCutWhite(e.target.checked)} /> Tirar fundo branco
          </label>
        )}
      </div>
      {md && !art && (
        <div className="row wrap">
          <button className="btn sm" onClick={fixNow} disabled={busy} title="Numa camada nova no topo: metais com acabamento metálico, cano num segundo metal, pegador em borracha; a coronha e os painéis continuam com a arte">
            {busy ? 'Ajustando…' : 'Ajustar metais e pegador'}
          </button>
          {modeSel}
        </div>
      )}
      {partsNote && <p className="muted tiny" data-testid="decal-parts-note">{partsNote}</p>}
      {!md && <p className="warn-text tiny">Abra o 3D (botão "3D") para posicionar a arte seguindo a forma da arma.</p>}
      {md && art && (
        <>
          <canvas
            ref={mini}
            className="decal-mini"
            data-testid="decal-mini"
            aria-label="Posição da arte na arma (arraste para mover, roda para o tamanho, Shift+roda para girar)"
            onPointerDown={(e) => {
              ;(document.activeElement as HTMLElement | null)?.blur()
              ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
              const p = toUv(e)
              drag.current = { x: p.u, y: p.v, cu: pl.cu, cv: pl.cv }
            }}
            onPointerMove={(e) => {
              if (!drag.current) return
              const p = toUv(e)
              set({ cu: Math.min(1.2, Math.max(-0.2, drag.current.cu + p.u - drag.current.x)), cv: Math.min(1.3, Math.max(-0.3, drag.current.cv + p.v - drag.current.y)) })
            }}
            onPointerUp={() => (drag.current = null)}
            onWheel={(e) => {
              if (e.shiftKey) set({ rotation: Math.round((pl.rotation + (e.deltaY > 0 ? 5 : -5) + 540) % 360) - 180 })
              else set({ size: Math.min(2, Math.max(0.05, pl.size * (e.deltaY > 0 ? 0.92 : 1.08))) })
            }}
          />
          <div className="decal-controls">
            <label className="tiny-label">
              Tamanho
              <input type="range" min={5} max={200} value={Math.round(pl.size * 100)} aria-label="Tamanho da arte" onChange={(e) => set({ size: Number(e.target.value) / 100 })} />
            </label>
            <label className="tiny-label">
              Girar
              <input type="range" min={-180} max={180} value={pl.rotation} aria-label="Girar a arte" onChange={(e) => set({ rotation: Number(e.target.value) })} />
            </label>
            <label className="tiny-label">
              Opacidade
              <input type="range" min={10} max={100} value={Math.round(pl.opacity * 100)} aria-label="Opacidade da arte" onChange={(e) => set({ opacity: Number(e.target.value) / 100 })} />
            </label>
            <label className="tiny-label">
              Lado da arma
              <select className="input sm" value={pl.side} aria-label="Lado da arma" onChange={(e) => set({ side: Number(e.target.value) as 0 | 1 | -1 })}>
                <option value={0}>Os dois lados</option>
                <option value={1}>Só o lado 1</option>
                <option value={-1}>Só o lado 2</option>
              </select>
            </label>
            <label className="check-label tiny">
              <input type="checkbox" checked={pl.flip} onChange={(e) => set({ flip: e.target.checked })} /> Espelhar
            </label>
            <label className="check-label tiny" title="No outro lado da arma a arte aparece espelhada; com isto ela fica igual dos dois lados">
              <input type="checkbox" checked={pl.fixMirror} onChange={(e) => set({ fixMirror: e.target.checked })} /> Mesmo sentido nos dois lados
            </label>
            <label className="check-label tiny" title="Desligado: a arte também cobre o topo, o fundo e as curvas (pode esticar)">
              <input type="checkbox" checked={pl.sideOnly > 0} onChange={(e) => set({ sideOnly: e.target.checked ? 0.35 : 0 })} /> Só nas faces laterais (não estica)
            </label>
          </div>
          <label className="check-label tiny" title="Depois de aplicar: mecanismo, peças pequenas e frente da arma num metal que contrasta com a arte, cano num segundo metal, pegador em borracha e esses metais mais resistentes ao desgaste">
            <input type="checkbox" checked={fixParts} onChange={(e) => setFixParts(e.target.checked)} /> Ajustar metais, coronha e pegador ao aplicar
          </label>
          {fixParts && <div className="row wrap">{modeSel}</div>}
          <div className="row">
            <button className="btn sm primary" onClick={apply} disabled={busy}>
              {busy ? 'Aplicando…' : 'Aplicar na arma'}
            </button>
            <button
              className="btn sm"
              onClick={() => {
                setArt(null)
                engine.setPreviewOverlay(null)
              }}
            >
              Cancelar
            </button>
          </div>
          <p className="muted tiny">Arraste na miniatura para mover · roda do mouse: tamanho · Shift+roda: girar. Teclado: setas movem (Shift = passo maior) · + / − tamanho · Q / E giram. A prévia aparece no 2D e no 3D. Depois de aplicar, a arte fica numa camada própria.</p>
        </>
      )}
    </Section>
  )
}
