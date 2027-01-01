// Descobre o arquivo de modelo oficial de cada arma lendo o items_game.txt do próprio CS2.
// Assim a lista acompanha as atualizações do jogo, sem caminhos fixos no código.

import { parseVdf, vdfGet, type VdfObject, type VdfValue } from '../parsers/vdf'

/** Mapa id da arma (ex.: "weapon_ak47") → caminho do modelo no VPK (ex.: "weapons/models/ak47/weapon_rif_ak47.vmdl"). */
export function weaponModelPaths(itemsGameText: string): Record<string, string> {
  const root = parseVdf(itemsGameText)
  const game = vdfGet(root, 'items_game') as VdfObject | undefined
  const prefabs = (vdfGet(game, 'prefabs') as VdfObject | undefined) ?? {}
  const items = (vdfGet(game, 'items') as VdfObject | undefined) ?? {}

  function modelOf(entry: VdfValue | undefined, depth = 0): string | null {
    if (!entry || typeof entry === 'string' || depth > 12) return null
    const own = vdfGet(entry, 'model_player')
    if (typeof own === 'string' && own) return own
    const prefab = vdfGet(entry, 'prefab')
    if (typeof prefab !== 'string') return null
    // "prefab" pode listar vários nomes separados por espaço
    for (const name of prefab.split(/\s+/)) {
      const found = modelOf(prefabs[name], depth + 1)
      if (found) return found
    }
    return null
  }

  const out: Record<string, string> = {}
  for (const item of Object.values(items)) {
    if (typeof item === 'string') continue
    const name = vdfGet(item, 'name')
    if (typeof name !== 'string' || !name.startsWith('weapon_') || out[name]) continue
    const model = modelOf(item)
    if (model && model.startsWith('weapons/models/')) out[name] = model
  }
  return out
}

/** Caminho dentro do VPK do arquivo compilado (.vmdl → .vmdl_c). */
export function compiledPath(modelPath: string): string {
  return modelPath.endsWith('_c') ? modelPath : `${modelPath}_c`
}

/**
 * Escolhe o material de composição (composite_inputs) de uma arma entre os que existem no VPK.
 * Ex.: weapons/models/ak47/weapon_rif_ak47.vmdl → weapons/models/ak47/materials/composite_inputs/weapon_rif_ak47_composite_inputs.vmat_c
 *      weapons/models/knife/knife_karambit/weapon_knife_karambit.vmdl → .../knife_karambit_composite_inputs.vmat_c
 */
export function compositeInputsPath(modelPath: string, available: string[]): string | null {
  const norm = modelPath.replace(/\\/g, '/').toLowerCase()
  const dir = norm.slice(0, norm.lastIndexOf('/'))
  const base = norm.slice(norm.lastIndexOf('/') + 1).replace(/\.vmdl$/, '')
  const inDir = available.filter((p) => p.toLowerCase().startsWith(`${dir}/materials/composite_inputs/`))
  const name = (p: string): string => p.slice(p.lastIndexOf('/') + 1).toLowerCase().replace(/_composite_inputs\.vmat_c$/, '')
  return (
    inDir.find((p) => name(p) === base) ??
    inDir.find((p) => name(p) === base.replace(/^weapon_/, '')) ??
    (inDir.length === 1 ? inDir[0] : null)
  )
}
