import { describe, expect, it } from 'vitest'
import { filterLevel, mipChain, nearestFill, sampleMip, MAX_BLUR } from '../src/shared/livery'

// Filtro da arte na projeção: onde a face espreme o desenho (degrau, beirada, canal), ou o UV tem pouca
// resolução, a arte entra suavizada — o traço fino não vira riscos e pontilhado ("arma ralada/achatada").
describe('filtro da arte na projeção', () => {
  // triângulo de 1×1 (unidades do modelo) no plano do lado (x = comprimento, y = altura)
  const pos = Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0)
  // no UV: 100×100 pixels de uma textura de 1000 (0,1 do UV)
  const uvs = Float32Array.of(0, 0, 0.1, 0, 0, 0.1)
  const vi = [0, 1, 2]

  it('face de lado, sem deformação: nada de suavizar além da resolução', () => {
    const D = [[0, 0], [1, 0], [0, -1]]
    const [res, warp] = filterLevel(pos, uvs, vi, D, 1000, 100)
    expect(warp).toBe(0)
    expect(res).toBe(0) // 100 px do desenho por unidade = 100 px da textura por unidade
  })

  it('desenho espremido numa direção (degrau visto de lado) → suaviza', () => {
    const D = [[0, 0], [1, 0], [0, -0.25]] // a altura do desenho cai para 1/4
    const [, warp] = filterLevel(pos, uvs, vi, D, 1000, 100)
    expect(warp).toBeGreaterThan(1.5)
  })

  it('espremido pouco (curvas como as da AK aprovada): a arte fica nítida', () => {
    const [, warp] = filterLevel(pos, uvs, vi, [[0, 0], [1, 0], [0, -0.7]], 1000, 100)
    expect(warp).toBe(0)
  })

  it('desenho bem mais fino que a textura → nível de resolução', () => {
    const D = [[0, 0], [1, 0], [0, -1]]
    const [res] = filterLevel(pos, uvs, vi, D, 1000, 800) // 8 px do desenho por pixel da textura
    expect(res).toBeCloseTo(3, 1)
  })

  it('face que não recebe desenho nenhum (tudo no mesmo ponto) → suavização máxima', () => {
    const [, warp] = filterLevel(pos, uvs, vi, [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5]], 1000, 100)
    expect(warp).toBe(MAX_BLUR)
  })

  it('pirâmide: cada nível com metade do tamanho e as cores médias (pesadas pelo alfa)', () => {
    // xadrez preto/branco 8×8, com uma coluna transparente
    const d = new Uint8Array(8 * 8 * 4)
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++) {
        const v = (x + y) % 2 ? 255 : 0
        d.set([v, v, v, x === 7 ? 0 : 255], (y * 8 + x) * 4)
      }
    const m = mipChain({ width: 8, height: 8, data: d })
    expect(m.map((i) => i.width)).toEqual([8, 4, 2, 1])
    const out = [0, 0, 0, 0]
    sampleMip(m, 0.3, 0.3, 2, out)
    expect(out[0]).toBeGreaterThan(110)
    expect(out[0]).toBeLessThan(145) // o xadrez vira cinza: o traço fino some
    // nível 0: o desenho original, nítido (centro do pixel (1,1) = preto; (2,1) = branco)
    sampleMip(m, 1.5 / 8, 1.5 / 8, 0, out)
    expect(out[0]).toBe(0)
    sampleMip(m, 2.5 / 8, 1.5 / 8, 0, out)
    expect(out[0]).toBe(255)
  })

  it('buracos da vista de lado: cor do pixel mais perto, sem misturar (não vira oliva)', () => {
    // linha de 6: vermelho | vazio vazio vazio vazio | verde
    const img = new Uint8Array(6 * 4)
    img.set([255, 0, 0, 255], 0)
    img.set([0, 255, 0, 255], 5 * 4)
    const cover = Uint8Array.of(1, 0, 0, 0, 0, 1)
    nearestFill(img, cover, 6, 1)
    expect([...img.subarray(4, 8)]).toEqual([255, 0, 0, 255])
    expect([...img.subarray(16, 20)]).toEqual([0, 255, 0, 255])
    for (let i = 0; i < 6; i++) expect(img[i * 4] === 255 || img[i * 4 + 1] === 255).toBe(true)
  })

  it('pirâmide com cores de verdade: o xadrez vermelho/verde não vira oliva', () => {
    const d = new Uint8Array(8 * 8 * 4)
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) d.set((x + y) % 2 ? [220, 30, 30, 255] : [30, 200, 60, 255], (y * 8 + x) * 4)
    const m = mipChain({ width: 8, height: 8, data: d }, 7, true)
    const c = [...m[3].data.subarray(0, 3)]
    expect(c[0] === 220 || c[1] === 200).toBe(true)
  })
})

