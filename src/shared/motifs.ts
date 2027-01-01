// Ilustrações por tema desenhadas pela própria Forja (vetor, sem IA e sem internet): dragão, onda,
// caveira, chamas, circuito, planeta, engrenagens, flores, olho, escudo com espadas, folhas e raio.
// Cada uma tem preenchimento, contorno escuro e destaques, nas cores da paleta, e vai no painel
// principal da arma. Quando há IA de imagem, a Forja pode pedir um emblema do tema no lugar.
// Funções puras (sem DOM): testadas no Node.

import { Canvas, contrastPalette, rng } from './livery'
import type { Rgba } from './imaging/analysis'

type P = [number, number]
type C3 = [number, number, number]

export type MotifKind = 'dragao' | 'onda' | 'caveira' | 'chamas' | 'circuito' | 'planeta' | 'engrenagem' | 'sakura' | 'olho' | 'escudo' | 'folhas' | 'raio'

export const MOTIF_LABELS: Record<MotifKind, string> = {
  dragao: 'Dragão',
  onda: 'Grande onda',
  caveira: 'Caveira',
  chamas: 'Chamas',
  circuito: 'Circuito',
  planeta: 'Planeta com anel',
  engrenagem: 'Engrenagens',
  sakura: 'Flores de cerejeira',
  olho: 'Olho',
  escudo: 'Escudo e espadas',
  folhas: 'Folhas',
  raio: 'Raio'
}

const BY_THEME: Record<string, MotifKind[]> = {
  Futurista: ['circuito', 'raio'],
  Cyberpunk: ['circuito', 'olho', 'raio'],
  Tecnológica: ['circuito', 'engrenagem'],
  Militar: ['caveira', 'escudo'],
  Oriental: ['dragao', 'onda', 'sakura'],
  Mitológica: ['dragao', 'olho'],
  Medieval: ['escudo', 'caveira'],
  Minimalista: ['raio', 'planeta'],
  Abstrata: ['olho', 'onda'],
  Industrial: ['engrenagem'],
  Biomecânica: ['engrenagem', 'caveira'],
  Espacial: ['planeta'],
  Natureza: ['folhas', 'sakura', 'onda'],
  'Ficção científica': ['planeta', 'circuito'],
  Artística: ['olho', 'sakura']
}

const KEYWORDS: [RegExp, MotifKind][] = [
  [/drag[aã]o|dragon|serpente|serpent|drag[oó]n|дракон|зме[йяи]|龙|용(?![가-힣])|용[이을의과]|드래곤/i, 'dragao'],
  [/onda|wave|mar\b|oceano|ocean|água|agua|\bolas?\b|океан|волн|море|浪|海|파도|바다/i, 'onda'],
  [/caveira|skull|morte|esqueleto|death|calavera|muerte|cráneo|череп|скелет|смерт|骷髅|死神|해골|죽음/i, 'caveira'],
  [/fogo|chama|fire|flame|inferno|lava|fuego|llama|огон|огн|пламя|пламен|лава|火|焰|불꽃|화염|용암/i, 'chamas'],
  [/circuito|circuit|chip|digital|tech|neon|неон|схем|цифров|техно|电路|霓虹|数码|회로|네온|디지털/i, 'circuito'],
  [/planeta|planet|espa[cç]o|space|gal[aá]xia|cosmo|estrela|espacio|estrella|планет|космос|галакт|звезд|звёзд|行星|星|宇宙|太空|행성|우주|별(?![가-힣])/i, 'planeta'],
  [/engrenagem|gear|mec[aâ]nic|steampunk|m[aá]quina|engranaj|máquina|шестер|механи|машин|стимпанк|齿轮|机械|톱니|기계|스팀펑크/i, 'engrenagem'],
  [/flor|sakura|cerejeira|blossom|p[eé]tala|cerezo|цвет(ок|ы|ущ)|сакур|лепест|花|樱|꽃|벚꽃/i, 'sakura'],
  [/olho|eye|vis[aã]o|\bojos?\b|глаз|眼|눈(?![가-힣])|눈동자/i, 'olho'],
  [/escudo|espada|cavaleiro|knight|sword|shield|guerreiro|guerrero|caballero|щит|меч|рыцар|воин|盾|剑|骑士|방패|검(?![가-힣])|기사/i, 'escudo'],
  [/folha|leaf|floresta|forest|selva|jungle|planta|\bhojas?\b|bosque|лист|лес(?![а-я])|джунгл|叶|森林|丛林|나뭇잎|숲|정글/i, 'folhas'],
  [/raio|lightning|el[eé]tric|tempestade|storm|trov[aã]o|\brayos?\b|relámpago|tormenta|молни|гроз|электр|闪电|雷|번개|폭풍|전기/i, 'raio']
]

/** Ilustração citada num texto (ex.: "um dragão aqui"), ou null. */
export function motifFromText(text: string): MotifKind | null {
  for (const [re, k] of KEYWORDS) if (re.test(text)) return k
  return null
}

/** Ilustração que combina com os temas e a ideia descrita (a ideia tem prioridade). */
export function motifForThemes(themes: string[], idea: string, seed: number): MotifKind {
  for (const [re, k] of KEYWORDS) if (re.test(idea)) return k
  const opts = themes.flatMap((t) => BY_THEME[t] ?? [])
  const all = opts.length ? opts : (Object.keys(MOTIF_LABELS) as MotifKind[])
  return all[Math.abs(seed) % all.length]
}

// ---------------- geometria ----------------

const bez = (a: P, b: P, c: P, d: P, n = 24): P[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    const u = 1 - t
    return [u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0], u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1]]
  })
const circle = (cx: number, cy: number, r: number, n = 40, ry = r, rot = 0): P[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2
    const x = Math.cos(a) * r
    const y = Math.sin(a) * ry
    return [cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]
  })
/** Fita ao longo de uma linha central com largura variável (w(t), t 0–1). */
function ribbon(center: P[], w: (t: number) => number): { poly: P[]; left: P[]; right: P[] } {
  const left: P[] = []
  const right: P[] = []
  for (let i = 0; i < center.length; i++) {
    const a = center[Math.max(0, i - 1)]
    const b = center[Math.min(center.length - 1, i + 1)]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len = Math.hypot(dx, dy) || 1
    const nx = -dy / len
    const ny = dx / len
    const h = w(i / (center.length - 1)) / 2
    left.push([center[i][0] + nx * h, center[i][1] + ny * h])
    right.push([center[i][0] - nx * h, center[i][1] - ny * h])
  }
  return { poly: [...left, ...right.reverse()], left, right: right.reverse() }
}
const light = (c: C3, t = 0.55): C3 => [c[0] + (255 - c[0]) * t, c[1] + (255 - c[1]) * t, c[2] + (255 - c[2]) * t]

interface Pen {
  fill(pts: P[], c: C3, a?: number): void
  edge(pts: P[], w: number, c: C3): void
  path(pts: P[], w: number, c: C3, a?: number): void
}

/** Desenha a ilustração num quadrado centrado em (cu, cv) com lado `size` (fração da altura do desenho). */
export type MotifColors = { ink: C3; base: C3; second: C3; accent: C3 }

export function drawMotif(cv: Canvas, kind: MotifKind, palette: string[], seed: number, cu: number, cvv: number, size: number, mirror = false, colors?: MotifColors): void {
  const su = (size * cv.height) / cv.width
  const sv = size
  const map = (p: P): P => [cu + ((mirror ? 1 - p[0] : p[0]) - 0.5) * su, cvv + (p[1] - 0.5) * sv]
  const pen: Pen = {
    fill: (pts, c, a = 1) => cv.poly(pts.map(map), c, a),
    edge: (pts, w, c) => cv.outline(pts.map(map), w * sv, c),
    path: (pts, w, c, a = 1) => cv.stroke(pts.map(map), w * sv, c, a)
  }
  const pal = colors ?? contrastPalette(palette)
  const r = rng(seed * 31 + 7)
  const ink = pal.ink
  const lw = 0.022
  const D: Record<MotifKind, () => void> = {
    dragao: () => {
      const body = bez([0.06, 0.78], [0.3, 0.2], [0.55, 1.05], [0.86, 0.34], 60)
      const rib = ribbon(body, (t) => 0.03 + 0.13 * Math.sin(Math.PI * Math.min(1, t * 1.1)) + (t > 0.9 ? 0.06 : 0))
      // espinhos nas costas
      for (let i = 4; i < rib.right.length - 6; i += 4) {
        const a = rib.right[i]
        const b = rib.right[i + 2]
        const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        const c = body[i + 1]
        const tip: P = [m[0] + (m[0] - c[0]) * 1.6, m[1] + (m[1] - c[1]) * 1.6]
        pen.fill([a, tip, b], pal.accent)
        pen.edge([a, tip, b], lw * 0.5, ink)
      }
      pen.fill(rib.poly, pal.second)
      const belly = ribbon(body, (t) => (0.03 + 0.13 * Math.sin(Math.PI * Math.min(1, t * 1.1))) * 0.35)
      pen.fill(belly.poly, light(pal.accent, 0.25))
      for (let i = 3; i < body.length - 4; i += 3) pen.path([belly.left[i], belly.right[i]], lw * 0.35, ink)
      pen.edge(rib.poly, lw * 0.7, ink)
      // cabeça
      const h = body[body.length - 1]
      const head: P[] = [[h[0] - 0.07, h[1] - 0.05], [h[0] + 0.03, h[1] - 0.09], [h[0] + 0.13, h[1] - 0.05], [h[0] + 0.15, h[1] + 0.01], [h[0] + 0.06, h[1] + 0.02], [h[0] + 0.12, h[1] + 0.06], [h[0] + 0.02, h[1] + 0.07], [h[0] - 0.06, h[1] + 0.05]]
      pen.fill(head, pal.second)
      pen.edge(head, lw * 0.7, ink)
      pen.path([[h[0] - 0.02, h[1] - 0.07], [h[0] - 0.12, h[1] - 0.2], [h[0] - 0.06, h[1] - 0.15]], lw * 0.8, pal.accent)
      pen.path([[h[0] + 0.02, h[1] - 0.08], [h[0] - 0.04, h[1] - 0.22]], lw * 0.8, pal.accent)
      pen.fill(circle(h[0] + 0.05, h[1] - 0.035, 0.018, 16), pal.accent)
      pen.fill(circle(h[0] + 0.05, h[1] - 0.035, 0.007, 10), ink)
      // bigode
      pen.path(bez([h[0] + 0.12, h[1] + 0.0], [h[0] + 0.2, h[1] + 0.02], [h[0] + 0.12, h[1] + 0.16], [h[0] + 0.22, h[1] + 0.2], 16), lw * 0.4, pal.accent)
      // garras
      for (const t of [0.3, 0.6]) {
        const p = body[Math.floor(t * (body.length - 1))]
        pen.path([p, [p[0] + 0.03, p[1] + 0.09], [p[0] + 0.07, p[1] + 0.1]], lw * 0.6, ink)
      }
    },
    onda: () => {
      pen.fill(circle(0.72, 0.3, 0.13, 40), pal.accent)
      pen.edge(circle(0.72, 0.3, 0.13, 40), lw * 0.5, ink)
      const crest = [...bez([0.0, 0.95], [0.1, 0.4], [0.45, 0.1], [0.62, 0.32], 30), ...bez([0.62, 0.32], [0.7, 0.45], [0.58, 0.55], [0.5, 0.45], 14)]
      const shape: P[] = [...crest, [0.42, 0.55], [0.55, 0.75], [1, 0.82], [1, 1], [0, 1]]
      pen.fill(shape, pal.second)
      // faixas internas da onda
      for (let k = 1; k <= 3; k++) {
        const off = k * 0.07
        pen.path(bez([0.05 + off, 0.98], [0.15 + off, 0.5 + off * 0.5], [0.4, 0.22 + off], [0.55, 0.38 + off * 0.6], 20), lw * 0.45, light(pal.second, 0.35))
      }
      pen.edge(shape, lw * 0.7, ink)
      // espuma em garras
      for (let i = 6; i < 30; i += 3) {
        const p = crest[i]
        const q = crest[i + 1]
        const tip: P = [p[0] + 0.02 + r() * 0.03, p[1] - 0.05 - r() * 0.04]
        pen.fill([p, tip, q], light(pal.accent, 0.7))
        pen.edge([p, tip, q], lw * 0.3, ink)
      }
    },
    caveira: () => {
      const bone = light(pal.accent, 0.65)
      const skull: P[] = [...bez([0.5, 0.12], [0.85, 0.12], [0.86, 0.5], [0.74, 0.62], 20), [0.68, 0.86], [0.32, 0.86], ...bez([0.26, 0.62], [0.14, 0.5], [0.15, 0.12], [0.5, 0.12], 20)]
      pen.fill(skull, bone)
      pen.fill(circle(0.37, 0.48, 0.09, 24), ink)
      pen.fill(circle(0.63, 0.48, 0.09, 24), ink)
      pen.fill(circle(0.37, 0.48, 0.025, 12), pal.accent)
      pen.fill(circle(0.63, 0.48, 0.025, 12), pal.accent)
      pen.fill([[0.5, 0.58], [0.45, 0.68], [0.55, 0.68]], ink)
      for (let i = 0; i < 5; i++) pen.path([[0.36 + i * 0.07, 0.74], [0.36 + i * 0.07, 0.86]], lw * 0.4, ink)
      pen.path([[0.3, 0.74], [0.7, 0.74]], lw * 0.4, ink)
      pen.path([[0.58, 0.14], [0.55, 0.24], [0.6, 0.3], [0.56, 0.36]], lw * 0.4, ink)
      pen.edge(skull, lw * 0.8, ink)
      // ossos cruzados
      for (const [a, b] of [[[0.1, 0.95], [0.9, 0.7]], [[0.1, 0.7], [0.9, 0.95]]] as [P, P][]) {
        pen.path([a, b], 0.06, ink)
        pen.path([a, b], 0.04, bone)
      }
    },
    chamas: () => {
      const tongues = 5
      for (const [scale, col] of [[1, pal.second], [0.72, pal.accent], [0.42, light(pal.accent, 0.6)]] as [number, C3][]) {
        for (let i = 0; i < tongues; i++) {
          const x = 0.15 + (i / (tongues - 1)) * 0.7
          const hgt = (0.45 + ((i * 37) % 5) * 0.08) * scale
          const w = 0.11 * scale + 0.02
          const lean = (i - 2) * 0.03
          const pts = [...bez([x - w, 0.92], [x - w, 0.92 - hgt * 0.5], [x + lean - w * 0.2, 0.92 - hgt * 0.8], [x + lean + 0.03, 0.92 - hgt], 14), ...bez([x + lean + 0.03, 0.92 - hgt], [x + lean + w * 0.3, 0.92 - hgt * 0.6], [x + w, 0.92 - hgt * 0.4], [x + w, 0.92], 14)]
          pen.fill(pts, col)
          if (scale === 1) pen.edge(pts, lw * 0.6, ink)
        }
      }
    },
    circuito: () => {
      const chip: P[] = [[0.38, 0.38], [0.62, 0.38], [0.62, 0.62], [0.38, 0.62]]
      for (let i = 0; i < 9; i++) {
        const y = 0.12 + i * 0.095
        const side = i % 2 ? 1 : 0
        const x0 = side ? 0.95 : 0.05
        const bend = side ? 0.75 - r() * 0.1 : 0.25 + r() * 0.1
        const target: P = [side ? 0.62 : 0.38, Math.min(0.6, Math.max(0.4, y))]
        const pts: P[] = [[x0, y], [bend, y], [bend + (side ? -1 : 1) * Math.abs(target[1] - y), target[1]], target]
        pen.path(pts, lw * 0.9, ink)
        pen.path(pts, lw * 0.45, pal.accent)
        pen.fill(circle(x0, y, 0.025, 14), ink)
        pen.fill(circle(x0, y, 0.014, 12), light(pal.accent, 0.4))
      }
      pen.fill(chip, pal.second)
      pen.edge(chip, lw * 0.7, ink)
      pen.fill([[0.44, 0.44], [0.56, 0.44], [0.56, 0.56], [0.44, 0.56]], pal.accent)
      for (let k = 0; k < 4; k++) pen.path([[0.41 + k * 0.06, 0.38], [0.41 + k * 0.06, 0.32]], lw * 0.5, ink)
    },
    planeta: () => {
      for (let i = 0; i < 9; i++) {
        const x = r()
        const y = r()
        const s = 0.015 + r() * 0.02
        pen.fill([[x, y - s * 2], [x + s * 0.5, y - s * 0.5], [x + s * 2, y], [x + s * 0.5, y + s * 0.5], [x, y + s * 2], [x - s * 0.5, y + s * 0.5], [x - s * 2, y], [x - s * 0.5, y - s * 0.5]], light(pal.accent, 0.6))
      }
      const ring = circle(0.5, 0.52, 0.46, 60, 0.12, -0.35)
      const back = ring.filter((p) => p[1] < 0.52 - (p[0] - 0.5) * Math.tan(0.35))
      pen.path(back, 0.035, pal.accent)
      pen.fill(circle(0.5, 0.5, 0.27, 50), pal.second)
      for (let k = -2; k <= 2; k++) pen.path(circle(0.5, 0.5 + k * 0.08, Math.sqrt(Math.max(0, 0.27 ** 2 - (k * 0.08) ** 2)), 30, 0.012).slice(0, 16), lw * 0.4, light(pal.second, 0.3))
      pen.edge(circle(0.5, 0.5, 0.27, 50), lw * 0.7, ink)
      const front = ring.filter((p) => p[1] >= 0.52 - (p[0] - 0.5) * Math.tan(0.35))
      pen.path(front, 0.05, ink)
      pen.path(front, 0.035, pal.accent)
    },
    engrenagem: () => {
      const gear = (cx: number, cy: number, R: number, teeth: number, col: C3) => {
        const pts: P[] = []
        for (let i = 0; i < teeth * 4; i++) {
          const a = (i / (teeth * 4)) * Math.PI * 2
          const rr = i % 4 < 2 ? R : R * 0.8
          pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr])
        }
        pen.fill(pts, col)
        pen.edge(pts, lw * 0.6, ink)
        pen.fill(circle(cx, cy, R * 0.35, 24), ink)
        pen.edge(circle(cx, cy, R * 0.6, 30), lw * 0.4, ink)
      }
      gear(0.38, 0.42, 0.3, 10, pal.second)
      gear(0.72, 0.7, 0.2, 8, pal.accent)
      gear(0.78, 0.26, 0.13, 7, light(pal.second, 0.3))
    },
    sakura: () => {
      pen.path(bez([0.0, 0.9], [0.3, 0.75], [0.5, 0.5], [0.95, 0.2], 30), 0.035, ink)
      pen.path(bez([0.4, 0.62], [0.45, 0.45], [0.35, 0.3], [0.3, 0.2], 20), 0.022, ink)
      const flower = (cx: number, cy: number, s: number, rot: number) => {
        for (let k = 0; k < 5; k++) {
          const a = rot + (k / 5) * Math.PI * 2
          const petal = circle(cx + Math.cos(a) * s * 0.55, cy + Math.sin(a) * s * 0.55, s * 0.5, 20, s * 0.32, a)
          pen.fill(petal, light(pal.accent, 0.45))
          pen.edge(petal, lw * 0.35, ink)
        }
        pen.fill(circle(cx, cy, s * 0.22, 14), pal.second)
      }
      flower(0.62, 0.38, 0.17, 0.3)
      flower(0.32, 0.22, 0.12, 1)
      flower(0.82, 0.18, 0.1, 0.6)
      flower(0.18, 0.78, 0.11, 2)
      for (let i = 0; i < 6; i++) {
        const x = 0.1 + r() * 0.85
        const y = 0.45 + r() * 0.5
        pen.fill(circle(x, y, 0.025, 12, 0.014, r() * 3), light(pal.accent, 0.45))
      }
    },
    olho: () => {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2
        pen.path([[0.5 + Math.cos(a) * 0.36, 0.5 + Math.sin(a) * 0.3], [0.5 + Math.cos(a) * 0.48, 0.5 + Math.sin(a) * 0.42]], lw * (i % 2 ? 0.6 : 1.1), pal.accent)
      }
      const eye = [...bez([0.1, 0.5], [0.3, 0.22], [0.7, 0.22], [0.9, 0.5], 24), ...bez([0.9, 0.5], [0.7, 0.78], [0.3, 0.78], [0.1, 0.5], 24)]
      pen.fill(eye, light(pal.accent, 0.75))
      pen.fill(circle(0.5, 0.5, 0.17, 36), pal.second)
      pen.edge(circle(0.5, 0.5, 0.17, 36), lw * 0.4, ink)
      pen.fill(circle(0.5, 0.5, 0.07, 24), ink)
      pen.fill(circle(0.46, 0.45, 0.025, 12), [250, 250, 250])
      pen.edge(eye, lw * 0.9, ink)
    },
    escudo: () => {
      for (const [a, b] of [[[0.12, 0.08], [0.88, 0.92]], [[0.88, 0.08], [0.12, 0.92]]] as [P, P][]) {
        pen.path([a, b], 0.05, ink)
        pen.path([a, b], 0.03, light(pal.accent, 0.6))
        const g: P = [a[0] + (b[0] - a[0]) * 0.8, a[1] + (b[1] - a[1]) * 0.8]
        pen.path([[g[0] - 0.07, g[1] + (a[0] < b[0] ? 0.07 : -0.07)], [g[0] + 0.07, g[1] - (a[0] < b[0] ? 0.07 : -0.07)]], 0.04, pal.accent)
      }
      const shield: P[] = [[0.25, 0.18], [0.75, 0.18], ...bez([0.75, 0.18], [0.76, 0.55], [0.65, 0.75], [0.5, 0.88], 16), ...bez([0.5, 0.88], [0.35, 0.75], [0.24, 0.55], [0.25, 0.18], 16)]
      pen.fill(shield, pal.second)
      pen.fill([[0.5, 0.18], [0.75, 0.18], ...bez([0.75, 0.18], [0.76, 0.55], [0.65, 0.75], [0.5, 0.88], 16)], pal.accent, 0.5)
      pen.fill([[0.32, 0.42], [0.5, 0.55], [0.68, 0.42], [0.68, 0.5], [0.5, 0.63], [0.32, 0.5]], ink)
      pen.edge(shield, lw * 0.8, ink)
    },
    folhas: () => {
      const vine = bez([0.02, 0.85], [0.35, 0.95], [0.55, 0.2], [0.98, 0.25], 40)
      pen.path(vine, 0.025, ink)
      for (let i = 4; i < vine.length - 2; i += 5) {
        const p = vine[i]
        const side = (i / 5) % 2 ? 1 : -1
        const len = 0.17 + r() * 0.06
        const tip: P = [p[0] + 0.04, p[1] + side * len]
        const leaf = [...bez(p, [p[0] + 0.12, p[1] + side * len * 0.3], [tip[0] + 0.06, tip[1] - side * len * 0.2], tip, 12), ...bez(tip, [tip[0] - 0.08, tip[1] - side * len * 0.3], [p[0] - 0.06, p[1] + side * len * 0.5], p, 12)]
        pen.fill(leaf, i % 2 ? pal.second : pal.accent)
        pen.path([p, tip], lw * 0.35, ink)
        pen.edge(leaf, lw * 0.5, ink)
      }
    },
    raio: () => {
      const bolt: P[] = [[0.58, 0.04], [0.28, 0.52], [0.47, 0.52], [0.36, 0.96], [0.74, 0.4], [0.54, 0.4], [0.7, 0.04]]
      for (let k = 0; k < 3; k++) pen.path([[0.15 + k * 0.08, 0.2 + k * 0.25], [0.05 + k * 0.08, 0.3 + k * 0.25]], lw * 0.8, pal.accent)
      pen.fill(bolt.map(([x, y]) => [x + 0.025, y + 0.02] as P), ink)
      pen.fill(bolt, pal.accent)
      pen.fill([[0.58, 0.08], [0.36, 0.48], [0.44, 0.48]], light(pal.accent, 0.6))
      pen.edge(bolt, lw * 0.8, ink)
    }
  }
  D[kind]()
}

/**
 * Tira o fundo claro de uma ilustração da IA pedida "em fundo branco": o que é quase branco e está
 * ligado à borda vira transparente (preenchimento a partir das bordas). Também apara a borda.
 */
export function cutWhiteBackground(img: Rgba, tolerance = 42): Rgba {
  const { width: w, height: h } = img
  const out = new Uint8Array(img.data)
  const near = (i: number) => 255 * 3 - (img.data[i * 4] + img.data[i * 4 + 1] + img.data[i * 4 + 2]) < tolerance * 3
  const seen = new Uint8Array(w * h)
  const stack: number[] = []
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x)
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1)
  while (stack.length) {
    const i = stack.pop()!
    if (seen[i] || !near(i)) continue
    seen[i] = 1
    out[i * 4 + 3] = 0
    const x = i % w
    const y = (i / w) | 0
    if (x > 0) stack.push(i - 1)
    if (x < w - 1) stack.push(i + 1)
    if (y > 0) stack.push(i - w)
    if (y < h - 1) stack.push(i + w)
  }
  // borda suave: pixels opacos vizinhos do fundo ficam meio transparentes
  for (let i = 0; i < w * h; i++) {
    if (!out[i * 4 + 3]) continue
    const x = i % w
    const y = (i / w) | 0
    let n = 0
    for (const j of [x > 0 ? i - 1 : i, x < w - 1 ? i + 1 : i, y > 0 ? i - w : i, y < h - 1 ? i + w : i]) if (!out[j * 4 + 3]) n++
    if (n) out[i * 4 + 3] = 140
  }
  return { width: w, height: h, data: out }
}

/** Quanto da imagem ficou opaco (para saber se a IA devolveu um emblema ou um fundo cheio). */
export function opaqueFraction(img: Rgba): number {
  let n = 0
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] > 128) n++
  return n / (img.width * img.height)
}

/** Fundo de emblema: disco escuro com aro duplo (destaque + contorno), no lugar da ilustração. */
export function badge(cv: Canvas, palette: string[], cu: number, cvv: number, size: number, colors?: MotifColors, rays = false): void {
  const pal = colors ?? contrastPalette(palette)
  const su = (size * cv.height) / cv.width
  const ring = (r: number): P[] => circle(0, 0, r, 64).map(([x, y]) => [cu + x * su, cvv + y * size] as P)
  if (rays) {
    // raios de sol em volta do emblema principal (como nas skins ilustradas do jogo)
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * Math.PI * 2
      const r1 = k % 2 ? 0.62 : 0.78
      cv.line([cu + Math.cos(a) * 0.52 * su, cvv + Math.sin(a) * 0.52 * size], [cu + Math.cos(a) * r1 * su, cvv + Math.sin(a) * r1 * size], 0.012 * size * (k % 2 ? 1 : 1.8), pal.accent, 0.9)
    }
  }
  cv.poly(ring(0.5), pal.ink)
  cv.poly(ring(0.47), pal.accent)
  cv.poly(ring(0.43), pal.ink)
  cv.poly(ring(0.41), [pal.ink[0] * 0.6 + pal.base[0] * 0.4, pal.ink[1] * 0.6 + pal.base[1] * 0.4, pal.ink[2] * 0.6 + pal.base[2] * 0.4])
}
