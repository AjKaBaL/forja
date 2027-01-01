import { describe, expect, it } from 'vitest'
import type { ModelBody } from '../src/shared/model/glb'
import { planRedo, selectionSideBox } from '../src/shared/redo'

describe('refazer o local selecionado', () => {
  it('entende o pedido escrito', () => {
    expect(planRedo('coloca um dragão aqui').motif).toBe('dragao')
    expect(planRedo('outro grafismo').graphic).toBe('qualquer')
    // pedidos vagos de melhora refazem no mesmo desenho (não viram um selo da IA)
    expect(planRedo('melhorar').improve).toBe(true)
    expect(planRedo('melhorar').ai).toBe(false)
    expect(planRedo('arruma as linhas do topo').improve).toBe(true)
    expect(planRedo('um castelo de fadas').improve).toBe(false)
    const f = planRedo('faixas vermelhas')
    expect(f.graphic).toBe('corrida')
    expect(f.color).toEqual([214, 40, 40])
    expect(planRedo('ondas em camadas').motif).toBeNull()
    expect(planRedo('deixa azul').color).toEqual([35, 100, 230])
    expect(planRedo('mais escuro').light).toBe(-1)
    expect(planRedo('um gato samurai').ai).toBe(true)
  })

  it('acha onde a seleção fica na arma vista de lado', () => {
    // placa lateral z 0–4 (comprimento), y 0–1; UV cobre a textura toda
    const body: ModelBody = {
      name: 'hd',
      positions: new Float32Array([0, 1, 0, 0, 1, 4, 0, 0, 4, 0, 0, 0]),
      normals: null,
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      parts: []
    }
    const tris = new Uint32Array([0, 1, 2, 0, 2, 3])
    const sel = new Uint8Array(16 * 16)
    // seleção no canto de baixo à esquerda: pega o triângulo 0-2-3
    for (let y = 10; y < 16; y++) for (let x = 0; x < 6; x++) sel[y * 16 + x] = 255
    const b = selectionSideBox(body, tris, sel, 16)!
    expect(b.u0).toBeCloseTo(0)
    expect(b.v1).toBeCloseTo(1)
    expect(selectionSideBox(body, tris, new Uint8Array(256), 16)).toBeNull()
  })
})
