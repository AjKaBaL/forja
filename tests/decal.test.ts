import { describe, expect, it } from 'vitest'
import type { ModelBody } from '../src/shared/model/glb'
import { DEFAULT_PLACEMENT, projectDecal, sideSilhouette } from '../src/shared/decal'

// placa lateral (normal +x): comprimento z 0–4, altura y 0–1, UV cobre a textura toda
const plate = (nx: number): ModelBody => ({
  name: 'hd',
  positions: new Float32Array([0, 1, 0, 0, 1, 4, 0, 0, 4, 0, 0, 0]),
  normals: new Float32Array([nx, 0, 0, nx, 0, 0, nx, 0, 0, nx, 0, 0]),
  uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
  parts: []
})
const tris = new Uint32Array([0, 1, 2, 0, 2, 3])
const red = { width: 4, height: 4, data: new Uint8Array(64).fill(0).map((_, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)) }

describe('arte na arma', () => {
  it('põe a arte no centro escolhido e deixa o resto transparente', () => {
    const t = projectDecal(plate(1), tris, 64, red, { ...DEFAULT_PLACEMENT, cu: 0.5, cv: 0.5, size: 0.5 })
    const a = (x: number, y: number) => t.data[(y * 64 + x) * 4 + 3]
    expect(a(32, 32)).toBe(255)
    expect(t.data[(32 * 64 + 32) * 4]).toBe(255)
    expect(a(2, 32)).toBe(0)
    expect(a(32, 2)).toBe(0)
  })

  it('respeita o lado escolhido', () => {
    const lado1 = projectDecal(plate(1), tris, 32, red, { ...DEFAULT_PLACEMENT, cu: 0.5, cv: 0.5, size: 0.8, side: -1 })
    expect(lado1.data.some((v, i) => i % 4 === 3 && v > 0)).toBe(false)
    const lado2 = projectDecal(plate(-1), tris, 32, red, { ...DEFAULT_PLACEMENT, cu: 0.5, cv: 0.5, size: 0.8, side: -1 })
    expect(lado2.data.some((v, i) => i % 4 === 3 && v > 0)).toBe(true)
  })

  it('silhueta de lado tem a proporção da arma', () => {
    const s = sideSilhouette(plate(1), tris, 100)
    expect(s.height).toBe(25)
    expect(s.data[12 * 100 + 50]).toBe(255)
  })
})
