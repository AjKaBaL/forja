import { describe, expect, it } from 'vitest'
import { NO_PAINT_ALPHA, noPaintRemoved, paintNoPaintParts, paintsEverywhere } from '../src/shared/noPaint'

describe('peças "sem pintura" da arma (cano da AWP...)', () => {
  it('com o alpha 255 a cor some já na cópia nova; com o alpha gravado ela fica até a Veterana de Guerra', () => {
    expect(noPaintRemoved(255, 0)).toBe(1)
    expect(noPaintRemoved(100, 0)).toBe(1) // o erro da AWP com fita amarela no cano
    for (const w of [0, 0.15, 0.38, 0.6, 1]) expect(noPaintRemoved(NO_PAINT_ALPHA, w)).toBe(0)
  })

  it('as AWPs oficiais (alpha de 0 a 40) pintam o cano na cópia nova', () => {
    for (const a of [0, 16, 29, 40]) expect(noPaintRemoved(a, 0)).toBe(0)
  })

  it('só mexe no alpha das peças da máscara, sem tocar na cor nem no pedido de "sem tinta" (196)', () => {
    // 4×2 pontos, máscara 2×1: metade direita é a peça "sem pintura"
    const px = new Uint8ClampedArray(32).fill(77)
    const alphas = [255, 255, 255, 40, 255, 100, 196, 8]
    alphas.forEach((a, i) => (px[i * 4 + 3] = a))
    expect(paintNoPaintParts(px, 4, 2, { width: 2, height: 1, data: new Uint8Array([0, 255]) }, 3)).toBe(2)
    expect(alphas.map((_, i) => px[i * 4 + 3])).toEqual([255, 255, NO_PAINT_ALPHA, NO_PAINT_ALPHA, 255, 100, 196, 8])
    expect([...px].filter((_, i) => i % 4 !== 3).every((v) => v === 77)).toBe(true)
  })

  it('vale no Custom Paint Job e no Gunsmith, não nos padrões projetados', () => {
    expect(['cu', 'gs'].every(paintsEverywhere)).toBe(true)
    expect(['hy', 'sp', 'so', 'an', 'aa', 'aq'].some(paintsEverywhere)).toBe(false)
  })
})
