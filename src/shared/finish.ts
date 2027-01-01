// Configuração de acabamento de um projeto (Laboratório de Acabamentos e Desgaste).
// Os parâmetros, limites e valores padrão vêm do .vcompmat oficial (FinishSpec);
// aqui só guardamos as escolhas do artista e funções puras para lidar com elas.

import type { FinishParam, FinishSpec } from './types'

/** Valor único (números, booleano ou caminho) ou faixa mínimo–máximo (parâmetros sorteados e desgaste). */
export type FinishValue = number[] | boolean | string | { min: number[]; max: number[] }

export interface FinishSettings {
  /** Template oficial do estilo (ex.: "cu_template.vmat"). */
  style: string
  /** "container.nome" → valor escolhido. Ausente = padrão oficial. */
  values: Record<string, FinishValue>
  /** Semente da prévia (0–1000, como o pattern seed do jogo). */
  seed: number
  /** Desgaste mostrado na prévia (0–1). */
  previewWear: number
}

export interface FinishVariant {
  id: string
  name: string
  settings: FinishSettings
  createdAt: string
}

export const SEED_MAX = 1000

export const paramKey = (p: Pick<FinishParam, 'container' | 'name'>): string => `${p.container}.${p.name}`

/** Parâmetros editados como faixa: os que a semente sorteia e o desgaste. */
export function isRangeParam(p: FinishParam): boolean {
  return (p.rolled || p.name === 'g_flWearAmount') && !!p.min && !!p.max
}

export function defaultValue(p: FinishParam): FinishValue | null {
  if (p.default === null) return null
  if (isRangeParam(p)) {
    // Faixa padrão: para o desgaste, de 0 ao limite oficial; para os sorteados, a faixa oficial inteira.
    return { min: [...p.min!], max: [...p.max!] }
  }
  return Array.isArray(p.default) ? [...p.default] : p.default
}

export function defaultSettings(style: string): FinishSettings {
  return { style, values: {}, seed: 0, previewWear: 0 }
}

/** Valor efetivo de um parâmetro (escolha do artista ou padrão oficial), sempre dentro dos limites. */
export function valueOf(p: FinishParam, s: FinishSettings | undefined): FinishValue | null {
  const raw = s?.values[paramKey(p)]
  const def = defaultValue(p)
  if (raw === undefined || def === null) return def
  return sanitizeValue(p, raw) ?? def
}

const clampArr = (v: number[], p: FinishParam): number[] =>
  v.map((x, i) => {
    const lo = p.min?.[i] ?? -Infinity
    const hi = p.max?.[i] ?? Infinity
    return Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : (lo + hi) / 2 || 0))
  })

/** Confere tipo e limites; devolve null se o valor não serve para o parâmetro. */
export function sanitizeValue(p: FinishParam, v: unknown): FinishValue | null {
  const size = Array.isArray(p.default) ? p.default.length : 0
  const isNums = (x: unknown): x is number[] => Array.isArray(x) && x.length === size && x.every((n) => typeof n === 'number' && Number.isFinite(n))
  if (isRangeParam(p)) {
    const r = v as { min?: unknown; max?: unknown }
    if (!r || typeof r !== 'object' || !isNums(r.min) || !isNums(r.max)) return null
    const lo = clampArr(r.min, p)
    const hi = clampArr(r.max, p)
    return { min: lo.map((x, i) => Math.min(x, hi[i])), max: hi.map((x, i) => Math.max(x, lo[i])) }
  }
  switch (p.type) {
    case 'bool':
      return typeof v === 'boolean' ? v : null
    case 'texture':
    case 'material':
      return typeof v === 'string' && v.length < 300 ? v : null
    case 'color':
      return isNums(v) ? v.map((x) => Math.round(Math.min(255, Math.max(0, x)))) : null
    case 'int':
      return isNums(v) ? v.map((x) => Math.round(x)) : null
    default:
      return isNums(v) ? clampArr(v, p) : null
  }
}

/** Mapa "container.nome" → valor efetivo (para avaliar condições de exibição). */
export function valueMap(spec: FinishSpec, s: FinishSettings | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const p of spec.params) {
    const v = valueOf(p, s)
    out[paramKey(p)] = Array.isArray(v) && v.length === 1 ? v[0] : v
  }
  return out
}

/** Avalia condições do .vcompmat, como "exposed_params.g_bUseRoughnessByColor || exposed_params.g_bUseRoughness". */
export function evalCondition(expr: string, values: Record<string, unknown>): boolean {
  return expr.split('||').some((orPart) =>
    orPart.split('&&').every((term) => {
      let t = term.trim()
      let neg = false
      while (t.startsWith('!')) {
        neg = !neg
        t = t.slice(1).trim()
      }
      const v = values[t]
      const truthy = v === true || v === 1 || v === '1' || v === 'true'
      return neg ? !truthy : truthy
    })
  )
}

/** O parâmetro aparece no editor com os valores atuais? */
export function isVisible(p: FinishParam, values: Record<string, unknown>): boolean {
  if (!p.exposed) return false
  if (p.visibleWhen && !evalCondition(p.visibleWhen, values)) return false
  if (p.hiddenWhen && evalCondition(p.hiddenWhen, values)) return false
  return true
}

/**
 * Gerador pseudoaleatório determinístico (mulberry32). A mesma semente dá sempre o mesmo resultado
 * na Forja. Atenção: não é o sorteio interno do jogo (que não é público); serve para ver a variação.
 */
export function seededRandom(seed: number): () => number {
  let a = (Math.floor(seed) >>> 0) + 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Valores finais para a prévia: faixas viram um número sorteado pela semente (na ordem oficial
 * de m_vecRandomRollInputVars), o desgaste usa o valor de prévia limitado à faixa escolhida.
 */
export function resolveForPreview(spec: FinishSpec, s: FinishSettings | undefined): Record<string, number[] | boolean | string> {
  const rnd = seededRandom(s?.seed ?? 0)
  const out: Record<string, number[] | boolean | string> = {}
  const byKey = new Map(spec.params.map((p) => [paramKey(p), p]))
  const rolledOrder = [...spec.rolled]
  const rolls = new Map<string, number[]>()
  for (const key of rolledOrder) {
    const p = byKey.get(key)
    if (!p) continue
    const v = valueOf(p, s)
    if (v && typeof v === 'object' && !Array.isArray(v)) rolls.set(key, v.min.map((lo, i) => lo + (v.max[i] - lo) * rnd()))
  }
  for (const p of spec.params) {
    const key = paramKey(p)
    const v = valueOf(p, s)
    if (v === null) continue
    if (typeof v === 'object' && !Array.isArray(v)) {
      if (p.name === 'g_flWearAmount') {
        const w = Math.min(v.max[0], Math.max(v.min[0], s?.previewWear ?? 0))
        out[key] = [w]
      } else out[key] = rolls.get(key) ?? v.min
    } else out[key] = v
  }
  return out
}

export interface WearBand {
  name: string
  short: string
  min: number
  max: number
}

const SHORT: Record<string, string> = {
  'Factory New': 'FN',
  'Minimal Wear': 'MW',
  'Field-Tested': 'FT',
  'Well-Worn': 'WW',
  'Battle-Scarred': 'BS'
}

/** Converte a regra wear.bands ({"Factory New": [0, 0.07], ...}) em faixas ordenadas. */
export function wearBands(rule: unknown): WearBand[] {
  if (!rule || typeof rule !== 'object') return []
  return Object.entries(rule as Record<string, unknown>)
    .filter((e): e is [string, [number, number]] => Array.isArray(e[1]) && e[1].length === 2 && e[1].every((n) => typeof n === 'number'))
    .map(([name, [min, max]]) => ({ name, short: SHORT[name] ?? name, min, max }))
    .sort((a, b) => a.min - b.min)
}

export function bandOf(bands: WearBand[], wear: number): WearBand | undefined {
  return bands.find((b, i) => wear >= b.min && (wear < b.max || i === bands.length - 1))
}

/** Desgaste representativo de cada faixa que cabe na faixa do acabamento (o meio da interseção). */
export function bandSamples(bands: WearBand[], range: { min: number; max: number }): { band: WearBand; wear: number }[] {
  const out: { band: WearBand; wear: number }[] = []
  for (const b of bands) {
    const lo = Math.max(b.min, range.min)
    const hi = Math.min(b.max, range.max)
    if (hi > lo || (hi === lo && b.min <= lo && lo <= b.max)) out.push({ band: b, wear: (lo + hi) / 2 })
  }
  return out
}

/** Validação de FinishSettings vindo do disco. */
export function validateFinishSettings(v: unknown): FinishSettings {
  const s = v as FinishSettings
  if (!s || typeof s !== 'object') throw new Error('Configuração de acabamento inválida.')
  if (typeof s.style !== 'string' || !/^[a-z0-9_]+\.vmat$/i.test(s.style)) throw new Error('Estilo de acabamento inválido.')
  if (!s.values || typeof s.values !== 'object' || Array.isArray(s.values)) throw new Error('Valores do acabamento inválidos.')
  for (const k of Object.keys(s.values)) if (!/^[a-z_]+\.[A-Za-z0-9_]+$/.test(k)) throw new Error('Parâmetro de acabamento inválido.')
  if (!Number.isInteger(s.seed) || s.seed < 0 || s.seed > SEED_MAX) throw new Error('Semente inválida.')
  if (typeof s.previewWear !== 'number' || s.previewWear < 0 || s.previewWear > 1) throw new Error('Desgaste de prévia inválido.')
  return s
}
