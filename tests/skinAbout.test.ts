import { describe, expect, it } from 'vitest'
import { coresPt, processSummary, skinAboutText } from '../src/shared/skinAbout'

describe('sobre a skin', () => {
  it('junta conceito, peças, paleta, metais e cuidados num texto', () => {
    const a = {
      name: 'Castelo AK',
      weapon: 'AK-47',
      style: 'Custom Paint Job',
      theme: 'conto de fadas',
      concept: {
        title: 'Enchanted Castle',
        description: 'Um castelo encantado entre nuvens lilás.',
        palettes: [{ name: 'Lilás', colors: ['#c8a0e0', '#2a1a4a'] }],
        elements: ['castelo', 'fadas'],
        texturePrompt: 'x',
        variations: [],
        partPrompts: { body: 'a castle', magazine: 'm', stock: 'a forest', handguard: 'roses' }
      },
      artColors: ['#c8a0e0'],
      metalColors: ['#78a8f0', '#a860a8'],
      finishes: ['Metal polido de destaque']
    }
    const t = skinAboutText(a)
    expect(t).toContain('Enchanted Castle')
    expect(t).toContain('Um castelo encantado')
    expect(t).toContain('- castelo')
    expect(t).toContain('Coronha: a forest')
    expect(t).toContain('#78a8f0')
    expect(t).toContain('CUIDADOS SEGUIDOS')
    expect(t).not.toMatch(/\r\n\r\n\r\n/)
    expect(coresPt(['#78a8f0', '#2a1a4a'])).not.toMatch(/blue|purple|indigo|dark/)
    expect(processSummary(a)).toContain('Enchanted Castle')
    // sem conceito guardado: avisa para escrever a ideia
    expect(skinAboutText({ ...a, concept: null })).toContain('não guardou o conceito')
  })
})
