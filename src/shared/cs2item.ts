// Item do Workshop Item Editor (.econitem) montado pela Forja, para a skin aparecer pronta no editor
// do CS2 (texturas ligadas, rugosidade/metal ativos, faixas e desgaste como escolhidos no Laboratório).
// O formato é o mesmo que o próprio editor grava; ao abrir o item, o editor gera o resto sozinho
// (o .vcompmat e os arquivos compilados). Conferido no CS2 em 02/12/2026.

import { paramKey, valueOf, type FinishSettings } from './finish'
import type { FinishParam, FinishSpec } from './types'

/**
 * Classe do item por .vcompmat oficial. Só entram as conferidas (os exemplos da Valve e o
 * Custom Paint Job Extended): com uma classe errada o editor não abre o item.
 */
export const PAINTKIT_CLASS: Record<string, string> = {
  'solid_color.vcompmat': 'PaintKit_SolidColor',
  'hydrographic.vcompmat': 'PaintKit_HydroGraphic',
  'spraypaint.vcompmat': 'PaintKit_SprayPaint',
  'anodized.vcompmat': 'PaintKit_Anodized',
  'anodized_multicolor.vcompmat': 'PaintKit_AnodizedMulticolor',
  'anodized_airbrushed.vcompmat': 'PaintKit_AnodizedAirbrushed',
  'custom_paint_job.vcompmat': 'PaintKit_CustomPaintJob',
  'custom_paint_job_extended.vcompmat': 'PaintKit_CustomPaintJobExtended',
  'patina.vcompmat': 'PaintKit_Patina',
  'gunsmith.vcompmat': 'PaintKit_Gunsmith'
}

/** Textura do editor → mapa da Forja, e a caixa que liga a textura. */
export const TEXTURE_MAPS: Record<string, { map: string; toggle?: string }> = {
  g_tPattern: { map: 'TexturePattern' },
  g_tPaintRoughness: { map: 'TexturePaintRoughness', toggle: 'g_bUseRoughness' },
  g_tPaintMetalness: { map: 'TexturePaintMetalness', toggle: 'g_bUseMetalness' },
  g_tNormal: { map: 'TextureNormal', toggle: 'g_bUseNormalMap' },
  g_tPearlescenceMask: { map: 'TexturePearlescenceMask', toggle: 'g_bUsePearlescenceMask' },
  g_tOverlay: { map: 'TextureOverlay', toggle: 'g_bUseOverlay' },
  g_tOverlayMask: { map: 'TextureOverlayMask', toggle: 'g_bUseOverlayMask' }
}

/** Nome seguro para o item e as texturas (minúsculas, números e "_"): o editor não lida bem com espaço, acento ou hífen. */
export function itemSlug(name: string, fallback: string): string {
  const s = name
    .split(/\s+[—-]\s+/)[0]
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
  return s || fallback
}

const num = (x: number, int: boolean): string => (int ? String(Math.round(x)) : Number.isInteger(x) ? x.toFixed(1) : String(+x.toFixed(6)))

export interface EconItemInput {
  /** Nome do item (o mesmo do arquivo, sem extensão). */
  name: string
  /** Arma da prévia, ex.: "weapon_ak47". */
  weaponId: string
  spec: FinishSpec
  settings: FinishSettings | undefined
  /** Textura do editor (ex.: "g_tPattern") → caminho dentro do addon. */
  textures: Record<string, string>
}

/** Linhas "chave = valor" de um parâmetro, como o editor grava. */
function keyLines(p: FinishParam, input: EconItemInput): string[] {
  const k = paramKey(p)
  const int = p.type === 'int'
  if (p.type === 'texture') {
    const path = input.textures[p.name] ?? (typeof p.default === 'string' ? p.default : null)
    return path ? [`${k} = ${JSON.stringify(path)}`] : []
  }
  if (p.type === 'material') return []
  // a caixa da textura fica ligada quando a Forja exporta aquela textura
  const forced = Object.entries(TEXTURE_MAPS).find(([tex, t]) => t.toggle === p.name && input.textures[tex])
  const v = forced ? true : valueOf(p, input.settings)
  if (v === null) return []
  if (typeof v === 'boolean') return [`${k} = ${v}`]
  if (typeof v === 'string') return [`${k} = ${JSON.stringify(v)}`]
  if (!Array.isArray(v)) {
    // faixa: [mínimo, padrão, máximo], uma linha por componente nos vetores
    const def = Array.isArray(p.default) ? p.default : []
    const parts = v.min.map((lo, i) => `[ ${num(lo, int)}, ${num(Math.min(v.max[i], Math.max(lo, def[i] ?? lo)), int)}, ${num(v.max[i], int)} ]`)
    return parts.length === 1 ? [`${k} = ${parts[0]}`] : parts.map((x, i) => `${k}.${i} = ${x}`)
  }
  if (p.type === 'color') return [`${k} = [ ${v.map((x) => num(x, true)).join(', ')} ]`]
  return v.length === 1 ? [`${k} = ${num(v[0], int)}`] : v.map((x, i) => `${k}.${i} = ${num(x, int)}`)
}

/** Texto do .econitem, ou null se o estilo ainda não tem classe conferida. */
export function buildEconItem(input: EconItemInput): string | null {
  const cls = PAINTKIT_CLASS[input.spec.file.toLowerCase()]
  if (!cls) return null
  const keys: string[] = []
  for (const p of input.spec.params) {
    if (!p.exposed) continue
    keys.push(...keyLines(p, input))
  }
  const ind = (n: number) => '\t'.repeat(n)
  return [
    '<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:generic:version{7412167c-06e9-4698-aff2-e63eb59037e7} -->',
    '{',
    `${ind(1)}cs2_item_type = "CCS2EconNode_PaintKit"`,
    `${ind(1)}CCS2EconNode_PaintKit = `,
    `${ind(1)}{`,
    `${ind(2)}description_string = "#CSGO_Workshop_EmptyString"`,
    `${ind(2)}description_tag = "#CSGO_Workshop"`,
    `${ind(2)}rarity = "common"`,
    `${ind(2)}composite_material_class = "${cls}"`,
    `${ind(2)}composite_material_keys = `,
    `${ind(2)}{`,
    ...keys.sort().map((l) => ind(3) + l),
    `${ind(2)}}`,
    `${ind(2)}preview_weapon = "${input.weaponId}"`,
    `${ind(2)}associate_assets = `,
    `${ind(2)}[`,
    `${ind(3)}resource_name:"weapons/paints/${input.name}.vcompmat",`,
    `${ind(2)}]`,
    `${ind(1)}}`,
    '}',
    ''
  ].join('\n')
}

/**
 * Título no padrão das skins do CS2 ("AK-47 | Nome"): tira o nome da arma repetido e o sufixo
 * "— AK-47" que a Forja põe no nome do projeto.
 */
export function workshopTitle(projectName: string, weaponName: string): string {
  const esc = weaponName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const name = projectName
    .split(/\s+—\s+/)[0]
    .replace(new RegExp(`(^|\\s|-)${esc}(\\s|-|$)`, 'gi'), ' ')
    .replace(/\s*-\s*$/, '')
    .replace(/^\s*-\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return name ? `${weaponName} | ${name}` : weaponName
}

/** Descrição curta para a Workshop: a primeira frase do conceito, sem a lista de detalhes. */
export function shortDescription(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  const first = t.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? t
  return first.length > 220 ? `${first.slice(0, 217).replace(/\s+\S*$/, '')}…` : first
}
