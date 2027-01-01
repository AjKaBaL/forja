// Salva e abre o documento de textura de cada projeto em disco, com cópias de segurança.
//
// projects/<id>/document.json      estrutura (camadas, mapas, alfinetes, seleções)
// projects/<id>/layers/<layer>.png pixels de cada camada
// projects/<id>/backups/<data>/    últimas versões do document.json + camadas alteradas

import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { allLayerIds, validateDocMeta, type LoadedDocument, type SaveDocumentInput } from '@shared/document'

const MAX_BACKUPS = 10
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47]

export class DocumentStore {
  constructor(private readonly root: string) {
    mkdirSync(root, { recursive: true })
  }

  dir(projectId: number): string {
    if (!Number.isInteger(projectId) || projectId < 1) throw new Error('Projeto inválido.')
    return join(this.root, String(projectId))
  }

  load(projectId: number): LoadedDocument {
    const dir = this.dir(projectId)
    const file = join(dir, 'document.json')
    if (!existsSync(file)) return { meta: null, layers: {}, dir }
    let meta
    try {
      meta = validateDocMeta(JSON.parse(readFileSync(file, 'utf8')))
    } catch (e) {
      // Documento estragado: tenta a cópia de segurança mais recente antes de desistir.
      const backup = this.latestBackup(projectId)
      if (!backup) throw new Error(`Não foi possível abrir o documento: ${(e as Error).message}`)
      meta = validateDocMeta(JSON.parse(readFileSync(join(backup, 'document.json'), 'utf8')))
    }
    const layers: Record<string, Uint8Array> = {}
    for (const id of allLayerIds(meta)) {
      const png = join(dir, 'layers', `${id}.png`)
      if (existsSync(png)) layers[id] = readFileSync(png)
    }
    return { meta, layers, dir }
  }

  save(projectId: number, input: SaveDocumentInput): string {
    const meta = validateDocMeta(input.meta)
    const ids = new Set(allLayerIds(meta))
    const dir = this.dir(projectId)
    const layersDir = join(dir, 'layers')
    mkdirSync(layersDir, { recursive: true })

    for (const [id, bytes] of Object.entries(input.changedLayers)) {
      if (!ids.has(id)) throw new Error(`Camada ${id} não pertence ao documento.`)
      const buf = Buffer.from(bytes)
      if (!PNG_SIGNATURE.every((b, i) => buf[i] === b)) throw new Error(`Camada ${id} não é um PNG válido.`)
    }

    this.backup(projectId)

    for (const [id, bytes] of Object.entries(input.changedLayers)) atomicWrite(join(layersDir, `${id}.png`), Buffer.from(bytes))
    const savedAt = new Date().toISOString()
    atomicWrite(join(dir, 'document.json'), JSON.stringify({ ...meta, savedAt }, null, 1))

    // Camadas apagadas saem da pasta principal, mas continuam nas cópias de segurança.
    for (const f of readdirSync(layersDir)) {
      const id = f.replace(/\.png$/, '')
      if (f.endsWith('.png') && !ids.has(id)) rmSync(join(layersDir, f))
    }
    return savedAt
  }

  private backupsDir(projectId: number) {
    return join(this.dir(projectId), 'backups')
  }

  private latestBackup(projectId: number): string | null {
    const b = this.backupsDir(projectId)
    if (!existsSync(b)) return null
    const list = readdirSync(b).sort()
    for (let i = list.length - 1; i >= 0; i--) if (existsSync(join(b, list[i], 'document.json'))) return join(b, list[i])
    return null
  }

  /** Copia o estado atual (documento + todas as camadas) antes de sobrescrever. */
  private backup(projectId: number): void {
    const dir = this.dir(projectId)
    const doc = join(dir, 'document.json')
    if (!existsSync(doc)) return
    const target = join(this.backupsDir(projectId), new Date().toISOString().replace(/[:.]/g, '-'))
    mkdirSync(join(target, 'layers'), { recursive: true })
    copyFileSync(doc, join(target, 'document.json'))
    const layersDir = join(dir, 'layers')
    if (existsSync(layersDir)) for (const f of readdirSync(layersDir)) copyFileSync(join(layersDir, f), join(target, 'layers', f))
    const all = readdirSync(this.backupsDir(projectId)).sort()
    for (const old of all.slice(0, Math.max(0, all.length - MAX_BACKUPS))) rmSync(join(this.backupsDir(projectId), old), { recursive: true, force: true })
  }

  listBackups(projectId: number): string[] {
    const b = this.backupsDir(projectId)
    return existsSync(b) ? readdirSync(b).sort().reverse() : []
  }

  // ---------- versões (histórico da publicação) ----------
  private versionsDir(projectId: number): string {
    return join(this.dir(projectId), 'versions')
  }

  /** Guarda uma cópia completa do documento atual com um nome. Nunca é apagada automaticamente. */
  snapshotVersion(projectId: number, label: string): { id: string; label: string; at: string } {
    const dir = this.dir(projectId)
    if (!existsSync(join(dir, 'document.json'))) throw new Error('Salve o documento antes de criar uma versão.')
    const at = new Date().toISOString()
    const id = at.replace(/[:.]/g, '-')
    const target = join(this.versionsDir(projectId), id)
    mkdirSync(target, { recursive: true })
    copyFileSync(join(dir, 'document.json'), join(target, 'document.json'))
    if (existsSync(join(dir, 'layers'))) cpSync(join(dir, 'layers'), join(target, 'layers'), { recursive: true })
    const clean = label.trim().slice(0, 80) || 'Versão'
    writeFileSync(join(target, 'version.json'), JSON.stringify({ id, label: clean, at }))
    return { id, label: clean, at }
  }

  listVersions(projectId: number): { id: string; label: string; at: string }[] {
    const d = this.versionsDir(projectId)
    if (!existsSync(d)) return []
    return readdirSync(d)
      .filter((v) => existsSync(join(d, v, 'version.json')))
      .map((v) => JSON.parse(readFileSync(join(d, v, 'version.json'), 'utf8')) as { id: string; label: string; at: string })
      .sort((a, b) => b.at.localeCompare(a.at))
  }

  /** Volta o documento para uma versão. O estado atual vira uma versão antes (nada se perde). */
  restoreVersion(projectId: number, versionId: string): void {
    if (!/^[\w-]+$/.test(versionId)) throw new Error('Versão inválida.')
    const src = join(this.versionsDir(projectId), versionId)
    if (!existsSync(join(src, 'document.json'))) throw new Error('Versão não encontrada.')
    this.snapshotVersion(projectId, 'Antes de restaurar')
    const dir = this.dir(projectId)
    validateDocMeta(JSON.parse(readFileSync(join(src, 'document.json'), 'utf8')))
    copyFileSync(join(src, 'document.json'), join(dir, 'document.json'))
    if (existsSync(join(src, 'layers'))) cpSync(join(src, 'layers'), join(dir, 'layers'), { recursive: true })
  }

  /** Copia todos os projetos para outra pasta (a antiga continua intacta). */
  copyAllTo(target: string): number {
    mkdirSync(target, { recursive: true })
    let n = 0
    for (const id of readdirSync(this.root)) {
      if (!/^\d+$/.test(id)) continue
      if (existsSync(join(target, id))) throw new Error(`A pasta escolhida já tem um projeto ${id}. Escolha uma pasta vazia.`)
    }
    for (const id of readdirSync(this.root)) {
      if (!/^\d+$/.test(id)) continue
      cpSync(join(this.root, id), join(target, id), { recursive: true })
      n++
    }
    return n
  }

  get rootDir(): string {
    return this.root
  }

  /** Copia o documento de um projeto para outro (sem as cópias de segurança e versões). */
  copyDocument(fromId: number, toId: number): void {
    const src = this.dir(fromId)
    const dst = this.dir(toId)
    if (!existsSync(join(src, 'document.json'))) return
    if (existsSync(join(dst, 'document.json'))) throw new Error('O projeto de destino já tem documento.')
    mkdirSync(dst, { recursive: true })
    copyFileSync(join(src, 'document.json'), join(dst, 'document.json'))
    if (existsSync(join(src, 'layers'))) cpSync(join(src, 'layers'), join(dst, 'layers'), { recursive: true })
  }

  /** Documento como dados (para exportar num arquivo .forja). */
  bundle(projectId: number): { meta: unknown; layers: Record<string, string> } | null {
    const doc = this.load(projectId)
    if (!doc.meta) return null
    return { meta: doc.meta, layers: Object.fromEntries(Object.entries(doc.layers).map(([k, v]) => [k, Buffer.from(v).toString('base64')])) }
  }

  /** Grava um documento vindo de um arquivo .forja (validado). */
  writeBundle(projectId: number, b: { meta: unknown; layers: Record<string, string> }): void {
    const meta = validateDocMeta(b.meta)
    const layers: Record<string, Uint8Array> = {}
    for (const id of allLayerIds(meta)) {
      const v = b.layers?.[id]
      if (typeof v !== 'string') continue
      const bytes = new Uint8Array(Buffer.from(v, 'base64'))
      if (!PNG_SIGNATURE.every((x, i) => bytes[i] === x)) throw new Error('Camada inválida no arquivo do projeto.')
      layers[id] = bytes
    }
    this.save(projectId, { meta, changedLayers: layers })
  }
}

/** Grava num arquivo temporário e troca de nome: se o app cair no meio, o arquivo antigo continua inteiro. */
function atomicWrite(file: string, data: string | Buffer): void {
  const tmp = `${file}.tmp`
  writeFileSync(tmp, data)
  renameSync(tmp, file)

}

/** Templates reutilizáveis: cópias de documentos com nome, numa pasta própria. */
export class TemplateStore {
  constructor(private readonly root: string) {
    mkdirSync(root, { recursive: true })
  }

  list(): { id: string; name: string; width: number; height: number; maps: string[]; createdAt: string }[] {
    return readdirSync(this.root)
      .filter((d) => existsSync(join(this.root, d, 'template.json')))
      .map((d) => JSON.parse(readFileSync(join(this.root, d, 'template.json'), 'utf8')))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  save(docs: DocumentStore, projectId: number, name: string) {
    const src = docs.dir(projectId)
    if (!existsSync(join(src, 'document.json'))) throw new Error('Salve o documento antes de criar um template.')
    const meta = validateDocMeta(JSON.parse(readFileSync(join(src, 'document.json'), 'utf8')))
    const createdAt = new Date().toISOString()
    const id = `t-${createdAt.replace(/[^0-9]/g, '').slice(0, 17)}`
    const dir = join(this.root, id)
    mkdirSync(dir, { recursive: true })
    copyFileSync(join(src, 'document.json'), join(dir, 'document.json'))
    if (existsSync(join(src, 'layers'))) cpSync(join(src, 'layers'), join(dir, 'layers'), { recursive: true })
    const info = { id, name: name.trim().slice(0, 80) || 'Template', width: meta.width, height: meta.height, maps: meta.maps.map((m) => m.id), createdAt }
    writeFileSync(join(dir, 'template.json'), JSON.stringify(info))
    return info
  }

  /** Copia o template para um projeto novo (que ainda não tem documento). */
  apply(id: string, docs: DocumentStore, projectId: number): void {
    if (!/^t-\d+$/.test(id)) throw new Error('Template inválido.')
    const src = join(this.root, id)
    if (!existsSync(join(src, 'document.json'))) throw new Error('Template não encontrado.')
    const dst = docs.dir(projectId)
    if (existsSync(join(dst, 'document.json'))) throw new Error('O projeto já tem documento.')
    mkdirSync(dst, { recursive: true })
    copyFileSync(join(src, 'document.json'), join(dst, 'document.json'))
    if (existsSync(join(src, 'layers'))) cpSync(join(src, 'layers'), join(dst, 'layers'), { recursive: true })
  }

  remove(id: string): void {
    if (!/^t-\d+$/.test(id)) throw new Error('Template inválido.')
    rmSync(join(this.root, id), { recursive: true, force: true })
  }
}
