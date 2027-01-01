// O editor do CS2 compila a skin em duas partes: o item (.econitem_c) e o material (.vcompmat_c).
// Se a skin foi instalada enquanto outra era aberta, ele compila só o item, acha que está pronta e a
// arma fica com a textura rosa "MISSING PAINTKIT". Sem o item compilado, o editor refaz tudo ao abrir.

import { existsSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

export interface AddonDirs {
  content: string
  game: string
}

/** O material da skin já foi compilado (sem ele a arma aparece rosa). */
export function materialReady(dirs: AddonDirs, item: string): boolean {
  return existsSync(join(dirs.game, 'weapons', 'paints', `${item}.vcompmat_c`))
}

/** Com o CS2 fechado: se a skin ficou compilada pela metade, faz o editor compilar de novo. Devolve true se refez. */
export function resetHalfCompiled(dirs: AddonDirs, item: string): boolean {
  if (!/^[a-z0-9_]{1,80}$/.test(item) || materialReady(dirs, item)) return false
  const source = join(dirs.content, 'items', 'assets', 'paintkits', `${item}.econitem`)
  const compiled = join(dirs.game, 'items', 'assets', 'paintkits', `${item}.econitem_c`)
  if (!existsSync(source) || !existsSync(compiled)) return false
  rmSync(compiled, { force: true })
  const now = new Date()
  utimesSync(source, now, now)
  return true
}
