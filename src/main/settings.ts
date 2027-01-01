// Configurações do app e cofre de chaves.
// As chaves (IA, Steam Web API) são cifradas com o cofre do sistema (safeStorage do Electron, que no
// Windows usa a proteção de dados do próprio usuário — DPAPI) e nunca voltam para a interface.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isLang } from '@shared/i18n'
import type { AppSettings, SecretName } from '@shared/types'

export const DEFAULT_SETTINGS: AppSettings = {
  ai: {
    text: { provider: 'none', baseUrl: 'http://127.0.0.1:11434/v1', model: '', pricePer1kTokensUsd: null },
    image: { provider: 'none', baseUrl: 'http://127.0.0.1:7860', model: '', pricePerImageUsd: null }
  },
  language: 'auto',
  updatesRepo: 'AjKaBaL/forja',
  projectsDir: null
}

export const SECRET_NAMES: SecretName[] = ['ai.text', 'ai.image', 'steam.webapi']

const isUrl = (u: unknown): u is string => {
  if (typeof u !== 'string' || u.length > 300) return false
  try {
    const x = new URL(u)
    return x.protocol === 'https:' || x.protocol === 'http:'
  } catch {
    return false
  }
}
const price = (v: unknown): number | null => (v === null ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1000 ? v : NaN)

/** Junta e valida uma alteração de configurações. Lança erro em valor inválido. */
export function mergeSettings(cur: AppSettings, patch: Partial<AppSettings>): AppSettings {
  const next: AppSettings = JSON.parse(JSON.stringify(cur))
  if (patch.ai?.text) {
    const t = { ...next.ai.text, ...patch.ai.text }
    if (!['none', 'openai-compat'].includes(t.provider)) throw new Error('Provedor de texto inválido.')
    if (t.preset !== undefined && (typeof t.preset !== 'string' || t.preset.length > 40)) throw new Error('Serviço inválido.')
    if (!isUrl(t.baseUrl)) throw new Error('Endereço do provedor de texto inválido (use http:// ou https://).')
    if (typeof t.model !== 'string' || t.model.length > 120) throw new Error('Modelo de texto inválido.')
    const p = price(t.pricePer1kTokensUsd)
    if (Number.isNaN(p)) throw new Error('Preço por 1000 tokens inválido.')
    next.ai.text = { ...t, baseUrl: t.baseUrl.replace(/\/+$/, ''), pricePer1kTokensUsd: p }
  }
  if (patch.ai && 'team' in patch.ai) {
    if (typeof patch.ai.team !== 'boolean') throw new Error('Opção inválida.')
    next.ai.team = patch.ai.team
  }
  if (patch.ai?.image) {
    const i = { ...next.ai.image, ...patch.ai.image }
    if (!['none', 'openai-images', 'a1111', 'pollinations', 'huggingface'].includes(i.provider)) throw new Error('Provedor de imagem inválido.')
    if (i.preset !== undefined && (typeof i.preset !== 'string' || i.preset.length > 40)) throw new Error('Serviço inválido.')
    if (!isUrl(i.baseUrl)) throw new Error('Endereço do provedor de imagem inválido (use http:// ou https://).')
    if (typeof i.model !== 'string' || i.model.length > 120) throw new Error('Modelo de imagem inválido.')
    const p = price(i.pricePerImageUsd)
    if (Number.isNaN(p)) throw new Error('Preço por imagem inválido.')
    next.ai.image = { ...i, baseUrl: i.baseUrl.replace(/\/+$/, ''), pricePerImageUsd: p }
  }
  if (patch.language !== undefined) {
    if (patch.language !== 'auto' && !isLang(patch.language)) throw new Error('Opção inválida.')
    next.language = patch.language
  }
  if (patch.updatesRepo !== undefined) {
    const r = String(patch.updatesRepo).trim()
    if (r && !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(r)) throw new Error('Repositório inválido. Use o formato dono/repositorio.')
    next.updatesRepo = r
  }
  if (patch.projectsDir !== undefined) next.projectsDir = patch.projectsDir
  return next
}

/** Endereço local (este computador): serviço local, sem custo. */
export function isLocalUrl(u: string): boolean {
  try {
    const h = new URL(u).hostname
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1'
  } catch {
    return false
  }
}

export interface Cipher {
  isEncryptionAvailable(): boolean
  encryptString(s: string): Buffer
  decryptString(b: Buffer): string
}

/** Cofre de chaves num arquivo cifrado pelo sistema. */
export class SecretStore {
  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {}

  private read(): Record<string, string> {
    if (!existsSync(this.file)) return {}
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, string>
    } catch {
      return {}
    }
  }

  private write(data: Record<string, string>): void {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(data))
    renameSync(tmp, this.file)
  }

  set(name: SecretName, value: string | null): void {
    if (!SECRET_NAMES.includes(name)) throw new Error('Chave desconhecida.')
    const data = this.read()
    if (value === null || value.trim() === '') delete data[name]
    else {
      if (value.length > 500) throw new Error('Chave longa demais.')
      if (!this.cipher.isEncryptionAvailable()) throw new Error('O cofre de credenciais do Windows não está disponível; a chave não foi guardada.')
      data[name] = this.cipher.encryptString(value.trim()).toString('base64')
    }
    this.write(data)
  }

  get(name: SecretName): string | null {
    const v = this.read()[name]
    if (!v) return null
    try {
      return this.cipher.decryptString(Buffer.from(v, 'base64'))
    } catch {
      return null
    }
  }

  status(): Record<SecretName, boolean> {
    const d = this.read()
    return Object.fromEntries(SECRET_NAMES.map((n) => [n, !!d[n]])) as Record<SecretName, boolean>
  }
}
