// Ilhas UV e seleções vindas do modelo 3D (selecionar ilha, ilhas vizinhas na emenda, pincel 3D).
// Funções puras, sem DOM: usadas pela interface e pelos testes.

import { Mask } from '../imaging/mask'
import type { ModelBody } from './glb'

export interface UvIslands {
  /** Triângulos de pintura (3 índices por triângulo). */
  tris: Uint32Array
  /** Ilha de cada triângulo. */
  triIsland: Int32Array
  count: number
  /** Retângulo de cada ilha no UV: [minU, minV, maxU, maxV] * count. */
  bounds: Float32Array
}

const Q = 1e5 // precisão para juntar vértices repetidos (1/100.000 do UV ou do metro)

function find(parent: Int32Array, i: number): number {
  while (parent[i] !== i) {
    parent[i] = parent[parent[i]]
    i = parent[i]
  }
  return i
}

/**
 * Agrupa os triângulos em ilhas: triângulos ligados por vértices com o mesmo UV e a mesma posição 3D.
 * (Vértices duplicados só por causa de normais diferentes continuam na mesma ilha; cascas sobrepostas no UV, não.)
 */
export function buildIslands(body: ModelBody, tris: Uint32Array): UvIslands {
  const { uvs, positions } = body
  const vcount = positions.length / 3
  const weld = new Int32Array(vcount)
  const keys = new Map<string, number>()
  for (let v = 0; v < vcount; v++) {
    const k = `${Math.round(uvs[v * 2] * Q)},${Math.round(uvs[v * 2 + 1] * Q)},${Math.round(positions[v * 3] * Q)},${Math.round(positions[v * 3 + 1] * Q)},${Math.round(positions[v * 3 + 2] * Q)}`
    const found = keys.get(k)
    if (found === undefined) {
      keys.set(k, v)
      weld[v] = v
    } else weld[v] = found
  }
  const parent = Int32Array.from({ length: vcount }, (_, i) => i)
  const triCount = tris.length / 3
  for (let t = 0; t < triCount; t++) {
    const a = find(parent, weld[tris[t * 3]])
    const b = find(parent, weld[tris[t * 3 + 1]])
    const c = find(parent, weld[tris[t * 3 + 2]])
    parent[b] = a
    parent[find(parent, c)] = a
  }
  const triIsland = new Int32Array(triCount)
  const ids = new Map<number, number>()
  for (let t = 0; t < triCount; t++) {
    const root = find(parent, weld[tris[t * 3]])
    let id = ids.get(root)
    if (id === undefined) {
      id = ids.size
      ids.set(root, id)
    }
    triIsland[t] = id
  }
  const count = ids.size
  const bounds = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) bounds.set([Infinity, Infinity, -Infinity, -Infinity], i * 4)
  for (let t = 0; t < triCount; t++) {
    const o = triIsland[t] * 4
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k]
      const u = uvs[v * 2]
      const w = uvs[v * 2 + 1]
      if (u < bounds[o]) bounds[o] = u
      if (w < bounds[o + 1]) bounds[o + 1] = w
      if (u > bounds[o + 2]) bounds[o + 2] = u
      if (w > bounds[o + 3]) bounds[o + 3] = w
    }
  }
  return { tris, triIsland, count, bounds }
}

/** Ilha que contém o ponto (u, v) do UV, ou -1. */
export function islandAt(body: ModelBody, islands: UvIslands, u: number, v: number): number {
  const { uvs } = body
  const { tris, triIsland, bounds } = islands
  for (let t = 0; t < triIsland.length; t++) {
    const o = triIsland[t] * 4
    if (u < bounds[o] || v < bounds[o + 1] || u > bounds[o + 2] || v > bounds[o + 3]) continue
    const a = tris[t * 3] * 2
    const b = tris[t * 3 + 1] * 2
    const c = tris[t * 3 + 2] * 2
    if (pointInTri(u, v, uvs[a], uvs[a + 1], uvs[b], uvs[b + 1], uvs[c], uvs[c + 1])) return triIsland[t]
  }
  return -1
}

function pointInTri(px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by)
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy)
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay)
  const neg = d1 < 0 || d2 < 0 || d3 < 0
  const pos = d1 > 0 || d2 > 0 || d3 > 0
  return !(neg && pos)
}

/**
 * Desenha triângulos do UV numa máscara do tamanho da textura (pixel coberto se o centro está dentro).
 * `value(t, l0, l1, l2, pixel)` recebe o triângulo, as coordenadas baricêntricas e o índice do pixel;
 * permite valores parciais (pincel 3D). Padrão: 255.
 */
export function rasterizeTriangles(
  body: ModelBody,
  tris: Uint32Array,
  w: number,
  h: number,
  include: (t: number) => boolean,
  mask = new Mask(w, h),
  value?: (t: number, l0: number, l1: number, l2: number, pixel: number) => number
): Mask {
  const { uvs } = body
  const d = mask.data
  const triCount = tris.length / 3
  for (let t = 0; t < triCount; t++) {
    if (!include(t)) continue
    const ia = tris[t * 3] * 2
    const ib = tris[t * 3 + 1] * 2
    const ic = tris[t * 3 + 2] * 2
    const ax = uvs[ia] * w, ay = uvs[ia + 1] * h
    const bx = uvs[ib] * w, by = uvs[ib + 1] * h
    const cx = uvs[ic] * w, cy = uvs[ic + 1] * h
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
    const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)))
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)))
    const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)))
    if (x0 > x1 || y0 > y1) continue
    if (Math.abs(area) < 1e-9) {
      // triângulo degenerado: marca só o pixel do primeiro vértice se estiver dentro
      const px = Math.floor(ax), py = Math.floor(ay)
      if (px >= 0 && py >= 0 && px < w && py < h) d[py * w + px] = Math.max(d[py * w + px], value ? value(t, 1, 0, 0, py * w + px) : 255)
      continue
    }
    const inv = 1 / area
    let hit = false
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5
        const l0 = ((bx - px) * (cy - py) - (cx - px) * (by - py)) * inv
        const l1 = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) * inv
        const l2 = 1 - l0 - l1
        if (l0 < -1e-6 || l1 < -1e-6 || l2 < -1e-6) continue
        hit = true
        const i = y * w + x
        const val = value ? value(t, l0, l1, l2, i) : 255
        if (val > d[i]) d[i] = val
      }
    }
    if (!hit) {
      // triângulo menor que um pixel: marca o pixel do centro
      const px = Math.floor((ax + bx + cx) / 3), py = Math.floor((ay + by + cy) / 3)
      if (px >= 0 && py >= 0 && px < w && py < h) {
        const val = value ? value(t, 1 / 3, 1 / 3, 1 / 3, py * w + px) : 255
        if (val > d[py * w + px]) d[py * w + px] = val
      }
    }
  }
  return mask
}

/** Máscara das ilhas pedidas. */
export function islandMask(body: ModelBody, islands: UvIslands, ids: number[], w: number, h: number): Mask {
  const set = new Set(ids)
  return rasterizeTriangles(body, islands.tris, w, h, (t) => set.has(islands.triIsland[t]))
}

/**
 * Ilhas vizinhas no 3D: as que continuam a mesma superfície do outro lado de uma emenda do UV
 * (compartilham ao menos uma aresta na mesma posição 3D).
 */
export function islandNeighbors(body: ModelBody, islands: UvIslands, id: number): number[] {
  const { positions } = body
  const { tris, triIsland } = islands
  const pkey = (v: number) => `${Math.round(positions[v * 3] * Q)},${Math.round(positions[v * 3 + 1] * Q)},${Math.round(positions[v * 3 + 2] * Q)}`
  const edgeKey = (a: number, b: number) => {
    const ka = pkey(a)
    const kb = pkey(b)
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
  }
  const mine = new Set<string>()
  for (let t = 0; t < triIsland.length; t++) {
    if (triIsland[t] !== id) continue
    const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2]
    mine.add(edgeKey(a, b)).add(edgeKey(b, c)).add(edgeKey(c, a))
  }
  const out = new Set<number>()
  for (let t = 0; t < triIsland.length; t++) {
    const isl = triIsland[t]
    if (isl === id || out.has(isl)) continue
    const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2]
    if (mine.has(edgeKey(a, b)) || mine.has(edgeKey(b, c)) || mine.has(edgeKey(c, a))) out.add(isl)
  }
  return [...out].sort((x, y) => x - y)
}

/** Ilhas que têm algum pixel selecionado na máscara (para "estender a seleção às ilhas inteiras"). */
export function islandsInMask(body: ModelBody, islands: UvIslands, mask: Mask): number[] {
  const found = new Set<number>()
  const { width: w, height: h, data } = mask
  const b = mask.bounds()
  if (!b) return []
  const { triIsland, bounds } = islands
  rasterizeTriangles(
    body,
    islands.tris,
    w,
    h,
    (t) => {
      const isl = triIsland[t]
      if (found.has(isl)) return false
      const o = isl * 4
      return !(bounds[o] * w > b.x + b.w || bounds[o + 2] * w < b.x || bounds[o + 1] * h > b.y + b.h || bounds[o + 3] * h < b.y)
    },
    new Mask(w, h),
    (t, _l0, _l1, _l2, i) => {
      if (data[i] > 0) found.add(triIsland[t])
      return 0
    }
  )
  return [...found].sort((x, y) => x - y)
}

/**
 * Pincel 3D: seleciona tudo que está a até `radius` (em metros) do ponto `center` na superfície,
 * projetado no UV. Atravessa emendas sozinho, porque a distância é medida no 3D.
 */
export function brushMask3D(
  body: ModelBody,
  tris: Uint32Array,
  center: [number, number, number],
  radius: number,
  hardness: number,
  w: number,
  h: number,
  mask = new Mask(w, h)
): Mask {
  const p = body.positions
  const [cx, cy, cz] = center
  const r2 = radius * radius
  const near = new Uint8Array(tris.length / 3)
  for (let t = 0; t < near.length; t++) {
    // triângulo entra se algum ponto dele pode estar dentro do raio: teste pela esfera que o envolve
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3
    const mx = (p[a] + p[b] + p[c]) / 3, my = (p[a + 1] + p[b + 1] + p[c + 1]) / 3, mz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3
    let rr = 0
    for (const v of [a, b, c]) rr = Math.max(rr, (p[v] - mx) ** 2 + (p[v + 1] - my) ** 2 + (p[v + 2] - mz) ** 2)
    const dist = Math.sqrt((mx - cx) ** 2 + (my - cy) ** 2 + (mz - cz) ** 2)
    near[t] = dist - Math.sqrt(rr) <= radius ? 1 : 0
  }
  const hard = Math.min(Math.max(hardness, 0), 1)
  return rasterizeTriangles(body, tris, w, h, (t) => near[t] === 1, mask, (t, l0, l1, l2) => {
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3
    const x = p[a] * l0 + p[b] * l1 + p[c] * l2
    const y = p[a + 1] * l0 + p[b + 1] * l1 + p[c + 1] * l2
    const z = p[a + 2] * l0 + p[b + 2] * l1 + p[c + 2] * l2
    const d2 = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2
    if (d2 > r2) return 0
    const d = Math.sqrt(d2) / radius
    if (d <= hard) return 255
    return Math.round(255 * (1 - (d - hard) / (1 - hard)))
  })
}

/** Arestas únicas do UV (u0, v0, u1, v1 por aresta), para desenhar a malha UV sobre a textura. */
export function uvEdges(body: ModelBody, tris: Uint32Array): Float32Array {
  const { uvs } = body
  const seen = new Set<string>()
  const out: number[] = []
  const key = (v: number) => `${Math.round(uvs[v * 2] * Q)},${Math.round(uvs[v * 2 + 1] * Q)}`
  for (let t = 0; t < tris.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tris[t + k]
      const b = tris[t + ((k + 1) % 3)]
      const ka = key(a)
      const kb = key(b)
      const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
      if (seen.has(ek)) continue
      seen.add(ek)
      out.push(uvs[a * 2], uvs[a * 2 + 1], uvs[b * 2], uvs[b * 2 + 1])
    }
  return Float32Array.from(out)
}

/**
 * Ponto do modelo 3D que corresponde a (u, v) no UV: triângulo e posição.
 * Se partes do UV estiverem sobrepostas (espelhadas), devolve a primeira encontrada.
 */
export function locateUv(body: ModelBody, islands: UvIslands, u: number, v: number): { tri: number; position: [number, number, number] } | null {
  const { uvs, positions: p } = body
  const { tris, triIsland, bounds } = islands
  for (let t = 0; t < triIsland.length; t++) {
    const o = triIsland[t] * 4
    if (u < bounds[o] || v < bounds[o + 1] || u > bounds[o + 2] || v > bounds[o + 3]) continue
    const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2]
    const ax = uvs[a * 2], ay = uvs[a * 2 + 1], bx = uvs[b * 2], by = uvs[b * 2 + 1], cx = uvs[c * 2], cy = uvs[c * 2 + 1]
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (Math.abs(area) < 1e-12) continue
    const l0 = ((bx - u) * (cy - v) - (cx - u) * (by - v)) / area
    const l1 = ((cx - u) * (ay - v) - (ax - u) * (cy - v)) / area
    const l2 = 1 - l0 - l1
    if (l0 < -1e-6 || l1 < -1e-6 || l2 < -1e-6) continue
    return {
      tri: t,
      position: [
        p[a * 3] * l0 + p[b * 3] * l1 + p[c * 3] * l2,
        p[a * 3 + 1] * l0 + p[b * 3 + 1] * l1 + p[c * 3 + 1] * l2,
        p[a * 3 + 2] * l0 + p[b * 3 + 2] * l1 + p[c * 3 + 2] * l2
      ]
    }
  }
  return null
}

/**
 * Distorção do UV: para cada triângulo, quanto de textura ele recebe por área 3D, comparado com o
 * valor típico da arma (mediana). 1 = normal; 2 = a textura fica 2× mais "esticada" ali (menos pixels
 * por centímetro); 0,5 = mais comprimida. Triângulos degenerados ficam com 1.
 */
export function uvDistortion(body: ModelBody, tris: Uint32Array): Float32Array {
  const { positions: P, uvs: U } = body
  const n = tris.length / 3
  const ratio = new Float32Array(n)
  for (let t = 0; t < n; t++) {
    const a = tris[t * 3]
    const b = tris[t * 3 + 1]
    const c = tris[t * 3 + 2]
    const ux = U[b * 2] - U[a * 2]
    const uy = U[b * 2 + 1] - U[a * 2 + 1]
    const vx = U[c * 2] - U[a * 2]
    const vy = U[c * 2 + 1] - U[a * 2 + 1]
    const uvArea = Math.abs(ux * vy - uy * vx) / 2
    const e1 = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]]
    const e2 = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]]
    const cx = e1[1] * e2[2] - e1[2] * e2[1]
    const cy = e1[2] * e2[0] - e1[0] * e2[2]
    const cz = e1[0] * e2[1] - e1[1] * e2[0]
    const area3 = Math.hypot(cx, cy, cz) / 2
    ratio[t] = area3 > 1e-12 && uvArea > 1e-14 ? uvArea / area3 : NaN
  }
  const valid = Array.from(ratio).filter((r) => Number.isFinite(r)).sort((x, y) => x - y)
  const median = valid.length ? valid[Math.floor(valid.length / 2)] : 1
  // devolve "esticamento": >1 = textura esticada (pouco UV para muita área 3D)
  for (let t = 0; t < n; t++) ratio[t] = Number.isFinite(ratio[t]) && ratio[t] > 0 ? Math.sqrt(median / ratio[t]) : 1
  return ratio
}

/** Máscara das áreas do UV com esticamento acima de `limit` (ou comprimidas abaixo de 1/limit). */
export function uvDistortionMask(body: ModelBody, tris: Uint32Array, w: number, h: number, limit = 2): { mask: Mask; fraction: number } {
  const st = uvDistortion(body, tris)
  let bad = 0
  const include = (t: number) => {
    const s = st[t]
    const out = s > limit || s < 1 / limit
    if (out) bad++
    return out
  }
  const mask = rasterizeTriangles(body, tris, w, h, include)
  return { mask, fraction: st.length ? bad / st.length : 0 }
}

/**
 * "Só até as quinas": a partir do triângulo clicado, junta os vizinhos (mesma ilha, aresta em comum na posição
 * 3D) enquanto a superfície continua lisa — a dobra entre dois triângulos vizinhos abaixo de `maxAngleDeg`.
 * Curvas suaves (um cano, a curva do carregador) entram inteiras; uma quina viva (a parede de um friso, a
 * borda do poço do carregador) para a seleção. Devolve os triângulos (índices de `islands.tris`).
 */
export function smoothRegion(body: ModelBody, islands: UvIslands, start: number, maxAngleDeg = 30, maxFromStartDeg = 180): Set<number> {
  const { tris, triIsland } = islands
  const pos = body.positions
  const isl = triIsland[start]
  const n = tris.length / 3
  const key = (v: number) => `${Math.round(pos[v * 3] * Q)},${Math.round(pos[v * 3 + 1] * Q)},${Math.round(pos[v * 3 + 2] * Q)}`
  const normal = (t: number): [number, number, number] => {
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz)
    return l > 1e-12 ? [nx / l, ny / l, nz / l] : [0, 0, 0]
  }
  // arestas (pela posição 3D) dos triângulos da mesma ilha
  const edges = new Map<string, number[]>()
  const vk: string[][] = []
  for (let t = 0; t < n; t++) {
    if (triIsland[t] !== isl) continue
    const k = [key(tris[t * 3]), key(tris[t * 3 + 1]), key(tris[t * 3 + 2])]
    vk[t] = k
    for (let e = 0; e < 3; e++) {
      const a = k[e], b = k[(e + 1) % 3]
      const ek = a < b ? a + '|' + b : b + '|' + a
      const l = edges.get(ek)
      if (l) l.push(t)
      else edges.set(ek, [t])
    }
  }
  const cos = Math.cos((maxAngleDeg * Math.PI) / 180)
  // "face plana": além da quina, para quando a superfície vira mais que isto em relação ao ponto clicado
  // (a borda arredondada de baixo do pegador não leva junto a lateral)
  const cosStart = Math.cos((Math.min(180, maxFromStartDeg) * Math.PI) / 180)
  const n0 = normal(start)
  const out = new Set<number>([start])
  const nrm = new Map<number, [number, number, number]>([[start, normal(start)]])
  const queue = [start]
  while (queue.length) {
    const t = queue.pop()!
    const k = vk[t]
    if (!k) continue
    const nt = nrm.get(t)!
    for (let e = 0; e < 3; e++) {
      const a = k[e], b = k[(e + 1) % 3]
      for (const o of edges.get(a < b ? a + '|' + b : b + '|' + a) ?? []) {
        if (out.has(o)) continue
        let no = normal(o)
        // triângulo degenerado (área zero) não é quina: segue com a normal do vizinho
        if (no[0] === 0 && no[1] === 0 && no[2] === 0) no = nt
        else if (nt[0] * no[0] + nt[1] * no[1] + nt[2] * no[2] < cos) continue
        else if (maxFromStartDeg < 180 && n0[0] * no[0] + n0[1] * no[1] + n0[2] * no[2] < cosStart) continue
        out.add(o)
        nrm.set(o, no)
        queue.push(o)
      }
    }
  }
  return out
}
