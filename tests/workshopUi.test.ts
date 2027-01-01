import { describe, expect, it } from 'vitest'
import { fakeWorkshopUi } from '../src/main/cs2/workshopUi'

describe('envio pelo Workshop Manager (versão de teste)', () => {
  const fill = { item: 'm4a4_sakura_raven', title: 'M4A4 | Sakura Raven', description: 'Ação e coração', visibility: 'Hidden' as const, weapon: 'M4A4' }

  it('preenche, envia e devolve o número', async () => {
    const ui = fakeWorkshopUi({ doc: 'C:/x/paintkits/m4a4_sakura_raven.econitem', nextId: '123456789' })
    const f = await ui.prepare(fill)
    expect(f.description).toBe('Ação e coração')
    expect(f.visibility).toBe('Hidden')
    expect((await ui.state()).form).toBe(true)
    const r = await ui.submit(fill.title)
    expect(r).toMatchObject({ ok: true, id: '123456789' })
    expect((await ui.state()).form).toBe(false)
  })

  it('avisa quando o editor está com outra skin aberta', async () => {
    const ui = fakeWorkshopUi({ doc: 'C:/x/paintkits/ak_47_mosswood.econitem', nextId: '1' })
    await expect(ui.prepare(fill)).rejects.toThrow(/está aberta a skin "ak_47_mosswood".*m4a4_sakura_raven/)
  })

  it('não envia sem formulário aberto', async () => {
    const ui = fakeWorkshopUi({ doc: 'C:/x/paintkits/m4a4_sakura_raven.econitem', nextId: '1' })
    await ui.prepare(fill)
    await ui.cancel()
    await expect(ui.submit(fill.title)).rejects.toThrow(/foi fechado/)
  })
})
