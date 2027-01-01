import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { materialReady, resetHalfCompiled, type AddonDirs } from '../src/main/cs2/compiled'

let root: string
let dirs: AddonDirs
let source: string
let compiled: string
let material: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'forja-comp-'))
  dirs = { content: join(root, 'content'), game: join(root, 'game') }
  for (const d of [join(dirs.content, 'items/assets/paintkits'), join(dirs.game, 'items/assets/paintkits'), join(dirs.game, 'weapons/paints')]) mkdirSync(d, { recursive: true })
  source = join(dirs.content, 'items/assets/paintkits/skin_a.econitem')
  compiled = join(dirs.game, 'items/assets/paintkits/skin_a.econitem_c')
  material = join(dirs.game, 'weapons/paints/skin_a.vcompmat_c')
  writeFileSync(source, 'fonte')
  utimesSync(source, new Date(2020, 0, 1), new Date(2020, 0, 1))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('skin compilada pela metade no CS2', () => {
  it('apaga só o item compilado e marca a fonte como nova', () => {
    writeFileSync(compiled, 'x')
    expect(materialReady(dirs, 'skin_a')).toBe(false)
    expect(resetHalfCompiled(dirs, 'skin_a')).toBe(true)
    expect(existsSync(compiled)).toBe(false)
    expect(existsSync(source)).toBe(true)
    expect(statSync(source).mtime.getFullYear()).toBeGreaterThan(2020)
  })
  it('não mexe em skin pronta, nunca aberta ou com nome inválido', () => {
    expect(resetHalfCompiled(dirs, 'skin_a')).toBe(false)
    writeFileSync(compiled, 'x')
    expect(resetHalfCompiled(dirs, '../skin_a')).toBe(false)
    writeFileSync(material, 'x')
    expect(resetHalfCompiled(dirs, 'skin_a')).toBe(false)
    expect(existsSync(compiled)).toBe(true)
  })
})
