// Codificador e decodificador TGA (formato que a Valve pede para as texturas-fonte).

export interface RgbaImage {
  width: number
  height: number
  /** RGBA, 4 bytes por pixel, de cima para baixo. */
  data: Uint8ClampedArray
}

/**
 * Gera TGA sem compressão. 32 bits (com alpha) ou 24 bits (sem alpha), origem embaixo à esquerda,
 * igual aos templates oficiais do Workshop Tools.
 */
export function encodeTga(img: RgbaImage, withAlpha = true): Uint8Array {
  const { width: w, height: h, data } = img
  const bpp = withAlpha ? 4 : 3
  const out = new Uint8Array(18 + w * h * bpp + 26)
  out[2] = 2 // true-color sem compressão
  out[12] = w & 0xff
  out[13] = w >> 8
  out[14] = h & 0xff
  out[15] = h >> 8
  out[16] = bpp * 8
  out[17] = withAlpha ? 8 : 0 // bits de alpha; bit 5 = 0 -> origem embaixo
  let o = 18
  for (let y = h - 1; y >= 0; y--) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      out[o++] = data[i + 2]
      out[o++] = data[i + 1]
      out[o++] = data[i]
      if (withAlpha) out[o++] = data[i + 3]
    }
  }
  // Rodapé TGA 2.0 (sem extensão/desenvolvedor)
  const footer = 'TRUEVISION-XFILE.\0'
  for (let i = 0; i < footer.length; i++) out[o + 8 + i] = footer.charCodeAt(i)
  return out
}

/** Lê TGA true-color/tons de cinza, com ou sem compressão RLE. */
export function decodeTga(buf: Uint8Array): RgbaImage {
  if (buf.length < 18) throw new Error('Arquivo TGA muito curto.')
  const idLen = buf[0]
  const cmapType = buf[1]
  const type = buf[2]
  if (cmapType !== 0 || ![2, 3, 10, 11].includes(type)) throw new Error(`TGA tipo ${type} não suportado (use true-color ou tons de cinza).`)
  const w = buf[12] | (buf[13] << 8)
  const h = buf[14] | (buf[15] << 8)
  const bpp = buf[16] / 8
  if (!w || !h) throw new Error('TGA sem dimensões.')
  const gray = type === 3 || type === 11
  if (gray ? bpp !== 1 : bpp !== 3 && bpp !== 4) throw new Error(`TGA com ${bpp * 8} bits não suportado.`)
  const top = (buf[17] & 0x20) !== 0
  const rle = type >= 10
  const data = new Uint8ClampedArray(w * h * 4)
  let src = 18 + idLen
  const px = new Uint8Array(4)
  const readPixel = () => {
    if (src + bpp > buf.length) throw new Error('TGA cortado.')
    if (gray) {
      px[0] = px[1] = px[2] = buf[src]
      px[3] = 255
    } else {
      px[2] = buf[src]
      px[1] = buf[src + 1]
      px[0] = buf[src + 2]
      px[3] = bpp === 4 ? buf[src + 3] : 255
    }
    src += bpp
  }
  let n = 0
  const put = () => {
    const row = Math.floor(n / w)
    const y = top ? row : h - 1 - row
    data.set(px, (y * w + (n % w)) * 4)
    n++
  }
  while (n < w * h) {
    if (!rle) {
      readPixel()
      put()
      continue
    }
    const head = buf[src++]
    const count = (head & 0x7f) + 1
    if (head & 0x80) {
      readPixel()
      for (let i = 0; i < count && n < w * h; i++) put()
    } else {
      for (let i = 0; i < count && n < w * h; i++) {
        readPixel()
        put()
      }
    }
  }
  return { width: w, height: h, data }
}
