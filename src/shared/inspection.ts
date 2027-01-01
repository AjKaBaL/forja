// Inspeção — controle de qualidade antes de exportar.
// Roda as regras de rules/cs2-workshop.json sobre o documento e devolve um relatório com
// Aprovado / Aviso / Erro / Verificação manual. Sempre que faz sentido, o item traz a ÁREA exata
// do problema (máscara RLE) para "Ver" e "Corrigir esta área" no Ateliê.
// Funções puras (sem DOM): testadas no Node.

import { locale } from './i18n'
import { growMask, Mask, maskToRle } from './imaging/mask'
import { imageStats, lum, seamScore, SIMILARITY_ALERT, type Rgba } from './imaging/analysis'
import { LEGIBILITY_LOSS_LIMIT } from './finishModel'
import type { RuleEntry, RulesFile } from './types'

export type InspectionStatus = 'ok' | 'aviso' | 'erro' | 'manual'
export type InspectionCategory = 'tecnica' | 'artistica' | 'conteudo'

export interface InspectionItem {
  id: string
  title: string
  status: InspectionStatus
  category: InspectionCategory
  detail: string
  rule?: Pick<RuleEntry, 'id' | 'source' | 'sourceUrl' | 'verifiedAt' | 'cs2Build' | 'status'>
  /** Área do problema (máscara RLE no tamanho do documento). */
  area?: { rle: string; width: number; height: number; bounds: { x: number; y: number; w: number; h: number } }
  /** Itens de verificação manual: o usuário confirma com um clique. */
  manualKey?: string
}

export interface InspectionReport {
  at: string
  rulesVersion: number
  score: number
  items: InspectionItem[]
}

export interface InspectionInput {
  rules: RulesFile
  styleCode: string
  styleName: string
  /** O estilo segue o UV da arma (fitted); senão é padrão repetido/projetado. */
  uvFollowing: boolean
  /** Tinta tende a ser metálica (estilos sobre metal ou metalicidade alta) — muda a faixa de brilho. */
  metallic: boolean
  width: number
  height: number
  pattern: Rgba
  patternAlpha: Rgba | null
  hasNormalMap: boolean
  /** Máscara das ilhas UV da arma (onde a textura aparece), no tamanho do documento. */
  uvCoverage: Mask | null
  legibility: { name: string; loss: number }[] | null
  similarity: { title: string; overall: number }[] | null
  openPins: number
  /** Verificações manuais já confirmadas pelo usuário (chave → true). */
  manual: Record<string, boolean>
  /** Áreas do UV esticadas/comprimidas (modelo HD). */
  uvDistortion?: { mask: Mask; fraction: number } | null
  /** Parâmetros do acabamento para conferir com os limites oficiais. */
  finish?: { scale: number | null; scaleMin: number | null; scaleMax: number | null; wearMin: number; wearMax: number; bands: { name: string; min: number; max: number }[] } | null
  /** Integridade dos arquivos do documento (tamanho das camadas, TGA exportável). */
  integrity?: { ok: boolean; detail: string } | null
  /** O estilo existe no CS2 Workshop Tools instalado e não mudou desde a build anterior. */
  toolCompat?: { ok: boolean; warn: boolean; detail: string } | null
}

const isPow2 = (n: number): boolean => n > 0 && (n & (n - 1)) === 0

function ruleRef(rules: RulesFile, id: string): InspectionItem['rule'] | undefined {
  const r = rules.rules.find((x) => x.id === id)
  return r ? { id: r.id, source: r.source, sourceUrl: r.sourceUrl, verifiedAt: r.verifiedAt, cs2Build: r.cs2Build, status: r.status } : undefined
}

function areaOf(mask: Mask): InspectionItem['area'] | undefined {
  const b = mask.bounds()
  return b ? { rle: maskToRle(mask), width: mask.width, height: mask.height, bounds: b } : undefined
}

const pct = (n: number): string => `${(n * 100).toFixed(n < 0.01 ? 2 : 1)}%`

/** Roda a inspeção completa. */
export function inspect(inp: InspectionInput, now = new Date().toISOString()): InspectionReport {
  const { rules, width: W, height: H, pattern: P } = inp
  const items: InspectionItem[] = []
  const add = (it: InspectionItem) => items.push(it)
  const inside = (i: number): boolean => !inp.uvCoverage || inp.uvCoverage.data[i] > 0
  const N = W * H
  let considered = 0
  for (let i = 0; i < N; i++) if (inside(i)) considered++
  considered = Math.max(1, considered)

  // ---------- técnicas ----------
  add({
    id: 'tex.square_pow2',
    title: 'Textura quadrada e em potência de 2',
    category: 'tecnica',
    status: W === H && isPow2(W) ? 'ok' : 'erro',
    detail: `${W}×${H}${W === H && isPow2(W) ? '' : ' — use um tamanho como 1024×1024 ou 2048×2048'}`,
    rule: ruleRef(rules, 'texture.square_pow2')
  })
  const fitted = (rules.rules.find((r) => r.id === 'texture.fitted_size')?.value as { fitted?: number } | undefined)?.fitted ?? 2048
  if (inp.uvFollowing) {
    add({
      id: 'tex.fitted_size',
      title: `Padrão que segue o UV em ${fitted}×${fitted}`,
      category: 'tecnica',
      status: W === fitted && H === fitted ? 'ok' : 'erro',
      detail: W === fitted && H === fitted ? `${W}×${H}` : `${W}×${H}; o estilo ${inp.styleName} segue o UV e pede ${fitted}×${fitted}`,
      rule: ruleRef(rules, 'texture.fitted_size')
    })
  }
  add({
    id: 'tex.format',
    title: 'Formato de exportação TGA',
    category: 'tecnica',
    status: 'ok',
    detail: inp.patternAlpha ? 'Exporta TGA de 32 bits (com o alpha do padrão).' : 'Exporta TGA de 24 bits (sem alpha).',
    rule: ruleRef(rules, 'texture.format')
  })

  // pixels da arma sem pintura (canvas transparente dentro das ilhas) e margem nas bordas das ilhas
  if (inp.uvCoverage) {
    const empty = new Mask(W, H)
    let nEmpty = 0
    for (let i = 0; i < N; i++)
      if (inp.uvCoverage.data[i] && P.data[i * 4 + 3] < 250) {
        empty.data[i] = 255
        nEmpty++
      }
    add({
      id: 'tex.unpainted',
      title: 'Toda a área da arma está pintada',
      category: 'tecnica',
      status: nEmpty === 0 ? 'ok' : nEmpty / considered > 0.01 ? 'erro' : 'aviso',
      detail: nEmpty === 0 ? 'Nenhum ponto vazio dentro das ilhas UV.' : `${pct(nEmpty / considered)} da área da arma está sem pintura (transparente).`,
      area: nEmpty ? areaOf(empty) : undefined,
      rule: ruleRef(rules, 'texture.seamless')
    })
    const margin = growMask(inp.uvCoverage, 8)
    const pad = new Mask(W, H)
    let nPad = 0
    for (let i = 0; i < N; i++)
      if (margin.data[i] && !inp.uvCoverage.data[i] && P.data[i * 4 + 3] < 250) {
        pad.data[i] = 255
        nPad++
      }
    add({
      id: 'tex.padding',
      title: 'Margem de pintura além das bordas das ilhas (evita linhas nas emendas)',
      category: 'tecnica',
      status: nPad === 0 ? 'ok' : 'aviso',
      detail: nPad === 0 ? 'A pintura passa das bordas das ilhas.' : `${nPad.toLocaleString(locale())} pixels logo fora das ilhas estão vazios; estenda a pintura ~8 px além das bordas.`,
      area: nPad ? areaOf(pad) : undefined
    })
  }

  // faixa de brilho do albedo
  const range = rules.rules.find((r) => r.id === 'texture.albedo_range')?.value as { metallic?: [number, number]; nonMetallic?: [number, number] } | undefined
  const [lo, hi] = (inp.metallic ? range?.metallic : range?.nonMetallic) ?? (inp.metallic ? [180, 250] : [55, 220])
  {
    const out = new Mask(W, H)
    let n = 0
    for (let i = 0; i < N; i++) {
      if (!inside(i) || P.data[i * 4 + 3] < 250) continue
      const v = lum(P.data[i * 4], P.data[i * 4 + 1], P.data[i * 4 + 2]) * 255
      if (v < lo || v > hi) {
        out.data[i] = 255
        n++
      }
    }
    const f = n / considered
    add({
      id: 'tex.albedo_range',
      title: `Brilho do albedo entre ${lo} e ${hi} (${inp.metallic ? 'metálico' : 'não metálico'})`,
      category: 'tecnica',
      status: f < 0.05 ? 'ok' : f < 0.25 ? 'aviso' : 'erro',
      detail: f === 0 ? 'Tudo dentro da faixa.' : `${pct(f)} da área fora da faixa (escuro ou claro demais para o jogo).`,
      area: n && f >= 0.05 ? areaOf(out) : undefined,
      rule: ruleRef(rules, 'texture.albedo_range')
    })
  }

  // cores extremas
  {
    const out = new Mask(W, H)
    let n = 0
    for (let i = 0; i < N; i++) {
      if (!inside(i) || P.data[i * 4 + 3] < 250) continue
      const r = P.data[i * 4]
      const g = P.data[i * 4 + 1]
      const b = P.data[i * 4 + 2]
      const mx = Math.max(r, g, b)
      const mn = Math.min(r, g, b)
      if (mx < 8 || mn > 247 || (mx > 200 && (mx - mn) / mx > 0.98)) {
        out.data[i] = 255
        n++
      }
    }
    const f = n / considered
    add({
      id: 'tex.extreme_colors',
      title: 'Sem preto puro, branco puro ou cor 100% saturada',
      category: 'tecnica',
      status: f < 0.02 ? 'ok' : 'aviso',
      detail: f === 0 ? 'Nenhuma cor extrema.' : `${pct(f)} da área com cor extrema.`,
      area: f >= 0.02 ? areaOf(out) : undefined,
      rule: ruleRef(rules, 'texture.extreme_colors')
    })
  }

  // emenda (padrões repetidos)
  if (!inp.uvFollowing) {
    const s = seamScore(P)
    const edges = new Mask(W, H)
    if (s > 0.04) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < 16 || y < 16 || x >= W - 16 || y >= H - 16) edges.data[y * W + x] = 255
    add({
      id: 'tex.seamless',
      title: 'Padrão repetível sem emenda',
      category: 'tecnica',
      status: s <= 0.04 ? 'ok' : s <= 0.12 ? 'aviso' : 'erro',
      detail: `Diferença média entre bordas opostas: ${pct(s)}${s > 0.04 ? ' — use "Tornar sem emenda" no Conceito IA ou retoque as bordas.' : ''}`,
      area: s > 0.04 ? areaOf(edges) : undefined,
      rule: ruleRef(rules, 'texture.seamless')
    })
  }

  // alpha do padrão
  if (inp.patternAlpha) {
    const A = inp.patternAlpha
    let masked = 0
    for (let i = 0; i < N; i++) if (inside(i) && Math.abs(A.data[i * 4] - 196) <= 18) masked++
    add({
      id: 'tex.alpha_mask',
      title: 'Uso do alpha do padrão (196 = sem tinta)',
      category: 'tecnica',
      status: masked / considered > 0.6 ? 'aviso' : 'ok',
      detail: `${pct(masked / considered)} da área marcada como sem tinta pelo alpha.`,
      rule: ruleRef(rules, 'channels.alpha_durability')
    })
  }
  if (inp.hasNormalMap && !['aq', 'cu', 'gs'].includes(inp.styleCode)) {
    add({
      id: 'tex.normal_support',
      title: 'Normal map só em Patina, Custom Paint Job e Gunsmith',
      category: 'tecnica',
      status: 'aviso',
      detail: `O projeto tem normal map, mas o estilo ${inp.styleName} não usa.`,
      rule: ruleRef(rules, 'channels.normal_support')
    })
  }

  // UV: áreas esticadas
  if (inp.uvDistortion) {
    const f = inp.uvDistortion.fraction
    add({
      id: 'uv.distortion',
      title: 'Distorção do UV (textura esticada ou comprimida)',
      category: 'tecnica',
      status: f < 0.05 ? 'ok' : 'aviso',
      detail: f < 0.05 ? 'Densidade de textura uniforme na maior parte da arma.' : `${pct(f)} dos triângulos com a textura mais que 2× esticada ou comprimida — detalhes ali ficam borrados ou miúdos.`,
      area: f > 0 ? areaOf(inp.uvDistortion.mask) : undefined
    })
  }
  // parâmetros do acabamento
  if (inp.finish) {
    const fz = inp.finish
    if (fz.scale !== null) {
      const inside = (fz.scaleMin === null || fz.scale >= fz.scaleMin) && (fz.scaleMax === null || fz.scale <= fz.scaleMax)
      add({
        id: 'fin.pattern_scale',
        title: 'Escala do padrão dentro dos limites oficiais',
        category: 'tecnica',
        status: fz.scale === 0 || !inside ? 'erro' : 'ok',
        detail: fz.scale === 0 ? 'Escala 0 deixa o padrão invisível.' : `Escala ${fz.scale}${fz.scaleMin !== null ? ` (limites do editor: ${fz.scaleMin} a ${fz.scaleMax})` : ''}.`,
        rule: ruleRef(rules, 'params.pattern_scale')
      })
    }
    const covered = fz.bands.filter((b) => Math.min(b.max, fz.wearMax) > Math.max(b.min, fz.wearMin)).map((b) => b.name)
    add({
      id: 'fin.wear_range',
      title: 'Faixa de desgaste válida',
      category: 'tecnica',
      status: fz.wearMin >= fz.wearMax || fz.wearMin < 0 || fz.wearMax > 1 ? 'erro' : fz.wearMax - fz.wearMin < 0.05 ? 'aviso' : 'ok',
      detail: `De ${fz.wearMin.toFixed(2)} a ${fz.wearMax.toFixed(2)} — faixas cobertas: ${covered.join(', ') || 'nenhuma'}. Confira a skin em todas no Simulador de desgaste.`,
      rule: ruleRef(rules, 'wear.range_typical')
    })
  }
  if (inp.integrity) add({ id: 'file.integrity', title: 'Integridade dos arquivos do projeto', category: 'tecnica', status: inp.integrity.ok ? 'ok' : 'erro', detail: inp.integrity.detail })
  if (inp.toolCompat)
    add({
      id: 'tool.compat',
      title: 'Compatível com o CS2 Workshop Tools instalado',
      category: 'tecnica',
      status: !inp.toolCompat.ok ? 'erro' : inp.toolCompat.warn ? 'aviso' : 'ok',
      detail: inp.toolCompat.detail,
      rule: ruleRef(rules, 'styles.list')
    })

  // ---------- artísticas ----------
  const st = imageStats(P)
  {
    // blocos de 32 px com muito detalhe fino
    const B = 32
    const fine = new Mask(W, H)
    let blocks = 0
    let total = 0
    for (let by = 0; by < H; by += B)
      for (let bx = 0; bx < W; bx += B) {
        let edges = 0
        let cnt = 0
        let any = false
        for (let y = by + 1; y < Math.min(H - 1, by + B); y += 2)
          for (let x = bx + 1; x < Math.min(W - 1, bx + B); x += 2) {
            const i = y * W + x
            if (!inside(i)) continue
            any = true
            const l = (k: number) => lum(P.data[k * 4], P.data[k * 4 + 1], P.data[k * 4 + 2])
            if (Math.hypot(l(i + 1) - l(i - 1), l(i + W) - l(i - W)) > 0.15) edges++
            cnt++
          }
        if (!any) continue
        total++
        if (cnt && edges / cnt > 0.35) {
          blocks++
          for (let y = by; y < Math.min(H, by + B); y++) fine.data.fill(255, y * W + bx, y * W + Math.min(W, bx + B))
        }
      }
    const f = total ? blocks / total : 0
    add({
      id: 'art.fine_detail',
      title: 'Detalhes pequenos demais (somem ou viram ruído no jogo)',
      category: 'artistica',
      status: f < 0.08 ? 'ok' : 'aviso',
      detail: f < 0.08 ? 'Pouco detalhe fino.' : `${pct(f)} da textura com detalhe muito fino.`,
      area: f >= 0.08 ? areaOf(fine) : undefined,
      rule: ruleRef(rules, 'art.readability')
    })
  }
  add({
    id: 'art.distance',
    title: 'Leitura à distância (contraste de valores)',
    category: 'artistica',
    status: st.distantContrast >= 0.06 ? 'ok' : 'aviso',
    detail: `Contraste visto de longe: ${(st.distantContrast * 100).toFixed(1)} (perto: ${(st.contrast * 100).toFixed(1)}).${st.distantContrast < 0.06 ? ' De longe a arma fica quase de uma cor só.' : ''}`,
    rule: ruleRef(rules, 'art.readability')
  })
  {
    const gold = new Mask(W, H)
    let n = 0
    for (let i = 0; i < N; i++) {
      if (!inside(i)) continue
      const r = P.data[i * 4] / 255
      const g = P.data[i * 4 + 1] / 255
      const b = P.data[i * 4 + 2] / 255
      const mx = Math.max(r, g, b)
      const mn = Math.min(r, g, b)
      if (mx < 0.45 || mx === mn || (mx - mn) / mx < 0.45 || mx !== r) continue
      const hue = 60 * ((g - b) / (mx - mn))
      if (hue >= 35 && hue <= 55) {
        gold.data[i] = 255
        n++
      }
    }
    const f = n / considered
    add({
      id: 'art.gold',
      title: 'Dourado é reservado para eventos especiais',
      category: 'artistica',
      status: f < 0.15 ? 'ok' : 'aviso',
      detail: f < 0.15 ? 'Pouco dourado.' : `${pct(f)} da área em tons dourados.`,
      area: f >= 0.15 ? areaOf(gold) : undefined,
      rule: ruleRef(rules, 'art.gold_reserved')
    })
  }
  if (inp.legibility?.length) {
    for (const l of inp.legibility)
      add({
        id: `art.legibility.${l.name}`,
        title: `Legível no desgaste máximo: ${l.name}`,
        category: 'artistica',
        status: l.loss > LEGIBILITY_LOSS_LIMIT ? 'aviso' : 'ok',
        detail: `Perde ${(l.loss * 100).toFixed(0)}% da tinta no desgaste máximo (prévia aproximada).`,
        rule: ruleRef(rules, 'art.readability')
      })
  } else {
    add({ id: 'art.legibility', title: 'Legibilidade no desgaste', category: 'artistica', status: 'manual', detail: 'Salve com nome as seleções dos elementos importantes e use "Conferir legibilidade" no painel Acabamento.', manualKey: 'legibility' })
  }
  if (inp.styleCode === 'so' || inp.styleCode === 'an') {
    add({ id: 'art.backlog', title: 'Estilo com fila grande na Workshop', category: 'artistica', status: 'aviso', detail: `${inp.styleName} tem muitas submissões; é provável que já exista algo parecido.`, rule: ruleRef(rules, 'art.backlogged_styles') })
  }

  // ---------- conteúdo e originalidade ----------
  if (inp.similarity?.length) {
    const worst = [...inp.similarity].sort((a, b) => b.overall - a.overall)[0]
    add({
      id: 'cont.similarity',
      title: 'Originalidade: semelhança com as referências salvas',
      category: 'conteudo',
      status: worst.overall >= SIMILARITY_ALERT ? 'erro' : worst.overall >= SIMILARITY_ALERT - 0.12 ? 'aviso' : 'ok',
      detail: `Mais parecida: "${worst.title}" (${(worst.overall * 100).toFixed(0)}% de semelhança).${worst.overall >= SIMILARITY_ALERT ? ' Aproximação excessiva — mude a composição e as cores.' : ''}`,
      rule: ruleRef(rules, 'art.original')
    })
  }
  const manual: [string, string, string][] = [
    ['art.original', 'Todos os elementos são originais (nada copiado de outros artistas)', 'art.original'],
    ['art.no_advertising', 'Sem marcas, logos, nomes de empresas, times ou pessoas', 'art.no_advertising'],
    ['art.no_symbols', 'Sem símbolos políticos, nacionais ou religiosos; nada obsceno', 'art.no_symbols'],
    ['art.low_violence', 'Se houver caveira ou sangue, existe a versão de baixa violência', 'art.low_violence'],
    ['art.no_baked_effects', 'Sem sujeira, arranhões ou sombra pintados na textura', 'art.no_baked_effects'],
    ['text.check', 'Sem texto com erro, assinatura, marca d’água, URL, @ ou QR code', 'art.no_advertising'],
    ['submit.legal', 'Li e aceito pessoalmente o Steam Workshop Legal Agreement', 'submit.legal']
  ]
  for (const [key, title, rule] of manual)
    add({ id: `manual.${key}`, title, category: 'conteudo', status: inp.manual[key] ? 'ok' : 'manual', detail: inp.manual[key] ? 'Confirmado por você.' : 'Confira e confirme.', manualKey: key, rule: ruleRef(rules, rule) })
  if (inp.openPins > 0) add({ id: 'pins.open', title: 'Alfinetes (pendências) em aberto', category: 'tecnica', status: 'aviso', detail: `${inp.openPins} pendência(s) sem resolver.` })

  return { at: now, rulesVersion: rules.version, score: scoreOf(items), items }
}

/** Nota para orientar melhorias (0–100). Não é promessa de aprovação. */
export function scoreOf(items: InspectionItem[]): number {
  let s = 100
  for (const it of items) s -= it.status === 'erro' ? 15 : it.status === 'aviso' ? 5 : it.status === 'manual' ? 2 : 0
  return Math.max(0, s)
}
