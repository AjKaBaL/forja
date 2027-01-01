import { describe, expect, it } from 'vitest'
import type { ModelBody } from '../src/shared/model/glb'
import { bakeShading, classifyParts, contrastPalette, cropToAspect, liveryDesign, projectDesign, projectionFrame, sideAspect, autoContrast, type LiveryKind } from '../src/shared/livery'
import { lum } from '../src/shared/imaging/analysis'

// placa lateral: comprimento em z (0–4), altura em y (0–1), normal em x; o UV cobre a textura toda
const plate: ModelBody = {
  name: 'hd',
  positions: new Float32Array([0, 1, 0, 0, 1, 4, 0, 0, 4, 0, 0, 0]),
  normals: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]),
  uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
  parts: [{ material: 'weapon', indices: new Uint32Array([0, 1, 2, 0, 2, 3]), paint: true }]
}
const tris = new Uint32Array([0, 1, 2, 0, 2, 3])

describe('arte projetada na arma', () => {
  it('acha o eixo do comprimento e a proporção de lado', () => {
    const f = projectionFrame(plate, tris)
    expect(f.lengthAxis).toBe(2)
    expect(sideAspect(f)).toBeCloseTo(0.25)
  })

  it('projeta o desenho de lado no UV (metade esquerda/direita e cima/baixo preservados)', () => {
    const w = 64
    const h = 16
    const d = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) d.set(x < w / 2 ? (y < h / 2 ? [255, 0, 0, 255] : [0, 255, 0, 255]) : [0, 0, 255, 255], (y * w + x) * 4)
    const { image, coverage } = projectDesign(plate, tris, 32, { width: w, height: h, data: d })
    expect(coverage).toBeGreaterThan(0.95)
    const px = (x: number, y: number) => Array.from(image.data.slice((y * 32 + x) * 4, (y * 32 + x) * 4 + 3))
    expect(px(4, 4)).toEqual([255, 0, 0])
    expect(px(4, 28)).toEqual([0, 255, 0])
    expect(px(28, 16)).toEqual([0, 0, 255])
  })

  it('o desenho é reproduzível pela semente e muda com outra semente', () => {
    for (const kind of ['estilhacos', 'corrida', 'recortes', 'ondas'] as LiveryKind[]) {
      const a = liveryDesign(200, 60, { kind, palette: ['#102030', '#e04050', '#f0d060'], seed: 3 })
      const b = liveryDesign(200, 60, { kind, palette: ['#102030', '#e04050', '#f0d060'], seed: 3 })
      const c = liveryDesign(200, 60, { kind, palette: ['#102030', '#e04050', '#f0d060'], seed: 4 })
      expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true)
      expect(Buffer.from(a.data).equals(Buffer.from(c.data))).toBe(false)
      // fundo opaco: a arma inteira fica pintada
      for (let i = 3; i < a.data.length; i += 4) expect(a.data[i]).toBe(255)
    }
  })

  it('sem fundo, só os grafismos ficam opacos (para ir por cima da ilustração)', () => {
    const g = liveryDesign(200, 60, { kind: 'estilhacos', palette: ['#102030', '#e04050'], seed: 1, background: false })
    let clear = 0
    for (let i = 3; i < g.data.length; i += 4) if (g.data[i] === 0) clear++
    expect(clear).toBeGreaterThan(0)
  })

  it('garante contraste na paleta', () => {
    const p = contrastPalette(['#808080', '#8a8a8a', '#909090'])
    const ls = p.all.map((c) => lum(c[0], c[1], c[2]))
    expect(Math.max(...ls) - Math.min(...ls)).toBeGreaterThan(0.4)
  })

  it('autoContrast estica uma imagem apagada e cropToAspect corta a faixa do meio', () => {
    const d = new Uint8Array(16 * 16 * 4)
    for (let i = 0; i < 256; i++) d.set([100 + (i % 16) * 3, 100 + (i % 16) * 3, 100 + (i % 16) * 3, 255], i * 4)
    const out = autoContrast({ width: 16, height: 16, data: d })
    expect(out.data[0]).toBeLessThan(20)
    expect(out.data[15 * 4]).toBeGreaterThan(235)
    expect(cropToAspect(out, 0.25).height).toBe(4)
  })

  it('separa as peças: painel grande, cano fino e comprido, peça pequena', () => {
    // três quads com UV separados: corpo (z 0–4, y 0–1), cano (z 4–7, y 0.8–0.85), parafuso (pequeno)
    const quad = (z0: number, z1: number, y0: number, y1: number, u0: number) => [
      [0, y1, z0, u0, 0], [0, y1, z1, u0 + 0.3, 0], [0, y0, z1, u0 + 0.3, 0.3], [0, y0, z0, u0, 0.3]
    ]
    const vs = [...quad(0, 4, 0, 1, 0), ...quad(4, 7, 0.8, 0.85, 0.33), ...quad(2, 2.1, 0.5, 0.55, 0.66)]
    const body: ModelBody = {
      name: 'hd',
      positions: new Float32Array(vs.flatMap((v) => v.slice(0, 3))),
      normals: null,
      uvs: new Float32Array(vs.flatMap((v) => v.slice(3))),
      parts: []
    }
    const t = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11])
    const r = classifyParts(body, t)
    expect(r.kinds[r.partOfTri[0]]).toBe('painel')
    expect(r.kinds[r.partOfTri[2]]).toBe('metal')
    expect(r.kinds[r.partOfTri[4]]).toBe('detalhe')
  })

  it('aplica a oclusão oficial (frestas escurecem, área aberta não muda)', () => {
    const img = { width: 2, height: 1, data: new Uint8Array([200, 200, 200, 255, 200, 200, 200, 255]) }
    const ao = { width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]) }
    const out = bakeShading(img, ao, null, 0.5)
    expect(out.data[0]).toBeGreaterThan(195)
    expect(out.data[4]).toBeLessThan(140)
  })
})
