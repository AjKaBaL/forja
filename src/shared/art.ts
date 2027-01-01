// Direção de arte das skins automáticas, a partir das skins lançadas no jogo:
// - UMA cor principal dominante, uma versão profunda dela, um escuro neutro e UM destaque usado com
//   parcimônia (linhas finas, símbolos pequenos) — nada de 4 cores com o mesmo peso;
// - visuais com identidade (imperial, pixel/glitch, garras, labaredas, ornamento gravado, limpo);
// - textura de material (manchado suave + grão), para não parecer plástico liso.
// Funções puras (sem DOM): testadas no Node.

import { Canvas, rng } from './livery'
import type { Rgba } from './imaging/analysis'

type C3 = [number, number, number]
type P = [number, number]

export type ArtKind = 'imperial' | 'pixel' | 'garras' | 'labaredas' | 'ornamento' | 'limpo'
export const ART_LABELS: Record<ArtKind, string> = {
  imperial: 'Imperial (fundo profundo, filetes e símbolos no destaque)',
  pixel: 'Pixel / glitch (camuflagem digital)',
  garras: 'Garras (rasgos em diagonal)',
  labaredas: 'Labaredas (chamas vindo da coronha)',
  ornamento: 'Ornamento gravado (arabescos)',
  limpo: 'Limpo (cor sólida em dois tons e filete)'
}

// ---------------- cor ----------------

function rgbToHsl([r, g, b]: C3): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  if (mx === mn) return [0, 0, l]
  const d = mx - mn
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}
function hslToRgb(h: number, s: number, l: number): C3 {
  h = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}
const hex = (h: string): C3 => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim())
  if (!m) return [128, 128, 128]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const hueDist = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

export interface ArtPalette {
  /** Cor principal (domina a arma). */
  base: C3
  /** A principal mais profunda (sombras, painéis secundários). */
  deep: C3
  /** A principal mais clara (realces). */
  light: C3
  /** Escuro neutro levemente tingido (contornos, peças escuras). */
  ink: C3
  /** Destaque: só em linhas finas e detalhes pequenos. */
  accent: C3
  /** Claro neutro (marfim) para detalhes mínimos. */
  ivory: C3
}

/**
 * Paleta com hierarquia a partir das cores sugeridas: a primeira cor saturada vira a principal; o
 * destaque é a cor de matiz mais distante (ou dourado, se todas forem parecidas).
 */
export function artPalette(hexes: string[]): ArtPalette {
  const cols = (hexes.length ? hexes : ['#1f3a8a', '#f2b632']).map(hex)
  const hsl = cols.map(rgbToHsl)
  const mainIdx = Math.max(0, hsl.findIndex(([, s, l]) => s > 0.25 && l > 0.12 && l < 0.85))
  const [h0, s0, l0] = hsl[mainIdx]
  // paleta clara (pastel, conto de fadas, candy): mantém os tons claros em vez de escurecer tudo
  const pastel = hsl.reduce((t, [, , l]) => t + l, 0) / hsl.length > 0.68
  const base = pastel ? hslToRgb(h0, Math.min(0.6, Math.max(0.35, s0)), 0.74) : hslToRgb(h0, Math.max(0.55, Math.min(0.85, s0)), Math.max(0.3, Math.min(0.52, l0)))
  const deep = pastel ? hslToRgb(h0, 0.42, 0.5) : hslToRgb(h0, Math.max(0.5, Math.min(0.8, s0)), 0.16)
  const light = pastel ? hslToRgb(h0, 0.55, 0.88) : hslToRgb(h0, Math.max(0.35, s0 * 0.7), 0.72)
  const ink = pastel ? hslToRgb(h0, 0.3, 0.24) : hslToRgb(h0, 0.25, 0.07)
  let accentH = (h0 + 180 + 40) % 360
  let accentS = 0.8
  let best = -1
  hsl.forEach(([h, s, l], i) => {
    if (i === mainIdx || s < 0.3 || l < 0.15) return
    const d = hueDist(h, h0)
    if (d > 45 && d > best) {
      best = d
      accentH = h
      accentS = Math.max(0.75, s)
    }
  })
  if (best < 0) accentH = 42 // dourado
  const accent = hslToRgb(accentH, pastel ? Math.min(accentS, 0.7) : accentS, pastel ? 0.66 : 0.56)
  const ivory = hslToRgb(h0, 0.2, 0.9)
  return { base, deep, light, ink, accent, ivory }
}

/** Ordem esperada pelos desenhos antigos e pelas ilustrações: [escuro, principal, profunda, destaque]. */
export function paletteHexes(p: ArtPalette): string[] {
  const h = (c: C3) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
  return [h(p.ink), h(p.base), h(p.deep), h(p.accent)]
}

// ---------------- ruído ----------------

function valueNoise(seed: number) {
  const hash = (x: number, y: number) => {
    let h = (x * 374761393 + y * 668265263 + seed * 2246822519) | 0
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  return (x: number, y: number) => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const fx = x - xi
    const fy = y - yi
    const sx = fx * fx * (3 - 2 * fx)
    const sy = fy * fy * (3 - 2 * fy)
    const a = hash(xi, yi) + (hash(xi + 1, yi) - hash(xi, yi)) * sx
    const b = hash(xi, yi + 1) + (hash(xi + 1, yi + 1) - hash(xi, yi + 1)) * sx
    return a + (b - a) * sy
  }
}

/** Textura de material: manchado suave + grão fino (±% do brilho). */
export function materialGrain(cv: Canvas, seed: number, mottle = 0.07, grain = 0.035): void {
  const n1 = valueNoise(seed)
  const n2 = valueNoise(seed + 99)
  const r = rng(seed + 5)
  const W = cv.width
  const H = cv.height
  const d = cv.data
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4
      if (!d[o + 3]) continue
      const m = (n1((x / H) * 6, (y / H) * 6) * 0.65 + n2((x / H) * 18, (y / H) * 18) * 0.35 - 0.5) * 2 * mottle
      const g = (r() - 0.5) * 2 * grain
      const k = 1 + m + g
      d[o] = Math.min(255, d[o] * k)
      d[o + 1] = Math.min(255, d[o + 1] * k)
      d[o + 2] = Math.min(255, d[o + 2] * k)
    }
}

// ---------------- desenhos ----------------

const bez = (a: P, b: P, c: P, e: P, n = 20): P[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    const u = 1 - t
    return [u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * e[0], u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * e[1]]
  })

export interface ArtOptions {
  kind: ArtKind
  palette: ArtPalette
  seed: number
  /** true se o cano fica no fim do comprimento (u = 1); os desenhos com direção partem da coronha. */
  muzzleAtMax?: boolean
}

/** Desenho da arma vista de lado (u = comprimento 0–1, v = altura, 0 = topo). */
export function artDesign(width: number, height: number, o: ArtOptions): Rgba {
  const cv = new Canvas(width, height)
  const p = o.palette
  const r = rng(o.seed * 7919 + 3)
  const ar = width / height
  // u medido a partir da coronha (0) até o cano (1)
  const fromStock = (u: number) => (o.muzzleAtMax === false ? 1 - u : u)
  const U = (u: number) => fromStock(u)
  const thin = 0.012

  const gradient = (top: C3, bottom: C3) => {
    for (let y = 0; y < height; y++) {
      const t = y / height
      const c: C3 = [top[0] + (bottom[0] - top[0]) * t, top[1] + (bottom[1] - top[1]) * t, top[2] + (bottom[2] - top[2]) * t]
      for (let x = 0; x < width; x++) cv.blend(y * width + x, c, 1)
    }
  }

  switch (o.kind) {
    case 'imperial': {
      gradient(p.base, p.deep)
      // painéis art déco em profundo, com filete de destaque
      for (let i = 0; i < 5; i++) {
        const u = 0.08 + i * 0.2 + r() * 0.05
        const w = 0.06 + r() * 0.05
        const tri: P[] = [[U(u), 1.02], [U(u + w), 1.02], [U(u + w / 2), 0.55 + r() * 0.25]]
        cv.poly(tri, p.deep)
        cv.outline(tri, thin * 0.6, p.accent)
      }
      // filetes longitudinais
      for (const v of [0.12, 0.16, 0.88]) cv.line([0, v], [1, v], v === 0.16 ? thin * 0.5 : thin, p.accent, 0.95)
      // raios finos saindo do centro de interesse
      const cu = U(0.55)
      for (let k = 0; k < 28; k++) {
        const a = (k / 28) * Math.PI * 2
        cv.line([cu + Math.cos(a) * 0.05, 0.5 + Math.sin(a) * 0.05 * ar], [cu + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5 * ar], thin * 0.35, p.accent, 0.35)
      }
      // símbolos pequenos espalhados (triângulos, losangos, estrelas)
      for (let i = 0; i < 38; i++) {
        const x = r()
        const y = 0.2 + r() * 0.65
        const s = 0.004 + r() * 0.009
        const c = r() < 0.75 ? p.accent : p.ivory
        const k = Math.floor(r() * 3)
        const sv = s * ar
        if (k === 0) cv.poly([[x, y - sv], [x + s, y + sv], [x - s, y + sv]], c)
        else if (k === 1) cv.poly([[x, y - sv], [x + s, y], [x, y + sv], [x - s, y]], c)
        else cv.poly([[x, y - sv * 1.4], [x + s * 0.3, y - sv * 0.3], [x + s * 1.4, y], [x + s * 0.3, y + sv * 0.3], [x, y + sv * 1.4], [x - s * 0.3, y + sv * 0.3], [x - s * 1.4, y], [x - s * 0.3, y - sv * 0.3]], c)
      }
      materialGrain(cv, o.seed, 0.06, 0.03)
      break
    }
    case 'pixel': {
      cv.fill(p.base)
      const cell = Math.max(4, Math.round(height / 34))
      const n1 = valueNoise(o.seed)
      const n2 = valueNoise(o.seed + 7)
      for (let gy = 0; gy < height; gy += cell)
        for (let gx = 0; gx < width; gx += cell) {
          const a = n1(gx / (cell * 7), gy / (cell * 7))
          const b = n2(gx / (cell * 4), gy / (cell * 4))
          let c: C3 | null = null
          if (a > 0.66) c = p.deep
          else if (a > 0.56) c = p.light
          if (b > 0.86) c = p.ink
          if (r() < 0.006) c = p.accent
          if (!c) continue
          for (let y = gy; y < Math.min(height, gy + cell); y++) for (let x = gx; x < Math.min(width, gx + cell); x++) cv.blend(y * width + x, c, 1)
        }
      // faixas de "glitch": linhas deslocadas na cor de destaque
      for (let i = 0; i < 4; i++) {
        const y = 0.15 + r() * 0.7
        const u0 = r() * 0.6
        cv.poly([[u0, y], [u0 + 0.12 + r() * 0.2, y], [u0 + 0.12 + r() * 0.2, y + cell / height], [u0, y + cell / height]], i % 2 ? p.accent : p.ink)
      }
      materialGrain(cv, o.seed, 0.05, 0.03)
      break
    }
    case 'garras': {
      gradient(p.deep, p.ink)
      materialGrain(cv, o.seed, 0.09, 0.04)
      // grupos de 3–4 rasgos afilados, em curva, na cor principal com borda de destaque
      for (let gI = 0; gI < 5; gI++) {
        const u0 = 0.05 + gI * 0.2 + r() * 0.06
        const ang = -0.9 + r() * 0.5
        const len = 0.25 + r() * 0.15
        const n = 3 + Math.floor(r() * 2)
        for (let k = 0; k < n; k++) {
          const off = k * 0.035
          const a: P = [u0 + off, 0.05 + r() * 0.1]
          const e: P = [u0 + off + Math.cos(ang) * len, 0.95]
          const path = bez(a, [a[0] + 0.05, 0.35], [e[0] - 0.02, 0.65], e, 24)
          const left: P[] = []
          const right: P[] = []
          path.forEach((pt, i) => {
            const t = i / (path.length - 1)
            const w = 0.022 * Math.sin(Math.PI * t) + 0.002
            left.push([pt[0] - w, pt[1]])
            right.push([pt[0] + w, pt[1]])
          })
          const shape = [...left, ...right.reverse()]
          cv.poly(shape, p.base)
          cv.outline(shape, thin * 0.35, p.accent)
        }
      }
      break
    }
    case 'labaredas': {
      gradient(p.ink, p.deep)
      materialGrain(cv, o.seed, 0.08, 0.04)
      // labaredas saindo da coronha em direção ao cano, em 3 camadas
      // línguas de fogo onduladas: saem da coronha, ondulam e se enrolam na ponta
      const tongues = Array.from({ length: 7 }, (_, i) => ({ v: 0.2 + (i / 6) * 0.68, reach: 0.4 + r() * 0.3, lift: 0.1 + r() * 0.15, ph: r() * 6, w: 0.07 + r() * 0.04 }))
      const tongue = (f: (typeof tongues)[number], widthK: number, lenK: number): P[] => {
        const left: P[] = []
        const right: P[] = []
        const n = 40
        for (let i = 0; i <= n; i++) {
          const t = i / n
          const x = f.reach * lenK * t
          const y = f.v - f.lift * t * t + Math.sin(t * Math.PI * 2.4 + f.ph) * 0.05 * (1 - t * 0.5)
          const w = f.w * widthK * Math.pow(1 - t, 0.75) * (1 + 0.25 * Math.sin(t * Math.PI * 4 + f.ph))
          // a ponta curva para cima
          const curl = t > 0.8 ? (t - 0.8) * 0.4 : 0
          left.push([U(x), y - w - curl])
          right.push([U(x), y + w - curl])
        }
        return [...left, ...right.reverse()]
      }
      for (const f of tongues) {
        const outer = tongue(f, 1, 1)
        cv.poly(outer, p.base)
        cv.outline(outer, thin * 0.45, p.ink)
      }
      for (const f of tongues) cv.poly(tongue(f, 0.55, 0.8), p.accent)
      for (const f of tongues) cv.poly(tongue(f, 0.22, 0.55), p.ivory)
      break
    }
    case 'ornamento': {
      gradient(p.base, p.deep)
      // arabescos: espirais e folhas em grade, em linha fina de destaque
      const step = 0.24
      for (let gy = 0; gy < 1 + step; gy += step * 0.9)
        for (let gx = 0; gx < 1 + step / ar; gx += step / ar) {
          const cx = gx + (Math.round(gy / step) % 2 ? step / ar / 2 : 0)
          const cy = gy
          const spiral: P[] = []
          for (let t = 0; t < 3.2 * Math.PI; t += 0.15) {
            const rr = 0.012 + t * 0.006
            spiral.push([cx + (Math.cos(t) * rr) / ar, cy + Math.sin(t) * rr])
          }
          cv.stroke(spiral, thin * 0.45, p.accent, 0.75)
          const leaf = bez([cx, cy + 0.07], [cx + 0.03 / ar, cy + 0.02], [cx + 0.08 / ar, cy + 0.05], [cx + 0.09 / ar, cy + 0.1], 12)
          cv.stroke(leaf, thin * 0.4, p.accent, 0.8)
        }
      for (const v of [0.08, 0.92]) {
        cv.line([0, v], [1, v], thin * 1.6, p.accent)
        cv.line([0, v + (v < 0.5 ? 0.025 : -0.025)], [1, v + (v < 0.5 ? 0.025 : -0.025)], thin * 0.4, p.accent)
      }
      materialGrain(cv, o.seed, 0.08, 0.04)
      break
    }
    case 'limpo':
    default: {
      cv.fill(p.base)
      // dois tons: a parte de baixo na cor profunda, com corte em ângulo
      const cut = 0.42 + r() * 0.08
      cv.poly([[U(0), cut + 0.12], [U(1), cut - 0.12], [U(1), 1.05], [U(0), 1.05]], p.deep)
      cv.line([U(0), cut + 0.12 - 0.03], [U(1), cut - 0.12 - 0.03], thin * 0.6, p.accent)
      // marca pequena: divisas
      for (let k = 0; k < 3; k++) {
        const x = U(0.12 + k * 0.018)
        cv.poly([[x, 0.3], [x + 0.012, 0.36], [x, 0.42], [x - 0.006, 0.42], [x + 0.006, 0.36], [x - 0.006, 0.3]], p.accent)
      }
      materialGrain(cv, o.seed, 0.05, 0.025)
      break
    }
  }
  return { width, height, data: cv.data }
}
