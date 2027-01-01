import { describe, expect, it } from 'vitest'
import { DEFAULT_ORDER, normalizeLayout } from '../src/renderer/src/atelier/PanelOrganizer'

describe('organização dos painéis', () => {
  it('sem nada guardado usa a ordem padrão e mostra tudo', () => {
    expect(normalizeLayout(null)).toEqual({ order: DEFAULT_ORDER, hidden: [] })
  })
  it('mantém a ordem guardada, descarta ids desconhecidos e põe painéis novos na posição padrão deles', () => {
    const l = normalizeLayout({ order: ['camadas', 'xyz', 'mapas', 'camadas'], hidden: ['ia', 'nada'] })
    expect(l.order.filter((id) => id === 'camadas' || id === 'mapas')).toEqual(['camadas', 'mapas'])
    expect(l.order).toHaveLength(DEFAULT_ORDER.length)
    expect(new Set(l.order)).toEqual(new Set(DEFAULT_ORDER))
    expect(l.hidden).toEqual(['ia'])
  })
  it('tolera dados corrompidos', () => {
    expect(normalizeLayout({ order: 'x', hidden: 3 })).toEqual({ order: DEFAULT_ORDER, hidden: [] })
  })
})
