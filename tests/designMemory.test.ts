import { describe, expect, it } from 'vitest'
import { candidatePalettes, designScore, emptyMemory, kindWeight, parseMemory, recordFeedback } from '../src/shared/designMemory'
import { scoreConcept } from '../src/shared/ai'

describe('memória de design (só dados)', () => {
  it('aprende com Gostei / Não gostei e valida o que vem do banco', () => {
    let m = emptyMemory()
    m = recordFeedback(m, { kind: 'pixel', secondary: 'garras', palette: ['#112233', '#ffcc00'], seed: 1 }, true)
    m = recordFeedback(m, { kind: 'limpo', secondary: null, palette: ['#aa0000', '#000000'], seed: 2 }, false)
    expect(kindWeight(m, 'pixel')).toBeGreaterThan(1)
    expect(kindWeight(m, 'limpo')).toBeLessThan(1)
    expect(kindWeight(m, 'ornamento')).toBe(1)
    // "mais ou menos": quase neutro e não guarda a paleta
    const meio = recordFeedback(emptyMemory(), { kind: 'ia', secondary: null, palette: ['#abcdef'], seed: 3 }, 'meio')
    expect(kindWeight(meio, 'ia')).toBe(1)
    expect(meio.liked.length + meio.disliked.length).toBe(0)
    expect(kindWeight(recordFeedback(m, { kind: 'pixel', secondary: null, palette: [], seed: 4 }, 'meio'), 'pixel')).toBeGreaterThan(1)
    expect(parseMemory(JSON.parse(JSON.stringify(m)))).toEqual(m)
    expect(parseMemory({ v: 2 })).toEqual(emptyMemory())
    expect(parseMemory({ v: 1, kinds: {}, liked: [{ colors: ['vermelho'] }], disliked: [] }).liked).toEqual([])
  })

  it('paletas candidatas: a da pessoa manda; sem ela, as do conceito (o tema); sem conceito, aprovadas + skins lançadas', () => {
    expect(candidatePalettes(['#123456'], [], emptyMemory(), [])).toEqual([['#123456']])
    const mem = { ...emptyMemory(), liked: [{ colors: ['#d4a017', '#2a1a4a'], at: '' }] } as ReturnType<typeof emptyMemory>
    const c = candidatePalettes([], [['#ff0000', '#000000']], mem, ['Cyberpunk'])
    expect(c).toEqual([['#ff0000', '#000000']])
    expect(candidatePalettes([], [], emptyMemory(), ['Cyberpunk']).length).toBeGreaterThan(2)
  })

  it('nota estética: duas cores com contraste vale mais que uma cor chapada', () => {
    const W = 64
    const flat = { width: W, height: W, data: new Uint8Array(W * W * 4).map((_, i) => (i % 4 === 3 ? 255 : i % 4 === 0 ? 200 : 40)) }
    const rich = { width: W, height: W, data: new Uint8Array(W * W * 4) }
    for (let i = 0; i < W * W; i++) rich.data.set(((i % W) >> 3) % 2 ? [20, 40, 160, 255] : [240, 190, 40, 255], i * 4)
    expect(designScore(rich).score).toBeGreaterThan(designScore(flat).score)
  })

  it('nota do conceito: completo e no tema ganha; conteúdo proibido zera', () => {
    const good = { title: 'Maré Neon', description: 'Ondas cyberpunk com contraste forte entre azul profundo e amarelo.', palettes: [{ name: 'a', colors: ['#0b1d3a', '#f2c94c'] }], elements: ['ondas', 'circuitos'], texturePrompt: 'neon waves cyberpunk pattern', variations: [] }
    const poor = { ...good, description: '', palettes: [], elements: [] }
    expect(scoreConcept(good, ['Cyberpunk'], '')).toBeGreaterThan(scoreConcept(poor, ['Cyberpunk'], ''))
    expect(scoreConcept({ ...good, title: 'Logo da Nike' }, [], '')).toBe(0)
  })
})
