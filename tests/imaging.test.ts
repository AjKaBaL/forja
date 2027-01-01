import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Mask, edgeMask, ellipseMask, featherMask, growMask, magicWandMask, polygonMask, rectMask } from '../src/shared/imaging/mask'
import { applyAdjustment, copyRegion, countChangedOutside, pasteRegion, type Adjustment } from '../src/shared/imaging/adjust'
import { decodeTga, encodeTga } from '../src/shared/imaging/tga'
import { findCs2, findSteamPath, steamLibraries, workshopToolsPaths } from '../src/main/env/steam'

const W = 64
const H = 48
const count = (m: Mask) => m.data.reduce((n, v) => n + (v ? 1 : 0), 0)

function noise(seed = 1): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * H * 4)
  let s = seed
  for (let i = 0; i < d.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    d[i] = s & 0xff
  }
  return d
}

describe('formas de seleção', () => {
  it('retângulo (aceita arrasto ao contrário e corta nas bordas)', () => {
    expect(count(rectMask(W, H, { x: 10, y: 5, w: 20, h: 10 }))).toBe(200)
    expect(count(rectMask(W, H, { x: 30, y: 15, w: -20, h: -10 }))).toBe(200)
    expect(count(rectMask(W, H, { x: -10, y: -10, w: 20, h: 20 }))).toBe(100)
  })

  it('elipse tem área próxima de π·a·b', () => {
    const n = count(ellipseMask(W, H, { x: 2, y: 2, w: 40, h: 30 }))
    expect(Math.abs(n - Math.PI * 20 * 15)).toBeLessThan(30)
  })

  it('laço (polígono) — triângulo retângulo', () => {
    const n = count(polygonMask(W, H, [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 40 }]))
    expect(Math.abs(n - 800)).toBeLessThan(45)
  })

  it('modos adicionar, subtrair, interseção e inverter', () => {
    const a = rectMask(W, H, { x: 0, y: 0, w: 20, h: 10 })
    const b = rectMask(W, H, { x: 10, y: 0, w: 20, h: 10 })
    expect(count(a.clone().combine(b, 'add'))).toBe(300)
    expect(count(a.clone().combine(b, 'subtract'))).toBe(100)
    expect(count(a.clone().combine(b, 'intersect'))).toBe(100)
    expect(count(a.clone().combine(b, 'replace'))).toBe(200)
    expect(count(a.clone().invert())).toBe(W * H - 200)
    expect(a.bounds()).toEqual({ x: 0, y: 0, w: 20, h: 10 })
    expect(new Mask(W, H).bounds()).toBeNull()
  })

  it('varinha mágica contígua e global', () => {
    const img = new Uint8ClampedArray(W * H * 4)
    const paint = (x0: number, x1: number, v: number) => {
      for (let y = 0; y < H; y++) for (let x = x0; x < x1; x++) img.set([v, v, v, 255], (y * W + x) * 4)
    }
    paint(0, 10, 200)
    paint(10, 20, 0)
    paint(20, 30, 205) // parecida com a primeira faixa, mas separada
    expect(count(magicWandMask(img, W, H, 2, 2, 10, true))).toBe(10 * H)
    expect(count(magicWandMask(img, W, H, 2, 2, 10, false))).toBe(20 * H)
    expect(count(magicWandMask(img, W, H, 2, 2, 2, false))).toBe(10 * H)
  })

  it('expandir/contrair e contorno', () => {
    const m = rectMask(W, H, { x: 10, y: 10, w: 10, h: 10 })
    expect(count(growMask(m, 2))).toBe(196)
    expect(count(growMask(m, -2))).toBe(36)
    expect(count(edgeMask(m))).toBe(36)
  })

  it('borda suave cria transição e mantém o centro em 255', () => {
    const f = featherMask(rectMask(W, H, { x: 16, y: 12, w: 32, h: 24 }), 4)
    expect(f.data[24 * W + 32]).toBe(255)
    const edge = f.data[24 * W + 16]
    expect(edge).toBeGreaterThan(60)
    expect(edge).toBeLessThan(200)
    expect(f.data[0]).toBe(0)
  })
})

describe('Retoque: nada fora da seleção muda', () => {
  const adjustments: Adjustment[] = [
    { kind: 'hsl', hue: 90, saturation: 40, lightness: -20 },
    { kind: 'brightnessContrast', brightness: 30, contrast: 50 },
    { kind: 'fill', color: [255, 0, 0, 255] },
    { kind: 'blur', radius: 3 },
    { kind: 'sharpen', amount: 150 },
    { kind: 'desaturate' },
    { kind: 'invert' }
  ]
  const masks = {
    retângulo: rectMask(W, H, { x: 5, y: 5, w: 20, h: 15 }),
    'elipse com borda suave': featherMask(ellipseMask(W, H, { x: 20, y: 10, w: 30, h: 25 }), 3),
    laço: polygonMask(W, H, [{ x: 3, y: 40 }, { x: 30, y: 2 }, { x: 60, y: 45 }])
  }

  for (const adj of adjustments)
    for (const [name, mask] of Object.entries(masks))
      it(`${adj.kind} em ${name}`, () => {
        const before = noise(7)
        const after = before.slice()
        const r = applyAdjustment(after, W, H, mask, adj)
        expect(r).not.toBeNull()
        expect(countChangedOutside(before, after, mask)).toBe(0)
        // e algo mudou dentro
        expect(after.some((v, i) => v !== before[i])).toBe(true)
      })

  it('só mexe nos canais escolhidos (ex.: só o Alpha)', () => {
    const before = noise(3)
    const after = before.slice()
    applyAdjustment(after, W, H, Mask.full(W, H), { kind: 'fill', color: [1, 2, 3, 77] }, ['a'])
    for (let i = 0; i < after.length; i += 4) {
      expect(after.slice(i, i + 3)).toEqual(before.slice(i, i + 3))
      expect(after[i + 3]).toBe(77)
    }
  })

  it('seleção vazia não altera nada', () => {
    const before = noise(5)
    const after = before.slice()
    expect(applyAdjustment(after, W, H, new Mask(W, H), { kind: 'invert' })).toBeNull()
    expect(after).toEqual(before)
  })

  it('desfazer restaura a região exata', () => {
    const before = noise(9)
    const img = before.slice()
    const mask = rectMask(W, H, { x: 10, y: 10, w: 12, h: 8 })
    const saved = copyRegion(img, W, mask.bounds()!)
    applyAdjustment(img, W, H, mask, { kind: 'invert' })
    pasteRegion(img, W, mask.bounds()!, saved)
    expect(img).toEqual(before)
  })
})

describe('TGA', () => {
  it('ida e volta em 32 e 24 bits', () => {
    const img = { width: W, height: H, data: noise(11) }
    const back32 = decodeTga(encodeTga(img, true))
    expect(back32).toEqual(img)
    const back24 = decodeTga(encodeTga(img, false))
    for (let i = 0; i < img.data.length; i += 4) {
      expect(back24.data.slice(i, i + 3)).toEqual(img.data.slice(i, i + 3))
      expect(back24.data[i + 3]).toBe(255)
    }
  })

  it('cabeçalho igual ao dos templates oficiais (32 bits, 8 bits de alpha, origem embaixo)', () => {
    const t = encodeTga({ width: 4, height: 2, data: new Uint8ClampedArray(32) })
    expect([t[2], t[16], t[17]]).toEqual([2, 32, 8])
  })

  it('lê RLE', () => {
    // 2x1, pacote repetido de 2 pixels BGR(10,20,30)
    const buf = new Uint8Array([0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1, 0, 24, 0x20, 0x81, 10, 20, 30])
    expect(Array.from(decodeTga(buf).data)).toEqual([30, 20, 10, 255, 30, 20, 10, 255])
  })

  it('rejeita arquivos inválidos', () => {
    expect(() => decodeTga(new Uint8Array(5))).toThrow()
    expect(() => decodeTga(new Uint8Array([0, 1, 1, ...new Array(15).fill(0)]))).toThrow(/não suportado/)
  })
})

const steam = await findSteamPath()
const cs2 = steam ? findCs2(steamLibraries(steam)) : null
const pattern = cs2 ? join(workshopToolsPaths(cs2.path).paintKitTemplates, 'test_pattern.tga') : ''
describe.skipIf(!pattern || !existsSync(pattern))('TGA oficial instalado', () => {
  it('decodifica test_pattern.tga do Workshop Tools', () => {
    const img = decodeTga(readFileSync(pattern))
    expect([img.width, img.height]).toEqual([1024, 1024])
  })
})
