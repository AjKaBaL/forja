// Prévia manual (pula sem PART_ART_DIR): monta as 4 ilustrações por peça (PNG na pasta) na AK-47 do
// cache, do mesmo jeito que a criação automática, e desenha a arma de lado e de baixo com a textura.
// Uso: PART_ART_DIR=<pasta com parte-corpo.png ...> PREVIEW_DIR=<saída> npx vitest run tests/partArtPreview.test.ts
import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync, deflateSync } from 'node:zlib'
import { defaultBody, paintTriangles, parseGlb } from '../src/shared/model/glb'
import { classifyParts, projectDesign, projectionFrame, sideAspect } from '../src/shared/livery'
import { contrastMetal, smallPanelParts, coverBox, unionBox, frontParts, mechanismParts, partRoles, roleBoxes, triRoles, type PartRole } from '../src/shared/composition'
import type { Rgba } from '../src/shared/imaging/analysis'

const DIR = process.env.PART_ART_DIR ?? ''
const OUT = process.env.PREVIEW_DIR ?? ''
const MODEL = join(process.env.APPDATA ?? '', 'Forja', 'cache', 'models', 'build-26445667', 'models', 'weapon_ak47.glb')

/** Leitor mínimo de PNG RGB/RGBA 8 bits sem entrelaçamento (o que o Forge devolve). */
function readPng(file: string): Rgba {
  const b = readFileSync(file)
  let o = 8
  let w = 0
  let h = 0
  let ct = 0
  const idat: Buffer[] = []
  while (o < b.length) {
    const len = b.readUInt32BE(o)
    const type = b.toString('ascii', o + 4, o + 8)
    const d = b.subarray(o + 8, o + 8 + len)
    if (type === 'IHDR') ((w = d.readUInt32BE(0)), (h = d.readUInt32BE(4)), (ct = d[9]))
    if (type === 'IDAT') idat.push(d)
    o += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const bpp = ct === 6 ? 4 : 3
  const out = new Uint8Array(w * h * 4)
  const prev = new Uint8Array(w * bpp)
  const cur = new Uint8Array(w * bpp)
  let p = 0
  for (let y = 0; y < h; y++) {
    const f = raw[p++]
    for (let x = 0; x < w * bpp; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0
      const up = prev[x]
      const c = x >= bpp ? prev[x - bpp] : 0
      let v = raw[p++]
      if (f === 1) v += a
      else if (f === 2) v += up
      else if (f === 3) v += (a + up) >> 1
      else if (f === 4) {
        const pa = Math.abs(up - c)
        const pb = Math.abs(a - c)
        const pc = Math.abs(a + up - 2 * c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c
      }
      cur[x] = v & 255
    }
    for (let x = 0; x < w; x++) out.set([cur[x * bpp], cur[x * bpp + 1], cur[x * bpp + 2], 255], (y * w + x) * 4)
    prev.set(cur)
  }
  return { width: w, height: h, data: out }
}

function png(w: number, h: number, rgba: Uint8Array): Buffer {
  const crcT = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (b: Buffer) => {
    let c = 0xffffffff
    for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(d.length)
    const td = Buffer.concat([Buffer.from(t), d])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** A arma vista de um eixo com a textura (amostra pelo UV de cada pixel). */
function render(body: ReturnType<typeof defaultBody>, tris: Uint32Array, tex: Rgba, W: number, view: 'lado' | 'baixo' | 'cima'): { w: number; h: number; data: Uint8Array } {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const ya = view === 'lado' ? 1 : f.sideAxis
  const za = view === 'lado' ? f.sideAxis : 1
  const H = Math.round((W * (f.max[ya] - f.min[ya])) / (f.max[la] - f.min[la]))
  const img = new Uint8Array(W * H * 4)
  const zb = new Float32Array(W * H).fill(view === 'baixo' ? Infinity : -Infinity)
  const pos = body.positions
  const uvs = body.uvs
  for (let t = 0; t < tris.length / 3; t++) {
    const idx = [0, 1, 2].map((k) => tris[t * 3 + k])
    const P = idx.map((v) => [((pos[v * 3 + la] - f.min[la]) / (f.max[la] - f.min[la])) * W, (1 - (pos[v * 3 + ya] - f.min[ya]) / (f.max[ya] - f.min[ya])) * H, pos[v * 3 + za]])
    const ar = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1])
    if (Math.abs(ar) < 1e-9) continue
    for (let y = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))); y <= Math.min(H - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1]))); y++)
      for (let x = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))); x <= Math.min(W - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0]))); x++) {
        const l0 = ((P[1][0] - x) * (P[2][1] - y) - (P[2][0] - x) * (P[1][1] - y)) / ar
        const l1 = ((P[2][0] - x) * (P[0][1] - y) - (P[0][0] - x) * (P[2][1] - y)) / ar
        const l2 = 1 - l0 - l1
        if (l0 < 0 || l1 < 0 || l2 < 0) continue
        const z = P[0][2] * l0 + P[1][2] * l1 + P[2][2] * l2
        const i = y * W + x
        if (view === 'baixo' ? z >= zb[i] : z <= zb[i]) continue
        zb[i] = z
        const u = uvs[idx[0] * 2] * l0 + uvs[idx[1] * 2] * l1 + uvs[idx[2] * 2] * l2
        const v = uvs[idx[0] * 2 + 1] * l0 + uvs[idx[1] * 2 + 1] * l1 + uvs[idx[2] * 2 + 1] * l2
        const tx = Math.min(tex.width - 1, Math.max(0, Math.floor(u * tex.width)))
        const ty = Math.min(tex.height - 1, Math.max(0, Math.floor(v * tex.height)))
        img.set(tex.data.subarray((ty * tex.width + tx) * 4, (ty * tex.width + tx) * 4 + 4), i * 4)
      }
  }
  return { w: W, h: H, data: img }
}

describe('prévia: ilustração por peça na AK-47', () => {
  it.skipIf(!DIR || !existsSync(MODEL))('monta e desenha', () => {
    const body = defaultBody(parseGlb(new Uint8Array(readFileSync(MODEL))))
    const tris = paintTriangles(body)
    const parts = classifyParts(body, tris)
    const roles = partRoles(body, tris, parts, 'weapon_ak47')
    const rt = triRoles(body, tris, parts.partOfTri, roles)
    const boxes = roleBoxes(body, tris, rt)
    const W = 2048
    const H = Math.round(W * sideAspect(projectionFrame(body, tris)))
    const load = (n: string) => (existsSync(join(DIR, `parte-${n}.png`)) ? readPng(join(DIR, `parte-${n}.png`)) : null)
    const art = { corpo: load('corpo')!, carregador: load('carregador'), coronha: load('coronha'), guarda: load('guarda') }
    const fit = (img: Rgba | null, r: PartRole) => (img && boxes[r] ? coverBox(img, W, H, boxes[r]!) : null)
    const main = coverBox(art.corpo, W, H, unionBox(boxes.principal!, boxes.carregador))
    const per: Partial<Record<PartRole, Rgba | null>> = { coronha: fit(art.coronha, 'coronha'), guarda: fit(art.guarda, 'guarda') }
    const mech = mechanismParts(body, tris, parts)
    const front = frontParts(body, tris, parts)
    for (const p of smallPanelParts(parts)) mech.add(p)
    const gold: [number, number, number, number] = [...contrastMetal(main), 255]
    const tex = projectDesign(
      body,
      tris,
      2048,
      main,
      12,
      (t) => {
        const p = parts.partOfTri[t]
        const k = parts.kinds[p]
        if (front.all.has(p)) return front.long.has(p) ? [70, 58, 92, 255] : gold
        return mech.has(p) ? gold : k === 'metal' ? [50, 50, 56, 255] : k === 'detalhe' ? gold : null
      },
      0,
      (t) => per[rt[t]] ?? null,
      { color: [150, 130, 175, 255], trim: gold }
    ).image
    mkdirSync(OUT, { recursive: true })
    for (const v of ['lado', 'baixo', 'cima'] as const) {
      const r = render(body, tris, tex, 1400, v)
      writeFileSync(join(OUT, `ak-${v}.png`), png(r.w, r.h, r.data))
    }
    expect(tex.data.length).toBe(2048 * 2048 * 4)
  })
})
