// Correções automáticas usadas na criação de skins por IA. Seguem as regras oficiais de rules/:
// faixa de brilho do albedo, sem cores extremas, padrão sem emenda e área da arma toda pintada.
// Funções puras (sem DOM): testadas no Node.

import { lum, makeSeamless, type Rgba } from './imaging/analysis'

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v))

/** Percentil (0–1) da luminosidade (0–255) dos pixels opacos. */
function lumPercentile(img: Rgba, p: number): number {
  const hist = new Array(256).fill(0)
  let n = 0
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < 128) continue
    hist[Math.round(lum(img.data[i], img.data[i + 1], img.data[i + 2]) * 255)]++
    n++
  }
  let acc = 0
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= p * n) return v
  }
  return 255
}

/**
 * Traz o brilho para a faixa oficial (regra texture.albedo_range): estica/comprime os níveis para que
 * do 1º ao 99º percentil caiba entre `lo` e `hi`. Só o brilho muda: a saturação das cores é mantida.
 */
export function fitAlbedoRange(img: Rgba, lo: number, hi: number): Rgba {
  const p1 = lumPercentile(img, 0.01)
  const p99 = lumPercentile(img, 0.99)
  const out = new Uint8Array(img.data)
  if (p1 >= lo && p99 <= hi) return { ...img, data: out }
  const span = Math.max(1, p99 - p1)
  const k = Math.min(1, (hi - lo) / span) // só comprime, nunca aumenta o contraste
  // desloca só o necessário para caber (não recentraliza: uma cor escura não vira um tom lavado)
  const top = p1 + span * k
  const shift = p1 < lo ? lo - p1 : top > hi ? hi - top : 0
  // mexe só no brilho (luminância) e mantém a diferença de cada canal: a cor não perde saturação
  for (let i = 0; i < out.length; i += 4) {
    const r = img.data[i]
    const g = img.data[i + 1]
    const b = img.data[i + 2]
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const nl = p1 + (l - p1) * k + shift
    out[i] = clamp(nl + (r - l))
    out[i + 1] = clamp(nl + (g - l))
    out[i + 2] = clamp(nl + (b - l))
  }
  return { ...img, data: out }
}

/** Tira preto puro, branco puro e cor 100% saturada (regra texture.extreme_colors). */
export function softenExtremes(img: Rgba): Rgba {
  const out = new Uint8Array(img.data)
  for (let i = 0; i < out.length; i += 4) {
    let r = img.data[i]
    let g = img.data[i + 1]
    let b = img.data[i + 2]
    const mx = Math.max(r, g, b)
    const mn = Math.min(r, g, b)
    if (mx > 200 && (mx - mn) / mx > 0.95) {
      // dessatura um pouco a cor estourada
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
      r = r * 0.9 + l * 0.1
      g = g * 0.9 + l * 0.1
      b = b * 0.9 + l * 0.1
    }
    out[i] = clamp(Math.min(240, Math.max(16, r)))
    out[i + 1] = clamp(Math.min(240, Math.max(16, g)))
    out[i + 2] = clamp(Math.min(240, Math.max(16, b)))
  }
  return { ...img, data: out }
}

/** Corta uma borda de cada lado (ex.: tirar a marca que alguns serviços grátis põem no canto). */
export function cropBorder(img: Rgba, fraction: number): Rgba {
  const bx = Math.floor(img.width * fraction)
  const by = Math.floor(img.height * fraction)
  const w = img.width - 2 * bx
  const h = img.height - 2 * by
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) out.set(img.data.subarray(((y + by) * img.width + bx) * 4, ((y + by) * img.width + bx + w) * 4), y * w * 4)
  return { width: w, height: h, data: out }
}

/** Redimensiona (bilinear) para w×h. */
export function resize(img: Rgba, w: number, h: number): Rgba {
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.height - 1, ((y + 0.5) * img.height) / h - 0.5)
    const y0 = Math.max(0, Math.floor(sy))
    const y1 = Math.min(img.height - 1, y0 + 1)
    const fy = Math.max(0, sy - y0)
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.width - 1, ((x + 0.5) * img.width) / w - 0.5)
      const x0 = Math.max(0, Math.floor(sx))
      const x1 = Math.min(img.width - 1, x0 + 1)
      const fx = Math.max(0, sx - x0)
      for (let c = 0; c < 4; c++) {
        const a = img.data[(y0 * img.width + x0) * 4 + c] * (1 - fx) + img.data[(y0 * img.width + x1) * 4 + c] * fx
        const b = img.data[(y1 * img.width + x0) * 4 + c] * (1 - fx) + img.data[(y1 * img.width + x1) * 4 + c] * fx
        out[(y * w + x) * 4 + c] = clamp(a * (1 - fy) + b * fy)
      }
    }
  }
  return { width: w, height: h, data: out }
}

/**
 * Monta a textura do documento a partir de um padrão gerado: torna sem emenda e repete `repeats`
 * vezes em cada direção. Repetir garante que toda ilha UV da arma recebe pintura (nada vazio) e
 * que as bordas da textura continuam umas nas outras.
 */
export function tilePattern(pattern: Rgba, size: number, repeats: number): Rgba {
  const tile = Math.max(8, Math.round(size / Math.max(1, repeats)))
  const t = resize(makeSeamless(pattern), tile, tile)
  const out = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const s = ((y % tile) * tile + (x % tile)) * 4
      out.set(t.data.subarray(s, s + 4), (y * size + x) * 4)
      out[(y * size + x) * 4 + 3] = 255
    }
  return { width: size, height: size, data: out }
}

/**
 * Para estilos de "pintura por números" (Hydrographic, Spray-Paint, Anodized Multicolored/Airbrushed):
 * o padrão é uma MÁSCARA, não cor. Divide a imagem em 4 faixas de luminosidade: a mais escura vira a
 * base (preto) e as outras viram os canais R, G e B — as cores vêm da paleta do acabamento.
 */
export function toPaintByNumber(img: Rgba): Rgba {
  const out = new Uint8Array(img.data.length)
  const q = [lumPercentile(img, 0.25), lumPercentile(img, 0.5), lumPercentile(img, 0.75)]
  for (let i = 0; i < out.length; i += 4) {
    const l = lum(img.data[i], img.data[i + 1], img.data[i + 2]) * 255
    const band = l <= q[0] ? 0 : l <= q[1] ? 1 : l <= q[2] ? 2 : 3
    out[i] = band === 1 ? 255 : 0
    out[i + 1] = band === 2 ? 255 : 0
    out[i + 2] = band === 3 ? 255 : 0
    out[i + 3] = 255
  }
  return { width: img.width, height: img.height, data: out }
}

/** Quatro cores para Base/R/G/B a partir de uma paleta (completa ou repete quando faltam). */
export function fourColors(palette: string[]): [number, number, number][] {
  const rgb = palette
    .map((h) => /^#?([0-9a-f]{6})$/i.exec(h.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => {
      const n = parseInt(m[1], 16)
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as [number, number, number]
    })
  if (!rgb.length) return [
    [60, 60, 60],
    [120, 120, 120],
    [180, 180, 180],
    [220, 220, 220]
  ]
  return [0, 1, 2, 3].map((i) => rgb[i % rgb.length])
}
