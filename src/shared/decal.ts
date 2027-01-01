// "Arte na arma": uma imagem da pessoa (ilustração, logo próprio, foto tratada…) posicionada na arma
// vista de lado — centro, tamanho, rotação, espelho, lado — e projetada no modelo oficial. Fica numa
// camada própria. Funções puras (sem DOM): testadas no Node.

import type { ModelBody } from './model/glb'
import { rasterizeTriangles } from './model/uv'
import { projectionFrame } from './livery'
import type { Rgba } from './imaging/analysis'

export interface DecalPlacement {
  /** Centro na arma vista de lado: u ao longo do comprimento (0–1), v na altura (0 = topo). */
  cu: number
  cv: number
  /** Altura da arte como fração da altura da arma. */
  size: number
  /** Graus, sentido horário. */
  rotation: number
  flip: boolean
  /** 0 = os dois lados; 1 ou -1 = só um lado da arma. */
  side: 0 | 1 | -1
  /** No outro lado, desespelha a arte (para textos e desenhos com direção ficarem certos). */
  fixMirror: boolean
  /** 0–0,9: só nas faces voltadas para o lado (evita esticar em cima/embaixo e nas curvas). */
  sideOnly: number
  /** 0–1. */
  opacity: number
}

export const DEFAULT_PLACEMENT: DecalPlacement = { cu: 0.5, cv: 0.45, size: 0.5, rotation: 0, flip: false, side: 0, fixMirror: true, sideOnly: 0.35, opacity: 1 }

function sampleNearestBilinear(img: Rgba, x: number, y: number, out: number[]): void {
  const fx = Math.min(img.width - 1, Math.max(0, x - 0.5))
  const fy = Math.min(img.height - 1, Math.max(0, y - 0.5))
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(img.width - 1, x0 + 1)
  const y1 = Math.min(img.height - 1, y0 + 1)
  const ax = fx - x0
  const ay = fy - y0
  const d = img.data
  for (let c = 0; c < 4; c++) {
    const a = d[(y0 * img.width + x0) * 4 + c] * (1 - ax) + d[(y0 * img.width + x1) * 4 + c] * ax
    const b = d[(y1 * img.width + x0) * 4 + c] * (1 - ax) + d[(y1 * img.width + x1) * 4 + c] * ax
    out[c] = a * (1 - ay) + b * ay
  }
}

/** Projeta a arte no UV da arma (textura `size`×`size`, transparente fora da arte). */
export function projectDecal(body: ModelBody, tris: Uint32Array, size: number, art: Rgba, o: DecalPlacement): Rgba {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const sa = f.sideAxis
  const len = f.max[la] - f.min[la] || 1
  const hgt = f.max[1] - f.min[1] || 1
  const out = new Uint8Array(size * size * 4)
  const pos = body.positions
  const nrm = body.normals
  const rot = (o.rotation * Math.PI) / 180
  const cs = Math.cos(rot)
  const sn = Math.sin(rot)
  const artAspect = art.width / art.height
  const s = [0, 0, 0, 0]
  const fn = [0, 0, 0]
  let lastT = -1
  rasterizeTriangles(body, tris, size, size, () => true, undefined, (t, l0, l1, l2, pixel) => {
    const a = tris[t * 3] * 3
    const b = tris[t * 3 + 1] * 3
    const c = tris[t * 3 + 2] * 3
    if (!nrm && t !== lastT) {
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
      fn[0] = uy * vz - uz * vy
      fn[1] = uz * vx - ux * vz
      fn[2] = ux * vy - uy * vx
      lastT = t
    }
    const N = (k: number) => (nrm ? nrm[a + k] * l0 + nrm[b + k] * l1 + nrm[c + k] * l2 : fn[k])
    const nl = Math.hypot(N(0), N(1), N(2)) || 1
    const nsSigned = N(sa) / nl
    if (Math.abs(nsSigned) < o.sideOnly) return 0
    const sign = nsSigned >= 0 ? 1 : -1
    if (o.side !== 0 && sign !== o.side) return 0
    const P = (k: number) => pos[a + k] * l0 + pos[b + k] * l1 + pos[c + k] * l2
    const u = (P(la) - f.min[la]) / len
    const v = 1 - (P(1) - f.min[1]) / hgt
    // coordenadas no espaço da arte: altura da arte = size (em fração da altura da arma)
    let dx = ((u - o.cu) * len) / hgt / o.size // em "alturas da arte"
    let dy = (v - o.cv) / o.size
    const rx = dx * cs + dy * sn
    const ry = -dx * sn + dy * cs
    dx = rx
    dy = ry
    let ax = dx / artAspect + 0.5
    const ay = dy + 0.5
    if (o.flip) ax = 1 - ax
    if (o.fixMirror && sign < 0 && o.side === 0) ax = 1 - ax
    if (ax < 0 || ax > 1 || ay < 0 || ay > 1) return 0
    sampleNearestBilinear(art, ax * art.width, ay * art.height, s)
    // borda suave onde a face começa a virar
    const edge = o.sideOnly > 0 ? Math.min(1, (Math.abs(nsSigned) - o.sideOnly) / 0.08) : 1
    const alpha = Math.round(s[3] * o.opacity * edge)
    if (alpha <= 0) return 0
    out.set([Math.round(s[0]), Math.round(s[1]), Math.round(s[2]), alpha], pixel * 4)
    return 255
  })
  return { width: size, height: size, data: out }
}

/** Silhueta da arma vista de lado (para posicionar a arte arrastando): máscara `w`×`h`. */
export function sideSilhouette(body: ModelBody, tris: Uint32Array, w: number): { width: number; height: number; data: Uint8Array } {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = f.max[la] - f.min[la] || 1
  const hgt = f.max[1] - f.min[1] || 1
  const h = Math.max(8, Math.round((w * hgt) / len))
  const data = new Uint8Array(w * h)
  const pos = body.positions
  for (let t = 0; t < tris.length / 3; t++) {
    const P = [0, 1, 2].map((k) => {
      const v = tris[t * 3 + k] * 3
      return [((pos[v + la] - f.min[la]) / len) * w, (1 - (pos[v + 1] - f.min[1]) / hgt) * h]
    })
    const ar = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1])
    if (Math.abs(ar) < 1e-9) continue
    const x0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0])))
    const x1 = Math.min(w - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])))
    const y0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1])))
    const y1 = Math.min(h - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])))
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5
        const py = y + 0.5
        const l0 = ((P[1][0] - px) * (P[2][1] - py) - (P[2][0] - px) * (P[1][1] - py)) / ar
        const l1 = ((P[2][0] - px) * (P[0][1] - py) - (P[0][0] - px) * (P[2][1] - py)) / ar
        if (l0 < -0.01 || l1 < -0.01 || l0 + l1 > 1.01) continue
        data[y * w + x] = 255
      }
  }
  return { width: w, height: h, data }
}
