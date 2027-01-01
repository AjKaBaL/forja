import { describe, expect, it } from 'vitest'
import { deflateSync } from 'node:zlib'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { defaultBody, paintTriangles, parseGlb } from '../src/shared/model/glb'
import { classifyParts, muzzleAtMax, projectionFrame } from '../src/shared/livery'
import { rasterizeTriangles } from '../src/shared/model/uv'
import { bodyMetalParts, metalPlan, partBoxes, partRoles, PISTOLS, triRoles } from '../src/shared/composition'
import { gripSurface, magazineBase } from '../src/shared/grip'
import { buildIslands, smoothRegion } from '../src/shared/model/uv'
const DIR = join(process.env.APPDATA ?? '', 'Forja', 'cache', 'models', 'build-26445667', 'models')
const OUT = process.env.PREVIEW_DIR ?? ''
const has = (w: string) => existsSync(join(DIR, `${w}.glb`))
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


// Plano de metais de cada arma (o que foi aprovado na AK "Enchanted Castle", levado às outras):
// confere as regras peça a peça e, com PREVIEW_DIR, desenha o plano dos dois lados
// (azul = metal de destaque, roxo = cano, marrom = borracha, bege = arte).
const WEAPONS = ['weapon_ak47', 'weapon_awp', 'weapon_m4a1', 'weapon_m4a1_silencer', 'weapon_galilar', 'weapon_deagle', 'weapon_usp_silencer', 'weapon_glock']

function load(weapon: string) {
  const body = defaultBody(parseGlb(new Uint8Array(readFileSync(join(DIR, weapon + '.glb')))))
  const tris = paintTriangles(body)
  const parts = classifyParts(body, tris)
  return { body, tris, parts, plan: metalPlan(body, tris, parts, weapon), boxes: partBoxes(body, tris, parts) }
}

describe('plano de metais por arma', () => {
  for (const weapon of WEAPONS)
    it.skipIf(!has(weapon))(weapon, { timeout: 60000 }, () => {
      const { body, tris, parts, plan, boxes } = load(weapon)
      const nothingTwice = [...plan.barrel].every((p) => !plan.highlight.has(p) && !plan.rubber.has(p))
      expect(nothingTwice).toBe(true)
      expect(plan.highlight.size).toBeGreaterThan(10)
      if (PISTOLS.has(weapon)) {
        // pistola: a arte cobre a arma toda, sem cano roxo nem borracha
        expect(plan.barrel.size).toBe(0)
        expect(plan.rubber.size).toBe(0)
        if (weapon === 'weapon_glock') expect(plan.art.size).toBeGreaterThanOrEqual(5) // ranhuras do ferrolho na cor da arte
      } else {
        // fuzil: cano chega na boca da arma e fica na altura do cano (não o tubo de gás de cima)
        expect(plan.barrel.size).toBeGreaterThan(0)
        const d0 = Math.min(...[...plan.barrel].map((p) => boxes.get(p)!.d0))
        expect(d0).toBeLessThan(0.12)
        // borracha só na empunhadura (um grupo, no meio da arma) — na AWP, a soleira de borracha na ponta
        expect(plan.rubber.size).toBeGreaterThan(0)
        const dc = [...plan.rubber].map((p) => (boxes.get(p)!.d0 + boxes.get(p)!.d1) / 2)
        if (weapon === 'weapon_awp') expect(Math.min(...dc)).toBeGreaterThan(0.9)
        else {
          expect(Math.max(...dc) - Math.min(...dc)).toBeLessThan(0.15)
          expect(Math.min(...dc)).toBeGreaterThan(0.5)
          expect(Math.max(...dc)).toBeLessThan(0.85)
        }
        // empunhadura no modelo aprovado: base (sapata) na cor de destaque, pequena perto da borracha toda;
        // a soleira da AWP não tem base
        const g = gripSurface(body, tris, parts.partOfTri, plan.rubber, 512, 512, plan.gripBase)
        let rub = 0
        let base = 0
        for (const f of g.flag) f === 1 ? rub++ : f === 2 && base++
        expect(plan.gripBase).toBe(weapon !== 'weapon_awp')
        if (weapon === 'weapon_awp') expect(base).toBe(0)
        else {
          expect(base).toBeGreaterThan(0)
          expect(base).toBeLessThan(rub * 0.3)
        }
        // metal do carregador: só o fundo e a faixa das costas (pequeno perto do carregador todo)
        const roleTri = triRoles(body, tris, parts.partOfTri, partRoles(body, tris, parts, weapon), weapon)
        const isMag = (t: number) => roleTri[t] === 'carregador'
        const mb = magazineBase(body, tris, isMag, 512, 512, muzzleAtMax(body, tris, parts))
        let magPx = 0
        for (const v of rasterizeTriangles(body, tris, 512, 512, isMag).data) if (v) magPx++
        let basePx = 0
        for (const v of mb) basePx += v
        if (magPx > 0) {
          expect(basePx).toBeGreaterThan(0)
          expect(basePx).toBeLessThan(magPx * 0.25)
        }
      }
      if (OUT) draw(weapon, body, tris, parts, plan)
    })
})

// "sem as peças do corpo": os metais em cima do receptor (M4A4 e AK) ficam com a arte; o trilho de cima,
// o gatilho/guarda-mato, a frente e a coronha continuam metal
describe('peças do corpo (ajuste "sem o corpo")', () => {
  for (const weapon of ['weapon_m4a1', 'weapon_ak47'])
    it.skipIf(!has(weapon))(weapon, { timeout: 60000 }, () => {
      const { body, tris, parts, plan, boxes } = load(weapon)
      const keep = bodyMetalParts(body, tris, parts, plan.highlight, weapon)
      expect(keep.size).toBeGreaterThan(20)
      expect(keep.size).toBeLessThan(plan.highlight.size * 0.6)
      for (const p of keep) {
        const b = boxes.get(p)!
        expect(b.d0).toBeGreaterThan(0.35) // nada da frente
        expect(b.d1).toBeLessThan(0.8) // nada da coronha
        expect(b.w0).toBeGreaterThan(0.05) // nem o trilho/mira de cima
      }
    })
})

// "Cor da peça — só até as quinas": na M4A4 a lateral do carregador é uma ilha só com os frisos; o clique
// tem de pegar só a faixa lisa clicada (a parede do friso é quina), não o carregador todo
describe('cor da peça só até as quinas', () => {
  it.skipIf(!has('weapon_m4a1'))('carregador da M4A4 dividido nos frisos', { timeout: 60000 }, () => {
    const body = defaultBody(parseGlb(new Uint8Array(readFileSync(join(DIR, 'weapon_m4a1.glb')))))
    const isl = buildIslands(body, paintTriangles(body))
    const parts = classifyParts(body, isl.tris)
    const roleTri = triRoles(body, isl.tris, parts.partOfTri, partRoles(body, isl.tris, parts, 'weapon_m4a1'), 'weapon_m4a1')
    const cnt = new Map<number, number>()
    for (let t = 0; t < isl.tris.length / 3; t++) if (roleTri[t] === 'carregador') cnt.set(isl.triIsland[t], (cnt.get(isl.triIsland[t]) ?? 0) + 1)
    const [id, total] = [...cnt].sort((a, b) => b[1] - a[1])[0]
    const seen = new Set<number>()
    let regions = 0
    let biggest = 0
    for (let t = 0; t < isl.tris.length / 3; t++) {
      if (isl.triIsland[t] !== id || seen.has(t)) continue
      const r = smoothRegion(body, isl, t)
      for (const o of r) {
        expect(isl.triIsland[o]).toBe(id)
        seen.add(o)
      }
      regions++
      biggest = Math.max(biggest, r.size)
    }
    expect(regions).toBeGreaterThan(5)
    expect(biggest).toBeLessThan(total * 0.6)
  })
  // "Só a face plana": no fundo do pegador, não sobe pela borda arredondada até a lateral
  it.skipIf(!has('weapon_m4a1'))('fundo do pegador da M4A4 sem a lateral', { timeout: 60000 }, () => {
    const body = defaultBody(parseGlb(new Uint8Array(readFileSync(join(DIR, 'weapon_m4a1.glb')))))
    const isl = buildIslands(body, paintTriangles(body))
    const parts = classifyParts(body, isl.tris)
    const rt = triRoles(body, isl.tris, parts.partOfTri, partRoles(body, isl.tris, parts, 'weapon_m4a1'), 'weapon_m4a1')
    const pos = body.positions
    const T = isl.tris
    const ny = (t: number) => {
      const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3
      const u = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]]
      const v = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]]
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      return n[1] / (Math.hypot(n[0], n[1], n[2]) || 1)
    }
    let start = -1
    let low = Infinity
    for (let t = 0; t < T.length / 3; t++) if (rt[t] === 'empunhadura' && ny(t) < -0.9 && pos[T[t * 3] * 3 + 1] < low) (low = pos[T[t * 3] * 3 + 1]), (start = t)
    const sides = (r: Set<number>) => [...r].filter((t) => Math.abs(ny(t)) < 0.5).length
    expect(sides(smoothRegion(body, isl, start, 30, 35))).toBe(0)
    expect(sides(smoothRegion(body, isl, start))).toBeGreaterThan(50) // até as quinas sobe pela lateral
  })
})

function draw(weapon: string, body: ReturnType<typeof defaultBody>, tris: Uint32Array, parts: ReturnType<typeof classifyParts>, plan: ReturnType<typeof metalPlan>) {
  {
    const f = projectionFrame(body, tris)
    const la = f.lengthAxis, sa = f.sideAxis, len = f.max[la]-f.min[la], hgt = f.max[1]-f.min[1]
    const pos = body.positions
    const colOf = (p: number) => plan.barrel.has(p) ? [150, 60, 210] : plan.rubber.has(p) ? [70, 40, 30] : plan.highlight.has(p) ? [90, 150, 255] : parts.kinds[p] === 'metal' ? [60, 62, 70] : [225, 205, 170]
    const W = 1400, H = Math.round(W * hgt / len), img = new Uint8Array(W * H * 2 * 4).fill(255)
    for (const side of [1, -1]) {
      const zb = new Float32Array(W * H).fill(-Infinity), oy = side > 0 ? 0 : H
      for (let t = 0; t < tris.length / 3; t++) {
        const p = parts.partOfTri[t], c = colOf(p)
        const P = [0, 1, 2].map((k) => { const v = tris[t * 3 + k] * 3; return [(side > 0 ? pos[v + la] - f.min[la] : f.max[la] - pos[v + la]) / len * W, (1 - (pos[v + 1] - f.min[1]) / hgt) * H, side * pos[v + sa], pos[v], pos[v + 1], pos[v + 2]] })
        const ar = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]); if (Math.abs(ar) < 1e-9) continue
        const ux = P[1][3] - P[0][3], uy = P[1][4] - P[0][4], uz = P[1][5] - P[0][5], vx = P[2][3] - P[0][3], vy = P[2][4] - P[0][4], vz = P[2][5] - P[0][5]
        const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], nl = Math.hypot(n[0], n[1], n[2]) || 1
        const sh = 0.55 + 0.45 * Math.abs(n[sa] / nl) + 0.15 * (n[1] / nl)
        for (let y = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))); y <= Math.min(H - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1]))); y++)
          for (let x = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))); x <= Math.min(W - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0]))); x++) {
            const l0 = ((P[1][0] - x) * (P[2][1] - y) - (P[2][0] - x) * (P[1][1] - y)) / ar, l1 = ((P[2][0] - x) * (P[0][1] - y) - (P[0][0] - x) * (P[2][1] - y)) / ar, l2 = 1 - l0 - l1
            if (l0 < 0 || l1 < 0 || l2 < 0) continue
            const z = P[0][2] * l0 + P[1][2] * l1 + P[2][2] * l2, i = y * W + x
            if (z <= zb[i]) continue
            zb[i] = z
            img.set([c[0] * sh, c[1] * sh, c[2] * sh, 255].map((v) => Math.max(0, Math.min(255, Math.round(v)))), ((y + oy) * W + x) * 4)
          }
      }
    }
    writeFileSync(join(OUT, `plano-${weapon}.png`), png(W, H * 2, img))
  }
}
