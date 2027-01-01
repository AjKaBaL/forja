// Memória de design da criação automática — só DADOS (guardados no banco do app), nunca código:
// o que a pessoa aprovou ou recusou (visual, segundo visual, paleta) e um ponto de partida com as
// combinações de cor de skins lançadas no jogo. A criação usa isso para gerar várias versões,
// dar nota a cada uma e escolher a melhor. Funções puras: testadas no Node.

import { lum, type Rgba } from './imaging/analysis'

export interface DesignVariant {
  kind: string
  /** Visual das peças de baixo (carregador, empunhadura); null = o mesmo da arma. */
  secondary: string | null
  palette: string[]
  seed: number
}

export interface DesignMemory {
  v: 1
  kinds: Record<string, { liked: number; disliked: number }>
  /** Paletas aprovadas (as mais recentes primeiro). */
  liked: { colors: string[]; kind: string; at: string }[]
  disliked: { colors: string[]; kind: string; at: string }[]
}

export const emptyMemory = (): DesignMemory => ({
  v: 1,
  kinds: {},
  liked: [],
  disliked: []
})

/** Combinações de cor de skins lançadas no jogo (ponto de partida; não copia nenhuma arte). */
export const RELEASED_PALETTES: {
  name: string
  colors: string[]
  themes: string[]
}[] = [
  {
    name: 'Azul-marinho e dourado',
    colors: ['#1b2f7a', '#e2a93b', '#f1e6c8'],
    themes: ['Mitológica', 'Medieval', 'Artística', 'Oriental']
  },
  {
    name: 'Verde-limão e grafite',
    colors: ['#b8d62a', '#22262e', '#e04a3a'],
    themes: ['Cyberpunk', 'Futurista', 'Tecnológica']
  },
  {
    name: 'Vermelho e preto',
    colors: ['#b3261e', '#141414', '#d9a441'],
    themes: ['Militar', 'Industrial', 'Minimalista']
  },
  {
    name: 'Verde neon e cinza',
    colors: ['#3ee05a', '#3a3d42', '#f2f2f2'],
    themes: ['Cyberpunk', 'Ficção científica', 'Biomecânica']
  },
  {
    name: 'Laranja e carvão',
    colors: ['#e0631f', '#26201c', '#f7c548'],
    themes: ['Militar', 'Natureza', 'Mitológica']
  },
  {
    name: 'Azul e prata',
    colors: ['#2a5bd7', '#c9ccd3', '#10131a'],
    themes: ['Futurista', 'Tecnológica', 'Espacial']
  },
  {
    name: 'Marfim, vermelho e ouro',
    colors: ['#efe3cf', '#b8322a', '#c99a3b'],
    themes: ['Oriental', 'Artística', 'Medieval']
  },
  {
    name: 'Roxo e ciano',
    colors: ['#5b2bb5', '#2fd3e0', '#f2f2f2'],
    themes: ['Espacial', 'Cyberpunk', 'Abstrata']
  },
  {
    name: 'Verde-oliva e areia',
    colors: ['#5a6b32', '#d8c79a', '#2a2a22'],
    themes: ['Militar', 'Natureza']
  }
]

/** Peso de cada visual: mais aprovado = mais chance; recusado = menos (nunca zero). */
export function kindWeight(mem: DesignMemory, kind: string): number {
  const k = mem.kinds[kind]
  if (!k) return 1
  return Math.max(0.15, (k.liked + 1) / (k.disliked + 1))
}

/** true = gostei, false = não gostei, 'meio' = mais ou menos (meio ponto de cada lado: quase neutro). */
export type Feedback = boolean | 'meio'

export function recordFeedback(mem: DesignMemory, v: DesignVariant, answer: Feedback): DesignMemory {
  const next: DesignMemory = JSON.parse(JSON.stringify(mem))
  for (const k of [v.kind, v.secondary].filter((x): x is string => !!x)) {
    const e = (next.kinds[k] ??= { liked: 0, disliked: 0 })
    if (answer === 'meio') {
      e.liked += 0.5
      e.disliked += 0.5
    } else if (answer) e.liked++
    else e.disliked++
  }
  // "mais ou menos" não marca a paleta como preferida nem como evitada
  if (answer === 'meio') return next
  const liked = answer
  const entry = {
    colors: v.palette.slice(0, 5),
    kind: v.kind,
    at: new Date().toISOString()
  }
  if (liked) next.liked = [entry, ...next.liked].slice(0, 40)
  else next.disliked = [entry, ...next.disliked].slice(0, 40)
  return next
}

/** Valida o que veio do banco (dados antigos ou corrompidos viram memória vazia). */
export function parseMemory(raw: unknown): DesignMemory {
  const m = raw as Partial<DesignMemory> | null
  if (!m || m.v !== 1 || typeof m.kinds !== 'object' || !Array.isArray(m.liked) || !Array.isArray(m.disliked)) return emptyMemory()
  const okColors = (c: unknown) => Array.isArray(c) && c.every((x) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x))
  return {
    v: 1,
    kinds: Object.fromEntries(Object.entries(m.kinds ?? {}).filter(([, e]) => e && typeof e.liked === 'number' && typeof e.disliked === 'number')),
    liked: m.liked.filter((e) => okColors(e?.colors)).slice(0, 40),
    disliked: m.disliked.filter((e) => okColors(e?.colors)).slice(0, 40)
  }
}

/**
 * Paletas candidatas: a da pessoa (se escolheu), as do conceito da IA, as que ela aprovou e as de
 * skins lançadas que combinam com o tema. Sem repetidas.
 */
export function candidatePalettes(user: string[], concept: string[][], mem: DesignMemory, themes: string[]): string[][] {
  if (user.length) return [user]
  const out: string[][] = []
  const add = (p: string[]) => {
    if (p.length < 2) return
    const key = p.slice(0, 3).join(',').toLowerCase()
    if (!out.some((o) => o.slice(0, 3).join(',').toLowerCase() === key)) out.push(p)
  }
  concept.forEach(add)
  // o tema manda: com as paletas do conceito em mãos, só elas concorrem (antes uma paleta dourada
  // aprovada noutra skin ganhava pela nota de contraste e o "conto de fadas" pastel saía amarelo)
  if (out.length) return out.slice(0, 6)
  mem.liked.slice(0, 3).forEach((e) => add(e.colors))
  RELEASED_PALETTES.filter((r) => r.themes.some((t) => themes.includes(t))).forEach((r) => add(r.colors))
  if (out.length < 3) RELEASED_PALETTES.forEach((r) => add(r.colors))
  return out.slice(0, 6)
}

/**
 * Nota estética de um desenho (0–100), pelo que as skins lançadas têm em comum: 2 a 4 matizes
 * marcantes (nem monocromático nem arco-íris), contraste de verdade e detalhe na medida.
 */
export function designScore(img: Rgba): {
  score: number
  hues: number
  contrast: number
  detail: number
} {
  const step = Math.max(1, Math.floor(img.width / 160))
  const bins = new Array(12).fill(0)
  let n = 0
  let sum = 0
  let sum2 = 0
  let grad = 0
  let gn = 0
  const d = img.data
  const L = (x: number, y: number) => {
    const o = (y * img.width + x) * 4
    return lum(d[o], d[o + 1], d[o + 2])
  }
  for (let y = 0; y < img.height; y += step)
    for (let x = 0; x < img.width; x += step) {
      const o = (y * img.width + x) * 4
      if (d[o + 3] < 128) continue
      const r = d[o] / 255
      const g = d[o + 1] / 255
      const b = d[o + 2] / 255
      const mx = Math.max(r, g, b)
      const mn = Math.min(r, g, b)
      const l = lum(d[o], d[o + 1], d[o + 2])
      n++
      sum += l
      sum2 += l * l
      if (mx - mn > 0.18 && mx > 0.15) {
        const h = mx === r ? ((g - b) / (mx - mn) + 6) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4
        bins[Math.floor((h / 6) * 12) % 12]++
      }
      if (x + step < img.width && y + step < img.height) {
        grad += Math.abs(L(x + step, y) - l) + Math.abs(L(x, y + step) - l)
        gn++
      }
    }
  if (!n) return { score: 0, hues: 0, contrast: 0, detail: 0 }
  const hues = bins.filter((c) => c / n > 0.03).length
  const mean = sum / n
  const contrast = Math.sqrt(Math.max(0, sum2 / n - mean * mean))
  const detail = gn ? grad / gn : 0
  const band = (v: number, lo: number, hi: number, soft: number) => (v < lo ? Math.max(0, 1 - (lo - v) / soft) : v > hi ? Math.max(0, 1 - (v - hi) / soft) : 1)
  const sHue = hues === 0 ? 0.2 : hues === 1 ? 0.55 : hues <= 4 ? 1 : hues <= 6 ? 0.7 : 0.45
  const score = Math.round(100 * (0.4 * sHue + 0.35 * band(contrast, 0.16, 0.32, 0.12) + 0.25 * band(detail, 0.03, 0.14, 0.08)))
  return { score, hues, contrast, detail }
}
