// Empunhadura de borracha no modelo aprovado (referência do usuário, 13/11/2026): quadriculado em diamante
// cobrindo quase todo o lado, uma moldura lisa e fina em volta, borracha grafite com um toque do tom da
// skin e a BASE (a sapata embaixo) na cor de destaque da skin. Usado pela criação automática e pelo
// "Destacar metais", para as duas saírem iguais.
import type { ModelBody } from './model/glb'
import { rasterizeTriangles } from './model/uv'
import { edgeDistance, finishPixel, panelBorder, type C3 } from './materials'
import { projectionFrame } from './livery'

export interface GripSurface {
  /** Por pixel: 0 = fora, 1 = borracha, 2 = base (sapata) na cor de destaque. */
  flag: Uint8Array
  /** Distância até a borda da borracha (moldura lisa perto da borda). */
  edge: Uint8Array
  border: number
}

/**
 * Onde fica a borracha e onde fica a base da empunhadura na textura. A base é uma faixa em volta do pé
 * da empunhadura (7% de baixo da altura dela, como a sapata da referência, que aparece de lado) mais as
 * faces viradas para BAIXO no terço de baixo (o apoio do dedo, lá em cima, também olha para baixo e
 * fica de fora). `withBase` = false para soleiras (a borracha da coronha da AWP não tem sapata).
 */
export function gripSurface(body: ModelBody, tris: Uint32Array, partOfTri: Int32Array, rubber: Set<number>, W: number, H: number, withBase = true, pad = 4): GripSurface {
  const pos = body.positions
  const nrm = body.normals
  // altura (eixo y do modelo) da empunhadura, para achar o terço de baixo
  let lo = Infinity
  let hi = -Infinity
  for (let t = 0; t < tris.length / 3; t++) {
    if (!rubber.has(partOfTri[t])) continue
    for (let k = 0; k < 3; k++) {
      const y = pos[tris[t * 3 + k] * 3 + 1]
      if (y < lo) lo = y
      if (y > hi) hi = y
    }
  }
  const cut = lo + (hi - lo) * 0.3
  const foot = lo + (hi - lo) * 0.07
  const fn = [0, 0, 0]
  const mask = rasterizeTriangles(body, tris, W, H, (t) => rubber.has(partOfTri[t]), undefined, (t, l0, l1, l2) => {
    if (!withBase) return 1
    const a = tris[t * 3] * 3
    const b = tris[t * 3 + 1] * 3
    const c = tris[t * 3 + 2] * 3
    if (!nrm) {
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
      fn[0] = uy * vz - uz * vy
      fn[1] = uz * vx - ux * vz
      fn[2] = ux * vy - uy * vx
    }
    const N = (k: number) => (nrm ? nrm[a + k] * l0 + nrm[b + k] * l1 + nrm[c + k] * l2 : fn[k])
    const ny = N(1) / (Math.hypot(N(0), N(1), N(2)) || 1)
    const y = pos[a + 1] * l0 + pos[b + 1] * l1 + pos[c + 1] * l2
    return y < foot || (ny < -0.6 && y < cut) ? 2 : 1
  })
  const flag = new Uint8Array(W * H)
  for (let i = 0; i < flag.length; i++) flag[i] = mask.data[i] === 2 ? 2 : mask.data[i] ? 1 : 0
  // a moldura contorna só a borracha (a base também é borda); medida na ilha, antes da folga de fora
  const rub = new Uint8Array(W * H)
  for (let i = 0; i < rub.length; i++) rub[i] = flag[i] === 1 ? 1 : 0
  const edge = edgeDistance(rub, W, H)
  if (pad > 0) {
    // estende alguns pixels para fora da ilha (só no vão vazio do UV, sem invadir outra peça): no jogo a
    // textura é filtrada e, sem isso, a cor da arte vazaria como um fio na borda da empunhadura
    const used = rasterizeTriangles(body, tris, W, H, () => true).data
    for (let k = 0; k < pad; k++) {
      const next = flag.slice()
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x
          if (flag[i] || used[i]) continue
          const v = (x > 0 && flag[i - 1]) || (x < W - 1 && flag[i + 1]) || (y > 0 && flag[i - W]) || (y < H - 1 && flag[i + W]) || 0
          if (v) next[i] = v
        }
      flag.set(next)
    }
  }
  return { flag, edge, border: panelBorder(edge, W) }
}

/**
 * METAL do carregador, como nas skins lançadas (M4A4 Falak): só o FUNDO (as faces de baixo, a chapa) e uma
 * FAIXA no meio das COSTAS (a face virada para a coronha). Os lados levam a arte até embaixo, e ela
 * contorna a frente e as costas dos dois lados da faixa.
 * Devolve 1 nos pixels de metal. `stripe` = largura da faixa (fração da espessura do carregador).
 */
export function magazineBase(body: ModelBody, tris: Uint32Array, isMag: (t: number) => boolean, W: number, H: number, muzzleAtMax: boolean, stripe = 0.34): Uint8Array {
  const pos = body.positions
  const out = new Uint8Array(W * H)
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const sa = f.sideAxis
  // costas = lado da coronha (oposto à boca do cano)
  const back = muzzleAtMax ? -1 : 1
  let lo = Infinity
  let hi = -Infinity
  let s0 = Infinity
  let s1 = -Infinity
  for (let t = 0; t < tris.length / 3; t++) {
    if (!isMag(t)) continue
    for (let k = 0; k < 3; k++) {
      const o = tris[t * 3 + k] * 3
      lo = Math.min(lo, pos[o + 1])
      hi = Math.max(hi, pos[o + 1])
      s0 = Math.min(s0, pos[o + sa])
      s1 = Math.max(s1, pos[o + sa])
    }
  }
  if (!(hi > lo) || !(s1 > s0)) return out
  const mid = (s0 + s1) / 2
  const half = ((s1 - s0) * stripe) / 2
  // 2 = fundo, 1 = costas (a faixa é decidida por pixel)
  const kind = new Uint8Array(tris.length / 3)
  for (let t = 0; t < tris.length / 3; t++) {
    if (!isMag(t)) continue
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    const cy = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3
    if (n[1] / l < -0.6 && cy < lo + (hi - lo) * 0.3) kind[t] = 2
    else if ((n[la] * back) / l > 0.6) kind[t] = 1
  }
  const m = rasterizeTriangles(body, tris, W, H, (t) => kind[t] > 0, undefined, (t, l0, l1, l2) => {
    if (kind[t] === 2) return 1
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3
    const sv = pos[a + sa] * l0 + pos[b + sa] * l1 + pos[c + sa] * l2
    return Math.abs(sv - mid) <= half ? 1 : 0
  })
  for (let i = 0; i < out.length; i++) out[i] = m.data[i] === 1 ? 1 : 0
  return out
}

/**
 * Um pixel da empunhadura: [r, g, b, metalicidade, rugosidade] (null fora dela). `rubber` = cor da
 * borracha, `accent` = metal de destaque da skin (para a base).
 */
export function gripPixel(g: GripSurface, i: number, W: number, rubber: C3, accent: C3): [number, number, number, number, number] | null {
  if (g.flag[i] === 2) return [accent[0], accent[1], accent[2], 235, 70]
  if (g.flag[i] !== 1) return null
  return finishPixel('borracha', rubber, i % W, (i / W) | 0, W, g.edge[i], g.border)
}
