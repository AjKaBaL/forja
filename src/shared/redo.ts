// "Refazer o local selecionado": entende o pedido escrito (nos seis idiomas da Forja) e decide o que a Forja faz
// só dentro da seleção — outra ilustração, outro grafismo, outra cor, mais claro/escuro — e, quando
// o pedido não é nada disso, encaminha para a IA de imagem. Funções puras: testadas no Node.

import type { ModelBody } from './model/glb'
import { projectionFrame, type LiveryKind } from './livery'
import { motifFromText, type MotifKind } from './motifs'

export interface RedoPlan {
  motif: MotifKind | null
  graphic: LiveryKind | 'qualquer' | null
  color: [number, number, number] | null
  light: -1 | 0 | 1
  /** "Melhorar", "arrumar", "emendar"…: refaz a área no mesmo desenho, com os lados e o topo se encontrando e a tinta mesclada. */
  improve: boolean
  /** Nada que a Forja saiba fazer sozinha: pedir à IA de imagem. */
  ai: boolean
}

const COLORS: [RegExp, [number, number, number]][] = [
  [/vermelh|red\b|\brojos?\b|\brojas?\b|красн|红|빨강|빨간|붉은/i, [214, 40, 40]],
  [/laranja|orange|naranja|оранж|橙|주황/i, [240, 120, 30]],
  [/amarel|yellow|amarill|ж[её]лт|黄|노랑|노란/i, [245, 200, 40]],
  [/dourad|ouro|gold|dorad|золот|金色|금색|황금/i, [212, 165, 55]],
  [/verde|green|зел[её]н|绿|초록|녹색/i, [40, 170, 80]],
  [/ciano|turquesa|cyan|teal|\bcian\b|голуб|бирюз|青|청록/i, [30, 190, 200]],
  [/azul|blue|син(ий|ей|яя|ее|им)|蓝|파랑|파란/i, [35, 100, 230]],
  [/roxo|violeta|lil[aá]s|purple|morad|фиолет|сирен|紫|보라/i, [130, 60, 200]],
  [/rosa|pink|magenta|розов|粉|분홍|핑크/i, [230, 70, 150]],
  [/marrom|castanho|brown|madeira|marr[oó]n|коричн|棕|褐|갈색/i, [120, 75, 40]],
  [/pret|black|escuro total|negr[oa]|ч[её]рн|黑|검정|검은/i, [24, 24, 28]],
  [/branc|white|blanc|бел(ый|ая|ое|ым)|白|하양|흰/i, [236, 236, 230]],
  [/prat|cinza|grey|gray|silver|plata|plateado|\bgris|сер(ый|ая|ое|ебр)|银|灰|은색|회색/i, [150, 155, 160]]
]

const GRAPHICS: [RegExp, LiveryKind][] = [
  [/estilha|vidro quebrado|cacos|geom[eé]tric|esquirla|shard|осколк|геометр|碎片|几何|파편|기하/i, 'estilhacos'],
  [/faixa|corrida|listra|racing|stripe|franja|raya|полос|гоночн|条纹|赛车|줄무늬|레이싱/i, 'corrida'],
  [/recorte|camufla|camo|angular|cutout|вырез|камуфл|迷彩|切割|위장|컷아웃/i, 'recortes'],
  [/ondas em camadas|ondulad|camadas|olas en capas|layered waves|сло(и|ист)|层叠|겹친/i, 'ondas']
]

export function planRedo(text: string): RedoPlan {
  const t = text.trim()
  const motif = motifFromText(t)
  let graphic: RedoPlan['graphic'] = null
  for (const [re, k] of GRAPHICS) if (re.test(t)) graphic = k
  if (!graphic && /grafismo|padr[aã]o|estampa|fundo|outro desenho|outra arte|another (graphic|drawing|art)|pattern|background|otro (grafismo|dibujo|arte)|patr[oó]n|fondo|друг(ая|ой|ую) (график|рисун|арт)|узор|фон(?![а-я])|其他图形|其他图案|图案|背景|다른 (그래픽|그림|아트)|패턴|배경/i.test(t)) graphic = 'qualquer'
  let color: RedoPlan['color'] = null
  for (const [re, c] of COLORS) if (re.test(t)) {
    color = c
    break
  }
  const light = /mais escur|escurec|darker|darken|más oscur|oscurec|темнее|затемн|更暗|变暗|更深|어둡/i.test(t) ? -1 : /mais clar|clare|lighter|lighten|brighter|brilh|más clar|aclar|светлее|осветл|ярче|更亮|变亮|밝/i.test(t) ? 1 : 0
  // "ondas em camadas" é grafismo, não a ilustração da onda
  const motifFinal = graphic === 'ondas' ? null : motif
  const improve = !motifFinal && !graphic && !color && !light && /melhor|arrum|ajeit|consert|corrig|emend|caprich|refin|bonit|alinh|simetr|encaix|junt|integr|harmoni|completa|preench|improve|\bfix|refine|clean up|blend|mejor|arregl|corrige|complet|улучш|исправ|почин|доработ|改善|修复|改进|完善|다듬|개선|고쳐|고치|수정/i.test(t)
  const ai = !motifFinal && !graphic && !color && !light && !improve && t.length > 0
  return { motif: motifFinal, graphic, color, light, improve, ai }
}

/**
 * Onde fica a seleção na arma vista de lado (u, v do desenho, 0–1): o retângulo das partes da arma
 * cujo UV cai dentro da seleção. Serve para desenhar a ilustração nova exatamente no lugar escolhido.
 */
export function selectionSideBox(body: ModelBody, tris: Uint32Array, sel: Uint8Array, size: number): { u0: number; v0: number; u1: number; v1: number } | null {
  const f = projectionFrame(body, tris)
  const la = f.lengthAxis
  const len = f.max[la] - f.min[la] || 1
  const hgt = f.max[1] - f.min[1] || 1
  const { uvs, positions: pos } = body
  let u0 = Infinity
  let v0 = Infinity
  let u1 = -Infinity
  let v1 = -Infinity
  for (let t = 0; t < tris.length / 3; t++) {
    let cu = 0
    let cv = 0
    for (let k = 0; k < 3; k++) {
      cu += uvs[tris[t * 3 + k] * 2] / 3
      cv += uvs[tris[t * 3 + k] * 2 + 1] / 3
    }
    const px = Math.min(size - 1, Math.max(0, Math.floor(cu * size)))
    const py = Math.min(size - 1, Math.max(0, Math.floor(cv * size)))
    if (!sel[py * size + px]) continue
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k] * 3
      const u = (pos[v + la] - f.min[la]) / len
      const w = 1 - (pos[v + 1] - f.min[1]) / hgt
      if (u < u0) u0 = u
      if (u > u1) u1 = u
      if (w < v0) v0 = w
      if (w > v1) v1 = w
    }
  }
  return Number.isFinite(u0) ? { u0, v0, u1, v1 } : null
}
