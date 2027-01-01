// Análises de imagem sem DOM (testáveis no Node): paleta, contraste, complexidade, emenda de
// padrões repetidos, impressão digital visual e semelhança entre imagens.

export interface Rgba {
  width: number
  height: number
  /** RGBA 8 bits por canal. */
  data: Uint8Array | Uint8ClampedArray
}

export const lum = (r: number, g: number, b: number): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255

/** Reduz para no máximo `max` pixels de lado (vizinho mais próximo; rápido para análises). */
export function downsample(img: Rgba, max: number): Rgba {
  const k = Math.max(1, Math.ceil(Math.max(img.width, img.height) / max))
  if (k === 1) return img
  const w = Math.floor(img.width / k)
  const h = Math.floor(img.height / k)
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = ((y * k) * img.width + x * k) * 4
      out.set(img.data.subarray(s, s + 4), (y * w + x) * 4)
    }
  return { width: w, height: h, data: out }
}

export const toHex = (c: [number, number, number]): string => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')

export function fromHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Paleta dominante (k-means determinístico). Ignora pixels transparentes. Devolve cores e proporção. */
export function extractPalette(img: Rgba, k = 5): { hex: string; share: number }[] {
  const small = downsample(img, 96)
  const px: [number, number, number][] = []
  for (let i = 0; i < small.data.length; i += 4) if (small.data[i + 3] > 16) px.push([small.data[i], small.data[i + 1], small.data[i + 2]])
  if (!px.length) return []
  // sementes espalhadas por luminosidade (determinístico)
  const sorted = [...px].sort((a, b) => lum(...a) - lum(...b))
  const kk = Math.min(k, sorted.length)
  let centers = Array.from({ length: kk }, (_, i) => [...sorted[Math.floor(((i + 0.5) / kk) * sorted.length)]] as [number, number, number])
  const assign = new Int32Array(px.length)
  for (let iter = 0; iter < 12; iter++) {
    for (let i = 0; i < px.length; i++) {
      let best = 0
      let bd = Infinity
      for (let c = 0; c < centers.length; c++) {
        const d = (px[i][0] - centers[c][0]) ** 2 + (px[i][1] - centers[c][1]) ** 2 + (px[i][2] - centers[c][2]) ** 2
        if (d < bd) ((bd = d), (best = c))
      }
      assign[i] = best
    }
    const sum = centers.map(() => [0, 0, 0, 0])
    for (let i = 0; i < px.length; i++) {
      const s = sum[assign[i]]
      s[0] += px[i][0]
      s[1] += px[i][1]
      s[2] += px[i][2]
      s[3]++
    }
    centers = centers.map((c, i) => (sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : c)) as [number, number, number][]
  }
  const counts = centers.map(() => 0)
  for (let i = 0; i < px.length; i++) counts[assign[i]]++
  return centers
    .map((c, i) => ({ hex: toHex(c), share: counts[i] / px.length }))
    .filter((c) => c.share > 0)
    .sort((a, b) => b.share - a.share)
}

export interface ImageStats {
  /** Luminosidade média 0–1. */
  meanLum: number
  /** Contraste (desvio padrão da luminosidade, 0–0.5). */
  contrast: number
  /** Densidade de bordas (0–1): quanto da imagem tem detalhe fino. */
  complexity: number
  /** Saturação média 0–1. */
  saturation: number
  /** Contraste depois de reduzir a imagem (simula ver de longe). */
  distantContrast: number
}

function lumGrid(img: Rgba): Float32Array {
  const g = new Float32Array(img.width * img.height)
  for (let i = 0; i < g.length; i++) g[i] = lum(img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2])
  return g
}

function std(a: Float32Array): { mean: number; sd: number } {
  let m = 0
  for (const v of a) m += v
  m /= a.length || 1
  let s = 0
  for (const v of a) s += (v - m) ** 2
  return { mean: m, sd: Math.sqrt(s / (a.length || 1)) }
}

export function imageStats(img: Rgba): ImageStats {
  const small = downsample(img, 256)
  const g = lumGrid(small)
  const { mean, sd } = std(g)
  let edges = 0
  const w = small.width
  for (let y = 1; y < small.height - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const gx = g[i + 1] - g[i - 1]
      const gy = g[i + w] - g[i - w]
      if (Math.hypot(gx, gy) > 0.12) edges++
    }
  let sat = 0
  for (let i = 0; i < small.data.length; i += 4) {
    const mx = Math.max(small.data[i], small.data[i + 1], small.data[i + 2])
    const mn = Math.min(small.data[i], small.data[i + 1], small.data[i + 2])
    sat += mx ? (mx - mn) / mx : 0
  }
  const far = std(lumGrid(downsample(img, 24)))
  return {
    meanLum: mean,
    contrast: sd,
    complexity: edges / Math.max(1, (small.width - 2) * (small.height - 2)),
    saturation: sat / (small.data.length / 4),
    distantContrast: far.sd
  }
}

/** Diferença média entre as bordas opostas (0 = emenda perfeita, 1 = máxima). */
export function seamScore(img: Rgba): number {
  const { width: w, height: h, data: d } = img
  let diff = 0
  let n = 0
  const px = (x: number, y: number) => (y * w + x) * 4
  for (let y = 0; y < h; y++) {
    const a = px(0, y)
    const b = px(w - 1, y)
    diff += Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2])
    n += 3
  }
  for (let x = 0; x < w; x++) {
    const a = px(x, 0)
    const b = px(x, h - 1)
    diff += Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2])
    n += 3
  }
  return diff / (n * 255)
}

/**
 * Torna a imagem repetível sem emenda: mistura cada pixel com o pixel deslocado em meia imagem,
 * com peso que vai a zero no centro e a um nas bordas. Bordas opostas passam a ser iguais.
 */
export function makeSeamless(img: Rgba, band = 0.25): Rgba {
  const { width: w, height: h, data: d } = img
  const out = new Uint8Array(d.length)
  const wt = (t: number) => {
    // distância até a borda mais próxima, 0 na borda, 0.5 no centro
    const e = Math.min(t, 1 - t)
    return e >= band ? 0 : 0.5 * (1 - e / band) // na borda vale 0.5: as duas metades se encontram iguais
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = Math.max(wt(x / (w - 1)), wt(y / (h - 1)))
      const i = (y * w + x) * 4
      const j = (((y + (h >> 1)) % h) * w + ((x + (w >> 1)) % w)) * 4
      for (let c = 0; c < 4; c++) out[i + c] = Math.round(d[i + c] * (1 - a) + d[j + c] * a)
    }
  // Garante bordas idênticas (a mistura simétrica deixa as duas metades com o mesmo valor).
  for (let y = 0; y < h; y++) {
    const i = y * w * 4
    const j = (y * w + w - 1) * 4
    for (let c = 0; c < 4; c++) out[j + c] = out[i + c] = Math.round((out[i + c] + out[j + c]) / 2)
  }
  for (let x = 0; x < w; x++) {
    const i = x * 4
    const j = ((h - 1) * w + x) * 4
    for (let c = 0; c < 4; c++) out[j + c] = out[i + c] = Math.round((out[i + c] + out[j + c]) / 2)
  }
  return { width: w, height: h, data: out }
}

/** Impressão digital visual (dHash 64 bits, como texto hexadecimal). */
export function dHash(img: Rgba): string {
  const W = 9
  const H = 8
  const g = new Float32Array(W * H)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // média da área correspondente
      const x0 = Math.floor((x / W) * img.width)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) / W) * img.width))
      const y0 = Math.floor((y / H) * img.height)
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) / H) * img.height))
      let s = 0
      let n = 0
      for (let yy = y0; yy < y1; yy += Math.max(1, (y1 - y0) >> 3))
        for (let xx = x0; xx < x1; xx += Math.max(1, (x1 - x0) >> 3)) {
          const i = (yy * img.width + xx) * 4
          s += lum(img.data[i], img.data[i + 1], img.data[i + 2])
          n++
        }
      g[y * W + x] = s / n
    }
  let bits = ''
  for (let y = 0; y < H; y++) for (let x = 0; x < W - 1; x++) bits += g[y * W + x] < g[y * W + x + 1] ? '1' : '0'
  let hex = ''
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16)
  return hex
}

export function hammingHex(a: string, b: string): number {
  let d = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16)
    while (x) ((d += x & 1), (x >>= 1))
  }
  return d
}

/** Histograma de cor (4×4×4) normalizado. */
export function colorHistogram(img: Rgba): number[] {
  const h = new Array(64).fill(0)
  const small = downsample(img, 128)
  let n = 0
  for (let i = 0; i < small.data.length; i += 4) {
    if (small.data[i + 3] < 16) continue
    h[(small.data[i] >> 6) * 16 + (small.data[i + 1] >> 6) * 4 + (small.data[i + 2] >> 6)]++
    n++
  }
  return h.map((v) => v / (n || 1))
}

export interface Fingerprint {
  hash: string
  hist: number[]
}

export const fingerprint = (img: Rgba): Fingerprint => ({ hash: dHash(img), hist: colorHistogram(img) })

/**
 * Semelhança 0–1 entre duas imagens: estrutura (dHash) e cores (interseção de histogramas).
 * Alta semelhança nas duas ao mesmo tempo indica aproximação excessiva.
 */
export function similarity(a: Fingerprint, b: Fingerprint): { structure: number; color: number; overall: number } {
  const structure = 1 - hammingHex(a.hash, b.hash) / 64
  let color = 0
  for (let i = 0; i < 64; i++) color += Math.min(a.hist[i] ?? 0, b.hist[i] ?? 0)
  return { structure, color, overall: Math.sqrt(Math.max(0, structure) * color) }
}

/** A partir de quanto a Forja avisa que o projeto está parecido demais com uma referência. */
export const SIMILARITY_ALERT = 0.82
