import { describe, expect, it } from 'vitest'
import { artSwatches, checkering, edgeDistance, finishPixel, FINISHES, panelBorder, rubberBorder, rubberTone, woodTones } from '../src/shared/materials'

const lilac = { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).map((_, i) => [190, 150, 220, 255][i % 4]) }

describe('acabamentos da peça', () => {
  it('cada acabamento dá cor com textura e metal/rugosidade próprios', () => {
    expect(FINISHES.map((f) => f.id)).toEqual(['tinta', 'metal', 'escovado', 'madeira', 'borracha', 'carbono'])
    const base: [number, number, number] = [140, 90, 50]
    // determinístico
    expect(finishPixel('madeira', base, 10, 20, 2048)).toEqual(finishPixel('madeira', base, 10, 20, 2048))
    // madeira: veio (o tom varia ao longo da peça), sem metal
    const wood = Array.from({ length: 200 }, (_, y) => finishPixel('madeira', base, 50, y, 2048)[0])
    expect(Math.max(...wood) - Math.min(...wood)).toBeGreaterThan(20)
    expect(finishPixel('madeira', base, 0, 0, 2048)[3]).toBe(0)
    // borracha: quadriculado em diamante (face na luz clara, oposta escura, sulco escuro), sem metal;
    // perto da borda da peça, moldura lisa
    const tones = Array.from({ length: 30 }, (_, i) => checkering(i, 0, 2048)[0])
    expect(Math.max(...tones) - Math.min(...tones)).toBeGreaterThan(0.25)
    expect(finishPixel('borracha', base, 3, 7, 2048, 50)[3]).toBe(0)
    // moldura lisa, um pouco mais clara (borracha alta, como na empunhadura de referência), sem quadriculado
    const frame = finishPixel('borracha', base, 3, 7, 2048, rubberBorder(2048) - 3)
    expect(frame[0]).toBeGreaterThan(base[0])
    expect(finishPixel('borracha', base, 30, 70, 2048, rubberBorder(2048) - 3)).toEqual(frame)
    expect(finishPixel('borracha', base, 3, 7, 2048, rubberBorder(2048) - 1)[0]).toBeLessThan(base[0]) // sulco do painel
    // distância até a borda: 1 na borda, cresce para dentro, 0 fora
    const sq = new Uint8Array(100).map((_, i) => (i % 10 > 0 && i % 10 < 9 && i > 9 && i < 90 ? 1 : 0))
    const ed = edgeDistance(sq, 10, 10)
    expect(ed[11]).toBe(1)
    expect(ed[44]).toBeGreaterThan(ed[11])
    expect(ed[0]).toBe(0)
    // moldura fina: cresce com a peça (16% do caminho até o centro), nunca menor que o mínimo
    const big = new Uint8Array(200 * 200).fill(1)
    expect(panelBorder(edgeDistance(big, 200, 200), 2048)).toBeGreaterThan(rubberBorder(2048))
    expect(panelBorder(ed, 2048)).toBe(rubberBorder(2048))
    // metal polido e escovado brilham; carbono tem trama clara/escura
    expect(finishPixel('metal', base, 0, 0, 2048)[3]).toBeGreaterThan(200)
    expect(finishPixel('escovado', base, 0, 0, 2048)[3]).toBeGreaterThan(200)
    const carb = Array.from({ length: 40 }, (_, x) => finishPixel('carbono', base, x, 3, 2048)[0])
    expect(Math.max(...carb) - Math.min(...carb)).toBeGreaterThan(30)
  })

  it('borracha, cores e madeiras tiradas da arte', () => {
    const rt = rubberTone(lilac)
    expect((rt[0] + rt[1] + rt[2]) / 3).toBeLessThan(80) // escura
    expect(rt[2]).toBeGreaterThan(rt[1]) // no tom lilás
    const two = { width: 10, height: 10, data: new Uint8Array(400) }
    for (let i = 0; i < 100; i++) two.data.set(i < 50 ? [200, 160, 230, 255] : [40, 60, 160, 255], i * 4)
    expect(artSwatches(two).length).toBe(2)
    const w = woodTones(lilac)
    expect(w).toHaveLength(4)
    expect(w[3]).not.toBe(w[0])
  })
})
