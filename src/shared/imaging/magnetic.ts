// Laço magnético ("livewire"): entre dois pontos clicados, o contorno segue o caminho mais barato,
// e andar sobre bordas da imagem (onde a cor muda bruscamente) custa pouco. Assim o laço "gruda"
// nas bordas. Função pura (sem DOM), testada no Node.

export interface EdgeMap {
  width: number
  height: number
  /** Custo por pixel (0 = borda forte … 1 = área lisa). */
  cost: Float32Array
}

/** Mapa de custo a partir da imagem RGBA (gradiente de Sobel da luminosidade). */
export function edgeCostMap(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): EdgeMap {
  const L = new Float32Array(width * height)
  for (let i = 0; i < L.length; i++) L[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255
  const g = new Float32Array(width * height)
  let max = 1e-6
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const gx = L[i - width + 1] + 2 * L[i + 1] + L[i + width + 1] - L[i - width - 1] - 2 * L[i - 1] - L[i + width - 1]
      const gy = L[i + width - 1] + 2 * L[i + width] + L[i + width + 1] - L[i - width - 1] - 2 * L[i - width] - L[i - width + 1]
      const m = Math.hypot(gx, gy)
      g[i] = m
      if (m > max) max = m
    }
  const cost = new Float32Array(width * height)
  for (let i = 0; i < cost.length; i++) cost[i] = 1 - g[i] / max
  return { width, height, cost }
}

/** Fila de prioridade (heap binário) de índices com custo. */
class Heap {
  private ids: number[] = []
  private keys: number[] = []
  get size() {
    return this.ids.length
  }
  push(id: number, key: number): void {
    const ids = this.ids
    const keys = this.keys
    let i = ids.length
    ids.push(id)
    keys.push(key)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (keys[p] <= key) break
      ids[i] = ids[p]
      keys[i] = keys[p]
      i = p
    }
    ids[i] = id
    keys[i] = key
  }
  pop(): number {
    const ids = this.ids
    const keys = this.keys
    const top = ids[0]
    const lastId = ids.pop()!
    const lastKey = keys.pop()!
    if (ids.length) {
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        if (l >= ids.length) break
        const r = l + 1
        const c = r < ids.length && keys[r] < keys[l] ? r : l
        if (keys[c] >= lastKey) break
        ids[i] = ids[c]
        keys[i] = keys[c]
        i = c
      }
      ids[i] = lastId
      keys[i] = lastKey
    }
    return top
  }
}

/**
 * Caminho mais barato de `a` até `b` (Dijkstra, 8 vizinhos), procurando só numa janela em volta dos
 * dois pontos (margem em pixels) para ser rápido. Devolve a lista de pontos, de `a` até `b`.
 */
export function livewire(map: EdgeMap, a: { x: number; y: number }, b: { x: number; y: number }, margin = 40): { x: number; y: number }[] {
  const { width: W, height: H, cost } = map
  const ax = Math.max(0, Math.min(W - 1, Math.round(a.x)))
  const ay = Math.max(0, Math.min(H - 1, Math.round(a.y)))
  const bx = Math.max(0, Math.min(W - 1, Math.round(b.x)))
  const by = Math.max(0, Math.min(H - 1, Math.round(b.y)))
  const x0 = Math.max(0, Math.min(ax, bx) - margin)
  const y0 = Math.max(0, Math.min(ay, by) - margin)
  const x1 = Math.min(W - 1, Math.max(ax, bx) + margin)
  const y1 = Math.min(H - 1, Math.max(ay, by) + margin)
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  const dist = new Float32Array(w * h).fill(Infinity)
  const prev = new Int32Array(w * h).fill(-1)
  const local = (x: number, y: number) => (y - y0) * w + (x - x0)
  const start = local(ax, ay)
  const goal = local(bx, by)
  dist[start] = 0
  const heap = new Heap()
  heap.push(start, 0)
  // custo mínimo por passo (0.02) evita atalhos de custo zero que serpenteiam
  const D = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, -1, Math.SQRT2]
  ]
  const done = new Uint8Array(w * h)
  while (heap.size) {
    const u = heap.pop()
    if (done[u]) continue
    done[u] = 1
    if (u === goal) break
    const ux = (u % w) + x0
    const uy = Math.floor(u / w) + y0
    for (const [dx, dy, len] of D) {
      const vx = ux + dx
      const vy = uy + dy
      if (vx < x0 || vy < y0 || vx > x1 || vy > y1) continue
      const v = local(vx, vy)
      if (done[v]) continue
      const nd = dist[u] + len * (0.02 + cost[vy * W + vx])
      if (nd < dist[v]) {
        dist[v] = nd
        prev[v] = u
        heap.push(v, nd)
      }
    }
  }
  const path: { x: number; y: number }[] = []
  for (let c = goal; c !== -1; c = prev[c]) path.push({ x: (c % w) + x0 + 0.5, y: Math.floor(c / w) + y0 + 0.5 })
  return path.reverse()
}
