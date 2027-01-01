// Máscara de seleção: um valor de 0 a 255 por pixel (0 = fora, 255 = totalmente dentro).
// Funções puras, sem DOM: usadas pela interface e pelos testes.

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export type SelectionOp = 'replace' | 'add' | 'subtract' | 'intersect'

export class Mask {
  readonly data: Uint8Array
  constructor(
    readonly width: number,
    readonly height: number,
    data?: Uint8Array
  ) {
    this.data = data ?? new Uint8Array(width * height)
    if (this.data.length !== width * height) throw new Error('Tamanho da máscara não confere.')
  }

  static full(w: number, h: number): Mask {
    return new Mask(w, h, new Uint8Array(w * h).fill(255))
  }

  clone(): Mask {
    return new Mask(this.width, this.height, this.data.slice())
  }

  isEmpty(): boolean {
    for (let i = 0; i < this.data.length; i++) if (this.data[i] !== 0) return false
    return true
  }

  /** Retângulo mínimo que contém todos os pixels selecionados (null se vazia). */
  bounds(): Rect | null {
    let minX = this.width,
      minY = this.height,
      maxX = -1,
      maxY = -1
    for (let y = 0; y < this.height; y++) {
      const row = y * this.width
      for (let x = 0; x < this.width; x++) {
        if (this.data[row + x]) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
    }
    return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
  }

  /** Combina outra máscara nesta, conforme o modo (Shift = adicionar, Alt = subtrair...). */
  combine(other: Mask, op: SelectionOp): this {
    const a = this.data
    const b = other.data
    for (let i = 0; i < a.length; i++) {
      switch (op) {
        case 'replace':
          a[i] = b[i]
          break
        case 'add':
          a[i] = Math.max(a[i], b[i])
          break
        case 'subtract':
          a[i] = Math.max(0, a[i] - b[i])
          break
        case 'intersect':
          a[i] = Math.min(a[i], b[i])
          break
      }
    }
    return this
  }

  invert(): this {
    for (let i = 0; i < this.data.length; i++) this.data[i] = 255 - this.data[i]
    return this
  }

  clear(): this {
    this.data.fill(0)
    return this
  }
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

export function rectMask(w: number, h: number, r: Rect): Mask {
  const m = new Mask(w, h)
  const x0 = clamp(Math.round(Math.min(r.x, r.x + r.w)), 0, w)
  const x1 = clamp(Math.round(Math.max(r.x, r.x + r.w)), 0, w)
  const y0 = clamp(Math.round(Math.min(r.y, r.y + r.h)), 0, h)
  const y1 = clamp(Math.round(Math.max(r.y, r.y + r.h)), 0, h)
  for (let y = y0; y < y1; y++) m.data.fill(255, y * w + x0, y * w + x1)
  return m
}

export function ellipseMask(w: number, h: number, r: Rect): Mask {
  const m = new Mask(w, h)
  const rx = Math.abs(r.w) / 2
  const ry = Math.abs(r.h) / 2
  if (rx < 0.5 || ry < 0.5) return m
  const cx = Math.min(r.x, r.x + r.w) + rx
  const cy = Math.min(r.y, r.y + r.h) + ry
  const y0 = clamp(Math.floor(cy - ry), 0, h)
  const y1 = clamp(Math.ceil(cy + ry), 0, h)
  for (let y = y0; y < y1; y++) {
    const dy = (y + 0.5 - cy) / ry
    if (dy * dy > 1) continue
    const span = rx * Math.sqrt(1 - dy * dy)
    const x0 = clamp(Math.round(cx - span), 0, w)
    const x1 = clamp(Math.round(cx + span), 0, w)
    m.data.fill(255, y * w + x0, y * w + x1)
  }
  return m
}

/** Preenche um polígono (laço) pela regra par-ímpar, amostrando o centro de cada pixel. */
export function polygonMask(w: number, h: number, pts: { x: number; y: number }[]): Mask {
  const m = new Mask(w, h)
  if (pts.length < 3) return m
  const xs: number[] = []
  for (let y = 0; y < h; y++) {
    const sy = y + 0.5
    xs.length = 0
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i]
      const b = pts[j]
      if (a.y > sy !== b.y > sy) xs.push(a.x + ((sy - a.y) * (b.x - a.x)) / (b.y - a.y))
    }
    if (xs.length < 2) continue
    xs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = clamp(Math.ceil(xs[k] - 0.5), 0, w)
      const x1 = clamp(Math.floor(xs[k + 1] - 0.5) + 1, 0, w)
      if (x1 > x0) m.data.fill(255, y * w + x0, y * w + x1)
    }
  }
  return m
}

/**
 * Varinha mágica: seleciona pixels com cor parecida à do ponto clicado.
 * contiguous = só a região conectada; tolerance 0–255 (distância máxima por canal, incluindo alpha).
 */
export function magicWandMask(
  rgba: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
  sx: number,
  sy: number,
  tolerance: number,
  contiguous = true
): Mask {
  const m = new Mask(w, h)
  sx = Math.floor(sx)
  sy = Math.floor(sy)
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return m
  const s = (sy * w + sx) * 4
  const r0 = rgba[s],
    g0 = rgba[s + 1],
    b0 = rgba[s + 2],
    a0 = rgba[s + 3]
  const match = (p: number) => {
    const o = p * 4
    return (
      Math.abs(rgba[o] - r0) <= tolerance &&
      Math.abs(rgba[o + 1] - g0) <= tolerance &&
      Math.abs(rgba[o + 2] - b0) <= tolerance &&
      Math.abs(rgba[o + 3] - a0) <= tolerance
    )
  }
  if (!contiguous) {
    for (let p = 0; p < w * h; p++) if (match(p)) m.data[p] = 255
    return m
  }
  const stack = new Int32Array(w * h)
  let top = 0
  stack[top++] = sy * w + sx
  m.data[sy * w + sx] = 255
  while (top > 0) {
    const p = stack[--top]
    const x = p % w
    const y = (p - x) / w
    const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]
    for (const n of nb) {
      if (n >= 0 && !m.data[n] && match(n)) {
        m.data[n] = 255
        stack[top++] = n
      }
    }
  }
  return m
}

/** Desfoque de caixa separável (3 passadas ≈ gaussiano). Usado para suavizar a borda (feather). */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  const size = 2 * r + 1
  for (let y = 0; y < h; y++) {
    let acc = 0
    const row = y * w
    for (let x = -r; x <= r; x++) acc += src[row + clamp(x, 0, w - 1)]
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / size
      acc += src[row + clamp(x + r + 1, 0, w - 1)] - src[row + clamp(x - r, 0, w - 1)]
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0
    for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, h - 1) * w + x]
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / size
      acc += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x]
    }
  }
  return out
}

/** Suaviza a borda da seleção com raio aproximado em pixels. */
export function featherMask(mask: Mask, radius: number): Mask {
  const r = Math.round(radius)
  if (r <= 0) return mask.clone()
  let f: Float32Array = Float32Array.from(mask.data)
  const pass = Math.max(1, Math.round(r / 1.7))
  for (let i = 0; i < 3; i++) f = boxBlur(f, mask.width, mask.height, pass)
  const out = new Mask(mask.width, mask.height)
  for (let i = 0; i < f.length; i++) out.data[i] = Math.round(f[i])
  return out
}

/** Expande (>0) ou contrai (<0) a seleção em N pixels (vizinhança quadrada). */
export function growMask(mask: Mask, px: number): Mask {
  const n = Math.round(Math.abs(px))
  if (n === 0) return mask.clone()
  const grow = px > 0
  const { width: w, height: h } = mask
  const tmp = new Uint8Array(w * h)
  const out = new Mask(w, h)
  const pick = grow ? Math.max : Math.min
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = grow ? 0 : 255
      for (let k = -n; k <= n; k++) v = pick(v, mask.data[y * w + clamp(x + k, 0, w - 1)])
      tmp[y * w + x] = v
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = grow ? 0 : 255
      for (let k = -n; k <= n; k++) v = pick(v, tmp[clamp(y + k, 0, h - 1) * w + x])
      out.data[y * w + x] = v
    }
  return out
}

/** Compacta a máscara (pares valor/repetições) em base64, para salvar seleções no documento. */
export function maskToRle(mask: Mask): string {
  const out: number[] = []
  const d = mask.data
  let i = 0
  while (i < d.length) {
    const v = d[i]
    let n = 1
    while (i + n < d.length && d[i + n] === v && n < 0xffffff) n++
    out.push(v, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff)
    i += n
  }
  let s = ''
  for (let k = 0; k < out.length; k += 0x8000) s += String.fromCharCode(...out.slice(k, k + 0x8000))
  return btoa(s)
}

export function maskFromRle(w: number, h: number, rle: string): Mask {
  const bin = atob(rle)
  const m = new Mask(w, h)
  let p = 0
  for (let k = 0; k + 3 < bin.length; k += 4) {
    const v = bin.charCodeAt(k)
    const n = bin.charCodeAt(k + 1) | (bin.charCodeAt(k + 2) << 8) | (bin.charCodeAt(k + 3) << 16)
    if (p + n > m.data.length) throw new Error('Seleção salva corrompida.')
    m.data.fill(v, p, p + n)
    p += n
  }
  if (p !== m.data.length) throw new Error('Seleção salva com tamanho diferente do documento.')
  return m
}

/** Pixels da borda da seleção (para desenhar o contorno na tela). */
export function edgeMask(mask: Mask): Mask {
  const { width: w, height: h, data } = mask
  const out = new Mask(w, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const inside = data[i] >= 128
      if (!inside) continue
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || data[i - 1] < 128 || data[i + 1] < 128 || data[i - w] < 128 || data[i + w] < 128) out.data[i] = 255
    }
  return out
}
