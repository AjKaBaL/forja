import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsePsd } from '../src/shared/imaging/psd'
import { edgeCostMap, livewire } from '../src/shared/imaging/magnetic'
import { newDocMeta, validateDocMeta } from '../src/shared/document'
import { detectWorkshopEnvironment, workshopToolsPaths } from '../src/main/env/steam'

// ---------- gerador de PSD só para o teste ----------
const be16 = (n: number) => Buffer.from([(n >> 8) & 255, n & 255])
const be32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n >>> 0)
  return b
}
const bei32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeInt32BE(n)
  return b
}
/** PackBits simples: só sequências literais de até 128 bytes. */
const packBits = (row: Uint8Array) => {
  const out: number[] = []
  for (let i = 0; i < row.length; i += 128) {
    const chunk = row.subarray(i, i + 128)
    out.push(chunk.length - 1, ...chunk)
  }
  return Buffer.from(out)
}

interface TestLayer {
  name: string
  left: number
  top: number
  w: number
  h: number
  color: [number, number, number, number]
  rle?: boolean
  hidden?: boolean
  opacity?: number
  blend?: string
  divider?: number
}

function makePsd(W: number, H: number, layers: TestLayer[]): Uint8Array {
  const recs: Buffer[] = []
  const data: Buffer[] = []
  for (const l of layers) {
    const chans = [-1, 0, 1, 2]
    const chanData = chans.map((id) => {
      const v = id === -1 ? l.color[3] : l.color[id]
      const plane = new Uint8Array(l.w * l.h).fill(v)
      if (l.w <= 0 || l.h <= 0) return be16(0)
      if (!l.rle) return Buffer.concat([be16(0), Buffer.from(plane)])
      const rows = Array.from({ length: l.h }, (_, y) => packBits(plane.subarray(y * l.w, (y + 1) * l.w)))
      return Buffer.concat([be16(1), ...rows.map((r) => be16(r.length)), ...rows])
    })
    const nameBytes = Buffer.from(l.name, 'latin1')
    const pascal = Buffer.concat([Buffer.from([nameBytes.length]), nameBytes])
    const pad = Buffer.alloc((4 - (pascal.length % 4)) % 4)
    const extras: Buffer[] = []
    // luni: nome Unicode (UTF-16BE)
    const u16 = Buffer.alloc(l.name.length * 2)
    for (let i = 0; i < l.name.length; i++) u16.writeUInt16BE(l.name.charCodeAt(i), i * 2)
    const luni = Buffer.concat([be32(l.name.length), u16])
    extras.push(Buffer.from('8BIMluni'), be32(luni.length), luni, Buffer.alloc(luni.length % 2))
    if (l.divider) extras.push(Buffer.from('8BIMlsct'), be32(4), be32(l.divider))
    const extra = Buffer.concat([be32(0), be32(0), pascal, pad, ...extras])
    recs.push(
      Buffer.concat([
        bei32(l.top),
        bei32(l.left),
        bei32(l.top + l.h),
        bei32(l.left + l.w),
        be16(chans.length),
        ...chans.map((id, i) => Buffer.concat([be16(id & 0xffff), be32(chanData[i].length)])),
        Buffer.from('8BIM'),
        Buffer.from(l.blend ?? 'norm'),
        Buffer.from([Math.round((l.opacity ?? 1) * 255), 0, l.hidden ? 2 : 0, 0]),
        be32(extra.length),
        extra
      ])
    )
    data.push(...chanData)
  }
  let li = Buffer.concat([be16(layers.length), ...recs, ...data])
  if (li.length % 2) li = Buffer.concat([li, Buffer.alloc(1)])
  const layerInfo = Buffer.concat([be32(li.length), li])
  const lm = Buffer.concat([layerInfo, be32(0)])
  const merged = Buffer.concat([be16(0), Buffer.alloc(W * H * 3)])
  return new Uint8Array(
    Buffer.concat([Buffer.from('8BPS'), be16(1), Buffer.alloc(6), be16(3), be32(H), be32(W), be16(8), be16(3), be32(0), be32(0), be32(lm.length), lm, merged])
  )
}

describe('importar PSD', () => {
  it('lê camadas (cru e RLE), nome Unicode, opacidade, visibilidade, mesclagem e grupos', () => {
    const psd = makePsd(64, 32, [
      { name: 'Fundo', left: 0, top: 0, w: 64, h: 32, color: [10, 20, 30, 255] },
      { name: '</Layer group>', left: 0, top: 0, w: 0, h: 0, color: [0, 0, 0, 0], divider: 3 },
      { name: 'Ondas çã', left: 8, top: 4, w: 16, h: 10, color: [200, 100, 50, 128], rle: true, opacity: 0.5, blend: 'mul ' },
      { name: 'Escondida', left: 0, top: 0, w: 4, h: 4, color: [1, 2, 3, 255], hidden: true },
      { name: 'Detalhes', left: 0, top: 0, w: 0, h: 0, color: [0, 0, 0, 0], divider: 1 }
    ])
    const r = parsePsd(psd)
    expect(r.width).toBe(64)
    expect(r.height).toBe(32)
    expect(r.layers.map((l) => l.name)).toEqual(['Fundo', 'Detalhes / Ondas çã', 'Detalhes / Escondida'])
    const ondas = r.layers[1]
    expect(ondas).toMatchObject({ left: 8, top: 4, width: 16, height: 10, blend: 'multiply', visible: true })
    expect(ondas.opacity).toBeCloseTo(0.5, 1)
    expect([...ondas.rgba.subarray(0, 4)]).toEqual([200, 100, 50, 128])
    expect(r.layers[2].visible).toBe(false)
  })

  it('recusa o que não consegue ler, com mensagem clara', () => {
    expect(() => parsePsd(new Uint8Array(40))).toThrow(/Não é um arquivo PSD/)
    const psd = makePsd(4, 4, [{ name: 'a', left: 0, top: 0, w: 4, h: 4, color: [1, 1, 1, 255] }])
    const b16 = psd.slice()
    b16[23] = 16 // profundidade 16 bits
    expect(() => parsePsd(b16)).toThrow(/16 bits/)
  })

  it('lê as PSDs oficiais do CS2 Workshop Tools (se instaladas)', async () => {
    const env = await detectWorkshopEnvironment()
    if (!env.cs2Path) return
    const dir = workshopToolsPaths(env.cs2Path).paintKitTemplates
    if (!existsSync(dir)) return
    const psds = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.psd'))
    for (const f of psds) {
      try {
        const r = parsePsd(new Uint8Array(readFileSync(join(dir, f))))
        expect(r.layers.length, f).toBeGreaterThan(0)
        expect(r.layers[0].rgba.length, f).toBe(r.layers[0].width * r.layers[0].height * 4)
      } catch (e) {
        // formatos que a Forja não lê precisam explicar o motivo (ex.: 16 bits, ZIP)
        expect((e as Error).message, f).toMatch(/bits|ZIP|PSB|RGB/)
      }
    }
  }, 120000)
})

describe('laço magnético', () => {
  it('o contorno gruda na borda entre duas cores', () => {
    const W = 80
    const H = 60
    const rgba = new Uint8Array(W * H * 4)
    // metade de cima escura, de baixo clara: borda horizontal em y = 30
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgba.set(y < 30 ? [20, 20, 20, 255] : [230, 230, 230, 255], (y * W + x) * 4)
    const map = edgeCostMap(rgba, W, H)
    // pontos clicados um pouco fora da borda
    const path = livewire(map, { x: 5, y: 27 }, { x: 75, y: 33 })
    expect(path[0]).toEqual({ x: 5.5, y: 27.5 })
    expect(path[path.length - 1]).toEqual({ x: 75.5, y: 33.5 })
    const middle = path.filter((p) => p.x > 15 && p.x < 65)
    expect(middle.length).toBeGreaterThan(30)
    for (const p of middle) expect(Math.abs(p.y - 30)).toBeLessThanOrEqual(1.5)
  })
})

describe('guias no documento', () => {
  it('guarda e valida', () => {
    const m = newDocMeta(32, 32, 'layer-1')
    m.guides = [{ axis: 'x', pos: 10 }]
    expect(() => validateDocMeta(JSON.parse(JSON.stringify(m)))).not.toThrow()
    expect(() => validateDocMeta({ ...m, guides: [{ axis: 'z', pos: 1 }] })).toThrow(/Guias/)
  })
})

describe('correções automáticas da criação por IA', () => {
  it('traz o brilho para a faixa oficial, tira extremos, corta a borda, monta sem emenda e faz pintura por números', async () => {
    const { fitAlbedoRange, softenExtremes, cropBorder, tilePattern, toPaintByNumber, fourColors } = await import('../src/shared/autofix')
    const { seamScore, lum } = await import('../src/shared/imaging/analysis')
    const W = 32
    const d = new Uint8Array(W * W * 4)
    for (let i = 0; i < W * W; i++) {
      const v = (i % W) * 8 // 0..248 — escuro e claro demais
      d.set([v, v, v, 255], i * 4)
    }
    const img = { width: W, height: W, data: d }
    const fit = fitAlbedoRange(img, 55, 220)
    let mn = 255
    let mx = 0
    for (let i = 0; i < fit.data.length; i += 4) {
      const l = lum(fit.data[i], fit.data[i + 1], fit.data[i + 2]) * 255
      mn = Math.min(mn, l)
      mx = Math.max(mx, l)
    }
    expect(mn).toBeGreaterThanOrEqual(54)
    expect(mx).toBeLessThanOrEqual(221)
    const ext = softenExtremes({ width: 1, height: 1, data: new Uint8Array([255, 0, 0, 255]) })
    expect(ext.data[0]).toBeLessThanOrEqual(240)
    expect(ext.data[1]).toBeGreaterThanOrEqual(16)
    const c = cropBorder(img, 0.1)
    expect([c.width, c.height]).toEqual([26, 26])
    const t = tilePattern(img, 64, 2)
    expect(t.width).toBe(64)
    expect(seamScore(t)).toBeLessThan(0.02)
    const pbn = toPaintByNumber(img)
    const used = new Set<string>()
    for (let i = 0; i < pbn.data.length; i += 4) used.add(`${pbn.data[i]},${pbn.data[i + 1]},${pbn.data[i + 2]}`)
    expect([...used].sort()).toEqual(['0,0,0', '0,0,255', '0,255,0', '255,0,0'])
    expect(fourColors(['#ff0000', '#00ff00'])).toEqual([[255, 0, 0], [0, 255, 0], [255, 0, 0], [0, 255, 0]])
  })
})
