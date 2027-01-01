// Peças da máscara "sem pintura" oficial da arma (`TextureNoPaint1`: na AWP, cano, carregador, apoio do
// rosto, ferrolho e bipé). O nome engana: o jogo PINTA essas peças, desde que o alpha do padrão ali seja
// baixo. Regra lida do shader do CS2 (csgo_customweapon, estilos Custom Paint Job e Gunsmith):
//
//   s = smoothstep(0, 0,5, alpha)
//   tinta removida = smoothstep(0,56, 0,74, ((semPintura + desgaste × cavidade) × (1 + 6 × desgasteDaCópia) + máscara) × s)
//
// Com alpha 255 (o que a Forja gravava) a cor some já na cópia nova e aparece a de fábrica; com alpha
// baixo a cor fica. As AWPs oficiais usam de 0 a 40 (Printstream, Queen's Gambit, Crakow).

import { alphaMasked } from './finishModel'
import type { Raster } from './finishModel'

/** Alpha gravado nas peças "sem pintura": a cor aguenta até a Veterana de Guerra e só risca nas quinas. */
export const NO_PAINT_ALPHA = 16

/** Estilos com arte no UV em que a regra acima vale (os outros ignoram a arte nessas peças). */
export const paintsEverywhere = (styleCode: string): boolean => styleCode === 'cu' || styleCode === 'gs'

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Quanto da cor some (0–1) numa peça "sem pintura", pelo alpha do padrão (0–255) e o desgaste da cópia (0–1). */
export function noPaintRemoved(alpha: number, wear: number): number {
  return smooth(0.56, 0.74, (1 + 6 * wear) * smooth(0, 0.5, alpha / 255))
}

/**
 * Baixa o alpha (RGBA, valor no canal `channel`) só nas peças "sem pintura". O alpha perto de 196 é o
 * pedido explícito de "sem tinta" e fica como está. Devolve quantos pontos mudaram.
 */
export function paintNoPaintParts(data: Uint8ClampedArray | Uint8Array, width: number, height: number, mask: Raster, channel = 0): number {
  let changed = 0
  for (let y = 0; y < height; y++) {
    const my = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / height)) * mask.width
    for (let x = 0; x < width; x++) {
      if (mask.data[my + Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / width))] <= 127) continue
      const i = (y * width + x) * 4 + channel
      if (data[i] <= NO_PAINT_ALPHA || alphaMasked(data[i])) continue
      data[i] = NO_PAINT_ALPHA
      changed++
    }
  }
  return changed
}
