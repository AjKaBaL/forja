// Ajustes de imagem aplicados SOMENTE dentro da seleção.
// Regra de ouro: pixel com máscara 0 nunca muda (ver countChangedOutside).

import type { Mask, Rect } from './mask'

export type Channel = 'r' | 'g' | 'b' | 'a'
export const ALL_CHANNELS: Channel[] = ['r', 'g', 'b', 'a']
const CH_INDEX: Record<Channel, number> = { r: 0, g: 1, b: 2, a: 3 }

export type Adjustment =
  | { kind: 'hsl'; hue: number; saturation: number; lightness: number } // hue em graus, sat/luz de -100 a 100
  | { kind: 'brightnessContrast'; brightness: number; contrast: number } // -100 a 100
  | { kind: 'fill'; color: [number, number, number, number] } // RGBA 0–255
  | { kind: 'recolor'; color: [number, number, number] } // troca a cor mantendo luz e sombra (o detalhe continua)
  | { kind: 'blur'; radius: number }
  | { kind: 'sharpen'; amount: number } // 0–200 (%)
  | { kind: 'desaturate' }
  | { kind: 'invert' }
  | { kind: 'posterize'; levels: number } // 2–64 níveis por canal
  | { kind: 'threshold'; level: number } // 0–255: preto e branco
  | { kind: 'levels'; black: number; white: number; gamma: number } // pontos de preto/branco 0–255, gama 0.1–9.99
  | { kind: 'noise'; amount: number; seed: number } // 0–100, ruído reproduzível
  | { kind: 'pixelate'; size: number } // tamanho do bloco em px
  | { kind: 'emboss'; strength: number } // relevo, 0–200 (%)

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h /= 6
  return [h, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255]
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [hue(p, q, h + 1 / 3) * 255, hue(p, q, h) * 255, hue(p, q, h - 1 / 3) * 255]
}

/** Calcula o resultado do ajuste para a região (sem considerar a máscara). */
function computeAdjusted(src: Uint8ClampedArray, w: number, h: number, r: Rect, adj: Adjustment): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src)
  const each = (fn: (o: number) => void) => {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) fn((y * w + x) * 4)
  }
  switch (adj.kind) {
    case 'hsl': {
      const ds = adj.saturation / 100
      const dl = adj.lightness / 100
      each((o) => {
        let [hh, s, l] = rgbToHsl(src[o], src[o + 1], src[o + 2])
        hh = (((hh + adj.hue / 360) % 1) + 1) % 1
        s = ds >= 0 ? s + (1 - s) * ds : s * (1 + ds)
        l = dl >= 0 ? l + (1 - l) * dl : l * (1 + dl)
        const [nr, ng, nb] = hslToRgb(hh, s, l)
        out[o] = nr
        out[o + 1] = ng
        out[o + 2] = nb
      })
      break
    }
    case 'brightnessContrast': {
      const b = adj.brightness * 1.28
      const c = (259 * (adj.contrast * 2.55 + 255)) / (255 * (259 - adj.contrast * 2.55))
      each((o) => {
        for (let k = 0; k < 3; k++) out[o + k] = clamp255(c * (src[o + k] + b - 128) + 128)
      })
      break
    }
    case 'recolor': {
      // brilho médio da área: cada pixel fica com a cor nova na mesma proporção de luz/sombra
      let sum = 0
      let n = 0
      each((o) => {
        if (src[o + 3] < 8) return
        sum += 0.2126 * src[o] + 0.7152 * src[o + 1] + 0.0722 * src[o + 2]
        n++
      })
      const mean = n ? sum / n : 128
      each((o) => {
        const l = 0.2126 * src[o] + 0.7152 * src[o + 1] + 0.0722 * src[o + 2]
        const k = Math.min(1.8, Math.max(0.2, l / Math.max(1, mean)))
        out[o] = clamp255(adj.color[0] * k)
        out[o + 1] = clamp255(adj.color[1] * k)
        out[o + 2] = clamp255(adj.color[2] * k)
      })
      break
    }
    case 'fill':
      each((o) => {
        out[o] = adj.color[0]
        out[o + 1] = adj.color[1]
        out[o + 2] = adj.color[2]
        out[o + 3] = adj.color[3]
      })
      break
    case 'desaturate':
      each((o) => {
        const l = 0.2126 * src[o] + 0.7152 * src[o + 1] + 0.0722 * src[o + 2]
        out[o] = out[o + 1] = out[o + 2] = l
      })
      break
    case 'invert':
      each((o) => {
        out[o] = 255 - src[o]
        out[o + 1] = 255 - src[o + 1]
        out[o + 2] = 255 - src[o + 2]
      })
      break
    case 'posterize': {
      const n = Math.max(2, Math.min(64, Math.round(adj.levels)))
      const step = 255 / (n - 1)
      each((o) => {
        for (let k = 0; k < 3; k++) out[o + k] = Math.round(Math.round(src[o + k] / step) * step)
      })
      break
    }
    case 'threshold':
      each((o) => {
        const l = 0.2126 * src[o] + 0.7152 * src[o + 1] + 0.0722 * src[o + 2]
        out[o] = out[o + 1] = out[o + 2] = l >= adj.level ? 255 : 0
      })
      break
    case 'levels': {
      const lo = Math.max(0, Math.min(254, adj.black))
      const hi = Math.max(lo + 1, Math.min(255, adj.white))
      const g = 1 / Math.max(0.1, Math.min(9.99, adj.gamma))
      const lut = new Uint8ClampedArray(256)
      for (let v = 0; v < 256; v++) lut[v] = clamp255(Math.pow(Math.min(1, Math.max(0, (v - lo) / (hi - lo))), g) * 255)
      each((o) => {
        for (let k = 0; k < 3; k++) out[o + k] = lut[src[o + k]]
      })
      break
    }
    case 'noise': {
      // gerador determinístico: o mesmo "seed" dá sempre o mesmo ruído (desfazer/refazer iguais)
      let a = (adj.seed >>> 0) + 0x9e3779b9
      const rnd = () => {
        a = (a + 0x6d2b79f5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
      const amp = (adj.amount / 100) * 127
      each((o) => {
        const d = (rnd() * 2 - 1) * amp
        for (let k = 0; k < 3; k++) out[o + k] = clamp255(src[o + k] + d)
      })
      break
    }
    case 'pixelate': {
      const b = Math.max(2, Math.round(adj.size))
      each((o) => {
        const p = o / 4
        const x = p % w
        const y = (p - x) / w
        const cx = Math.min(w - 1, Math.floor(x / b) * b + (b >> 1))
        const cy = Math.min(h - 1, Math.floor(y / b) * b + (b >> 1))
        const q = (cy * w + cx) * 4
        for (let k = 0; k < 4; k++) out[o + k] = src[q + k]
      })
      break
    }
    case 'emboss': {
      const s = adj.strength / 100
      each((o) => {
        const p = o / 4
        const x = p % w
        const y = (p - x) / w
        const a1 = ((Math.max(0, y - 1) * w + Math.max(0, x - 1)) * 4) | 0
        const b1 = ((Math.min(h - 1, y + 1) * w + Math.min(w - 1, x + 1)) * 4) | 0
        for (let k = 0; k < 3; k++) out[o + k] = clamp255(src[o + k] + (src[b1 + k] - src[a1 + k]) * s)
      })
      break
    }
    case 'blur':
    case 'sharpen': {
      const radius = adj.kind === 'blur' ? Math.max(1, Math.round(adj.radius)) : 1
      // Amostra além da seleção para a borda não escurecer; só escreve dentro de r.
      const x0 = Math.max(0, r.x - radius),
        x1 = Math.min(w, r.x + r.w + radius)
      const y0 = Math.max(0, r.y - radius),
        y1 = Math.min(h, r.y + r.h + radius)
      const bw = x1 - x0,
        bh = y1 - y0
      const tmp = new Float32Array(bw * bh * 4)
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const acc = [0, 0, 0, 0]
          let n = 0
          for (let k = -radius; k <= radius; k++) {
            const xx = x + k
            if (xx < 0 || xx >= w) continue
            const o = (y * w + xx) * 4
            for (let c = 0; c < 4; c++) acc[c] += src[o + c]
            n++
          }
          const t = ((y - y0) * bw + (x - x0)) * 4
          for (let c = 0; c < 4; c++) tmp[t + c] = acc[c] / n
        }
      each((o) => {
        const p = o / 4
        const x = p % w
        const y = (p - x) / w
        const acc = [0, 0, 0, 0]
        let n = 0
        for (let k = -radius; k <= radius; k++) {
          const yy = y + k
          if (yy < y0 || yy >= y1) continue
          const t = ((yy - y0) * bw + (x - x0)) * 4
          for (let c = 0; c < 4; c++) acc[c] += tmp[t + c]
          n++
        }
        for (let c = 0; c < 4; c++) {
          const blurred = acc[c] / n
          out[o + c] = adj.kind === 'blur' ? blurred : clamp255(src[o + c] + (src[o + c] - blurred) * (adj.amount / 100))
        }
      })
      break
    }
  }
  return out
}

/**
 * Aplica um ajuste dentro da máscara. Mistura proporcional ao valor da máscara (borda suave),
 * só nos canais escolhidos. Devolve a região alterada (para o histórico) ou null se nada mudou.
 */
export function applyAdjustment(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
  mask: Mask,
  adj: Adjustment,
  channels: Channel[] = ALL_CHANNELS
): Rect | null {
  const r = mask.bounds()
  if (!r) return null
  const adjusted = computeAdjusted(pixels, w, h, r, adj)
  const chans = channels.map((c) => CH_INDEX[c])
  for (let y = r.y; y < r.y + r.h; y++)
    for (let x = r.x; x < r.x + r.w; x++) {
      const p = y * w + x
      const m = mask.data[p]
      if (m === 0) continue
      const o = p * 4
      for (const c of chans) pixels[o + c] = m === 255 ? adjusted[o + c] : Math.round(pixels[o + c] + ((adjusted[o + c] - pixels[o + c]) * m) / 255)
    }
  return r
}

/** Conta pixels que mudaram onde a máscara é 0. Deve ser sempre 0 — é a garantia do Retoque. */
export function countChangedOutside(before: Uint8ClampedArray, after: Uint8ClampedArray, mask: Mask): number {
  let n = 0
  for (let p = 0; p < mask.data.length; p++) {
    if (mask.data[p] !== 0) continue
    const o = p * 4
    if (before[o] !== after[o] || before[o + 1] !== after[o + 1] || before[o + 2] !== after[o + 2] || before[o + 3] !== after[o + 3]) n++
  }
  return n
}

/** Copia uma região retangular (para desfazer/refazer sem guardar a imagem inteira). */
export function copyRegion(pixels: Uint8ClampedArray, w: number, r: Rect): Uint8ClampedArray {
  const out = new Uint8ClampedArray(r.w * r.h * 4)
  for (let y = 0; y < r.h; y++) out.set(pixels.subarray(((r.y + y) * w + r.x) * 4, ((r.y + y) * w + r.x + r.w) * 4), y * r.w * 4)
  return out
}

export function pasteRegion(pixels: Uint8ClampedArray, w: number, r: Rect, region: Uint8ClampedArray): void {
  for (let y = 0; y < r.h; y++) pixels.set(region.subarray(y * r.w * 4, (y + 1) * r.w * 4), ((r.y + y) * w + r.x) * 4)
}
