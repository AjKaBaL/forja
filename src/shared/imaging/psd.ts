// Leitor de PSD (Photoshop) em camadas, sem DOM. Suporta: 8 bits por canal, RGB ou tons de cinza,
// compressão nenhuma ou RLE (PackBits), nome Unicode, opacidade, visibilidade, modo de mesclagem e
// grupos (as pastas viram parte do nome). PSB, 16/32 bits e compressão ZIP são recusados com uma
// mensagem clara (salve como PSD 8 bits ou exporte TGA/PNG).

import type { BlendMode } from '../document'

export interface PsdLayer {
  name: string
  left: number
  top: number
  width: number
  height: number
  /** RGBA 8 bits, width×height. */
  rgba: Uint8Array
  opacity: number
  visible: boolean
  blend: BlendMode
}

export interface PsdFile {
  width: number
  height: number
  /** De baixo para cima (como as camadas do Ateliê). */
  layers: PsdLayer[]
  /** Camadas de ajuste/preenchimento (Inverter, Níveis, Cor sólida...) que não têm pixels: puladas. */
  skipped: string[]
}

/** Chaves de camadas de ajuste e de preenchimento do Photoshop (não têm pixels próprios). */
const ADJUSTMENT_KEYS = new Set(['nvrt', 'levl', 'curv', 'brit', 'hue2', 'hue ', 'blnc', 'vibA', 'mixr', 'selc', 'thrs', 'post', 'grdm', 'phfl', 'expA', 'clrL', 'blwh', 'SoCo', 'GdFl', 'PtFl'])

const BLEND: Record<string, BlendMode> = {
  norm: 'source-over',
  'mul ': 'multiply',
  scrn: 'screen',
  over: 'overlay',
  dark: 'darken',
  lite: 'lighten',
  'div ': 'color-dodge',
  idiv: 'color-burn',
  hLit: 'hard-light',
  sLit: 'soft-light',
  diff: 'difference',
  'hue ': 'hue',
  'sat ': 'saturation',
  colr: 'color',
  'lum ': 'luminosity'
}

class Reader {
  pos = 0
  constructor(private readonly b: Uint8Array) {}
  get length() {
    return this.b.length
  }
  need(n: number) {
    if (this.pos + n > this.b.length) throw new Error('PSD incompleto ou corrompido.')
  }
  u8() {
    this.need(1)
    return this.b[this.pos++]
  }
  u16() {
    this.need(2)
    const v = (this.b[this.pos] << 8) | this.b[this.pos + 1]
    this.pos += 2
    return v
  }
  i16() {
    const v = this.u16()
    return v & 0x8000 ? v - 0x10000 : v
  }
  u32() {
    this.need(4)
    const v = ((this.b[this.pos] << 24) >>> 0) + (this.b[this.pos + 1] << 16) + (this.b[this.pos + 2] << 8) + this.b[this.pos + 3]
    this.pos += 4
    return v
  }
  i32() {
    const v = this.u32()
    return v > 0x7fffffff ? v - 0x100000000 : v
  }
  str(n: number) {
    this.need(n)
    let s = ''
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.b[this.pos + i])
    this.pos += n
    return s
  }
  bytes(n: number) {
    this.need(n)
    const out = this.b.subarray(this.pos, this.pos + n)
    this.pos += n
    return out
  }
  skip(n: number) {
    this.need(n)
    this.pos += n
  }
}

/** Descompacta PackBits (RLE do Photoshop) de `src` em `out` a partir de `outPos`. */
function unpackBits(src: Uint8Array, out: Uint8Array, outPos: number, outLen: number): void {
  let i = 0
  let o = outPos
  const end = outPos + outLen
  while (o < end && i < src.length) {
    const n = src[i++]
    if (n < 128) {
      const len = n + 1
      for (let k = 0; k < len && o < end; k++) out[o++] = src[i++]
    } else if (n > 128) {
      const len = 257 - n
      const v = src[i++]
      for (let k = 0; k < len && o < end; k++) out[o++] = v
    }
    // n === 128: sem operação
  }
}

/** Lê os dados de um canal (w×h) no formato da compressão indicada. */
function readChannel(r: Reader, w: number, h: number, compression: number, dataLen: number): Uint8Array {
  const out = new Uint8Array(w * h)
  if (compression === 0) {
    out.set(r.bytes(w * h))
  } else if (compression === 1) {
    const counts: number[] = []
    for (let y = 0; y < h; y++) counts.push(r.u16())
    for (let y = 0; y < h; y++) unpackBits(r.bytes(counts[y]), out, y * w, w)
    void dataLen
  } else {
    throw new Error('Este PSD usa compressão ZIP, que a Forja não lê. Salve como PSD sem compressão ZIP (padrão do Photoshop) ou exporte em TGA/PNG.')
  }
  return out
}

export function parsePsd(bytes: Uint8Array): PsdFile {
  const r = new Reader(bytes)
  if (r.str(4) !== '8BPS') throw new Error('Não é um arquivo PSD.')
  const version = r.u16()
  if (version !== 1) throw new Error('Arquivos PSB (documento grande) não são suportados. Salve como PSD.')
  r.skip(6)
  const channels = r.u16()
  const height = r.u32()
  const width = r.u32()
  const depth = r.u16()
  const mode = r.u16()
  if (depth !== 8) throw new Error(`PSD com ${depth} bits por canal. Converta para 8 bits (Imagem › Modo › 8 bits/canal) antes de importar.`)
  if (mode !== 3 && mode !== 1) throw new Error('Só PSD em RGB ou tons de cinza (converta CMYK/Lab para RGB).')
  if (width < 1 || height < 1 || width > 16384 || height > 16384) throw new Error('Dimensões do PSD inválidas.')
  r.skip(r.u32()) // color mode data
  r.skip(r.u32()) // image resources
  const lmLen = r.u32()
  const lmEnd = r.pos + lmLen
  const layers: PsdLayer[] = []
  const skipped: string[] = []
  if (lmLen > 0) {
    const liLen = r.u32()
    const liEnd = r.pos + liLen
    if (liLen > 0) {
      const count = Math.abs(r.i16())
      interface Rec {
        top: number
        left: number
        bottom: number
        right: number
        ch: { id: number; len: number }[]
        blend: string
        opacity: number
        hidden: boolean
        name: string
        divider: number
        adjustment: boolean
      }
      const recs: Rec[] = []
      for (let i = 0; i < count; i++) {
        const top = r.i32()
        const left = r.i32()
        const bottom = r.i32()
        const right = r.i32()
        const nch = r.u16()
        const ch: Rec['ch'] = []
        for (let c = 0; c < nch; c++) ch.push({ id: r.i16(), len: r.u32() })
        if (r.str(4) !== '8BIM') throw new Error('Registro de camada inválido no PSD.')
        const blend = r.str(4)
        const opacity = r.u8()
        r.u8() // clipping
        const flags = r.u8()
        r.u8() // filler
        const extraLen = r.u32()
        const extraEnd = r.pos + extraLen
        r.skip(r.u32()) // layer mask
        r.skip(r.u32()) // blending ranges
        const nlen = r.u8()
        let name = r.str(nlen)
        r.skip((4 - ((nlen + 1) % 4)) % 4)
        let divider = 0
        let adjustment = false
        while (r.pos + 12 <= extraEnd) {
          const sig = r.str(4)
          if (sig !== '8BIM' && sig !== '8B64') break
          const key = r.str(4)
          const len = r.u32()
          const start = r.pos
          if (key === 'luni') {
            const n = r.u32()
            let u = ''
            for (let k = 0; k < n; k++) u += String.fromCharCode(r.u16())
            name = u
          } else if (key === 'lsct' || key === 'lsdk') {
            divider = r.u32()
          } else if (ADJUSTMENT_KEYS.has(key)) adjustment = true
          r.pos = start + len + (len % 2)
        }
        r.pos = extraEnd
        recs.push({ top, left, bottom, right, ch, blend, opacity, hidden: (flags & 2) !== 0, name: name.replace(/\0+$/, ''), divider, adjustment })
      }
      // pastas: no PSD a ordem é de baixo para cima e o registro com o nome da pasta vem DEPOIS do
      // conteúdo; percorrendo de cima para baixo dá para saber em que pasta cada camada está.
      const path: string[] = new Array(recs.length).fill('')
      const stack: string[] = []
      for (let i = recs.length - 1; i >= 0; i--) {
        const d = recs[i].divider
        if (d === 1 || d === 2) stack.push(recs[i].name)
        else if (d === 3) stack.pop()
        else path[i] = stack.join(' / ')
      }
      // dados dos canais, na mesma ordem dos registros
      recs.forEach((rec, idx) => {
        const w = rec.right - rec.left
        const h = rec.bottom - rec.top
        const planes = new Map<number, Uint8Array>()
        for (const c of rec.ch) {
          const start = r.pos
          const comp = r.u16()
          const isMask = c.id < -1
          if (!isMask && w > 0 && h > 0) planes.set(c.id, readChannel(r, w, h, comp, c.len - 2))
          r.pos = start + c.len
        }
        if (rec.divider !== 0 || w <= 0 || h <= 0) return
        if (rec.adjustment || !planes.has(0)) {
          skipped.push(rec.name || 'Camada de ajuste')
          return
        }
        const rgba = new Uint8Array(w * h * 4)
        const R = planes.get(0)
        const G = mode === 3 ? planes.get(1) : R
        const B = mode === 3 ? planes.get(2) : R
        const A = planes.get(-1)
        for (let k = 0; k < w * h; k++) {
          rgba[k * 4] = R ? R[k] : 0
          rgba[k * 4 + 1] = G ? G[k] : 0
          rgba[k * 4 + 2] = B ? B[k] : 0
          rgba[k * 4 + 3] = A ? A[k] : 255
        }
        const name = rec.name || 'Camada'
        layers.push({ name: path[idx] ? `${path[idx]} / ${name}` : name, left: rec.left, top: rec.top, width: w, height: h, rgba, opacity: rec.opacity / 255, visible: !rec.hidden, blend: BLEND[rec.blend] ?? 'source-over' })
      })
      r.pos = liEnd
    }
  }
  r.pos = lmEnd
  if (!layers.length) {
    // PSD sem camadas: usa a imagem final (achatada)
    const comp = r.u16()
    const planes: Uint8Array[] = []
    if (comp === 1) {
      const counts: number[] = []
      for (let i = 0; i < channels * height; i++) counts.push(r.u16())
      for (let c = 0; c < channels; c++) {
        const p = new Uint8Array(width * height)
        for (let y = 0; y < height; y++) unpackBits(r.bytes(counts[c * height + y]), p, y * width, width)
        planes.push(p)
      }
    } else if (comp === 0) {
      for (let c = 0; c < channels; c++) planes.push(r.bytes(width * height).slice())
    } else throw new Error('Este PSD usa compressão ZIP, que a Forja não lê.')
    const rgba = new Uint8Array(width * height * 4)
    for (let k = 0; k < width * height; k++) {
      rgba[k * 4] = planes[0][k]
      rgba[k * 4 + 1] = mode === 3 ? planes[1][k] : planes[0][k]
      rgba[k * 4 + 2] = mode === 3 ? planes[2][k] : planes[0][k]
      rgba[k * 4 + 3] = planes[mode === 3 ? 3 : 1]?.[k] ?? 255
    }
    layers.push({ name: 'Imagem', left: 0, top: 0, width, height, rgba, opacity: 1, visible: true, blend: 'source-over' })
  }
  return { width, height, layers, skipped }
}
