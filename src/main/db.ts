// Banco de dados local (SQLite embutido no Electron/Node — sem componentes nativos extras).

import { DatabaseSync } from 'node:sqlite'
import { t } from '@shared/i18n'
import type { Collection, CollectionIdentity, KnowledgeEntry, NewProjectInput, Project } from '@shared/types'

interface CollectionRow {
  id: number
  name: string
  theme: string
  identity: string
  created_at: string
}

const toCollection = (r: CollectionRow): Collection => ({ id: r.id, name: r.name, theme: r.theme, identity: JSON.parse(r.identity) as CollectionIdentity, createdAt: r.created_at })

/** Cada item é uma migração; nunca altere uma já publicada, apenas acrescente novas. */
const MIGRATIONS: string[] = [
  `CREATE TABLE projects (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     weapon_id TEXT NOT NULL,
     finish_style TEXT NOT NULL,
     theme TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     deleted_at TEXT
   );
   CREATE TABLE project_history (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     project_id INTEGER NOT NULL REFERENCES projects(id),
     action TEXT NOT NULL,
     detail TEXT NOT NULL DEFAULT '',
     at TEXT NOT NULL
   );`,
  // Etapas 5–9: configurações do app, dados de cada projeto (conceito, referências, inspeção,
  // publicação...), coleções e base de conhecimento.
  `CREATE TABLE settings (
     key TEXT PRIMARY KEY,
     json TEXT NOT NULL
   );
   CREATE TABLE project_data (
     project_id INTEGER NOT NULL REFERENCES projects(id),
     key TEXT NOT NULL,
     json TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     PRIMARY KEY (project_id, key)
   );
   CREATE TABLE collections (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     theme TEXT NOT NULL DEFAULT '',
     identity TEXT NOT NULL DEFAULT '{}',
     created_at TEXT NOT NULL,
     deleted_at TEXT
   );
   ALTER TABLE projects ADD COLUMN collection_id INTEGER REFERENCES collections(id);
   CREATE TABLE knowledge (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     project_id INTEGER REFERENCES projects(id),
     kind TEXT NOT NULL,
     text TEXT NOT NULL,
     at TEXT NOT NULL
   );`,
  // Projetos: pasta, tags e tamanho do documento (resolução escolhida ao criar).
  `ALTER TABLE projects ADD COLUMN folder TEXT NOT NULL DEFAULT '';
   ALTER TABLE projects ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE projects ADD COLUMN doc_size INTEGER NOT NULL DEFAULT 2048;`
]

interface ProjectRow {
  id: number
  name: string
  weapon_id: string
  finish_style: string
  theme: string
  created_at: string
  updated_at: string
  collection_id: number | null
  folder: string
  tags: string
  doc_size: number
}

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  weaponId: r.weapon_id,
  finishStyle: r.finish_style,
  theme: r.theme,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  collectionId: r.collection_id ?? null,
  folder: r.folder ?? '',
  tags: (() => {
    try {
      const t = JSON.parse(r.tags ?? '[]')
      return Array.isArray(t) ? t.map(String) : []
    } catch {
      return []
    }
  })(),
  docSize: r.doc_size ?? 2048
})

export const DOC_SIZES = [256, 512, 1024, 2048, 4096]

function cleanTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return []
  return [...new Set(tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean))].slice(0, 30)
}

export class ForjaDb {
  readonly db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.migrate()
  }

  private migrate(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
    const row = this.db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined
    let version = row?.version ?? 0
    if (!row) this.db.prepare('INSERT INTO schema_version (version) VALUES (0)').run()
    while (version < MIGRATIONS.length) {
      this.db.exec('BEGIN')
      try {
        this.db.exec(MIGRATIONS[version])
        version++
        this.db.prepare('UPDATE schema_version SET version = ?').run(version)
        this.db.exec('COMMIT')
      } catch (e) {
        this.db.exec('ROLLBACK')
        throw e
      }
    }
  }

  get schemaVersion(): number {
    return (this.db.prepare('SELECT version FROM schema_version').get() as { version: number }).version
  }

  listProjects(): Project[] {
    const rows = this.db
      .prepare('SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC')
      .all() as unknown as ProjectRow[]
    return rows.map(toProject)
  }

  getProject(id: number): Project | null {
    const r = this.db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(id) as ProjectRow | undefined
    return r ? toProject(r) : null
  }

  createProject(input: NewProjectInput): Project {
    const name = input.name.trim()
    if (!name) throw new Error('O projeto precisa de um nome.')
    if (name.length > 120) throw new Error('Nome muito longo (máximo de 120 caracteres).')
    if (!input.weaponId) throw new Error('Escolha uma arma.')
    if (!input.finishStyle) throw new Error('Escolha um estilo de acabamento.')
    const now = new Date().toISOString()
    if (input.collectionId != null && !this.getCollection(input.collectionId)) throw new Error('Coleção não encontrada.')
    const docSize = input.docSize ?? 2048
    if (!DOC_SIZES.includes(docSize)) throw new Error('Tamanho de textura inválido (use 256, 512, 1024, 2048 ou 4096).')
    const res = this.db
      .prepare('INSERT INTO projects (name, weapon_id, finish_style, theme, created_at, updated_at, collection_id, folder, tags, doc_size) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(name, input.weaponId, input.finishStyle, input.theme.trim(), now, now, input.collectionId ?? null, (input.folder ?? '').trim().slice(0, 80), JSON.stringify(cleanTags(input.tags)), docSize)
    const id = Number(res.lastInsertRowid)
    this.log(id, 'criado', `${input.weaponId} / ${input.finishStyle}`)
    return this.getProject(id)!
  }

  renameProject(id: number, name: string): Project {
    const clean = name.trim()
    if (!clean) throw new Error('O projeto precisa de um nome.')
    const before = this.getProject(id)
    if (!before) throw new Error('Projeto não encontrado.')
    this.db.prepare('UPDATE projects SET name = ?, updated_at = ? WHERE id = ?').run(clean, new Date().toISOString(), id)
    this.log(id, 'renomeado', `${before.name} → ${clean}`)
    return this.getProject(id)!
  }

  /** Pasta e tags do projeto (organização). */
  updateProjectInfo(id: number, info: { folder?: string; tags?: string[]; theme?: string }): Project {
    const p = this.getProject(id)
    if (!p) throw new Error('Projeto não encontrado.')
    const folder = info.folder !== undefined ? String(info.folder).trim().slice(0, 80) : p.folder
    const tags = info.tags !== undefined ? cleanTags(info.tags) : p.tags
    const theme = info.theme !== undefined ? String(info.theme).trim().slice(0, 200) : p.theme
    this.db.prepare('UPDATE projects SET folder = ?, tags = ?, theme = ?, updated_at = ? WHERE id = ?').run(folder, JSON.stringify(tags), theme, new Date().toISOString(), id)
    return this.getProject(id)!
  }

  /** Copia o projeto (registro e dados de conceito/referências/etc.). O documento é copiado à parte. */
  duplicateProject(id: number, name?: string): Project {
    const p = this.getProject(id)
    if (!p) throw new Error('Projeto não encontrado.')
    const copy = this.createProject({ name: (name ?? t(`${p.name} (cópia)`)).slice(0, 120), weaponId: p.weaponId, finishStyle: p.finishStyle, theme: p.theme, collectionId: p.collectionId, folder: p.folder, tags: p.tags, docSize: p.docSize })
    const rows = this.db.prepare('SELECT key, json FROM project_data WHERE project_id = ?').all(id) as unknown as { key: string; json: string }[]
    for (const r of rows) if (r.key !== 'publish') this.db.prepare('INSERT INTO project_data (project_id, key, json, updated_at) VALUES (?, ?, ?, ?)').run(copy.id, r.key, r.json, new Date().toISOString())
    this.log(copy.id, 'duplicado', `de "${p.name}"`)
    return copy
  }

  /** Todos os dados de um projeto (para exportar). */
  allProjectData(id: number): Record<string, unknown> {
    const rows = this.db.prepare('SELECT key, json FROM project_data WHERE project_id = ?').all(id) as unknown as { key: string; json: string }[]
    return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.json)]))
  }

  /** Marca o projeto como alterado agora (chamado a cada salvamento do documento). */
  touchProject(id: number, action = 'salvo'): void {
    if (!this.getProject(id)) throw new Error('Projeto não encontrado.')
    this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), id)
    const last = this.db.prepare('SELECT action, at FROM project_history WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(id) as { action: string; at: string } | undefined
    // Salvamentos automáticos seguidos viram uma única linha por minuto no histórico.
    if (!(last && last.action === action && Date.now() - Date.parse(last.at) < 60_000)) this.log(id, action)
  }

  /** Exclusão reversível: o projeto some da lista mas continua no banco (nada é perdido). */
  removeProject(id: number): void {
    if (!this.getProject(id)) throw new Error('Projeto não encontrado.')
    this.db.prepare('UPDATE projects SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), id)
    this.log(id, 'movido para a lixeira')
  }

  history(id: number): { action: string; detail: string; at: string }[] {
    return this.db.prepare('SELECT action, detail, at FROM project_history WHERE project_id = ? ORDER BY id').all(id) as unknown as {
      action: string
      detail: string
      at: string
    }[]
  }

  // ---------- configurações ----------
  getSetting<T>(key: string): T | null {
    const r = this.db.prepare('SELECT json FROM settings WHERE key = ?').get(key) as { json: string } | undefined
    return r ? (JSON.parse(r.json) as T) : null
  }

  setSetting(key: string, value: unknown): void {
    this.db.prepare('INSERT INTO settings (key, json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json').run(key, JSON.stringify(value))
  }

  // ---------- dados de cada projeto ----------
  getProjectData<T>(projectId: number, key: string): T | null {
    const r = this.db.prepare('SELECT json FROM project_data WHERE project_id = ? AND key = ?').get(projectId, key) as { json: string } | undefined
    return r ? (JSON.parse(r.json) as T) : null
  }

  setProjectData(projectId: number, key: string, value: unknown, action?: string): void {
    if (!this.getProject(projectId)) throw new Error('Projeto não encontrado.')
    const json = JSON.stringify(value)
    if (json.length > 20_000_000) throw new Error('Dados grandes demais para o projeto.')
    this.db
      .prepare('INSERT INTO project_data (project_id, key, json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(project_id, key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at')
      .run(projectId, key, json, new Date().toISOString())
    if (action) this.log(projectId, action)
  }

  // ---------- coleções ----------
  listCollections(): Collection[] {
    return (this.db.prepare('SELECT * FROM collections WHERE deleted_at IS NULL ORDER BY id DESC').all() as unknown as CollectionRow[]).map(toCollection)
  }

  getCollection(id: number): Collection | null {
    const r = this.db.prepare('SELECT * FROM collections WHERE id = ? AND deleted_at IS NULL').get(id) as CollectionRow | undefined
    return r ? toCollection(r) : null
  }

  createCollection(name: string, theme: string, identity: CollectionIdentity): Collection {
    const clean = name.trim()
    if (!clean) throw new Error('A coleção precisa de um nome.')
    if (clean.length > 120) throw new Error('Nome muito longo (máximo de 120 caracteres).')
    const res = this.db.prepare('INSERT INTO collections (name, theme, identity, created_at) VALUES (?, ?, ?, ?)').run(clean, theme.trim(), JSON.stringify(identity), new Date().toISOString())
    return this.getCollection(Number(res.lastInsertRowid))!
  }

  updateCollectionIdentity(id: number, identity: CollectionIdentity): Collection {
    if (!this.getCollection(id)) throw new Error('Coleção não encontrada.')
    this.db.prepare('UPDATE collections SET identity = ? WHERE id = ?').run(JSON.stringify(identity), id)
    return this.getCollection(id)!
  }

  removeCollection(id: number): void {
    // Os projetos continuam existindo; só deixam de estar agrupados.
    this.db.prepare('UPDATE collections SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), id)
    this.db.prepare('UPDATE projects SET collection_id = NULL WHERE collection_id = ?').run(id)
  }

  setProjectCollection(projectId: number, collectionId: number | null): void {
    if (!this.getProject(projectId)) throw new Error('Projeto não encontrado.')
    if (collectionId !== null && !this.getCollection(collectionId)) throw new Error('Coleção não encontrada.')
    this.db.prepare('UPDATE projects SET collection_id = ? WHERE id = ?').run(collectionId, projectId)
  }

  // ---------- base de conhecimento ----------
  addKnowledge(projectId: number | null, kind: string, text: string): void {
    const clean = text.trim().slice(0, 4000)
    if (!clean) return
    this.db.prepare('INSERT INTO knowledge (project_id, kind, text, at) VALUES (?, ?, ?, ?)').run(projectId, kind, clean, new Date().toISOString())
  }

  listKnowledge(limit = 200): KnowledgeEntry[] {
    return (this.db.prepare('SELECT k.id, k.project_id, p.name AS project_name, k.kind, k.text, k.at FROM knowledge k LEFT JOIN projects p ON p.id = k.project_id ORDER BY k.id DESC LIMIT ?').all(limit) as unknown as {
      id: number
      project_id: number | null
      project_name: string | null
      kind: string
      text: string
      at: string
    }[]).map((r) => ({ id: r.id, projectId: r.project_id, projectName: r.project_name, kind: r.kind, text: r.text, at: r.at }))
  }

  private log(projectId: number, action: string, detail = ''): void {
    this.db.prepare('INSERT INTO project_history (project_id, action, detail, at) VALUES (?, ?, ?, ?)').run(projectId, action, detail, new Date().toISOString())
  }

  close(): void {
    this.db.close()
  }
}
