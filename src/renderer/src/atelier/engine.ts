// Motor do Ateliê: guarda as camadas (canvas), a seleção, o histórico e faz a composição.
// Fica fora do React para não redesenhar a interface a cada pincelada.

import { allLayerIds, newDocMeta, MAP_LABELS, type BlendMode, type DocLayer, type DocMap, type DocMeta, type Pin } from '@shared/document'
import { applyAdjustment, copyRegion, type Adjustment, type Channel } from '@shared/imaging/adjust'
import { edgeMask, Mask, maskFromRle, maskToRle, type Rect, type SelectionOp, magicWandMask } from '@shared/imaging/mask'
import { decodeTga, encodeTga } from '@shared/imaging/tga'
import { parsePsd } from '@shared/imaging/psd'
import { defaultSettings, type FinishSettings } from '@shared/finish'
import type { Raster } from '@shared/finishModel'
import { paintNoPaintParts } from '@shared/noPaint'

export type ChannelView = 'rgba' | 'r' | 'g' | 'b' | 'a'

type HistoryEntry =
  | { kind: 'pixels'; label: string; layerId: string; rect: Rect; before: ImageData; after: ImageData }
  | { kind: 'meta'; label: string; before: string; after: string; coalesceKey?: string; at?: number }

const MAX_HISTORY = 60
export const newId = () => crypto.randomUUID()

function intersectRect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) }
}

/**
 * Distorção em perspectiva: desenha a imagem com os cantos nos 4 pontos dados, em faixas finas
 * (cada faixa usa uma transformação afim; com faixas de 2 px o resultado é contínuo).
 */
function drawQuad(g: CanvasRenderingContext2D, img: HTMLCanvasElement, q: [number, number][]): void {
  const w = img.width
  const h = img.height
  const strips = Math.max(64, Math.ceil(h / 2))
  const lerp = (a: [number, number], b: [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  for (let i = 0; i < strips; i++) {
    const t0 = i / strips
    const t1 = (i + 1) / strips
    const l0 = lerp(q[0], q[3], t0)
    const r0 = lerp(q[1], q[2], t0)
    const l1 = lerp(q[0], q[3], t1)
    // afim que leva (0, y0)->l0, (w, y0)->r0, (0, y1)->l1
    const sy0 = t0 * h
    const sh = (t1 - t0) * h
    g.save()
    g.beginPath()
    const r1 = lerp(q[1], q[2], t1)
    g.moveTo(l0[0], l0[1])
    g.lineTo(r0[0], r0[1])
    g.lineTo(r1[0], r1[1] + 0.5)
    g.lineTo(l1[0], l1[1] + 0.5)
    g.closePath()
    g.clip()
    g.setTransform((r0[0] - l0[0]) / w, (r0[1] - l0[1]) / w, (l1[0] - l0[0]) / sh, (l1[1] - l0[1]) / sh, l0[0], l0[1])
    g.drawImage(img, 0, sy0, w, sh, 0, 0, w, sh)
    g.restore()
  }
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!

/** Erro lançado quando a verificação "nada fora da seleção mudou" falha. A alteração é desfeita. */
export class OutsideSelectionError extends Error {}

export class AtelierEngine {
  meta: DocMeta
  readonly layers = new Map<string, HTMLCanvasElement>()
  selection: Mask | null = null
  private undoStack: HistoryEntry[] = []
  private redoStack: HistoryEntry[] = []
  readonly dirtyLayers = new Set<string>()
  metaDirty = false
  private listeners = new Set<() => void>()
  /** Muda a cada alteração (a interface usa para se atualizar). */
  version = 0

  constructor(meta: DocMeta) {
    this.meta = meta
  }

  static createBlank(width: number, height: number): AtelierEngine {
    const id = newId()
    const e = new AtelierEngine(newDocMeta(width, height, id))
    const c = makeCanvas(width, height)
    // Fundo cinza médio: dentro da faixa de albedo recomendada pela Valve (55–220).
    const g = ctx2d(c)
    g.fillStyle = 'rgb(128,128,128)'
    g.fillRect(0, 0, width, height)
    e.layers.set(id, c)
    e.dirtyLayers.add(id)
    e.metaDirty = true
    return e
  }

  static async load(meta: DocMeta, pngs: Record<string, Uint8Array>): Promise<AtelierEngine> {
    const e = new AtelierEngine(meta)
    for (const id of allLayerIds(meta)) {
      const c = makeCanvas(meta.width, meta.height)
      const bytes = pngs[id]
      if (bytes) {
        const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }))
        ctx2d(c).drawImage(bmp, 0, 0)
        bmp.close()
      }
      e.layers.set(id, c)
    }
    return e
  }

  // ---------- eventos ----------
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  private changed(): void {
    this.version++
    for (const fn of this.listeners) fn()
  }

  get width() {
    return this.meta.width
  }
  get height() {
    return this.meta.height
  }
  get activeMap(): DocMap {
    return this.meta.maps.find((m) => m.id === this.meta.activeMapId) ?? this.meta.maps[0]
  }
  get activeLayer(): DocLayer | undefined {
    return this.activeMap.layers.find((l) => l.id === this.meta.activeLayerId) ?? this.activeMap.layers.at(-1)
  }
  get canUndo() {
    return this.undoStack.length > 0
  }
  get canRedo() {
    return this.redoStack.length > 0
  }
  get undoLabel() {
    return this.undoStack.at(-1)?.label
  }
  get redoLabel() {
    return this.redoStack.at(-1)?.label
  }
  get isDirty() {
    return this.metaDirty || this.dirtyLayers.size > 0
  }

  // ---------- composição ----------
  /** Desenha as camadas visíveis do mapa ativo no canvas de destino. */
  /** Prévia temporária desenhada por cima de tudo (não é salva nem entra no desfazer). */
  private previewOverlay: HTMLCanvasElement | null = null
  setPreviewOverlay(c: HTMLCanvasElement | null): void {
    this.previewOverlay = c
    this.changed()
  }

  composite(target: HTMLCanvasElement, view: ChannelView = 'rgba', map = this.activeMap): void {
    if (target.width !== this.width) target.width = this.width
    if (target.height !== this.height) target.height = this.height
    const g = target.getContext('2d')!
    g.save()
    g.globalCompositeOperation = 'source-over'
    g.globalAlpha = 1
    g.clearRect(0, 0, this.width, this.height)
    for (const l of map.layers) {
      if (!l.visible) continue
      let c = this.layers.get(l.id)
      if (!c) continue
      const mask = l.mask?.enabled ? this.layers.get(l.mask.id) : undefined
      if (mask) {
        // máscara de camada: só aparece onde a máscara tem alpha
        const t = this.scratch()
        const tg = ctx2d(t)
        tg.globalCompositeOperation = 'copy'
        tg.drawImage(c, 0, 0)
        tg.globalCompositeOperation = 'destination-in'
        tg.drawImage(mask, 0, 0)
        tg.globalCompositeOperation = 'source-over'
        c = t
      }
      g.globalAlpha = l.opacity
      g.globalCompositeOperation = l.blend
      g.drawImage(c, 0, 0)
    }
    if (this.previewOverlay && map === this.activeMap) {
      g.globalAlpha = 1
      g.globalCompositeOperation = 'source-over'
      g.drawImage(this.previewOverlay, 0, 0, this.width, this.height)
    }
    g.restore()
    if (view !== 'rgba') {
      const img = g.getImageData(0, 0, this.width, this.height)
      const d = img.data
      const k = { r: 0, g: 1, b: 2, a: 3 }[view]
      for (let i = 0; i < d.length; i += 4) {
        const v = d[i + k]
        d[i] = d[i + 1] = d[i + 2] = v
        d[i + 3] = 255
      }
      g.putImageData(img, 0, 0)
    }
  }

  /** Imagem final do mapa (todas as camadas visíveis) em RGBA. */
  flatten(mapId = this.meta.activeMapId): ImageData {
    const c = makeCanvas(this.width, this.height)
    this.composite(c, 'rgba', this.meta.maps.find((m) => m.id === mapId))
    return ctx2d(c).getImageData(0, 0, this.width, this.height)
  }

  /** Cor de um pixel da imagem composta (conta-gotas). */
  sampleColor(x: number, y: number): [number, number, number, number] {
    const c = makeCanvas(this.width, this.height)
    this.composite(c)
    const d = ctx2d(c).getImageData(Math.floor(x), Math.floor(y), 1, 1).data
    return [d[0], d[1], d[2], d[3]]
  }

  /** Pixels da camada ativa (para varinha mágica e ajustes). */
  activePixels(): ImageData {
    const l = this.activeLayer
    if (!l) throw new Error('Nenhuma camada ativa.')
    return ctx2d(this.layers.get(l.id)!).getImageData(0, 0, this.width, this.height)
  }

  // ---------- histórico ----------
  private push(entry: HistoryEntry): void {
    this.undoStack.push(entry)
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift()
    this.redoStack = []
  }

  undo(): void {
    const e = this.undoStack.pop()
    if (!e) return
    this.applyHistory(e, 'before')
    this.redoStack.push(e)
    this.changed()
  }

  redo(): void {
    const e = this.redoStack.pop()
    if (!e) return
    this.applyHistory(e, 'after')
    this.undoStack.push(e)
    this.changed()
  }

  private applyHistory(e: HistoryEntry, side: 'before' | 'after'): void {
    if (e.kind === 'pixels') {
      const c = this.layers.get(e.layerId)
      if (!c) return
      ctx2d(c).putImageData(e[side], e.rect.x, e.rect.y)
      this.dirtyLayers.add(e.layerId)
    } else {
      this.meta = JSON.parse(e[side])
      this.metaDirty = true
      // Camadas que voltaram a existir precisam ser salvas de novo.
      for (const id of allLayerIds(this.meta)) if (this.layers.has(id)) this.dirtyLayers.add(id)
    }
  }

  /** Altera a estrutura (camadas, mapas, alfinetes) guardando o estado anterior no histórico. */
  editMeta(label: string, fn: (m: DocMeta) => void, record = true, coalesceKey?: string): void {
    const before = JSON.stringify(this.meta)
    const next: DocMeta = JSON.parse(before)
    fn(next)
    const after = JSON.stringify(next)
    if (after === before) return
    this.meta = next
    this.metaDirty = true
    if (record) {
      // Arrastar um controle deslizante gera muitas mudanças seguidas: viram um passo só no histórico.
      const last = this.undoStack[this.undoStack.length - 1]
      const now = Date.now()
      if (coalesceKey && last?.kind === 'meta' && last.coalesceKey === coalesceKey && now - (last.at ?? 0) < 1500 && this.redoStack.length === 0) {
        last.after = after
        last.at = now
      } else this.push({ kind: 'meta', label, before, after, coalesceKey, at: now })
    }
    this.changed()
  }

  /** Grava pixels numa região com histórico e conferência de que nada fora da seleção mudou. */
  private commitPixels(label: string, layerId: string, rect: Rect, mutate: () => void, checkMask: Mask | null): void {
    const c = this.layers.get(layerId)!
    const g = ctx2d(c)
    const r = clipRect(rect, this.width, this.height)
    if (!r) return
    const before = g.getImageData(r.x, r.y, r.w, r.h)
    mutate()
    const after = g.getImageData(r.x, r.y, r.w, r.h)
    if (checkMask) {
      const outside = countOutsideInRegion(before.data, after.data, checkMask, r)
      if (outside > 0) {
        g.putImageData(before, r.x, r.y)
        throw new OutsideSelectionError(`Alteração cancelada: ${outside} pixels fora da seleção teriam mudado.`)
      }
    }
    if (sameData(before.data, after.data)) return
    this.push({ kind: 'pixels', label, layerId, rect: r, before, after })
    this.dirtyLayers.add(layerId)
    this.changed()
  }

  // ---------- camadas ----------
  private scratchCanvas: HTMLCanvasElement | null = null
  private scratch(): HTMLCanvasElement {
    if (!this.scratchCanvas || this.scratchCanvas.width !== this.width || this.scratchCanvas.height !== this.height) this.scratchCanvas = makeCanvas(this.width, this.height)
    return this.scratchCanvas
  }

  /** Pintando na máscara da camada ativa (pincel revela, borracha esconde). */
  editingMask = false

  /** Imagem que as ferramentas editam: a camada ou, no modo máscara, a máscara dela. */
  private targetId(l: DocLayer): string {
    return this.editingMask && l.mask ? l.mask.id : l.id
  }

  // ---------- máscaras de camada ----------
  /** Cria a máscara da camada ativa a partir da seleção (sem seleção: mostra tudo). */
  addLayerMask(): void {
    const l = this.requireEditableLayer()
    if (l.mask) throw new Error('A camada já tem máscara.')
    const id = newId()
    const c = makeCanvas(this.width, this.height)
    const g = ctx2d(c)
    if (this.selection) g.drawImage(this.selectionCanvas(), 0, 0)
    else {
      g.fillStyle = '#fff'
      g.fillRect(0, 0, this.width, this.height)
    }
    this.layers.set(id, c)
    this.dirtyLayers.add(id)
    this.editMeta('Criar máscara de camada', (m) => {
      const x = findLayer(m, l.id)!
      x.mask = { id, enabled: true }
    })
  }

  toggleLayerMask(): void {
    const l = this.activeLayer
    if (!l?.mask) return
    this.editMeta(l.mask.enabled ? 'Desligar máscara' : 'Ligar máscara', (m) => {
      const x = findLayer(m, l.id)!
      if (x.mask) x.mask.enabled = !x.mask.enabled
    })
  }

  /** Inverte a máscara (o que aparecia some e vice-versa). */
  invertLayerMask(): void {
    const l = this.requireEditableLayer()
    if (!l.mask) throw new Error('A camada não tem máscara.')
    const c = this.layers.get(l.mask.id)!
    this.commitPixels('Inverter máscara', l.mask.id, { x: 0, y: 0, w: this.width, h: this.height }, () => {
      const g = ctx2d(c)
      const img = g.getImageData(0, 0, this.width, this.height)
      for (let i = 3; i < img.data.length; i += 4) {
        img.data[i] = 255 - img.data[i]
        img.data[i - 3] = img.data[i - 2] = img.data[i - 1] = 255
      }
      g.putImageData(img, 0, 0)
    }, null)
  }

  /** Aplica a máscara na camada (os pixels escondidos são apagados) e remove a máscara. */
  applyLayerMask(): void {
    const l = this.requireEditableLayer()
    if (!l.mask) throw new Error('A camada não tem máscara.')
    const mask = this.layers.get(l.mask.id)!
    this.commitPixels('Aplicar máscara', l.id, { x: 0, y: 0, w: this.width, h: this.height }, () => {
      const g = ctx2d(this.layers.get(l.id)!)
      g.save()
      g.globalCompositeOperation = 'destination-in'
      g.drawImage(mask, 0, 0)
      g.restore()
    }, null)
    this.deleteLayerMask('Aplicar máscara')
  }

  deleteLayerMask(label = 'Apagar máscara'): void {
    const l = this.activeLayer
    if (!l?.mask) return
    this.editingMask = false
    this.editMeta(label, (m) => {
      const x = findLayer(m, l.id)!
      delete x.mask
    })
  }

  setEditingMask(on: boolean): void {
    if (on && !this.activeLayer?.mask) throw new Error('A camada ativa não tem máscara.')
    this.editingMask = on
    this.changed()
  }

  /** Coloca a camada ativa num grupo (pasta). Vazio = sem grupo. */
  setLayerGroup(id: string, group: string): void {
    this.editMeta(group ? `Agrupar em "${group}"` : 'Desagrupar', (m) => {
      const x = findLayer(m, id)
      if (!x) return
      if (group.trim()) x.group = group.trim().slice(0, 80)
      else delete x.group
    })
  }

  /** Mostra ou esconde todas as camadas de um grupo. */
  setGroupVisible(group: string, visible: boolean): void {
    this.editMeta(visible ? 'Mostrar grupo' : 'Ocultar grupo', (m) => {
      for (const map of m.maps) for (const x of map.layers) if (x.group === group) x.visible = visible
    })
  }

  private requireEditableLayer(): DocLayer {
    const l = this.activeLayer
    if (!l) throw new Error('Nenhuma camada ativa.')
    if (l.locked) throw new Error(`A camada "${l.name}" está travada.`)
    if (!l.visible) throw new Error(`A camada "${l.name}" está oculta. Mostre-a para editar.`)
    return l
  }

  addLayer(name?: string, canvas?: HTMLCanvasElement): string {
    const id = newId()
    this.layers.set(id, canvas ?? makeCanvas(this.width, this.height))
    this.dirtyLayers.add(id)
    this.editMeta('Nova camada', (m) => {
      const map = m.maps.find((x) => x.id === m.activeMapId)!
      const idx = map.layers.findIndex((l) => l.id === m.activeLayerId)
      map.layers.splice(idx + 1, 0, { id, name: name ?? `Camada ${map.layers.length + 1}`, visible: true, opacity: 1, blend: 'source-over', locked: false })
      m.activeLayerId = id
    })
    return id
  }

  duplicateLayer(): void {
    const l = this.activeLayer
    if (!l) return
    const c = makeCanvas(this.width, this.height)
    ctx2d(c).drawImage(this.layers.get(l.id)!, 0, 0)
    const id = this.addLayer(`${l.name} (cópia)`, c)
    this.editMeta('Duplicar camada', (m) => Object.assign(findLayer(m, id)!, { opacity: l.opacity, blend: l.blend }), false)
  }

  deleteLayer(id = this.activeLayer?.id): void {
    if (!id) return
    if (this.activeMap.layers.length <= 1) throw new Error('O mapa precisa de pelo menos uma camada.')
    // O canvas fica guardado para o "desfazer"; só some do arquivo ao salvar.
    this.editMeta('Apagar camada', (m) => {
      const map = m.maps.find((x) => x.id === m.activeMapId)!
      const idx = map.layers.findIndex((l) => l.id === id)
      map.layers.splice(idx, 1)
      if (m.activeLayerId === id) m.activeLayerId = map.layers[Math.max(0, idx - 1)].id
    })
  }

  moveLayer(id: string, dir: 1 | -1): void {
    this.editMeta(dir > 0 ? 'Subir camada' : 'Descer camada', (m) => {
      const map = m.maps.find((x) => x.id === m.activeMapId)!
      const i = map.layers.findIndex((l) => l.id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= map.layers.length) return
      ;[map.layers[i], map.layers[j]] = [map.layers[j], map.layers[i]]
    })
  }

  updateLayer(id: string, patch: Partial<Omit<DocLayer, 'id'>>, label = 'Propriedades da camada'): void {
    this.editMeta(label, (m) => Object.assign(findLayer(m, id)!, patch))
  }

  setActiveLayer(id: string): void {
    this.editMeta('', (m) => (m.activeLayerId = id), false)
  }

  /** Junta a camada ativa com a de baixo. */
  mergeDown(): void {
    const map = this.activeMap
    const i = map.layers.findIndex((l) => l.id === this.meta.activeLayerId)
    if (i <= 0) throw new Error('Não há camada abaixo para juntar.')
    const top = map.layers[i]
    const below = map.layers[i - 1]
    if (below.locked) throw new Error(`A camada "${below.name}" está travada.`)
    const canvas = this.layers.get(below.id)!
    this.commitPixels('Juntar camadas', below.id, { x: 0, y: 0, w: this.width, h: this.height }, () => {
      const g = ctx2d(canvas)
      g.save()
      g.globalAlpha = top.visible ? top.opacity : 0
      g.globalCompositeOperation = top.blend
      g.drawImage(this.layers.get(top.id)!, 0, 0)
      g.restore()
    }, null)
    this.deleteLayer(top.id)
  }

  // ---------- mapas ----------
  addMap(mapId: string): void {
    if (this.meta.maps.some((m) => m.id === mapId)) {
      this.switchMap(mapId)
      return
    }
    const id = newId()
    const c = makeCanvas(this.width, this.height)
    // Valores neutros de cada mapa: normal "reto", rugosidade média, metalicidade zero.
    // Alpha do padrão começa branco (255 = "sem efeito" na durabilidade, segundo o guia oficial).
    const fill =
      mapId === 'TextureNormal'
        ? 'rgb(128,128,255)'
        : mapId === 'TexturePaintRoughness'
          ? 'rgb(153,153,153)'
          : mapId === 'TexturePattern'
            ? 'rgb(128,128,128)'
            : mapId === 'PatternAlpha'
              ? 'rgb(255,255,255)'
              : 'rgb(0,0,0)'
    const g = ctx2d(c)
    g.fillStyle = fill
    g.fillRect(0, 0, this.width, this.height)
    this.layers.set(id, c)
    this.dirtyLayers.add(id)
    this.editMeta(`Novo mapa: ${MAP_LABELS[mapId] ?? mapId}`, (m) => {
      m.maps.push({ id: mapId, label: MAP_LABELS[mapId] ?? mapId, layers: [{ id, name: 'Base', visible: true, opacity: 1, blend: 'source-over', locked: false }] })
      m.activeMapId = mapId
      m.activeLayerId = id
    })
  }

  switchMap(mapId: string): void {
    this.editMeta(
      '',
      (m) => {
        m.activeMapId = mapId
        m.activeLayerId = m.maps.find((x) => x.id === mapId)!.layers.at(-1)!.id
      },
      false
    )
  }

  // ---------- pintura ----------
  /** Aplica uma pincelada (desenhada em `stroke`) na camada ativa, respeitando a seleção. */
  commitStroke(stroke: HTMLCanvasElement, bounds: Rect, opacity: number, erase: boolean): void {
    const l = this.requireEditableLayer()
    const masked = this.maskedCopy(stroke)
    const tid = this.targetId(l)
    this.commitPixels(erase ? (tid !== l.id ? 'Borracha na máscara' : 'Borracha') : tid !== l.id ? 'Pincel na máscara' : 'Pincel', tid, bounds, () => {
      const g = ctx2d(this.layers.get(tid)!)
      g.save()
      g.globalAlpha = opacity
      g.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
      g.drawImage(masked, 0, 0)
      g.restore()
    }, this.selection)
  }

  /**
   * Cola uma imagem do tamanho do documento na camada ativa, só dentro da seleção (ex.: resultado do
   * retoque por IA). Mesma conferência pixel a pixel: se algo fora da seleção mudar, é cancelado.
   */
  commitPatch(label: string, patch: HTMLCanvasElement, opacity = 1, bounds?: Rect): void {
    const l = this.requireEditableLayer()
    const mask = this.selection ?? Mask.full(this.width, this.height)
    const sel = mask.bounds()
    if (!sel) throw new Error('A seleção está vazia.')
    const r = bounds ? clipRect(intersectRect(sel, bounds), this.width, this.height) : sel
    if (!r) return
    const masked = this.maskedCopy(patch)
    const tid = this.targetId(l)
    this.commitPixels(label, tid, r, () => {
      const g = ctx2d(this.layers.get(tid)!)
      g.save()
      g.globalAlpha = opacity
      g.globalCompositeOperation = 'source-over'
      g.drawImage(masked, 0, 0)
      g.restore()
    }, mask)
  }

  /**
   * Pinta uma peça inteira (a máscara dela no mapa) com uma cor só, na camada ativa. Ignora a seleção
   * atual: a própria máscara (alargada 2 px para não sobrar fio da cor antiga na emenda) é o limite.
   */
  /** Pinta a máscara com uma cor, ou com uma cor por pixel (`color(x, y)` → [r, g, b]: textura de material). */
  fillMask(label: string, mask: Mask, color: string | ((x: number, y: number) => ArrayLike<number>), mapId?: string): void {
    let l = this.requireEditableLayer()
    if (mapId && mapId !== this.meta.activeMapId) {
      // outro mapa (metalicidade, rugosidade): a camada de cima dele que dá para editar
      const map = this.meta.maps.find((m) => m.id === mapId)
      const top = map ? [...map.layers].reverse().find((x) => x.visible && !x.locked) : undefined
      if (!top) return
      l = top
    }
    const W = this.width
    const H = this.height
    const grown = new Uint8Array(mask.data)
    for (let pass = 0; pass < 2; pass++) {
      const src = grown.slice()
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x
          if (src[i]) continue
          if ((x > 0 && src[i - 1]) || (x < W - 1 && src[i + 1]) || (y > 0 && src[i - W]) || (y < H - 1 && src[i + W])) grown[i] = 255
        }
    }
    const m = new Mask(W, H)
    m.data.set(grown)
    const r = m.bounds()
    if (!r) throw new Error('Essa peça não tem área no mapa.')
    const n = typeof color === 'string' ? parseInt(color.replace('#', ''), 16) : 0
    const c = makeCanvas(W, H)
    const img = new ImageData(W, H)
    for (let i = 0; i < grown.length; i++) {
      if (!grown[i]) continue
      if (typeof color === 'string') {
        img.data[i * 4] = (n >> 16) & 255
        img.data[i * 4 + 1] = (n >> 8) & 255
        img.data[i * 4 + 2] = n & 255
      } else {
        const px = color(i % W, (i / W) | 0)
        img.data[i * 4] = px[0]
        img.data[i * 4 + 1] = px[1]
        img.data[i * 4 + 2] = px[2]
      }
      img.data[i * 4 + 3] = 255
    }
    ctx2d(c).putImageData(img, 0, 0)
    const tid = mapId && mapId !== this.meta.activeMapId ? l.id : this.targetId(l)
    this.commitPixels(label, tid, r, () => ctx2d(this.layers.get(tid)!).drawImage(c, 0, 0), m)
    if (mapId) this.dirtyLayers.add(tid)
  }

  /**
   * As cores de metal que já estão na arma (onde o mapa de metalicidade marca metal): as mais usadas,
   * para a pessoa pintar outra peça com o mesmo metal. Vazio se a skin não tem mapa de metal.
   */
  metalColors(max = 4): string[] {
    const mm = this.meta.maps.find((m) => m.id === 'TexturePaintMetalness')
    if (!mm) return []
    const metal = this.flatten('TexturePaintMetalness').data
    const col = this.flatten('TexturePattern').data
    const count = new Map<string, number>()
    for (let i = 0; i < metal.length; i += 4 * 7) {
      if (metal[i] < 150) continue
      const q = (v: number) => Math.min(255, Math.round(v / 24) * 24)
      const key = '#' + [q(col[i]), q(col[i + 1]), q(col[i + 2])].map((v) => v.toString(16).padStart(2, '0')).join('')
      count.set(key, (count.get(key) ?? 0) + 1)
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([k]) => k)
  }

  /**
   * Transforma a camada ativa (mover, escala, rotação, inclinação, espelhar). Com seleção, só o
   * conteúdo selecionado é transformado e o resultado só aparece dentro da seleção — fora dela nada
   * muda (conferido pixel a pixel, como no Retoque). `quad` (opcional) distorce em perspectiva:
   * os 4 cantos da camada vão para os 4 pontos dados (sup. esq., sup. dir., inf. dir., inf. esq.).
   */
  transformLayer(label: string, m: DOMMatrix, quad?: [number, number][]): void {
    const l = this.requireEditableLayer()
    const src = this.layers.get(l.id)!
    const W = this.width
    const H = this.height
    const content = this.selection ? this.maskedCopy(src) : src
    const out = makeCanvas(W, H)
    const og = ctx2d(out)
    if (quad) drawQuad(og, content, quad)
    else {
      og.setTransform(m)
      og.imageSmoothingQuality = 'high'
      og.drawImage(content, 0, 0)
      og.setTransform(1, 0, 0, 1, 0, 0)
    }
    const mask = this.selection
    if (!mask) {
      this.commitPixels(label, l.id, { x: 0, y: 0, w: W, h: H }, () => {
        const g = ctx2d(src)
        g.clearRect(0, 0, W, H)
        g.drawImage(out, 0, 0)
      }, null)
      return
    }
    const r = mask.bounds()
    if (!r) throw new Error('A seleção está vazia.')
    const inside = this.maskedCopy(out)
    this.commitPixels(label, l.id, r, () => {
      const g = ctx2d(src)
      // apaga o conteúdo selecionado e coloca o transformado, tudo restrito à seleção
      g.save()
      g.globalCompositeOperation = 'destination-out'
      g.drawImage(this.selectionCanvas(), 0, 0)
      g.restore()
      g.drawImage(inside, 0, 0)
    }, mask)
  }

  /**
   * Muda o tamanho do documento: "scale" redimensiona tudo; "crop" recorta para o retângulo dado.
   * Vale para todas as camadas e máscaras; alfinetes, guias e seleções salvas acompanham. O histórico
   * de desfazer é zerado (a página guarda uma versão do projeto antes, para poder voltar).
   */
  resizeDocument(mode: 'scale' | 'crop', w: number, h: number, rect?: Rect): void {
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 16 || w > 8192 || h > 8192) throw new Error('Tamanho inválido.')
    const r = mode === 'crop' ? (rect ?? { x: 0, y: 0, w, h }) : { x: 0, y: 0, w: this.width, h: this.height }
    const kx = mode === 'scale' ? w / this.width : 1
    const ky = mode === 'scale' ? h / this.height : 1
    for (const [id, c] of this.layers) {
      const n = makeCanvas(w, h)
      const g = ctx2d(n)
      g.imageSmoothingQuality = 'high'
      if (mode === 'scale') g.drawImage(c, 0, 0, w, h)
      else g.drawImage(c, r.x, r.y, r.w, r.h, 0, 0, w, h)
      this.layers.set(id, n)
      this.dirtyLayers.add(id)
    }
    const map = (x: number, y: number) => (mode === 'scale' ? { x: x * kx, y: y * ky } : { x: x - r.x, y: y - r.y })
    this.meta.width = w
    this.meta.height = h
    this.meta.pins = this.meta.pins.map((p) => ({ ...p, ...map(p.x, p.y) })).filter((p) => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h)
    this.meta.guides = (this.meta.guides ?? []).map((gd) => ({ axis: gd.axis, pos: gd.axis === 'x' ? map(gd.pos, 0).x : map(0, gd.pos).y })).filter((gd) => gd.pos >= 0 && gd.pos <= (gd.axis === 'x' ? w : h))
    this.meta.selections = [] // seleções salvas são do tamanho antigo
    this.selection = null
    this.selCanvasCache = null
    this.undoStack = []
    this.redoStack = []
    this.metaDirty = true
    this.changed()
  }

  /** Imagem de uma camada (só leitura: para prévias). */
  layerCanvas(id: string): HTMLCanvasElement | undefined {
    return this.layers.get(id)
  }

  /** Retângulo dos pixels não transparentes da camada ativa (null = camada vazia). */
  layerContentBounds(): Rect | null {
    const l = this.activeLayer
    if (!l) return null
    const d = ctx2d(this.layers.get(l.id)!).getImageData(0, 0, this.width, this.height).data
    let x0 = this.width
    let y0 = this.height
    let x1 = -1
    let y1 = -1
    for (let y = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++)
        if (d[(y * this.width + x) * 4 + 3] > 0) {
          if (x < x0) x0 = x
          if (x > x1) x1 = x
          if (y < y0) y0 = y
          if (y > y1) y1 = y
        }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
  }

  // ---------- guias ----------
  addGuide(axis: 'x' | 'y', pos: number): void {
    const p = Math.round(Math.max(0, Math.min(axis === 'x' ? this.width : this.height, pos)))
    this.editMeta('Nova guia', (m) => (m.guides = [...(m.guides ?? []), { axis, pos: p }]))
  }

  moveGuide(index: number, pos: number): void {
    this.editMeta('Mover guia', (m) => {
      const g = m.guides?.[index]
      if (g) g.pos = Math.round(Math.max(0, Math.min(g.axis === 'x' ? this.width : this.height, pos)))
    }, true, `guide:${index}`)
  }

  removeGuide(index: number): void {
    this.editMeta('Apagar guia', (m) => (m.guides = (m.guides ?? []).filter((_, i) => i !== index)))
  }

  /** Cópia do canvas recortada pela seleção (sem seleção = tudo). */
  maskedCopy(src: HTMLCanvasElement): HTMLCanvasElement {
    if (!this.selection) return src
    const out = makeCanvas(this.width, this.height)
    const g = ctx2d(out)
    g.drawImage(src, 0, 0)
    g.globalCompositeOperation = 'destination-in'
    g.drawImage(this.selectionCanvas(), 0, 0)
    return out
  }

  private selCanvasCache: { mask: Mask; canvas: HTMLCanvasElement } | null = null
  /** A seleção como imagem (alpha = valor da máscara). */
  selectionCanvas(): HTMLCanvasElement {
    if (this.selCanvasCache && this.selCanvasCache.mask === this.selection) return this.selCanvasCache.canvas
    const c = makeCanvas(this.width, this.height)
    if (this.selection) {
      const img = new ImageData(this.width, this.height)
      const m = this.selection.data
      for (let i = 0; i < m.length; i++) img.data[i * 4 + 3] = m[i]
      ctx2d(c).putImageData(img, 0, 0)
    }
    this.selCanvasCache = { mask: this.selection!, canvas: c }
    return c
  }

  /** Aplica um ajuste (Retoque) dentro da seleção, só nos canais escolhidos. */
  adjust(label: string, adj: Adjustment, channels?: Channel[]): void {
    const l = this.requireEditableLayer()
    const mask = this.selection ?? Mask.full(this.width, this.height)
    const r = mask.bounds()
    if (!r) throw new Error('A seleção está vazia.')
    const g = ctx2d(this.layers.get(l.id)!)
    this.commitPixels(label, l.id, r, () => {
      const img = g.getImageData(0, 0, this.width, this.height)
      applyAdjustment(img.data, this.width, this.height, mask, adj, channels)
      g.putImageData(img, 0, 0, r.x, r.y, r.w, r.h)
    }, mask)
  }

  /** Camada visível de cima para baixo que tem tinta no ponto (x, y) do mapa ativo. */
  layerAt(x: number, y: number): DocLayer | undefined {
    const px = Math.floor(x)
    const py = Math.floor(y)
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return undefined
    const list = [...this.activeMap.layers].reverse()
    for (const l of list) {
      if (!l.visible) continue
      const c = this.layers.get(l.id)
      if (!c) continue
      const a = ctx2d(c).getImageData(px, py, 1, 1).data[3]
      if (a > 16) return l
    }
    return undefined
  }

  /** Seleciona a mancha da mesma cor (como a imagem aparece) em volta do ponto. */
  selectSameColor(x: number, y: number, tolerance = 40): void {
    const img = this.flatten()
    this.setSelection(magicWandMask(img.data, this.width, this.height, x, y, tolerance, true))
  }

  // ---------- seleção ----------
  setSelection(mask: Mask | null, op: SelectionOp = 'replace'): void {
    if (!mask) this.selection = null
    else if (op === 'replace') this.selection = mask
    else if (!this.selection) this.selection = op === 'add' ? mask : null
    else this.selection = this.selection.clone().combine(mask, op)
    if (this.selection?.isEmpty()) this.selection = null
    this.changed()
  }

  invertSelection(): void {
    this.selection = this.selection ? this.selection.clone().invert() : null
    if (this.selection?.isEmpty()) this.selection = null
    this.changed()
  }

  selectAll(): void {
    this.selection = Mask.full(this.width, this.height)
    this.changed()
  }

  saveSelection(name: string): void {
    if (!this.selection) throw new Error('Não há seleção para salvar.')
    const rle = maskToRle(this.selection)
    this.editMeta('Salvar seleção', (m) => m.selections.push({ id: newId(), name: name.trim() || `Seleção ${m.selections.length + 1}`, width: this.width, height: this.height, rle }))
  }

  loadSelection(id: string, op: SelectionOp = 'replace'): void {
    const s = this.meta.selections.find((x) => x.id === id)
    if (!s) throw new Error('Seleção salva não encontrada.')
    this.setSelection(maskFromRle(s.width, s.height, s.rle), op)
  }

  deleteSelection(id: string): void {
    this.editMeta('Apagar seleção salva', (m) => (m.selections = m.selections.filter((s) => s.id !== id)))
  }

  /** Imagem do contorno da seleção (para a camada de sobreposição da tela). */
  selectionOverlay(): ImageData | null {
    if (!this.selection) return null
    const edge = edgeMask(this.selection)
    const img = new ImageData(this.width, this.height)
    for (let i = 0; i < edge.data.length; i++) {
      if (!edge.data[i]) continue
      const x = i % this.width
      const y = (i - x) / this.width
      const on = ((x + y) >> 2) % 2 === 0
      const o = i * 4
      img.data[o] = img.data[o + 1] = img.data[o + 2] = on ? 255 : 0
      img.data[o + 3] = 255
    }
    return img
  }

  /** Corpo do modelo 3D usado na prévia ("hd" ou "legacy"). */
  setModelBody(name: string): void {
    this.editMeta('Trocar modelo 3D', (m) => (m.modelBody = name))
  }

  // ---------- acabamento ----------
  /** Altera a configuração de acabamento (parâmetros, semente, desgaste de prévia). */
  setFinish(label: string, fn: (f: FinishSettings) => void, coalesceKey?: string): void {
    const style = this.finishStyle
    if (!style) throw new Error('O estilo do projeto não foi encontrado na ferramenta instalada.')
    this.editMeta(
      label,
      (m) => {
        if (!m.finish || m.finish.style !== style) m.finish = defaultSettings(style)
        fn(m.finish)
      },
      true,
      coalesceKey
    )
  }

  /** Template oficial do estilo do projeto (definido pela página do Ateliê). */
  finishStyle: string | null = null

  saveFinishVariant(name: string): void {
    const style = this.finishStyle
    if (!style) throw new Error('O estilo do projeto não foi encontrado na ferramenta instalada.')
    this.editMeta('Salvar variação', (m) => {
      const settings = m.finish && m.finish.style === style ? m.finish : defaultSettings(style)
      m.finishVariants = [...(m.finishVariants ?? []), { id: newId(), name: name.trim() || `Variação ${(m.finishVariants?.length ?? 0) + 1}`, settings: JSON.parse(JSON.stringify(settings)), createdAt: new Date().toISOString() }]
    })
  }

  applyFinishVariant(id: string): void {
    const v = this.meta.finishVariants?.find((x) => x.id === id)
    if (!v) throw new Error('Variação não encontrada.')
    this.editMeta(`Usar variação "${v.name}"`, (m) => (m.finish = JSON.parse(JSON.stringify(v.settings))))
  }

  deleteFinishVariant(id: string): void {
    this.editMeta('Apagar variação', (m) => (m.finishVariants = (m.finishVariants ?? []).filter((x) => x.id !== id)))
  }

  // ---------- alfinetes ----------
  addPin(x: number, y: number): string {
    const id = newId()
    this.editMeta('Novo alfinete', (m) => m.pins.push({ id, mapId: m.activeMapId, x: Math.round(x), y: Math.round(y), text: '', resolved: false, createdAt: new Date().toISOString() }))
    return id
  }
  updatePin(id: string, patch: Partial<Pick<Pin, 'text' | 'resolved'>>): void {
    this.editMeta('Editar alfinete', (m) => Object.assign(m.pins.find((p) => p.id === id)!, patch))
  }
  deletePin(id: string): void {
    this.editMeta('Apagar alfinete', (m) => (m.pins = m.pins.filter((p) => p.id !== id)))
  }

  // ---------- importar / exportar ----------
  /**
   * PSD em camadas: cada camada do PSD vira uma camada no mapa ativo, com nome, opacidade,
   * visibilidade e modo de mesclagem. Se o PSD tiver outro tamanho, é ajustado ao documento.
   */
  importPsd(bytes: Uint8Array): { imported: number; skipped: string[] } {
    const psd = parsePsd(bytes)
    const kx = this.width / psd.width
    const ky = this.height / psd.height
    let n = 0
    for (const l of psd.layers) {
      const src = makeCanvas(l.width, l.height)
      ctx2d(src).putImageData(new ImageData(new Uint8ClampedArray(l.rgba), l.width, l.height), 0, 0)
      const c = makeCanvas(this.width, this.height)
      const g = ctx2d(c)
      g.imageSmoothingQuality = 'high'
      g.drawImage(src, l.left * kx, l.top * ky, l.width * kx, l.height * ky)
      // "Pasta / Subpasta / Camada": a pasta vira o grupo da camada
      const parts = l.name.split(' / ')
      const name = parts.pop()!.slice(0, 80)
      const id = this.addLayer(name, c)
      this.updateLayer(id, { opacity: l.opacity, visible: l.visible, blend: l.blend, ...(parts.length ? { group: parts.join(' / ').slice(0, 80) } : {}) }, 'Importar PSD')
      n++
    }
    return { imported: n, skipped: psd.skipped }
  }

  async importImage(name: string, bytes: Uint8Array): Promise<{ alphaSplit: boolean }> {
    let source: CanvasImageSource
    let w: number
    let h: number
    let alphaSource: HTMLCanvasElement | null = null
    if (/\.tga$/i.test(name)) {
      const img = decodeTga(bytes)
      let hasAlpha = false
      for (let i = 3; i < img.data.length; i += 4)
        if (img.data[i] !== 255) {
          hasAlpha = true
          break
        }
      if (hasAlpha && this.meta.activeMapId === 'TexturePattern') {
        // Separa o alpha (dado) da cor, para não perder a cor onde o alpha é 0.
        const a = new ImageData(img.width, img.height)
        for (let i = 0; i < img.data.length; i += 4) {
          a.data[i] = a.data[i + 1] = a.data[i + 2] = img.data[i + 3]
          a.data[i + 3] = 255
          img.data[i + 3] = 255
        }
        alphaSource = makeCanvas(img.width, img.height)
        ctx2d(alphaSource).putImageData(a, 0, 0)
      }
      const c = makeCanvas(img.width, img.height)
      ctx2d(c).putImageData(new ImageData(img.data as ImageDataArray, img.width, img.height), 0, 0)
      ;[source, w, h] = [c, img.width, img.height]
    } else {
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart]))
      ;[source, w, h] = [bmp, bmp.width, bmp.height]
    }
    // Encaixa no documento mantendo a proporção (sem esticar).
    const scale = Math.min(1, this.width / w, this.height / h)
    const dw = Math.round(w * scale)
    const dh = Math.round(h * scale)
    const fit = (src: CanvasImageSource) => {
      const c = makeCanvas(this.width, this.height)
      const g = ctx2d(c)
      g.imageSmoothingQuality = 'high'
      g.drawImage(src, Math.round((this.width - dw) / 2), Math.round((this.height - dh) / 2), dw, dh)
      return c
    }
    const layerName = name.replace(/\.[^.]+$/, '')
    const colorCanvas = fit(source)
    if ('close' in source) (source as ImageBitmap).close()
    this.addLayer(layerName, colorCanvas)
    if (alphaSource) {
      const colorMap = this.meta.activeMapId
      this.addMap('PatternAlpha')
      this.addLayer(`${layerName} (alpha)`, fit(alphaSource))
      this.switchMap(colorMap)
    }
    return { alphaSplit: !!alphaSource }
  }

  /**
   * Máscara "sem pintura" oficial da arma, quando o estilo pinta essas peças (Custom Paint Job e Gunsmith).
   * Promessa: quem exporta para o jogo espera ela carregar, senão o cano da AWP sairia com a cor de fábrica.
   */
  noPaint: Promise<Raster | null> = Promise.resolve(null)
  private noPaintMask: Raster | null = null
  setNoPaint(p: Promise<Raster | null>): void {
    this.noPaintMask = null
    this.noPaint = p.catch(() => null).then((r) => (this.noPaintMask = r))
  }

  /**
   * TGA do mapa. Para o TexturePattern, o alpha vem do mapa "Alpha do padrão" (se existir), baixado nas
   * peças "sem pintura" para o jogo pintar (ver noPaint.ts); 32 bits quando há alpha, 24 bits quando não há.
   */
  exportTga(mapId = this.meta.activeMapId): { bytes: Uint8Array; withAlpha: boolean } {
    const exportId = mapId === 'PatternAlpha' ? 'TexturePattern' : mapId
    const img = this.flatten(exportId)
    const alphaMap = exportId === 'TexturePattern' && this.meta.maps.some((m) => m.id === 'PatternAlpha') ? this.flatten('PatternAlpha') : null
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = alphaMap ? alphaMap.data[i - 3] : 255
    const lowered = exportId === 'TexturePattern' && this.noPaintMask ? paintNoPaintParts(img.data, img.width, img.height, this.noPaintMask, 3) : 0
    const withAlpha = !!alphaMap || lowered > 0
    return { bytes: encodeTga({ width: img.width, height: img.height, data: img.data }, withAlpha), withAlpha }
  }

  async exportPng(mapId = this.meta.activeMapId): Promise<Uint8Array> {
    const c = makeCanvas(this.width, this.height)
    this.composite(c, 'rgba', this.meta.maps.find((m) => m.id === mapId))
    return canvasToPng(c)
  }

  // ---------- salvar ----------
  async takeChanges(): Promise<{ meta: DocMeta; changedLayers: Record<string, Uint8Array> }> {
    const ids = new Set(allLayerIds(this.meta))
    const changedLayers: Record<string, Uint8Array> = {}
    const taken = [...this.dirtyLayers].filter((id) => ids.has(id))
    for (const id of taken) changedLayers[id] = await canvasToPng(this.layers.get(id)!)
    return { meta: JSON.parse(JSON.stringify(this.meta)), changedLayers }
  }

  markSaved(savedMeta: DocMeta, savedLayers: string[]): void {
    for (const id of savedLayers) this.dirtyLayers.delete(id)
    // Camadas que não existem mais no documento não precisam ser salvas.
    const ids = new Set(allLayerIds(this.meta))
    for (const id of this.dirtyLayers) if (!ids.has(id)) this.dirtyLayers.delete(id)
    if (JSON.stringify(savedMeta) === JSON.stringify(this.meta)) this.metaDirty = false
    this.changed()
  }

  regionOf(layerId: string, r: Rect): Uint8ClampedArray {
    const img = ctx2d(this.layers.get(layerId)!).getImageData(0, 0, this.width, this.height)
    return copyRegion(img.data, this.width, r)
  }
}

function findLayer(m: DocMeta, id: string): DocLayer | undefined {
  for (const map of m.maps) {
    const l = map.layers.find((x) => x.id === id)
    if (l) return l
  }
  return undefined
}

function clipRect(r: Rect, w: number, h: number): Rect | null {
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const x1 = Math.min(w, Math.ceil(r.x + r.w))
  const y1 = Math.min(h, Math.ceil(r.y + r.h))
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}

function sameData(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function countOutsideInRegion(before: Uint8ClampedArray, after: Uint8ClampedArray, mask: Mask, r: Rect): number {
  let n = 0
  for (let y = 0; y < r.h; y++)
    for (let x = 0; x < r.w; x++) {
      if (mask.data[(r.y + y) * mask.width + r.x + x] !== 0) continue
      const o = (y * r.w + x) * 4
      if (before[o] !== after[o] || before[o + 1] !== after[o + 1] || before[o + 2] !== after[o + 2] || before[o + 3] !== after[o + 3]) n++
    }
  return n
}

export function canvasToPng(c: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    c.toBlob(async (b) => {
      if (!b) return reject(new Error('Falha ao gerar PNG.'))
      resolve(new Uint8Array(await b.arrayBuffer()))
    }, 'image/png')
  )
}

export const BLEND_MODES: BlendMode[] = ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'hue', 'saturation', 'color', 'luminosity']
