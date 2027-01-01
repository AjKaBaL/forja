// Arte "de lado" projetada na arma — como os artistas da Workshop trabalham: o desenho é pensado
// para a silhueta da arma vista de lado (cano, corpo, carregador, coronha) e depois projetado no
// modelo 3D oficial, o que deixa as formas contínuas entre as ilhas do UV, em vez de um padrão
// repetido que ignora a forma da arma.
// Funções puras (sem DOM): testadas no Node.

import type { ModelBody } from './model/glb'
import { buildIslands, rasterizeTriangles } from './model/uv'
import { lum, type Rgba } from './imaging/analysis'

export type LiveryKind = 'estilhacos' | 'corrida' | 'recortes' | 'ondas'
export const LIVERY_LABELS: Record<LiveryKind, string> = {
  estilhacos: 'Estilhaços (geométrico, a partir do corpo)',
  corrida: 'Faixas de corrida (diagonais com filetes)',
  recortes: 'Recortes angulares (camuflagem gráfica)',
  ondas: 'Ondas em camadas (contornadas)'
}

type C3 = [number, number, number]

/** Gerador pseudoaleatório reproduzível (mulberry32): a mesma semente dá o mesmo desenho. */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hexToRgb(hex: string): C3 {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return [128, 128, 128]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const L = (c: C3) => lum(c[0], c[1], c[2])
const mix = (a: C3, b: C3, t: number): C3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/**
 * Paleta com contraste garantido, ordenada do mais escuro ao mais claro: [contorno, base, cor 2, destaque].
 * Se a paleta vier sem contraste (tudo meio-tom), escurece a mais escura e clareia a mais clara.
 */
/** Aviva uma cor: leva a saturação a pelo menos `min` (cores quase cinza continuam neutras). */
export function vivid(c: C3, min = 0.72): C3 {
  const mx = Math.max(...c)
  const mn = Math.min(...c)
  const sat = mx > 0 ? (mx - mn) / mx : 0
  if (sat < 0.12 || sat >= min) return c
  const l = (c[0] + c[1] + c[2]) / 3
  const k = Math.min(3, (min * mx) / Math.max(1, mx - mn))
  return c.map((v) => Math.max(0, Math.min(255, l + (v - l) * k))) as C3
}

export function contrastPalette(hexes: string[], boost = true): { ink: C3; base: C3; second: C3; accent: C3; all: C3[] } {
  let cols = hexes.map(hexToRgb).map((c) => (boost ? vivid(c) : c))
  if (cols.length === 0) cols = [[30, 34, 44], [200, 60, 50], [235, 225, 210]]
  while (cols.length < 3) cols.push(mix(cols[cols.length - 1], cols.length % 2 ? [240, 240, 240] : [20, 20, 24], 0.6))
  cols = cols.slice(0, 4).sort((a, b) => L(a) - L(b))
  const dark = cols[0]
  const light = cols[cols.length - 1]
  if (L(light) - L(dark) < 0.45) {
    cols[0] = mix(dark, [12, 12, 16], 0.6)
    cols[cols.length - 1] = mix(light, [245, 242, 235], 0.5)
  }
  // a cor mais saturada vira a base (é ela que dá identidade à skin); a mais escura é o contorno
  const sat = (c: C3) => (Math.max(...c) - Math.min(...c)) / (Math.max(...c) || 1)
  const rest = cols.slice(1)
  const base = [...rest].sort((a, b) => sat(b) - sat(a))[0]
  const others = rest.filter((c) => c !== base)
  const accent = others.length ? others.sort((a, b) => L(b) - L(a))[0] : mix(base, [255, 255, 255], 0.6)
  const second = others.find((c) => c !== accent) ?? mix(base, cols[0], 0.45)
  const ink = mix(cols[0], [10, 10, 14], 0.5)
  return { ink, base, second, accent, all: [ink, base, second, accent] }
}

// ---------------- desenho (vista de lado) ----------------

export class Canvas {
  readonly data: Uint8Array
  constructor(
    readonly width: number,
    readonly height: number
  ) {
    this.data = new Uint8Array(width * height * 4)
  }
  fill(c: C3, a = 1): void {
    for (let i = 0; i < this.width * this.height; i++) this.blend(i, c, a)
  }
  blend(i: number, c: C3, a: number): void {
    const d = this.data
    const o = i * 4
    const k = 1 - a
    d[o] = c[0] * a + d[o] * k
    d[o + 1] = c[1] * a + d[o + 1] * k
    d[o + 2] = c[2] * a + d[o + 2] * k
    d[o + 3] = Math.max(d[o + 3], Math.round(a * 255))
  }
  /** Polígono (coordenadas 0–1 em u e v), regra par-ímpar, com 4 subamostras por linha (borda suave). */
  poly(pts: [number, number][], c: C3, a = 1): void {
    const W = this.width
    const H = this.height
    const P = pts.map(([u, v]) => [u * W, v * H])
    const ys = P.map((p) => p[1])
    const y0 = Math.max(0, Math.floor(Math.min(...ys)))
    const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)))
    const cover = new Float32Array(W)
    for (let y = y0; y <= y1; y++) {
      cover.fill(0)
      let any = false
      for (let s = 0; s < 4; s++) {
        const sy = y + (s + 0.5) / 4
        const xs: number[] = []
        for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
          const [xi, yi] = P[i]
          const [xj, yj] = P[j]
          if (yi > sy !== yj > sy) xs.push(xi + ((sy - yi) / (yj - yi)) * (xj - xi))
        }
        xs.sort((p, q) => p - q)
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const xa = Math.max(0, xs[k])
          const xb = Math.min(W, xs[k + 1])
          for (let x = Math.floor(xa); x < Math.ceil(xb); x++) {
            const part = Math.min(x + 1, xb) - Math.max(x, xa)
            if (part > 0) {
              cover[x] += part / 4
              any = true
            }
          }
        }
      }
      if (!any) continue
      for (let x = 0; x < W; x++) if (cover[x] > 0) this.blend(y * W + x, c, a * Math.min(1, cover[x]))
    }
  }
  /** Linha grossa (largura em fração da altura). */
  line(a: [number, number], b: [number, number], width: number, c: C3, alpha = 1): void {
    const ar = this.width / this.height
    const dx = (b[0] - a[0]) * ar
    const dy = b[1] - a[1]
    const len = Math.hypot(dx, dy) || 1
    const nx = ((-dy / len) * width) / 2 / ar
    const ny = ((dx / len) * width) / 2
    this.poly([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]], c, alpha)
  }
  /** Linha aberta (polilinha). */
  stroke(pts: [number, number][], width: number, c: C3, alpha = 1): void {
    for (let i = 0; i + 1 < pts.length; i++) this.line(pts[i], pts[i + 1], width, c, alpha)
  }
  /** Copia uma imagem (com alpha) para o retângulo [u0,v0]–[u1,v1], mantendo a proporção ("contain"). */
  image(img: Rgba, u0: number, v0: number, u1: number, v1: number): void {
    const W = this.width
    const H = this.height
    const bw = (u1 - u0) * W
    const bh = (v1 - v0) * H
    const sc = Math.min(bw / img.width, bh / img.height)
    const dw = img.width * sc
    const dh = img.height * sc
    const ox = u0 * W + (bw - dw) / 2
    const oy = v0 * H + (bh - dh) / 2
    const px = [0, 0, 0, 0]
    for (let y = Math.max(0, Math.floor(oy)); y < Math.min(H, oy + dh); y++)
      for (let x = Math.max(0, Math.floor(ox)); x < Math.min(W, ox + dw); x++) {
        sample(img, (x - ox) / dw, (y - oy) / dh, px)
        if (px[3] > 2) this.blend(y * W + x, [px[0], px[1], px[2]], px[3] / 255)
      }
  }
  outline(pts: [number, number][], width: number, c: C3): void {
    for (let i = 0; i < pts.length; i++) this.line(pts[i], pts[(i + 1) % pts.length], width, c)
  }
  /** Bolinhas de meio-tom que crescem ao longo de u (dá textura e profundidade). */
  halftone(u0: number, u1: number, v0: number, v1: number, c: C3, cells: number, a = 0.5): void {
    const W = this.width
    const H = this.height
    const step = Math.max(4, Math.round(H / cells))
    for (let y = Math.floor(v0 * H); y < v1 * H; y++)
      for (let x = Math.floor(u0 * W); x < u1 * W; x++) {
        const t = (x / W - u0) / Math.max(1e-6, u1 - u0)
        const r = step * 0.5 * Math.max(0, Math.min(1, t)) * 0.9
        const cx = (Math.floor(x / step) + 0.5) * step
        const cy = (Math.floor(y / step) + 0.5) * step
        const d = Math.hypot(x - cx, y - cy)
        if (d < r) this.blend(y * W + x, c, a * Math.min(1, r - d))
      }
  }
}

export interface LiveryOptions {
  kind: LiveryKind
  palette: string[]
  seed: number
  /** false: só os grafismos, fundo transparente (para ir por cima de uma ilustração). */
  background?: boolean
  /** 0–1: quanto da arma os grafismos cobrem quando não há fundo. */
  density?: number
}

/** Desenho da arma vista de lado: u = comprimento (0–1), v = altura (0 = topo). */
export function liveryDesign(width: number, height: number, o: LiveryOptions): Rgba {
  const cv = new Canvas(width, height)
  const r = rng(o.seed * 7919 + 17)
  const p = contrastPalette(o.palette)
  const bg = o.background !== false
  const density = bg ? 1 : (o.density ?? 0.45)
  const lineW = 0.034
  if (bg) {
    cv.fill(p.base)
    // sombreado suave de cima para baixo (a arma parece ter volume na prévia de lado)
    for (let y = 0; y < height; y++) {
      const t = y / height
      const shade: C3 = t < 0.5 ? [255, 255, 255] : [0, 0, 0]
      const a = Math.abs(t - 0.5) * 0.16
      for (let x = 0; x < width; x++) cv.blend(y * width + x, shade, a)
    }
  }
  const focus = 0.45 + r() * 0.25 // centro de interesse no corpo da arma
  const flip = r() < 0.5

  if (o.kind === 'estilhacos') {
    const n = Math.round((7 + r() * 5) * (bg ? 1 : 0.7))
    for (let i = 0; i < n; i++) {
      if (!bg && r() > density + 0.3) continue
      const ang = (i / n) * Math.PI * 2 + r() * 0.5
      const reach = 0.35 + r() * 0.6
      const spread = 0.12 + r() * 0.25
      const fv = 0.35 + r() * 0.3
      const a: [number, number] = [focus + (r() - 0.5) * 0.06, fv]
      const b: [number, number] = [focus + Math.cos(ang) * reach, fv + Math.sin(ang) * reach * 2.2]
      const c: [number, number] = [focus + Math.cos(ang + spread) * reach * (0.6 + r() * 0.4), fv + Math.sin(ang + spread) * reach * 2.2]
      const col = [p.second, p.accent, p.ink, p.second][i % 4]
      cv.poly([a, b, c], col)
      cv.outline([a, b, c], lineW * 0.5, p.ink)
    }
    // estilhaços pequenos espalhados
    for (let i = 0; i < 40 * density; i++) {
      const u = r()
      const v = r()
      const s = 0.015 + r() * 0.04
      const tri: [number, number][] = [[u, v], [u + s * (0.5 + r()), v + s * 3 * (r() - 0.5)], [u + s * (r() - 0.5), v + s * 3]]
      cv.poly(tri, r() < 0.5 ? p.accent : p.ink)
    }
    cv.halftone(flip ? 0 : 0.6, flip ? 0.4 : 1, 0.55, 1, p.ink, 40, 0.45)
  } else if (o.kind === 'corrida') {
    const slant = 0.18 + r() * 0.2
    const bands = 2 + Math.floor(r() * 2)
    let u = 0.15 + r() * 0.15
    for (let i = 0; i < bands; i++) {
      const w = 0.08 + r() * 0.1
      const q: [number, number][] = [[u, 0], [u + w, 0], [u + w - slant, 1], [u - slant, 1]]
      if (flip) for (const pt of q) pt[0] = 1 - pt[0]
      cv.poly(q, i % 2 ? p.second : p.accent)
      // filetes paralelos
      for (const off of [-0.025, w + 0.012]) {
        const a: [number, number] = [u + off, 0]
        const b: [number, number] = [u + off - slant, 1]
        if (flip) {
          a[0] = 1 - a[0]
          b[0] = 1 - b[0]
        }
        cv.line(a, b, 0.018, p.ink)
      }
      u += w + 0.1 + r() * 0.12
    }
    // faixa longitudinal com chanfro ao longo do corpo
    const v0 = 0.3 + r() * 0.15
    const h = 0.12 + r() * 0.08
    const tip = flip ? 0.08 : 0.92
    const body: [number, number][] = flip ? [[1, v0], [tip + 0.06, v0], [tip, v0 + h / 2], [tip + 0.06, v0 + h], [1, v0 + h]] : [[0, v0], [tip - 0.06, v0], [tip, v0 + h / 2], [tip - 0.06, v0 + h], [0, v0 + h]]
    cv.poly(body, p.ink, bg ? 1 : 0.9)
    cv.line([0, v0 + h + 0.03], [1, v0 + h + 0.03], 0.012, p.accent)
    // divisas (chevrons) na ponta
    for (let k = 0; k < 3; k++) {
      const x = (flip ? 0.86 : 0.06) + k * 0.025
      cv.poly([[x, 0.62], [x + 0.02, 0.7], [x, 0.78], [x - 0.012, 0.78], [x + 0.008, 0.7], [x - 0.012, 0.62]], p.accent)
    }
    cv.halftone(flip ? 0.55 : 0, flip ? 1 : 0.45, 0, 0.3, p.second, 50, 0.4)
  } else if (o.kind === 'recortes') {
    // células angulares (distância "Manhattan" girada dá cortes retos) com contorno escuro
    const seeds = Array.from({ length: Math.round(45 + r() * 25) }, () => [r(), r()])
    const cols = seeds.map(() => {
      const t = r()
      return t < 0.4 ? p.base : t < 0.65 ? p.second : t < 0.85 ? p.ink : p.accent
    })
    const ar = width / height
    const rot = 0.5 + r() * 0.6
    const cs = Math.cos(rot)
    const sn = Math.sin(rot)
    const edge = 0.009
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const u = (x / width) * ar
        const v = y / height
        let d1 = 1e9
        let d2 = 1e9
        let best = 0
        for (let i = 0; i < seeds.length; i++) {
          const dx = u - seeds[i][0] * ar
          const dy = v - seeds[i][1]
          const d = Math.abs(dx * cs - dy * sn) + Math.abs(dx * sn + dy * cs)
          if (d < d1) {
            d2 = d1
            d1 = d
            best = i
          } else if (d < d2) d2 = d
        }
        const keep = bg || (best * 0.618) % 1 < density
        if (!keep) continue
        cv.blend(y * width + x, d2 - d1 < edge * 2 ? p.ink : cols[best], 1)
      }
  } else {
    // ondas em camadas
    const layers = 4 + Math.floor(r() * 2)
    for (let k = 1; k < layers; k++) {
      if (!bg && r() > density + 0.2) continue
      const baseV = k / layers
      const amp = 0.06 + r() * 0.08
      const freq = 2 + r() * 3
      const ph = r() * Math.PI * 2
      const pts: [number, number][] = []
      for (let i = 0; i <= 64; i++) {
        const u = i / 64
        pts.push([u, baseV + Math.sin(u * Math.PI * freq + ph) * amp + Math.sin(u * Math.PI * freq * 2.7 + ph * 2) * amp * 0.3])
      }
      const col = [p.second, p.accent, p.ink, p.second, p.accent][k % 5]
      cv.poly([...pts, [1, 1.05], [0, 1.05]], col)
      for (let i = 0; i < 64; i++) cv.line(pts[i], pts[i + 1], 0.026, p.ink)
    }
    cv.halftone(flip ? 0 : 0.5, flip ? 0.5 : 1, 0, 0.35, p.accent, 45, 0.35)
  }
  details(cv, r, p, density)
  return { width, height, data: cv.data }
}

/** Detalhes finos comuns a todos os visuais: filete longitudinal, divisas e barras pequenas de destaque. */
function details(cv: Canvas, r: () => number, p: ReturnType<typeof contrastPalette>, density: number): void {
  const v = 0.52 + r() * 0.12
  cv.line([0.02, v], [0.98, v], 0.012, p.accent, 0.9)
  cv.line([0.02, v + 0.03], [0.6 + r() * 0.3, v + 0.03], 0.008, p.ink, 0.9)
  const n = Math.round(14 * density)
  for (let i = 0; i < n; i++) {
    const u = r()
    const y = r()
    const w = 0.01 + r() * 0.03
    const h = 0.025 + r() * 0.05
    const sl = 0.01
    cv.poly([[u, y], [u + w, y], [u + w - sl, y + h], [u - sl, y + h]], r() < 0.6 ? p.accent : p.second)
    cv.outline([[u, y], [u + w, y], [u + w - sl, y + h], [u - sl, y + h]], 0.006, p.ink)
  }
}

// ---------------- projeção no modelo ----------------

export interface ProjectionFrame {
  /** Eixo do comprimento (0 = x, 2 = z); o "para cima" é sempre y (convenção glTF). */
  lengthAxis: 0 | 2
  sideAxis: 0 | 2
  min: [number, number, number]
  max: [number, number, number]
}

/** Caixa das partes pintáveis e qual eixo é o comprimento da arma. */
export function projectionFrame(body: ModelBody, tris: Uint32Array): ProjectionFrame {
  const pos = body.positions
  const triCount = tris.length / 3
  // centro e área de cada triângulo; a direção das faces diz qual eixo é o "lado" (as laterais da arma
  // são as faces maiores). Isso funciona até nas Dual Berettas, que são mais largas que compridas.
  const cx = new Float32Array(triCount * 3)
  const ar = new Float32Array(triCount)
  let nx = 0
  let nz = 0
  let total = 0
  for (let t = 0; t < triCount; t++) {
    const a = tris[t * 3] * 3
    const b = tris[t * 3 + 1] * 3
    const c = tris[t * 3 + 2] * 3
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const n0 = uy * vz - uz * vy
    const n2 = ux * vy - uy * vx
    const area = Math.hypot(n0, uz * vx - ux * vz, n2) / 2
    ar[t] = area
    total += area
    nx += Math.abs(n0) / 2
    nz += Math.abs(n2) / 2
    for (let k = 0; k < 3; k++) cx[t * 3 + k] = (pos[a + k] + pos[b + k] + pos[c + k]) / 3
  }
  // limites sem as peças soltas guardadas longe da arma (tambor do revólver, cartucho da XM1014):
  // junta as peças físicas (ligadas pela posição) que encostam no corpo principal; as que ficam longe saem
  const vcount = pos.length / 3
  const parent = Int32Array.from({ length: vcount }, (_, i) => i)
  const find = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const weld = new Int32Array(vcount)
  const keys = new Map<string, number>()
  for (let v = 0; v < vcount; v++) {
    const k = `${Math.round(pos[v * 3] * 1e4)},${Math.round(pos[v * 3 + 1] * 1e4)},${Math.round(pos[v * 3 + 2] * 1e4)}`
    const f = keys.get(k)
    if (f === undefined) keys.set(k, (weld[v] = v))
    else weld[v] = f
  }
  for (let t = 0; t < triCount; t++) {
    const a = find(weld[tris[t * 3]])
    parent[find(weld[tris[t * 3 + 1]])] = a
    parent[find(weld[tris[t * 3 + 2]])] = a
  }
  const comps = new Map<number, { mn: number[]; mx: number[]; area: number }>()
  for (let t = 0; t < triCount; t++) {
    const r = find(weld[tris[t * 3]])
    let c = comps.get(r)
    if (!c) comps.set(r, (c = { mn: [Infinity, Infinity, Infinity], mx: [-Infinity, -Infinity, -Infinity], area: 0 }))
    c.area += ar[t]
    for (let v = 0; v < 3; v++)
      for (let k = 0; k < 3; k++) {
        const val = pos[tris[t * 3 + v] * 3 + k]
        if (val < c.mn[k]) c.mn[k] = val
        if (val > c.mx[k]) c.mx[k] = val
      }
  }
  const list = [...comps.values()].sort((a, b) => b.area - a.area)
  const min: [number, number, number] = [list[0].mn[0], list[0].mn[1], list[0].mn[2]]
  const max: [number, number, number] = [list[0].mx[0], list[0].mx[1], list[0].mx[2]]
  const used = new Set([0])
  for (let changed = true; changed; ) {
    changed = false
    for (let i = 1; i < list.length; i++) {
      if (used.has(i)) continue
      const c = list[i]
      let touches = true
      for (let k = 0; k < 3; k++) {
        const pad = (max[k] - min[k]) * 0.03
        if (c.mx[k] < min[k] - pad || c.mn[k] > max[k] + pad) touches = false
      }
      if (!touches) continue
      used.add(i)
      changed = true
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], c.mn[k])
        max[k] = Math.max(max[k], c.mx[k])
      }
    }
  }
  void cx
  void total
  const lengthAxis = nx >= nz ? 2 : 0
  return { lengthAxis, sideAxis: lengthAxis === 2 ? 0 : 2, min, max }
}

/** Proporção altura/comprimento da arma vista de lado (para o desenho ter a forma certa). */
export function sideAspect(f: ProjectionFrame): number {
  return (f.max[1] - f.min[1]) / Math.max(1e-6, f.max[f.lengthAxis] - f.min[f.lengthAxis])
}

function sample(img: Rgba, u: number, v: number, out: number[]): void {
  const x = Math.min(img.width - 1, Math.max(0, u * img.width - 0.5))
  const y = Math.min(img.height - 1, Math.max(0, v * img.height - 0.5))
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(img.width - 1, x0 + 1)
  const y1 = Math.min(img.height - 1, y0 + 1)
  const fx = x - x0
  const fy = y - y0
  const d = img.data
  for (let c = 0; c < 4; c++) {
    const a = d[(y0 * img.width + x0) * 4 + c] * (1 - fx) + d[(y0 * img.width + x1) * 4 + c] * fx
    const b = d[(y1 * img.width + x0) * 4 + c] * (1 - fx) + d[(y1 * img.width + x1) * 4 + c] * fx
    out[c] = a * (1 - fy) + b * fy
  }
}

/** Profundidade (fração do comprimento da arma) até onde uma parede virada para a frente é "rasa". */
export const SHALLOW = 0.006

/** Suavização máxima (em níveis: cada um dobra o filtro), para faces que não recebem desenho nenhum. */
export const MAX_BLUR = 5.5

/**
 * Pirâmide do desenho (cada nível com metade do tamanho): média pesada pelo alfa, como um mipmap; com
 * `pick`, em cada nível fica a cor da arte mais perto da média (só cores de verdade da arte, sem misturar).
 */
export function mipChain(img: Rgba, levels = 7, pick = false): Rgba[] {
  const out = [img]
  let cur = img
  for (let k = 0; k < levels && (cur.width > 1 || cur.height > 1); k++) {
    const w = Math.max(1, Math.ceil(cur.width / 2))
    const h = Math.max(1, Math.ceil(cur.height / 2))
    const d = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, a = 0, n = 0
        for (let dy = 0; dy < 2; dy++)
          for (let dx = 0; dx < 2; dx++) {
            const xx = Math.min(cur.width - 1, x * 2 + dx)
            const yy = Math.min(cur.height - 1, y * 2 + dy)
            const o = (yy * cur.width + xx) * 4
            const al = cur.data[o + 3]
            r += cur.data[o] * al
            g += cur.data[o + 1] * al
            b += cur.data[o + 2] * al
            a += al
            n++
          }
        const o = (y * w + x) * 4
        if (a > 0) {
          d[o] = r / a
          d[o + 1] = g / a
          d[o + 2] = b / a
          if (pick) {
            // fica a cor DE VERDADE da arte mais perto da média (a média de verde, vermelho e amarelo vira
            // oliva — as beiradas e o topo ficavam foscos)
            let best = Infinity
            let pick = -1
            for (let dy = 0; dy < 2; dy++)
              for (let dx = 0; dx < 2; dx++) {
                const q = (Math.min(cur.height - 1, y * 2 + dy) * cur.width + Math.min(cur.width - 1, x * 2 + dx)) * 4
                if (cur.data[q + 3] < 8) continue
                const e = Math.abs(cur.data[q] - d[o]) + Math.abs(cur.data[q + 1] - d[o + 1]) + Math.abs(cur.data[q + 2] - d[o + 2])
                if (e < best) ((best = e), (pick = q))
              }
            if (pick >= 0) d.set(cur.data.subarray(pick, pick + 3), o)
          }
        }
        d[o + 3] = a / n
      }
    cur = { width: w, height: h, data: d }
    out.push(cur)
  }
  return out
}

/** Amostra a pirâmide num nível fracionário (mistura os dois níveis vizinhos). */
export function sampleMip(m: Rgba[], u: number, v: number, lv: number, out: number[]): void {
  const L = Math.max(0, Math.min(m.length - 1, lv))
  const i0 = Math.floor(L)
  const fr = L - i0
  sample(m[i0], u, v, out)
  if (fr < 0.01 || i0 + 1 >= m.length) return
  const o2 = [0, 0, 0, 0]
  sample(m[i0 + 1], u, v, o2)
  for (let c = 0; c < 4; c++) out[c] = out[c] * (1 - fr) + o2[c] * fr
}

/**
 * Quanto suavizar a arte num triângulo: compara o triângulo na arma (3D), no UV (pixels da textura) e no
 * desenho (`D`, em unidades do modelo). Desenho comprimido no UV (muitos pixels do desenho por pixel da
 * textura) ou esticado/espremido numa direção (face que a projeção de lado achata) → nível maior.
 * Devolve as duas partes separadas: [resolução, deformação].
 */
export function filterLevel(pos: Float32Array, uvs: Float32Array, vi: number[], D: number[][], size: number, designPxPerUnit: number): [number, number] {
  const [ia, ib, ic] = vi
  const e1 = [0, 1, 2].map((k) => pos[ib * 3 + k] - pos[ia * 3 + k])
  const e2 = [0, 1, 2].map((k) => pos[ic * 3 + k] - pos[ia * 3 + k])
  const l1 = Math.hypot(e1[0], e1[1], e1[2])
  if (l1 < 1e-9) return [0, 0]
  const x = e1.map((q) => q / l1)
  const p2x = e2[0] * x[0] + e2[1] * x[1] + e2[2] * x[2]
  const p2y = Math.hypot(e2[0] - p2x * x[0], e2[1] - p2x * x[1], e2[2] - p2x * x[2])
  if (p2y < 1e-9) return [0, 0]
  const d1 = [D[1][0] - D[0][0], D[1][1] - D[0][1]]
  const d2 = [D[2][0] - D[0][0], D[2][1] - D[0][1]]
  // J = [d1 d2] · inversa([[l1, p2x], [0, p2y]])
  const a = d1[0] / l1
  const c = d1[1] / l1
  const b = (-p2x / (l1 * p2y)) * d1[0] + d2[0] / p2y
  const d = (-p2x / (l1 * p2y)) * d1[1] + d2[1] / p2y
  const E = a * a + b * b + c * c + d * d
  const det = Math.abs(a * d - b * c)
  const disc = Math.sqrt(Math.max(0, E * E - 4 * det * det))
  const s1 = Math.sqrt((E + disc) / 2)
  const s2 = Math.sqrt(Math.max(0, (E - disc) / 2))
  if (s1 < 1e-6) return [0, MAX_BLUR]
  // pixels da textura por unidade do modelo, neste triângulo
  const ux = (uvs[ib * 2] - uvs[ia * 2]) * size, uy = (uvs[ib * 2 + 1] - uvs[ia * 2 + 1]) * size
  const vx = (uvs[ic * 2] - uvs[ia * 2]) * size, vy = (uvs[ic * 2 + 1] - uvs[ia * 2 + 1]) * size
  const texArea = Math.abs(ux * vy - uy * vx) / 2
  const rho = Math.sqrt(texArea / ((l1 * p2y) / 2)) || 1
  const minif = (s1 * designPxPerUnit) / rho
  const aniso = s1 / Math.max(s2, s1 * 0.01)
  // [resolução (desenho maior que a textura), deformação (face que estica/espreme o desenho)]
  return [Math.min(4, Math.log2(Math.max(1, minif))), Math.min(6.5, 1.5 * Math.log2(Math.max(1, aniso / 1.6)))]
}

/**
 * Largura de cada pedaço da arma em cada fatia do comprimento: a base para "dar a volta" na peça. (Antes era
 * uma largura só por pedaço: um botão que sobra do corpo contava como se o corpo todo fosse mais largo.)
 */
export interface WrapSpans {
  /** Distância que falta da face até a borda mais larga da peça naquela fatia (0 = já está na borda). */
  across(tri: number, along: number, side: number): number
}
const WRAP_BINS = 256
export function wrapSpans(body: ModelBody, tris: Uint32Array, f = projectionFrame(body, tris)): WrapSpans {
  const la = f.lengthAxis
  const sa = f.sideAxis
  const pos = body.positions
  const whole = pieceSpans(body, tris, sa)
  const ids = new Map<Float32Array, number>()
  const n = tris.length / 3
  const pieceOf = new Int32Array(n)
  for (let t = 0; t < n; t++) {
    let id = ids.get(whole[t])
    if (id === undefined) ids.set(whole[t], (id = ids.size))
    pieceOf[t] = id
  }
  const lo = new Float32Array(ids.size * WRAP_BINS).fill(Infinity)
  const hi = new Float32Array(ids.size * WRAP_BINS).fill(-Infinity)
  const k = WRAP_BINS / Math.max(1e-6, f.max[la] - f.min[la])
  const bin = (x: number) => Math.min(WRAP_BINS - 1, Math.max(0, Math.floor(x)))
  for (let t = 0; t < n; t++)
    for (let e = 0; e < 3; e++) {
      const a = tris[t * 3 + e] * 3
      const b = tris[t * 3 + ((e + 1) % 3)] * 3
      const xa = (pos[a + la] - f.min[la]) * k
      const xb = (pos[b + la] - f.min[la]) * k
      const b0 = bin(Math.min(xa, xb))
      const b1 = bin(Math.max(xa, xb))
      for (let i = b0; i <= b1; i++)
        for (const x of [Math.max(i, Math.min(xa, xb)), Math.min(i + 1, Math.max(xa, xb))]) {
          const w = Math.abs(xb - xa) < 1e-6 ? 0 : Math.min(1, Math.max(0, (x - xa) / (xb - xa)))
          const s = pos[a + sa] * (1 - w) + pos[b + sa] * w
          const o = pieceOf[t] * WRAP_BINS + i
          if (s < lo[o]) lo[o] = s
          if (s > hi[o]) hi[o] = s
        }
    }
  return {
    across(t, along, side) {
      const x = (along - f.min[la]) * k - 0.5
      const i0 = Math.floor(x)
      const w = x - i0
      const sp = whole[t]
      let r = 0
      for (const [i, q] of [[i0, 1 - w], [i0 + 1, w]] as const) {
        const o = pieceOf[t] * WRAP_BINS + Math.min(WRAP_BINS - 1, Math.max(0, i))
        const c = hi[o] >= lo[o] ? (hi[o] + lo[o]) / 2 : sp[0]
        const h = hi[o] >= lo[o] ? (hi[o] - lo[o]) / 2 : sp[1]
        r += q * Math.max(0, h - Math.abs(side - c))
      }
      return r
    }
  }
}

/** Quanto a face já virou para cima/baixo (0 = lado, 1 = topo): a volta entra aos poucos, sem degrau. */
export const wrapTurn = (ny: number): number => {
  const t = Math.min(1, Math.max(0, (Math.abs(ny) - 0.1) / 0.4))
  return t * t * (3 - 2 * t)
}

/**
 * Projeta o desenho de lado no UV da arma. Os dois lados recebem a mesma arte (projeção atravessando
 * a arma) e as faces de cima/baixo continuam a cor da borda do lado na mesma altura, para as linhas
 * atravessarem o topo e o fundo sem desencontrar. As bordas das ilhas ganham `margin` pixels de sobra (evita linha nas emendas).
 */
export function projectDesign(
  body: ModelBody,
  tris: Uint32Array,
  size: number,
  design: Rgba,
  margin = 12,
  /** Cor fixa para um triângulo (peças de metal, detalhes) ou null para usar a arte. */
  treat?: (tri: number) => [number, number, number, number] | null,
  /**
   * Só nas faces voltadas para o lado (0–1: quanto a face precisa "olhar" para o lado). Usado nas
   * ilustrações: em faces de cima, de baixo ou muito curvas a projeção estica e entorta o desenho.
   */
  sideOnly = 0,
  /** Desenho próprio de uma peça (composição por peça: coronha, guarda-mão); null = `design`. */
  designOf?: (tri: number) => Rgba | null,
  /**
   * Faces de cima, de baixo e das pontas: a arte continua dobrando sobre a peça, puxada para o tom da
   * skin (`color`), com um filete (`trim`) na virada — ligada à arte e sem o espelhado chamativo.
   */
  cap?: { color: [number, number, number, number]; trim?: [number, number, number, number]; /** (opcional) recebe o nível de suavização de cada pixel */ levelOut?: Float32Array },
  /**
   * A arte DÁ A VOLTA na peça: em cima e embaixo ela segue andando para fora da silhueta, na distância
   * percorrida na superfície (o desenho precisa ter sobra ali: `wrapBoxes`). Sem isto ela volta espelhada
   * para dentro, o que em peça redonda (guarda-mão, cano, luneta) estica e borra o desenho.
   */
  around = false
): { image: Rgba; coverage: number } {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const sa = f.sideAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const out = new Uint8Array(size * size * 4)
  const pos = body.positions
  const nrm = body.normals
  const s1 = [0, 0, 0, 0]
  const fn = [0, 0, 0]
  let lastT = -1
  // largura de cada pedaço da arma (no eixo lateral): para "dobrar" a arte por cima e por baixo
  const piece = pieceSpans(body, tris, sa)
  const spans = around ? wrapSpans(body, tris, f) : null
  const mirror = (x: number) => (x < 0 ? -x : x > 1 ? 2 - x : x)
  const smooth = (e0: number, e1: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)
  }
  // Projeção atravessando a arma: os dois lados recebem a mesma arte (simétricos). Nas faces de cima e
  // de baixo a arte "dobra" sobre a peça como um papel de embrulho: a partir da borda do lado ela
  // continua andando pela distância percorrida em cima/embaixo (espelhada ao passar da borda do
  // desenho). O mesmo vale para as faces de ponta (fim da coronha, frente do carregador), ao longo da arma.
  // Devolve [u, v] no desenho e o quanto a face NÃO olha para o lado (0 = lado, 1 = topo/ponta).
  // paredes RASAS viradas para a frente/trás (valetas e nervuras do carregador, frisos): a arte passa reto,
  // projetada de lado como no resto — dobrar ali deslocava e borrava a arte, e a valeta "cortava" o desenho
  const shallow = new Int8Array(tris.length / 3).fill(-1)
  const isShallow = (t: number): boolean => {
    if (shallow[t] >= 0) return shallow[t] === 1
    const sp = piece[t]
    let deep = 0
    for (let k = 0; k < 3; k++) deep = Math.max(deep, sp[1] - Math.abs(pos[tris[t * 3 + k] * 3 + sa] - sp[0]))
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    // não é topo/fundo (as beiradas de cima/baixo têm o filtro); canais arredondados também contam
    const wall = Math.abs(n[la]) > Math.abs(n[1])
    const yes = wall && deep < SHALLOW * len
    shallow[t] = yes ? 1 : 0
    return yes
  }
  const fold = (t: number, P: (k: number) => number, ny0: number, nl0: number, u: number, v: number): [number, number, number] => {
    if (isShallow(t)) return [u, v, 0]
    const ny = Math.abs(ny0)
    const nl = Math.abs(nl0)
    let uu = u
    let vv = v
    if (spans && ny > 0.1) vv = mirror(v - (wrapTurn(ny) * (ny0 > 0 ? 1 : -1) * spans.across(t, P(la), P(sa))) / hgt)
    if ((ny > 0.3 && !spans) || nl > 0.3) {
      const sp = piece[t]
      const across = Math.max(0, sp[1] - Math.abs(P(sa) - sp[0]))
      // a dobra anda PARA DENTRO da arte (espelho a partir da borda): para fora dela não há desenho — era a
      // última linha esticada, e o topo/fundo da arma saíam como listras borradas
      if (ny > 0.3 && !spans) vv = v + (smooth(0.3, 0.75, ny) * (ny0 > 0 ? across : -across)) / hgt
      // ao longo da arma a dobra só conta depois da profundidade "rasa": sem salto entre a parede rasa
      // (projetada de lado) e o resto da ponta (frente/trás do carregador, fim da coronha)
      const along = Math.max(0, across - SHALLOW * len)
      if (nl > 0.3) uu = u + (smooth(0.3, 0.75, nl) * (nl0 > 0 ? -along : along)) / len
      vv = mirror(vv)
      uu = mirror(uu)
    }
    return [uu, vv, Math.max(ny, nl)]
  }
  // nível de suavização de cada triângulo (log2 do tamanho do filtro, em pixels do desenho)
  const level = new Float32Array(tris.length / 3).fill(NaN)
  const warp = new Float32Array(tris.length / 3)
  const mipCache = new Map<Rgba, Rgba[]>()
  const pickCache = new Map<Rgba, Rgba[]>()
  const mipsOf = (img: Rgba, pick = false) => {
    const cache = pick ? pickCache : mipCache
    let m = cache.get(img)
    if (!m) cache.set(img, (m = mipChain(img, 7, pick)))
    return m
  }
  const s2 = [0, 0, 0, 0]
  const triLevel = (t: number, dz: Rgba): [number, number] => {
    const vi = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]]
    const D: number[][] = []
    for (const vx of vi) {
      const o = vx * 3
      const P = (k: number) => pos[o + k]
      let n1 = 0
      let nL = 0
      if (nrm) {
        const nn = Math.hypot(nrm[o], nrm[o + 1], nrm[o + 2]) || 1
        n1 = nrm[o + 1] / nn
        nL = nrm[o + la] / nn
      }
      const [uu, vv] = fold(t, P, n1, nL, (P(la) - f.min[la]) / len, 1 - (P(1) - f.min[1]) / hgt)
      D.push([uu * len, vv * hgt])
    }
    const lv = filterLevel(pos, body.uvs, vi, D, size, dz.width / len)
    // parede rasa: projeção de lado de propósito (a arte atravessa a valeta), sem suavizar
    return isShallow(t) ? [lv[0], 0] : lv
  }
  const mask = rasterizeTriangles(body, tris, size, size, () => true, undefined, (t, l0, l1, l2, pixel) => {
    const a = tris[t * 3] * 3
    const b = tris[t * 3 + 1] * 3
    const c = tris[t * 3 + 2] * 3
    if (t !== lastT && !nrm) {
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
      fn[0] = uy * vz - uz * vy
      fn[1] = uz * vx - ux * vz
      fn[2] = ux * vy - uy * vx
      lastT = t
    }
    const fixed = treat?.(t)
    if (fixed) {
      out.set(fixed, pixel * 4)
      return 255
    }
    const dz = designOf?.(t) ?? design
    const P = (k: number) => pos[a + k] * l0 + pos[b + k] * l1 + pos[c + k] * l2
    const N = (k: number) => (nrm ? nrm[a + k] * l0 + nrm[b + k] * l1 + nrm[c + k] * l2 : fn[k])
    const u = (P(la) - f.min[la]) / len
    const v = 1 - (P(1) - f.min[1]) / hgt
    const nlen = Math.hypot(N(0), N(1), N(2)) || 1
    const ns = Math.abs(N(sa)) / nlen
    if (sideOnly > 0) {
      if (ns < sideOnly) {
        out.set([0, 0, 0, 0], pixel * 4)
        return 255
      }
      sample(dz, u, v, s1)
      // suaviza a borda entre a face lateral e a curva
      const k = Math.min(1, (ns - sideOnly) / 0.08)
      out.set([Math.round(s1[0]), Math.round(s1[1]), Math.round(s1[2]), Math.round(s1[3] * k)], pixel * 4)
      return 255
    }
    const [uu, vv, face] = fold(t, P, N(1) / nlen, N(la) / nlen, u, v)
    if (cap) {
      // FILTRO da arte (como o mipmap do jogo): onde a face estica ou espreme o desenho (degraus, beiradas,
      // canais, peças com pouca resolução no UV), o traço fino vira riscos e pontilhado — ali entra a arte
      // suavizada. Em cima e embaixo a arte CONTINUA nítida (a dobra é 1:1; aprovado na AK em 13/11).
      let lv = level[t]
      if (Number.isNaN(lv)) {
        const [mn, wp] = triLevel(t, dz)
        level[t] = lv = mn + wp
        warp[t] = wp
      }
      // levelOut: o quanto a arte foi suavizada além do normal (deformação e resolução muito baixa);
      // -1 = parede rasa (projetada de lado de propósito, a arte atravessa a valeta)
      if (cap.levelOut) cap.levelOut[pixel] = isShallow(t) ? -1 : warp[t] + Math.max(0, lv - warp[t] - 1.2)
      // resolução: média (anti-serrilhado); deformação: só cores de verdade da arte (sem virar oliva)
      // em cima e embaixo (face > 0.5) a arte dobrada é 1:1: só a suavização de resolução, sem a de
      // deformação (ela borrava o topo e o fundo — a arte continua nítida ali)
      const top = smooth(0.45, 0.6, face)
      if (top > 0) lv = lv - warp[t] * top
      sampleMip(mipsOf(dz), uu, vv, lv, s1)
      const wk = smooth(0.5, 1.5, warp[t]) * (1 - top)
      if (wk > 0) {
        sampleMip(mipsOf(dz, true), uu, vv, lv, s2)
        for (let ch = 0; ch < 4; ch++) s1[ch] = s1[ch] * (1 - wk) + s2[ch] * wk
      }
      // a arte continua em cima/embaixo/nas pontas (ligada ao lado), puxada para o tom da skin (como na AK)
      // (antes puxava 55% para a cor média da skin: a arte ficava lavada, parecendo borrão)
      const k = smooth(0.5, 0.7, face) * 0.08
      // (sem `trim`, sem filete: em peças curvas ou com nervuras ele virava riscos — parecia arma ralada)
      const trim = cap.trim ? Math.max(0, 1 - Math.abs(face - 0.5) / 0.05) : 0
      const tc = cap.trim ?? cap.color
      const o = pixel * 4
      for (let ch = 0; ch < 3; ch++) {
        const base = s1[ch] * (1 - k) + cap.color[ch] * k
        out[o + ch] = Math.round(base * (1 - trim) + tc[ch] * trim)
      }
      out[o + 3] = 255
      return 255
    }
    sample(dz, uu, vv, s1)
    out.set([Math.round(s1[0]), Math.round(s1[1]), Math.round(s1[2]), Math.round(s1[3])], pixel * 4)
    return 255
  })
  let covered = 0
  for (let i = 0; i < mask.data.length; i++) if (mask.data[i]) covered++
  dilate(out, mask.data, size, margin)
  return { image: { width: size, height: size, data: out }, coverage: covered / (size * size) }
}

/**
 * O caminho inverso da projeção: monta a vista de lado a partir da textura pintada (o que aparece no
 * lado esquerdo e no direito da arma). Usa o lado mais completo e completa os buracos com o outro;
 * o que nenhum lado mostra é preenchido com as cores vizinhas. Serve para "melhorar" uma área: a arte
 * volta para a vista de lado e é projetada de novo, com os dois lados e o topo se encontrando.
 */
export function sideViewFromTexture(body: ModelBody, tris: Uint32Array, tex: Rgba, W: number, H: number): Rgba {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const sa = f.sideAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const pos = body.positions
  const nrm = body.normals
  const acc = [new Float32Array(W * H * 4), new Float32Array(W * H * 4)]
  // só a superfície de FORA de cada lado (a mais afastada do meio): as faces de dentro (parede interna do
  // encaixe do carregador, painel embaixo de uma peça) traziam outras cores e manchavam a vista
  const depth = [new Float32Array(W * H).fill(-Infinity), new Float32Array(W * H).fill(-Infinity)]
  const fn = [0, 0, 0]
  let lastT = -1
  rasterizeTriangles(body, tris, tex.width, tex.height, () => true, undefined, (t, l0, l1, l2, pixel) => {
    const a = tris[t * 3] * 3
    const b = tris[t * 3 + 1] * 3
    const c = tris[t * 3 + 2] * 3
    if (t !== lastT && !nrm) {
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
      fn[0] = uy * vz - uz * vy
      fn[1] = uz * vx - ux * vz
      fn[2] = ux * vy - uy * vx
      lastT = t
    }
    const N = (k: number) => (nrm ? nrm[a + k] * l0 + nrm[b + k] * l1 + nrm[c + k] * l2 : fn[k])
    const nlen = Math.hypot(N(0), N(1), N(2)) || 1
    const ns = N(sa) / nlen
    if (Math.abs(ns) < 0.7 || tex.data[pixel * 4 + 3] < 128) return 255
    const P = (k: number) => pos[a + k] * l0 + pos[b + k] * l1 + pos[c + k] * l2
    const x = Math.min(W - 1, Math.max(0, Math.floor(((P(la) - f.min[la]) / len) * W)))
    const y = Math.min(H - 1, Math.max(0, Math.floor((1 - (P(1) - f.min[1]) / hgt) * H)))
    const side = ns > 0 ? 0 : 1
    const g = acc[side]
    const o = (y * W + x) * 4
    const dep = side === 0 ? P(sa) : -P(sa)
    const dz = depth[side]
    const tol = 1e-3 * len
    if (dep < dz[y * W + x] - tol) return 255
    if (dep > dz[y * W + x] + tol) {
      // superfície mais de fora: recomeça a média
      dz[y * W + x] = dep
      g[o] = g[o + 1] = g[o + 2] = g[o + 3] = 0
    }
    for (let k = 0; k < 3; k++) g[o + k] += tex.data[pixel * 4 + k]
    g[o + 3] += 1
    return 255
  })
  const filled = (g: Float32Array) => {
    let n = 0
    for (let i = 3; i < g.length; i += 4) if (g[i] > 0) n++
    return n
  }
  const [main, other] = filled(acc[0]) >= filled(acc[1]) ? [acc[0], acc[1]] : [acc[1], acc[0]]
  const out = new Uint8Array(W * H * 4)
  const cover = new Uint8Array(W * H)
  for (let p = 0; p < W * H; p++) {
    const g = main[p * 4 + 3] > 0 ? main : other[p * 4 + 3] > 0 ? other : null
    if (!g) continue
    const n = g[p * 4 + 3]
    for (let k = 0; k < 3; k++) out[p * 4 + k] = Math.round(g[p * 4 + k] / n)
    out[p * 4 + 3] = 255
    cover[p] = 255
  }
  // buracos (partes que nenhum lado mostra): a cor do pixel pintado MAIS PERTO (sem misturar: a média dos
  // vizinhos virava um oliva barrento, e as faces de cima e de ponta, que dobram para lá, ficavam foscas)
  nearestFill(out, cover, W, H)
  return { width: W, height: H, data: out }
}

/** Preenche cada pixel vazio com a cor do pixel coberto mais perto (distância chanfrada, duas passadas). */
export function nearestFill(img: Uint8Array, cover: Uint8Array, w: number, h: number): void {
  const src = new Int32Array(w * h).fill(-1)
  const dist = new Float32Array(w * h).fill(Infinity)
  for (let i = 0; i < w * h; i++) if (cover[i]) ((src[i] = i), (dist[i] = 0))
  const d2 = (i: number, s: number) => {
    const dx = (i % w) - (s % w)
    const dy = ((i / w) | 0) - ((s / w) | 0)
    return dx * dx + dy * dy
  }
  const relax = (i: number, j: number) => {
    const s = src[j]
    if (s < 0) return
    const d = d2(i, s)
    if (d < dist[i]) ((dist[i] = d), (src[i] = s))
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (x > 0) relax(i, i - 1)
      if (y > 0) {
        relax(i, i - w)
        if (x > 0) relax(i, i - w - 1)
        if (x < w - 1) relax(i, i - w + 1)
      }
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      if (x < w - 1) relax(i, i + 1)
      if (y < h - 1) {
        relax(i, i + w)
        if (x < w - 1) relax(i, i + w + 1)
        if (x > 0) relax(i, i + w - 1)
      }
    }
  for (let i = 0; i < w * h; i++) if (!cover[i] && src[i] >= 0) img.set(img.subarray(src[i] * 4, src[i] * 4 + 4), i * 4)
}

/**
 * Para cada triângulo: [centro, meia largura] do pedaço (parte ligada da malha) no eixo lateral.
 * Serve para saber quanto se andou em cima/embaixo de uma peça a partir da borda do lado.
 */
function pieceSpans(body: ModelBody, tris: Uint32Array, sa: number): Float32Array[] {
  const pos = body.positions
  const vcount = pos.length / 3
  const parent = new Int32Array(vcount).map((_, i) => i)
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]]
    return x
  }
  const weld = new Int32Array(vcount)
  const keys = new Map<string, number>()
  for (let v = 0; v < vcount; v++) {
    const k = `${Math.round(pos[v * 3] * 1e4)},${Math.round(pos[v * 3 + 1] * 1e4)},${Math.round(pos[v * 3 + 2] * 1e4)}`
    const f = keys.get(k)
    if (f === undefined) keys.set(k, (weld[v] = v))
    else weld[v] = f
  }
  const n = tris.length / 3
  for (let t = 0; t < n; t++) {
    const a = find(weld[tris[t * 3]])
    parent[find(weld[tris[t * 3 + 1]])] = a
    parent[find(weld[tris[t * 3 + 2]])] = a
  }
  const mn = new Map<number, number>()
  const mx = new Map<number, number>()
  for (let t = 0; t < n; t++) {
    const r = find(weld[tris[t * 3]])
    for (let k = 0; k < 3; k++) {
      const x = pos[tris[t * 3 + k] * 3 + sa]
      if (!(mn.get(r)! <= x)) mn.set(r, x)
      if (!(mx.get(r)! >= x)) mx.set(r, x)
    }
  }
  const out: Float32Array[] = new Array(n)
  const cache = new Map<number, Float32Array>()
  for (let t = 0; t < n; t++) {
    const r = find(weld[tris[t * 3]])
    let s = cache.get(r)
    if (!s) cache.set(r, (s = Float32Array.of((mn.get(r)! + mx.get(r)!) / 2, (mx.get(r)! - mn.get(r)!) / 2)))
    out[t] = s
  }
  return out
}

/** Estende as cores das ilhas para fora da borda, `passes` pixels (média dos vizinhos já pintados). */
export function dilate(img: Uint8Array, cover: Uint8Array, size: number, passes: number): void {
  let cur = cover
  for (let p = 0; p < passes; p++) {
    const next = new Uint8Array(cur)
    let changed = false
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x
        if (cur[i]) continue
        let n = 0
        const acc = [0, 0, 0, 0]
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue
          const j = yy * size + xx
          if (!cur[j]) continue
          for (let k = 0; k < 4; k++) acc[k] += img[j * 4 + k]
          n++
        }
        if (!n) continue
        for (let k = 0; k < 4; k++) img[i * 4 + k] = acc[k] / n
        next[i] = 255
        changed = true
      }
    cur = next
    if (!changed) break
  }
}

/** Estica os níveis (2º ao 98º percentil) e aviva um pouco a saturação: ilustrações da IA costumam vir apagadas. */
export function autoContrast(img: Rgba, saturation = 1.15): Rgba {
  const hist = new Array(256).fill(0)
  const d = img.data
  let n = 0
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue
    hist[Math.round(lum(d[i], d[i + 1], d[i + 2]) * 255)]++
    n++
  }
  let acc = 0
  let lo = 0
  let hi = 255
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc < 0.02 * n) lo = v
    if (acc <= 0.98 * n) hi = v
  }
  const k = 255 / Math.max(32, hi - lo)
  const out = new Uint8Array(d.length)
  for (let i = 0; i < d.length; i += 4) {
    const r = (d[i] - lo) * k
    const g = (d[i + 1] - lo) * k
    const b = (d[i + 2] - lo) * k
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
    out[i] = Math.max(0, Math.min(255, l + (r - l) * saturation))
    out[i + 1] = Math.max(0, Math.min(255, l + (g - l) * saturation))
    out[i + 2] = Math.max(0, Math.min(255, l + (b - l) * saturation))
    out[i + 3] = d[i + 3]
  }
  return { width: img.width, height: img.height, data: out }
}

/** Recorta a faixa central de uma imagem quadrada para a proporção da arma vista de lado. */
export function cropToAspect(img: Rgba, aspect: number): Rgba {
  const h = Math.max(1, Math.min(img.height, Math.round(img.width * aspect)))
  const y0 = Math.floor((img.height - h) / 2)
  const data = new Uint8Array(img.width * h * 4)
  for (let y = 0; y < h; y++) data.set(img.data.subarray((y0 + y) * img.width * 4, (y0 + y + 1) * img.width * 4), y * img.width * 4)
  return { width: img.width, height: h, data }
}

// ---------------- peças da arma ----------------

export type PartKind = 'painel' | 'metal' | 'detalhe'
export const PART_LABELS: Record<PartKind, string> = { painel: 'painéis (arte)', metal: 'cano e hastes (metal escuro)', detalhe: 'peças pequenas (destaque)' }

/**
 * Separa a arma em peças físicas (triângulos ligados pela posição 3D, ignorando o UV) e classifica:
 * - "metal": peças finas e compridas (cano, tubo de gás, vareta) — nas skins boas ficam em metal escuro;
 * - "detalhe": peças pequenas (mira, gatilho, parafusos, pinos) — metal ou cor de destaque;
 * - "painel": corpo, guarda-mão, carregador, empunhadura e coronha — onde vai a arte.
 */
export function classifyParts(body: ModelBody, tris: Uint32Array, original?: Rgba | null): { partOfTri: Int32Array; kinds: PartKind[]; area: Float32Array; rel: Float32Array } {
  // cada ilha do UV é uma peça (o modelo é uma malha só: coronha, corpo e cano ligados; o UV separa)
  const pos = body.positions
  const isl = buildIslands(body, tris)
  const partOfTri = isl.triIsland
  const triCount = tris.length / 3
  const ids = { size: isl.count }
  const n = ids.size
  const mn = new Float32Array(n * 3).fill(Infinity)
  const mx = new Float32Array(n * 3).fill(-Infinity)
  const area = new Float32Array(n)
  for (let t = 0; t < triCount; t++) {
    const p = partOfTri[t]
    const a = tris[t * 3] * 3
    const b = tris[t * 3 + 1] * 3
    const c = tris[t * 3 + 2] * 3
    for (const v of [a, b, c])
      for (let k = 0; k < 3; k++) {
        if (pos[v + k] < mn[p * 3 + k]) mn[p * 3 + k] = pos[v + k]
        if (pos[v + k] > mx[p * 3 + k]) mx[p * 3 + k] = pos[v + k]
      }
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    area[p] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
  }
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const sa = f.sideAxis
  const H = f.max[1] - f.min[1]
  const Lw = f.max[la] - f.min[la]
  // saturação média da textura original da arma em cada peça: madeira/polímero colorido x aço cinza
  const satSum = new Float32Array(n)
  const satN = new Float32Array(n)
  if (original) {
    const S = 256
    const px = [0, 0, 0, 0]
    rasterizeTriangles(body, tris, S, S, () => true, undefined, (t, _l0, _l1, _l2, pixel) => {
      sample(original, ((pixel % S) + 0.5) / S, (Math.floor(pixel / S) + 0.5) / S, px)
      const hi = Math.max(px[0], px[1], px[2])
      const lo = Math.min(px[0], px[1], px[2])
      satSum[partOfTri[t]] += hi > 0 ? (hi - lo) / hi : 0
      satN[partOfTri[t]]++
      return 255
    })
  }
  const kinds: PartKind[] = []
  const rel = new Float32Array(n)
  for (let p = 0; p < n; p++) {
    const steel = original ? satN[p] > 0 && satSum[p] / satN[p] < 0.12 : false
    const len = mx[p * 3 + la] - mn[p * 3 + la]
    const hgt = mx[p * 3 + 1] - mn[p * 3 + 1]
    const wid = mx[p * 3 + sa] - mn[p * 3 + sa]
    const big = Math.max(len, hgt, wid)
    const cross = Math.max(hgt, wid)
    rel[p] = big / H
    if (big < 0.16 * H) kinds.push('detalhe')
    else if ((cross < 0.085 * H && len > 0.12 * Lw) || (cross < 0.03 * Lw && len > 0.15 * Lw) || (steel && cross < 0.11 * H && len > 3 * cross)) kinds.push('metal')
    else kinds.push('painel')
  }
  // ponta do cano: a ponta para onde estão as peças de metal; tudo bem na ponta (mira, quebra-chama) vira metal
  let mw = 0
  let mc = 0
  for (let p = 0; p < n; p++)
    if (kinds[p] === 'metal') {
      mw += area[p]
      mc += area[p] * ((mn[p * 3 + la] + mx[p * 3 + la]) / 2)
    }
  if (mw > 0) {
    const mid = (f.min[la] + f.max[la]) / 2
    const muzzleMax = mc / mw > mid
    for (let p = 0; p < n; p++) {
      if (kinds[p] === 'metal') continue
      const c = (mn[p * 3 + la] + mx[p * 3 + la]) / 2
      const fromMuzzle = muzzleMax ? f.max[la] - c : c - f.min[la]
      // (só peças curtas: um silenciador comprido continua pintável, como nas skins da M4A1-S)
      if (fromMuzzle < 0.1 * Lw && rel[p] < 0.35) kinds[p] = 'metal'
    }
  }
  return { partOfTri, kinds, area, rel }
}

/** Cor de metal escuro (aço oxidado), levemente puxada para a cor de contorno da paleta. */
export function gunmetal(palette: string[]): C3 {
  const ink = contrastPalette(palette).ink
  return mix([34, 36, 40], ink, 0.25)
}

/**
 * Escurece a cor pela oclusão e cavidade oficiais da arma (as sombras das frestas e parafusos):
 * é isso que faz a skin "parecer arma" mesmo com a arte por cima. `strength` 0–1.
 */
export function bakeShading(img: Rgba, ao: Rgba | null, cavity: Rgba | null, aoStrength = 0.4, cavityStrength = 0.35): Rgba {
  const out = new Uint8Array(img.data)
  const s = [0, 0, 0, 0]
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      let k = 1
      if (ao) {
        sample(ao, (x + 0.5) / img.width, (y + 0.5) / img.height, s)
        k *= 1 - aoStrength * (1 - s[0] / 255)
      }
      if (cavity) {
        // cavidade: 128 é neutro; mais escuro = fresta, mais claro = quina
        sample(cavity, (x + 0.5) / img.width, (y + 0.5) / img.height, s)
        if (s[0] > 4) k *= Math.max(0.5, Math.min(1.25, 1 + cavityStrength * ((s[0] - 128) / 128)))
      }
      const o = (y * img.width + x) * 4
      out[o] = Math.min(255, img.data[o] * k)
      out[o + 1] = Math.min(255, img.data[o + 1] * k)
      out[o + 2] = Math.min(255, img.data[o + 2] * k)
    }
  return { width: img.width, height: img.height, data: out }
}

/**
 * Painéis da arma vistos de lado (u = comprimento, v = altura, 0–1 do desenho), do maior para o menor.
 * A ilustração vai no maior (coronha, ferrolho da pistola), e um detalhe menor no segundo.
 */
export function panelBoxes(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[]; area: Float32Array }, f = projectionFrame(body, tris)): { u0: number; v0: number; u1: number; v1: number; area: number }[] {
  const n = parts.kinds.length
  const mn = new Float32Array(n * 2).fill(Infinity)
  const mx = new Float32Array(n * 2).fill(-Infinity)
  const la = f.lengthAxis
  const len = f.max[la] - f.min[la] || 1
  const hgt = f.max[1] - f.min[1] || 1
  const pos = body.positions
  for (let t = 0; t < tris.length / 3; t++) {
    const p = parts.partOfTri[t]
    if (parts.kinds[p] !== 'painel') continue
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      if (u < mn[p * 2]) mn[p * 2] = u
      if (w < mn[p * 2 + 1]) mn[p * 2 + 1] = w
      if (u > mx[p * 2]) mx[p * 2] = u
      if (w > mx[p * 2 + 1]) mx[p * 2 + 1] = w
    }
  }
  const out: { u0: number; v0: number; u1: number; v1: number; area: number }[] = []
  for (let p = 0; p < n; p++) {
    if (parts.kinds[p] !== 'painel' || !Number.isFinite(mn[p * 2])) continue
    // área vista de lado (as peças que aparecem dos dois lados contam uma vez)
    const box = { u0: mn[p * 2], v0: mn[p * 2 + 1], u1: mx[p * 2], v1: mx[p * 2 + 1], area: (mx[p * 2] - mn[p * 2]) * (mx[p * 2 + 1] - mn[p * 2 + 1]) }
    if (!out.some((o) => Math.abs(o.u0 - box.u0) < 0.01 && Math.abs(o.v0 - box.v0) < 0.01 && Math.abs(o.u1 - box.u1) < 0.01)) out.push(box)
  }
  return out.sort((a, b) => b.area * Math.min(b.u1 - b.u0, b.v1 - b.v0) - a.area * Math.min(a.u1 - a.u0, a.v1 - a.v0))
}

/**
 * Lugares para a ilustração: os maiores quadrados que cabem inteiros sobre painéis pintáveis na vista
 * de lado (sem cano, mira ou peças pequenas na frente). Devolve centro (u, v) e lado (fração da altura).
 */
/** `block`: peças onde o desenho principal NÃO pode ficar (borracha, luneta, segundo visual). */
/** Grade da arma vista de lado: 1 onde há painel com a face plana voltada para o lado (lugar livre para o desenho). */
/** Máscara na vista de lado (u ao longo, v de cima para baixo, em `width`×`height`). */
export interface SideMask {
  data: Uint8Array
  width: number
  height: number
}

function freePanelGrid(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }, block?: Set<number>, avoid?: SideMask | null): { grid: Uint8Array; GW: number; GH: number } {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = f.max[la] - f.min[la] || 1
  const hgt = f.max[1] - f.min[1] || 1
  const GW = 320
  const GH = Math.max(16, Math.round(GW * (hgt / len)))
  const grid = new Uint8Array(GW * GH)
  const pos = body.positions
  const sa = f.sideAxis
  const facesSide = (t: number) => {
    const a = tris[t * 3] * 3
    const b = tris[t * 3 + 1] * 3
    const c = tris[t * 3 + 2] * 3
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    return Math.abs(n[sa]) / l > 0.75
  }
  const paint = (wantPanel: boolean, val: number) => {
    for (let t = 0; t < tris.length / 3; t++) {
      // lugar livre = painel com a face plana voltada para o lado (o desenho não entorta);
      // só cano, mira e peças pequenas bloqueiam (faces inclinadas do próprio painel só não contam)
      const panel = parts.kinds[parts.partOfTri[t]] === 'painel' && !block?.has(parts.partOfTri[t])
      if (wantPanel ? !(panel && facesSide(t)) : panel) continue
      const P = [0, 1, 2].map((k) => {
        const v = tris[t * 3 + k] * 3
        return [((pos[v + la] - f.min[la]) / len) * GW, (1 - (pos[v + 1] - f.min[1]) / hgt) * GH]
      })
      const ar = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1])
      if (Math.abs(ar) < 1e-9) continue
      const x0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0])))
      const x1 = Math.min(GW - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])))
      const y0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1])))
      const y1 = Math.min(GH - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])))
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5
          const py = y + 0.5
          const l0 = ((P[1][0] - px) * (P[2][1] - py) - (P[2][0] - px) * (P[1][1] - py)) / ar
          const l1 = ((P[2][0] - px) * (P[0][1] - py) - (P[0][0] - px) * (P[2][1] - py)) / ar
          if (l0 < -0.02 || l1 < -0.02 || l0 + l1 > 1.02) continue
          grid[y * GW + x] = val
        }
    }
  }
  paint(true, 1)
  paint(false, 0) // metal e peças pequenas na frente bloqueiam
  // áreas reservadas (ex.: o punho decorado da AWP) também não recebem o desenho principal
  if (avoid)
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const ax = Math.min(avoid.width - 1, Math.floor(((x + 0.5) / GW) * avoid.width))
        const ay = Math.min(avoid.height - 1, Math.floor(((y + 0.5) / GH) * avoid.height))
        if (avoid.data[ay * avoid.width + ax]) grid[y * GW + x] = 0
      }
  return { grid, GW, GH }
}

export function motifSpots(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }, max = 2, block?: Set<number>): { cu: number; cv: number; side: number }[] {
  const { grid, GW, GH } = freePanelGrid(body, tris, parts, block)
  const spots: { cu: number; cv: number; side: number }[] = []
  const dp = new Uint16Array(GW * GH)
  for (let n = 0; n < max; n++) {
    let best = 0
    let bx = 0
    let by = 0
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x
        dp[i] = grid[i] ? (x && y ? Math.min(dp[i - 1], dp[i - GW], dp[i - GW - 1]) + 1 : 1) : 0
        if (dp[i] > best) {
          best = dp[i]
          bx = x
          by = y
        }
      }
    if (best < GH * 0.12 || (spots.length && best / GH < spots[0].side * 0.45)) break
    spots.push({ cu: (bx + 1 - best / 2) / GW, cv: (by + 1 - best / 2) / GH, side: best / GH })
    // tira esse quadrado (com folga) para o próximo ficar em outro lugar
    const pad = Math.round(best * 0.4)
    for (let y = Math.max(0, by - best - pad); y <= Math.min(GH - 1, by + pad); y++) for (let x = Math.max(0, bx - best - pad); x <= Math.min(GW - 1, bx + pad); x++) grid[y * GW + x] = 0
  }
  return spots
}

/**
 * FAIXA comprida livre para o desenho principal (como a Dragon Lore: o dragão se estende ao longo da
 * coronha, no tamanho dela): o maior retângulo (de 1,6 a 5 vezes mais largo que alto) com 70%+ de painel
 * livre. Devolve o centro e o tamanho em frações da vista de lado (u ao longo, v de cima para baixo).
 */
export function motifBand(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }, block?: Set<number>, avoid?: SideMask | null): { cu: number; cv: number; w: number; h: number } | null {
  const { grid, GW, GH } = freePanelGrid(body, tris, parts, block, avoid)
  // soma acumulada para contar o livre em qualquer retângulo
  const S = new Int32Array((GW + 1) * (GH + 1))
  for (let y = 0; y < GH; y++)
    for (let x = 0; x < GW; x++) S[(y + 1) * (GW + 1) + x + 1] = grid[y * GW + x] + S[y * (GW + 1) + x + 1] + S[(y + 1) * (GW + 1) + x] - S[y * (GW + 1) + x]
  const free = (x: number, y: number, w: number, h: number) => S[(y + h) * (GW + 1) + x + w] - S[y * (GW + 1) + x + w] - S[(y + h) * (GW + 1) + x] + S[y * (GW + 1) + x]
  let best: { x: number; y: number; w: number; h: number; a: number } | null = null
  for (let h = Math.max(3, Math.round(GH * 0.12)); h <= GH; h++)
    for (const r of [1.6, 2.2, 3, 4, 5]) {
      const w = Math.round(h * r)
      if (w > GW) continue
      const a = w * h
      if (best && a <= best.a) continue
      for (let y = 0; y + h <= GH; y++)
        for (let x = 0; x + w <= GW; x += 2)
          if (free(x, y, w, h) >= a * 0.7) {
            best = { x, y, w, h, a }
            y = GH
            break
          }
    }
  return best ? { cu: (best.x + best.w / 2) / GW, cv: (best.y + best.h / 2) / GH, w: best.w / GW, h: best.h / GH } : null
}

/**
 * Onde pôr o tema principal (tamanho `w`×`h` em frações da vista de lado) para o MIOLO dele (o meio, onde
 * ficam a cabeça e o corpo) cair em painel inteiro — não no buraco da coronha nem no carregador. Nota:
 * miolo livre conta o dobro do tema inteiro livre; empate fica com o mais perto de (`pu`, `pv`).
 */
export function motifPlace(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }, w: number, h: number, pu: number, pv: number, block?: Set<number>, avoid?: SideMask | null): { cu: number; cv: number } {
  const { grid, GW, GH } = freePanelGrid(body, tris, parts, block, avoid)
  const S = new Int32Array((GW + 1) * (GH + 1))
  for (let y = 0; y < GH; y++)
    for (let x = 0; x < GW; x++) S[(y + 1) * (GW + 1) + x + 1] = grid[y * GW + x] + S[y * (GW + 1) + x + 1] + S[(y + 1) * (GW + 1) + x] - S[y * (GW + 1) + x]
  const free = (x: number, y: number, ww: number, hh: number) => {
    const x0 = Math.max(0, Math.min(GW, x))
    const y0 = Math.max(0, Math.min(GH, y))
    const x1 = Math.max(0, Math.min(GW, x + ww))
    const y1 = Math.max(0, Math.min(GH, y + hh))
    return S[y1 * (GW + 1) + x1] - S[y0 * (GW + 1) + x1] - S[y1 * (GW + 1) + x0] + S[y0 * (GW + 1) + x0]
  }
  const tw = Math.max(2, Math.round(w * GW))
  const th = Math.max(2, Math.round(h * GH))
  const cw = Math.max(1, Math.round(tw * 0.6))
  const ch = Math.max(1, Math.round(th * 0.7))
  let best = { cu: pu, cv: pv, s: -Infinity }
  for (let y = -Math.round(th * 0.15); y + th <= GH + Math.round(th * 0.15); y++)
    for (let x = 0; x + tw <= GW; x++) {
      const core = free(x + Math.round((tw - cw) / 2), y + Math.round((th - ch) / 2), cw, ch) / (cw * ch)
      const all = free(x, y, tw, th) / (tw * th)
      const cu = (x + tw / 2) / GW
      const cv = (y + th / 2) / GH
      const s = core * 2 + all - Math.hypot(cu - pu, cv - pv) * 0.3
      if (s > best.s) best = { cu, cv, s }
    }
  return { cu: best.cu, cv: best.cv }
}

/** Contorno de adesivo em volta do que está desenhado (alpha > 0): `px` pixels na cor dada. */
export function stickerOutline(img: Rgba, px: number, c: [number, number, number]): Rgba {
  const { width: w, height: h } = img
  const a = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) a[i] = img.data[i * 4 + 3] > 40 ? 1 : 0
  // distância (aprox. xadrez) até o desenho
  let cur = a
  const out = new Uint8Array(img.data)
  for (let p = 0; p < px; p++) {
    const next = new Uint8Array(cur)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (cur[i]) continue
        if ((x > 0 && cur[i - 1]) || (x < w - 1 && cur[i + 1]) || (y > 0 && cur[i - w]) || (y < h - 1 && cur[i + w])) next[i] = 1
      }
    cur = next
  }
  for (let i = 0; i < w * h; i++) {
    if (!cur[i] || a[i]) continue
    out[i * 4] = c[0]
    out[i * 4 + 1] = c[1]
    out[i * 4 + 2] = c[2]
    out[i * 4 + 3] = 255
  }
  // por baixo do que é semitransparente, também a cor do contorno (o adesivo fica opaco)
  for (let i = 0; i < w * h; i++) {
    const al = img.data[i * 4 + 3]
    if (al > 40 && al < 255) {
      const k = al / 255
      out[i * 4] = img.data[i * 4] * k + c[0] * (1 - k)
      out[i * 4 + 1] = img.data[i * 4 + 1] * k + c[1] * (1 - k)
      out[i * 4 + 2] = img.data[i * 4 + 2] * k + c[2] * (1 - k)
      out[i * 4 + 3] = 255
    }
  }
  return { width: w, height: h, data: out }
}

/** true se o cano fica no fim do comprimento (u = 1 no desenho de lado). */
export function muzzleAtMax(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }): boolean {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const pos = body.positions
  let w = 0
  let c = 0
  for (let t = 0; t < tris.length / 3; t++) {
    if (parts.kinds[parts.partOfTri[t]] !== 'metal') continue
    const z = (pos[tris[t * 3] * 3 + la] + pos[tris[t * 3 + 1] * 3 + la] + pos[tris[t * 3 + 2] * 3 + la]) / 3
    w++
    c += z
  }
  return w ? c / w > (f.min[la] + f.max[la]) / 2 : true
}

/**
 * Peças da empunhadura de fuzis e submetralhadoras (nas skins lançadas costuma ficar escura): peças
 * altas e estreitas na metade de baixo, mais longe do cano que o carregador. Pistolas: nenhuma
 * (lá a empunhadura é a área principal da arte).
 */
export function gripParts(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }): Set<number> {
  const f = projectionFrame(body, tris)
  const out = new Set<number>()
  if (sideAspect(f) > 0.45) return out
  const atMax = muzzleAtMax(body, tris, parts)
  const la = f.lengthAxis
  const len = f.max[la] - f.min[la] || 1
  const hgt = f.max[1] - f.min[1] || 1
  const pos = body.positions
  const n = parts.kinds.length
  const box = Array.from({ length: n }, () => [Infinity, Infinity, -Infinity, -Infinity])
  for (let t = 0; t < tris.length / 3; t++) {
    const p = parts.partOfTri[t]
    if (parts.kinds[p] !== 'painel') continue
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      const b = box[p]
      if (u < b[0]) b[0] = u
      if (w < b[1]) b[1] = w
      if (u > b[2]) b[2] = u
      if (w > b[3]) b[3] = w
    }
  }
  const cand: { p: number; d: number }[] = []
  box.forEach((b, p) => {
    if (!Number.isFinite(b[0])) return
    const vc = (b[1] + b[3]) / 2
    if (vc > 0.5 && b[3] - b[1] > 0.22 && b[2] - b[0] < 0.2) {
      const uc = (b[0] + b[2]) / 2
      cand.push({ p, d: atMax ? 1 - uc : uc })
    }
  })
  if (cand.length < 2) return out
  const mag = Math.min(...cand.map((c) => c.d))
  const grip = cand.filter((c) => c.d > mag + 0.06)
  if (!grip.length) return out
  // só o grupo em volta da maior peça da empunhadura (pedaços da coronha ou do carregador ficam de fora)
  const size = (p: number) => (box[p][2] - box[p][0]) * (box[p][3] - box[p][1])
  const main = grip.reduce((a, b) => (size(b.p) > size(a.p) ? b : a))
  for (const c of grip) if (Math.abs(c.d - main.d) < 0.08) out.add(c.p)
  return out
}

/** Peças de baixo (carregador, empunhadura, gatilho): recebem o segundo visual, como nas skins lançadas. */
export function lowerParts(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }): Set<number> {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = f.max[la] - f.min[la] || 1
  const hgt = f.max[1] - f.min[1] || 1
  const pos = body.positions
  const n = parts.kinds.length
  const box = Array.from({ length: n }, () => [Infinity, Infinity, -Infinity, -Infinity])
  for (let t = 0; t < tris.length / 3; t++) {
    const p = parts.partOfTri[t]
    if (parts.kinds[p] !== 'painel') continue
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      const b = box[p]
      if (u < b[0]) b[0] = u
      if (w < b[1]) b[1] = w
      if (u > b[2]) b[2] = u
      if (w > b[3]) b[3] = w
    }
  }
  const out = new Set<number>()
  box.forEach((b, p) => {
    if (!Number.isFinite(b[0])) return
    // centro na metade de baixo e peça estreita no comprimento (não é a coronha nem o corpo)
    if ((b[1] + b[3]) / 2 > 0.58 && b[2] - b[0] < 0.25) out.add(p)
  })
  return out
}

/**
 * Monta a arte da IA no desenho de lado: a altura da arte cobre a arma inteira, o CENTRO da arte
 * (onde fica o tema, ex.: a rosa) vai no maior painel plano (focusU), e dos lados a imagem continua
 * espelhada — sem faixas vazias e sem o ponto focal escondido atrás do carregador.
 */
export function placeArt(art: Rgba, width: number, height: number, focusU: number, focusV = 0.5, heightFrac = 1.1): Rgba {
  const out = new Uint8Array(width * height * 4)
  const scale = (height * heightFrac) / art.height // px da arte → px do desenho
  const artW = art.width * scale
  const cx = focusU * width
  const cy = focusV * height
  const px = [0, 0, 0, 0]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      // coordenada na arte, com espelho alternado fora dela (continua a imagem)
      let ax = (x - cx) / artW + 0.5
      const k = Math.floor(ax)
      ax -= k
      if (k % 2 !== 0) ax = 1 - ax
      let ay = (y - cy) / (art.height * scale) + 0.5
      const ky = Math.floor(ay)
      ay -= ky
      if (ky % 2 !== 0) ay = 1 - ay
      sample(art, ax, ay, px)
      out.set([px[0], px[1], px[2], 255], (y * width + x) * 4)
    }
  return { width, height, data: out }
}

/** Ajuste suave de níveis para a arte da IA (não estoura a imagem; mantém o clima escuro/claro dela). */
export function gentleLevels(img: Rgba): Rgba {
  const d = img.data
  const hist = new Array(256).fill(0)
  let n = 0
  for (let i = 0; i < d.length; i += 4) {
    hist[Math.round(lum(d[i], d[i + 1], d[i + 2]) * 255)]++
    n++
  }
  let acc = 0
  let lo = 0
  let hi = 255
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc < 0.01 * n) lo = v
    if (acc <= 0.995 * n) hi = v
  }
  const k = Math.min(1.35, 245 / Math.max(40, hi - lo))
  const out = new Uint8Array(d.length)
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) out[i + c] = Math.max(0, Math.min(255, (d[i + c] - lo) * k + 6))
    out[i + 3] = d[i + 3]
  }
  return { width: img.width, height: img.height, data: out }
}
