// Composição por peça — a estrutura das skins lançadas mais bonitas: cada peça da arma tem um papel.
// A ilustração principal ocupa o corpo e o carregador; o guarda-mão ganha um desenho próprio e mais
// calmo; a coronha vira outro material (escuro com veios metálicos); a empunhadura fica escura; o cano
// fica em metal escuro e as peças pequenas (miras, rebites, alavancas) na cor de destaque metálica.
// Só a ESTRUTURA é aprendida das skins lançadas; nenhum desenho delas é copiado.
// Funções puras (sem DOM): testadas no Node.

import type { ModelBody } from './model/glb'
import { wrapSpans, wrapTurn, Canvas, gripParts, muzzleAtMax, projectionFrame, rng, sideAspect, type PartKind } from './livery'
import type { Rgba } from './imaging/analysis'
import { checkering } from './materials'

type C3 = [number, number, number]

export type PartRole = 'principal' | 'carregador' | 'guarda' | 'coronha' | 'empunhadura' | 'metal' | 'detalhe' | 'luneta' | 'secundario' | 'lente'
export const ROLE_LABELS: Record<PartRole, string> = {
  principal: 'corpo (ilustração principal)',
  carregador: 'carregador (ilustração própria)',
  guarda: 'guarda-mão (desenho próprio)',
  coronha: 'coronha (outro material)',
  empunhadura: 'empunhadura (escura)',
  metal: 'cano e hastes (metal escuro)',
  detalhe: 'peças pequenas (metal de destaque)',
  luneta: 'luneta (arte própria do tema)',
  secundario: 'segundo visual (cor escura + motivo do tema)',
  lente: 'lentes da luneta (vidro escuro)'
}

/**
 * Papel de cada peça. Só fuzis, submetralhadoras, escopetas e afins (arma comprida) ganham guarda-mão e
 * coronha; nas pistolas tudo o que é painel é "principal".
 */
const STOCK_IS_BODY = new Set(['weapon_awp', 'weapon_ssg08', 'weapon_scar20', 'weapon_g3sg1'])

export function partRoles(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }, weapon = ''): PartRole[] {
  const f = projectionFrame(body, tris)
  const n = parts.kinds.length
  const roles: PartRole[] = parts.kinds.map((k) => (k === 'metal' ? 'metal' : k === 'detalhe' ? 'detalhe' : 'principal'))
  // pistolas de FERROLHO com arte só nele (ex.: USP-S, ref. das lançadas — só onde fica): o ferrolho e o
  // silenciador (peças que começam no alto) ficam com a arte; a armação e o punho viram 'empunhadura'
  if (WEAPON_TUNING[weapon]?.slideOnly) {
    const bx = partBoxes(body, tris, parts as { partOfTri: Int32Array; kinds: PartKind[] })
    roles.forEach((r, p) => {
      const b = bx.get(p)
      if (r === 'principal' && b && b.w0 >= 0.15) roles[p] = 'empunhadura'
    })
    return roles
  }
  if (sideAspect(f) > 0.45 || PISTOLS.has(weapon)) return roles
  const atMax = muzzleAtMax(body, tris, parts)
  const la = f.lengthAxis
  const len = f.max[la] - f.min[la] || 1
  const hgt = f.max[1] - f.min[1] || 1
  const pos = body.positions
  // caixa de cada peça vista de lado: d = distância da ponta do cano (0) até a traseira (1); w = altura (0 = topo)
  const box = Array.from({ length: n }, () => [Infinity, Infinity, -Infinity, -Infinity])
  for (let t = 0; t < tris.length / 3; t++) {
    const p = parts.partOfTri[t]
    if (parts.kinds[p] !== 'painel') continue
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const d = atMax ? 1 - u : u
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      const b = box[p]
      if (d < b[0]) b[0] = d
      if (w < b[1]) b[1] = w
      if (d > b[2]) b[2] = d
      if (w > b[3]) b[3] = w
    }
  }
  for (const g of gripParts(body, tris, parts)) roles[g] = 'empunhadura'
  for (let p = 0; p < n; p++) {
    if (roles[p] !== 'principal' || !Number.isFinite(box[p][0])) continue
    const [d0, w0, d1, w1] = box[p]
    const dc = (d0 + d1) / 2
    // coronha: vai até a traseira da arma e começa depois do meio
    if (d1 > 0.9 && d0 > 0.55) roles[p] = 'coronha'
    // guarda-mão: entre o cano e o corpo, na metade de cima, sem descer como um carregador
    else if (dc > 0.1 && dc < 0.45 && d1 < 0.55 && (w0 + w1) / 2 < 0.55 && w1 - w0 < 0.4) roles[p] = 'guarda'
    // carregador: começa abaixo do meio da altura e desce até perto do fundo, no meio da arma
    else if (w0 > 0.42 && w1 > 0.75 && dc > 0.3 && dc < 0.75) roles[p] = 'carregador'
  }
  // rifles de precisão (AWP, SSG, SCAR, G3SG1): a coronha é o corpo da arma e o lugar da arte
  if (STOCK_IS_BODY.has(weapon)) {
    for (let p = 0; p < n; p++) if (roles[p] === 'coronha') roles[p] = 'principal'
    // divisão das peças como nas skins lançadas de AWP (ref. AWP Queen's Gambit — só ONDE ficam as coisas):
    // a luneta com arte própria; carregador, bipé e apoio de rosto num segundo visual (cor escura + motivo)
    for (let p = 0; p < n; p++) {
      if (parts.kinds[p] !== 'painel' || !Number.isFinite(box[p][0]) || (roles[p] !== 'principal' && roles[p] !== 'carregador')) continue
      const [d0, w0, d1, w1] = box[p]
      // as metades grandes da coronha passavam na regra do carregador: são o corpo
      if (roles[p] === 'carregador' && d1 - d0 >= 0.25) roles[p] = 'principal'
      // luneta: a faixa mais alta, no meio da arma
      if (w0 < 0.2 && w1 < 0.37 && d0 > 0.3 && d1 < 0.85) roles[p] = 'luneta'
      // bipé: embaixo do cano, na frente
      else if (w0 > 0.55 && d1 < 0.55) roles[p] = 'secundario'
      // apoio de rosto: faixa fina no alto da traseira
      else if (d0 > 0.8 && w0 > 0.35 && w1 < 0.5) roles[p] = 'secundario'
      // carregador de verdade: peça curta embaixo, na frente do gatilho
      // (com arte própria dele, diferente da luneta)
      else if (d0 >= 0.58 && d1 <= 0.75 && d1 - d0 < 0.12 && w0 > 0.45 && w1 < 0.9) roles[p] = 'carregador'
    }
  }
  return roles
}

const mixC = (a: C3, b: C3, t: number): C3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/**
 * Material escuro com veios metálicos (para a coronha): fibras finas ao longo do comprimento e 2–3 veios
 * sinuosos na cor de destaque, com brilho no meio do veio.
 */
export function veinMaterial(w: number, h: number, base: C3, vein: C3, seed: number): Rgba {
  const r = rng(seed)
  const out = new Uint8Array(w * h * 4)
  // fibras: ruído suave só na altura (linhas ao longo do comprimento), com ondulação lenta
  const rows = 160
  const grain = Array.from({ length: rows + 1 }, () => r())
  const wav = r() * 6
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const yy = (y / h + 0.015 * Math.sin((x / w) * 9 + wav)) * rows
      const i = Math.max(0, Math.min(rows - 1, Math.floor(yy)))
      const g = grain[i] + (grain[i + 1] - grain[i]) * (yy - i)
      const k = 0.82 + g * 0.3
      const o = (y * w + x) * 4
      out[o] = Math.min(255, base[0] * k)
      out[o + 1] = Math.min(255, base[1] * k)
      out[o + 2] = Math.min(255, base[2] * k)
      out[o + 3] = 255
    }
  const cv = new Canvas(w, h)
  cv.data.set(out)
  const veins = 2 + Math.floor(r() * 2)
  for (let k = 0; k < veins; k++) {
    const v0 = 0.2 + r() * 0.6
    const amp = 0.08 + r() * 0.12
    const fr = 1.5 + r() * 2.5
    const ph = r() * 6.28
    const pts: [number, number][] = []
    for (let i = 0; i <= 60; i++) {
      const u = i / 60
      pts.push([u, v0 + amp * Math.sin(u * fr * 6.28 + ph) + 0.03 * Math.sin(u * 23 + ph * 2)])
    }
    const wd = 0.012 + r() * 0.02
    cv.stroke(pts, wd * 2.2, mixC(vein, base, 0.55), 0.6)
    cv.stroke(pts, wd, vein, 1)
    cv.stroke(pts, wd * 0.35, mixC(vein, [255, 250, 235], 0.5), 0.9)
    // fios finos saindo do veio principal
    for (let s = 0; s < 3; s++) {
      const at = Math.floor(r() * 50)
      const a: [number, number] = pts[at]
      const len = 0.05 + r() * 0.12
      const dir = r() < 0.5 ? -1 : 1
      cv.stroke(
        [a, [a[0] + len * 0.5, a[1] + dir * len * 0.4], [a[0] + len, a[1] + dir * len * 0.3]],
        wd * 0.4,
        vein,
        0.85
      )
    }
  }
  return { width: w, height: h, data: cv.data }
}

/**
 * Desenho calmo para o guarda-mão: galhos finos a nanquim sobre a cor clara, com folhas em leque
 * pequenas na cor de destaque. Lê bem de longe e não briga com a ilustração principal.
 */
export function branchMotif(w: number, h: number, bg: C3, ink: C3, leaf: C3, seed: number): Rgba {
  const r = rng(seed)
  const cv = new Canvas(w, h)
  cv.fill(bg)
  // leve variação de tom no fundo (papel)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = 0.96 + 0.04 * Math.sin(x * 0.013 + y * 0.021) * Math.sin(y * 0.007)
      const o = (y * w + x) * 4
      cv.data[o] = Math.min(255, cv.data[o] * k)
      cv.data[o + 1] = Math.min(255, cv.data[o + 1] * k)
      cv.data[o + 2] = Math.min(255, cv.data[o + 2] * k)
    }
  const ar = w / h
  const branch = (u: number, v: number, ang: number, len: number, wd: number, depth: number) => {
    const pts: [number, number][] = [[u, v]]
    let a = ang
    let cu = u
    let cvv = v
    const steps = 8
    for (let i = 0; i < steps; i++) {
      a += (r() - 0.5) * 0.5
      cu += (Math.cos(a) * len) / steps / ar
      cvv += (Math.sin(a) * len) / steps
      pts.push([cu, cvv])
    }
    cv.stroke(pts, wd, ink, 1)
    if (depth > 0)
      for (let i = 2; i < steps; i += 2 + Math.floor(r() * 2)) branch(pts[i][0], pts[i][1], a + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.6), len * 0.55, wd * 0.6, depth - 1)
    else {
      // folha em leque na ponta
      const [eu, ev] = pts[pts.length - 1]
      const rad = 0.06 + r() * 0.04
      for (let k = 0; k < 7; k++) {
        const t = -Math.PI / 2 + (k - 3) * 0.28 + (a > Math.PI ? Math.PI : 0)
        cv.line([eu, ev], [eu + (Math.cos(t) * rad) / ar, ev + Math.sin(t) * rad], wd * 0.45, leaf, 0.95)
      }
    }
  }
  const trunks = 2 + Math.floor(r() * 2)
  for (let k = 0; k < trunks; k++) {
    const left = k % 2 === 0
    branch(left ? -0.02 : 1.02, 0.35 + r() * 0.4, left ? -0.25 + r() * 0.3 : Math.PI + 0.25 - r() * 0.3, 0.9 + r() * 0.5, 0.05, 2)
  }
  return { width: w, height: h, data: cv.data }
}

/**
 * Cor das peças pequenas (miras, rebites, alavancas, gatilho):
 * - "destaque": a cor de destaque da paleta (dá unidade à skin quando a paleta tem duas cores fortes);
 * - "metal": aço claro (paletas escuras ou sóbrias);
 * - "original": a cor da arma de fábrica (quando nenhuma das outras combina melhor).
 */
export type DetailTone = 'destaque' | 'metal' | 'original'
export const DETAIL_LABELS: Record<DetailTone, string> = { destaque: 'cor de destaque da skin', metal: 'metal (aço)', original: 'cor original da arma' }

const hueOf = ([r, g, b]: C3): { h: number; s: number; l: number } => {
  const mx = Math.max(r, g, b) / 255
  const mn = Math.min(r, g, b) / 255
  const l = (mx + mn) / 2
  const d = mx - mn
  if (d < 1e-6) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  const R = r / 255
  const G = g / 255
  const B = b / 255
  const h = mx === R ? ((G - B) / d + 6) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4
  return { h: h * 60, s, l }
}

/** Escolha automática pela paleta da skin (as cores que a pessoa ou a IA escolheram). */
export function pickDetailTone(palette: string[], base: C3): DetailTone {
  const cols = palette.map((x) => {
    const n = parseInt(x.replace('#', ''), 16)
    return hueOf([(n >> 16) & 255, (n >> 8) & 255, n & 255])
  })
  const strong = cols.filter((c) => c.s > 0.35 && c.l > 0.15 && c.l < 0.85)
  // duas cores fortes de matizes diferentes: a segunda vira o destaque das peças pequenas
  for (let i = 0; i < strong.length; i++)
    for (let j = i + 1; j < strong.length; j++) {
      const d = Math.abs(strong[i].h - strong[j].h)
      if (Math.min(d, 360 - d) > 40) return 'destaque'
    }
  // skin escura ou sóbria: aço claro; clara: a cor de fábrica conversa melhor
  return hueOf(base).l < 0.4 ? 'metal' : 'original'
}

/** Cor das peças pequenas para os tons "destaque" e "metal" (o "original" vem da textura da arma). */
export function detailColor(tone: DetailTone, accent: C3, metal: C3): C3 {
  if (tone === 'destaque') return accent
  return [Math.min(255, metal[0] * 1.7 + 40), Math.min(255, metal[1] * 1.7 + 42), Math.min(255, metal[2] * 1.7 + 46)]
}

// ---------------- pintura com mescla e materiais ----------------

/** Desfoque rápido (3 caixas ≈ gaussiano), só nos canais de cor. */
function softBlur(src: ArrayLike<number>, w: number, h: number, r: number): Float32Array {
  const a = new Float32Array(w * h * 3)
  for (let i = 0, j = 0; i < src.length; i += 4, j += 3) ((a[j] = src[i]), (a[j + 1] = src[i + 1]), (a[j + 2] = src[i + 2]))
  const b = new Float32Array(a.length)
  const pass = (from: Float32Array, to: Float32Array, horiz: boolean) => {
    const n = horiz ? w : h
    const m = horiz ? h : w
    const span = 2 * r + 1
    for (let k = 0; k < m; k++) {
      const at = (i: number) => (horiz ? (k * w + i) * 3 : (i * w + k) * 3)
      for (let c = 0; c < 3; c++) {
        let s = 0
        for (let i = -r; i <= r; i++) s += from[at(Math.min(n - 1, Math.max(0, i))) + c]
        for (let i = 0; i < n; i++) {
          to[at(i) + c] = s / span
          s += from[at(Math.min(n - 1, i + r + 1)) + c] - from[at(Math.max(0, i - r)) + c]
        }
      }
    }
  }
  for (let p = 0; p < 3; p++) {
    pass(a, b, true)
    pass(b, a, false)
  }
  return a
}

/** Ruído suave (valor interpolado) em grade gx×gy, de 0 a 1. */
function cloud(w: number, h: number, gx: number, gy: number, rand: () => number): Float32Array {
  const g = Array.from({ length: (gx + 2) * (gy + 2) }, () => rand())
  const out = new Float32Array(w * h)
  const sm = (t: number) => t * t * (3 - 2 * t)
  for (let y = 0; y < h; y++) {
    const fy = (y / h) * gy
    const iy = Math.floor(fy)
    const ty = sm(fy - iy)
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * gx
      const ix = Math.floor(fx)
      const tx = sm(fx - ix)
      const v = (i: number, j: number) => g[(j + iy) * (gx + 2) + i + ix]
      out[y * w + x] = (v(0, 0) * (1 - tx) + v(1, 0) * tx) * (1 - ty) + (v(0, 1) * (1 - tx) + v(1, 1) * tx) * ty
    }
  }
  return out
}

/**
 * Pintura com mescla, como nas skins pintadas à mão: as cores se misturam nas bordas (degradê em vez de
 * linha dura), luz de cima para baixo e ao longo da arma, manchas leves de tinta e grão fino.
 * `blend` 0–1 controla o quanto as bordas se misturam. Mantém o alpha.
 */
export function richPaint(img: Rgba, seed: number, blend = 0.6): Rgba {
  const { width: w, height: h } = img
  const src = img.data
  const out = new Uint8Array(src)
  const rand = rng(seed * 7 + 3)
  const blur = softBlur(src, w, h, Math.max(2, Math.round(Math.min(w, h) * 0.045)))
  const wide = softBlur(src, w, h, Math.max(4, Math.round(Math.min(w, h) * 0.14)))
  const big = cloud(w, h, 6, 3, rand)
  const fine = cloud(w, h, 40, 14, rand)
  const ph = rand() * Math.PI * 2
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      const i = p * 4
      if (!src[i + 3]) continue
      const j = p * 3
      // borda = onde a cor muda: ali mistura com a vizinha (degradê), longe dela fica a cor limpa
      const d = Math.abs(src[i] - blur[j]) + Math.abs(src[i + 1] - blur[j + 1]) + Math.abs(src[i + 2] - blur[j + 2])
      const edge = Math.min(1, d / 55) * blend
      // um véu largo da cor vizinha em toda a peça: dá a sensação de tinta misturada
      const veil = 0.32 * blend
      const light = 1.14 - 0.3 * (y / h) + 0.06 * Math.sin((x / w) * Math.PI * 2.2 + ph)
      const mott = 1 + (big[p] - 0.5) * 0.2 + (fine[p] - 0.5) * 0.07 + (rand() - 0.5) * 0.035
      for (let c = 0; c < 3; c++) {
        let v = src[i + c] * (1 - edge) + blur[j + c] * edge
        v = v * (1 - veil) + wide[j + c] * veil
        out[i + c] = Math.max(0, Math.min(255, Math.round(v * light * mott)))
      }
    }
  return { width: w, height: h, data: out }
}

/** Papel de cada pixel do mapa (código no canal R) → valores de metal e rugosidade (0–255). */
export const ROLE_CODE: Record<PartRole, number> = { principal: 20, carregador: 40, guarda: 60, luneta: 70, secundario: 80, coronha: 100, empunhadura: 140, lente: 150, metal: 180, detalhe: 220 }

/**
 * Mapas de material da skin: metalicidade e rugosidade por pixel.
 * - peças pequenas: metal polido; cano/hastes: metal escovado; empunhadura: borracha fosca;
 * - partes pintadas: tinta acetinada, e onde a cor é a de destaque (o dourado, por exemplo) vira tinta
 *   metálica de verdade — é o que dá o brilho de metal nas faixas e detalhes;
 * - grão fino na rugosidade para a tinta não parecer plástico liso.
 */
export function materialMaps(color: Rgba, roleCodes: Rgba, accent: C3, seed: number, opts: { originalDetails?: boolean; metallicPaint?: boolean } = {}): { metal: Rgba; rough: Rgba } {
  const { width: w, height: h } = color
  const metal = new Uint8Array(w * h * 4)
  const rough = new Uint8Array(w * h * 4)
  const rand = rng(seed * 13 + 5)
  const grain = cloud(w, h, 120, 120, rand)
  const accentHue = hueOf(accent)
  const near = (r: number, g: number, b: number) => {
    const c = hueOf([r, g, b])
    if (c.s < 0.25 || accentHue.s < 0.25) return Math.max(0, 1 - (Math.abs(r - accent[0]) + Math.abs(g - accent[1]) + Math.abs(b - accent[2])) / 120)
    const dh = Math.abs(c.h - accentHue.h)
    return Math.max(0, 1 - Math.min(dh, 360 - dh) / 30) * Math.max(0, 1 - Math.abs(c.l - accentHue.l) / 0.35)
  }
  for (let p = 0; p < w * h; p++) {
    const i = p * 4
    const code = roleCodes.data[i]
    const set = (m: number, r: number) => {
      const g = (grain[p] - 0.5) * 22
      metal[i] = metal[i + 1] = metal[i + 2] = Math.max(0, Math.min(255, Math.round(m)))
      rough[i] = rough[i + 1] = rough[i + 2] = Math.max(0, Math.min(255, Math.round(r + g)))
      metal[i + 3] = rough[i + 3] = 255
    }
    if (code >= 200) set(opts.originalDetails ? 150 : 235, opts.originalDetails ? 110 : 70)
    // lentes da luneta: vidro (sem metal, bem liso)
    else if (code >= 145 && code < 160) set(0, 20)
    else if (code >= 160) set(200, 115)
    else if (code >= 120) {
      // empunhadura: borracha fosca com pontilhado antiderrapante (pontos mais lisos que o fundo)
      set(0, checkering(p % w, (p / w) | 0, w)[1])
    }
    else {
      // ilustração (metallicPaint = false): só o DOURADO do desenho vira metal (filetes e ornamentos de
      // ouro, como nas skins lançadas); o resto é tinta esmaltada brilhante, sem reflexo que lave a cor
      const k = opts.metallicPaint === false ? goldness(color.data[i], color.data[i + 1], color.data[i + 2]) : near(color.data[i], color.data[i + 1], color.data[i + 2])
      set(15 + k * 215, 80 - k * 25)
    }
  }
  return { metal: { width: w, height: h, data: metal }, rough: { width: w, height: h, data: rough } }
}

/** Quanto a cor é "ouro" (0–1): amarelo-alaranjado saturado e de brilho médio-alto. */
export function goldness(r: number, g: number, b: number): number {
  const { h, s, l } = hueOf([r, g, b])
  if (s < 0.35 || l < 0.25 || l > 0.85) return 0
  const dh = Math.abs(h - 45)
  return Math.max(0, Math.min(1, (1 - dh / 18) * 1.4)) * Math.min(1, (s - 0.35) / 0.2)
}


// ---------------- uma ilustração por peça ----------------

export interface SideBox {
  u0: number
  v0: number
  u1: number
  v1: number
}

/**
 * Papel de cada TRIÂNGULO. Em muitas armas o carregador é a mesma peça do corpo no modelo; então o
 * que é corpo e fica abaixo da linha da caixa da culatra (metade de baixo da arma, no meio dela)
 * vira "carregador" — e ganha a sua própria ilustração. Pistolas (arma alta) ficam como estão.
 */
export function triRoles(body: ModelBody, tris: Uint32Array, partOfTri: Int32Array, roles: PartRole[], weapon = ''): PartRole[] {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const pos = body.positions
  // rifles de precisão: o carregador é uma peça própria (partRoles); a parte de baixo da coronha é corpo
  const long = sideAspect(f) <= 0.45 && !STOCK_IS_BODY.has(weapon)
  const out: PartRole[] = new Array(tris.length / 3)
  for (let t = 0; t < tris.length / 3; t++) {
    let r = roles[partOfTri[t]] ?? 'principal'
    if (long && r === 'principal') {
      let u = 0
      let w = 0
      for (let k = 0; k < 3; k++) {
        const v = tris[t * 3 + k] * 3
        u += (pos[v + la] - f.min[la]) / len / 3
        w += (1 - (pos[v + 1] - f.min[1]) / hgt) / 3
      }
      if (w > 0.42 && u > 0.38 && u < 0.75) r = 'carregador'
    }
    out[t] = r
  }
  return out
}

/** Caixa de cada papel na arma vista de lado (mesmas coordenadas da projeção: u ao longo, v de cima para baixo). */
/**
 * Segundo visual (ref. divisão das AWPs lançadas): um PADRÃO pequeno do tema repetido na vista de lado,
 * `tilePx` pixels por repetição. Vai no cano, carregador, bipé e apoio de rosto.
 */
/**
 * Padrão do segundo visual em DUAS cores (como nas AWPs lançadas: fundo escuro liso e o motivo em traço
 * de metal): o claro/escuro da imagem vira o motivo e o fundo. O gerador às vezes pinta o fundo numa cor
 * viva e o motivo miúdo — a cor não fica por conta dele. `cover` = fração máx. da área com motivo.
 */
/**
 * Põe o TEMA PRINCIPAL (pintado isolado num fundo liso) por cima do fundo, inteiro e do tamanho do painel
 * onde ele cabe: centro (cx, cy) e altura `h` em pixels da vista de lado. O fundo liso da imagem do tema
 * sai (a cor da borda dela) e as beiradas se misturam aos poucos — na AWP a criatura ficava gigante,
 * cortada pelo buraco da coronha e pelo carregador.
 */
/**
 * Cenário de fundo "quieto": as cores dele, puxadas para o tom escuro da skin (45%) e com menos contraste,
 * para o tema principal se destacar por cima. (Em duas cores ele ficava quase liso numa paleta de tons
 * parecidos.)
 */
export function quietScene(img: Rgba, dark: C3, k = 0.45): Rgba {
  const out = new Uint8Array(img.data.length)
  for (let i = 0; i < img.data.length; i += 4) {
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(img.data[i + c] * (1 - k) + dark[c] * k)
    out[i + 3] = 255
  }
  return { width: img.width, height: img.height, data: out }
}

/**
 * PUNHO decorado dos rifles de precisão (ref. AWP Queen's Gambit — só onde fica): a região em volta do
 * buraco da coronha, onde vai a mão. Achada na silhueta de lado das peças `isStock`: o buraco é o maior
 * vazio fechado dentro dela (os vazios pequenos — parafusos — contam como peça). Devolve `weight` (0–255:
 * uma elipse em volta do buraco, puxada para a frente e para baixo, com a borda de dentro se misturando aos
 * poucos — sem corte reto) e `trim` (o friso: uma linha fina acompanhando a borda do buraco).
 */
export function gripRegion(body: ModelBody, tris: Uint32Array, isStock: (t: number) => boolean, W: number, H: number, muzzleAtMax: boolean): { weight: Uint8Array; trim: Uint8Array; hole: Uint8Array } | null {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const pos = body.positions
  const sil = new Uint8Array(W * H)
  for (let t = 0; t < tris.length / 3; t++) {
    if (!isStock(t)) continue
    const P = [0, 1, 2].map((k) => {
      const v = tris[t * 3 + k] * 3
      return [((pos[v + la] - f.min[la]) / len) * W, (1 - (pos[v + 1] - f.min[1]) / hgt) * H]
    })
    const ar = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1])
    if (Math.abs(ar) < 1e-9) continue
    const x0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0])))
    const x1 = Math.min(W - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])))
    const y0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1])))
    const y1 = Math.min(H - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])))
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5
        const py = y + 0.5
        const l0 = ((P[1][0] - px) * (P[2][1] - py) - (P[2][0] - px) * (P[1][1] - py)) / ar
        const l1 = ((P[2][0] - px) * (P[0][1] - py) - (P[0][0] - px) * (P[2][1] - py)) / ar
        if (l0 < -0.01 || l1 < -0.01 || l0 + l1 > 1.01) continue
        sil[y * W + x] = 1
      }
  }
  // vazios ligados à borda da imagem são "fora"; os que sobram são buracos (o maior é o da coronha)
  const label = new Int32Array(W * H).fill(-1)
  const stack: number[] = []
  const flood = (start: number, id: number): number => {
    let n = 0
    stack.push(start)
    label[start] = id
    while (stack.length) {
      const i = stack.pop()!
      n++
      const x = i % W
      const y = (i / W) | 0
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1])
        if (j >= 0 && label[j] < 0 && !sil[j]) ((label[j] = id), stack.push(j))
    }
    return n
  }
  for (let x = 0; x < W; x++) for (const y of [0, H - 1]) if (!sil[y * W + x] && label[y * W + x] < 0) flood(y * W + x, 0)
  for (let y = 0; y < H; y++) for (const x of [0, W - 1]) if (!sil[y * W + x] && label[y * W + x] < 0) flood(y * W + x, 0)
  const sizes: number[] = [0]
  for (let i = 0; i < W * H; i++) if (!sil[i] && label[i] < 0) sizes.push(flood(i, sizes.length))
  let big = 0
  for (let k = 1; k < sizes.length; k++) if (sizes[k] > (sizes[big] ?? 0) || big === 0) big = sizes[k] > (big ? sizes[big] : 0) ? k : big
  if (!big || sizes[big] < W * H * 0.0015) return null
  // parafusos e furinhos (vazios pequenos) contam como a própria peça
  for (let i = 0; i < W * H; i++) if (label[i] > 0 && label[i] !== big) sil[i] = 1
  let hx0 = W
  let hx1 = 0
  let hy0 = H
  let hy1 = 0
  for (let i = 0; i < W * H; i++)
    if (label[i] === big) {
      const x = i % W
      const y = (i / W) | 0
      hx0 = Math.min(hx0, x)
      hx1 = Math.max(hx1, x)
      hy0 = Math.min(hy0, y)
      hy1 = Math.max(hy1, y)
    }
  const hw = hx1 - hx0
  const hh = hy1 - hy0
  const front = muzzleAtMax ? 1 : -1
  // elipse em volta do buraco, puxada para a frente (lado do gatilho) e para baixo (onde vai a mão)
  const cx = (hx0 + hx1) / 2 + front * hw * 0.25
  const cy = (hy0 + hy1) / 2 + hh * 0.5
  const rx = hw * 1.3
  const ry = hh * 1.2
  const weight = new Uint8Array(W * H)
  const trim = new Uint8Array(W * H)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (!sil[i]) continue
      const e = Math.hypot((x - cx) / rx, (y - cy) / ry)
      // borda de dentro suave (mistura com a arte), sem corte reto
      const t = Math.max(0, Math.min(1, (1 - e) / 0.18))
      weight[i] = Math.round(t * t * (3 - 2 * t) * 255)
    }
  // friso: 3 a 5 px para dentro da peça, acompanhando a borda do buraco
  const near = (x: number, y: number, r: number) => {
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue
        const xx = x + dx
        const yy = y + dy
        if (xx >= 0 && yy >= 0 && xx < W && yy < H && label[yy * W + xx] === big) return true
      }
    return false
  }
  for (let y = Math.max(0, hy0 - 8); y <= Math.min(H - 1, hy1 + 8); y++)
    for (let x = Math.max(0, hx0 - 8); x <= Math.min(W - 1, hx1 + 8); x++) {
      const i = y * W + x
      if (sil[i] && weight[i] > 0 && near(x, y, 5) && !near(x, y, 2)) trim[i] = 1
    }
  // o buraco (um pouco alargado): onde ficam as paredes de dentro dele
  const hole = new Uint8Array(W * H)
  for (let y = Math.max(0, hy0 - 8); y <= Math.min(H - 1, hy1 + 8); y++)
    for (let x = Math.max(0, hx0 - 8); x <= Math.min(W - 1, hx1 + 8); x++) if (near(x, y, 6)) hole[y * W + x] = 1
  return { weight, trim, hole }
}

/**
 * Pinta o punho decorado na arte de lado: o arabesco do tema (couro trabalhado) misturado pelo peso da
 * região e o friso claro em volta do buraco.
 */
export function paintGrip(img: Rgba, g: { weight: Uint8Array; trim: Uint8Array }, pattern: Rgba, line: C3): void {
  const o = img.data
  for (let i = 0; i < g.weight.length; i++) {
    const q = i * 4
    if (g.trim[i]) {
      o[q] = line[0]
      o[q + 1] = line[1]
      o[q + 2] = line[2]
      continue
    }
    const a = g.weight[i] / 255
    if (a <= 0) continue
    for (let c = 0; c < 3; c++) o[q + c] = Math.round(o[q + c] * (1 - a) + pattern.data[q + c] * a)
  }
}

export function placeSubject(bg: Rgba, subj: Rgba, cx: number, cy: number, h: number, key: boolean | 'border' = true): Rgba {
  const out = new Uint8Array(bg.data)
  const sw = subj.width
  const sh = subj.height
  // cor do fundo liso da imagem do tema: média da borda
  const m = [0, 0, 0]
  let n = 0
  const add = (x: number, y: number) => {
    const o = (y * sw + x) * 4
    m[0] += subj.data[o]
    m[1] += subj.data[o + 1]
    m[2] += subj.data[o + 2]
    n++
  }
  for (let x = 0; x < sw; x += 4) (add(x, 0), add(x, sh - 1))
  for (let y = 0; y < sh; y += 4) (add(0, y), add(sw - 1, y))
  const bgc = m.map((v) => v / Math.max(1, n))
  // 'border': tira SÓ o fundo ligado à borda da imagem (parecido com a cor da borda) — o que fica dentro do
  // desenho (pétala branca, por exemplo) não sai; as rosas ficam direto sobre o cenário, sem o "quadro"
  let cut: Uint8Array | null = null
  if (key === 'border') {
    cut = new Uint8Array(sw * sh)
    const like = (i: number) => Math.abs(subj.data[i * 4] - bgc[0]) + Math.abs(subj.data[i * 4 + 1] - bgc[1]) + Math.abs(subj.data[i * 4 + 2] - bgc[2]) < 60
    const st: number[] = []
    for (let x = 0; x < sw; x++) for (const y of [0, sh - 1]) if (!cut[y * sw + x] && like(y * sw + x)) (cut[y * sw + x] = 1), st.push(y * sw + x)
    for (let y = 0; y < sh; y++) for (const x of [0, sw - 1]) if (!cut[y * sw + x] && like(y * sw + x)) (cut[y * sw + x] = 1), st.push(y * sw + x)
    while (st.length) {
      const i = st.pop()!
      const x = i % sw
      const y = (i / sw) | 0
      for (const j of [x > 0 ? i - 1 : -1, x < sw - 1 ? i + 1 : -1, y > 0 ? i - sw : -1, y < sh - 1 ? i + sw : -1]) if (j >= 0 && !cut[j] && like(j)) (cut[j] = 1), st.push(j)
    }
    let gone = 0
    for (let i = 0; i < cut.length; i++) gone += cut[i]
    // quase nada saiu (a ilustração preenche tudo) ou quase tudo saiu (tema da cor do fundo): não recorta
    if (gone < cut.length * 0.08 || gone > cut.length * 0.85) cut = null
  }
  const th = Math.max(8, h)
  const tw = (th * sw) / sh
  const x0 = Math.round(cx - tw / 2)
  const y0 = Math.round(cy - th / 2)
  const ss = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  for (let y = Math.max(0, y0); y < Math.min(bg.height, y0 + th); y++)
    for (let x = Math.max(0, x0); x < Math.min(bg.width, x0 + tw); x++) {
      const u = (x - x0) / tw
      const v = (y - y0) / th
      const q = (Math.min(sh - 1, Math.floor(v * sh)) * sw + Math.min(sw - 1, Math.floor(u * sw))) * 4
      const r = subj.data[q]
      const g = subj.data[q + 1]
      const b = subj.data[q + 2]
      // fora do tema = parecido com o fundo liso; elipse suave para não ficar um "quadro"
      // com recorte: tira o fundo liso e usa uma elipse suave; sem recorte (ilustração que preenche tudo):
      // só as bordas do retângulo se misturam ao fundo
      const a = cut
        ? (cut[Math.min(sh - 1, Math.floor(v * sh)) * sw + Math.min(sw - 1, Math.floor(u * sw))] ? 0 : 1) * ss(0, 0.04, Math.min(u, 1 - u)) * ss(0, 0.04, Math.min(v, 1 - v))
        : key === true
        ? ss(28, 85, Math.abs(r - bgc[0]) + Math.abs(g - bgc[1]) + Math.abs(b - bgc[2])) * (1 - ss(0.82, 1.0, Math.hypot((u - 0.5) * 2, (v - 0.5) * 2)))
        : ss(0, 0.12, Math.min(u, 1 - u)) * ss(0, 0.16, Math.min(v, 1 - v))
      if (a <= 0) continue
      const o = (y * bg.width + x) * 4
      out[o] = Math.round(out[o] * (1 - a) + r * a)
      out[o + 1] = Math.round(out[o + 1] * (1 - a) + g * a)
      out[o + 2] = Math.round(out[o + 2] * (1 - a) + b * a)
    }
  return { width: bg.width, height: bg.height, data: out }
}

export function duotone(img: Rgba, base: C3, motif: C3, cover = 0.3): Rgba {
  const d = img.data
  const n = d.length / 4
  const lum = new Float32Array(n)
  let mean = 0
  for (let i = 0; i < n; i++) {
    lum[i] = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]
    mean += lum[i]
  }
  mean /= n
  // o motivo é o que mais se afasta do tom médio (claro num fundo escuro ou escuro num fundo claro)
  const dev = new Float32Array(n)
  let sx = 0
  for (let i = 0; i < n; i++) sx += lum[i] - mean
  const sign = sx >= 0 ? 1 : -1
  for (let i = 0; i < n; i++) dev[i] = (lum[i] - mean) * sign
  const sorted = Float32Array.from(dev).sort()
  const lo = sorted[Math.floor(n * (1 - cover))]
  const hi = sorted[Math.floor(n * 0.995)]
  const out = new Uint8Array(d.length)
  for (let i = 0; i < n; i++) {
    const t0 = Math.max(0, Math.min(1, (dev[i] - lo) / Math.max(1e-6, hi - lo)))
    const t = t0 * t0 * (3 - 2 * t0)
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(base[c] + (motif[c] - base[c]) * t)
    out[i * 4 + 3] = 255
  }
  return { width: img.width, height: img.height, data: out }
}

/**
 * Segundo visual: UM emblema do tema (silhueta escura num fundo claro, gerada pela IA) repetido em fileiras
 * alternadas, bem espaçado, na cor `motif` sobre o fundo liso `base`. `tilePx` = distância entre emblemas.
 */
/**
 * Arte da LUNETA no meio do tubo: a imagem entra numa faixa central da caixa (sem `inset` em cima e
 * embaixo) e o resto fica liso na cor da borda da imagem, com a passagem suave. O topo do tubo (onde os
 * dois lados se encontram espelhados) fica liso — a arte ali ficava com uma emenda estranha.
 */
export function bandBox(img: Rgba, W: number, H: number, box: SideBox, inset = 0.25): Rgba {
  const inner = { u0: box.u0, u1: box.u1, v0: box.v0 + (box.v1 - box.v0) * inset, v1: box.v1 - (box.v1 - box.v0) * inset }
  const art = coverBox(img, W, H, inner)
  // cor lisa: média da borda de cima e de baixo da imagem
  const m = [0, 0, 0]
  let n = 0
  for (let x = 0; x < img.width; x += 3)
    for (const y of [0, 1, img.height - 2, img.height - 1]) {
      const o = (y * img.width + x) * 4
      m[0] += img.data[o]
      m[1] += img.data[o + 1]
      m[2] += img.data[o + 2]
      n++
    }
  const bg = m.map((v) => v / Math.max(1, n))
  const out = new Uint8Array(W * H * 4)
  const y0 = inner.v0 * H
  const y1 = inner.v1 * H
  const fade = Math.max(2, (y1 - y0) * 0.12)
  for (let y = 0; y < H; y++) {
    const t = Math.max(0, Math.min(1, Math.min(y - y0, y1 - y) / fade))
    const a = t * t * (3 - 2 * t)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(bg[c] * (1 - a) + art.data[o + c] * a)
      out[o + 3] = 255
    }
  }
  return { width: W, height: H, data: out }
}

/** Versão neutra de uma arte: bem desfocada e puxada para um tom (o carregador não disputa com o corpo). */
export function neutralBlur(img: Rgba, radius: number, toward: C3, k = 0.35): Rgba {
  const b = softBlur(img.data, img.width, img.height, Math.max(1, radius))
  const out = new Uint8Array(img.data.length)
  for (let i = 0, j = 0; i < out.length; i += 4, j += 3) {
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(b[j + c] * (1 - k) + toward[c] * k)
    out[i + 3] = 255
  }
  return { width: img.width, height: img.height, data: out }
}

/**
 * ADESIVOS do tema espalhados (o carregador dos rifles de precisão é lugar de detalhe, não de ilustração):
 * fundo liso `base` na caixa e `n` cópias do adesivo (o fundo branco dele sai — só o que toca a borda; o
 * contorno branco do adesivo fica) em posições, tamanhos e giros variados, como colados à mão.
 */
export function scatterStickers(sticker: Rgba, W: number, H: number, box: SideBox, base: C3, seed: number, n = 6): Rgba {
  const out = new Uint8Array(W * H * 4)
  for (let i = 0; i < W * H; i++) {
    out[i * 4] = base[0]
    out[i * 4 + 1] = base[1]
    out[i * 4 + 2] = base[2]
    out[i * 4 + 3] = 255
  }
  const sw = sticker.width
  const sh = sticker.height
  const d = sticker.data
  // fundo = a cor da borda da imagem (o gerador nem sempre faz branco puro: às vezes cinza-claro ou creme),
  // ligada à borda
  const bm = [0, 0, 0]
  let bn = 0
  for (let x = 0; x < sw; x += 2)
    for (const y of [0, sh - 1]) {
      const o = (y * sw + x) * 4
      bm[0] += d[o]
      bm[1] += d[o + 1]
      bm[2] += d[o + 2]
      bn++
    }
  const bgc = bm.map((v) => v / Math.max(1, bn))
  const bgish = (i: number) => Math.abs(d[i * 4] - bgc[0]) + Math.abs(d[i * 4 + 1] - bgc[1]) + Math.abs(d[i * 4 + 2] - bgc[2]) < 45
  const bg = new Uint8Array(sw * sh)
  const st: number[] = []
  for (let x = 0; x < sw; x++) for (const y of [0, sh - 1]) if (bgish(y * sw + x)) (bg[y * sw + x] = 1), st.push(y * sw + x)
  for (let y = 0; y < sh; y++) for (const x of [0, sw - 1]) if (bgish(y * sw + x)) (bg[y * sw + x] = 1), st.push(y * sw + x)
  while (st.length) {
    const i = st.pop()!
    const x = i % sw
    const y = (i / sw) | 0
    for (const j of [x > 0 ? i - 1 : -1, x < sw - 1 ? i + 1 : -1, y > 0 ? i - sw : -1, y < sh - 1 ? i + sw : -1]) if (j >= 0 && !bg[j] && bgish(j)) (bg[j] = 1), st.push(j)
  }
  // o contorno branco do adesivo encosta no fundo branco: uma borda branca em volta do desenho colorido
  // volta a contar como adesivo (distância até o desenho, 2 passadas)
  const dist = new Float32Array(sw * sh)
  for (let i = 0; i < sw * sh; i++) dist[i] = bg[i] ? 1e9 : 0
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const i = y * sw + x
      if (x > 0) dist[i] = Math.min(dist[i], dist[i - 1] + 1)
      if (y > 0) dist[i] = Math.min(dist[i], dist[i - sw] + 1)
    }
  for (let y = sh - 1; y >= 0; y--)
    for (let x = sw - 1; x >= 0; x--) {
      const i = y * sw + x
      if (x < sw - 1) dist[i] = Math.min(dist[i], dist[i + 1] + 1)
      if (y < sh - 1) dist[i] = Math.min(dist[i], dist[i + sw] + 1)
    }
  const ring = Math.max(2, Math.round(Math.min(sw, sh) * 0.025))
  for (let i = 0; i < sw * sh; i++) if (bg[i] && dist[i] <= ring) bg[i] = 0
  // recorte justo do adesivo
  let x0 = sw
  let x1 = 0
  let y0 = sh
  let y1 = 0
  for (let i = 0; i < sw * sh; i++)
    if (!bg[i]) {
      const x = i % sw
      const y = (i / sw) | 0
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
  if (x1 <= x0 || y1 <= y0) return { width: W, height: H, data: out }
  const r = rng(seed)
  const bx0 = box.u0 * W
  const by0 = box.v0 * H
  const bw = (box.u1 - box.u0) * W
  const bh = (box.v1 - box.v0) * H
  // grade com folga: cada adesivo numa célula, com sorteio dentro dela (não se amontoam)
  const cols = Math.max(1, Math.round(Math.sqrt((n * bw) / bh)))
  const rows = Math.max(1, Math.ceil(n / cols))
  const cells = Array.from({ length: cols * rows }, (_, k) => k).sort(() => r() - 0.5).slice(0, n)
  for (const k of cells) {
    const cx = bx0 + ((k % cols) + 0.25 + r() * 0.5) * (bw / cols)
    const cy = by0 + (Math.floor(k / cols) + 0.25 + r() * 0.5) * (bh / rows)
    const size = Math.min(bw / cols, bh / rows) * (0.55 + r() * 0.35)
    const ang = (r() - 0.5) * 1.1
    const ca = Math.cos(ang)
    const sa = Math.sin(ang)
    const scale = size / Math.max(x1 - x0 + 1, y1 - y0 + 1)
    const half = size * 0.75
    for (let y = Math.max(0, Math.floor(cy - half)); y < Math.min(H, Math.ceil(cy + half)); y++)
      for (let x = Math.max(0, Math.floor(cx - half)); x < Math.min(W, Math.ceil(cx + half)); x++) {
        // gira de volta para achar o pixel do adesivo
        const dx = x - cx
        const dy = y - cy
        const lx = (dx * ca + dy * sa) / scale + (x0 + x1) / 2
        const ly = (-dx * sa + dy * ca) / scale + (y0 + y1) / 2
        const ix = Math.round(lx)
        const iy = Math.round(ly)
        if (ix < x0 || iy < y0 || ix > x1 || iy > y1) continue
        const q = iy * sw + ix
        if (bg[q]) continue
        const o = (y * W + x) * 4
        out[o] = d[q * 4]
        out[o + 1] = d[q * 4 + 1]
        out[o + 2] = d[q * 4 + 2]
      }
  }
  return { width: W, height: H, data: out }
}

/**
 * LUNETA: a arte no meio das laterais do tubo e, perto do topo e de baixo dele (onde os dois lados se
 * encontram espelhados), o padrão simples `simple` — a passagem é suave (`frac` = fração da altura da
 * caixa em cada beirada). A arte vai até em cima, mas lá só fica desenho simples (sem mancha espelhada).
 */
export function fadeEdgesTo(art: Rgba, simple: Rgba, box: SideBox, frac = 0.3, uFrac = 0): Rgba {
  const W = art.width
  const H = art.height
  const out = new Uint8Array(art.data)
  const v0 = box.v0 * H
  const v1 = box.v1 * H
  const span = Math.max(1, v1 - v0)
  const u0 = box.u0 * W
  const u1 = box.u1 * W
  const spanU = Math.max(1, u1 - u0)
  const smooth = (e: number, f: number) => {
    if (f <= 0) return 1
    const t = Math.max(0, Math.min(1, e / f))
    return t * t * (3 - 2 * t)
  }
  for (let y = 0; y < H; y++) {
    const av = smooth(Math.min(y - v0, v1 - y) / span, frac) // 1 = arte, 0 = padrão simples
    for (let x = 0; x < W; x++) {
      // as pontas (encaixes da luneta) também no padrão simples: nada do desenho no encaixe
      const a = av * smooth(Math.min(x - u0, u1 - x) / spanU, uFrac)
      if (a >= 1) continue
      const o = (y * W + x) * 4
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(simple.data[o + c] * (1 - a) + art.data[o + c] * a)
    }
  }
  return { width: W, height: H, data: out }
}

/**
 * De que lado da imagem está o tema (o que mais chama atenção: cor forte e contraste) — 0 = esquerda,
 * 1 = direita. O gerador não obedece "à esquerda/à direita" com segurança; a Forja confere e espelha.
 */
export function salientSide(img: Rgba): number {
  const d = img.data
  const w = img.width
  const n = d.length / 4
  let mean = 0
  for (let i = 0; i < n; i += 7) mean += 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]
  mean /= Math.ceil(n / 7)
  let sx = 0
  let sw = 0
  for (let i = 0; i < n; i += 3) {
    const r = d[i * 4]
    const g = d[i * 4 + 1]
    const b = d[i * 4 + 2]
    const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const wgt = sat * sat * (0.3 + Math.abs(l - mean) / 255)
    sx += wgt * ((i % w) / w)
    sw += wgt
  }
  return sw > 0 ? sx / sw : 0.5
}

/** A imagem espelhada na horizontal. */
export function mirrorX(img: Rgba): Rgba {
  const w = img.width
  const h = img.height
  const out = new Uint8Array(img.data.length)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = (y * w + x) * 4
      const b = (y * w + (w - 1 - x)) * 4
      out[a] = img.data[b]
      out[a + 1] = img.data[b + 1]
      out[a + 2] = img.data[b + 2]
      out[a + 3] = img.data[b + 3]
    }
  return { width: w, height: h, data: out }
}

/**
 * Fundo da FAIXA PRINCIPAL da coronha (arma comprida): a linha de baixo da parte da frente da coronha (a
 * metade dela do lado da boca do cano), em v da vista de lado. Embaixo disso só existem o punho e a
 * soleira — esticar a arte até lá jogava o que ela tem de principal (o castelo) para fora da coronha.
 */
export function stockBandBottom(body: ModelBody, tris: Uint32Array, isStock: (t: number) => boolean, box: SideBox, muzzleAtMax: boolean): number {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const pos = body.positions
  const G = 200
  const bottom = new Float32Array(G).fill(-1)
  for (let t = 0; t < tris.length / 3; t++) {
    if (!isStock(t)) continue
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      const c = Math.min(G - 1, Math.max(0, Math.floor(((u - box.u0) / Math.max(1e-6, box.u1 - box.u0)) * G)))
      if (w > bottom[c]) bottom[c] = w
    }
  }
  // metade da frente da coronha (lado da boca do cano): a mediana das linhas de baixo
  const vals: number[] = []
  for (let c = 0; c < G; c++) {
    const front = muzzleAtMax ? c >= G * 0.5 : c < G * 0.5
    if (front && bottom[c] >= 0) vals.push(bottom[c])
  }
  if (!vals.length) return box.v1
  vals.sort((a, b) => a - b)
  return Math.min(box.v1, Math.max(box.v0 + (box.v1 - box.v0) * 0.3, vals[Math.floor(vals.length / 2)]))
}

/**
 * A arte cobrindo a FAIXA principal (de `box.v0` até `bandV1`) e, abaixo dela (punho, soleira), o CHÃO da
 * paisagem continuando: a cor da faixa de baixo da arte (borrada de lado), escurecendo aos poucos. A arte fica
 * sempre de pé, na linha do horizonte — espelhar para baixo punha castelos e plantas de cabeça para baixo.
 */
export function coverBand(img: Rgba, W: number, H: number, box: SideBox, bandV1: number, topFrac = 0, below: Rgba | null = null): Rgba {
  // o alto da faixa fica atrás da caixa da culatra: a arte começa um pouco abaixo (`topFrac`), para o
  // castelo aparecer inteiro; a imagem é pedida já nesse formato
  const top = box.v0 + (bandV1 - box.v0) * topFrac
  const band = { u0: box.u0, u1: box.u1, v0: top, v1: bandV1 }
  const out = coverBox(img, W, H, band, false, 0.6)
  const yt = Math.max(0, Math.round(top * H))
  const y1 = Math.min(H - 1, Math.round(bandV1 * H) - 1)
  const span = Math.max(4, y1 - yt)
  // continua o chão (embaixo) e o céu (em cima) repetindo a faixa da ponta da arte — NÍTIDO e de pé (nada
  // espelhado nem borrado), cada repetição deslocada de lado e emendada com uma mistura curta
  const strip = Math.max(4, Math.round(span * 0.28))
  const blend = Math.max(2, Math.round(strip * 0.3))
  const ext = (fromY: number, toY: number, dir: 1 | -1) => {
    const src = (y: number, x: number, rep: number) => {
      const xs = (((x + rep * Math.round(W * 0.137)) % W) + W) % W
      return (y * W + xs) * 4
    }
    for (let y = fromY; dir > 0 ? y <= toY : y >= toY; y += dir) {
      const k = (y - fromY) * dir // 0, 1, 2… a partir da borda da arte
      const rep = Math.floor(k / strip) + 1
      const off = k % strip
      // linha da faixa que se repete: a faixa da ponta, andando no mesmo sentido (de pé)
      const sy = dir > 0 ? y1 - strip + 1 + off : yt + strip - 1 - off
      const dark = dir > 0 ? 1 - Math.min(0.3, (k / Math.max(1, span)) * 0.3) : 1
      // emenda: mistura com a linha de antes nas primeiras linhas de cada repetição
      const a = off < blend ? (off + 1) / (blend + 1) : 1
      const py = y - dir
      for (let x = 0; x < W; x++) {
        const q = (y * W + x) * 4
        const s = src(sy, x, rep)
        const p = (Math.min(H - 1, Math.max(0, py)) * W + x) * 4
        for (let c = 0; c < 3; c++) out.data[q + c] = Math.round((out.data[p + c] * (1 - a) + out.data[s + c] * a) * dark)
        out.data[q + 3] = 255
      }
    }
  }
  // até o fim do quadro: a arte que dá a volta na peça passa da silhueta
  const yb = H - 1
  if (below && yb > y1) {
    // embaixo (punho, soleira): a imagem própria do primeiro plano (flores, galhos), nítida, emendada com a
    // arte da faixa numa mistura curta
    const lo = coverBox(below, W, H, { u0: box.u0, u1: box.u1, v0: bandV1, v1: box.v1 })
    // as cores do primeiro plano puxadas para as da parte de baixo da arte (média e contraste de cada canal),
    // para não sair uma imagem de outra cor (veio clara/acinzentada sob um céu colorido)
    const ref = [0, 0, 0, 0, 0, 0]
    const got = [0, 0, 0, 0, 0, 0]
    let nr = 0
    let ng = 0
    const xa = Math.max(0, Math.round(box.u0 * W))
    const xb = Math.min(W - 1, Math.round(box.u1 * W))
    for (let y = Math.max(0, y1 - Math.round(span * 0.4)); y <= y1; y += 2)
      for (let x = xa; x <= xb; x += 3) {
        const q = (y * W + x) * 4
        for (let c = 0; c < 3; c++) ((ref[c] += out.data[q + c]), (ref[c + 3] += out.data[q + c] ** 2))
        nr++
      }
    for (let y = y1 + 1; y <= yb; y += 2)
      for (let x = xa; x <= xb; x += 3) {
        const q = (y * W + x) * 4
        for (let c = 0; c < 3; c++) ((got[c] += lo.data[q + c]), (got[c + 3] += lo.data[q + c] ** 2))
        ng++
      }
    if (nr && ng) {
      const k: number[] = []
      const m: number[] = []
      for (let c = 0; c < 3; c++) {
        const mr = ref[c] / nr
        const mg = got[c] / ng
        const sr = Math.sqrt(Math.max(1, ref[c + 3] / nr - mr * mr))
        const sg = Math.sqrt(Math.max(1, got[c + 3] / ng - mg * mg))
        k.push(Math.max(0.5, Math.min(2, sr / sg)))
        m.push(mr - mg * k[c])
      }
      for (let y = y1 - Math.round(span * 0.1) - 1; y <= yb; y++)
        if (y >= 0)
          for (let x = 0; x < W; x++) {
            const q = (y * W + x) * 4
            for (let c = 0; c < 3; c++) lo.data[q + c] = Math.max(0, Math.min(255, Math.round(lo.data[q + c] * k[c] + m[c])))
          }
    }
    const seam = Math.max(3, Math.round(span * 0.1))
    for (let y = Math.max(0, y1 - seam); y <= yb; y++) {
      const a = y > y1 ? 1 : (y - (y1 - seam)) / seam
      const t = a * a * (3 - 2 * a)
      for (let x = 0; x < W; x++) {
        const q = (y * W + x) * 4
        for (let c = 0; c < 3; c++) out.data[q + c] = Math.round(out.data[q + c] * (1 - t) + lo.data[q + c] * t)
        out.data[q + 3] = 255
      }
    }
  } else if (yb > y1) ext(y1 + 1, yb, 1)
  // acima da arte (o alto da coronha, onde os dois lados se encontram): a cor da PRIMEIRA linha da arte (o
  // céu), borrada de lado — repetir uma faixa larga trazia o chão (verde) para a emenda de cima
  // acima da arte (o alto da coronha, atrás da culatra, até a emenda): a PRÓPRIA pintura continua, refletida
  // a partir da primeira linha (é o céu dela — nuvens, estrelas), sem cor lisa de fundo e sem trazer o chão
  const ya = 0
  if (yt > ya) {
    const lim = Math.max(1, y1 - yt)
    for (let y = ya; y < yt; y++) {
      const src = Math.min(yt + lim - 1, yt + (yt - y))
      out.data.copyWithin(y * W * 4, src * W * 4, src * W * 4 + W * 4)
    }
  }
  return out
}

export function emblemPattern(icon: Rgba, W: number, H: number, tilePx: number, base: C3, motif: C3): Rgba {
  const iw = icon.width
  const ih = icon.height
  // forma do emblema: o que é escuro no ícone (com borda suave)
  const ink = new Float32Array(iw * ih)
  let x0 = iw
  let x1 = 0
  let y0 = ih
  let y1 = 0
  for (let i = 0; i < iw * ih; i++) {
    const l = (0.2126 * icon.data[i * 4] + 0.7152 * icon.data[i * 4 + 1] + 0.0722 * icon.data[i * 4 + 2]) / 255
    const t = Math.max(0, Math.min(1, (0.75 - l) / 0.35))
    ink[i] = t
    if (t > 0.5) {
      const x = i % iw
      const y = (i / iw) | 0
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
  }
  const out = new Uint8Array(W * H * 4)
  for (let i = 0; i < W * H; i++) {
    out[i * 4] = base[0]
    out[i * 4 + 1] = base[1]
    out[i * 4 + 2] = base[2]
    out[i * 4 + 3] = 255
  }
  if (x1 <= x0 || y1 <= y0) return { width: W, height: H, data: out }
  const bw = x1 - x0 + 1
  const bh = y1 - y0 + 1
  // o emblema ocupa ~55% da célula
  const size = tilePx * 0.55
  const sc = size / Math.max(bw, bh)
  const ew = bw * sc
  const eh = bh * sc
  const at = (u: number, v: number) => {
    // amostra bilinear do ícone recortado
    const x = x0 + u * (bw - 1)
    const y = y0 + v * (bh - 1)
    const xa = Math.floor(x)
    const ya = Math.floor(y)
    const xb = Math.min(iw - 1, xa + 1)
    const yb = Math.min(ih - 1, ya + 1)
    const fx = x - xa
    const fy = y - ya
    return (ink[ya * iw + xa] * (1 - fx) + ink[ya * iw + xb] * fx) * (1 - fy) + (ink[yb * iw + xa] * (1 - fx) + ink[yb * iw + xb] * fx) * fy
  }
  for (let y = 0; y < H; y++) {
    const row = Math.floor(y / tilePx)
    const cy = (row + 0.5) * tilePx
    const shift = row % 2 ? tilePx / 2 : 0
    for (let x = 0; x < W; x++) {
      const col = Math.floor((x - shift) / tilePx)
      const cx = (col + 0.5) * tilePx + shift
      const u = (x - (cx - ew / 2)) / ew
      const v = (y - (cy - eh / 2)) / eh
      if (u < 0 || u > 1 || v < 0 || v > 1) continue
      const a = at(u, v)
      if (a <= 0) continue
      const o = (y * W + x) * 4
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(base[c] * (1 - a) + motif[c] * a)
    }
  }
  return { width: W, height: H, data: out }
}

export function repeatMotif(tile: Rgba, W: number, H: number, tilePx: number): Rgba {
  const out = new Uint8Array(W * H * 4)
  const s = tile.width / Math.max(1, tilePx)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const tx = Math.floor((x * s) % tile.width)
      const ty = Math.floor((y * s) % tile.height)
      const q = (ty * tile.width + tx) * 4
      const o = (y * W + x) * 4
      out[o] = tile.data[q]
      out[o + 1] = tile.data[q + 1]
      out[o + 2] = tile.data[q + 2]
      out[o + 3] = 255
    }
  return { width: W, height: H, data: out }
}

export function roleBoxes(body: ModelBody, tris: Uint32Array, roleOfTri: PartRole[]): Partial<Record<PartRole, SideBox>> {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const pos = body.positions
  const out: Partial<Record<PartRole, SideBox>> = {}
  for (let t = 0; t < tris.length / 3; t++) {
    const r = roleOfTri[t]
    if (!r) continue
    const b = (out[r] ??= { u0: Infinity, v0: Infinity, u1: -Infinity, v1: -Infinity })
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      if (u < b.u0) b.u0 = u
      if (u > b.u1) b.u1 = u
      if (w < b.v0) b.v0 = w
      if (w > b.v1) b.v1 = w
    }
  }
  return out
}

/**
 * As caixas das peças com a SOBRA de cima e de baixo que a arte usa para dar a volta (`projectDesign` com
 * `around`): a imagem é encaixada nesta caixa, e não na silhueta, para ter desenho de verdade no topo e no
 * fundo. A sobra de cada lado vai no máximo a `limit` da altura da peça (o resto espelha).
 */
export function wrapBoxes(body: ModelBody, tris: Uint32Array, roleOfTri: PartRole[], limit = 0.3): Partial<Record<PartRole, SideBox>> {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const sa = f.sideAxis
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const pos = body.positions
  const nrm = body.normals
  const boxes = roleBoxes(body, tris, roleOfTri)
  if (!nrm) return boxes
  const spans = wrapSpans(body, tris, f)
  const out: Partial<Record<PartRole, SideBox>> = {}
  for (const [r, b] of Object.entries(boxes) as [PartRole, SideBox][]) out[r] = { ...b }
  for (let t = 0; t < tris.length / 3; t++) {
    const b = out[roleOfTri[t]]
    if (!b) continue
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const ny = nrm[v + 1] / (Math.hypot(nrm[v], nrm[v + 1], nrm[v + 2]) || 1)
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt - (wrapTurn(ny) * Math.sign(ny) * spans.across(t, pos[v + la], pos[v + sa])) / hgt
      if (w < b.v0) b.v0 = w
      if (w > b.v1) b.v1 = w
    }
  }
  for (const [r, b] of Object.entries(out) as [PartRole, SideBox][]) {
    const o = boxes[r]!
    const m = (o.v1 - o.v0) * limit
    // nem passa do quadro da arma: fora dele não há desenho (ali a arte volta espelhada)
    b.v0 = Math.max(b.v0, o.v0 - m, Math.min(0, o.v0))
    b.v1 = Math.min(b.v1, o.v1 + m, Math.max(1, o.v1))
  }
  return out
}

/** Caixa que cobre as duas (a segunda pode faltar). */
/**
 * Arma COMPRIDA (AWP): o gerador só desenha bem o tema principal numa imagem quase quadrada — numa faixa
 * comprida ele faz uma paisagem e a criatura vira detalhe. Então o tema vem numa imagem própria e o
 * CENÁRIO numa faixa comprida, e aqui os dois viram uma imagem só no formato da peça (altura/largura =
 * `aspect`): o cenário cobre tudo e o tema fica inteiro, na altura toda, em `center` (0 a 1 da largura),
 * com as laterais dele misturadas aos poucos no cenário (`feather` = fração da largura do tema).
 */
export function widenWithScene(subject: Rgba, scene: Rgba, aspect: number, center = 0.5, feather = 0.22): Rgba {
  const H = subject.height
  const W = Math.max(subject.width, Math.round(H / Math.max(0.05, aspect)))
  const out = new Uint8Array(W * H * 4)
  // cenário cobrindo a faixa toda (corta o excesso pelo centro)
  const s = Math.max(W / scene.width, H / scene.height)
  const ox = (scene.width * s - W) / 2
  const oy = (scene.height * s - H) / 2
  // tema na altura toda, centrado em `center`, sem sair da faixa
  const x0 = Math.round(Math.max(0, Math.min(W - subject.width, center * W - subject.width / 2)))
  const fw = Math.max(1, subject.width * feather)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const sx = Math.min(scene.width - 1, Math.max(0, Math.floor((x + ox) / s)))
      const sy = Math.min(scene.height - 1, Math.max(0, Math.floor((y + oy) / s)))
      const q = (sy * scene.width + sx) * 4
      const o = (y * W + x) * 4
      let w = 0
      const lx = x - x0
      if (lx >= 0 && lx < subject.width) {
        const e = Math.min(lx, subject.width - 1 - lx) / fw
        const t = Math.max(0, Math.min(1, e))
        // nas bordas da faixa (o tema encostado nela) não mistura: fica o tema
        w = (x0 === 0 && lx < fw) || (x0 + subject.width === W && subject.width - 1 - lx < fw) ? 1 : t * t * (3 - 2 * t)
      }
      const p = (y * subject.width + Math.max(0, Math.min(subject.width - 1, lx))) * 4
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(scene.data[q + c] * (1 - w) + (w > 0 ? subject.data[p + c] * w : 0))
      out[o + 3] = 255
    }
  return { width: W, height: H, data: out }
}

export function unionBox(a: SideBox, b?: SideBox): SideBox {
  return b ? { u0: Math.min(a.u0, b.u0), v0: Math.min(a.v0, b.v0), u1: Math.max(a.u1, b.u1), v1: Math.max(a.v1, b.v1) } : a
}

/**
 * Desenho W×H (vista de lado) com a imagem cobrindo a caixa da peça: escala para preencher (sem faixa
 * vazia), corta o excesso pelo centro. Fora da caixa a imagem continua espelhada (repetir a borda virava
 * listras no topo e no fundo das peças).
 * `rotate`: gira 90° (ilustração em pé num carregador que é mais alto que largo, ou o contrário).
 */
export function coverBox(img: Rgba, W: number, H: number, box: SideBox, rotate = false, anchorY = 0.5): Rgba {
  const out = new Uint8Array(W * H * 4)
  const bw = Math.max(1e-6, (box.u1 - box.u0) * W)
  const bh = Math.max(1e-6, (box.v1 - box.v0) * H)
  const iw = rotate ? img.height : img.width
  const ih = rotate ? img.width : img.height
  const s = Math.max(bw / iw, bh / ih)
  const ox = (iw * s - bw) / 2
  const oy = (ih * s - bh) * anchorY
  const back = (q: number, n: number) => {
    const m = ((q % (2 * n)) + 2 * n) % (2 * n)
    return Math.min(n - 1, m < n ? m : 2 * n - m)
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const lx = back((x - box.u0 * W + ox) / s, iw)
      const ly = back((y - box.v0 * H + oy) / s, ih)
      const sx = rotate ? Math.floor(ly) : Math.floor(lx)
      const sy = rotate ? Math.floor(img.height - 1 - lx) : Math.floor(ly)
      const q = (Math.min(img.height - 1, sy) * img.width + Math.min(img.width - 1, sx)) * 4
      const o = (y * W + x) * 4
      out[o] = img.data[q]
      out[o + 1] = img.data[q + 1]
      out[o + 2] = img.data[q + 2]
      out[o + 3] = 255
    }
  return { width: W, height: H, data: out }
}

/**
 * O que pintar em cada peça. O conceito da IA já traz isso em inglês (`partPrompts`); sem ele, monta a
 * partir do tema e dos elementos. Nunca usa o "pedido de textura" no corpo: ele pede padrão repetido,
 * e o corpo precisa de uma CENA com um elemento central (o castelo, o dragão...).
 */
export function partSubjects(
  c: { title: string; texturePrompt: string; elements: string[]; partPrompts?: { body: string; magazine: string; stock: string; handguard: string } },
  theme = ''
): { corpo: string; carregador: string; coronha: string; guarda: string } {
  const p = c.partPrompts
  const e = c.elements.filter(Boolean)
  const pick = (i: number, n: number) => e.slice(i, i + n).join(', ')
  const t = theme || c.title
  return {
    corpo: p?.body || `the main scene of ${t}${pick(0, 2) ? `, with ${pick(0, 2)}` : ''}, one strong central subject`,
    carregador: p?.magazine || `vertical composition of ${pick(2, 2) || t}`,
    coronha: p?.stock || `a second scene of ${t}${pick(4, 2) ? `, with ${pick(4, 2)}` : ''}`,
    guarda: p?.handguard || `ornamental band of ${pick(1, 2) || t}`
  }
}

/** Nomes das cores da paleta em inglês ("pastel lilac, sky blue…"): o gerador de imagem entende melhor que #hex. */
export function colorWords(hexes: string[]): string {
  const names = hexes.map((x) => {
    const n = parseInt(x.replace('#', ''), 16)
    const { h, s, l } = hueOf([(n >> 16) & 255, (n >> 8) & 255, n & 255])
    if (s < 0.12) return l > 0.85 ? 'white' : l < 0.18 ? 'black' : l > 0.6 ? 'light gray' : 'gray'
    const base =
      h < 12 || h >= 345 ? 'red' : h < 30 ? 'orange' : h < 48 ? 'gold' : h < 65 ? 'yellow' : h < 95 ? 'lime green' : h < 150 ? 'green' : h < 170 ? 'mint' : h < 190 ? 'teal' : h < 210 ? 'sky blue' : h < 240 ? 'blue' : h < 265 ? 'indigo' : h < 285 ? 'purple' : h < 310 ? 'lilac' : h < 330 ? 'pink' : 'rose'
    return l > 0.72 ? `pastel ${base}` : l < 0.28 ? `dark ${base}` : base
  })
  return [...new Set(names)].join(', ')
}

/**
 * Peças de metal do MECANISMO (ferrolho, alavanca de manejo, trilho, gatilho, seletor): as que não são
 * cano, tubo de gás ou vareta (peças longas e finas na frente da arma). Nas skins lançadas elas ganham
 * a cor de destaque (o ouro da AK "Cinderela"), e o cano fica escuro.
 */
export function mechanismParts(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }): Set<number> {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const atMax = muzzleAtMax(body, tris, parts)
  const pos = body.positions
  const box = new Map<number, number[]>()
  for (let t = 0; t < tris.length / 3; t++) {
    const p = parts.partOfTri[t]
    if (parts.kinds[p] !== 'metal') continue
    const b = box.get(p) ?? [Infinity, Infinity, -Infinity, -Infinity]
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const d = atMax ? 1 - u : u
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      b[0] = Math.min(b[0], d)
      b[1] = Math.min(b[1], w)
      b[2] = Math.max(b[2], d)
      b[3] = Math.max(b[3], w)
    }
    box.set(p, b)
  }
  const out = new Set<number>()
  for (const [p, [d0, w0, d1, w1]] of box) {
    const aspect = ((d1 - d0) * len) / Math.max(1e-6, (w1 - w0) * hgt)
    const front = (d0 + d1) / 2 < 0.42
    // cano, tubo de gás e vareta: longos e finos na frente; o resto é mecanismo
    if (!(front && aspect > 4) && d1 - d0 < 0.5) out.add(p)
  }
  return out
}

/**
 * Peças da FRENTE da arma que são metal: massa de mira, bloco de gás, vareta, cano — e, nos rifles, os
 * pedaços de painel que ficam À FRENTE do guarda-mão (bloco de gás, trecho do cano), que na arma de
 * verdade são metal e não devem receber retalho da ilustração.
 * `long` = o CANO (peças alongadas na altura do cano): ficam num metal no tom da skin (segunda cor);
 * o resto (massa de mira, bloco de gás, vareta, anéis) fica no metal de destaque, tudo igual.
 */
export function frontParts(
  body: ModelBody,
  tris: Uint32Array,
  parts: { partOfTri: Int32Array; kinds: PartKind[]; area?: Float32Array }
): { all: Set<number>; long: Set<number> } {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const atMax = muzzleAtMax(body, tris, parts)
  const pos = body.positions
  const box = new Map<number, number[]>()
  for (let t = 0; t < tris.length / 3; t++) {
    const p = parts.partOfTri[t]
    const b = box.get(p) ?? [Infinity, Infinity, -Infinity, -Infinity]
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const d = atMax ? 1 - u : u
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      b[0] = Math.min(b[0], d)
      b[1] = Math.min(b[1], w)
      b[2] = Math.max(b[2], d)
      b[3] = Math.max(b[3], w)
    }
    box.set(p, b)
  }
  const aspect = ([d0, w0, d1, w1]: number[]) => ((d1 - d0) * len) / Math.max(1e-6, (w1 - w0) * hgt)
  const isMetal = (p: number) => parts.kinds[p] === 'metal' || parts.kinds[p] === 'detalhe'
  const all = new Set<number>()
  for (const [p, b] of box) if (isMetal(p) && (b[0] + b[2]) / 2 < 0.36) all.add(p)
  // rifles: painéis inteiros à frente do guarda-mão (o maior painel do meio da frente, na metade de cima)
  if (sideAspect(f) <= 0.45) {
    let guard = -1
    let size = 0
    for (const [p, [d0, w0, d1, w1]] of box) {
      if (parts.kinds[p] !== 'painel') continue
      const dc = (d0 + d1) / 2
      const s = parts.area ? parts.area[p] : (d1 - d0) * (w1 - w0)
      if (dc > 0.1 && dc < 0.45 && d1 < 0.55 && (w0 + w1) / 2 < 0.55 && s > size) ((guard = p), (size = s))
    }
    if (guard >= 0) {
      const edge = box.get(guard)![0]
      for (const [p, b] of box) if (parts.kinds[p] === 'painel' && b[2] <= edge + 0.005 && (b[0] + b[2]) / 2 < 0.36) all.add(p)
    }
  }
  // o cano: a peça longa que chega mais perto da boca (o tubo de gás, mesmo maior, para antes dela);
  // ele marca a altura do cano, e as peças alongadas nessa altura são cano
  let barrel: number[] | null = null
  const longs = [...all].filter((p) => aspect(box.get(p)!) > 4 && parts.kinds[p] !== 'painel')
  const nearest = Math.min(...longs.map((p) => box.get(p)![0]))
  let best = -Infinity
  for (const p of longs) {
    const b = box.get(p)!
    if (b[0] > nearest + 0.08) continue
    const s = parts.area ? parts.area[p] : (b[2] - b[0]) * (b[3] - b[1])
    if (s > best) ((best = s), (barrel = b))
  }
  const long = new Set<number>()
  if (barrel)
    for (const p of all) {
      const b = box.get(p)!
      const wc = (b[1] + b[3]) / 2
      if (aspect(b) > 2.5 && wc >= barrel[1] && wc <= barrel[3]) long.add(p)
    }
  return { all, long }
}

/**
 * Segunda cor de metal (o cano): metal no tom principal da própria arte, em brilho médio — um "roxinho"
 * numa arte lilás —, para casar com o desenho e ficar diferente do metal de destaque.
 */
export function toneMetal(img: Rgba): C3 {
  let sx = 0
  let sy = 0
  for (let i = 0; i < img.data.length; i += 4 * 53) {
    if (img.data[i + 3] < 128) continue
    const c = hueOf([img.data[i], img.data[i + 1], img.data[i + 2]])
    if (c.s < 0.15 || c.l < 0.1 || c.l > 0.92) continue
    sx += c.s * Math.cos((c.h * Math.PI) / 180)
    sy += c.s * Math.sin((c.h * Math.PI) / 180)
  }
  const h = ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360
  // dourado é reservado: num tema quente o cano fica num bronze apagado, não em ouro
  const s = Math.hypot(sx, sy) < 1e-6 ? 0 : h >= 12 && h <= 70 ? 0.2 : 0.5
  // brilho limitado pela luminância: tons que o olho vê muito claros (verde, amarelo, ciano) escurecem até
  // ficar no mesmo peso de um roxo — sem cano neon (a AK lilás, aprovada, fica igual)
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const rgbAt = (l: number) => {
    const k = (m: number) => (m + h / 30) % 12
    const a = s * Math.min(l, 1 - l)
    const fn = (m: number) => l - a * Math.max(-1, Math.min(k(m) - 3, 9 - k(m), 1))
    return [fn(0), fn(8), fn(4)]
  }
  let l = 0.42
  for (; l > 0.2; l -= 0.01) {
    const [r, g, b] = rgbAt(l)
    if (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) <= 0.1) break
  }
  const c = rgbAt(l)
  return [Math.round(c[0] * 255), Math.round(c[1] * 255), Math.round(c[2] * 255)]
}

/**
 * Cor do metal das peças pequenas e do mecanismo numa skin ilustrada: tirada da PRÓPRIA arte (um tom
 * que aparece nela), escolhendo o que mais contrasta com a cor média — matiz mais distante e brilho
 * oposto (escuro se a arte é clara, claro se é escura) — para as peças ficarem destacadas.
 */
export function contrastMetal(img: Rgba): C3 {
  const bins = new Array(24).fill(0)
  const sats = new Array(24).fill(0)
  let n = 0
  let lsum = 0
  let sx = 0
  let sy = 0
  for (let i = 0; i < img.data.length; i += 4 * 53) {
    if (img.data[i + 3] < 128) continue
    const c = hueOf([img.data[i], img.data[i + 1], img.data[i + 2]])
    lsum += c.l
    n++
    if (c.s < 0.25 || c.l < 0.12 || c.l > 0.9) continue
    bins[Math.floor(c.h / 15) % 24]++
    sats[Math.floor(c.h / 15) % 24] += c.s
    sx += Math.cos((c.h * Math.PI) / 180)
    sy += Math.sin((c.h * Math.PI) / 180)
  }
  const meanL = n ? lsum / n : 0.5
  const meanH = ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360
  const total = bins.reduce((a, b) => a + b, 0) || 1
  let best = -1
  let bestH = (meanH + 180) % 360
  let bestS = 0.7
  if (bestH >= 12 && bestH <= 70) bestH = 200
  bins.forEach((c, i) => {
    // só uma cor que APARECE de verdade na arte (8%+): um resto de pôr do sol (2–3%) virava metal pêssego
    // numa AWP azul e dourada
    if (c / total < 0.08) return
    const h = i * 15 + 7.5
    // dourado, cobre e amarelo ficam de fora: a regra oficial reserva o dourado para eventos especiais
    if (h >= 12 && h <= 70) return
    const d = Math.min(Math.abs(h - meanH), 360 - Math.abs(h - meanH))
    if (d > best) ((best = d), (bestH = h), (bestS = sats[i] / c))
  })
  // metal claro brilha mais; escuro só quando a arte já é bem clara
  const l = meanL > 0.6 ? 0.3 : 0.7
  // arte quase sem cor (preto, cinza, prata): nenhum matiz aparece nela, então o metal é aço no tom
  // leve da arte — inventar o matiz oposto deixava a AWP prata com metal verde-limão
  // e quando nenhuma cor da arte contrasta de verdade (todas perto da média), aço claro no tom dela —
  // em vez de forçar uma cor viva; a saturação nunca passa da que a cor tem na arte
  const s = best < 0 ? 0.1 : best < 45 ? 0.15 : Math.min(0.7, bestS + 0.1)
  const k = (m: number) => (m + bestH / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (m: number) => l - a * Math.max(-1, Math.min(k(m) - 3, 9 - k(m), 1))
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)]
}

/**
 * Pedaços pequenos dos painéis (menos de 0,4% da área pintável): trilho do seletor, rebites, o anel
 * da frente da caixa, o guarda-mato... São metal da arma — ficam no metal de destaque, à vista, em vez
 * de receber um retalho da ilustração.
 */
export function smallPanelParts(parts: { kinds: PartKind[]; area: Float32Array }, share = 0.004): Set<number> {
  let total = 0
  parts.kinds.forEach((k, p) => k === 'painel' && (total += parts.area[p]))
  const out = new Set<number>()
  parts.kinds.forEach((k, p) => k === 'painel' && parts.area[p] / Math.max(1e-9, total) < share && out.add(p))
  return out
}

/**
 * Ferrolho e alavanca: peças de painel do MEIO da arma, na metade de cima, que ficam só de um lado
 * (não abraçam a caixa como o corpo e a tampa) — o ferrolho que aparece pela janela de onde sai o
 * cartucho e a alavanca do seletor. Nas skins lançadas são metal anodizado, à vista. Só rifles.
 */
export function boltParts(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[]; area: Float32Array }): Set<number> {
  const f = projectionFrame(body, tris)
  const out = new Set<number>()
  if (sideAspect(f) > 0.45) return out
  const la = f.lengthAxis
  const sa = f.sideAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const wid = Math.max(1e-6, f.max[sa] - f.min[sa])
  const atMax = muzzleAtMax(body, tris, parts)
  const grips = gripParts(body, tris, parts)
  const pos = body.positions
  const box = new Map<number, number[]>()
  for (let t = 0; t < tris.length / 3; t++) {
    const p = parts.partOfTri[t]
    if (parts.kinds[p] !== 'painel' || grips.has(p)) continue
    const b = box.get(p) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const d = atMax ? 1 - u : u
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      const s = (pos[v + sa] - f.min[sa]) / wid
      b[0] = Math.min(b[0], d)
      b[1] = Math.min(b[1], w)
      b[2] = Math.min(b[2], s)
      b[3] = Math.max(b[3], d)
      b[4] = Math.max(b[4], w)
      b[5] = Math.max(b[5], s)
    }
    box.set(p, b)
  }
  let total = 0
  parts.kinds.forEach((k, p) => k === 'painel' && (total += parts.area[p]))
  for (const [p, [d0, w0, s0, d1, w1, s1]] of box) {
    const dc = (d0 + d1) / 2
    const wc = (w0 + w1) / 2
    const share = parts.area[p] / Math.max(1e-9, total)
    if (dc >= 0.45 && dc <= 0.7 && wc < 0.25 && s1 - s0 < 0.3 && share >= 0.004 && share < 0.015) out.add(p)
  }
  return out
}

/** Caixa de cada painel vista de lado: [d0, w0, s0, d1, w1, s1] (d: 0 = ponta do cano; w: 0 = topo; s: largura). */
function panelBoxes(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }): Map<number, number[]> {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const sa = f.sideAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const wid = Math.max(1e-6, f.max[sa] - f.min[sa])
  const atMax = muzzleAtMax(body, tris, parts)
  const pos = body.positions
  const box = new Map<number, number[]>()
  for (let t = 0; t < tris.length / 3; t++) {
    const p = parts.partOfTri[t]
    if (parts.kinds[p] !== 'painel') continue
    const b = box.get(p) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const d = atMax ? 1 - u : u
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      const s = (pos[v + sa] - f.min[sa]) / wid
      b[0] = Math.min(b[0], d)
      b[1] = Math.min(b[1], w)
      b[2] = Math.min(b[2], s)
      b[3] = Math.max(b[3], d)
      b[4] = Math.max(b[4], w)
      b[5] = Math.max(b[5], s)
    }
    box.set(p, b)
  }
  return box
}

/**
 * Mais metal à vista nos rifles: a BASE DA MIRA TRASEIRA (bloco no topo, logo atrás do guarda-mão) e a
 * CHAPA DA CORONHA (a placa da ponta de trás). Na arma de verdade são metal; ficam no metal de destaque.
 */
export function extraMetalParts(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[]; area: Float32Array }): Set<number> {
  const out = new Set<number>()
  if (sideAspect(projectionFrame(body, tris)) > 0.45) return out
  const grips = gripParts(body, tris, parts)
  let total = 0
  parts.kinds.forEach((k, p) => k === 'painel' && (total += parts.area[p]))
  for (const [p, [d0, , , d1, w1]] of panelBoxes(body, tris, parts)) {
    if (grips.has(p)) continue
    const share = parts.area[p] / Math.max(1e-9, total)
    const dc = (d0 + d1) / 2
    // base da mira traseira: pequena, no topo, entre o guarda-mão e o meio da caixa
    if (w1 < 0.2 && dc >= 0.36 && dc <= 0.48 && share < 0.015) out.add(p)
    // chapa da coronha: fina, colada na ponta de trás
    if (d0 > 0.97 && d1 - d0 < 0.03 && share < 0.03) out.add(p)
  }
  return out
}

/**
 * PLANO DE METAIS da skin ilustrada — um lugar só para a criação automática e o "Destacar metais"
 * decidirem o mesmo (o que foi aprovado na primeira skin, a AK "Enchanted Castle"):
 * - `highlight`: metal de destaque (mecanismo, peças pequenas, ferrolho/alavanca, base da mira, chapa da
 *   coronha, frente da arma);
 * - `barrel`: cano, na segunda cor de metal (tom da arte);
 * - `rubber`: empunhadura em borracha (quadriculado no meio).
 * Ajustes finos de cada arma ficam em WEAPON_TUNING (conferidos peça a peça na prévia de cada modelo).
 */
export interface MetalPlan {
  highlight: Set<number>
  barrel: Set<number>
  rubber: Set<number>
  front: { all: Set<number>; long: Set<number> }
  /** Peças que seguem a arte (ajuste fino da arma), mesmo sendo de detalhe. */
  art: Set<number>
  /** A borracha é uma empunhadura de pistola (tem base/sapata na cor de destaque); false = soleira (AWP). */
  gripBase: boolean
  /**
   * Divisão dos metais do ferrolho nos rifles de precisão (ref. AWPs lançadas — só onde ficam as coisas):
   * `light` = tom claro (anéis e torre da luneta, bola e haste da alavanca); `dark` = tom escuro (caixa do
   * ferrolho); `lens` = lentes da luneta (vidro escuro, nunca pintadas). Vazios nas outras armas.
   */
  light: Set<number>
  dark: Set<number>
  lens: Set<number>
  /** Peças de metal pintadas na cor escura da armação (pistolas com arte só no ferrolho). */
  frame: Set<number>
}

/** Pistolas (pelo nome do modelo): a arte cobre a arma toda; sem cano à vista nem empunhadura de borracha. */
export const PISTOLS = new Set(['weapon_deagle', 'weapon_glock', 'weapon_usp_silencer', 'weapon_hkp2000', 'weapon_p250', 'weapon_fiveseven', 'weapon_tec9', 'weapon_cz75a', 'weapon_elite', 'weapon_revolver'])

/** Caixa vista de lado de uma peça: d (0 = boca do cano), w (0 = topo), s (largura). */
export interface PartBox {
  d0: number
  d1: number
  w0: number
  w1: number
  s0: number
  s1: number
}

export interface WeaponTuning {
  /** Regras genéricas que NÃO servem nesta arma (pegam peça errada). */
  skip?: ('bolt' | 'extra' | 'smallPanel' | 'frontPanels')[]
  /** Peças que seguem a ARTE em vez de virar metal (ex.: ranhuras do ferrolho da Glock). */
  artIf?: (b: PartBox, kind: PartKind) => boolean
  /** Pistola com arte só no ferrolho e no silenciador; armação e punho no desenho escuro (USP-S). */
  slideOnly?: boolean
  /** Peças de metal na cor escura da armação (ex.: os trilhos debaixo do ferrolho da USP-S). */
  frameIf?: (b: PartBox, kind: PartKind) => boolean
}

/**
 * Ajustes finos por arma (nome do modelo). Cada um foi conferido na prévia de peças da arma
 * (tests/weaponPlans.test.ts desenha o plano de todas e confere as regras).
 */
export const WEAPON_TUNING: Record<string, WeaponTuning> = {
  // Glock: as ranhuras do ferrolho são cortes no próprio ferrolho (mesma cor dele), não peças de metal
  weapon_glock: { artIf: (b, k) => k === 'detalhe' && b.w1 < 0.3 && (b.w1 - b.w0) > 2.5 * (b.d1 - b.d0) },
  // USP-S: arte no ferrolho e no silenciador; a chapa de trás do ferrolho (metal, os dois lados) segue a arte;
  // os trilhos compridos debaixo do ferrolho ficam escuros como a armação
  weapon_usp_silencer: {
    slideOnly: true,
    artIf: (b, k) => k === 'metal' && b.d1 < 0.12 && b.w0 < 0.25 && b.w1 < 0.45 && b.s1 - b.s0 > 0.5,
    frameIf: (b, k) => (k === 'metal' || k === 'detalhe') && b.w0 >= 0.17 && b.w1 <= 0.3 && b.d1 - b.d0 > 0.25
  }
}

/** Caixa vista de lado de todas as peças. */
export function partBoxes(body: ModelBody, tris: Uint32Array, parts: { partOfTri: Int32Array; kinds: PartKind[] }): Map<number, PartBox> {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const sa = f.sideAxis
  const len = Math.max(1e-6, f.max[la] - f.min[la])
  const hgt = Math.max(1e-6, f.max[1] - f.min[1])
  const wid = Math.max(1e-6, f.max[sa] - f.min[sa])
  const atMax = muzzleAtMax(body, tris, parts)
  const pos = body.positions
  const box = new Map<number, PartBox>()
  for (let t = 0; t < tris.length / 3; t++) {
    const p = parts.partOfTri[t]
    const b = box.get(p) ?? { d0: Infinity, d1: -Infinity, w0: Infinity, w1: -Infinity, s0: Infinity, s1: -Infinity }
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const d = atMax ? 1 - u : u
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      const s = (pos[v + sa] - f.min[sa]) / wid
      b.d0 = Math.min(b.d0, d)
      b.d1 = Math.max(b.d1, d)
      b.w0 = Math.min(b.w0, w)
      b.w1 = Math.max(b.w1, w)
      b.s0 = Math.min(b.s0, s)
      b.s1 = Math.max(b.s1, s)
    }
    box.set(p, b)
  }
  return box
}

export function metalPlan(
  body: ModelBody,
  tris: Uint32Array,
  parts: { partOfTri: Int32Array; kinds: PartKind[]; area: Float32Array },
  weapon = '',
  roles?: PartRole[]
): MetalPlan {
  const tune = WEAPON_TUNING[weapon] ?? {}
  const skip = new Set(tune.skip ?? [])
  const pistol = PISTOLS.has(weapon)
  const boxes = partBoxes(body, tris, parts)
  const highlight = mechanismParts(body, tris, parts)
  // peças de metal e de detalhe da arma: todas no metal de destaque (as que sobrarem do cano)
  parts.kinds.forEach((k, p) => (k === 'metal' || k === 'detalhe') && highlight.add(p))
  if (!skip.has('smallPanel')) for (const p of smallPanelParts(parts)) highlight.add(p)
  let front = { all: new Set<number>(), long: new Set<number>() }
  let rubber = new Set<number>()
  // pistolas: a orientação "boca do cano" e as regras de fuzil (ferrolho, empunhadura, frente) não valem
  if (!pistol) {
    if (!skip.has('bolt')) for (const p of boltParts(body, tris, parts)) highlight.add(p)
    if (!skip.has('extra')) for (const p of extraMetalParts(body, tris, parts)) highlight.add(p)
    front = frontParts(body, tris, parts)
    if (skip.has('frontPanels')) for (const p of [...front.all]) if (parts.kinds[p] === 'painel') (front.all.delete(p), front.long.delete(p))
    for (const p of front.all) if (!front.long.has(p)) highlight.add(p)
    rubber = gripParts(body, tris, parts)
    for (const [p, r] of (roles ?? partRoles(body, tris, parts, weapon)).entries()) if (r === 'empunhadura') rubber.add(p)
    // peças encaixadas DENTRO da empunhadura (insertos, painéis laterais) também são borracha
    if (rubber.size) {
      const g = { d0: Infinity, d1: -Infinity, w0: Infinity, w1: -Infinity }
      for (const p of rubber) {
        const b = boxes.get(p)
        if (!b) continue
        g.d0 = Math.min(g.d0, b.d0)
        g.d1 = Math.max(g.d1, b.d1)
        g.w0 = Math.min(g.w0, b.w0)
        g.w1 = Math.max(g.w1, b.w1)
      }
      const m = 0.005
      for (const [p, b] of boxes) {
        if (rubber.has(p) || parts.kinds[p] === 'metal') continue
        const inside = b.d0 >= g.d0 - m && b.d1 <= g.d1 + m && b.w0 >= g.w0 - m && b.w1 <= g.w1 + m
        // só o que está na metade de baixo da empunhadura (o gatilho e o guarda-mato ficam em cima)
        if (inside && (b.w0 + b.w1) / 2 > g.w0 + (g.w1 - g.w0) * 0.35) rubber.add(p)
      }
    }
  }
  const barrel = new Set(front.long)
  const art = new Set<number>()
  if (tune.artIf) for (const [p, b] of boxes) if (tune.artIf(b, parts.kinds[p])) art.add(p)
  const frame = new Set<number>()
  if (tune.frameIf) for (const [p, b] of boxes) if (!art.has(p) && tune.frameIf(b, parts.kinds[p])) frame.add(p)
  for (const p of [...barrel, ...rubber, ...art, ...frame]) highlight.delete(p)
  // empunhadura no meio da arma tem base; borracha na ponta da coronha (soleira) não
  const gripBase = [...rubber].some((p) => {
    const b = boxes.get(p)
    return !!b && (b.d0 + b.d1) / 2 < 0.9
  })
  const light = new Set<number>()
  const dark = new Set<number>()
  const lens = new Set<number>()
  if (STOCK_IS_BODY.has(weapon)) {
    const rl = roles ?? partRoles(body, tris, parts, weapon)
    const la = projectionFrame(body, tris).lengthAxis
    const pos = body.positions
    // quanto cada peça é uma face plana virada para a frente/trás (lente, tampa)
    const ax = new Float64Array(parts.kinds.length)
    const ar = new Float64Array(parts.kinds.length)
    for (let t = 0; t < tris.length / 3; t++) {
      const p = parts.partOfTri[t]
      const a = tris[t * 3] * 3
      const b = tris[t * 3 + 1] * 3
      const c = tris[t * 3 + 2] * 3
      const u = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]]
      const v = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]]
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      ar[p] += Math.hypot(n[0], n[1], n[2])
      ax[p] += Math.abs(n[la])
    }
    const axial = (p: number) => (ar[p] > 0 ? ax[p] / ar[p] : 0)
    // extensão da luneta (de ponta a ponta)
    let s0 = Infinity
    let s1 = -Infinity
    for (const [p, b] of boxes)
      if (rl[p] === 'luneta' || (b.w0 < 0.3 && b.w1 < 0.37 && b.d0 > 0.4 && b.d1 < 0.85 && parts.kinds[p] === 'detalhe')) {
        s0 = Math.min(s0, b.d0)
        s1 = Math.max(s1, b.d1)
      }
    for (const [p, b] of boxes) {
      const inScope = b.w0 < 0.3 && b.w1 < 0.37 && b.d0 >= s0 - 0.01 && b.d1 <= s1 + 0.01
      // lentes: discos planos nas duas pontas da luneta
      if (inScope && axial(p) >= 0.95 && (b.d1 <= s0 + 0.02 || b.d0 >= s1 - 0.01)) lens.add(p)
      // anéis da luneta (fatias finas do tubo) e as peças de metal dela (torre, ocular)
      else if (inScope && rl[p] === 'luneta' && b.d1 - b.d0 < 0.03 && axial(p) < 0.5 && b.w1 > 0.18) light.add(p)
      else if (inScope && highlight.has(p) && parts.area[p] >= 0.0004) light.add(p)
      // alavanca do ferrolho: a bola (sai para o lado) e a haste (atravessa a arma de lado)
      else if (b.d0 > 0.6 && b.d1 < 0.8 && b.w0 > 0.38 && b.w1 < 0.62 && (b.s0 < 0.1 || b.s1 > 0.9 || (b.s1 - b.s0 > 0.35 && parts.kinds[p] === 'painel'))) light.add(p)
      // caixa do ferrolho: as peças grandes de metal em volta dele
      else if (parts.kinds[p] === 'metal' && b.d0 > 0.5 && b.d1 < 0.8 && b.w0 >= 0.3 && b.w1 <= 0.5 && b.w1 - b.w0 > 0.06 && parts.area[p] > 0.004) dark.add(p)
    }
    for (const p of [...light, ...dark, ...lens]) {
      highlight.delete(p)
      art.delete(p)
    }
  }
  return { highlight, barrel, rubber, front, art, gripBase, light, dark, lens, frame }
}

/**
 * Peças de metal/detalhe que ficam SOBRE O CORPO da arma (o receptor, entre o guarda-mão e a coronha, dos dois
 * lados): pinos, alavancas, ferrolho e frisos em cima dos painéis principais. Usado no "sem o corpo" do ajuste
 * de metais: ali fica a arte principal e o usuário pinta essas peças à mão. Ficam de fora o trilho de cima (acima
 * do corpo) e o gatilho/guarda-mato (no quarto de baixo do corpo), que continuam metal.
 */
export function bodyMetalParts(
  body: ModelBody,
  tris: Uint32Array,
  parts: { partOfTri: Int32Array; kinds: PartKind[]; area: Float32Array },
  candidates: Iterable<number>,
  weapon = ''
): Set<number> {
  const roles = partRoles(body, tris, parts, weapon)
  const boxes = partBoxes(body, tris, parts)
  let guardEnd = 0
  let stockStart = 1
  for (const [p, b] of boxes) {
    if (roles[p] === 'guarda') guardEnd = Math.max(guardEnd, b.d1)
    if (roles[p] === 'coronha') stockStart = Math.min(stockStart, b.d0)
  }
  // caixa do corpo: painéis principais entre o guarda-mão e a coronha (sem carregador/poço, que são altos, nem tubos finos)
  const z = { d0: Infinity, d1: -Infinity, w0: Infinity, w1: -Infinity }
  for (const [p, b] of boxes) {
    const h = b.w1 - b.w0
    const dc = (b.d0 + b.d1) / 2
    if (roles[p] !== 'principal' || parts.kinds[p] !== 'painel' || parts.area[p] < 0.002 || h >= 0.45 || h < 0.12 || dc <= guardEnd || dc >= stockStart) continue
    z.d0 = Math.min(z.d0, b.d0)
    z.d1 = Math.max(z.d1, b.d1)
    z.w0 = Math.min(z.w0, b.w0)
    z.w1 = Math.max(z.w1, b.w1)
  }
  const out = new Set<number>()
  if (!Number.isFinite(z.d0)) return out
  const m = 0.01
  const bottom = z.w0 + (z.w1 - z.w0) * 0.75
  for (const p of candidates) {
    const b = boxes.get(p)
    if (b && b.d0 >= z.d0 - m && b.d1 <= z.d1 + m && b.w0 >= z.w0 - m && b.w1 <= bottom) out.add(p)
  }
  return out
}

/**
 * LUNETA lisa: a borda larga da campânula (a "divisão" perto da lente da frente, onde o tubo alarga) — os
 * triângulos das peças da luneta que ficam no raio máximo de uma peça que alarga (raio máximo bem maior que o
 * mínimo). Tubos retos (raio quase igual de ponta a ponta) não têm borda. 1 = borda (pintada noutra cor).
 */
export function scopeLip(body: ModelBody, tris: Uint32Array, partOfTri: Int32Array, isScope: (t: number) => boolean): Uint8Array {
  const f = projectionFrame(body, tris)
  const sa = f.sideAxis
  const pos = body.positions
  const n = tris.length / 3
  const out = new Uint8Array(n)
  const byPart = new Map<number, number[]>()
  for (let t = 0; t < n; t++) if (isScope(t)) byPart.set(partOfTri[t], [...(byPart.get(partOfTri[t]) ?? []), t])
  for (const list of byPart.values()) {
    // eixo do tubo: o meio da caixa dele (altura e lado)
    let y0 = Infinity
    let y1 = -Infinity
    let s0 = Infinity
    let s1 = -Infinity
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        const v = tris[t * 3 + k] * 3
        y0 = Math.min(y0, pos[v + 1])
        y1 = Math.max(y1, pos[v + 1])
        s0 = Math.min(s0, pos[v + sa])
        s1 = Math.max(s1, pos[v + sa])
      }
    const cy = (y0 + y1) / 2
    const cs = (s0 + s1) / 2
    const r = list.map((t) => {
      let yy = 0
      let ss = 0
      for (let k = 0; k < 3; k++) {
        const v = tris[t * 3 + k] * 3
        yy += pos[v + 1] / 3
        ss += pos[v + sa] / 3
      }
      return Math.hypot(yy - cy, ss - cs)
    })
    const rMax = Math.max(...r)
    const rMin = Math.min(...r)
    if (rMax > rMin * 1.3) {
      list.forEach((t, i) => {
        if (r[i] >= rMax * 0.93) out[t] = 1
      })
      continue
    }
    // tubo reto: um ANEL saliente perto de uma ponta (ex.: o da ocular, atrás) — degraus (faces viradas para o
    // eixo) no primeiro quarto do comprimento; o trecho da ponta até o último degrau vira a borda. A face
    // da própria ponta (os últimos 3%) não conta.
    const la = f.lengthAxis
    const L = list.map((t) => (pos[tris[t * 3] * 3 + la] + pos[tris[t * 3 + 1] * 3 + la] + pos[tris[t * 3 + 2] * 3 + la]) / 3)
    const l0 = Math.min(...L)
    const l1 = Math.max(...L)
    const len = Math.max(1e-9, l1 - l0)
    const axial = list.map((t) => {
      const a = tris[t * 3] * 3
      const b = tris[t * 3 + 1] * 3
      const c = tris[t * 3 + 2] * 3
      const u = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]]
      const v = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]]
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      return Math.abs(n[la]) / (Math.hypot(n[0], n[1], n[2]) || 1)
    })
    for (const fromMin of [true, false]) {
      const at = (i: number) => (fromMin ? (L[i] - l0) / len : (l1 - L[i]) / len)
      let reach = -1
      list.forEach((_, i) => {
        const x = at(i)
        if (axial[i] > 0.5 && x > 0.03 && x < 0.25) reach = Math.max(reach, x)
      })
      if (reach < 0) continue
      list.forEach((t, i) => {
        if (at(i) <= reach + 0.01) out[t] = 1
      })
    }
  }
  return out
}

/**
 * Cores que COMBINAM com uma arte: a cor mais presente dela (entre as saturadas), num tom médio-escuro para
 * pintar uma peça lisa, e uma segunda cor de destaque (outra cor forte da arte, ou a mesma mais clara).
 */
export function artTones(img: Rgba): { main: C3; accent: C3 } {
  const d = img.data
  const B = 24
  const wsum = new Float32Array(B)
  const csum = new Float32Array(B * 3)
  for (let i = 0; i < d.length; i += 4 * 7) {
    const r = d[i] / 255
    const g = d[i + 1] / 255
    const b = d[i + 2] / 255
    const mx = Math.max(r, g, b)
    const mn = Math.min(r, g, b)
    const s = mx ? (mx - mn) / mx : 0
    if (s < 0.2 || mx < 0.15) continue
    let h = 0
    if (mx === r) h = ((g - b) / (mx - mn)) % 6
    else if (mx === g) h = (b - r) / (mx - mn) + 2
    else h = (r - g) / (mx - mn) + 4
    const k = Math.floor((((h * 60 + 360) % 360) / 360) * B) % B
    const w = s * s
    wsum[k] += w
    csum[k * 3] += d[i] * w
    csum[k * 3 + 1] += d[i + 1] * w
    csum[k * 3 + 2] += d[i + 2] * w
  }
  // vizinhos somados (a mesma cor espalhada em duas faixas de matiz)
  const sc = (k: number) => wsum[k] + 0.5 * (wsum[(k + 1) % B] + wsum[(k + B - 1) % B])
  let best = 0
  for (let k = 1; k < B; k++) if (sc(k) > sc(best)) best = k
  const col = (k: number): C3 => (wsum[k] > 0 ? [csum[k * 3] / wsum[k], csum[k * 3 + 1] / wsum[k], csum[k * 3 + 2] / wsum[k]] : [140, 40, 50])
  let second = -1
  for (let k = 0; k < B; k++) {
    const dist = Math.min(Math.abs(k - best), B - Math.abs(k - best))
    if (dist >= 3 && wsum[k] > wsum[best] * 0.15 && (second < 0 || sc(k) > sc(second))) second = k
  }
  const setL = (c: C3, l: number): C3 => {
    const m = Math.max(1, (c[0] + c[1] + c[2]) / 3)
    const k = (l * 255) / m
    return [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)]
  }
  const main = setL(col(best), 0.3)
  const accent = second >= 0 ? setL(col(second), 0.62) : setL(col(best), 0.7)
  return { main, accent }
}

/**
 * Onde estão as TORRES (o castelo) na imagem, de 0 (esquerda) a 1 (direita): linhas verticais retas que
 * continuam de uma linha da imagem para a outra (pétalas e nuvens são curvas e não somam). Devolve o meio da
 * faixa de largura 1/5 com mais dessas linhas, na parte de cima e do meio da imagem.
 */
export function towerSide(img: Rgba): number {
  const w = img.width
  const h = img.height
  const d = img.data
  const L = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) L[i] = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]
  const col = new Float32Array(w)
  const y1 = Math.floor(h * 0.8)
  const gx = (x: number, y: number) => Math.abs(L[y * w + x + 1] - L[y * w + x - 1])
  const gy = (x: number, y: number) => Math.abs(L[(y + 1) * w + x] - L[(y - 1) * w + x])
  for (let y = 2; y < y1 - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const a = gx(x, y)
      if (a < 18 || a < 2 * gy(x, y)) continue
      // a mesma borda continua na linha de baixo, na mesma coluna
      const b = gx(x, y + 1)
      if (b < 18) continue
      col[x] += Math.min(a, b)
    }
  const win = Math.max(1, Math.round(w / 5))
  let sum = 0
  for (let x = 0; x < win; x++) sum += col[x]
  let best = sum
  let bestX = 0
  for (let x = win; x < w; x++) {
    sum += col[x] - col[x - win]
    if (sum > best) ((best = sum), (bestX = x - win + 1))
  }
  return (bestX + win / 2) / w
}

/**
 * Leva um ponto da imagem (`from`, 0–1 na largura — ex.: o castelo) para perto de `to`, aproximando a imagem
 * no máximo 30% e escolhendo o enquadramento de lado. A linha `horizonY` (0–1 de cima) fica na mesma altura.
 * Sem precisar (já perto) devolve a própria imagem.
 */
export function shiftToward(img: Rgba, from: number, to: number, horizonY: number): Rgba {
  if (Math.abs(from - to) <= 0.04) return img
  let pick: { z: number; s: number } | null = null
  for (const z of [1.1, 1.2, 1.3]) {
    const win = 1 / z
    const s = Math.max(0, Math.min(1 - win, from - to * win))
    const got = (from - s) / win
    if (!pick || Math.abs(got - to) < Math.abs((from - pick.s) * pick.z - to) - 0.01) pick = { z, s }
    if (Math.abs(got - to) <= 0.04) break
  }
  if (!pick) return img
  const w = img.width
  const h = img.height
  const win = 1 / pick.z
  const x0 = pick.s * w
  const y0 = Math.max(0, Math.min(1 - win, horizonY * (1 - win))) * h
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = Math.min(w - 1, Math.floor(x0 + x * win))
      const sy = Math.min(h - 1, Math.floor(y0 + y * win))
      out.set(img.data.subarray((sy * w + sx) * 4, (sy * w + sx) * 4 + 4), (y * w + x) * 4)
    }
  return { width: w, height: h, data: out }
}

/** O que vai em cada lugar da arte do corpo (frações da imagem: x da esquerda, y de cima). */
export interface SceneLayoutSpec {
  /** linha do horizonte (o chão começa aqui) */
  horizon: number
  /** o cenário (castelo, cidade, montanhas) de pé no horizonte */
  scene: { x: number; width: number; top: number; kind: 'towers' | 'hills' }
  /** o tema principal (rosa, criatura): um disco grande, raio em fração da ALTURA */
  subject: { x: number; y: number; r: number; kind: 'flower' | 'blob' | 'none' }
  moon: boolean
  colors: { skyTop: C3; skyBottom: C3; groundTop: C3; groundBottom: C3; scene: C3; subject: C3; subjectLight: C3; subjectDark: C3; stem: C3; moon: C3 }
}

/**
 * ESBOÇO da arte do corpo, com cada coisa no lugar certo (calculado da arma): céu, chão a partir do horizonte,
 * cenário de pé no horizonte e o tema grande. A IA recebe o esboço e termina a pintura (img2img), então as
 * posições não dependem de ela "obedecer" o texto. `depth` é o mesmo esboço em profundidade (perto = claro),
 * para o guia ControlNet manter as formas.
 */
export function sceneLayout(W: number, H: number, s: SceneLayoutSpec): { color: Rgba; depth: Rgba } {
  const color = new Uint8Array(W * H * 4)
  const depth = new Uint8Array(W * H * 4)
  const put = (x: number, y: number, c: C3, dv: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return
    const q = (y * W + x) * 4
    color[q] = c[0]
    color[q + 1] = c[1]
    color[q + 2] = c[2]
    color[q + 3] = 255
    depth[q] = depth[q + 1] = depth[q + 2] = dv
    depth[q + 3] = 255
  }
  const hz = Math.round(s.horizon * H)
  const c = s.colors
  for (let y = 0; y < H; y++) {
    const sky = y < hz
    const t = sky ? y / Math.max(1, hz) : (y - hz) / Math.max(1, H - hz)
    const col = sky ? mixC(c.skyTop, c.skyBottom, t) : mixC(c.groundTop, c.groundBottom, t)
    const dv = sky ? 0 : Math.round(70 + 140 * t)
    for (let x = 0; x < W; x++) put(x, y, col, dv)
  }
  // textura: nuvens no céu e um campo de pequenos motivos no chão (o tema miúdo e folhas) — chão liso no
  // esboço virava chão liso na arte
  {
    let seed = 12345
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    for (let k = 0; k < 14; k++) {
      const y0 = rnd() * hz * 0.85
      const x0 = rnd() * W
      const len = W * (0.1 + rnd() * 0.25)
      const th = Math.max(2, H * (0.008 + rnd() * 0.015))
      const col = mixC(mixC(c.skyTop, c.skyBottom, y0 / Math.max(1, hz)), c.moon, 0.18)
      for (let y = Math.round(y0); y < Math.round(y0 + th); y++) for (let x = Math.round(x0); x < Math.round(x0 + len); x++) put(x, y, col, 5)
    }
    // (só da metade do chão para baixo: logo abaixo do horizonte, chão limpo — senão o cenário "crescia" para
    // baixo, emendado nos motivos, e a base dele caía abaixo do horizonte)
    const g0 = hz + (H - hz) * 0.12
    const n = Math.round((W * (H - g0)) / 900)
    for (let k = 0; k < n; k++) {
      const y0 = g0 + rnd() * (H - g0)
      const x0 = rnd() * W
      // nada de motivos miúdos em volta do tema (a flor grande se misturava ao campo e sumia)
      if (s.subject.kind !== 'none' && Math.hypot(x0 - s.subject.x * W, y0 - s.subject.y * H) < s.subject.r * H * 1.35) continue
      const near = (y0 - hz) / Math.max(1, H - hz)
      const rr = Math.max(2, H * (0.006 + near * 0.022))
      const leaf = rnd() < 0.45
      // motivos miúdos do tema só quando ele é flor/planta; senão, folhagem e pedras (pontos na cor do tema
      // viravam um lago azul no tema do dragão)
      const col = leaf ? mixC(c.groundTop, [40, 90, 30], 0.5) : s.subject.kind === 'flower' ? mixC(c.subject, c.subjectDark, rnd() * 0.5) : mixC(c.groundTop, [110, 100, 80], 0.3 + rnd() * 0.4)
      for (let y = Math.round(y0 - rr); y <= Math.round(y0 + rr); y++)
        for (let x = Math.round(x0 - rr * 1.3); x <= Math.round(x0 + rr * 1.3); x++) if (((x - x0) / 1.3) ** 2 + (y - y0) ** 2 <= rr * rr && y > hz) put(x, y, col, Math.round(80 + 150 * near))
    }
  }
  // morros baixos e vegetação ao longo de todo o horizonte (a faixa da coronha é baixa: sem isso, só céu vazio
  // dos lados do cenário)
  {
    const amp = Math.max(4, hz * 0.22)
    const hill = mixC(c.groundTop, c.scene, 0.35)
    for (let x = 0; x < W; x++) {
      const h = amp * (0.45 + 0.3 * Math.sin(x / (W * 0.045)) + 0.25 * Math.sin(x / (W * 0.017) + 1.3))
      for (let y = Math.round(hz - h); y < hz; y++) put(x, y, hill, 90)
    }
  }
  if (s.moon) {
    // a lua do lado oposto ao tema, no alto
    const mx = Math.round((s.subject.x < 0.5 ? 0.82 : 0.18) * W)
    const my = Math.round(Math.max(0.08, s.horizon * 0.3) * H)
    const mr = Math.round(Math.min(0.09 * H, 0.05 * W))
    for (let y = my - mr; y <= my + mr; y++) for (let x = mx - mr; x <= mx + mr; x++) if (Math.hypot(x - mx, y - my) <= mr) put(x, y, c.moon, 10)
  }
  // cenário: torres (castelo, cidade) ou morros, de pé no horizonte
  const cx = s.scene.x * W
  const sw = s.scene.width * W
  const topY = Math.max(0, s.scene.top * H)
  const fillRect = (x0: number, x1: number, y0: number, y1: number, col: C3, dv: number) => {
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, Math.round(y1)); y++) for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, Math.round(x1)); x++) put(x, y, col, dv)
  }
  if (s.scene.kind === 'towers') {
    const towers: [number, number, number][] = [
      [-0.42, 0.13, 0.55],
      [-0.25, 0.17, 0.25],
      [-0.05, 0.2, 0],
      [0.18, 0.16, 0.3],
      [0.38, 0.12, 0.6]
    ]
    const span = Math.max(1, hz - topY)
    for (const [dx, w, drop] of towers) {
      const x0 = cx + dx * sw
      const x1 = x0 + w * sw
      const roof = topY + drop * span * 0.6
      const body = roof + Math.max(6, span * 0.12)
      fillRect(x0, x1, body, hz, c.scene, 120)
      // telhado pontudo
      for (let y = Math.round(roof); y < Math.round(body); y++) {
        const k = (y - roof) / Math.max(1, body - roof)
        const half = ((x1 - x0) / 2 + 4) * k
        fillRect((x0 + x1) / 2 - half, (x0 + x1) / 2 + half, y, y + 1, c.scene, 120)
      }
    }
    // muralha embaixo das torres
    fillRect(cx - sw * 0.48, cx + sw * 0.5, hz - span * 0.28, hz, c.scene, 120)
  } else {
    for (let x = Math.round(cx - sw * 0.6); x < Math.round(cx + sw * 0.6); x++) {
      const k = Math.cos(((x - cx) / (sw * 0.6)) * (Math.PI / 2))
      fillRect(x, x + 1, hz - (hz - topY) * 0.7 * k, hz, c.scene, 110)
    }
  }
  // tema principal: grande, na frente
  const sx = s.subject.x * W
  const sy = s.subject.y * H
  const r = s.subject.r * H
  const disc = (x0: number, y0: number, rr: number, col: C3, dv: number, edge?: C3) => {
    for (let y = Math.round(y0 - rr); y <= Math.round(y0 + rr); y++)
      for (let x = Math.round(x0 - rr); x <= Math.round(x0 + rr); x++) {
        const d = Math.hypot(x - x0, y - y0)
        if (d > rr) continue
        put(x, y, edge && d > rr - Math.max(3, rr * 0.06) ? edge : col, Math.round(Math.max(dv - 40, dv * (1 - 0.25 * (d / rr) ** 2))))
      }
  }
  if (s.subject.kind === 'flower') {
    // caule e folhas descendo até a borda de baixo
    for (let y = Math.round(sy); y < H; y++) fillRect(sx + (y - sy) * 0.08 - r * 0.06, sx + (y - sy) * 0.08 + r * 0.06, y, y + 1, c.stem, 200)
    disc(sx, sy, r, c.subjectDark, 230)
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3
      disc(sx + Math.cos(a) * r * 0.45, sy + Math.sin(a) * r * 0.45, r * 0.55, c.subject, 240, c.subjectDark)
    }
    disc(sx, sy, r * 0.3, c.subjectDark, 255, mixC(c.subjectDark, [0, 0, 0], 0.5))
  } else if (s.subject.kind === 'blob') {
    // criatura/figura: no esboço colorido só uma mancha suave na cor dela, mais larga que alta (uma bola
    // virava uma bola); a forma fica no guia de profundidade, bem perto
    const rw = r * 1.35
    for (let y = Math.round(sy - r); y <= Math.round(sy + r); y++)
      for (let x = Math.round(sx - rw); x <= Math.round(sx + rw); x++) {
        const d = Math.hypot((x - sx) / rw, (y - sy) / r)
        if (d > 1 || x < 0 || y < 0 || x >= W || y >= H) continue
        const q = (y * W + x) * 4
        const k = 0.55 * (1 - d * d)
        for (let ch = 0; ch < 3; ch++) color[q + ch] = Math.round(color[q + ch] * (1 - k) + c.subject[ch] * k)
        depth[q] = depth[q + 1] = depth[q + 2] = Math.max(depth[q], Math.round(170 + 85 * (1 - d * d)))
      }
  }
  // borrão leve: o esboço é só um guia, sem bordas duras
  const blur = (a: Uint8Array) => {
    const o = new Uint8Array(a)
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++)
        for (let k = 0; k < 3; k++) {
          const q = (y * W + x) * 4 + k
          o[q] = (a[q] * 4 + a[q - 4] + a[q + 4] + a[q - W * 4] + a[q + W * 4]) >> 3
        }
    return o
  }
  return { color: { width: W, height: H, data: blur(color) }, depth: { width: W, height: H, data: blur(depth) } }
}
