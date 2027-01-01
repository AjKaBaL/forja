import { describe, expect, it } from 'vitest'
import { Canvas } from '../src/shared/livery'
import { badge, cutWhiteBackground, drawMotif, MOTIF_LABELS, motifForThemes, opaqueFraction, type MotifKind } from '../src/shared/motifs'
import { fitAlbedoRange } from '../src/shared/autofix'

describe('ilustrações do tema', () => {
  it('escolhe pela ideia descrita antes dos temas', () => {
    expect(motifForThemes(['Futurista'], 'um dragão de jade', 1)).toBe('dragao')
    expect(motifForThemes(['Espacial'], '', 5)).toBe('planeta')
    expect(['dragao', 'onda', 'sakura']).toContain(motifForThemes(['Oriental'], '', 7))
  })

  it('cada ilustração desenha algo visível e é reproduzível', () => {
    for (const k of Object.keys(MOTIF_LABELS) as MotifKind[]) {
      const a = new Canvas(200, 200)
      const b = new Canvas(200, 200)
      drawMotif(a, k, ['#101020', '#e03050', '#f0d040'], 3, 0.5, 0.5, 0.9)
      drawMotif(b, k, ['#101020', '#e03050', '#f0d040'], 3, 0.5, 0.5, 0.9)
      const f = opaqueFraction({ width: 200, height: 200, data: a.data })
      expect(f, k).toBeGreaterThan(0.05)
      expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true)
    }
  })

  it('o emblema cobre um disco no lugar pedido', () => {
    const c = new Canvas(100, 100)
    badge(c, ['#101020', '#e03050'], 0.5, 0.5, 0.6)
    expect(c.data[(50 * 100 + 50) * 4 + 3]).toBe(255)
    expect(c.data[(2 * 100 + 2) * 4 + 3]).toBe(0)
  })

  it('tira o fundo branco ligado à borda e mantém o desenho (inclusive branco por dentro)', () => {
    const w = 20
    const d = new Uint8Array(w * w * 4).fill(255)
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) d.set(x === 10 && y === 10 ? [255, 255, 255, 255] : [200, 30, 30, 255], (y * w + x) * 4)
    const out = cutWhiteBackground({ width: w, height: w, data: d })
    expect(out.data[3]).toBe(0)
    expect(out.data[(10 * w + 10) * 4 + 3]).toBe(255)
    expect(out.data[(7 * w + 7) * 4 + 3]).toBe(255)
  })

  it('a correção de brilho não tira a saturação das cores', () => {
    const d = new Uint8Array([10, 10, 10, 255, 250, 250, 250, 255, 31, 111, 235, 255, 31, 111, 235, 255])
    const out = fitAlbedoRange({ width: 4, height: 1, data: d }, 55, 220)
    const sat = (o: number) => (Math.max(out.data[o], out.data[o + 1], out.data[o + 2]) - Math.min(out.data[o], out.data[o + 1], out.data[o + 2])) / Math.max(out.data[o], out.data[o + 1], out.data[o + 2])
    expect(sat(8)).toBeGreaterThan(0.75)
  })
})

import { applyAdjustment } from '../src/shared/imaging/adjust'
import { Mask } from '../src/shared/imaging/mask'
describe('trocar a cor da parte', () => {
  it('mantém luz e sombra e não mexe fora da seleção', () => {
    const px = new Uint8ClampedArray([200, 200, 200, 255, 100, 100, 100, 255, 50, 60, 70, 255])
    const m = new Mask(3, 1, new Uint8Array([255, 255, 0]))
    applyAdjustment(px, 3, 1, m, { kind: 'recolor', color: [200, 0, 0] })
    expect(px[0]).toBeGreaterThan(px[4])
    expect(px[1]).toBe(0)
    expect(Array.from(px.slice(8, 12))).toEqual([50, 60, 70, 255])
  })
})
