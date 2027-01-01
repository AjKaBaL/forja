// Acabamentos para pintar uma peça inteira (Bancada 3D → "Cor da peça"): cada um dá a cor com a textura
// do material (veio da madeira, pontilhado da borracha, trama do carbono, riscos do metal escovado) e os
// valores de metalicidade e rugosidade que o jogo usa para o brilho. Tudo procedural e determinístico
// (o mesmo pixel sempre dá o mesmo resultado), sem desgaste nem sombra pintada (regra oficial).
import type { Rgba } from './imaging/analysis'

export type C3 = [number, number, number]
export type Finish = 'tinta' | 'metal' | 'escovado' | 'madeira' | 'borracha' | 'carbono'

export const FINISHES: { id: Finish; label: string; hint: string }[] = [
  { id: 'tinta', label: 'Tinta', hint: 'Tinta lisa e brilhante, sem reflexo de metal' },
  { id: 'metal', label: 'Metal', hint: 'Metal polido (brilha como as outras peças de metal)' },
  { id: 'escovado', label: 'Escovado', hint: 'Metal escovado: riscos finos no sentido do comprimento' },
  { id: 'madeira', label: 'Madeira', hint: 'Madeira envernizada com veio' },
  { id: 'borracha', label: 'Borracha', hint: 'Borracha fosca com quadriculado em diamante e moldura lisa' },
  { id: 'carbono', label: 'Carbono', hint: 'Fibra de carbono (trama) com verniz' }
]

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))

function hash(x: number, y: number, s = 0): number {
  let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

/** Ruído suave (valor interpolado) em [0, 1]. */
function noise(x: number, y: number, s = 0): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)
  const a = hash(xi, yi, s)
  const b = hash(xi + 1, yi, s)
  const c = hash(xi, yi + 1, s)
  const d = hash(xi + 1, yi + 1, s)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/** Pontilhado antiderrapante da borracha (o mesmo do mapa de rugosidade da criação automática). */
export function stippleDot(x: number, y: number, w: number): boolean {
  const cell = Math.max(3, Math.round(w / 512))
  const cx = (x % (cell * 2)) - cell
  const cy = (y % (cell * 2)) - cell
  return cx * cx + cy * cy < cell * cell * 0.45
}

/**
 * Quadriculado em diamante da borracha (como nas empunhaduras das skins lançadas): pirâmides pequenas a
 * 45°, com a face virada para a luz (em cima, à esquerda) mais clara e o sulco entre elas escuro.
 * Devolve [fator de brilho, rugosidade].
 */
export function checkering(x: number, y: number, w: number): [number, number] {
  const k = w / 2048
  const cell = Math.max(5, 11 * k)
  const a = (x + y) / cell
  const b = (x - y) / cell
  const fa = a - Math.floor(a) - 0.5
  const fb = b - Math.floor(b) - 0.5
  const h = 1 - 2 * Math.max(Math.abs(fa), Math.abs(fb)) // 1 no pico, 0 no sulco
  // face dominante: a (diagonal descendo) recebe luz de frente ou de costas; b só de lado
  // (pirâmides bem marcadas, como na empunhadura de referência: faces claras e escuras alternando)
  const light = Math.abs(fa) > Math.abs(fb) ? -Math.sign(fa) : -Math.sign(fb) * 0.45
  const groove = h < 0.12 ? 0.62 : 1
  return [groove * (1 + light * 0.32 + h * 0.08), h < 0.12 ? 230 : 160 + (1 - h) * 35]
}

/**
 * Distância (em pixels, até `cap`) de cada pixel marcado da máscara até a borda dela: deixa uma moldura
 * lisa em volta do quadriculado, como na empunhadura de verdade.
 */
export function edgeDistance(mask: ArrayLike<number>, W: number, H: number, cap = 255): Uint8Array {
  const d = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) d[i] = mask[i] ? cap : 0
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (!d[i]) continue
      d[i] = Math.min(d[i], x > 0 ? d[i - 1] + 1 : 1, y > 0 ? d[i - W] + 1 : 1)
    }
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x
      if (!d[i]) continue
      d[i] = Math.min(d[i], x < W - 1 ? d[i + 1] + 1 : 1, y < H - 1 ? d[i + W] + 1 : 1)
    }
  return d
}

/** Largura mínima da moldura lisa em volta do quadriculado (px). */
export const rubberBorder = (w: number) => Math.max(4, Math.round(11 * (w / 2048)))

/**
 * Moldura da empunhadura proporcional à peça (modelo de referência aprovado em 13/11/2026): o
 * quadriculado cobre quase todo o lado, com uma moldura lisa FINA em volta (16% do caminho da borda até
 * o centro). As faixas estreitas (frente e costas da empunhadura) ficam lisas.
 */
export function panelBorder(edge: ArrayLike<number>, w: number): number {
  let max = 0
  for (let i = 0; i < edge.length; i++) if (edge[i] > max) max = edge[i]
  return Math.max(rubberBorder(w), Math.round(max * 0.16))
}

/**
 * Um pixel do acabamento: [r, g, b, metalicidade, rugosidade]. `w` = largura da textura (a escala do
 * veio, do quadriculado e da trama acompanha a resolução). `edge` = distância até a borda da peça
 * (borracha: perto da borda fica a moldura lisa; sem ela, quadriculado na peça toda).
 */
export function finishPixel(kind: Finish, base: C3, x: number, y: number, w: number, edge = Infinity, border = rubberBorder(w)): [number, number, number, number, number] {
  const k = w / 2048
  const [r, g, b] = base
  switch (kind) {
    case 'metal':
      return [r, g, b, 235, 70]
    case 'escovado': {
      // riscos finos ao longo do x (comprimento da peça no UV), variando devagar
      const n = noise(x / (60 * k), y / (0.8 * k), 3) * 0.6 + noise(x / (300 * k), y / (3 * k), 4) * 0.4
      const f = 0.9 + n * 0.2
      return [clamp(r * f), clamp(g * f), clamp(b * f), 215, clamp(85 + n * 50)]
    }
    case 'madeira': {
      // veio: faixas onduladas ao longo do x, com nós suaves
      const warp = noise(x / (180 * k), y / (90 * k), 7) * 14 + noise(x / (40 * k), y / (25 * k), 8) * 2
      const ring = Math.sin((y / (7 * k) + warp) * 1.0)
      const fine = noise(x / (12 * k), y / (1.2 * k), 9)
      const dark = Math.max(0, ring) ** 3 * 0.32 + fine * 0.1
      const f = 1.06 - dark
      return [clamp(r * f), clamp(g * f), clamp(b * f), 0, clamp(120 + fine * 40)]
    }
    case 'borracha': {
      // moldura lisa e um pouco mais clara (borracha fosca, levemente alta), um sulco escuro marcando o
      // painel e, dentro, o quadriculado
      if (edge < border - 2) return [clamp(r * 1.12), clamp(g * 1.12), clamp(b * 1.12), 0, 195]
      if (edge < border) return [clamp(r * 0.6), clamp(g * 0.6), clamp(b * 0.6), 0, 230]
      const [f, rough] = checkering(x, y, w)
      return [clamp(r * f), clamp(g * f), clamp(b * f), 0, clamp(rough)]
    }
    case 'carbono': {
      // sarja 2×2: blocos alternando a direção do fio; cada fio com brilho no meio
      const cell = Math.max(4, Math.round(10 * k))
      const cx = Math.floor(x / cell)
      const cy = Math.floor(y / cell)
      const horiz = ((cx + cy) >> 1) % 2 === 0
      const t = horiz ? (y % cell) / cell : (x % cell) / cell
      const sheen = Math.sin(t * Math.PI)
      const f = 0.55 + sheen * (horiz ? 0.55 : 0.35)
      return [clamp(r * f), clamp(g * f), clamp(b * f), 40, 55]
    }
    default:
      return [r, g, b, 15, 80]
  }
}

function hsl(h: number, s: number, l: number): C3 {
  const k = (m: number) => (m + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (m: number) => l - a * Math.max(-1, Math.min(k(m) - 3, 9 - k(m), 1))
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)]
}

function hueOf(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const R = r / 255
  const G = g / 255
  const B = b / 255
  const mx = Math.max(R, G, B)
  const mn = Math.min(R, G, B)
  const l = (mx + mn) / 2
  const d = mx - mn
  if (d < 1e-6) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4
  h *= 60
  if (h < 0) h += 360
  return { h, s, l }
}

/** Matiz principal da arte (média circular pesada pela saturação) e se ela tem cor. */
function mainHue(img: Rgba): { h: number; colored: boolean } {
  let sx = 0
  let sy = 0
  for (let i = 0; i < img.data.length; i += 4 * 53) {
    if (img.data[i + 3] < 128) continue
    const c = hueOf(img.data[i], img.data[i + 1], img.data[i + 2])
    if (c.s < 0.15 || c.l < 0.1 || c.l > 0.92) continue
    sx += c.s * Math.cos((c.h * Math.PI) / 180)
    sy += c.s * Math.sin((c.h * Math.PI) / 180)
  }
  return { h: ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360, colored: Math.hypot(sx, sy) > 1e-6 }
}

/**
 * Cor da borracha da empunhadura: grafite (como na referência aprovada), com só um toque do tom
 * principal da arte para combinar com a skin.
 */
export function rubberTone(img: Rgba): C3 {
  const m = mainHue(img)
  return hsl(m.h, m.colored ? 0.06 : 0, 0.22)
}

/** Quanto a borracha deixa a arte aparecer por baixo: nada (borracha de verdade, como na referência). */
export const RUBBER_ART = 0

/** Cores da arte para reusar numa peça: as mais frequentes, bem diferentes entre si. */
export function artSwatches(img: Rgba, max = 6, skip?: (i: number) => boolean): string[] {
  const count = new Map<number, { n: number; r: number; g: number; b: number }>()
  for (let i = 0; i < img.data.length; i += 4 * 29) {
    if (img.data[i + 3] < 128 || skip?.(i / 4)) continue
    const r = img.data[i]
    const g = img.data[i + 1]
    const b = img.data[i + 2]
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
    const c = count.get(key) ?? { n: 0, r: 0, g: 0, b: 0 }
    c.n++
    c.r += r
    c.g += g
    c.b += b
    count.set(key, c)
  }
  const out: C3[] = []
  for (const c of [...count.values()].sort((a, b) => b.n - a.n)) {
    const col: C3 = [Math.round(c.r / c.n), Math.round(c.g / c.n), Math.round(c.b / c.n)]
    if (out.some((o) => Math.abs(o[0] - col[0]) + Math.abs(o[1] - col[1]) + Math.abs(o[2] - col[2]) < 70)) continue
    out.push(col)
    if (out.length >= max) break
  }
  return out.map(toHex)
}

/** Madeiras: natural, nogueira, clara e uma tingida no tom da arte (para combinar com o desenho). */
export function woodTones(img: Rgba): string[] {
  const m = mainHue(img)
  const tinted = m.colored ? hsl(m.h, 0.35, 0.36) : ([120, 84, 52] as C3)
  return ['#8a5a32', '#4e3020', '#c49a6c', toHex(tinted)]
}

export function toHex(c: number[]): string {
  return '#' + c.slice(0, 3).map((v) => clamp(v).toString(16).padStart(2, '0')).join('')
}

export function fromHex(hex: string): C3 {
  const n = parseInt(hex.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
