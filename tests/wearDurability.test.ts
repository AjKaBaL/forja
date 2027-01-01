import { describe, expect, it } from 'vitest'
import { alphaDurability, DURABLE_ALPHA, paintRemoved } from '../src/shared/finishModel'

describe('desgaste: metal e empunhadura resistentes', () => {
  it('com o alpha durável, a tinta das peças de metal segura muito mais que a arte', () => {
    const d = alphaDurability(DURABLE_ALPHA)
    expect(d).toBeGreaterThan(0.6)
    // ponto exposto (borda) numa cópia Veterana de Guerra
    let art = 0
    let metal = 0
    for (let i = 0; i <= 100; i++) {
      const tex = i / 100
      art += paintRemoved(tex, 1, 0, 0.8)
      metal += paintRemoved(tex, 1, d, 0.8)
    }
    expect(art).toBeGreaterThan(metal * 3)
    // nova de fábrica: nada sai de nenhuma das duas
    expect(paintRemoved(1, 1, 0, 0)).toBe(0)
    // nunca perto de 196 (esse valor REMOVE a tinta de propósito)
    expect(Math.abs(DURABLE_ALPHA - 196)).toBeGreaterThan(50)
  })
})
