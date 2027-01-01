import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DocumentStore } from '../src/main/documents'
import { newDocMeta, type DocMeta } from '../src/shared/document'
import { Mask, maskFromRle, maskToRle, rectMask } from '../src/shared/imaging/mask'

const png = (tag: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, tag])
let root: string
let store: DocumentStore

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'forja-docs-'))
  store = new DocumentStore(root)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('DocumentStore', () => {
  it('projeto novo não tem documento', () => {
    expect(store.load(1).meta).toBeNull()
  })

  it('salva e abre de novo com as camadas', () => {
    const meta = newDocMeta(2048, 2048, 'layer-1')
    store.save(1, { meta, changedLayers: { 'layer-1': png(1) } })
    const back = store.load(1)
    expect(back.meta!.maps[0].layers[0].name).toBe('Fundo')
    expect(back.meta!.savedAt).toBeTruthy()
    expect(Array.from(back.layers['layer-1'])).toEqual(Array.from(png(1)))
  })

  it('só regrava as camadas alteradas e remove as apagadas', () => {
    const meta: DocMeta = newDocMeta(64, 64, 'layer-1')
    meta.maps[0].layers.push({ id: 'layer-2', name: 'B', visible: true, opacity: 1, blend: 'source-over', locked: false })
    store.save(1, { meta, changedLayers: { 'layer-1': png(1), 'layer-2': png(2) } })
    meta.maps[0].layers.pop()
    store.save(1, { meta, changedLayers: {} })
    const back = store.load(1)
    expect(Object.keys(back.layers)).toEqual(['layer-1'])
    expect(existsSync(join(root, '1', 'layers', 'layer-2.png'))).toBe(false)
  })

  it('guarda cópias de segurança e recupera se o documento estragar', () => {
    const meta = newDocMeta(64, 64, 'layer-1')
    store.save(1, { meta, changedLayers: { 'layer-1': png(1) } })
    store.save(1, { meta, changedLayers: { 'layer-1': png(2) } })
    expect(store.listBackups(1).length).toBe(1)
    writeFileSync(join(root, '1', 'document.json'), '{ quebrado')
    expect(store.load(1).meta!.width).toBe(64)
  })

  it('limita a 10 cópias de segurança', () => {
    const meta = newDocMeta(8, 8, 'layer-1')
    for (let i = 0; i < 14; i++) store.save(1, { meta, changedLayers: { 'layer-1': png(i) } })
    expect(readdirSync(join(root, '1', 'backups')).length).toBeLessThanOrEqual(10)
  })

  it('recusa camada que não é PNG ou não pertence ao documento', () => {
    const meta = newDocMeta(8, 8, 'layer-1')
    expect(() => store.save(1, { meta, changedLayers: { 'layer-1': new Uint8Array([1, 2, 3]) } })).toThrow(/PNG/)
    expect(() => store.save(1, { meta, changedLayers: { 'outra-camada': png(1) } })).toThrow(/não pertence/)
  })

  it('recusa documento inválido e id de projeto inválido', () => {
    expect(() => store.save(1, { meta: { ...newDocMeta(8, 8, 'layer-1'), width: 0 }, changedLayers: {} })).toThrow(/Dimensões/)
    expect(() => store.load(0)).toThrow()
    expect(() => store.dir(-3)).toThrow()
  })
})

describe('seleções salvas (RLE)', () => {
  it('ida e volta', () => {
    const m = rectMask(300, 200, { x: 20, y: 30, w: 100, h: 50 })
    m.data[5] = 77
    const back = maskFromRle(300, 200, maskToRle(m))
    expect(back.data).toEqual(m.data)
  })

  it('máscara 2048×2048 cheia fica pequena', () => {
    expect(maskToRle(Mask.full(2048, 2048)).length).toBeLessThan(20)
  })

  it('recusa tamanho diferente', () => {
    expect(() => maskFromRle(10, 10, maskToRle(Mask.full(20, 20)))).toThrow()
  })
})
