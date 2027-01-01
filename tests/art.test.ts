import { describe, expect, it } from 'vitest'
import { artDesign, artPalette, ART_LABELS, type ArtKind } from '../src/shared/art'
import { lum } from '../src/shared/imaging/analysis'

describe('direção de arte', () => {
  it('paleta com hierarquia: principal, profunda mais escura, destaque de outro matiz', () => {
    const p = artPalette(['#1b3a8c', '#f2b632'])
    const L = (c: number[]) => lum(c[0], c[1], c[2])
    expect(L(p.deep)).toBeLessThan(L(p.base))
    expect(L(p.ink)).toBeLessThan(L(p.deep))
    expect(p.accent[0]).toBeGreaterThan(p.accent[2]) // dourado/laranja, não azul
    // sem cor de outro matiz, o destaque vira dourado
    const q = artPalette(['#2050c0', '#3060d0'])
    expect(q.accent[0]).toBeGreaterThan(q.accent[2])
  })

  it('cada visual é opaco, reproduzível e muda com a semente', () => {
    for (const kind of Object.keys(ART_LABELS) as ArtKind[]) {
      const pal = artPalette(['#b2332e', '#d4a537'])
      const a = artDesign(240, 70, { kind, palette: pal, seed: 2, muzzleAtMax: true })
      const b = artDesign(240, 70, { kind, palette: pal, seed: 2, muzzleAtMax: true })
      const c = artDesign(240, 70, { kind, palette: pal, seed: 3, muzzleAtMax: true })
      expect(Buffer.from(a.data).equals(Buffer.from(b.data)), kind).toBe(true)
      expect(Buffer.from(a.data).equals(Buffer.from(c.data)), kind).toBe(false)
      for (let i = 3; i < a.data.length; i += 4) expect(a.data[i]).toBe(255)
    }
  })
})
