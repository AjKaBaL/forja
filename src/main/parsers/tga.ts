// Lê o cabeçalho de arquivos TGA (formato que a Valve pede para as texturas-fonte).

export interface TgaHeader {
  imageType: number
  width: number
  height: number
  bitsPerPixel: number
  alphaBits: number
  originTop: boolean
  rle: boolean
}

export function readTgaHeader(buf: Uint8Array): TgaHeader {
  if (buf.length < 18) throw new Error('Arquivo TGA muito curto (menos de 18 bytes).')
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const imageType = buf[2]
  if (![1, 2, 3, 9, 10, 11].includes(imageType)) throw new Error(`Tipo de imagem TGA desconhecido: ${imageType}`)
  const descriptor = buf[17]
  return {
    imageType,
    width: view.getUint16(12, true),
    height: view.getUint16(14, true),
    bitsPerPixel: buf[16],
    alphaBits: descriptor & 0x0f,
    originTop: (descriptor & 0x20) !== 0,
    rle: imageType >= 9
  }
}

export const isPowerOfTwo = (n: number): boolean => n > 0 && (n & (n - 1)) === 0
