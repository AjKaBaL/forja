import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { ellipseMask, Mask, magicWandMask, polygonMask, rectMask, type Rect } from '@shared/imaging/mask'
import { AtelierEngine, OutsideSelectionError } from './engine'
import { edgeCostMap, livewire, type EdgeMap } from '@shared/imaging/magnetic'
import { opFromModifiers, rgbToHex, type Tool, type ToolOptions } from './tools'

export interface ViewportHandle {
  fit(): void
  zoomBy(f: number): void
  centerOn(x: number, y: number): void
  /** Fecha o laço poligonal em andamento (Enter). */
  finishPolygon(): void
  cancelPolygon(): void
}

interface Props {
  engine: AtelierEngine
  tool: Tool
  options: ToolOptions
  version: number
  onColorPicked(hex: string): void
  onPinCreated(id: string): void
  onError(msg: string): void
  onStatus(text: string): void
  handleRef: Ref<ViewportHandle>
  /** Malha UV desenhada por cima da textura (null = oculta). */
  uvOverlay?: HTMLCanvasElement | null
  /** Ponto marcado vindo do cursor no 3D. */
  marker?: { x: number; y: number } | null
  onHoverPixel?(p: { x: number; y: number } | null): void
  /** Ferramenta Ilha UV: o Ateliê resolve a ilha do ponto clicado. */
  onIslandPick?(x: number, y: number, op: ReturnType<typeof opFromModifiers>): void
  /** Grade (espaçamento em px; 0 = desligada), réguas e guias. */
  gridSize?: number
  showRulers?: boolean
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; px: number; py: number }
  | { kind: 'stroke'; last: { x: number; y: number }; bounds: Rect; erase: boolean; selection: boolean; subtract: boolean }
  | { kind: 'shape'; start: { x: number; y: number }; cur: { x: number; y: number }; ellipse: boolean; op: ReturnType<typeof opFromModifiers> }
  | { kind: 'lasso'; points: { x: number; y: number }[]; op: ReturnType<typeof opFromModifiers> }
  | { kind: 'gradient'; start: { x: number; y: number }; cur: { x: number; y: number } }
  | { kind: 'draw'; start: { x: number; y: number }; cur: { x: number; y: number }; square: boolean }
  | { kind: 'move'; start: { x: number; y: number }; cur: { x: number; y: number } }
  | { kind: 'guide'; axis: 'x' | 'y'; pos: number; index: number | null }

export function Viewport({ engine, tool, options, version, onColorPicked, onPinCreated, onError, onStatus, handleRef, uvOverlay, marker, onHoverPixel, onIslandPick, gridSize = 0, showRulers = false }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const displayRef = useRef<HTMLCanvasElement>(null)
  const selRef = useRef<HTMLCanvasElement>(null)
  const liveRef = useRef<HTMLCanvasElement>(null)
  const uvRef = useRef<HTMLCanvasElement>(null)
  const strokeRef = useRef<HTMLCanvasElement | null>(null)
  const [view, setView] = useState({ zoom: 0.3, x: 0, y: 0 })
  const [space, setSpace] = useState(false)
  const drag = useRef<Drag | null>(null)
  const poly = useRef<{ points: { x: number; y: number }[]; op: ReturnType<typeof opFromModifiers> } | null>(null)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const [textEdit, setTextEdit] = useState<{ x: number; y: number; value: string } | null>(null)
  const mag = useRef<{ anchors: { x: number; y: number }[]; path: { x: number; y: number }[]; op: ReturnType<typeof opFromModifiers>; map: EdgeMap } | null>(null)
  const gridRef = useRef<HTMLCanvasElement>(null)
  const W = engine.width
  const H = engine.height

  // ---- vista (zoom/posição) ----
  const fit = useCallback(() => {
    const el = wrapRef.current
    if (!el) return
    const z = Math.min((el.clientWidth - 40) / W, (el.clientHeight - 40) / H)
    setView({ zoom: z, x: (el.clientWidth - W * z) / 2, y: (el.clientHeight - H * z) / 2 })
  }, [W, H])

  useEffect(() => {
    fit()
    const ro = new ResizeObserver(() => fit())
    if (wrapRef.current) ro.observe(wrapRef.current)
    return () => ro.disconnect()
  }, [fit])

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    setView((v) => {
      const el = wrapRef.current!
      const px = cx ?? el.clientWidth / 2
      const py = cy ?? el.clientHeight / 2
      const z = Math.min(16, Math.max(0.05, v.zoom * factor))
      const k = z / v.zoom
      return { zoom: z, x: px - (px - v.x) * k, y: py - (py - v.y) * k }
    })
  }, [])

  const centerOn = useCallback((x: number, y: number) => {
    const el = wrapRef.current!
    setView((v) => {
      const z = Math.max(v.zoom, 1)
      return { zoom: z, x: el.clientWidth / 2 - x * z, y: el.clientHeight / 2 - y * z }
    })
  }, [])

  // ---- redesenho ----
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (displayRef.current) engine.composite(displayRef.current, options.channelView)
    })
    return () => cancelAnimationFrame(id)
  }, [engine, version, options.channelView])

  const selVersion = useRef<Mask | null | undefined>(undefined)
  useEffect(() => {
    if (selVersion.current === engine.selection) return
    selVersion.current = engine.selection
    const c = selRef.current
    if (!c) return
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, H)
    const img = engine.selectionOverlay()
    if (img) g.putImageData(img, 0, 0)
  }, [engine, version, W, H])

  useEffect(() => {
    const c = uvRef.current
    if (!c) return
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, H)
    if (uvOverlay) g.drawImage(uvOverlay, 0, 0, W, H)
  }, [uvOverlay, W, H])

  const toDoc = (e: { clientX: number; clientY: number }) => {
    const r = displayRef.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }
  }

  const drawLive = useCallback(() => {
    const c = liveRef.current
    if (!c) return
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, H)
    const lw = Math.max(1, 1.5 / view.zoom)
    g.lineWidth = lw
    const d = drag.current
    const dashed = (fn: () => void) => {
      g.setLineDash([6 / view.zoom, 6 / view.zoom])
      g.strokeStyle = '#000'
      fn()
      g.stroke()
      g.lineDashOffset = 6 / view.zoom
      g.strokeStyle = '#fff'
      fn()
      g.stroke()
      g.setLineDash([])
      g.lineDashOffset = 0
    }
    if (d?.kind === 'shape') {
      const x = Math.min(d.start.x, d.cur.x)
      const y = Math.min(d.start.y, d.cur.y)
      const w = Math.abs(d.cur.x - d.start.x)
      const h = Math.abs(d.cur.y - d.start.y)
      dashed(() => {
        g.beginPath()
        if (d.ellipse) g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
        else g.rect(x, y, w, h)
      })
    }
    if (d?.kind === 'gradient') {
      g.setLineDash([])
      g.strokeStyle = '#fff'
      g.beginPath()
      g.moveTo(d.start.x, d.start.y)
      g.lineTo(d.cur.x, d.cur.y)
      g.stroke()
      g.fillStyle = options.color
      g.fillRect(d.start.x - 4 / view.zoom, d.start.y - 4 / view.zoom, 8 / view.zoom, 8 / view.zoom)
      g.fillStyle = options.color2
      g.fillRect(d.cur.x - 4 / view.zoom, d.cur.y - 4 / view.zoom, 8 / view.zoom, 8 / view.zoom)
    }
    if (d?.kind === 'draw') {
      g.save()
      g.globalAlpha = options.opacity
      drawShape(g, d.start, d.cur, d.square, options)
      g.restore()
    }
    if (d?.kind === 'move') {
      const l = engine.activeLayer
      const src = l ? engine.layerCanvas(l.id) : null
      if (src) {
        g.save()
        g.globalAlpha = 0.6
        g.drawImage(engine.selection ? engine.maskedCopy(src) : src, d.cur.x - d.start.x, d.cur.y - d.start.y)
        g.restore()
      }
    }
    const magPts = mag.current ? mag.current.path : null
    if (magPts && magPts.length) {
      dashed(() => {
        g.beginPath()
        g.moveTo(magPts[0].x, magPts[0].y)
        for (const p of magPts) g.lineTo(p.x, p.y)
        if (cursor) g.lineTo(cursor.x, cursor.y)
      })
      for (const a of mag.current!.anchors) {
        g.fillStyle = '#fff'
        g.fillRect(a.x - 3 / view.zoom, a.y - 3 / view.zoom, 6 / view.zoom, 6 / view.zoom)
      }
    }
    const pts = d?.kind === 'lasso' ? d.points : poly.current?.points
    if (pts && pts.length) {
      dashed(() => {
        g.beginPath()
        g.moveTo(pts[0].x, pts[0].y)
        for (const p of pts) g.lineTo(p.x, p.y)
        if (poly.current && cursor) g.lineTo(cursor.x, cursor.y)
      })
    }
    // Contorno do pincel
    if (cursor && (tool === 'brush' || tool === 'eraser' || tool === 'quickmask')) {
      g.beginPath()
      g.arc(cursor.x, cursor.y, options.brushSize / 2, 0, Math.PI * 2)
      g.strokeStyle = 'rgba(255,255,255,0.8)'
      g.stroke()
    }
  }, [W, H, view.zoom, cursor, tool, options, engine])

  useEffect(() => drawLive(), [drawLive])

  // ---- pincel ----
  const pressure = useRef(1)
  const dab = (g: CanvasRenderingContext2D, x: number, y: number) => {
    const k = pressure.current
    const r = Math.max(0.5, (options.brushSize / 2) * k)
    g.globalAlpha = Math.max(0.05, k)
    const grad = g.createRadialGradient(x, y, r * options.hardness * 0.99, x, y, r)
    const color = drag.current?.kind === 'stroke' && drag.current.selection ? '#ffffff' : options.color
    grad.addColorStop(0, color)
    grad.addColorStop(1, color + '00')
    g.fillStyle = options.hardness >= 1 ? color : grad
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fill()
    g.globalAlpha = 1
  }

  const strokeTo = (p: { x: number; y: number }) => {
    const d = drag.current
    if (d?.kind !== 'stroke' || !strokeRef.current) return
    const g = strokeRef.current.getContext('2d')!
    const dist = Math.hypot(p.x - d.last.x, p.y - d.last.y)
    const step = Math.max(1, options.brushSize * 0.15)
    const n = Math.max(1, Math.ceil(dist / step))
    for (let i = 1; i <= n; i++) dab(g, d.last.x + ((p.x - d.last.x) * i) / n, d.last.y + ((p.y - d.last.y) * i) / n)
    const r = options.brushSize / 2 + 2
    const x0 = Math.min(d.bounds.x, p.x - r)
    const y0 = Math.min(d.bounds.y, p.y - r)
    const x1 = Math.max(d.bounds.x + d.bounds.w, p.x + r)
    const y1 = Math.max(d.bounds.y + d.bounds.h, p.y + r)
    d.bounds = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    d.last = p
  }

  const run = (fn: () => void) => {
    try {
      fn()
    } catch (err) {
      onError(err instanceof OutsideSelectionError ? err.message : (err as Error).message)
    }
  }

  const closeMagnetic = () => {
    const m = mag.current
    mag.current = null
    if (m && m.anchors.length >= 2) {
      const back = livewire(m.map, m.anchors[m.anchors.length - 1], m.anchors[0])
      const all = [...m.path, ...back]
      if (all.length >= 3) engine.setSelection(polygonMask(W, H, all), m.op)
    }
    drawLive()
  }

  const commitText = () => {
    const t = textEdit
    setTextEdit(null)
    if (!t || !t.value.trim()) return
    run(() => {
      const c = document.createElement('canvas')
      c.width = W
      c.height = H
      const g = c.getContext('2d')!
      g.font = `${options.fontBold ? 'bold ' : ''}${options.fontSize}px "${options.fontFamily}", sans-serif`
      g.fillStyle = options.color
      g.textBaseline = 'top'
      t.value.split('\n').forEach((line, i) => g.fillText(line, t.x, t.y + i * options.fontSize * 1.2))
      engine.commitPatch('Texto', c, options.opacity)
    })
  }

  const closePolygon = () => {
    const p = poly.current
    poly.current = null
    if (p && p.points.length >= 3) engine.setSelection(polygonMask(W, H, p.points), p.op)
    drawLive()
  }

  useImperativeHandle(handleRef, () => ({
    fit,
    zoomBy: (f) => zoomAt(f),
    centerOn,
    finishPolygon: () => (mag.current ? closeMagnetic() : closePolygon()),
    cancelPolygon: () => {
      poly.current = null
      mag.current = null
      drawLive()
    }
  }))

  // ---- eventos do ponteiro ----
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1 || space || tool === 'hand') {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, px: view.x, py: view.y }
      ;(e.target as Element).setPointerCapture(e.pointerId)
      return
    }
    if (e.button !== 0) return
    const p = toDoc(e)
    ;(e.target as Element).setPointerCapture(e.pointerId)
    pressure.current = options.pressure && e.pointerType === 'pen' ? Math.max(0.05, e.pressure || 0.5) : 1
    switch (tool) {
      case 'gradient':
        drag.current = { kind: 'gradient', start: p, cur: p }
        break
      case 'shape':
        drag.current = { kind: 'draw', start: p, cur: p, square: e.shiftKey }
        break
      case 'move':
        drag.current = { kind: 'move', start: p, cur: p }
        break
      case 'text':
        if (textEdit) commitText()
        else if (p.x >= 0 && p.y >= 0 && p.x < W && p.y < H) setTextEdit({ x: p.x, y: p.y, value: '' })
        break
      case 'maglasso': {
        if (!mag.current) {
          const img = engine.flatten(engine.meta.activeMapId)
          mag.current = { anchors: [p], path: [p], op: opFromModifiers(e, options.selOp), map: edgeCostMap(img.data, W, H) }
        } else if (e.detail >= 2) closeMagnetic()
        else {
          const m = mag.current
          const seg = livewire(m.map, m.anchors[m.anchors.length - 1], p)
          m.path.push(...seg)
          m.anchors.push(p)
        }
        drawLive()
        break
      }
      case 'brush':
      case 'eraser':
      case 'quickmask': {
        if (tool !== 'quickmask') {
          const l = engine.activeLayer
          if (l?.locked || !l?.visible) {
            onError(l?.locked ? `A camada "${l.name}" está travada.` : 'A camada ativa está oculta.')
            return
          }
        }
        const c = document.createElement('canvas')
        c.width = W
        c.height = H
        strokeRef.current = c
        drag.current = { kind: 'stroke', last: p, bounds: { x: p.x, y: p.y, w: 0, h: 0 }, erase: tool === 'eraser', selection: tool === 'quickmask', subtract: e.altKey }
        dab(c.getContext('2d')!, p.x, p.y)
        strokeTo(p)
        showStroke()
        break
      }
      case 'rect':
      case 'ellipse':
        drag.current = { kind: 'shape', start: p, cur: p, ellipse: tool === 'ellipse', op: opFromModifiers(e, options.selOp) }
        break
      case 'lasso':
        drag.current = { kind: 'lasso', points: [p], op: opFromModifiers(e, options.selOp) }
        break
      case 'polylasso':
        if (!poly.current) poly.current = { points: [p], op: opFromModifiers(e, options.selOp) }
        else if (e.detail >= 2) closePolygon()
        else poly.current.points.push(p)
        drawLive()
        break
      case 'wand':
        run(() => {
          const img = engine.activePixels()
          engine.setSelection(magicWandMask(img.data, W, H, p.x, p.y, options.wandTolerance, options.wandContiguous), opFromModifiers(e, options.selOp))
        })
        break
      case 'island':
        if (!onIslandPick) onError('Abra o modelo 3D (botão "3D") para selecionar por ilha UV.')
        else run(() => onIslandPick(p.x, p.y, opFromModifiers(e, options.selOp)))
        break
      case 'eyedropper': {
        const [r, g, b] = engine.sampleColor(p.x, p.y)
        onColorPicked(rgbToHex(r, g, b))
        break
      }
      case 'pin':
        if (p.x >= 0 && p.y >= 0 && p.x < W && p.y < H) onPinCreated(engine.addPin(p.x, p.y))
        break
    }
  }

  const showStroke = () => {
    const live = liveRef.current
    const s = strokeRef.current
    if (!live || !s) return
    drawLive()
    const g = live.getContext('2d')!
    g.save()
    const d = drag.current
    g.globalAlpha = d?.kind === 'stroke' && d.selection ? 0.35 : d?.kind === 'stroke' && d.erase ? 0.45 : options.opacity
    g.drawImage(d?.kind === 'stroke' && !d.selection ? engine.maskedCopy(s) : s, 0, 0)
    g.restore()
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = toDoc(e)
    setCursor(p)
    onStatus(`${Math.floor(p.x)}, ${Math.floor(p.y)} px`)
    onHoverPixel?.(p.x >= 0 && p.y >= 0 && p.x < W && p.y < H ? p : null)
    const d = drag.current
    if (!d) return
    if (d.kind === 'pan') setView((v) => ({ ...v, x: d.px + e.clientX - d.sx, y: d.py + e.clientY - d.sy }))
    else if (d.kind === 'gradient' || d.kind === 'draw' || d.kind === 'move') {
      d.cur = p
      if (d.kind === 'draw') d.square = e.shiftKey
      drawLive()
    } else if (d.kind === 'guide') {
      d.pos = d.axis === 'x' ? p.x : p.y
      setGuideDrag({ ...d })
    } else if (d.kind === 'stroke') {
      if (options.pressure && e.pointerType === 'pen') pressure.current = Math.max(0.05, e.pressure || 0.5)
      strokeTo(p)
      showStroke()
    } else if (d.kind === 'shape') {
      d.cur = p
      drawLive()
    } else if (d.kind === 'lasso') {
      const last = d.points[d.points.length - 1]
      if (Math.hypot(p.x - last.x, p.y - last.y) > 1.5 / view.zoom) d.points.push(p)
      drawLive()
    }
  }

  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.kind === 'stroke' && strokeRef.current) {
      const s = strokeRef.current
      strokeRef.current = null
      if (d.selection) {
        // Pincel de seleção: a pincelada vira máscara.
        const data = s.getContext('2d')!.getImageData(0, 0, W, H).data
        const m = new Mask(W, H)
        for (let i = 0; i < m.data.length; i++) m.data[i] = data[i * 4 + 3]
        engine.setSelection(m, d.subtract ? 'subtract' : 'add')
      } else {
        run(() => engine.commitStroke(s, d.bounds, options.opacity, d.erase))
      }
    } else if (d.kind === 'shape') {
      const r = { x: d.start.x, y: d.start.y, w: d.cur.x - d.start.x, h: d.cur.y - d.start.y }
      if (Math.abs(r.w) < 1 || Math.abs(r.h) < 1) {
        if (d.op === 'replace') engine.setSelection(null)
      } else engine.setSelection(d.ellipse ? ellipseMask(W, H, r) : rectMask(W, H, r), d.op)
    } else if (d.kind === 'lasso') {
      if (d.points.length >= 3) engine.setSelection(polygonMask(W, H, d.points), d.op)
    } else if (d.kind === 'gradient') {
      if (Math.hypot(d.cur.x - d.start.x, d.cur.y - d.start.y) >= 2)
        run(() => {
          const c = document.createElement('canvas')
          c.width = W
          c.height = H
          const g = c.getContext('2d')!
          const grad =
            options.gradientType === 'radial'
              ? g.createRadialGradient(d.start.x, d.start.y, 0, d.start.x, d.start.y, Math.hypot(d.cur.x - d.start.x, d.cur.y - d.start.y))
              : g.createLinearGradient(d.start.x, d.start.y, d.cur.x, d.cur.y)
          grad.addColorStop(0, options.color)
          grad.addColorStop(1, options.color2)
          g.fillStyle = grad
          g.fillRect(0, 0, W, H)
          engine.commitPatch('Gradiente', c, options.opacity)
        })
    } else if (d.kind === 'draw') {
      if (Math.abs(d.cur.x - d.start.x) >= 1 || Math.abs(d.cur.y - d.start.y) >= 1)
        run(() => {
          const c = document.createElement('canvas')
          c.width = W
          c.height = H
          drawShape(c.getContext('2d')!, d.start, d.cur, d.square, options)
          engine.commitPatch(options.shapeKind === 'line' ? 'Linha' : options.shapeKind === 'ellipse' ? 'Elipse' : 'Retângulo', c, options.opacity)
        })
    } else if (d.kind === 'move') {
      const dx = Math.round(d.cur.x - d.start.x)
      const dy = Math.round(d.cur.y - d.start.y)
      if (dx || dy) run(() => engine.transformLayer('Mover', new DOMMatrix().translate(dx, dy)))
    } else if (d.kind === 'guide') {
      setGuideDrag(null)
      const inside = d.pos >= 0 && d.pos <= (d.axis === 'x' ? W : H)
      if (d.index === null) {
        if (inside) engine.addGuide(d.axis, d.pos)
      } else if (inside) engine.moveGuide(d.index, d.pos)
      else engine.removeGuide(d.index)
    }
    drawLive()
  }

  // ---- réguas, guias e grade ----
  const [guideDrag, setGuideDrag] = useState<{ axis: 'x' | 'y'; pos: number; index: number | null } | null>(null)
  const startGuide = (e: React.PointerEvent, axis: 'x' | 'y', index: number | null) => {
    e.stopPropagation()
    if (e.button !== 0) return
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    const p = toDoc(e)
    drag.current = { kind: 'guide', axis, pos: axis === 'x' ? p.x : p.y, index }
    setGuideDrag({ axis, pos: axis === 'x' ? p.x : p.y, index })
  }
  useEffect(() => {
    const c = gridRef.current
    if (!c) return
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, H)
    if (gridSize <= 0) return
    g.strokeStyle = 'rgba(255,255,255,0.18)'
    g.lineWidth = Math.max(1, 1 / view.zoom)
    g.beginPath()
    for (let x = gridSize; x < W; x += gridSize) (g.moveTo(x, 0), g.lineTo(x, H))
    for (let y = gridSize; y < H; y += gridSize) (g.moveTo(0, y), g.lineTo(W, y))
    g.stroke()
  }, [gridSize, W, H, view.zoom])

  const onWheel = (e: React.WheelEvent) => {
    const r = wrapRef.current!.getBoundingClientRect()
    zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top)
  }

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        setSpace(true)
        e.preventDefault()
      }
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  const pins = engine.meta.pins.filter((p) => p.mapId === engine.meta.activeMapId)
  const guides = engine.meta.guides ?? []
  const cursorStyle = space || tool === 'hand' ? 'grab' : tool === 'move' ? 'move' : tool === 'text' ? 'text' : tool === 'eyedropper' || tool === 'wand' || tool === 'island' || tool === 'pin' ? 'crosshair' : tool === 'brush' || tool === 'eraser' || tool === 'quickmask' ? 'none' : 'crosshair'

  return (
    <div
      ref={wrapRef}
      className="viewport"
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => (setCursor(null), onHoverPixel?.(null))}
      onContextMenu={(e) => e.preventDefault()}
      style={{ cursor: cursorStyle }}
      data-testid="viewport"
    >
      <div className="doc" style={{ width: W, height: H, transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        <div className="checker" />
        <canvas ref={displayRef} width={W} height={H} className={view.zoom >= 2 ? 'pixelated' : ''} data-testid="display" />
        <canvas ref={uvRef} width={W} height={H} style={{ display: uvOverlay ? undefined : 'none', opacity: 0.7 }} />
        <canvas ref={gridRef} width={W} height={H} style={{ display: gridSize > 0 ? undefined : 'none' }} />
        <canvas ref={selRef} width={W} height={H} />
        <canvas ref={liveRef} width={W} height={H} />
        {guides.map((gd, i) => (
          <div
            key={i}
            className={`guide ${gd.axis}`}
            style={gd.axis === 'x' ? { left: gd.pos, width: Math.max(1, 1 / view.zoom) } : { top: gd.pos, height: Math.max(1, 1 / view.zoom) }}
            onPointerDown={(e) => startGuide(e, gd.axis, i)}
            title="Arraste para mover; solte fora da textura para apagar"
            data-testid="guide"
          />
        ))}
        {guideDrag && <div className={`guide ${guideDrag.axis} dragging`} style={guideDrag.axis === 'x' ? { left: guideDrag.pos, width: Math.max(1, 1 / view.zoom) } : { top: guideDrag.pos, height: Math.max(1, 1 / view.zoom) }} />}
        {textEdit && (
          <textarea
            className="text-edit"
            autoFocus
            value={textEdit.value}
            aria-label="Texto"
            style={{ left: textEdit.x, top: textEdit.y, fontSize: options.fontSize, fontFamily: options.fontFamily, fontWeight: options.fontBold ? 'bold' : 'normal', color: options.color }}
            onChange={(e) => setTextEdit({ ...textEdit, value: e.target.value })}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), commitText())
              if (e.key === 'Escape') setTextEdit(null)
            }}
          />
        )}
        {pins.map((p, i) => (
          <div key={p.id} className={`pin-marker${p.resolved ? ' resolved' : ''}`} style={{ left: p.x, top: p.y, transform: `translate(-50%, -100%) scale(${1 / view.zoom})` }} title={p.text || 'Alfinete sem nota'}>
            {i + 1}
          </div>
        ))}
      </div>
      {marker && <div className="uv-marker" style={{ left: view.x + marker.x * view.zoom, top: view.y + marker.y * view.zoom }} />}
      <div className="zoom-badge">{Math.round(view.zoom * 100)}%</div>
      {showRulers && <Rulers view={view} W={W} H={H} onStart={(e, axis) => startGuide(e, axis, null)} />}
    </div>
  )
}

/** Desenha a forma escolhida (retângulo, elipse ou linha) entre dois pontos. */
function drawShape(g: CanvasRenderingContext2D, a: { x: number; y: number }, b: { x: number; y: number }, square: boolean, o: ToolOptions): void {
  let w = b.x - a.x
  let h = b.y - a.y
  if (square && o.shapeKind !== 'line') {
    const s = Math.max(Math.abs(w), Math.abs(h))
    w = Math.sign(w || 1) * s
    h = Math.sign(h || 1) * s
  }
  g.beginPath()
  if (o.shapeKind === 'line') {
    g.moveTo(a.x, a.y)
    g.lineTo(a.x + w, a.y + h)
    g.lineCap = 'round'
    g.lineWidth = o.shapeStroke
    g.strokeStyle = o.color
    g.stroke()
    return
  }
  const x = Math.min(a.x, a.x + w)
  const y = Math.min(a.y, a.y + h)
  if (o.shapeKind === 'ellipse') g.ellipse(x + Math.abs(w) / 2, y + Math.abs(h) / 2, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2)
  else g.rect(x, y, Math.abs(w), Math.abs(h))
  if (o.shapeFill) {
    g.fillStyle = o.color
    g.fill()
  }
  if (o.shapeStroke > 0) {
    g.lineWidth = o.shapeStroke
    g.strokeStyle = o.shapeFill ? o.color2 : o.color
    g.stroke()
  }
}

/** Réguas em pixels da textura, no topo e à esquerda. Arrastar a partir delas cria uma guia. */
function Rulers({ view, W, H, onStart }: { view: { zoom: number; x: number; y: number }; W: number; H: number; onStart(e: React.PointerEvent, axis: 'x' | 'y'): void }) {
  const steps = [8, 16, 32, 64, 128, 256, 512, 1024]
  const step = steps.find((s) => s * view.zoom >= 60) ?? 1024
  const ticks = (len: number) => Array.from({ length: Math.floor(len / step) + 1 }, (_, i) => i * step)
  return (
    <>
      <div className="ruler top" onPointerDown={(e) => onStart(e, 'x')} title="Arraste para baixo para criar uma guia vertical" data-testid="ruler-top">
        {ticks(W).map((t) => (
          <span key={t} style={{ left: view.x + t * view.zoom }}>
            {t}
          </span>
        ))}
      </div>
      <div className="ruler left" onPointerDown={(e) => onStart(e, 'y')} title="Arraste para a direita para criar uma guia horizontal" data-testid="ruler-left">
        {ticks(H).map((t) => (
          <span key={t} style={{ top: view.y + t * view.zoom }}>
            {t}
          </span>
        ))}
      </div>
    </>
  )
}
