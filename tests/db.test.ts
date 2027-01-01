import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ForjaDb } from '../src/main/db'

let dir: string
let db: ForjaDb

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'forja-db-'))
  db = new ForjaDb(join(dir, 'test.sqlite'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const input = { name: '  AK Maré Neon ', weaponId: 'weapon_ak47', finishStyle: 'Custom Paint Job', theme: 'Futurista' }

describe('ForjaDb', () => {
  it('cria o esquema na primeira abertura', () => {
    expect(db.schemaVersion).toBe(3) // 1 = projetos; 2 = configurações, dados, coleções, conhecimento; 3 = pastas, tags e tamanho
    expect(db.listProjects()).toEqual([])
  })

  it('cria, lista e registra histórico', () => {
    const p = db.createProject(input)
    expect(p.name).toBe('AK Maré Neon')
    expect(db.listProjects().map((x) => x.id)).toEqual([p.id])
    expect(db.history(p.id)[0].action).toBe('criado')
  })

  it('valida campos obrigatórios', () => {
    expect(() => db.createProject({ ...input, name: '   ' })).toThrow(/nome/)
    expect(() => db.createProject({ ...input, weaponId: '' })).toThrow(/arma/)
    expect(() => db.createProject({ ...input, finishStyle: '' })).toThrow(/estilo/)
    expect(() => db.createProject({ ...input, name: 'x'.repeat(121) })).toThrow(/longo/)
  })

  it('renomeia e guarda o nome anterior no histórico', () => {
    const p = db.createProject(input)
    expect(db.renameProject(p.id, 'Novo').name).toBe('Novo')
    expect(db.history(p.id).at(-1)).toMatchObject({ action: 'renomeado', detail: 'AK Maré Neon → Novo' })
    expect(() => db.renameProject(999, 'x')).toThrow(/não encontrado/)
  })

  it('lixeira esconde o projeto mas não apaga os dados', () => {
    const p = db.createProject(input)
    db.removeProject(p.id)
    expect(db.listProjects()).toEqual([])
    const row = db.db.prepare('SELECT name, deleted_at FROM projects WHERE id = ?').get(p.id) as { name: string; deleted_at: string }
    expect(row.name).toBe('AK Maré Neon')
    expect(row.deleted_at).toBeTruthy()
  })

  it('os dados sobrevivem ao fechar e abrir o banco de novo', () => {
    db.createProject(input)
    db.close()
    db = new ForjaDb(join(dir, 'test.sqlite'))
    expect(db.listProjects()).toHaveLength(1)
    expect(db.schemaVersion).toBe(3) // 1 = projetos; 2 = configurações, dados, coleções, conhecimento; 3 = pastas, tags e tamanho
  })
})
